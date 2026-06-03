import { ExclamationMarkIcon } from '@/components/Icons';
import { getRecordingStudy } from '@/store';
import { runDeviceCheckInAndSync, runServerSync } from '@/tasks';
import { useIsMounted } from '@/utils/hooks';
import { useSignals } from '@/utils/signalsRuntime';
import { useDeepSignal } from 'deepsignal/react';
import { assert, delay } from 'es-toolkit';
import { PlayCircleIcon } from 'lucide-react-native';
import { useCallback, useEffect, useRef } from 'react';
import { Text, View } from 'react-native';
import * as Progress from 'react-native-progress';

export const SyncEverythingLayout = ({
    keepReCheckingForNewData = false,
    offloadSamplesFirst = false,
    onComplete: _onComplete,
    onError: _onError,
}: {
    keepReCheckingForNewData?: boolean;
    offloadSamplesFirst?: boolean;
    onComplete: () => void | Promise<void>;
    onError?: () => void | Promise<void>;
}) => {
    useSignals();
    const isMounted = useIsMounted();
    const state = useDeepSignal({
        isOffloadingFromHMD: false,
        isUploading: false,
        percentCompleted: 0.01,
        uploadComplete: false,
    });
    const onComplete = useRef(_onComplete);

    const runUploadLoop = useCallback(async () => {
        if (state.isUploading || state.uploadComplete || state.isOffloadingFromHMD) {
            return;
        }
        if (offloadSamplesFirst) {
            state.isOffloadingFromHMD = true;
            await runDeviceCheckInAndSync({
                forceDataPull: true,
                initiator: 'USER',
            });
            state.isUploading = true;
            state.isOffloadingFromHMD = false;
        }
        state.isUploading = true;
        const study = await getRecordingStudy();
        // @TODO better sync here
        assert(study.remote_copy_id !== null, 'Requires study to be set');
        await runServerSync({
            study,
            onProgressUpdate: (percentCompleted) => {
                state.percentCompleted = percentCompleted;
            },
        });
        state.uploadComplete = true;
        state.isUploading = false;
        if (keepReCheckingForNewData) {
            await delay(2000);
            runUploadLoop();
        } else {
            onComplete.current();
        }
    }, [state, keepReCheckingForNewData, offloadSamplesFirst]);

    useEffect(() => {
        if (!isMounted) {
            return;
        }
        runUploadLoop();
    }, [isMounted, runUploadLoop]);

    return (
        <View className="flex flex-col gap-4 grow">
            {/* Top section */}
            <View className="w-full flex-col justify-center gap-10 px-10 grow">
                <View className="w-full flex-center px-20">
                    <View className="aspect-square bg-error-50 rounded-full overflow-hidden flex-center p-4">
                        <ExclamationMarkIcon width="100%" />
                    </View>
                </View>
                <Text className="text-black text-3xl w-full text-center font-bold">Upload Required</Text>

                <Text className="text-lg w-full text-center">
                    There is ECG data that has not been uploaded to the cloud.
                </Text>
            </View>

            {/* Upload box */}
            <View className="bg-secondary-100 rounded-md flex flex-col p-4 gap-4 mt-auto mb-20">
                <View className="w-full flex flex-row items-center gap-4">
                    <View className="rounded-full bg-info-50 flex-center aspect-square p-4">
                        <PlayCircleIcon color="#0DA6F2" />
                    </View>
                    <Text className="text-info-600 font-bold text-base">Uploading...</Text>
                </View>
                <View className="w-full flex flex-row gap-4">
                    {state.isUploading && (
                        <>
                            <View className="grow px-8 py-2">
                                <Progress.Bar
                                    progress={state.percentCompleted}
                                    color="#0DA6F2"
                                    width={null}
                                    height={10}
                                />
                            </View>
                            <Text className="shrink min-w-36 text-base">
                                {(state.percentCompleted * 100).toFixed(0)}% Complete
                            </Text>
                        </>
                    )}
                    {state.isOffloadingFromHMD && (
                        <View className="w-full">
                            <Progress.Bar indeterminate color="#0DA6F2" width={null} height={10} />
                        </View>
                    )}
                </View>
            </View>
        </View>
    );
};
