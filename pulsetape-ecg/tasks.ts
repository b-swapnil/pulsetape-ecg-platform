import { AppState, ExpoNotifications, ExpoTaskManager, IS_DEV, OS_VERSION_NUMBER, Platform } from '@/common/isomorphic';
import { Logger } from '@logtape/logtape';
import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import { assert, capitalize, delay, flatten, mean, Mutex, omit, sumBy, upperCase } from 'es-toolkit';
import * as BackgroundTask from 'expo-background-task';
import { BackgroundTaskResult } from 'expo-background-task';
import * as Battery from 'expo-battery';
import * as Network from 'expo-network';
import { createPanTompkinsDetector } from 'pan-tompkins-nitro';
import { ExtractStrict } from 'type-fest';
import { DeviceUtils, WrappedDevice } from './ble_devices/device_wrapper';
import { ecgADCValToMV } from './common/ble_spec/ble_spec-sensors';
import { RootLogger, TaskLogger } from './common/logging';
import { FOREGROUND_TASK_INTERVAL_MINUTES, RECURRING_TASK_IDS, RecurringTaskID, WARNING_MESSAGES } from './constants';
import {
    CheckInInitiator,
    deviceTable,
    deviceCheckInTable,
    liveDataStreamUsageTable,
    recordedSamplesTable,
    recordingSessionsTable,
    recordingStudiesTable,
    symptomTrackerTable,
} from './db/schema';
import { LocalDBModels } from './db/types';
import { globalInit, hmdInit } from './init';
import { checkPermissions } from './layouts/PermissionsCheck';
import {
    backgroundTaskState,
    bleState,
    drizzleDb,
    foregroundTaskState,
    getBleManager,
    getOrCreateMobileProfile,
    getRecordingStudy,
    globalTasksState,
    internetState,
    LastConnectedHMD,
    liveDataStreamState,
    LOCKS,
    mobileDeviceState,
    permissionsState,
    saveHistoricalDataToDB,
    ToastManager,
    userState,
    recordingState,
} from './store';
import { BlePlxStateValues } from './types';
import { API } from './utils/api';
import { showNotification } from './utils/misc';
import { StreamingPanTompkinsPreprocessor } from './utils/processing';

export const getActiveHMDRecord = async (): Promise<LocalDBModels.Device | undefined> => {
    if (bleState.hmd) {
        return bleState.hmd.wrappedDevice.utils.getDeviceRecord();
    }
    return LastConnectedHMD.get();
};

export const getOrReConnectActiveHMD = async (): Promise<{
    connectedDevice?: WrappedDevice;
    deviceRecord?: LocalDBModels.Device;
}> => {
    if (bleState.hmd) {
        const deviceRecord = await bleState.hmd.wrappedDevice.utils.getDeviceRecord();
        return {
            connectedDevice: bleState.hmd.wrappedDevice,
            deviceRecord,
        };
    }

    const bleManager = await getBleManager();
    if (bleState.bleRadioState === BlePlxStateValues.Unsupported) {
        TaskLogger.warn('BLE-PLX is reporting "Unsupported" state. Force-refreshing...');
        await getBleManager({ forceRefresh: true });
    }
    if (bleState.bleRadioState !== BlePlxStateValues.PoweredOn) {
        throw new Error(`Invalid BLE Radio state = ${bleState.bleRadioState}`);
    }
    const lastConnected = await LastConnectedHMD.get();
    if (!lastConnected) {
        TaskLogger.info('No known HMDs to reconnect to');
        return {};
    }
    // See if we can reconnect
    TaskLogger.info(`Attempting reconnect to ${lastConnected.deviceIdHex}`);
    const hmd = await bleManager.connectToDevice(lastConnected.bleUUID);
    const hmdInitRes = await hmdInit({ hmdToConnectTo: hmd, deviceRecord: lastConnected });
    const connectedDevice = hmdInitRes.wrappedDevice;
    return {
        connectedDevice,
        deviceRecord: lastConnected,
    };
};

const shouldAutoEndRecording = async (deviceRecord: LocalDBModels.Device): Promise<boolean> => {
    if (!userState.initialOnboardingCompleted) {
        TaskLogger.debug('Skipping auto-end check: onboarding not completed yet.');
        return false;
    }
    if (!recordingState.currentRecordingSession || !!recordingState.currentRecordingSession.endTimeMs) {
        TaskLogger.debug('Skipping auto-end check: no active recording session.');
        return false;
    }

    const configuredDurationInMinutes =
        (userState.server?.clinics[0] as any)?.configured_session_duration_in_hours ??
        deviceRecord.configuredSessionDurationInHours;
    if (!configuredDurationInMinutes || configuredDurationInMinutes <= 0) {
        TaskLogger.debug('Skipping auto-end check: configured duration is missing or invalid', {
            configuredDurationInMinutes,
            clinicDuration: (userState.server?.clinics[0] as any)?.configured_session_duration_in_hours,
            deviceDuration: deviceRecord.configuredSessionDurationInHours,
        });
        return false;
    }
    const recordingStudy = await getRecordingStudy({ currentDevice: deviceRecord });
    if (recordingStudy.ended_at) {
        TaskLogger.debug('Skipping auto-end check: study already ended', {
            endedAt: recordingStudy.ended_at,
        });
        return false;
    }
    // Refresh the session clock before evaluating thresholds.
    recordingState.refreshTotalTimeCalculation();
    const thresholdMs = configuredDurationInMinutes * 60 * 1000;
    const elapsedUiMs = recordingState.totalTimeMs;
    // Prefer session-clock timing for auto-end to match what user sees on dashboard.
    // Fall back to study-start timing only if session clock has not started yet.
    const reachedConfiguredDuration =
        elapsedUiMs > 0
            ? elapsedUiMs >= thresholdMs
            : hasRecordingReachedConfiguredDuration({
                  startedAt: recordingStudy.started_at,
                  configuredDurationInMinutes,
              });

    TaskLogger.info('Auto-end evaluation', {
        configuredDurationInMinutes,
        startedAt: recordingStudy.started_at,
        elapsedStudyMs: Date.now() - recordingStudy.started_at.getTime(),
        elapsedUiMs,
        reachedConfiguredDuration,
    });

    return reachedConfiguredDuration;
};

export const hasRecordingReachedConfiguredDuration = ({
    startedAt,
    configuredDurationInMinutes,
    nowMs = Date.now(),
}: {
    startedAt: Date;
    configuredDurationInMinutes: number;
    nowMs?: number;
}) => {
    if (configuredDurationInMinutes <= 0) {
        return false;
    }
    const elapsedMs = nowMs - startedAt.getTime();
    return elapsedMs >= configuredDurationInMinutes * 60 * 1000;
};

const completeRecordingForConfiguredDuration = async ({
    connectedDevice,
    deviceRecord,
}: {
    connectedDevice: WrappedDevice;
    deviceRecord: LocalDBModels.Device;
}) => {
    const endedAt = new Date();
    const deviceIdHexStr = deviceRecord.deviceIdHex;

    showNotification({
        title: 'PulseTape recording complete',
        body: 'Your configured recording duration has been reached. We are ending the session now.',
        interruptionLevel: 'timeSensitive',
    });

    if (deviceRecord.remote_copy_id) {
        try {
            const endedStudy = await API.endStudy(deviceRecord.remote_copy_id);
            await drizzleDb
                .update(recordingStudiesTable)
                .set({
                    ended_at: new Date(endedStudy.ended_at || endedAt.toISOString()),
                    sync_up_to_date: true,
                })
                .where(eq(recordingStudiesTable.remote_copy_id, endedStudy.id));
        } catch (err) {
            TaskLogger.warn(`Failed to end study on backend: ${err}`, { err });
        }
    }

    await drizzleDb
        .update(recordingStudiesTable)
        .set({
            ended_at: endedAt,
            sync_up_to_date: true,
        })
        .where(and(eq(recordingStudiesTable.device, deviceRecord.id), isNull(recordingStudiesTable.ended_at)));

    await connectedDevice.utils.writeSetting('OPERATING_STATE', { state: 1 }).catch((err) => {
        TaskLogger.warn(`Failed to send device power-off command: ${err}`, { err });
    });

    await drizzleDb
        .update(deviceTable)
        .set({
            terminated_at: endedAt,
        })
        .where(eq(deviceTable.id, deviceRecord.id));
    if (recordingState.currentRecordingSession) {
        recordingState.currentRecordingSession.endTimeMs = endedAt.getTime();
    }
    if (recordingState.currentRecordingStudy?.record) {
        recordingState.currentRecordingStudy.record.ended_at = endedAt;
    }

    TaskLogger.info(`Recording completed and device terminated for ${deviceIdHexStr}`);
};

/**
 * Light-weight foreground enforcement that immediately stops recording when the
 * configured duration has been reduced below current elapsed duration.
 */
export const enforceConfiguredDurationStopIfNeeded = async (): Promise<boolean> => {
    const connectedDevice = bleState.hmd?.wrappedDevice;
    const deviceRecord = bleState.deviceRecord;
    if (!connectedDevice || !deviceRecord || deviceRecord.terminated_at) {
        return false;
    }
    if (!userState.initialOnboardingCompleted) {
        return false;
    }
    if (!recordingState.currentRecordingSession || !!recordingState.currentRecordingSession.endTimeMs) {
        return false;
    }

    const shouldAutoEnd = await shouldAutoEndRecording(deviceRecord);
    if (!shouldAutoEnd) {
        return false;
    }

    await completeRecordingForConfiguredDuration({ connectedDevice, deviceRecord });
    return true;
};

/**
 * Runs various system-level or system-related checks (internet connectivity, BLE radio, etc.)
 *
 * Some of these checks are redundant in that we have listeners / subscriptions to changes in the
 * underlying values (setup in the global init) - however, these become non-redundant if the app
 * is in the background and stops receiving events, thus, good to have.
 */
export const runSystemChecks = async () => {
    TaskLogger.info('Running runSystemChecks');

    const appState = AppState.currentState;
    globalTasksState.appStateStatus = appState;
    const appIsForeground = appState === 'active';

    // Notifications + permissions checks should happen first, in case we need to trigger
    // notifications on other checks
    try {
        const updatedPermissions = await checkPermissions();
        permissionsState.checkResults.value = updatedPermissions;

        if (updatedPermissions.notifications !== 'granted') {
            TaskLogger.warn('Missing notification permissions!');
        } else {
            ExpoNotifications.setNotificationHandler({
                handleNotification: async () => ({
                    shouldPlaySound: true,
                    shouldShowBanner: true,
                    shouldShowList: true,
                    shouldSetBadge: true,
                }),
                handleSuccess(notificationId) {
                    RootLogger.debug(`Notification ${notificationId} successfully shown`);
                },
                handleError(notificationId, error) {
                    RootLogger.error(`Error showing notification ${notificationId}: ${error}`);
                },
            });
            TaskLogger.debug('Notification handler set (setNotificationHandler called)');
        }
    } catch (err) {
        TaskLogger.error(err + '');
    }

    await Promise.allSettled([
        (async () => {
            const now = Date.now();
            const networkState = await Network.getNetworkStateAsync();
            internetState.network.value = networkState;

            // If it has been over an hour without internet access, trigger a
            // notification
            if (networkState.isConnected && networkState.isInternetReachable) {
                internetState.lastTimeHadInternetMs = now;
            } else {
                const elapsedMinutesSinceLastHadInternet = (now - internetState.lastTimeHadInternetMs) / (1000 * 60);
                if (elapsedMinutesSinceLastHadInternet >= 60) {
                    showNotification({
                        title: 'No Internet Connectivity',
                        interruptionLevel: 'timeSensitive',
                    });
                }
            }
        })(),

        // PHONE / DCD power checks
        (async () => {
            const isBatteryOptimizationEnabled = await Battery.isBatteryOptimizationEnabledAsync();
            const powerState = await Battery.getPowerStateAsync();
            mobileDeviceState.battery.value = {
                ...powerState,
                isBatteryOptimizationEnabled,
            };

            const mobileDeviceBatteryRestricted = powerState.lowPowerMode || isBatteryOptimizationEnabled;
            if (mobileDeviceBatteryRestricted) {
                TaskLogger.warn('User has battery optimization on');
                if (appIsForeground) {
                    ToastManager.show({
                        variant: 'warning',
                        text: WARNING_MESSAGES.restrictedBattery,
                    });
                } else {
                    // WARNING: Depending on the level of battery optimization, this might do nothing / noop
                    // For example, currently "Low Power Mode" on iOS disrupts the normal operation of push
                    // notifications, so this doesn't do anything in that scenario
                    showNotification({
                        title: WARNING_MESSAGES.restrictedBattery,
                        interruptionLevel: 'critical',
                    });
                }
            }
        })(),

        // Bluetooth radio checks / updates
        (async () => {
            const bleManager = await getBleManager({ forceRefresh: false });
            const bleRadioState = await bleManager.state();
            bleState.bleRadioState = bleRadioState;
            if (bleRadioState === 'Unsupported') {
                TaskLogger.warn('BLE-PLX is reporting "Unsupported" state. Force-refreshing...');
                await getBleManager({ forceRefresh: true });
            }
            if (!bleState.hmd) {
                return;
            }
            const updatedRssi = (await bleState.hmd.bleDevice.readRSSI()).rssi;
            bleState.hmdRssi.value = updatedRssi;
        })(),

        // OS / SDK / mobile compat checks
        (async () => {
            mobileDeviceState.systemInfo = {
                Platform: { OS: Platform.OS, Version: Platform.Version },
                OS_VERSION_NUMBER,
            };
        })(),
    ]);
};

const SharedTaskLocks: Record<RecurringTaskID, Mutex> = {
    DEVICE_CHECK_IN_AND_SYNC: new Mutex(),
    SYSTEM_CHECK: new Mutex(),
    SERVER_SYNC: new Mutex(),
};

class TaskManager {
    static TASKS_DEFINED = {
        foreground: false,
        background: false,
    };
    static TASK_DEFINITIONS: Record<
        'foreground' | 'background',
        Partial<Record<RecurringTaskID, () => Promise<BackgroundTaskResult> | undefined>>
    > = {
        background: {},
        foreground: {},
    };
    static TIMERS: Record<RecurringTaskID, number | null> = {
        DEVICE_CHECK_IN_AND_SYNC: null,
        SYSTEM_CHECK: null,
        SERVER_SYNC: null,
    };
    readonly logger: Logger;
    readonly LOCKS: { REGISTRATION: Mutex };

    constructor(public readonly type: 'foreground' | 'background') {
        this.logger = RootLogger.getChild(`${capitalize(type)}TaskManager`);
        this.LOCKS = { REGISTRATION: new Mutex() };
    }

    public get state() {
        return this.type === 'foreground' ? foregroundTaskState : backgroundTaskState;
    }

    /**
     * Defines the task IDs and corresponding implementations (function bodies),
     * at a global level. Should be called _outside_ React render context
     */
    public defineTasks() {
        if (TaskManager.TASKS_DEFINED[this.type]) {
            return;
        }

        for (const [_taskId, op] of Object.entries(TASK_DEFINITION_OPS)) {
            const taskId = _taskId as RecurringTaskID;

            const taskDefinition = async () => {
                const taskState = this.state[taskId];
                const lock = SharedTaskLocks[taskId];
                if (lock.isLocked) {
                    return BackgroundTaskResult.Success;
                }
                let result = BackgroundTaskResult.Success;

                // Check if the task runner type does not match the current environment
                if (this.type === 'background' && globalTasksState.appIsForeground) {
                    this.logger.debug(`Skipping running ${taskId}, in ${this.type}; app is in foreground`);
                    return result;
                }

                try {
                    await lock.acquire();

                    this.logger.debug(`Running ${taskId}, in ${this.type}`);
                    taskState.value.status = 'in_progress';

                    await op({
                        initiator: this.type === 'background' ? 'APP_BACKGROUND_TASK' : 'APP_FOREGROUND',
                    });

                    taskState.value.status = 'success';
                } catch (err) {
                    result = BackgroundTaskResult.Failed;
                    const error = err instanceof Error ? err : new Error(err + '');
                    taskState.value.status = { error };
                } finally {
                    lock.release();
                    return result;
                }
            };
            TaskManager.TASK_DEFINITIONS[this.type][taskId] = taskDefinition;

            if (this.type === 'background') {
                ExpoTaskManager.defineTask(taskId, taskDefinition);
                backgroundTaskState[taskId].value = {
                    ...backgroundTaskState[taskId].value,
                    defined: true,
                };
            }
        }

        TaskManager.TASKS_DEFINED[this.type] = true;
    }

    /**
     * Registers _already defined_ tasks, for the OS to periodically
     * call
     */
    public async registerTasks() {
        if (this.LOCKS.REGISTRATION.isLocked) {
            this.logger.warn(`Attempted to register ${this.type} tasks while registration lock is held`);
            return;
        }
        await this.LOCKS.REGISTRATION.acquire();
        for (const _key in RECURRING_TASK_IDS) {
            const taskId = _key as RecurringTaskID;
            const taskState = this.state[taskId];
            if (!taskState.value.defined) {
                TaskLogger.warn(`Task ${taskId} is declared, but not defined.`);
                continue;
            }
            // Skip already registered tasks
            if (taskState.value.registered) {
                TaskLogger.warn(`Task ${taskId} is already registered, skipping re-registration.`);
                continue;
            }
            if (this.type === 'background') {
                // Background tasks are registered indirectly - instead of passing a reference to the function,
                // we pass an ID for an already registered task definition
                await BackgroundTask.registerTaskAsync(taskId, {
                    // Warning: This is the _absolute_ smallest interval we can request,
                    // and it _still_ is not guaranteed to be granted
                    minimumInterval: 15,
                });
            } else {
                const foregroundIntervalMs = FOREGROUND_TASK_INTERVAL_MINUTES * 60 * 1000;

                const taskWrapper = async () => {
                    const taskDefinition = TaskManager.TASK_DEFINITIONS[this.type][taskId];
                    if (!taskState.value.registered || !taskDefinition) {
                        this.logger.warn(`Tried to register task ${taskId}, but task is not yet defined.`);
                        return;
                    }

                    if (!globalTasksState.appIsForeground) {
                        this.logger.warn(
                            `Skipping running ${taskId} inside ForegroundTaskManager; app is not in foreground.`,
                        );
                        return;
                    }

                    await taskDefinition();

                    // Schedule the next iteration
                    TaskManager.TIMERS[taskId] = setTimeout(taskWrapper, foregroundIntervalMs);
                };

                TaskManager.TIMERS[taskId] = setTimeout(taskWrapper, foregroundIntervalMs);
            }

            this.logger.debug(`✅ Successfully registered task ${taskId} in ${this.type} mode`);
            taskState.value = {
                ...taskState.value,
                registered: true,
            };
        }
        this.LOCKS.REGISTRATION.release();
    }

    public async unregisterTask(taskId: RecurringTaskID) {
        const taskState = this.state[taskId];

        if (this.type === 'background') {
            await BackgroundTask.unregisterTaskAsync(RECURRING_TASK_IDS[taskId]);
        }

        if (TaskManager.TIMERS[taskId]) {
            clearTimeout(TaskManager.TIMERS[taskId]);
        }

        taskState.value = {
            ...taskState.value,
            registered: false,
        };
    }

    public async runAllTasks() {
        if (this.type === 'background') {
        }
    }
}

/**
 * This is a utility function to immediately invoke (all) background tasks, instead
 * of waiting for the OS to invoke them.
 *
 * Only works in dev mode.
 *
 * @see https://github.com/expo/expo/blob/d9cec38a1db4dcf3306a1814651386a99b9aaa73/docs/pages/versions/unversioned/sdk/background-task.mdx#testing-background-tasks
 */
export const triggerTaskWorkerForTestingAsync = () => {
    assert(IS_DEV, 'triggerTaskWorkerForTestingAsync only works in dev mode');
    return BackgroundTask.triggerTaskWorkerForTestingAsync();
};

/**
 * The main sync process task should do a few things and then immediately return:
 * 1. Look for an active HMD connection, or re-establish a previous one
 * 2. Check a few conditions to see if a sync should be skipped
 * 3. Record the results of the above steps as a device "check-in"
 * 4. If a sync is still necessary, instruct the HMD to batch send a range of
 *    historical samples
 */
export const runDeviceCheckInAndSync = async ({
    forceDataPull = false,
    initiator,
}: {
    /** Initiates a data pull regardless if necessary or not */
    forceDataPull?: boolean;
    /** Who initiated this sync? */
    initiator: CheckInInitiator;
}) => {
    TaskLogger.debug('Running runDeviceCheckInAndSync');
    let connectedDevice: WrappedDevice | undefined = undefined;
    let deviceRecord: LocalDBModels.Device | undefined = await getActiveHMDRecord();
    if (deviceRecord?.terminated_at) {
        if (IS_DEV) {
            TaskLogger.warn('Device is marked terminated. Clearing terminated flag in dev mode for testing.');
            await drizzleDb
                .update(deviceTable)
                .set({ terminated_at: null })
                .where(eq(deviceTable.id, deviceRecord.id));
            deviceRecord.terminated_at = null;
        } else {
            TaskLogger.info('Skipping recording check-in; device already terminated.');
            return;
        }
    }

    await globalInit();

    try {
        ({ connectedDevice, deviceRecord } = await getOrReConnectActiveHMD());
    } catch (err) {
        TaskLogger.warn(`Failed to establish an HMD connection: ${err}`, { err });
    }

    if (!connectedDevice) {
        // If we have never connected a device in the first place, we don't really care
        if (!deviceRecord) {
            TaskLogger.info(`Skipping recording check-in; no device ever connected.`);
            return;
        } else {
            showNotification({
                title: 'PulseTape ECG Disconnected!',
                interruptionLevel: 'critical',
            });
        }
        await drizzleDb.insert(deviceCheckInTable).values({
            device: deviceRecord.id,
            connected: false,
            initiator,
            appStateStatus: AppState.currentState,
        });
        return;
    }

    assert(deviceRecord, 'Device record must be set when connected device exists');
    TaskLogger.info(`Recording check-in before syncing data`);
    try {
        await API.getMobileUserInfo();
    } catch (err) {
        TaskLogger.warn(`Failed to refresh user profile before auto-end check: ${err}`, { err });
    }
    const { deviceCheckIn } = await connectedDevice.utils.checkIn({ initiator });
    const shouldAutoEnd = await shouldAutoEndRecording(deviceRecord);
    try {
        await offloadSamplesFromHMD({
            deviceCheckIn,
            connectedDevice,
            forceDataPull: forceDataPull || shouldAutoEnd,
            initiator,
        });
    } catch (err) {
        TaskLogger.warn(`Failed to offload samples from HMD: ${err}`, { err });
        // Auto-ending the recording should not be blocked by historical transfer timeout/failure.
        if (!shouldAutoEnd) {
            throw err;
        }
    }
    if (shouldAutoEnd) {
        await completeRecordingForConfiguredDuration({ connectedDevice, deviceRecord });
    }
};

type OffloadSamplesFromHMDResult =
    | {
          executed: false;
          skipReason: string;
      }
    | {
          executed: true;
          results: Awaited<ReturnType<DeviceUtils['getHistoricalMeasurementPackets']>>;
      };

export const offloadSamplesFromHMD = async ({
    initiator,
    deviceCheckIn,
    connectedDevice,
    forceDataPull = false,
}: {
    initiator: CheckInInitiator;
    deviceCheckIn: LocalDBModels.DeviceCheckIn;
    connectedDevice: WrappedDevice | DeviceUtils;
    forceDataPull?: boolean;
}): Promise<OffloadSamplesFromHMDResult> => {
    TaskLogger.debug('Running offloadSamplesFromHMD');

    const earlyExit = async (details: Extract<OffloadSamplesFromHMDResult, { executed: false }>) => {
        await drizzleDb
            .update(deviceCheckInTable)
            .set({
                ecg_data_synced: false,
                sync_details: details,
            })
            .where(eq(deviceCheckInTable.id, deviceCheckIn.id));
        return details;
    };

    // If something is already touching the historical API, just return immediately
    if (LOCKS.HistoricalDataAcquisitionInProgress.isLocked) {
        return earlyExit({
            executed: false,
            skipReason: 'Already in progress',
        });
    }

    // To conserve battery, we want to reduce the number of batch pulls as much as possible,
    // but also make sure that we don't start losing samples due to filling up the memory
    let memoryCapacityAtRisk = false;
    const memoryStatus = deviceCheckIn.connection_details?.MEMORY_STATUS;
    // ram nearly full if half+, full if 7/8+
    // flash nearly full if 3/4, full if only a couple of pages left
    if (memoryStatus) {
        memoryCapacityAtRisk = memoryStatus.flash_level > 0 || memoryStatus.ram_level > 1;
    }

    if (!(forceDataPull || memoryCapacityAtRisk)) {
        TaskLogger.info(`Skipping HMD sample extraction, {info}`, { info: { forceDataPull, memoryCapacityAtRisk } });
        return earlyExit({
            executed: false,
            skipReason: 'Threshold for initiating transfer not met',
        });
    }

    // Get the last saved sample ID / index
    const deviceUtils = 'utils' in connectedDevice ? connectedDevice.utils : connectedDevice;
    const lastRecordedSample = await deviceUtils.getLastRecordedSampleRecord();
    TaskLogger.info({ lastRecordedSample });

    let maxRunTimeMs = 1000 * 120;
    if (AppState.currentState !== 'active') {
        // We want a really small max duration here, because iOS severely restricts the amount
        // of time that background tasks can run for, and we still need to further process
        // the results
        maxRunTimeMs = 1000 * 15;
    }

    const deviceRecord = await deviceUtils.getDeviceRecord();
    const results = await deviceUtils.getHistoricalMeasurementPackets({
        reqStartIdx: lastRecordedSample?.sample_id_end || 0,
        maxRunTimeMs,
        reqSampleCount: 'all_available',
        device_check_in: deviceCheckIn,
    });
    const { computedHistorical, receivedPackets } = results;

    let ecg_data_synced = false;
    if (computedHistorical.totalSampleIdxRange.count) {
        ecg_data_synced = true;
        await saveHistoricalDataToDB({ values: receivedPackets, deviceRecord });
    }

    await drizzleDb
        .update(deviceCheckInTable)
        .set({
            ecg_data_synced,
            sync_details: {
                totalSampleIdxRange: computedHistorical.totalSampleIdxRange,
            },
        })
        .where(eq(deviceCheckInTable.id, deviceCheckIn.id));

    return {
        executed: true,
        results,
    };
};

/**
 * Starts and stops the HMD live data stream for a preset amount of time
 *
 * WARNING: This should be used sparingly to conserve battery life
 */
export const runLiveDataStream = async ({
    userInitiated,
    maxDurationSeconds = 30,
    receiveCancelHandler = () => {},
    fetchStepCount = true,
}: {
    userInitiated: boolean;
    maxDurationSeconds?: number;
    receiveCancelHandler?: (cancelHandler: Function) => void;
    fetchStepCount?: boolean;
}) => {
    if (LOCKS.LiveDataStreamTurnedOn.isLocked) {
        return;
    }
    await LOCKS.LiveDataStreamTurnedOn.acquire();

    let liveDataStreamRecord: LocalDBModels.LiveDataStreamRecord | undefined = undefined;
    let sampleRateInHzFromSettings: number | undefined = undefined;
    let startMs = Date.now();
    let lastEcgValMs = startMs;
    let rawEcgValUnSub = null as null | (() => void);

    try {
        const hmd = bleState.hmd;
        if (!hmd) {
            throw new Error('Cannot pull a live data stream with no device connected');
        }
        const { wrappedDevice } = hmd;
        const deviceRecord = await wrappedDevice.utils.getDeviceRecord();
        const deviceRecordId = deviceRecord.id;
        // Update global state
        liveDataStreamState.currentlyStreaming = true;
        liveDataStreamState.computed.updatedAtMs = Date.now();
        const ecgNumBuff = liveDataStreamState.ecgNumBuff;

        let done = false;
        receiveCancelHandler(() => {
            done = true;
        });
        const maxMs = Math.floor(maxDurationSeconds * 1000);
        lastEcgValMs = ecgNumBuff.updatedAtMs;

        let lastStepCountMs = Date.now();
        if (fetchStepCount) {
            liveDataStreamState.computed.stepCount = (await wrappedDevice.utils.readSetting('STEP_COUNT')).step_count;
        }

        const sampleRateInHz = deviceRecord.ecg_sample_rate_hz;
        sampleRateInHzFromSettings = sampleRateInHz;
        const minSampleCountForBPM = Math.ceil(sampleRateInHz * 2) + 1;
        const GRAPH_SMOOTH_SAMPLE_COUNT = 5;
        ecgNumBuff.raw.setConfig({
            maxLength: minSampleCountForBPM,
        });
        startMs = Date.now();
        liveDataStreamRecord = (
            await drizzleDb
                .insert(liveDataStreamUsageTable)
                .values({
                    user_initiated: userInitiated,
                    device: deviceRecordId,
                    started_at: new Date(),
                    max_duration_seconds: maxDurationSeconds,
                })
                .returning()
        )[0];
        await wrappedDevice.utils.writeSetting('ENABLE_MEAS_FLOW', { status: 1 });

        let dupeCounter = 0;
        let totalSampleCount = 0;
        const beatIndexes = [] as number[];
        const beatDetector = createPanTompkinsDetector(sampleRateInHz);
        const smoothedBeatDetector = createPanTompkinsDetector(sampleRateInHz);
        // Full Pan-Tompkins preprocessing before BPM detection — suppresses P wave, isolates QRS
        const preprocessor = new StreamingPanTompkinsPreprocessor(sampleRateInHz);
        const recentRRIntervals: number[] = [];
        const RR_WINDOW_SIZE = 8;

        let lastSampleVal = Number.MAX_SAFE_INTEGER as number | null;
        rawEcgValUnSub = ecgNumBuff.raw.onPush(({ values: newValues }) => {
            for (const newValue of newValues) {
                totalSampleCount++;

                if (newValue === lastSampleVal) {
                    dupeCounter++;
                    console.warn(
                        `Identical adjacent value found in live data stream: ${newValue}. Dupe counter = ${dupeCounter}`,
                    );
                    console.warn({
                        ecgNumBuff: {
                            writeIdx: ecgNumBuff.raw.writeIdx,
                            pushes: ecgNumBuff.raw.pushCounterSinceLastReset,
                            lifetime: ecgNumBuff.raw.lifetimePushCounter,
                        },
                    });
                }
                lastSampleVal = newValue;

                if (newValue === null) {
                    continue;
                }

                const preprocessed = preprocessor.processSample(newValue);
                const results = beatDetector.processSample(preprocessed);
                results.qrsDetected && beatIndexes.push(totalSampleCount);
                if (results.qrsDetected) {
                    const rrInterval = beatDetector.lastRRInterval; // samples between beats
                    const rrMs = (rrInterval / sampleRateInHz) * 1000;

                    // Physiologically plausible RR intervals: 300-1500ms (40-200 BPM)
                    const MIN_RR_MS = 300;
                    const MAX_RR_MS = 1500;
                    const isPlausibleRR = rrMs >= MIN_RR_MS && rrMs <= MAX_RR_MS;

                    console.log(
                        `Beat detected! RR interval: ${rrInterval} samples = ${rrMs.toFixed(0)}ms ${isPlausibleRR ? '✓' : '✗ (rejected)'}`,
                    );

                    if (isPlausibleRR) {
                        recentRRIntervals.push(rrInterval);
                        if (recentRRIntervals.length > RR_WINDOW_SIZE) {
                            recentRRIntervals.shift();
                        }
                    }
                }

                // Compute smoothed value, for live graph (or any other UX that needs smoothed values)
                const rawSamplesToSmoothBucket = liveDataStreamState.ecgNumBuff.raw.buff.slice(
                    -1 * GRAPH_SMOOTH_SAMPLE_COUNT,
                );
                const lastRawSamplesToSmooth = rawSamplesToSmoothBucket.filter((v) => v !== null);
                if (lastRawSamplesToSmooth.length === GRAPH_SMOOTH_SAMPLE_COUNT) {
                    const smoothed = mean(lastRawSamplesToSmooth);
                    const smoothedPositive = Math.max(smoothed * -1, 0);
                    liveDataStreamState.ecgNumBuff.graphValues.push({
                        value: smoothedPositive,
                        beatDetected: smoothedBeatDetector.processSample(smoothedPositive).qrsDetected,
                    });
                }
            }

            if (recentRRIntervals.length >= 3) {
                const avgRRSamples = recentRRIntervals.reduce((sum, rr) => sum + rr, 0) / recentRRIntervals.length;
                const avgRRSec = avgRRSamples / sampleRateInHz;
                const bpm = 60 / avgRRSec;
                liveDataStreamState.computed.avgHeartRateBPM = bpm;

                if (!(beatIndexes.length % 100)) {
                    console.log({
                        bpm,
                        avgRRMs: avgRRSec * 1000,
                        rrWindowSize: recentRRIntervals.length,
                        maxMs,
                        sampleRateInHz,
                        totalSampleCount,
                        ecgNumBuff: {
                            writeIdx: ecgNumBuff.raw.writeIdx,
                            pushes: ecgNumBuff.raw.pushCounterSinceLastReset,
                        },
                        detector: {
                            qrsCount: beatDetector.qrsCount,
                            sampleCount: beatDetector.sampleCount,
                            samplingFrequency: beatDetector.samplingFrequency,
                        },
                    });
                }
            }
        }).unSub;

        const liveDataWorkFn = async () => {
            lastEcgValMs = ecgNumBuff.updatedAtMs;

            // Step count is not a sensor / stream type, so we have to perform a READ to get an updated value
            if (fetchStepCount && Date.now() - lastStepCountMs >= 1000) {
                liveDataStreamState.computed.stepCount = (
                    await wrappedDevice.utils.readSetting('STEP_COUNT')
                ).step_count;
                lastStepCountMs = Date.now();
            }
        };

        while (!done && Date.now() - startMs < maxMs) {
            // Minimum delay is used here to avoid eating up too much of the event loop if loop is constantly running
            await Promise.all([liveDataWorkFn(), delay(100)]);
        }
    } catch (err) {
        console.warn(err);
        // TODO better error handling
    } finally {
        rawEcgValUnSub && rawEcgValUnSub();
        await bleState.hmd?.wrappedDevice?.utils.writeSetting('ENABLE_MEAS_FLOW', { status: 0 });
        const ended_at = new Date();
        LOCKS.LiveDataStreamTurnedOn.release();
        // Run a final calculation
        const finalRunTimeMs = lastEcgValMs - startMs;
        const totalSampleCount = liveDataStreamState.totalRawSampleCountReceived;
        const computedSampleRate = finalRunTimeMs > 0 ? (totalSampleCount / finalRunTimeMs) * 1000 : 0;
        console.log({ finalRunTimeMs, totalSampleCount, computedSampleRate, sampleRateInHzFromSettings });
        liveDataStreamState.reset();
        if (liveDataStreamRecord) {
            await drizzleDb
                .update(liveDataStreamUsageTable)
                .set({
                    ended_at,
                    retrieved_sample_count: totalSampleCount,
                })
                .where(eq(liveDataStreamUsageTable.id, liveDataStreamRecord.id));
        }
    }
};

/**
 * This is essentially a simplified version of runLiveDataStream, which can be used to retrieve
 * a minimum number of samples without any sort of post-processing
 */
export const fetchLiveData = async ({
    minSampleCount,
    userInitiated = false,
}: {
    minSampleCount: number;
    userInitiated?: boolean;
}): Promise<number[]> => {
    if (LOCKS.LiveDataStreamTurnedOn.isLocked) {
        throw new Error('Something is already accessing the live data stream');
    }

    let liveDataStreamRecord: LocalDBModels.LiveDataStreamRecord | undefined = undefined;
    await LOCKS.LiveDataStreamTurnedOn.acquire();

    try {
        const hmd = bleState.hmd;
        if (!hmd) {
            throw new Error('Cannot pull live data with no device connected');
        }
        const { wrappedDevice } = hmd;
        const deviceRecordId = await wrappedDevice.utils.getDeviceRecordId();
        liveDataStreamRecord = (
            await drizzleDb
                .insert(liveDataStreamUsageTable)
                .values({
                    user_initiated: userInitiated,
                    device: deviceRecordId,
                    started_at: new Date(),
                    min_sample_count: minSampleCount,
                })
                .returning()
        )[0];

        const ecgNumBuff = liveDataStreamState.ecgNumBuff;

        // Reset buffer to ensure clean start
        ecgNumBuff.raw.clear();
        ecgNumBuff.raw.setConfig({
            maxLength: minSampleCount + 800,
        });

        // Enable measurement flow
        liveDataStreamState.currentlyStreaming = true;
        await wrappedDevice.utils.writeSetting('ENABLE_MEAS_FLOW', { status: 1 });

        // Wait until we have enough samples
        while (ecgNumBuff.raw.buff.length < minSampleCount) {
            await delay(50);
        }

        // Return the collected samples
        return [...ecgNumBuff.raw.buff] as number[];
    } catch (err) {
        throw err;
    } finally {
        await bleState.hmd?.wrappedDevice?.utils.writeSetting('ENABLE_MEAS_FLOW', { status: 0 });
        const ended_at = new Date();
        liveDataStreamState.currentlyStreaming = false;
        LOCKS.LiveDataStreamTurnedOn.release();
        if (liveDataStreamRecord) {
            await drizzleDb
                .update(liveDataStreamUsageTable)
                .set({
                    ended_at,
                    retrieved_sample_count: minSampleCount,
                })
                .where(eq(liveDataStreamUsageTable.id, liveDataStreamRecord.id));
        }
    }
};

export const runSignalQualityCheck = async () => {
    const hmd = bleState.hmd;
    if (!hmd) {
        throw new Error('Cannot pull live data with no device connected');
    }
    // HeartKey requires 20+ seconds
    const { ecg_sample_rate_hz } = await hmd.wrappedDevice.utils.getDeviceRecord({ cache: true });
    const raw_samples = await fetchLiveData({ minSampleCount: Math.ceil(ecg_sample_rate_hz * 25) });
    const results = await API.client.POST('/api/processing/ecg-signal-quality-check', {
        body: {
            raw_samples_in_mv: raw_samples.map(ecgADCValToMV),
        },
    });
    if (results.error) {
        throw new Error(results);
    }
    return results.data;
};

const BULK_DATA_UPLOAD_LOCK = new Mutex();

/**
 * Upload / sync data with server, based on the `sync_up_to_date` flag in the local DB
 */
export const runServerSync = async <StudyType extends Pick<LocalDBModels.RecordingStudy, 'id' | 'remote_copy_id'>>({
    onProgressUpdate = () => {},
    receiveAbortController = () => {},
    study: _study,
    syncSamples = true,
    syncSymptoms = true,
}: {
    onProgressUpdate?: (percentEstimate: number) => void;
    /** Callback to receive a callable function to stop the process ASAP */
    receiveAbortController?: (abort: () => void) => void;
    study?: StudyType;
    syncSamples?: boolean;
    syncSymptoms?: boolean;
}) => {
    const study = _study || (await getRecordingStudy());
    // The data can't be synced until the study has been saved on the backend
    // and the remote study ID (i.e., the primary key in the database is available).
    const studyRemoteId = study.remote_copy_id;
    assert(!!studyRemoteId, 'Remote study ID is needed to sync with server');

    let procAborted = false;
    receiveAbortController(() => {
        procAborted = true;
    });
    const mobileProfile = await getOrCreateMobileProfile();

    await BULK_DATA_UPLOAD_LOCK.acquire();

    try {
        // Progress trackers
        let totalToUploadCount = 0;
        let processedUploadCount = 0;
        const dispatchProgressUpdate = () => {
            let percentComplete = processedUploadCount / totalToUploadCount;
            if (Number.isNaN(percentComplete)) {
                // If there is no data to upload, consider it 100% complete (instead of dividing by zero and returning NaN)
                percentComplete = 1;
            }
            onProgressUpdate(percentComplete);
        };

        let samplesToUpload: LocalDBModels.RecordedSample[] = [];
        let symptomsToUpload: Array<
            Omit<LocalDBModels.Symptom, 'patient_confirmed_validity'> & {
                patient_confirmed_validity: boolean;
            }
        > = [];

        if (syncSamples) {
            const dbResult = await drizzleDb
                .select()
                .from(recordedSamplesTable)
                .innerJoin(recordingSessionsTable, eq(recordedSamplesTable.session_id, recordingSessionsTable.id))
                .where(
                    and(eq(recordingSessionsTable.study_id, study.id), eq(recordedSamplesTable.sync_up_to_date, false)),
                )
                .orderBy(desc(recordedSamplesTable.createdAt));
            samplesToUpload = flatten(dbResult.map((r) => r.recorded_samples));
        }

        if (syncSymptoms) {
            const dbResult = await drizzleDb
                .select()
                .from(symptomTrackerTable)
                .innerJoin(recordingSessionsTable, eq(symptomTrackerTable.session_id, recordingSessionsTable.id))
                .where(
                    and(
                        eq(recordingSessionsTable.study_id, study.id),
                        eq(symptomTrackerTable.sync_up_to_date, false),
                        // Don't upload any un-acknowledged symptoms
                        isNotNull(symptomTrackerTable.patient_confirmed_validity),
                    ),
                )
                .orderBy(desc(symptomTrackerTable.createdAt));

            // @ts-expect-error TS is not picking up on our type narrowing
            symptomsToUpload = flatten(dbResult.map((r) => r.symptom_tracker)).filter(
                (s) => s.patient_confirmed_validity !== null,
            );
        }

        totalToUploadCount = sumBy([samplesToUpload, symptomsToUpload], (arr) => arr.length);

        const uploadBatches: Array<{
            samples: LocalDBModels.RecordedSample[];
            symptoms: typeof symptomsToUpload;
        }> = [];

        // Shoot for batches of < 3 sample rows, and < 10 symptoms, per batch
        while (samplesToUpload.length || symptomsToUpload.length) {
            const batchSamples = samplesToUpload.splice(0, 2);
            const batchSymptoms = symptomsToUpload.splice(0, 10);
            uploadBatches.push({
                samples: batchSamples,
                symptoms: batchSymptoms,
            });
        }

        dispatchProgressUpdate();
        TaskLogger.debug(`Running batch uploader with ${uploadBatches.length} batches, ${totalToUploadCount} items.`);

        for (const batch of uploadBatches) {
            if (procAborted) {
                break;
            }
            const batchUploadResponse = await API.client.POST('/api/mobile/bulk-sync', {
                body: {
                    mobile_profile_id: mobileProfile.remote_copy_id,
                    sample_data: batch.samples.map((sample) => ({
                        ...omit(sample, ['id', 'createdAt', 'modifiedAt', 'chunks']),
                        data: JSON.stringify(sample.chunks, null, 0),
                        study_id: studyRemoteId,
                        sync_id: sample.id,
                        sample_type: 'ECG',
                        // TODO: handle bigint on both sides
                        start_timestamp_relative_micro_second: Math.round(
                            sample.start_timestamp_relative_micro_second / 1000000,
                        ),
                        end_timestamp_relative_microsecond: Math.round(
                            sample.end_timestamp_relative_microsecond / 1000000,
                        ),
                        mobile_local_db_session_id: sample.session_id,
                    })),
                    symptoms: batch.symptoms.map((symptom) => ({
                        ...omit(symptom, ['id', 'createdAt', 'modifiedAt']),
                        estimated_time: symptom.estimated_time_milliseconds.toISOString(),
                        origin: upperCase(symptom.origin),
                        symptom_types: symptom.symptom_type.list,
                        study_id: studyRemoteId,
                        sync_id: symptom.id,
                    })),
                },
            });
            if (batchUploadResponse.error) {
                BULK_DATA_UPLOAD_LOCK.release();
                TaskLogger.error('{err}', { err: batchUploadResponse });
                throw new Error(batchUploadResponse);
            }

            const { samples: sampleSyncMap, symptoms: symptomSyncMap } = batchUploadResponse.data.sync_maps;

            // Chunk data is cleared after upload to save local storage, since the
            // raw ECG data isn't shown anywhere in the app (unlike the symptom data).
            for (const [remote_copy_id, local_copy_id] of Object.entries(sampleSyncMap)) {
                await drizzleDb
                    .update(recordedSamplesTable)
                    .set({ sync_up_to_date: true, remote_copy_id, chunks: null })
                    .where(eq(recordedSamplesTable.id, local_copy_id));
                processedUploadCount++;
                dispatchProgressUpdate();
            }

            for (const [remote_copy_id, local_copy_id] of Object.entries(symptomSyncMap)) {
                await drizzleDb
                    .update(symptomTrackerTable)
                    .set({ sync_up_to_date: true, remote_copy_id })
                    .where(eq(symptomTrackerTable.id, local_copy_id));
                processedUploadCount++;
                dispatchProgressUpdate();
            }
        }
        TaskLogger.debug('Batch uploader complete!');
    } catch (err) {
        TaskLogger.warn(`Batch upload process did not complete successfully: {err}`, { err });
    } finally {
        BULK_DATA_UPLOAD_LOCK.release();
    }
};

/**
 * This is a mapping of Task IDs (immutable, globally unique) to their "definitions" (i.e., implementation)
 *
 * It is used across BOTH background and foreground task runners
 */
export const TASK_DEFINITION_OPS = {
    DEVICE_CHECK_IN_AND_SYNC: async ({ initiator }) => {
        return runDeviceCheckInAndSync({
            initiator,
        });
    },
    SYSTEM_CHECK: runSystemChecks,
    SERVER_SYNC: () => runServerSync({}),
} satisfies Record<
    RecurringTaskID,
    (props: { initiator: ExtractStrict<CheckInInitiator, 'APP_FOREGROUND' | 'APP_BACKGROUND_TASK'> }) => Promise<void>
>;

export const BackgroundTaskManager = new TaskManager('background');

// background tasks should be defined _outside_ the normal React render lifecycle
// See: https://github.com/expo/expo/blob/d9cec38a1db4dcf3306a1814651386a99b9aaa73/docs/pages/versions/unversioned/sdk/background-task.mdx#usage
BackgroundTaskManager.defineTasks();

export const ForegroundTaskManager = new TaskManager('foreground');
// For foreground tasks, it doesn't really matter what part of the lifecycle this is called in
ForegroundTaskManager.defineTasks();
