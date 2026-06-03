import { Button } from '@/components/Button';
import { ElapsedDuration } from '@/components/ElapsedDuration';
import { Modal } from '@/components/Modal';
import { MIN_RECORDING_MINUTES_TO_DISABLE_SECONDARY_WARNING } from '@/constants';
import { recordingState, userState } from '@/store';
import { useAppRouter, usePageFocus } from '@/utils/hooks';
import { useSignalEffect, useSignals } from '@/utils/signalsRuntime';
import { useDeepSignal } from 'deepsignal/react';
import * as duration from 'duration-fns';
import { upperFirst } from 'es-toolkit';
import { Text, View } from 'react-native';

export const EndRecordingLayout = () => {
    useSignals();
    const router = useAppRouter();
    const state = useDeepSignal({
        primaryConfirmCompleted: false,
        secondaryConfirmCompleted: false,
        totalHMDUptimeMs: 0,
        get totalMinutesRecorded() {
            return state.totalHMDUptimeMs / 1000 / 60;
        },
        get requiresExtraConfirmation() {
            return state.totalMinutesRecorded < MIN_RECORDING_MINUTES_TO_DISABLE_SECONDARY_WARNING;
        },
        get isWaitingOnExtraConfirmation() {
            return state.primaryConfirmCompleted && state.requiresExtraConfirmation && !state.secondaryConfirmCompleted;
        },
    });

    usePageFocus(async () => {
        state.totalHMDUptimeMs = await recordingState.getTotalUpTimeMs();
    });

    const elapsed = duration.normalize({ milliseconds: state.totalHMDUptimeMs });

    // Largest increment of non-zero time to show
    let smallestDurationText = '';
    for (const durationKey of duration.UNITS) {
        if (elapsed[durationKey] > 0) {
            smallestDurationText = elapsed[durationKey] + ' ' + upperFirst(durationKey);
            break;
        }
    }

    useSignalEffect(() => {
        if (!state.primaryConfirmCompleted || state.isWaitingOnExtraConfirmation) {
            return;
        }

        // TODO: end study
        router.navigate('/prepped/end_recording/upload_hold_page');
    });

    return (
        <View className="flex flex-col px-2 pt-10 grow">
            <Text className="w-full text-center text-2xl font-bold">Stop Recording?</Text>

            <View className="rounded-2xl p-6 bg-error-100 my-8">
                <Text className="w-full text-center text-black text-lg">
                    This action is irreversible. Are you sure you want to stop the recording?
                </Text>
            </View>

            <View className="w-full flex flex-col gap-2 rounded-2xl shadow-md shadow-black/50 p-4">
                <Text className="w-full text-center text-lg font-bold">Total time recorded:</Text>
                <ElapsedDuration elapsedMs={state.totalHMDUptimeMs} />
            </View>

            {/* Action buttons */}
            {userState.hasRegisteredClinicCode ? (
                <View className="flex flex-col gap-4 mt-auto">
                    <Button
                        testID="EndRecording__PrimaryConfirmButton"
                        variant="error"
                        text="Yes, stop recording."
                        onPress={() => {
                            state.primaryConfirmCompleted = true;
                        }}
                    />
                    <Button
                        variant="info"
                        text="No, take me back."
                        onPress={() => {
                            router.back();
                        }}
                    />
                </View>
            ) : (
                <View className="flex-center grow">
                    <View className="bg-error-200/20 rounded-lg p-4 flex flex-col gap-4">
                        <Text className="text-lg" testID="EndRecording__NoClinicCode">
                            You cannot stop the recording until you have entered a clinic code
                        </Text>
                        <Button
                            variant="info"
                            text="Press to Configure Now"
                            onPress={() => {
                                router.navigate('/profile');
                            }}
                        />
                    </View>
                </View>
            )}

            <Modal variant="sticky" isOpen={state.isWaitingOnExtraConfirmation} className="flex flex-col w-full">
                <View className="flex flex-col gap-4">
                    <Text className="text-xl w-full text-center font-bold">Are you sure?</Text>
                    <Text className="text-lg w-full text-center text-gray-500">
                        You have only recorded {smallestDurationText} so far.
                    </Text>
                </View>

                <View className="flex flex-row flex-wrap w-full mt-8 gap-4">
                    <Button
                        text="Stop Recording Anyways"
                        className="w-full"
                        variant="error"
                        onPress={() => {
                            state.secondaryConfirmCompleted = true;
                        }}
                    />
                    <Button
                        text="Cancel"
                        className="w-full"
                        variant="info"
                        onPress={() => {
                            state.primaryConfirmCompleted = false;
                        }}
                    />
                </View>
            </Modal>
        </View>
    );
};
