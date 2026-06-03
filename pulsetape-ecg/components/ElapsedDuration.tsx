import { DEFAULT_MAX_RECORDING_DURATION_MINUTES } from '@/constants';
import { bleState, recordingState, userState } from '@/store';
import { useSignals } from '@/utils/signalsRuntime';
import { clsx } from 'clsx';
import * as duration from 'duration-fns';
import { Text, View } from 'react-native';

export const ElapsedDuration = ({
    elapsedMs,
    unitClassName: _unitClassName,
    valueClassName: _valueClassName,
}: {
    elapsedMs: number;
    unitClassName?: string;
    valueClassName?: string;
}) => {
    useSignals();

    const valueClassName = clsx('text-lg font-semibold text-typography-700', _valueClassName);
    const unitClassName = clsx('text-sm text-typography-700', _unitClassName);
    const elapsed = duration.normalize({ milliseconds: elapsedMs });

    let gaugeDisplay: React.ReactNode = undefined;
    const deviceRecord = bleState.deviceRecord;
    let configuredDurationInMinutes =
        (userState.server?.clinics[0] as any)?.configured_session_duration_in_hours ??
        deviceRecord?.configuredSessionDurationInHours;

    // If ER mode is explicitly disabled, but total desired duration is not known, default to the max allowable
    if (deviceRecord?.er_mode_disabled === true) {
        configuredDurationInMinutes = DEFAULT_MAX_RECORDING_DURATION_MINUTES;
    }

    if (configuredDurationInMinutes) {
        const desiredDayCount = Math.max(1, Math.round(configuredDurationInMinutes / (24 * 60)));
        const fillPercentage = recordingState.totalTimeMs / 1000 / (configuredDurationInMinutes * 60);
        gaugeDisplay = (
            <View className="rounded-lg w-full h-4 gap-1 justify-start overflow-hidden relative bg-secondary-500">
                <View
                    className="bg-success-400 h-full rounded-e-md"
                    style={{ width: `${fillPercentage * 100}%` }}
                ></View>
                <View className="absolute top-0 left-0 size-full flex flex-row">
                    {Array(desiredDayCount)
                        .fill(null)
                        .map((_, idx) => (
                            <View key={`g-tick-${idx}`} className="h-full grow">
                                {idx < desiredDayCount - 1 && <View className="h-full w-[2px] bg-info-0 ml-auto" />}
                            </View>
                        ))}
                </View>
            </View>
        );
    }

    return (
        <View className="w-full flex flex-col gap-4 p-4 bg-info-0 rounded-2xl">
            <View className="flex flex-row w-full justify-center items-end gap-4">
                <View className="flex flex-row items-baseline">
                    <Text className={valueClassName}>{elapsed.hours}</Text>
                    <Text className={unitClassName}>h</Text>
                </View>
                <View className="flex flex-row items-baseline">
                    <Text className={valueClassName}>{elapsed.minutes}</Text>
                    <Text className={unitClassName}>m</Text>
                </View>
                <View className="flex flex-row items-baseline">
                    <Text className={valueClassName}>{elapsed.seconds}</Text>
                    <Text className={unitClassName}>s</Text>
                </View>
                <Text className="text-xl font-semibold text-typography-700">Recorded</Text>
            </View>
            {gaugeDisplay}
        </View>
    );
};
