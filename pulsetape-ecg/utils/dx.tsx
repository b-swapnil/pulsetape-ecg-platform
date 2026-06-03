import { CombinedState, getCombinedState, stringifyState } from '@/app/debug/(tabs)/state';
import { MockDevice } from '@/ble_devices';
import { drizzleDb, expoSQLiteDB, IS_DEV, IS_TEST } from '@/common/isomorphic';
import { RootLogger } from '@/common/logging';
import { PopupVariant } from '@/components/Modal';
import { CRITICAL_BATTERY_DISCHARGE_THRESHOLD, LOW_BATTERY_DISCHARGE_THRESHOLD, RecurringTaskID } from '@/constants';
import { deviceTable } from '@/db/schema';
import { globalInit, hmdInit, runDbMigrations, userInit } from '@/init';
import { confirmWithPrompt } from '@/layouts/GlobalPopups';
import { ToastMessageProps } from '@/layouts/ToastManagerLoader';
import {
    bleState,
    dialogState,
    errorState,
    getBleManager,
    getOrCreateRecordingSession,
    globalFlags,
    initState,
    interactivePairingState,
    InteractivePairingState,
    internetState,
    KeyValueStore,
    KVStoreMappings,
    mobileDeviceState,
    permissionsState,
    recordingState,
    ToastManager,
    userState,
} from '@/store';
import { TASK_DEFINITION_OPS } from '@/tasks';
import { HrefString } from '@/types';
import { API } from '@/utils/api';
import { eq } from 'drizzle-orm';
import { assert, clone, delay } from 'es-toolkit';
import { uniqueId } from 'es-toolkit/compat';
import { NetworkStateType } from 'expo-network';
import type { Router } from 'expo-router';
import { getDevToolsPluginClientAsync } from 'expo/devtools';
import { useEffect } from 'react';
import { Text } from 'react-native';
import { SetOptional } from 'type-fest';
import { useIsMounted, type AppRouter } from './hooks';
import { getMobileDeviceAlias, WorkflowRoutes } from './misc';

export const DANGER__getDummyUserData = async () => {
    assert(IS_DEV || IS_TEST, 'You cannot use seed data in non-dev / test mode');
    const deviceAlias = await getMobileDeviceAlias();
    return {
        first_name: 'Mary',
        last_name: 'Shelley',
        date_of_birth: '1797-08-30',
        email: `mary_${Date.now()}@example.com`,
        sex_at_birth: 'F' as const,
        phone_name_or_id: deviceAlias,
        phone_number: '1234445555',
    };
};

const DANGER__seedDummyData = async () => {
    assert(IS_DEV || IS_TEST, 'You cannot run DB seeder in non-dev / test mode');
    const seedUser = await DANGER__getDummyUserData();
    await API.register(seedUser);
};

export const DANGER_resetBLEState = async () => {
    if (bleState.hmd) {
        // Disconnect, but don't "kill" device
        await bleState.hmd.wrappedDevice.cancelConnection();
    }
    bleState.reset();
};

export const DANGER__forceResetDatabase = async (config: {
    seedAfterReset?: boolean;
    router: Router | AppRouter | undefined;
    keepDevice?: boolean;
    runInitAfter?: boolean;
}) => {
    const { seedAfterReset = false, keepDevice = false, runInitAfter = true, router } = config;
    assert(
        IS_DEV || IS_TEST,
        `You cannot run DB reset in non-dev / test mode!\n${JSON.stringify(process.env, null, 2)}`,
    );
    // Drop all tables
    const selectStatement = `'drop table ' || name || ';'`;
    const dropAllTablesSqlRes = (await expoSQLiteDB.getAllAsync(
        `select ${selectStatement} from sqlite_master where type = 'table';`,
    )) as Array<Record<string, string>>;
    if (dropAllTablesSqlRes.length > 0) {
        const dropAllTablesSql = dropAllTablesSqlRes.map((r) => r[selectStatement]).join(' ');
        console.warn(`Dropping tables with SQL: ${dropAllTablesSql}`);
        await expoSQLiteDB.execAsync(dropAllTablesSql);
    }

    initState.migrationsStatus = 'unset';
    await runDbMigrations();

    // Increment device alias, so we don't get unique-key violations when trying to register the
    // same phone name / alias again
    await incrementDeviceAliasVersion();

    try {
        const alreadyConnectedHMD = bleState.hmd;
        userState.reset();
        await DANGER_resetBLEState();

        if (seedAfterReset) {
            await DANGER__seedDummyData();
            await userInit();
            if (alreadyConnectedHMD && keepDevice) {
                await hmdInit({
                    hmdToConnectTo: alreadyConnectedHMD.bleDevice,
                    deviceIdHexStr: alreadyConnectedHMD.deviceIdHexStr,
                });
            }
        } else {
            userState.localDb = undefined;
            userState.server = undefined;
        }

        if (runInitAfter) {
            await globalInit({ reRun: true });

            router?.navigate(WorkflowRoutes.postLaunchInit);
        }
    } catch (err) {
        console.warn(err);
    }
};

export const DANGER__deleteActiveDevice = async (silent = false) => {
    if (!bleState.hmd) {
        ToastManager.show({ variant: 'error', text: 'No device connected' });
        return;
    }
    const { wrappedDevice } = bleState.hmd;
    await wrappedDevice.cancelConnection();
    await drizzleDb.delete(deviceTable).where(eq(deviceTable.deviceIdHex, wrappedDevice.utils.deviceIdHexStr));
    bleState.reset();
};

export const incrementDeviceAliasVersion = async () => {
    if (IS_DEV) {
        return;
    }
    let aliasIncrementor = (await KeyValueStore.getValue(KVStoreMappings.DEVICE_ALIAS_DEV_VER)) || 0;
    aliasIncrementor++;
    await KeyValueStore.setValue(KVStoreMappings.DEVICE_ALIAS_DEV_VER, aliasIncrementor);
};

type SimulateWithTimeout<SimulationType extends string> = {
    command: 'simulate';
    type: SimulationType;
    timeoutMs?: number;
};

type ExpoDevPluginPayload =
    | {
          command: 'simulate';
          type: 'fall' | 'step' | 'low_battery' | 'critical_battery';
      }
    | SimulateWithTimeout<
          | 'disconnect'
          | 'no_internet'
          | 'no_bluetooth'
          | 'notifications_perm_revoked'
          | 'low_signal'
          | 'ble_perm_revoked'
          | 'power_optimizer_on'
          | 'hmd_unreachable'
      >
    | {
          command: 'handlePacket';
          base64: string;
      }
    | {
          command: 'dumpState';
      }
    | {
          command: 'dumpErrors';
      }
    | {
          command: 'refreshAndDumpSession';
      }
    | {
          command: 'dump_nav';
      }
    | {
          command: 'toast';
          msg: string;
          variant?: ToastMessageProps['variant'];
      }
    | {
          command: 'popup';
          variant?: PopupVariant;
      }
    | {
          command: 'setBackendAPIOverride';
          backendBaseUrl: string;
      }
    | {
          command: 'navigate';
          routeString: HrefString;
          clear?: boolean;
      }
    | {
          command: 'jumpToSetupStep';
          pairingState: InteractivePairingState['hmd']['pairingState'];
      }
    | {
          command: 'runTask';
          taskID: RecurringTaskID;
      }
    | {
          command: 'throwException';
      }
    | {
          command: 'resetDemo';
      };

const simulateDisconnect = async (evt: SimulateWithTimeout<'disconnect'>) => {
    if (!bleState.hmd) {
        ToastManager.show({ variant: 'error', text: 'No device connected' });
        return;
    }
    const bleUUID = bleState.hmd.bleDevice.id;
    await bleState.hmd.wrappedDevice.cancelConnection();
    bleState.hmd = null;
    evt.timeoutMs &&
        setTimeout(async () => {
            const bleManager = await getBleManager();
            const hmdToConnectTo = await bleManager.connectToDevice(bleUUID);
            await hmdInit({ hmdToConnectTo });
        }, evt.timeoutMs);
};

export const DANGER__forceThrowException = () => {
    // WARNING: This needs to be tracked outside the ExplodingComponent inner logic,
    // since that component will get rendered as separate instances via the dialogue queue
    let hasThrown = false;

    const ExplodingComponent = () => {
        const isMounted = useIsMounted();
        useEffect(() => {
            if (hasThrown || !isMounted) {
                return;
            }
            hasThrown = true;
            throw new Error('kaboom');
        }, [isMounted]);
        return <Text>Error thrown!</Text>;
    };

    dialogState.addPopup({
        id: uniqueId(),
        variant: 'sticky',
        content: {
            children: <ExplodingComponent />,
        },
        dismissible: true,
    });
};

/**
 * This hooks us into Expo's DevTools websocket system, without requiring us to
 * build and package an entire custom plugin. To use this system, open a websocket
 * connection to the Expo broadcast endpoint and send a correctly encoded message
 */
export const registerCustomDevListeners = async ({ router }: { router?: Router | AppRouter }) => {
    const customPluginName = 'pulsetape-expo-plugin';
    const client = await getDevToolsPluginClientAsync(customPluginName);

    client.addMessageListener('message', async (evt: ExpoDevPluginPayload) => {
        console.log('evt', evt);
        if (!('command' in evt)) {
            return;
        }

        let acked = false;
        const sendResponse = (simplifiedPayload: Record<string, any> = { msg: 'ACK' }) => {
            // Note: This produces a message on the other end of format:
            // {
            //   messageKey: { pluginName: customPluginName, method: 'message' },
            //   payload
            // }
            client.sendMessage('message', simplifiedPayload);
            acked = true;
        };

        const navigate = async (
            evt: SetOptional<Extract<ExpoDevPluginPayload, { command: 'navigate' }>, 'command'>,
        ) => {
            assert(!!router && !!evt.routeString, 'routeString & router must be defined');
            let usedMethod = 'navigate';
            if ('unsafeNavigate' in router) {
                if (evt.clear) {
                    router.clear(evt.routeString as any);
                    usedMethod = 'clear';
                } else {
                    router.unsafeNavigate(evt.routeString);
                    usedMethod = 'unsafeNavigate';
                }
            } else {
                router.navigate(evt.routeString);
            }
            sendResponse({ usedMethod });
        };

        // Process commands that don't require a device be present
        if (evt.command === 'throwException') {
            DANGER__forceThrowException();
            sendResponse({ msg: 'Exception thrown' });
        } else if (evt.command === 'resetDemo') {
            try {
                await DANGER__forceResetDatabase({ router: undefined, seedAfterReset: false });
                await Promise.all([globalInit({ reRun: true }), delay(500)]);
                globalFlags.demoModeEnabled = true;
                navigate({ routeString: '/' });
                sendResponse({ msg: 'Demo reset!' });
            } catch (err) {
                sendResponse({ err: `Failed to reset demo: ${err instanceof Error ? err.message : String(err)}` });
            }
        } else if (evt.command === 'dump_nav') {
            if (!router || !('unsafeNavigate' in router)) {
                sendResponse({ msg: 'No App Router loaded' });
            } else {
                const navState = router.navigation.getState();
                const allRoutesList = navState?.routes[0].state?.routeNames;
                // This is really the only one that seems to matter
                const nestedNavState = navState?.routes[0].state;
                sendResponse({
                    nav: navState,
                    nestedNavState,
                    allRoutesList,
                });
            }
        } else if (evt.command === 'dumpState' || evt.command === 'dumpErrors') {
            let combinedState: Partial<CombinedState>;
            if (evt.command === 'dumpState') {
                combinedState = getCombinedState();
            } else {
                combinedState = { errorState };
            }
            const stringifiedState = stringifyState(combinedState);
            RootLogger.debug(stringifiedState);
            // Round trip it
            sendResponse(JSON.parse(stringifiedState));
        } else if (evt.command === 'refreshAndDumpSession') {
            const session = await getOrCreateRecordingSession({ forceReCompute: true });
            const stringifiedState = stringifyState({
                recordingState: { currentRecordingSession: session, totalTimeMs: recordingState.totalTimeMs },
            } as CombinedState);
            RootLogger.debug(stringifiedState);
            // Round trip it
            sendResponse(JSON.parse(stringifiedState));
        } else if (evt.command === 'toast') {
            ToastManager.show({
                variant: evt.variant || 'default',
                text: evt.msg,
            });
            sendResponse();
        } else if (evt.command === 'popup') {
            confirmWithPrompt({
                title: 'Test popup',
                bodyMessage: 'This is a test.',
                variant: evt.variant || 'sticky',
            });
            sendResponse();
        } else if (evt.command === 'setBackendAPIOverride') {
            const oldAPIBase = API.backendBaseUrl;
            if (evt.backendBaseUrl === oldAPIBase) {
                ToastManager.show({
                    variant: 'warning',
                    text: `API was already set to ${evt.backendBaseUrl}`,
                    asPopup: false,
                });
                sendResponse();
                return;
            }
            assert(!!evt.backendBaseUrl && evt.backendBaseUrl.startsWith('http'), 'Invalid base URL');
            await KeyValueStore.setValue(KVStoreMappings.DEV_OVERRIDE_BACKEND_API_BASE_URL, evt.backendBaseUrl);
            API.backendBaseUrl = evt.backendBaseUrl;
            sendResponse();
            ToastManager.show({
                variant: 'success',
                text: `API updated: '${oldAPIBase}' -> '${evt.backendBaseUrl}'`,
                asPopup: false,
            });
        } else if (evt.command === 'navigate') {
            navigate(evt);
        } else if (evt.command === 'runTask') {
            if (evt.taskID in TASK_DEFINITION_OPS) {
                TASK_DEFINITION_OPS[evt.taskID]({ initiator: 'APP_FOREGROUND' });
                sendResponse({ msg: `Triggered task ${evt.taskID}` });
            } else {
                sendResponse({ err: `Invalid task ID of ${evt.taskID}` });
            }
        } else if (evt.command === 'jumpToSetupStep') {
            interactivePairingState.hmd.pairingState = evt.pairingState;
            navigate({
                routeString: '/pairing/step1_primary',
            });
        }

        if (acked) {
            return;
        }

        // Check for device before processing commands that require one be present
        const { wrappedDevice } = bleState.hmd || {};
        if (!wrappedDevice) {
            return sendResponse({ msg: `Could not execute command ${evt.command}; no device connected.` });
        }

        if (evt.command === 'simulate') {
            if (evt.type === 'low_battery' || evt.type === 'critical_battery') {
                let hmdBatteryLevel =
                    evt.type === 'low_battery'
                        ? LOW_BATTERY_DISCHARGE_THRESHOLD - 1
                        : CRITICAL_BATTERY_DISCHARGE_THRESHOLD - 1;
                if (bleState.hmd && bleState.hmd.bleDevice instanceof MockDevice) {
                    bleState.hmd.bleDevice.simulate[evt.type === 'low_battery' ? 'lowBattery' : 'criticalBattery']();
                    hmdBatteryLevel = (await bleState.hmd.wrappedDevice.utils.readSetting('BATTERY_STATUS')).level;
                }
                bleState.hmdBatteryLevel.value = hmdBatteryLevel;
            } else if (evt.type === 'fall' || evt.type === 'step') {
                await wrappedDevice.utils.simulate(evt.type);
            } else if (evt.type === 'no_bluetooth') {
                bleState.bleRadioState = 'PoweredOff';
                evt.timeoutMs &&
                    setTimeout(() => {
                        bleState.bleRadioState = 'PoweredOn';
                    }, evt.timeoutMs);
            } else if (evt.type === 'no_internet') {
                const currentState = internetState.network.value;
                internetState.network.value = {
                    type: NetworkStateType.WIFI,
                    isConnected: true,
                    isInternetReachable: false,
                };
                evt.timeoutMs &&
                    setTimeout(() => {
                        internetState.network.value = currentState;
                    }, evt.timeoutMs);
            } else if (evt.type === 'notifications_perm_revoked') {
                permissionsState.checkResults.value = {
                    bluetooth: permissionsState.checkResults.value?.bluetooth || 'indeterminate',
                    notifications: 'denied',
                };
                evt.timeoutMs &&
                    setTimeout(() => {
                        permissionsState.checkResults.value = {
                            bluetooth: permissionsState.checkResults.value?.bluetooth || 'indeterminate',
                            notifications: 'granted',
                        };
                    }, evt.timeoutMs);
            } else if (evt.type === 'ble_perm_revoked') {
                permissionsState.checkResults.value = {
                    bluetooth: 'denied',
                    notifications: permissionsState.checkResults.value?.notifications || 'indeterminate',
                };
                evt.timeoutMs &&
                    setTimeout(() => {
                        permissionsState.checkResults.value = {
                            bluetooth: 'granted',
                            notifications: permissionsState.checkResults.value?.notifications || 'indeterminate',
                        };
                    }, evt.timeoutMs);
            } else if (evt.type === 'power_optimizer_on') {
                const currentBatteryState = clone(mobileDeviceState.battery.value);
                mobileDeviceState.battery.value = {
                    batteryLevel: 0.5,
                    batteryState: 1,
                    lowPowerMode: true,
                    isBatteryOptimizationEnabled: true,
                };
                evt.timeoutMs &&
                    setTimeout(() => {
                        mobileDeviceState.battery.value = currentBatteryState;
                    }, evt.timeoutMs);
            } else if (evt.type === 'low_signal') {
                const originalStrength = bleState.hmdRssi.value;
                bleState.hmdRssi.value = -120;
                evt.timeoutMs &&
                    setTimeout(() => {
                        bleState.hmdRssi.value = originalStrength;
                    }, evt.timeoutMs);
            } else if (evt.type === 'disconnect') {
                simulateDisconnect(evt as SimulateWithTimeout<'disconnect'>);
            } else if (evt.type === 'hmd_unreachable') {
                const hmdDevice = bleState.hmd?.bleDevice;
                if (!(hmdDevice instanceof MockDevice)) {
                    return sendResponse({ err: 'Cannot simulate unreachable HMD for a real device' });
                }
                hmdDevice.isConnectable = false;
                simulateDisconnect({
                    command: 'simulate',
                    type: 'disconnect',
                    // Note: This means that a reconnect will have to happen with the period retry mechanism,
                    // or by explicitly calling a reconnect function
                    timeoutMs: undefined,
                });
                evt.timeoutMs &&
                    setTimeout(async () => {
                        hmdDevice.isConnectable = true;
                    }, evt.timeoutMs);
            }
            sendResponse({ msg: `Successfully simulated a ${evt.type} event.` });
        } else if (evt.command === 'handlePacket') {
            wrappedDevice.utils.handleBleChar(null, {
                value: evt.base64,
            });
            sendResponse({ msg: 'Packet injected' });
        }

        if (!acked) {
            return sendResponse({ msg: `Could not handle ${evt.command}` });
        }
    });
    await client.initAsync();
    RootLogger.info('Initialized custom expo plugin');
};
