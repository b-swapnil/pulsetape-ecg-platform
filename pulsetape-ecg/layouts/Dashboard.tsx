import { DeviceUtils, type LiveDataUsage } from '@/ble_devices/device_wrapper';
import { IS_DEV, IS_JEST } from '@/common/isomorphic';
import { Button } from '@/components/Button';
import { ElapsedDuration } from '@/components/ElapsedDuration';
import { HMDBatteryIndicator } from '@/components/HMDBatteryIndicator';
import { CardiologyIcon } from '@/components/Icons';
import { PulseBackground } from '@/components/PulseBackground';
import { WaveFormRenderer } from '@/components/WaveFormRendering';
import { LocalDBModels } from '@/db/types';
import {
    bleState,
    getOrCreateRecordingSession,
    globalFlags,
    LastConnectedHMD,
    liveDataStreamState,
    recordingState,
    ToastManager,
    userState,
} from '@/store';
import { runLiveDataStream } from '@/tasks';
import { useAppRouter, usePageFocus } from '@/utils/hooks';
import { useSignals } from '@/utils/signalsRuntime';
import { useIsFocused } from '@react-navigation/native';
import { clsx } from 'clsx';
import { HeartIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';

export const Dashboard = () => {
    useSignals();
    const router = useAppRouter();
    const focused = useIsFocused();
    const currentlyStreaming = liveDataStreamState.currentlyStreaming;
    const [elapsedTime, setElapsedTime] = useState(0);
    const [hmdRecord, setHmdRecord] = useState<LocalDBModels.Device | undefined>(undefined);
    const [liveDataUsage, setLiveDataUsage] = useState<LiveDataUsage | undefined>(undefined);

    const liveDataRestrictedMessage: null | string =
        liveDataUsage && liveDataUsage.userUsageRateLimitHit.limitHit
            ? `To preserve battery life, live data usage is restricted until tomorrow`
            : null;

    usePageFocus(async () => {
        const deviceRecord = await LastConnectedHMD.get();
        setHmdRecord(deviceRecord);
        if (bleState.hmd && userState.initialOnboardingCompleted) {
            await getOrCreateRecordingSession();
        }
    });

    // 1-second timer loop
    useEffect(() => {
        if (!hmdRecord) {
            setElapsedTime(0);
            return;
        }
        DeviceUtils.getLiveDataUsage(hmdRecord).then(setLiveDataUsage);
        const intervalId = setInterval(() => {
            recordingState.refreshTotalTimeCalculation();
            setElapsedTime(recordingState.totalTimeMs);
        }, 1000);

        return () => clearInterval(intervalId);
    }, [hmdRecord]);

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { avgHeartRateBPM, updatedAtMs, stepCount, temperatureInF } = liveDataStreamState.computed || {};

    const displayStrings = {
        totalSteps: (stepCount ?? '---').toString(),
        tempInF: temperatureInF ? temperatureInF.toFixed(1) + ' F' : '---',
        BPM: avgHeartRateBPM ? avgHeartRateBPM.toFixed(0) : '---',
    };

    // Auto-run live waveform demo for user, if first time seeing dashboard
    useEffect(() => {
        (async () => {
            if (!focused || !bleState.hmd || liveDataStreamState.currentlyStreaming || IS_JEST) {
                return;
            }
            const shouldRunLiveDemo = await bleState.hmd.wrappedDevice.utils.getShouldRunDashboardLiveDataDemo();
            if (!shouldRunLiveDemo) {
                return;
            }

            // Trigger run of live demo, which should also count towards usage and disable future automated runs
            return runLiveDataStream({ maxDurationSeconds: 10, userInitiated: true });
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focused, bleState.hmd, liveDataStreamState.currentlyStreaming]);

    useEffect(() => {
        if (!focused) {
            return;
        }
        if (recordingState.currentRecordingSession?.endTimeMs) {
            router.navigate('/prepped/end_recording/upload_completed_page');
        }
    }, [focused, router, recordingState.currentRecordingSession?.endTimeMs]);

    return (
        <View className="flex flex-col gap-6 h-full">
            {/* Recording Indicator */}
            <View className="w-full px-2">
                <ElapsedDuration elapsedMs={elapsedTime} />
            </View>

            <View className="relative w-full h-0">
                {/* Battery indicator (top left) */}
                <TouchableOpacity
                    onPress={() => {
                        if (IS_DEV) {
                            ToastManager.show({
                                variant: 'default',
                                text: `Battery level = ${bleState.hmdBatteryLevel.value}\nUpdated at = ${new Date(bleState.hmdBatteryLevel.lastUpdatedMs).toLocaleTimeString()}`,
                            });
                        }
                    }}
                    className="absolute top-0 left-2 z-10"
                >
                    <HMDBatteryIndicator size={40} />
                </TouchableOpacity>
                {/* Refresh button (top right) */}
                <TouchableOpacity
                    testID={`Dashboard__RefreshButton__${currentlyStreaming || !!liveDataRestrictedMessage ? 'Disabled' : 'Enabled'}`}
                    disabled={currentlyStreaming}
                    onPress={async () => {
                        if (liveDataRestrictedMessage) {
                            ToastManager.show({
                                variant: 'warning',
                                text: liveDataRestrictedMessage,
                            });
                            return;
                        }
                        await runLiveDataStream({ maxDurationSeconds: 10, userInitiated: true });
                        // Refresh live data usage
                        if (hmdRecord) {
                            setLiveDataUsage(await DeviceUtils.getLiveDataUsage(hmdRecord));
                        }
                    }}
                    className="absolute top-0 right-2 z-10"
                >
                    {!currentlyStreaming && (
                        <CardiologyIcon
                            testID="Dashboard__RefreshButton__Icon"
                            width={40}
                            height={40}
                            color={liveDataRestrictedMessage ? '#4b5563' : '#06ADF2'}
                            opacity={liveDataRestrictedMessage ? 0.75 : 1}
                        />
                    )}
                </TouchableOpacity>
            </View>

            {/* BPM / pulse animation */}
            <View className="-mt-4 w-full flex-center shrink">
                <View className="flex-center h-[120%] max-w-full relative flex-nowrap flex-col overflow-hidden aspect-square">
                    <PulseBackground animate={currentlyStreaming} pulseColor="#4499F0" innerCircleOpacity={0.9}>
                        <View className="flex-center">
                            <HeartIcon fill="#AA2E26" color="#AA2E26" />
                            <Text className="mt-4 text-6xl text-typography-0">{displayStrings.BPM}</Text>
                            <Text className="text-xl text-typography-0">BPM</Text>
                        </View>
                    </PulseBackground>
                </View>
            </View>

            <View className="relative w-full h-0 -mt-2"></View>

            <View
                className={clsx('w-full aspect-[16/7]', {
                    debug: globalFlags.showDebugUx,
                })}
            >
                <WaveFormRenderer />
            </View>

            <View className="mt-auto mb-4 flex flex-col gap-4">
                {userState.erModeEnabled && (
                    <Button
                        variant="info"
                        text="Generate Report"
                        onPress={() => {
                            router.navigate('/prepped/er_reporting/generate_report');
                        }}
                    />
                )}
                <Button
                    variant="info"
                    className="mt-auto mb-4"
                    onPress={() => router.navigate('/prepped/symptoms/symptom_reporting')}
                >
                    <Text className="text-white text-2xl font-bold">+ Add Symptom</Text>
                </Button>
            </View>
        </View>
    );
};
