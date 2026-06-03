import { constructBleManagerInstance } from '@/ble_devices/ble_manager';
import { WrappedDevice } from '@/ble_devices/device_wrapper';
import type { ParsedECGMeasurement, ParsedHistoricalMeasurementData } from '@/common/ble_spec/ble_spec-sensors';
import { computeHistoricalInfo, computeSampleTrackingInfo } from '@/common/ble_spec/ble_spec-sensors';

import type { ParsedMeasurementData, ParsedWrapper } from '@/common/ble_spec/ble_types';

import {
    withLastUpdated as _withLastUpdated,
    drizzleDb,
    ExpoSecureStore,
    expoSQLiteDB,
    IS_ANDROID,
    IS_DEV,
    IS_EMBEDDED_SIMULATOR_FORCED_AVAILABLE,
    IS_SIM,
    IS_TEST,
    LogBox,
    PlatformModule,
    quickBase64,
    WithLastUpdated,
} from '@/common/isomorphic';
import { CRITICAL_BATTERY_DISCHARGE_THRESHOLD, type RecurringTaskID } from '@/constants';
import {
    ContiguousSampleChunk,
    deviceTable,
    recordedSamplesTable,
    recordingSessionsTable,
    recordingStudiesTable,
    simpleKeyValueStoreTable,
    userTable,
} from '@/db/schema';
import { LocalDBModels } from '@/db/types';
import { ERROR_MAPPINGS, ErrorMetaMapping, KnownErrorID, ORDERED_ERROR_IDS } from '@/errors';
import type { HMDInitResults } from '@/init';
import { type GlobalPopupItem } from '@/layouts/GlobalPopups';
import { PermissionsStatusMap } from '@/layouts/PermissionsCheck';
import { getToastManager } from '@/layouts/ToastManagerLoader';
import { API } from '@/utils/api';
import { getMaxLengthCyclicBuffer, RunLengthEncoders } from '@/utils/buffers';
import { getDoPathsMatch } from '@/utils/misc';
import type { BackendModels, BLEDevice, BlePlxStateValue, SchemaPaths } from '@types';
import { BlePlxStateValues } from '@types';
import { DeepSignal, deepSignal, shallow, Shallow } from 'deepsignal/react';
import { and, asc, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import { assert, debounce, Mutex, sumBy } from 'es-toolkit';
import { type BatteryState } from 'expo-battery';
import { type NetworkState } from 'expo-network';
import { Href } from 'expo-router';
import type { ReactNavigationState } from 'expo-router/build/global-state/router-store';
import type { AppStateStatus } from 'react-native';
import { BleManager } from 'react-native-ble-plx';
import { SetOptional } from 'type-fest';
export { drizzleDb, expoSQLiteDB };

const withLastUpdated = <T>(initialValue: T): DeepSignal<WithLastUpdated<T>> => {
    return deepSignal(_withLastUpdated(initialValue));
};

export const LOCKS = {
    GlobalInitLock: new Mutex(),
    GlobalDeviceScanInProgressLock: new Mutex(),
    LiveDataStreamTurnedOn: new Mutex(),
    HistoricalDataAcquisitionInProgress: new Mutex(),
};

export const appState = deepSignal<{
    currentRoute: Href;
    routerState: ReactNavigationState;
}>({
    currentRoute: '/',
    routerState: {
        routes: [],
    },
});

export type TaskInfo = {
    status: 'unset' | 'in_progress' | 'success' | { error: Error };
};

export type TaskState = Record<RecurringTaskID, WithLastUpdated<TaskInfo & { defined: boolean; registered: boolean }>>;

export const backgroundTaskState = deepSignal<TaskState>({
    DEVICE_CHECK_IN_AND_SYNC: withLastUpdated({
        defined: false,
        registered: false,
        status: 'unset',
    }),
    SYSTEM_CHECK: withLastUpdated({
        defined: false,
        registered: false,
        status: 'unset',
    }),
    SERVER_SYNC: withLastUpdated({
        defined: false,
        registered: false,
        status: 'unset',
    }),
});

export const foregroundTaskState = deepSignal<TaskState>({
    DEVICE_CHECK_IN_AND_SYNC: withLastUpdated({
        defined: true,
        registered: false,
        status: 'unset',
    }),
    SYSTEM_CHECK: withLastUpdated({
        defined: true,
        registered: false,
        status: 'unset',
    }),
    SERVER_SYNC: withLastUpdated({
        defined: true,
        registered: false,
        status: 'unset',
    }),
});

export const globalTasksState = deepSignal<{
    appStateStatus: AppStateStatus;
    background: {
        tasks: typeof backgroundTaskState;
        running: boolean;
    };
    liveDataStream: {
        running: boolean;
    };
    readonly appIsForeground: boolean;
}>({
    appStateStatus: 'unknown',
    background: {
        tasks: backgroundTaskState,
        get running(): boolean {
            return Object.values(globalTasksState.background.tasks).some(
                (ts) => ts.value && 'status' in ts.value && ts.value.status === 'in_progress',
            );
        },
    },
    liveDataStream: {
        get running() {
            return liveDataStreamState.currentlyStreaming;
        },
    },
    get appIsForeground(): boolean {
        return globalTasksState.appStateStatus === 'active';
    },
});

export const globalDeviceSubs = deepSignal({
    unSubscribers: [] as Array<() => any>,
});

const _globalFlags = deepSignal({
    // Default to debug UX (including logbox) being off
    showDebugUx: false,
    // Default to demo mode being off
    demoModeEnabled: false,
    useEmbeddedSimulator: false,
});
if (IS_DEV) {
    LogBox.ignoreAllLogs(true);
}

export const globalFlags = deepSignal({
    get demoModeEnabled(): boolean {
        if (IS_DEV) {
            return _globalFlags.demoModeEnabled;
        }
        return false;
    },
    set demoModeEnabled(enable: boolean) {
        if (!IS_DEV) {
            throw new Error('Can not toggle demo in non-dev mode');
        }
        _globalFlags.demoModeEnabled = enable;
    },
    get showDebugUx() {
        if (!IS_DEV) {
            return false;
        }
        return _globalFlags.showDebugUx;
    },
    set showDebugUx(updated) {
        if (!IS_DEV) {
            return;
        }
        _globalFlags.showDebugUx = updated;
        // If hiding dev ux, also hide all log toasts
        LogBox.ignoreAllLogs(!updated);
    },
    get workInProgress() {
        // Any network chatter?
        if (bleComms.commsActive || internetState.comms.commsActive) {
            return true;
        }
        // Is live mode switched on?
        if (liveDataStreamState.currentlyStreaming) {
            return true;
        }
        // Any critical locks / blocking state in use?
        if (initState.globalInitStatus === 'in_progress' || initState.migrationsStatus === 'in_progress') {
            return true;
        }
        return false;
    },
    get useEmbeddedSimulator() {
        // automated tests, and device emulators, _have_ to use the simulator
        if (IS_TEST || IS_SIM) {
            return true;
        }
        if (!IS_DEV && !IS_EMBEDDED_SIMULATOR_FORCED_AVAILABLE) {
            return false;
        }
        return _globalFlags.useEmbeddedSimulator;
    },
    set useEmbeddedSimulator(useSimulator: boolean) {
        if (!IS_DEV && !IS_EMBEDDED_SIMULATOR_FORCED_AVAILABLE) {
            throw new Error('Cannot toggle embedded simulator in non-dev mode when it is not forced available');
        }
        _globalFlags.useEmbeddedSimulator = useSimulator;
    },
});

type MobileProfile = {
    remote_copy_id: string;
    phone_name_or_id: string;
};

export const userState = deepSignal<{
    initialOnboardingCompleted: boolean;
    session_token?: string;
    localDb?: LocalDBModels.User;
    server?: SchemaPaths['/api/mobile/me']['get']['responses']['200']['content']['application/json']['user'];
    mobileProfile?: MobileProfile;
    readonly loggedIn: boolean;
    readonly hasRegisteredClinicCode: boolean;
    readonly erModeEnabled: boolean;
    // utils
    readonly reset: () => void;
    readonly mergeBackendVersion: (
        backend: BackendModels.User & { session?: BackendModels.SessionDetails },
    ) => Promise<void>;
}>({
    initialOnboardingCompleted: false,
    get loggedIn() {
        if (!this.localDb) {
            return false;
        }
        if (!this.localDb.auth_token) {
            return false;
        }
        return !!this.localDb.auth_token.token && this.localDb.auth_token.expires_at_ms > Date.now();
    },
    get hasRegisteredClinicCode() {
        if (this.server && this.server?.clinics.length > 0) {
            return true;
        }
        return false;
    },
    get erModeEnabled(): boolean {
        // A disabled flag being explicitly set should override everything else
        if (bleState.deviceRecord?.er_mode_disabled === true) {
            return false;
        }
        // If there are clinics assigned, and none of them have ER mode enabled, treat this as being disabled
        if (userState.server?.clinics.length) {
            return userState.server.clinics.some((c) => c.er_usage_enabled);
        }

        return true;
    },
    reset: () => {
        userState.session_token = undefined;
        userState.localDb = undefined;
        userState.server = undefined;
        userState.mobileProfile = undefined;
    },
    mergeBackendVersion: async (backendUser) => {
        const {
            email,
            first_name,
            last_name,
            date_of_birth,
            sex_at_birth,
            phone_number,
            id: remote_copy_id,
            session,
        } = backendUser;
        // Some legacy/admin-created users may not have these profile fields set yet.
        // The local DB schema requires non-null values, so normalize with safe fallbacks.
        const normalizedDateOfBirth = date_of_birth || userState.localDb?.date_of_birth || '1900-01-01';
        const normalizedSexAtBirth = sex_at_birth || userState.localDb?.sex_at_birth || 'U';
        const normalizedPhoneNumber = phone_number || userState.localDb?.phone_number || '0000000000';
        const upsertValues: SetOptional<
            Omit<LocalDBModels.User, 'email' | 'createdAt' | 'modifiedAt' | 'id'>,
            'auth_token'
        > = {
            remote_copy_id,
            sync_up_to_date: true,
            first_name,
            last_name,
            sex_at_birth: normalizedSexAtBirth,
            email_confirmed: true,
            date_of_birth: normalizedDateOfBirth,
            phone_number: normalizedPhoneNumber,
        };
        if (session) {
            upsertValues.auth_token = {
                token: session.session_key,
                expires_at_ms: new Date(session.expires_at).getTime(),
            };
        }
        const updatedUser = (
            await drizzleDb
                .insert(userTable)
                .values({
                    email,
                    ...upsertValues,
                })
                .onConflictDoUpdate({
                    target: userTable.email,
                    set: upsertValues,
                })
                .returning()
        )[0];
        userState.server = backendUser;
        userState.localDb = updatedUser;
        userState.session_token = updatedUser.auth_token?.token;
    },
});

type InitStatus = 'unset' | 'in_progress' | 'success' | { error: Error };

export const initState: DeepSignal<{
    globalInitStatus: InitStatus;
    migrationsStatus: InitStatus;
    readonly globalInitCompleted: boolean;
    readonly reset: () => void;
}> = deepSignal({
    globalInitStatus: 'unset',
    migrationsStatus: 'unset',
    get globalInitCompleted() {
        return initState.globalInitStatus !== 'in_progress' && initState.globalInitStatus !== 'unset';
    },
    reset: () => {
        initState.globalInitStatus = 'unset';
        initState.migrationsStatus = 'unset';
    },
});

export const dialogState = deepSignal({
    showDebugPane: false,
    showMainMenuDrawer: false,
    globalPopups: [] as Array<Shallow<GlobalPopupItem>>,
    addPopup: (popup: GlobalPopupItem) => {
        dialogState.globalPopups.push(shallow(popup));
        dialogState.globalPopups = dialogState.globalPopups;
    },
    closeCurrentPopup: () => {
        dialogState.globalPopups = dialogState.globalPopups.slice(1);
    },
    get globalPopupIDs(): string[] {
        return dialogState.globalPopups.map((p) => p.id);
    },
    get currentPopup(): GlobalPopupItem | undefined {
        return dialogState.globalPopups[0];
    },
});

const buildCommsBundle = () => {
    const stateBundle = deepSignal({
        txActive: false,
        _txLastReceivedMs: null as null | number,
        setTxInactive: debounce(() => {
            stateBundle.txActive = false;
        }, 100),
        rxActive: false,
        _rxLastReceivedMs: null as null | number,
        setRxInactive: debounce(() => {
            stateBundle.rxActive = false;
        }, 100),
        onRx: () => {
            stateBundle.rxActive = true;
            stateBundle._rxLastReceivedMs = Date.now();
            stateBundle.setRxInactive();
        },
        onTx: () => {
            stateBundle.txActive = true;
            stateBundle._txLastReceivedMs = Date.now();
            stateBundle.setTxInactive();
        },
        get commsActive() {
            return stateBundle.txActive || stateBundle.rxActive;
        },
    });
    return stateBundle;
};

export const bleComms = buildCommsBundle();

export const internetState = deepSignal({
    comms: buildCommsBundle(),
    network: withLastUpdated(undefined as undefined | NetworkState),
    /**
     * A timestamp for when we last had valid internet access
     */
    lastTimeHadInternetMs: Date.now(),
});

export type SkinPrepStep = `skin-prep-${0 | 1 | 2 | 3}`;

export type InteractivePairingDeviceStateID =
    | 'indeterminate'
    | `unboxing-${0 | 1}`
    | 'waiting_on_warmup_before_power_on'
    | 'pre-scanning'
    | 'scanning'
    | 'triggering_led_pattern'
    | 'waiting_on_device_selection_confirmation'
    | 'device_selection_confirmed'
    | 'connecting'
    // System level checks
    | 'running_device_checks'
    | 'device_checks_complete'
    | SkinPrepStep
    | `placing-${0 | 1}`
    // Signal level checks
    | 'placement-check-running'
    | `placement-results-${'PASS' | 'FAIL'}`
    | 'disconnected'
    | 'warning_before_completing_setup'
    | 'setup_complete';

export interface InteractivePairingState {
    deviceIdsToIgnore: string[];
    hmd: {
        pairingState: InteractivePairingDeviceStateID;
        initRes?: Shallow<HMDInitResults>;
        batteryDischargeCheck: 'unset' | 'PASS' | 'FAIL';
    };
    readonly setupComplete: boolean;
    readonly isInProgress: boolean;
}

export const interactivePairingState: DeepSignal<InteractivePairingState & { readonly reset: () => void }> = deepSignal(
    {
        deviceIdsToIgnore: [],
        hmd: {
            pairingState: 'unboxing-0',
            batteryDischargeCheck: 'unset',
            initRes: undefined,
        },
        get setupComplete(): boolean {
            return interactivePairingState.hmd.pairingState === 'setup_complete';
        },
        get isInProgress(): boolean {
            return (
                interactivePairingState.hmd.pairingState !== 'indeterminate' &&
                interactivePairingState.hmd.pairingState !== 'unboxing-0' &&
                interactivePairingState.hmd.pairingState !== 'unboxing-1' &&
                !interactivePairingState.setupComplete
            );
        },
        reset: () => {
            interactivePairingState.deviceIdsToIgnore = [];
            interactivePairingState.hmd = {
                pairingState: 'unboxing-0',
                batteryDischargeCheck: 'unset',
                initRes: undefined,
            };
        },
    },
);

export const getBleManager = async (config?: { forceRefresh?: boolean }): Promise<BleManager> => {
    const { forceRefresh = false } = config || {};
    let restorationKey = await getBleRestorationKey(false);
    if (bleState.manager !== null) {
        if (!forceRefresh) {
            bleState.bleRadioState = await bleState.manager.state();
            return bleState.manager;
        } else {
            await bleState.manager.destroy();
            // Cache-bust the restoration key
            restorationKey = await getBleRestorationKey(true);
        }
    }

    const freshManager = await constructBleManagerInstance(restorationKey);
    freshManager.onStateChange((updatedState) => {
        bleState.bleRadioState = updatedState;
    }, true);
    bleState._manager = shallow(freshManager);
    assert(bleState.manager !== null, 'Could not instantiate instance');
    return bleState.manager;
};

type BLEState = {
    _manager: null | Shallow<BleManager>;
    /**
     * This value should be kept in-sync with the actual radio state, via an event listener
     *
     * (ie, you should generally not need to run any system check tasks for this to be
     * an updated value)
     */
    bleRadioState: BlePlxStateValue;
    /**
     * This reflects the HMD currently associated with the application,
     * _regardless_ if it is currently connected or not.
     *
     * E.g., on app init, this should be set to the record of the last device
     * connected, even if it can't be auto-reconnected after launch.
     */
    deviceRecord: LocalDBModels.Device | undefined;
    hmd: Shallow<{
        bleDevice: BLEDevice;
        wrappedDevice: WrappedDevice;
        deviceIdHexStr: string;
    }> | null;
    hmdRssi: WithLastUpdated<number | null>;
    hmdBatteryLevel: WithLastUpdated<number | null>;
    authHandShakeState: 'indeterminate' | 'in_progress' | 'failed' | 'success';
    comms: typeof bleComms;
    unexpectedDeviceDisconnect: boolean;
} & Readonly<{
    manager: null | Shallow<BleManager>;
    reset: () => void;
}>;

export let bleState = deepSignal<BLEState>({
    _manager: null,
    get manager(): null | Shallow<BleManager> {
        return bleState._manager;
    },
    bleRadioState: BlePlxStateValues.Unknown,
    deviceRecord: undefined,
    hmd: null,
    authHandShakeState: 'indeterminate',
    comms: bleComms,
    hmdRssi: withLastUpdated(null),
    hmdBatteryLevel: withLastUpdated(null),
    get unexpectedDeviceDisconnect(): boolean {
        return !!bleState.deviceRecord && !bleState.hmd;
    },
    reset: () => {
        bleState._manager = null;
        bleState.bleRadioState = BlePlxStateValues.Unknown;
        bleState.deviceRecord = undefined;
        bleState.hmd = null;
        bleState.authHandShakeState = 'indeterminate';
        bleState.hmdRssi.value = null;
        bleState.hmdBatteryLevel.value = null;
        interactivePairingState.reset();
    },
});

bleState.$hmd?.subscribe((hmd) => {
    if (!hmd) {
        bleState.authHandShakeState = 'indeterminate';
        bleState.hmdRssi.value = null;
    }
});

export const permissionsState = deepSignal({
    checkResults: withLastUpdated<PermissionsStatusMap | undefined>(undefined),
    get bleGranted(): boolean {
        // iOS Simulator cannot provide real BLE stack behavior; treat BLE as granted in dev.
        if (IS_SIM && !IS_TEST) {
            return true;
        }
        return this.checkResults?.value?.bluetooth === 'granted';
    },
    get notificationsGranted(): boolean {
        return this.checkResults?.value?.notifications === 'granted';
    },
});

const getUnsetBatteryState = () => ({
    /**
     * Float, e.g. 0.75999
     */
    batteryLevel: 0.99,
    // 0 = unknown
    batteryState: 0 as BatteryState,
    lowPowerMode: false,
    isBatteryOptimizationEnabled: false,
});

export const mobileDeviceState = deepSignal({
    battery: withLastUpdated(getUnsetBatteryState()),
    systemInfo: undefined as
        | undefined
        | {
              OS_VERSION_NUMBER: number | null;
              Platform: Pick<PlatformModule, 'OS' | 'Version'>;
          },
    reset() {
        this.battery = withLastUpdated(getUnsetBatteryState());
        this.systemInfo = undefined;
    },
});

export const recordingState: DeepSignal<{
    currentRecordingStudy?: {
        record: LocalDBModels.RecordingStudy;
        startTimeMs: number;
    };
    currentRecordingSession?: {
        /**
         * Even though there should just be one recording per-device, in the case
         * of an "interruption" (e.g. user force-killed app and then resumed),
         * we need to track the sum of all previous segments, to add to the
         * current uninterrupted span of time
         */
        previousSessions?: {
            startTimeMs: number;
            approxEndTimeMs: number;
            approxTotalTimeMs: number;
        };
        /**
         * When did the current recording session start (ms timestamp)
         */
        startTimeMs: number;
        /**
         * This should only be set if the recording is complete - not just paused
         * due to disconnection
         */
        endTimeMs?: number;
        /**
         * The _local_ DB session ID
         */
        sessionId: LocalDBModels.RecordingSession['id'];
    };
    /**
     * How many ECG samples have been retrieved, _in total_
     *
     * The main use of this is serving as a reactive dependency that can be used
     * to trigger effects whenever the amount of historical data retrieved changes
     */
    historicalSampleCounter: number;
    readonly totalTimeMs: number;
    readonly refreshTotalTimeCalculation: () => void;
    _totalTimeMs: number;
    readonly getTotalUpTimeMs: () => Promise<number>;
}> = deepSignal({
    historicalSampleCounter: 0,
    _totalTimeMs: 0,
    refreshTotalTimeCalculation: () => {
        const { currentRecordingSession } = recordingState;
        if (!currentRecordingSession) {
            recordingState._totalTimeMs = 0;
            return;
        }
        const prevTimeMs = currentRecordingSession.previousSessions?.approxTotalTimeMs || 0;
        recordingState._totalTimeMs = prevTimeMs + (Date.now() - currentRecordingSession.startTimeMs);
    },
    get totalTimeMs() {
        return recordingState._totalTimeMs;
    },
    getTotalUpTimeMs: async () => {
        const hmd = await LastConnectedHMD.get();
        if (!hmd) {
            return 0;
        }
        return Date.now() - hmd.createdAt.getTime();
    },
});

type ErrorStateMap = {
    readonly [key in KnownErrorID]: ErrorMetaMapping<key> | undefined;
};

export const activeErrors = deepSignal<ErrorStateMap>({
    get permissionsIssue() {
        if (!permissionsState.bleGranted || !permissionsState.notificationsGranted) {
            return ERROR_MAPPINGS.permissionsIssue;
        }
    },
    get internetIssue() {
        const networkStatus = internetState.network.value;
        if (!!networkStatus && (!networkStatus.isConnected || !networkStatus.isInternetReachable)) {
            return ERROR_MAPPINGS.internetIssue;
        }
    },
    get bluetoothRadioIssue() {
        if (bleState.bleRadioState !== 'PoweredOn') {
            return ERROR_MAPPINGS.bluetoothRadioIssue;
        }
    },
    get bluetoothSignalIssue() {
        if (!!bleState.hmd && bleState.hmdRssi.value !== null && bleState.hmdRssi.value < -90) {
            return ERROR_MAPPINGS.bluetoothSignalIssue;
        }
    },
    get hmdDisconnectIssue() {
        if (bleState.unexpectedDeviceDisconnect) {
            return ERROR_MAPPINGS.hmdDisconnectIssue;
        }
    },
    get mobileDeviceBatteryRestrictedIssue() {
        const batteryState = mobileDeviceState.battery.value;
        if (batteryState.lowPowerMode || batteryState.isBatteryOptimizationEnabled) {
            return ERROR_MAPPINGS.mobileDeviceBatteryRestrictedIssue;
        }
    },
    get initError() {
        if (typeof initState.globalInitStatus !== 'string') {
            return ERROR_MAPPINGS.initError;
        }
    },
    get hmdBatteryDepleted() {
        if (!bleState.hmd || typeof bleState.hmdBatteryLevel.value !== 'number') {
            return undefined;
        }
        if (bleState.hmdBatteryLevel.value < CRITICAL_BATTERY_DISCHARGE_THRESHOLD) {
            return ERROR_MAPPINGS.hmdBatteryDepleted;
        }

        return undefined;
    },
    get incompatibleMobileOS() {
        // System info not yet extracted
        if (!mobileDeviceState.systemInfo) {
            return undefined;
        }

        const { OS, Version } = mobileDeviceState.systemInfo.Platform;
        const [major, minor] = Version.toString()
            .split('.')
            .map((e) => parseInt(e, 10));
        // Minimum version is 15.1
        if (OS === 'ios' && ((major === 15 && minor >= 1) || major > 15)) {
            return undefined;
        }
        return ERROR_MAPPINGS.incompatibleMobileOS;
    },
});

export const errorState = deepSignal({
    get activeErrors() {
        return activeErrors;
    },
    activeUnexpectedError: undefined as undefined | ErrorMetaMapping<'UnexpectedError'>,
    /**
     * A list of active errors, ordered by important / level of criticality
     *
     * The ordering can be used when showing errors in a stack or similar scenarios
     */
    get orderedErrorList() {
        return ORDERED_ERROR_IDS.filter((k) => k !== 'UnexpectedError')
            .map((key) => activeErrors[key])
            .filter((e) => e !== undefined);
    },
    get showErrorAlertBar(): boolean {
        // Hide on error pages (doesn't make sense to recursively link to yourself)
        if (getDoPathsMatch([appState.currentRoute, '/errors/AnyError'])) {
            return false;
        }
        // Don't show errors when we are still initializing state
        if (initState.globalInitStatus === 'in_progress' || initState.globalInitStatus === 'unset') {
            return false;
        }
        // If user is not logged in, only show internet issues
        if (!userState.loggedIn && errorState.orderedErrorList.filter((e) => e.id === 'internetIssue').length === 0) {
            return false;
        }
        return errorState.orderedErrorList.some((e) => e !== undefined);
    },
});

export const getOrCreateMobileProfile = async (): Promise<MobileProfile> => {
    if (userState.mobileProfile) {
        return userState.mobileProfile;
    }

    // Check persisted storage
    const storageMapping = KVStoreMappings.MOBILE_PROFILE;
    let mobileProfile = await KeyValueStore.getValue(storageMapping);
    if (!mobileProfile || !mobileProfile.remote_copy_id) {
        const remoteMobileProfile = (await API.getMobileUserInfo()).mobile_app_profile;
        mobileProfile = {
            phone_name_or_id: remoteMobileProfile.phone_name_or_id,
            remote_copy_id: remoteMobileProfile.id,
        };
    }
    await KeyValueStore.setValue(storageMapping, mobileProfile);
    userState.mobileProfile = mobileProfile;
    return mobileProfile;
};

/**
 * Retrieves (and creates if non-existent), the "registration" between the
 * xMD and the mobile app profile
 *
 * This registration is necessary for associating any device information to the
 * originating combination of device and phone
 */
export const getOrCreateDeviceRegistration = async ({
    deviceRecord,
    mobileProfile,
}: {
    deviceRecord?: LocalDBModels.Device;
    mobileProfile?: MobileProfile;
}): Promise<{
    device_remote_copy_id: string;
}> => {
    const user = userState.localDb;
    if (!user) {
        throw new Error('User must be set');
    }
    if (!mobileProfile) {
        mobileProfile = await getOrCreateMobileProfile();
    }
    if (!deviceRecord) {
        deviceRecord = await getActiveDeviceRecord();
    }
    if (deviceRecord.remote_copy_id) {
        return {
            device_remote_copy_id: deviceRecord.remote_copy_id,
        };
    }
    const deviceSpecificProps = IS_ANDROID
        ? {
              android_ble_mac: deviceRecord.bleUUID,
          }
        : {
              ios_ble_uuid: deviceRecord.bleUUID,
          };
    const response = await API.registerDevice({
        mobile_app_profile_id: mobileProfile.remote_copy_id,
        device: {
            ...deviceSpecificProps,
            device_id_hex: deviceRecord.deviceIdHex,
            display_name: deviceRecord.name || deviceRecord.localName || 'UNSET',
            fw_version: deviceRecord.firmware_version,
            manufacturer_data_base64: quickBase64.fromByteArray(deviceRecord.manufacturing_data),
            serial_number_base64: quickBase64.fromByteArray(deviceRecord.serial_number),
            ecg_sample_rate_hz: deviceRecord.ecg_sample_rate_hz,
            er_mode_disabled: deviceRecord.er_mode_disabled,
        },
    });

    await drizzleDb
        .update(deviceTable)
        .set({
            remote_copy_id: response.device.id!,
            configuredSessionDurationInHours: response.device.configured_session_duration_in_hours ?? null,
            sync_up_to_date: true,
        })
        .where(eq(deviceTable.id, deviceRecord.id));

    const { recording_study } = response;

    const newStudyRecord = (
        await drizzleDb
            .insert(recordingStudiesTable)
            .values({
                device: deviceRecord.id,
                user: user.id,
                remote_copy_id: recording_study.id,
                started_at: new Date(recording_study.started_at),
                ended_at: null,
                sync_up_to_date: true,
            })
            .returning()
    )[0];
    recordingState.currentRecordingStudy = {
        record: newStudyRecord,
        startTimeMs: newStudyRecord.createdAt.getTime(),
    };

    return {
        device_remote_copy_id: response.device.id!,
    };
};

export const getRecordingStudy = async (config?: {
    currentDevice?: LocalDBModels.Device;
    forceNewStudy?: boolean;
}): Promise<LocalDBModels.RecordingStudy> => {
    let { currentDevice, forceNewStudy = false } = config || {};
    let studyRecord = recordingState.currentRecordingStudy as LocalDBModels.RecordingStudy | undefined;

    if (studyRecord && studyRecord.remote_copy_id && !studyRecord.ended_at) {
        if (!forceNewStudy) {
            return studyRecord;
        }
    }

    if (!currentDevice) {
        currentDevice = await getActiveDeviceRecord();
    }

    studyRecord = await drizzleDb.query.recordingStudiesTable.findFirst({
        where: eq(recordingStudiesTable.device, currentDevice.id),
        orderBy: [desc(recordingStudiesTable.started_at)],
    });

    if (!studyRecord || !studyRecord.remote_copy_id || !!studyRecord.ended_at) {
        const deviceRegistration = await getOrCreateDeviceRegistration({ deviceRecord: currentDevice });
        const studyResponse = await API.getOrCreateActiveStudy(deviceRegistration.device_remote_copy_id);
        assert(!!studyResponse, 'There must be at least one server-side study');
        assert(userState.localDb, 'User must be set');

        const { started_at, id: remote_copy_id, ended_at } = studyResponse;

        const updatedStudyProps = {
            device: currentDevice.id,
            user: userState.localDb.id,
            started_at: new Date(started_at),
            ended_at: !ended_at ? null : new Date(ended_at),
            remote_copy_id,
            sync_up_to_date: true,
        };

        if (studyRecord && !studyRecord.ended_at) {
            await drizzleDb
                .update(recordingStudiesTable)
                .set(updatedStudyProps)
                .where(eq(recordingStudiesTable.id, studyRecord.id));
            studyRecord = {
                ...studyRecord,
                ...updatedStudyProps,
            };
        } else {
            studyRecord = (await drizzleDb.insert(recordingStudiesTable).values(updatedStudyProps).returning())[0];
        }
    }

    recordingState.currentRecordingStudy = {
        record: studyRecord,
        startTimeMs: studyRecord.createdAt.getTime(),
    };

    return studyRecord;
};

/**
 * This gets the current recording "session" (_not_ study), or creates a new
 * one if there is no longer one in state
 */
export const getOrCreateRecordingSession = async (config?: { forceReCompute?: boolean }) => {
    const { forceReCompute = false } = config || {};
    if (recordingState.currentRecordingSession && !recordingState.currentRecordingSession.endTimeMs && !forceReCompute) {
        return recordingState.currentRecordingSession;
    }

    const recordingStudy = await getRecordingStudy();

    const deviceRecord = await getActiveDeviceRecord();
    assert(userState.localDb, 'User must be set');

    const allPreviousSessions = await drizzleDb.query.recordingSessionsTable.findMany({
        where: and(
            eq(recordingSessionsTable.device, deviceRecord.id),
            eq(recordingSessionsTable.study_id, recordingStudy.id),
        ),
        orderBy: [asc(recordingSessionsTable.createdAt)],
        with: {
            samples: {
                columns: {
                    createdAt: true,
                    start_timestamp_relative_micro_second: true,
                    end_timestamp_relative_microsecond: true,
                    sample_id_start: true,
                    sample_id_end: true,
                },
                orderBy: [asc(recordedSamplesTable.start_timestamp_relative_micro_second)],
            },
        },
    });

    const studyStartedAtMs = recordingStudy.started_at.getTime();

    const allPreviousSessionWithDurations = allPreviousSessions.map((s) => {
        let startTimeMsRelative = s.createdAt.getTime() - studyStartedAtMs;
        const sessionModifiedTimeMs = s.modifiedAt?.getTime();
        let approxEndTimeMsRelative =
            typeof sessionModifiedTimeMs === 'number' ? sessionModifiedTimeMs - studyStartedAtMs : startTimeMsRelative;
        if (s.samples.length) {
            // TODO: handle bigint on both sides
            startTimeMsRelative = Math.round(s.samples[0].start_timestamp_relative_micro_second / 1000);
            approxEndTimeMsRelative = Math.round(
                s.samples[s.samples.length - 1].end_timestamp_relative_microsecond / 1000,
            );
        }
        const startTimeMs = studyStartedAtMs + startTimeMsRelative;
        const approxEndTimeMs = studyStartedAtMs + approxEndTimeMsRelative;
        return {
            ...s,
            startTimeMsRelative,
            startTimeMs,
            approxEndTimeMs,
            approxEndTimeMsRelative,
            approxTotalTimeMs: approxEndTimeMsRelative - startTimeMsRelative,
        };
    });

    const newSession = (
        await drizzleDb
            .insert(recordingSessionsTable)
            .values({
                device: deviceRecord.id,
                user: userState.localDb.id,
                study_id: recordingStudy.id,
            })
            .returning()
    )[0];

    recordingState.currentRecordingSession = {
        sessionId: newSession.id,
        startTimeMs: Date.now(),
        previousSessions:
            allPreviousSessionWithDurations.length === 0
                ? undefined
                : {
                      startTimeMs: allPreviousSessionWithDurations[0].startTimeMs,
                      approxEndTimeMs:
                          allPreviousSessionWithDurations[allPreviousSessionWithDurations.length - 1].approxEndTimeMs,
                      approxTotalTimeMs: sumBy(allPreviousSessionWithDurations, (s) => s.approxTotalTimeMs),
                  },
    };

    recordingState.refreshTotalTimeCalculation();

    return recordingState.currentRecordingSession;
};

export interface MeasurementState {
    parsedWrapper: ParsedWrapper;
    measurement: ParsedMeasurementData;
}

/**
 * This should be roughly equal to 10 MB, with int16s
 */
export const ECG_HISTORICAL_BUFF_LENGTH = 500000;

export const getHistoricalEcgNumBuff = () =>
    getMaxLengthCyclicBuffer<number, null>({
        type: 'max',
        maxLength: ECG_HISTORICAL_BUFF_LENGTH,
    });

export const MIN_ECG_SAMPLE_POINTS_FOR_LIVE_BPM = 800;

// Plan to redraw every 6 seconds, at 400hz, but for now just use full buff
const MAX_ECG_SAMPLE_POINTS_FOR_GRAPH = 31 * 400;

export const liveDataStreamState = deepSignal({
    currentlyStreaming: false,
    lastEcgSample: null as ParsedECGMeasurement['payload_data'] | null,
    ecgNumBuff: {
        updatedAtMs: 0,
        raw: getMaxLengthCyclicBuffer<number, null>({
            type: 'max_looped',
            maxLength: MIN_ECG_SAMPLE_POINTS_FOR_LIVE_BPM,
        }),
        graphValues: getMaxLengthCyclicBuffer<
            {
                value: number;
                beatDetected: boolean;
            },
            null
        >({
            type: 'max_looped',
            maxLength: MAX_ECG_SAMPLE_POINTS_FOR_GRAPH,
        }),
    },
    totalRawSampleCountReceived: 0,
    computed: {
        updatedAtMs: 0,
    } as {
        updatedAtMs: number;
        avgHeartRateBPM?: number;
        temperatureInF?: number;
        stepCount?: number;
    },
    get lastSampleIdxReceived() {
        if (!liveDataStreamState.lastEcgSample) {
            return null;
        }
        return liveDataStreamState.lastEcgSample.sample_id_start + liveDataStreamState.lastEcgSample.data.length;
    },
    reset: () => {
        liveDataStreamState.currentlyStreaming = false;
        liveDataStreamState.computed = {
            updatedAtMs: Date.now(),
        };
        for (const buffKey of ['raw', 'graphValues'] as const) {
            liveDataStreamState.ecgNumBuff[buffKey].clear();
        }
        liveDataStreamState.ecgNumBuff.updatedAtMs = Date.now();
        liveDataStreamState.totalRawSampleCountReceived = 0;
    },
});

export const saveHistoricalDataToDB = async ({
    values,
    deviceRecord,
}: {
    values: ParsedHistoricalMeasurementData[];
    deviceRecord: LocalDBModels.Device;
}) => {
    const session = await getOrCreateRecordingSession();
    const { contiguousBlocks, contiguousSamples } = computeHistoricalInfo(values);
    const sampleRateHz = deviceRecord.ecg_sample_rate_hz;
    const chunks: ContiguousSampleChunk[] = [
        {
            samples: RunLengthEncoders.toPackedArr(contiguousSamples),
            ...computeSampleTrackingInfo({
                blocks: contiguousBlocks,
                sampleRateHz,
            }),
        },
    ];
    await drizzleDb.insert(recordedSamplesTable).values({
        session_id: session.sessionId,
        // 0 = ECG
        sensor_type_id: 0,
        chunks,
        sample_rate_in_hertz: sampleRateHz,
        sample_id_start: chunks[0].sample_id_start,
        start_timestamp_relative_micro_second: values[0].timestamp_relative_ms,
        sample_id_end: chunks[chunks.length - 1].sample_id_end,
        end_timestamp_relative_microsecond: values[0].timestamp_relative_ms + sumBy(chunks, (c) => c.totalMicroSeconds),
    });

    // Force re-compute of session duration, now that samples have been saved
    await getOrCreateRecordingSession({ forceReCompute: true });
};

let _GLOBAL_TRANSACTION_ID = -1;
export const getNewTransactionId = () => ++_GLOBAL_TRANSACTION_ID;

/**
 * WARNING: This throws if you attempt to use it with no _registered_ device
 */
export const getActiveDeviceRecord = async (): Promise<LocalDBModels.Device> => {
    const currentDeviceHexStr = bleState.hmd?.deviceIdHexStr;
    if (currentDeviceHexStr) {
        const deviceRecord = await drizzleDb.query.deviceTable.findFirst({
            where: eq(deviceTable.deviceIdHex, currentDeviceHexStr),
        });
        assert(deviceRecord, 'Device must be set');
        return deviceRecord;
    }

    const lastConnected = await LastConnectedHMD.get();
    assert(!!lastConnected, 'No device registered');
    return lastConnected;
};

/**
 * Keeps the local active device duration aligned with backend clinic configuration.
 * This allows UI and recording checks to react quickly when admins update duration.
 */
export const syncConfiguredDurationFromServer = async (): Promise<void> => {
    const configuredDurationInMinutes = (userState.server?.clinics?.[0] as any)?.configured_session_duration_in_hours;
    if (!configuredDurationInMinutes || configuredDurationInMinutes <= 0) {
        return;
    }

    let activeDevice = bleState.deviceRecord;
    if (!activeDevice) {
        activeDevice = await LastConnectedHMD.get();
    }
    if (!activeDevice) {
        return;
    }

    if (activeDevice.configuredSessionDurationInHours === configuredDurationInMinutes) {
        return;
    }

    await drizzleDb
        .update(deviceTable)
        .set({
            configuredSessionDurationInHours: configuredDurationInMinutes,
            sync_up_to_date: true,
        })
        .where(eq(deviceTable.id, activeDevice.id));

    activeDevice.configuredSessionDurationInHours = configuredDurationInMinutes;
    if (bleState.deviceRecord?.id === activeDevice.id) {
        bleState.deviceRecord.configuredSessionDurationInHours = configuredDurationInMinutes;
    }
};

/**
 * TODO: For right now, this assumes only one device is being tracked
 */

export const LastConnectedHMD = {
    get: async (): Promise<LocalDBModels.Device | undefined> => {
        const deviceRecord = await drizzleDb
            .select()
            .from(deviceTable)
            .where(isNull(deviceTable.terminated_at))
            .orderBy(desc(deviceTable.createdAt))
            .limit(1)
            .get();
        bleState.deviceRecord = deviceRecord;
        return deviceRecord;
    },
    forget: () => {
        bleState.deviceRecord = undefined;
        return drizzleDb.delete(deviceTable).run();
    },
};

type KeyValueStoreMapping<ParsedShape> = {
    encode: (value: ParsedShape) => string | null;
    decode: (value: string | null) => ParsedShape | null;
};

const KeyValueStoreStdHandlers = {
    string: {
        encode: (s) => s,
        decode: (v) => v,
    } satisfies KeyValueStoreMapping<string>,
    boolean: {
        encode: (bool) => (!!bool ? 'TRUE' : 'FALSE'),
        decode: (val) => {
            if (val === null) {
                return val;
            }
            return val === 'TRUE';
        },
    } satisfies KeyValueStoreMapping<boolean>,
    number: {
        encode: (num) => num + '',
        decode: (val) => {
            if (val === null) {
                return val;
            }
            return Number.parseInt(val);
        },
    } satisfies KeyValueStoreMapping<number>,
    jsObject: {
        encode: (val) => JSON.stringify(val),
        decode: (val) => {
            if (val === null) {
                return val;
            }
            return JSON.parse(val);
        },
    } satisfies KeyValueStoreMapping<any>,
};

/**
 * Mapping of persisted storage keys, to their associated value types
 *
 * NOTE: Since the storage backing for this is a simple key-value store that only supports strings,
 * this is intended to help statically catch coding mistakes, where a key is modified without updating
 * the getters or setters and/or adding parsing/encoding logic
 */
export const KVStoreMappings = {
    BLE_RESTORATION_KEY_VERSIONING_INT: {
        storageKey: 'BLE_RESTORATION_KEY_VERSIONING_INT',
        ...KeyValueStoreStdHandlers.number,
    },
    MOBILE_PROFILE: {
        storageKey: 'MOBILE_PROFILE',
        ...(KeyValueStoreStdHandlers.jsObject as KeyValueStoreMapping<MobileProfile>),
    },
    /**
     * This is a unique randomly-generated passphrase to encrypt the user's local sqlite DB
     */
    USERS_UNIQUE_PRIVATE_DB_KEY: {
        storageKey: 'USERS_UNIQUE_PRIVATE_DB_KEY',
        ...KeyValueStoreStdHandlers.string,
    },
    DEVICE_ALIAS_DEV_VER: {
        storageKey: 'DEVICE_ALIAS_DEV_VER',
        ...KeyValueStoreStdHandlers.number,
    },
    /**
     * Utility spot to share values in development, between mobile app and accessible db
     */
    TEMP_DEV_VALUE: {
        storageKey: 'TEMP_DEV_VALUE',
        ...KeyValueStoreStdHandlers.jsObject,
    },
    /**
     * (DEV ONLY) override of the backend base URL
     */
    DEV_OVERRIDE_BACKEND_API_BASE_URL: {
        storageKey: 'DEV_OVERRIDE_BACKEND_API_BASE_URL',
        ...KeyValueStoreStdHandlers.string,
    },
    /**
     * If set to true (and dev flag is set separately), then this engages
     * the use of an embedded BLE manager + peripheral, complete with mock data
     * and (most) of the firmware operations simulated
     */
    DEV_USE_EMBEDDED_SIM: {
        storageKey: 'DEV_USE_EMBEDDED_SIM',
        decode(useSimStr) {
            let useSim = KeyValueStoreStdHandlers.boolean.decode(useSimStr);
            // automated tests, and device emulators, _have_ to use the simulator
            if (IS_TEST || IS_SIM) {
                useSim = true;
            }
            _globalFlags.useEmbeddedSimulator = useSim === true;
            return useSim;
        },
        encode(useSim: boolean) {
            _globalFlags.useEmbeddedSimulator = useSim;
            return KeyValueStoreStdHandlers.boolean.encode(useSim);
        },
    },
    /**
     * Has the main legal disclaimer been displayed?
     */
    INITIAL_LEGAL_DISCLAIMER_ACK: {
        storageKey: 'INITIAL_LEGAL_DISCLAIMER_ACK',
        ...KeyValueStoreStdHandlers.boolean,
    },
    /**
     * Whether or not the user has acknowledged the initial "tips" / IFU
     */
    INITIAL_TIPS_ACK: {
        storageKey: 'INITIAL_TIPS_ACK',
        ...KeyValueStoreStdHandlers.boolean,
    },
    /**
     * This should store the currently installed build version, and can be
     * used to detect when a new version is installed by comparing strings
     */
    INSTALLED_BUILD_STRING: {
        storageKey: 'INSTALLED_BUILD_STRING',
        ...KeyValueStoreStdHandlers.string,
    },
} satisfies Record<string, KeyValueStoreMapping<any> & { storageKey: string }>;

type KeyValueStoreBacking = 'sqlite' | 'keychain';

export type KeyValueStoreMappingsToType = {
    [key in keyof typeof KVStoreMappings]: ReturnType<(typeof KVStoreMappings)[key]['decode']>;
};

/**
 * Simple key-value store, backed by `expo-secure-storage` or the local DB
 */
export class KeyValueStore {
    public static async getValue<KeyValueMapping extends (typeof KVStoreMappings)[keyof typeof KVStoreMappings]>(
        mapping: KeyValueMapping,
        driver: KeyValueStoreBacking = 'sqlite',
    ): Promise<ReturnType<KeyValueMapping['decode']> | null> {
        let rawValue: string | null = null;
        const { storageKey, decode } = mapping;
        if (driver === 'keychain') {
            rawValue = await ExpoSecureStore.getItemAsync(storageKey);
        } else {
            const dbRecord = await drizzleDb.query.simpleKeyValueStoreTable.findFirst({
                where: eq(simpleKeyValueStoreTable.key, mapping.storageKey),
            });
            rawValue = dbRecord?.value || null;
        }
        return decode(rawValue) as ReturnType<KeyValueMapping['decode']> | null;
    }

    public static async setValue<KeyValueMapping extends (typeof KVStoreMappings)[keyof typeof KVStoreMappings]>(
        mapping: KeyValueMapping,
        value: Parameters<KeyValueMapping['encode']>[0],
        driver: KeyValueStoreBacking = 'sqlite',
    ): Promise<void> {
        const { storageKey, encode } = mapping;
        // @ts-expect-error TS doesn't properly narrow `value` type
        const encodedValue = encode(value);

        if (encodedValue === null) {
            return;
        }

        if (driver === 'keychain') {
            ExpoSecureStore.setItem(storageKey, encodedValue);
        } else {
            await drizzleDb
                .insert(simpleKeyValueStoreTable)
                .values({
                    key: storageKey,
                    value: encodedValue,
                })
                .onConflictDoUpdate({
                    target: simpleKeyValueStoreTable.key,
                    set: {
                        value: encodedValue,
                    },
                });
        }
    }

    public static async deleteEntry<KeyValueMapping extends (typeof KVStoreMappings)[keyof typeof KVStoreMappings]>(
        mapping: KeyValueMapping,
        driver: KeyValueStoreBacking = 'sqlite',
    ): Promise<void> {
        if (driver === 'keychain') {
            await ExpoSecureStore.deleteItemAsync(mapping.storageKey);
        } else {
            await drizzleDb
                .delete(simpleKeyValueStoreTable)
                .where(eq(simpleKeyValueStoreTable.key, mapping.storageKey));
        }
    }
}

export const getBleRestorationKey = async (forceNewKey = false) => {
    const storageMapping = KVStoreMappings.BLE_RESTORATION_KEY_VERSIONING_INT;
    const baseKey = 'PULSETAPE_ECG_BLE_RESTORATION_KEY';
    let cacheBustInt = await KeyValueStore.getValue(storageMapping);
    if (cacheBustInt === null || forceNewKey) {
        cacheBustInt = cacheBustInt || 0;
        cacheBustInt++;
        await KeyValueStore.setValue(storageMapping, cacheBustInt);
    }
    return `${baseKey}_${cacheBustInt}`;
};

/**
 * The GlueStack toast hook, exposed as an app-wide global
 *
 * This should be initialized by the ToastManagerLoader component
 */
export let ToastManager = {} as ReturnType<typeof getToastManager>;
