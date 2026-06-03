import { RootLogger } from '@/common/logging';
import { Button } from '@/components/Button';
import { ControlledInputField } from '@/components/ControlledInputField';
import { IndicatorLight } from '@/components/IndicatorLight';
import { PUBLIC_BACKEND_API_BASE_URL, RecurringTaskID } from '@/constants';
import { SYMPTOM_TYPES, symptomTrackerTable } from '@/db/schema';
import { hmdInit } from '@/init';
import { getColorClassNames } from '@/layouts/DebugStatusDisplay';
import { populateGlobalPopupItemQueue } from '@/layouts/GlobalPopups';
import {
    bleState,
    dialogState,
    drizzleDb,
    getOrCreateDeviceRegistration,
    getOrCreateRecordingSession,
    getRecordingStudy,
    globalFlags,
    globalTasksState,
    KeyValueStore,
    KVStoreMappings,
    liveDataStreamState,
    ToastManager,
    userState,
} from '@/store';
import {
    runDeviceCheckInAndSync,
    runServerSync,
    runSignalQualityCheck,
    TASK_DEFINITION_OPS,
    triggerTaskWorkerForTestingAsync,
} from '@/tasks';
import { API } from '@/utils/api';
import { DANGER__deleteActiveDevice, DANGER__forceResetDatabase } from '@/utils/dx';
import { useAppRouter, useDeviceScanner } from '@/utils/hooks';
import { showNotification } from '@/utils/misc';
import { useSignals } from '@/utils/signalsRuntime';
import { clsx } from 'clsx';
import dayjs from 'dayjs';
import { assert, randomInt, shuffle } from 'es-toolkit';
import { uniqueId } from 'es-toolkit/compat';
import {
    AlertTriangleIcon,
    BandageIcon,
    BugIcon,
    DatabaseIcon,
    HeartPulseIcon,
    LogsIcon,
    NetworkIcon,
    PopcornIcon,
    ShipWheelIcon,
    StethoscopeIcon,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

const Divider = () => <View className="w-full bg-black/90 h-1 my-4"></View>;

const BackendURLChanger = () => {
    const [backendBaseUrl, setBackendBaseUrl] = useState(API.backendBaseUrl);
    const defaultURLModified = backendBaseUrl !== PUBLIC_BACKEND_API_BASE_URL;

    const commitChanges = async (action: 'save' | 'revert') => {
        if (action === 'save') {
            await KeyValueStore.setValue(KVStoreMappings.DEV_OVERRIDE_BACKEND_API_BASE_URL, backendBaseUrl);
            API.backendBaseUrl = backendBaseUrl;
        } else {
            await KeyValueStore.deleteEntry(KVStoreMappings.DEV_OVERRIDE_BACKEND_API_BASE_URL);
            API.backendBaseUrl = PUBLIC_BACKEND_API_BASE_URL;
            setBackendBaseUrl(PUBLIC_BACKEND_API_BASE_URL);
        }
        ToastManager.show({
            variant: 'success',
            text: 'URL Updated',
            asPopup: false,
        });
    };

    return (
        <View className="w-full flex flex-col flex-wrap gap-4">
            <Text
                className={clsx('w-full text-center', {
                    'text-error-400': defaultURLModified,
                })}
            >
                Status: {defaultURLModified ? 'MODIFIED' : 'Default'}
            </Text>
            <View className="w-full flex flex-row flex-nowrap p-4 gap-4">
                <ControlledInputField
                    className="grow"
                    type="text"
                    label="URL Base"
                    value={backendBaseUrl}
                    onChangeText={(updated) => {
                        setBackendBaseUrl(updated);
                    }}
                />
                <View>
                    <Button
                        className="mt-auto aspect-video"
                        variant="info"
                        text="Save"
                        onPress={() => commitChanges('save')}
                    />
                </View>
            </View>
            <Button text="Revert" variant="warning" onPress={() => commitChanges('revert')} />
        </View>
    );
};

export default function Tab() {
    useSignals();
    const router = useAppRouter();

    const { forceReScan, deviceList } = useDeviceScanner({
        filter: 'HMD',
        disabledOnStart: true,
    });
    const [autoConnect, setAutoConnect] = useState(false);

    const hmdIsConnected = bleState.hmd !== null;

    useEffect(() => {
        if (!autoConnect || !deviceList.length) {
            return;
        }
        setAutoConnect(false);
        const hmd = deviceList[0];
        hmdInit({ hmdToConnectTo: hmd });
    }, [autoConnect, deviceList]);

    return (
        <ScrollView className="flex flex-col w-full p-4">
            <View className="flex flex-row gap-2 w-full flex-nowrap pr-4">
                <Button
                    text="Run Data Sync"
                    className="w-4/12"
                    onPress={async () => {
                        if (!bleState.hmd?.wrappedDevice) {
                            ToastManager.show({
                                render: () => <Text>No device connected!</Text>,
                            });
                            return;
                        }
                        await runDeviceCheckInAndSync({
                            forceDataPull: true,
                            initiator: 'APP_FOREGROUND',
                        });
                    }}
                />
                <Button
                    text="Get IDXs"
                    className="w-3/12"
                    onPress={async () => {
                        if (!bleState.hmd?.wrappedDevice) {
                            ToastManager.show({
                                render: () => <Text>No device connected!</Text>,
                            });
                            return;
                        }
                        try {
                            const results = await bleState.hmd.wrappedDevice.utils.getECGSampleIndexes();
                            ToastManager.show({ variant: 'success', text: JSON.stringify(results, null, 2) });
                        } catch (err) {
                            ToastManager.show({ variant: 'error', text: err + '' });
                        }
                    }}
                />
                <Button
                    text="Get Hist. Samp."
                    className="w-5/12"
                    onPress={async () => {
                        if (!bleState.hmd?.wrappedDevice) {
                            ToastManager.show({
                                render: () => <Text>No device connected!</Text>,
                            });
                            return;
                        }
                        try {
                            const results = await bleState.hmd.wrappedDevice.utils.getHistoricalMeasurementPackets({
                                reqStartIdx: 0,
                                reqSampleCount: 'all_available',
                            });
                            ToastManager.show({
                                variant: 'success',
                                text: JSON.stringify(results.computedHistorical.totalSampleIdxRange, null, 2),
                            });
                        } catch (err) {
                            ToastManager.show({ variant: 'error', text: err + '' });
                        }
                    }}
                />
            </View>

            {/* Toggle dev overlay */}
            <Button
                variant="warning"
                className="mt-4 flex flex-row gap-4"
                onPress={() => (globalFlags.showDebugUx = !globalFlags.showDebugUx)}
            >
                <Text className="text-black">Toggle Dev UX</Text>
                <BugIcon color="black" />
            </Button>

            {/* Backend configuration */}
            <View className="mt-4 w-full flex flex-row gap-4 flex-nowrap overflow-hidden">
                {/* Override backend endpoint */}
                <View className="w-6/12 flex-center">
                    <Button
                        variant="warning"
                        className="flex flex-row gap-4"
                        onPress={() => {
                            dialogState.addPopup({
                                id: 'dev-backend-change',
                                variant: 'sticky',
                                dismissible: true,
                                content: {
                                    children: <BackendURLChanger />,
                                },
                            });
                        }}
                    >
                        <Text className="text-black">Override API URL</Text>
                        <ShipWheelIcon color="black" />
                    </Button>
                </View>
                <View className="w-5/12 flex-center">
                    <Button
                        variant="info"
                        className="flex flex-row gap-4"
                        onPress={async () => {
                            try {
                                const results = await API.client.GET('/api/health-check');
                                console.log(results);
                                ToastManager.show({
                                    variant: 'default',
                                    text: `Results:\n\n${JSON.stringify(results, null, 2)}`,
                                });
                            } catch (err) {
                                ToastManager.show({
                                    variant: 'error',
                                    text: `Health check failed! Are you sure API is reachable at ${API.backendBaseUrl}?\n\nErr: ${err}`,
                                });
                            }
                        }}
                    >
                        <Text className="text-white">API Check</Text>
                        <NetworkIcon color="white" />
                    </Button>
                </View>
            </View>

            {/* Signal Quality Check */}
            <Button
                variant="info"
                disabled={!hmdIsConnected || liveDataStreamState.currentlyStreaming}
                className="!bg-success-600 mt-4"
                onPress={async () => {
                    const results = await runSignalQualityCheck();
                    console.log(results);
                    ToastManager.show({
                        variant: 'default',
                        text: `Results:\n\n${JSON.stringify(results, null, 2)}`,
                    });
                }}
            >
                <Text className="text-white">Run Signal Quality Check</Text>
                <StethoscopeIcon color="white" />
            </Button>

            {/* Arrhythmia Analysis */}
            <Button
                variant="info"
                className="!bg-success-600 mt-4"
                onPress={async () => {
                    const study = await getRecordingStudy();
                    await runDeviceCheckInAndSync({
                        forceDataPull: true,
                        initiator: 'APP_FOREGROUND',
                    });
                    await runServerSync({
                        study,
                        onProgressUpdate: (percent) => {
                            console.log(`Study upload progress... ${percent}`);
                        },
                    });
                    if (!study.remote_copy_id) {
                        ToastManager.show({
                            variant: 'error',
                            text: 'Study is not synced!',
                        });
                        return;
                    }
                    const results = await API.client.POST('/api/processing/get_arrhythmia_results', {
                        body: {
                            recording_study_id: study.remote_copy_id,
                        },
                    });
                    ToastManager.show({
                        variant: 'default',
                        text: `Results:\n\n${JSON.stringify(results, null, 2)}`,
                    });
                }}
            >
                <Text className="text-white">Run Arrhythmia Analysis</Text>
                <HeartPulseIcon color="white" />
            </Button>
            <Button
                variant="info"
                className="!bg-success-600 mt-4"
                onPress={async () => {
                    const study = await getRecordingStudy();
                    await runServerSync({
                        study,
                        onProgressUpdate: (percent) => {
                            console.log(`Study upload progress... ${percent}`);
                        },
                    });
                    const results = await API.client.POST('/api/processing/get_arrhythmia_results', {
                        body: {
                            recording_study_id: study.remote_copy_id!,
                        },
                    });
                    ToastManager.show({
                        variant: 'default',
                        text: `Results:\n\n${JSON.stringify(results, null, 2)}`,
                    });
                }}
            >
                <Text className="text-white">Run MOCK Arrhythmia Analysis</Text>
                <HeartPulseIcon color="white" />
            </Button>

            <Button
                variant="warning"
                className="mt-4 flex flex-row gap-4"
                onPress={() => {
                    RootLogger.error('Mock error!');
                }}
            >
                <Text className="text-black">Mock Error Logging</Text>
                <LogsIcon color="black" />
            </Button>

            {/* Trigger mock notification */}
            <Button
                variant="info"
                className="mt-4 flex flex-row gap-4"
                onPress={() => {
                    showNotification({
                        title: `Hello! The time is ${new Date().toLocaleTimeString()}`,
                    });
                }}
            >
                <Text className="text-black">Mock Notification</Text>
                <PopcornIcon color="black" />
            </Button>

            {/* Trigger mock popup */}
            <Button
                variant="info"
                className="mt-4 flex flex-row gap-4"
                onPress={() => {
                    dialogState.addPopup({
                        id: uniqueId(),
                        variant: 'sticky',
                        content: {
                            children: (
                                <View>
                                    <Text>Hello</Text>
                                </View>
                            ),
                            footer: <Button text="Close" onPress={dialogState.closeCurrentPopup} />,
                        },
                    });
                }}
            >
                <Text className="text-black">Mock Global Popup</Text>
                <PopcornIcon color="black" />
            </Button>

            {/* Mock symptom */}
            <Button
                variant="info"
                className="mt-4 flex flex-row gap-4"
                onPress={async () => {
                    const session = await getOrCreateRecordingSession();
                    const randomSymptoms = shuffle(SYMPTOM_TYPES).slice(0, randomInt(1, SYMPTOM_TYPES.length));
                    const randomDaysAgo = randomInt(12);
                    const now = dayjs(new Date());
                    const mockSymptom = {
                        origin: shuffle(['patient', 'system'] as const)[0],
                        session_id: session.sessionId,
                        estimated_time_milliseconds: now.subtract(randomDaysAgo, 'day').toDate(),
                        patient_notes: 'Mock symptom created at ' + new Date().toLocaleString(),
                        symptom_type: {
                            list: randomSymptoms,
                        },
                    };
                    await drizzleDb.insert(symptomTrackerTable).values(mockSymptom);
                    ToastManager.show({
                        variant: 'success',
                        text: `Created mock symptom:\n\n${JSON.stringify(mockSymptom, null, 2)}`,
                    });
                    populateGlobalPopupItemQueue();
                }}
            >
                <Text className="text-black">Mock Symptom</Text>
                <BandageIcon color="black" />
            </Button>

            {/* Force reset DB */}
            <View className="w-full flex flex-row gap-2 mt-4">
                <Button
                    variant="error"
                    className="w-5/12 flex flex-row gap-4"
                    onPress={() => DANGER__forceResetDatabase({ router, seedAfterReset: false })}
                >
                    <Text className="text-white">Reset DB</Text>
                    <AlertTriangleIcon color="white" />
                    <DatabaseIcon color="white" />
                </Button>
                <Button
                    variant="error"
                    className="w-7/12 flex flex-row gap-4"
                    onPress={() => DANGER__forceResetDatabase({ router, seedAfterReset: true })}
                >
                    <Text className="text-white">Reset DB (& Seed)</Text>
                    <AlertTriangleIcon color="white" />
                    <DatabaseIcon color="white" />
                </Button>
            </View>

            <Divider />

            {/* Auth / user stuff */}
            <View className="flex flex-row gap-2">
                <Button
                    className="px-2"
                    text="Get session details"
                    disabled={!userState.loggedIn}
                    onPress={async () => {
                        const updatedUserDetails = await API.getMobileUserInfo();
                        userState.server = updatedUserDetails.user;
                        ToastManager.show({ variant: 'success', text: JSON.stringify(updatedUserDetails, null, 2) });
                    }}
                />
            </View>

            <Divider />

            {/* API */}
            <View className="flex flex-row gap-2">
                <Button
                    className="px-2"
                    text="Ensure backend reg."
                    disabled={!userState.loggedIn}
                    onPress={async () => {
                        const registration = await getOrCreateDeviceRegistration({});
                        ToastManager.show({ variant: 'success', text: JSON.stringify(registration, null, 2) });
                    }}
                />
                <Button
                    className="px-2"
                    text="Sync samples to backend"
                    disabled={!userState.loggedIn}
                    onPress={async () => {
                        const study = await getRecordingStudy();
                        assert(study.remote_copy_id !== null, 'Missing remote ID');
                        const uploadResponse = await runServerSync({
                            onProgressUpdate: console.log.bind(console),
                            study,
                        });
                        ToastManager.show({ variant: 'success', text: JSON.stringify(uploadResponse, null, 2) });
                    }}
                />
            </View>

            <Divider />

            {/* Device Options */}
            <View className="flex flex-row w-full gap-4 flex-wrap justify-center">
                <View className="w-full flex flex-row gap-2">
                    <Button
                        variant="error"
                        text="Mock Device DELETE"
                        disabled={!hmdIsConnected}
                        className="w-6/12"
                        onPress={() => DANGER__deleteActiveDevice()}
                    />
                    <Button
                        variant="warning"
                        text="Mock Device Disconnect"
                        disabled={!hmdIsConnected}
                        className="w-6/12"
                        onPress={async () => {
                            if (!bleState.hmd) {
                                ToastManager.show({ variant: 'error', text: 'No device connected' });
                                return;
                            }
                            const { wrappedDevice } = bleState.hmd;
                            await wrappedDevice.cancelConnection();
                            bleState.hmd = null;
                        }}
                    />
                </View>
                <Button
                    variant="info"
                    text="Mock device connect (auto-setup)"
                    disabled={hmdIsConnected}
                    className="w-5/12 px-2"
                    onPress={async () => {
                        setAutoConnect(true);
                        await forceReScan();
                    }}
                />
                <Button
                    variant="info"
                    text="Mock device connect (manual-setup)"
                    disabled={hmdIsConnected}
                    className="w-5/12 px-2"
                    onPress={() => {
                        router.navigate('/onboarding/adhoc_welcome_prep');
                    }}
                />
            </View>

            <Button
                variant="info"
                text="Refresh RSSI"
                disabled={!hmdIsConnected}
                className="w-5/12 px-2"
                onPress={async () => {
                    if (!bleState.hmd) {
                        return;
                    }
                    const updatedRssi = (await bleState.hmd.bleDevice.readRSSI()).rssi;
                    bleState.hmdRssi.value = updatedRssi;
                }}
            />

            <Divider />

            {/* Background Task Info */}
            <Button
                variant="error"
                text="Run ALL background tasks"
                onPress={() => triggerTaskWorkerForTestingAsync()}
                disabled={globalTasksState.background.running}
                processing={globalTasksState.background.running}
            />
            {Object.keys(globalTasksState.background.tasks).map((_bgTaskId) => {
                const bgTaskId = _bgTaskId as RecurringTaskID;
                const bgTaskState = globalTasksState.background.tasks[bgTaskId].value;
                return (
                    <View key={`bg-task-debug-${bgTaskId}`} className="flex flex-row w-full flex-wrap flex-center">
                        <Text className="w-full text-center">{bgTaskId}</Text>

                        <View>
                            <Text>D</Text>
                            <IndicatorLight colorClassName={getColorClassNames(bgTaskState.defined)} />
                        </View>
                        <View>
                            <Text>R</Text>
                            <IndicatorLight colorClassName={getColorClassNames(bgTaskState.registered)} />
                        </View>
                        <View>
                            <Text>ACTIVE</Text>
                            <IndicatorLight
                                colorClassName={getColorClassNames(
                                    bgTaskState.status === 'unset' ? undefined : bgTaskState.status === 'in_progress',
                                )}
                            />
                        </View>

                        <Button
                            variant="warning"
                            text={`Execute ${bgTaskId}`}
                            onPress={() => {
                                TASK_DEFINITION_OPS[bgTaskId]({ initiator: 'APP_BACKGROUND_TASK' });
                            }}
                        />
                    </View>
                );
            })}

            <Divider />

            {/* Route debugging */}
            <Button
                text="Dump route state"
                onPress={() =>
                    ToastManager.show({
                        asPopup: true,
                        text: JSON.stringify(router.rootNavigation.getState()),
                    })
                }
            />
        </ScrollView>
    );
}
