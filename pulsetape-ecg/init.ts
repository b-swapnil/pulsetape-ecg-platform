import { OperatingModes, PrimaryServiceUUID, SENSORS } from '@/common/ble_spec';
import { Buffer } from '@craftzdog/react-native-buffer';
import { shallow } from 'deepsignal/react';
import { desc, eq } from 'drizzle-orm';
import { assert, delay, timeout, withTimeout } from 'es-toolkit';
import * as Battery from 'expo-battery';
import * as RNCrypto from 'expo-crypto';
import * as Network from 'expo-network';
import { Router } from 'expo-router';
import { BleError } from 'react-native-ble-plx';
import { wrapDevice, WrappedDevice } from './ble_devices/device_wrapper';
import { AppState, expoSQLiteDB, IS_DEV, migrate, Platform } from './common/isomorphic';
import { BLELogger, RootLogger } from './common/logging';
import { DESIRED_MTU_TO_REQUEST } from './constants';
import { deviceTable, userTable } from './db/schema';
import { LocalDBModels } from './db/types';
import { populateGlobalPopupItemQueue } from './layouts/GlobalPopups';
import {
    bleState,
    drizzleDb,
    getBleManager,
    getOrCreateDeviceRegistration,
    getOrCreateRecordingSession,
    globalDeviceSubs,
    globalTasksState,
    initState,
    internetState,
    KeyValueStore,
    KVStoreMappings,
    LastConnectedHMD,
    LOCKS,
    mobileDeviceState,
    permissionsState,
    userState,
} from './store';
import { BackgroundTaskManager, enforceConfiguredDurationStopIfNeeded, ForegroundTaskManager, runSystemChecks } from './tasks';
import { AuthCheckError, BLEDevice, UnexpectedByteLengthMismatch } from './types';
import { API } from './utils/api';
import { dataViewToRNBuffer, RNBuffer } from './utils/buffers';
import { registerCustomDevListeners } from './utils/dx';
import { type AppRouter } from './utils/hooks';
import { assertWithSpecificErrorType } from './utils/misc';

const PROFILE_AUTO_REFRESH_INTERVAL_MS = 5_000;
let userProfileAutoRefreshSetupDone = false;
let userProfileAutoRefreshTimer: ReturnType<typeof setInterval> | null = null;
let userProfileAutoRefreshInFlight = false;

const refreshMobileUserInfo = async () => {
    if (userProfileAutoRefreshInFlight || !userState.loggedIn) {
        return;
    }
    userProfileAutoRefreshInFlight = true;
    try {
        await API.getMobileUserInfo();
        await enforceConfiguredDurationStopIfNeeded();
    } catch (err) {
        RootLogger.getChild('UserProfileAutoRefresh').debug(`Skipping profile auto-refresh tick: ${err}`);
    } finally {
        userProfileAutoRefreshInFlight = false;
    }
};

const stopUserProfileAutoRefresh = () => {
    if (!userProfileAutoRefreshTimer) {
        return;
    }
    clearInterval(userProfileAutoRefreshTimer);
    userProfileAutoRefreshTimer = null;
};

const startUserProfileAutoRefresh = () => {
    if (userProfileAutoRefreshTimer) {
        return;
    }
    userProfileAutoRefreshTimer = setInterval(() => {
        void refreshMobileUserInfo();
    }, PROFILE_AUTO_REFRESH_INTERVAL_MS);
    void refreshMobileUserInfo();
};

const setupUserProfileAutoRefresh = () => {
    if (userProfileAutoRefreshSetupDone) {
        return;
    }
    userProfileAutoRefreshSetupDone = true;
    const onAppStateChange = (status: string) => {
        if (status === 'active') {
            startUserProfileAutoRefresh();
        } else {
            stopUserProfileAutoRefresh();
        }
    };
    onAppStateChange(AppState.currentState);
    AppState.addEventListener('change', onAppStateChange);
};

export const runDbMigrations = async () => {
    if (initState.migrationsStatus !== 'unset') {
        return;
    }
    initState.migrationsStatus = 'in_progress';
    console.log('Running migrations');

    try {
        // Get (or set) user's private DB key
        let userPrivateDBKey = await KeyValueStore.getValue(KVStoreMappings.USERS_UNIQUE_PRIVATE_DB_KEY, 'keychain');
        if (!userPrivateDBKey) {
            const randomBytes = await RNCrypto.getRandomBytesAsync(32);
            userPrivateDBKey = RNBuffer.from(randomBytes).toString('hex');
            await KeyValueStore.setValue(KVStoreMappings.USERS_UNIQUE_PRIVATE_DB_KEY, userPrivateDBKey, 'keychain');
        }

        // Enable encryption for database, using sqlcipher - DB will be encrypted with the user's own randomized
        // private key, only stored in secure storage (keychain)
        await expoSQLiteDB.execAsync(`PRAGMA key = '${userPrivateDBKey}'`);

        // Run drizzle ORM migrations
        await migrate();
        initState.migrationsStatus = 'success';
        console.log('Migrations complete!');
    } catch (err) {
        console.error('Migrations failed.');
        console.error(err);
        initState.migrationsStatus = { error: err as Error };
    }
};

export const globalInit = async (config?: {
    reRun?: boolean;
    router?: Router | AppRouter;
}): Promise<{
    connectedDevice?: WrappedDevice;
}> => {
    let connectedDevice = bleState.hmd?.wrappedDevice;
    const { reRun = false, router } = config || {};
    console.log('=== GLOBAL INIT TRIGGERED ===');

    if (!reRun && initState.globalInitStatus !== 'unset') {
        if (initState.globalInitStatus === 'in_progress') {
            console.log('Global init already in progress, waiting for completion');
            await LOCKS.GlobalInitLock.acquire();
            LOCKS.GlobalInitLock.release();
        }
        console.log('Global init already run, returning cached results');
        return { connectedDevice };
    }
    initState.globalInitStatus = 'in_progress';
    await LOCKS.GlobalInitLock.acquire();

    try {
        // === !!! WARNING !!! ===
        // The sqlite DB migrations MUST come before all other operations
        // in the init process, so that we don't trigger any exceptions
        // for operations that implicitly rely on the database structure
        // being present
        await runDbMigrations();

        if (IS_DEV) {
            // TODO wrap this in localhost check
            registerCustomDevListeners({ router });

            const backendOverrideURL = await KeyValueStore.getValue(KVStoreMappings.DEV_OVERRIDE_BACKEND_API_BASE_URL);
            if (!!backendOverrideURL) {
                API.backendBaseUrl = backendOverrideURL;
                console.warn(`Backend API override set to ${backendOverrideURL}`);
            }

            // Check whether or not the simulated BLE stack should be used, BEFORE instantiating the BLE manager / checking
            // for device connections. This should be done as early as possible.
            // (this call both retrieves the stored config value and also sets the global flag)
            await KeyValueStore.getValue(KVStoreMappings.DEV_USE_EMBEDDED_SIM);
        }

        // Track app state, at OS level
        globalTasksState.appStateStatus = AppState.currentState;
        AppState.addEventListener('change', (status) => {
            console.log(`App status changed! --> ${status}`);
            globalTasksState.appStateStatus = status;
        });

        // Add network listener
        Network.addNetworkStateListener((networkState) => {
            console.log(`Internet status changed! --> ${JSON.stringify(networkState, null, 2)}`);
            internetState.network.value = networkState;
        });

        // Add battery listeners
        Battery.addBatteryStateListener((evt) => {
            console.log(`Battery state changed! --> ${JSON.stringify(evt, null, 2)}`);
            mobileDeviceState.battery.value = {
                ...mobileDeviceState.battery.value,
                batteryState: evt.batteryState,
            };
        });
        Battery.addLowPowerModeListener((evt) => {
            mobileDeviceState.battery.value = {
                ...mobileDeviceState.battery.value,
                lowPowerMode: evt.lowPowerMode,
            };
        });
        Battery.addBatteryLevelListener((evt) => {
            mobileDeviceState.battery.value = {
                ...mobileDeviceState.battery.value,
                batteryLevel: evt.batteryLevel,
            };
        });

        // Register tasks
        const registrationResults = await Promise.allSettled([
            BackgroundTaskManager.registerTasks(),
            ForegroundTaskManager.registerTasks(),
        ]);
        registrationResults
            .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
            .map((rejection) => {
                console.error('Error registering tasks:', rejection.reason);
            });

        // NOTE: The system check will also fetch and store the results of the permission checks, so this must be run
        // prior to accessing `permissionsState` below
        await runSystemChecks();
        setupUserProfileAutoRefresh();

        const user = await userInit();

        // Check for an already connected HMD
        const alreadyConnectedDevice = await LastConnectedHMD.get();
        bleState.deviceRecord = alreadyConnectedDevice;
        if (!connectedDevice && permissionsState.bleGranted && user) {
            console.info('Checking for previously connected device');
            if (alreadyConnectedDevice) {
                console.info(`Connecting to previously connected device (${alreadyConnectedDevice.bleUUID})`);
                try {
                    await Promise.race([
                        timeout(1000 * 10),
                        (async () => {
                            const bleManager = await getBleManager();
                            const hmd = await bleManager.connectToDevice(alreadyConnectedDevice.bleUUID);
                            const hmdInitRes = await hmdInit({
                                hmdToConnectTo: hmd,
                                deviceRecord: alreadyConnectedDevice,
                            });
                            connectedDevice = hmdInitRes.wrappedDevice;
                        })(),
                    ]);
                    console.log('Successfully reconnected to previous device.');
                } catch (err) {
                    console.error(err);
                    // TODO: We will want some sort of dedicated workflow for guiding user
                    // through connection troubleshooting / reconnecting
                }
            }
        }

        // Trigger update of recording state vars.
        // This should also run after app refresh, even if BLE auto-reconnect has not
        // completed yet, as long as we have an active (non-terminated) device record.
        if (connectedDevice || alreadyConnectedDevice) {
            await getOrCreateRecordingSession();
        }

        // Check if there are any initial popups to show
        // Note: delay is here just to make sure effects fire (especially problematic
        // in automated tests)
        await Promise.all([populateGlobalPopupItemQueue(), delay(10)]);

        console.info('=== GLOBAL INIT COMPLETE ===');
        initState.globalInitStatus = 'success';
    } catch (err) {
        console.error('Global init failed:', err);
        initState.globalInitStatus = { error: err as Error };
    } finally {
        LOCKS.GlobalInitLock.release();
    }

    return { connectedDevice };
};

export const userInit = async (): Promise<undefined | LocalDBModels.User> => {
    const userRecord = await drizzleDb.query.userTable.findFirst({
        orderBy: [desc(userTable.modifiedAt)],
    });
    if (!userRecord) {
        return;
    }
    userState.localDb = userRecord;
    if (userState.loggedIn) {
        // Right now, the only real onboarding complete flag is having completed the tips
        userState.initialOnboardingCompleted =
            (await KeyValueStore.getValue(KVStoreMappings.INITIAL_TIPS_ACK)) === true;
    } else {
        // Initial onboarding might or might not be completed
        userState.initialOnboardingCompleted = false;
    }
    return userRecord;
};

export type HMDInitResults = {
    device: BLEDevice;
    wrappedDevice: WrappedDevice;
    deviceRecord: LocalDBModels.Device;
    deviceIdHexStr: string;
};

export const hmdInit = async ({
    hmdToConnectTo,
    deviceRecord,
    deviceIdHexStr: _deviceIdHexStr,
}: {
    hmdToConnectTo: BLEDevice;
    deviceRecord?: LocalDBModels.Device;
    deviceIdHexStr?: string;
}): Promise<HMDInitResults> => {
    const logger = RootLogger.getChild('hmdInit');
    let wrappedDevice: WrappedDevice;
    let deviceIdHexStr = _deviceIdHexStr || deviceRecord?.deviceIdHex;
    try {
        ({ wrappedDevice, deviceIdHexStr } = await hmdConnectionInit(hmdToConnectTo, deviceIdHexStr));
    } catch (err: unknown) {
        let errMsg = 'HMD Connection Initialization Failed!';
        if (err instanceof BleError) {
            errMsg += ` ${err.name} | ${err.errorCode} | ${err.message} | `;
            errMsg += Platform.OS === 'ios' ? err.iosErrorCode : err.androidErrorCode;
        } else {
            errMsg += ' ' + err;
        }
        logger.error(errMsg);
        throw err;
    }

    bleState.authHandShakeState = 'in_progress';

    // Query for previous stored auth key
    if (!deviceRecord) {
        logger.debug(`Querying DB for ID matching ${deviceIdHexStr}`);
        deviceRecord = await drizzleDb
            .select()
            .from(deviceTable)
            .where(eq(deviceTable.deviceIdHex, deviceIdHexStr))
            .get();
    }
    logger.debug({ deviceRecord });

    // With connection established, run auth workflow
    const { auth2Hash, deviceIdRaw } = await hmdAuthInit({
        wrappedDevice,
        deviceRecord,
    });
    logger.debug('Authentication complete');

    // Make sure initial config is set, etc.
    await hmdSystemInit({ wrappedDevice });
    logger.debug('System init complete');

    // Retrieve device (XMD) system info (serial number, etc.)
    const { manufacturing_data, firmware_version, serial } =
        await wrappedDevice.utils.readSetting('SYSTEM_INFORMATION');
    // Retrieve battery levels
    await wrappedDevice.utils.readSetting('BATTERY_STATUS');

    // Retrieve sampling rate
    const { sample_rate } = await wrappedDevice.utils.readSampleRateSetting(SENSORS.ECG.type);
    const ecg_sample_rate_hz = sample_rate * 0.01;

    const authHashBuff = Buffer.from(auth2Hash);

    if (deviceRecord) {
        await drizzleDb
            .update(deviceTable)
            .set({
                auth_2_stored_hash: authHashBuff,
                terminated_at: null,
            })
            .where(eq(deviceTable.id, deviceRecord.id));
        deviceRecord.terminated_at = null;
    } else {
        const deviceInsertResults = await drizzleDb
            .insert(deviceTable)
            .values({
                ecg_sample_rate_hz,
                bleUUID: hmdToConnectTo.id,
                deviceIdHex: deviceIdHexStr,
                deviceIdRaw,
                name: hmdToConnectTo.localName,
                auth_2_stored_hash: authHashBuff,
                firmware_version,
                manufacturing_data: dataViewToRNBuffer(manufacturing_data),
                serial_number: dataViewToRNBuffer(serial),
                terminated_at: null,
            })
            .returning();
        deviceRecord = deviceInsertResults[0];
    }
    await getOrCreateDeviceRegistration({ deviceRecord });
    logger.debug(`Device record (${deviceRecord.id}) updated`);

    // Trigger update of bleState.deviceRecord
    LastConnectedHMD.get();

    logger.debug('HMD Init Completed!');

    return {
        device: hmdToConnectTo,
        wrappedDevice,
        deviceIdHexStr,
        deviceRecord,
    };
};

/**
 * Handles the auth flow / handshake for an *already* connected device
 */
const _hmdAuthInit = async ({
    wrappedDevice,
    deviceRecord = {},
}: {
    wrappedDevice: WrappedDevice;
    deviceRecord?: Partial<LocalDBModels.Device>;
}): Promise<{
    auth2Hash: ArrayBuffer;
    authKey?: DataView;
    deviceIdRaw: Buffer;
}> => {
    const logger = BLELogger.getChild('hmdAuthInit');
    const verifyAuthSuccess = async () => {
        // Check that it all went OK by querying against an auth-only endpoint
        const authedSettingReadResponse = await wrappedDevice.utils.readSetting('LOCAL_ID');
        assertWithSpecificErrorType(
            typeof authedSettingReadResponse.local_id === 'number',
            AuthCheckError,
            'Post auth-handshake: Failed to read auth-only setting value',
        );
    };

    let { auth_2_stored_hash, deviceIdRaw } = deviceRecord;

    if (auth_2_stored_hash && deviceIdRaw) {
        // Device should be locked, and is expecting us to pass the stored auth key
        try {
            logger.debug(`Attempting to re-use previously stored authKey for new connection`);
            const auth2StoredView = new DataView(auth_2_stored_hash.buffer);
            await wrappedDevice.utils.writeSetting('AUTH2', auth2StoredView);
            await verifyAuthSuccess();
            bleState.authHandShakeState = 'success';
            return {
                auth2Hash: auth_2_stored_hash.buffer,
                deviceIdRaw,
            };
        } catch (err) {
            console.warn('Could not re-use existing auth key:', err);
        }
    }

    // Get a new auth
    let authKey: DataView<ArrayBufferLike>;
    try {
        authKey = await wrappedDevice.utils.readSetting('AUTH_DATA', 1000 * 10);
    } catch {
        // TODO: More robust handling, user interaction
        logger.warn(`Timed-out waiting for AUTH_DATA. Do you need to unlock device?`);
        logger.warn(`Will check again in 10 seconds`);
        await delay(1000 * 10);
        authKey = await wrappedDevice.utils.readSetting('AUTH_DATA', 1000 * 10);
    }
    const randBytes = await wrappedDevice.utils.readSetting('AUTH1');

    // Fetch DEVICE_ID, if not already set
    if (!deviceIdRaw) {
        const { deviceIdRawDataView, deviceIdHex } = await wrappedDevice.utils.readSetting('DEVICE_ID');
        deviceIdRaw = Buffer.from(deviceIdRawDataView.buffer as ArrayBuffer);
        logger.debug(`Successfully parsed DEVICE_ID. ID: ${deviceIdHex}`);
    }

    // We need to encode hash inputs of ['Dandelion' (const string), DEVICE_ID, RAND1, AUTH_KEY]
    const hardcodedHashSaltBuff = Buffer.from('Dandelion', 'utf-8');
    const encodedHashInputView = new DataView(new ArrayBuffer(9 + 8 + 16 + 16)); // 49 bytes

    // 'Dandelion' --> view
    assertWithSpecificErrorType(
        hardcodedHashSaltBuff.byteLength === 9,
        UnexpectedByteLengthMismatch,
        `Incorrect byteLength for hardcodedHashSaltBuff`,
    );
    for (let i = 0; i < hardcodedHashSaltBuff.length; i++) {
        encodedHashInputView.setUint8(i, hardcodedHashSaltBuff[i]);
    }
    let offset = hardcodedHashSaltBuff.length;

    // DEVICE_ID --> view
    // NOTE: Our `deviceIdRaw` variable should already be the correct raw bytes
    assertWithSpecificErrorType(
        deviceIdRaw.byteLength === 8,
        UnexpectedByteLengthMismatch,
        `Incorrect byteLength for deviceIdRaw`,
    );
    for (let i = 0; i < 8; i++) {
        encodedHashInputView.setUint8(offset + i, deviceIdRaw[i]);
    }
    offset += 8;

    // RAND1 --> view
    assertWithSpecificErrorType(
        randBytes.byteLength === 16,
        UnexpectedByteLengthMismatch,
        `Incorrect byteLength for randBytes`,
    );
    for (let i = 0; i < randBytes.byteLength; i++) {
        encodedHashInputView.setUint8(offset + i, randBytes.getUint8(i));
    }
    offset += randBytes.byteLength;

    // AUTH_KEY --> view
    assertWithSpecificErrorType(
        authKey.byteLength === 16,
        UnexpectedByteLengthMismatch,
        `Incorrect byteLength for authKey`,
    );
    for (let i = 0; i < authKey.byteLength; i++) {
        encodedHashInputView.setUint8(offset + i, authKey.getUint8(i));
    }
    offset += authKey.byteLength;

    assertWithSpecificErrorType(
        offset === 49,
        UnexpectedByteLengthMismatch,
        `Incorrect byteLength for encodedHashInputView (offset at ${offset}, should be 49)`,
    );

    // Compute sha256 from inputs
    logger.debug('Computing sha256 hash...');
    const authHash = await RNCrypto.digest(
        RNCrypto.CryptoDigestAlgorithm.SHA256,
        new Uint8Array(encodedHashInputView.buffer),
    );

    // Write hash back to device / issue challenge response
    logger.debug('Sending hash to HMD for checking');
    await wrappedDevice.utils.writeSetting('AUTH2', new DataView(authHash));

    await verifyAuthSuccess();
    logger.debug('🎉 Auth succeeded!');
    bleState.authHandShakeState = 'success';

    return {
        auth2Hash: authHash,
        authKey,
        deviceIdRaw,
    };
};

export const hmdAuthInit: typeof _hmdAuthInit = async (args) => {
    const logger = BLELogger.getChild('hmdAuthInit');
    bleState.authHandShakeState = 'in_progress';
    try {
        const authResults = await withTimeout(() => _hmdAuthInit(args), 10 * 1000);
        return authResults;
    } catch (err) {
        logger.error(err + '');
        bleState.authHandShakeState = 'failed';
        throw err;
    }
};

const hmdConnectionInit = async (hmdToConnectTo: BLEDevice, deviceIdHexStr?: string) => {
    RootLogger.debug(`=== HMD Init! ===`);

    const deviceNames = [hmdToConnectTo.name, hmdToConnectTo.localName];
    if (!deviceIdHexStr) {
        // Extract the DEVICE_ID hex string out of the advertised information,
        // which also serves to double check the format of the advertised name
        // TODO: If C2G moves DEVICE_ID to being a public setting, this could
        // be refactored to get it directly
        RootLogger.debug(`deviceIdHexStr not known; extracting out of "${deviceNames.join(' | ')}"`);
        for (const _deviceName of deviceNames) {
            if (!_deviceName) {
                continue;
            }
            const deviceNameMatches = /^PT-hmd-(?:<SIM>)?(?<deviceIdHexStr>.*)$/.exec(_deviceName);
            const _deviceIdHexStr = deviceNameMatches?.groups?.deviceIdHexStr;
            if (!!_deviceIdHexStr) {
                deviceIdHexStr = _deviceIdHexStr;
                break;
            }
        }
    }

    // Edge-case
    if (!deviceIdHexStr) {
        if (hmdToConnectTo.name?.startsWith('Dandelion PulseTape')) {
            // Edge-case: In some instances, on iOS, the `localName` seems to get cached as an empty value (device.localName = `null`)
            // This seems to be a bug in the actual OS layer / core bluetooth, as opposed to ble-plx (at least based on a cursory skim
            // of the source code). It is extremely inconsistent in when it happens, and there does not seem to be a way around it, other
            // than things like a hard power-cycle of the phone or other burdensome methods.
            // In these instance, instead of extracting the XMD ID out of the localName / advertising packet, we will connect first
            // and _then_ retrieve the ID via the DEVICE_ID setting after connection (since that doesn't require auth)
            RootLogger.debug(
                'Was not able to extract hex ID out of device, but name matches expected. Proceeding and will extract later out of DEVICE_ID',
            );
        } else {
            const error = `Device name (${deviceNames.join(' | ')}) does not match expected format`;
            RootLogger.error(error);
            assert(!!deviceIdHexStr, error);
        }
    }

    let hmd = await withTimeout(() => hmdToConnectTo.connect(), 8000);

    RootLogger.debug(`HMD connected. Setting MTU`);
    // Upgrade to DLE if possible on Android
    RootLogger.debug(`Connected! MTU = ${hmd.mtu}`);
    if (Platform.OS === 'android') {
        hmd = await hmd.requestMTU(DESIRED_MTU_TO_REQUEST);
        RootLogger.debug(`MTU request completed. New value = ${hmd.mtu}`);
    }

    await hmd.discoverAllServicesAndCharacteristics();
    hmdToConnectTo = await hmdToConnectTo.readRSSI();
    // WARNING: Any characteristic monitoring (which includes those embedded in
    // the constructor init of `wrapDevice`) ***MUST*** come after an awaited
    // call to discoverAllServicesAndCharacteristics, or else you will get errors
    // about characteristics not existing
    const wrappedDevice = wrapDevice({
        device: hmdToConnectTo,
        deviceIdHexStr,
        deviceType: 'HMD',
    });
    if (!deviceIdHexStr) {
        // Give device wrapper a second to auto-fetch device ID
        await delay(1000);
        deviceIdHexStr = await wrappedDevice.utils.getDeviceIdHexStrAsync();
    }
    globalDeviceSubs.unSubscribers.push(() => wrappedDevice.utils.teardown());
    bleState.hmd = shallow({
        bleDevice: hmdToConnectTo,
        wrappedDevice,
        deviceIdHexStr,
    });
    RootLogger.debug(`Device RSSI = ${hmdToConnectTo.rssi}`);
    bleState.hmdRssi.value = hmdToConnectTo.rssi;

    if (IS_DEV) {
        const { serviceUUIDs, id, serviceData } = hmd;
        const chars = await hmd.characteristicsForService(PrimaryServiceUUID);
        RootLogger.debug('Device discovery done', { serviceUUIDs, id, serviceData, chars });
    }

    return { wrappedDevice, deviceIdHexStr };
};

const hmdSystemInit = async ({ wrappedDevice }: { wrappedDevice: WrappedDevice }) => {
    // Make sure that device is configured in ECG mode; in the incorrect
    // mode, multiple aspects of the BLE interface will not function correctly
    const operatingMode = await wrappedDevice.utils.readSetting('OPERATING_MODE');
    if (operatingMode.mode !== OperatingModes.ECG_Mode) {
        await wrappedDevice.utils.writeSetting('OPERATING_MODE', { mode: OperatingModes.ECG_Mode });
    }

    // Make sure that live streaming is disabled
    await wrappedDevice.utils.writeSetting('ENABLE_MEAS_FLOW', { status: 0 });
};
