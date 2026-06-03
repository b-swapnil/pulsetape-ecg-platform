import { IndeterminateSpinnerProgressIndicator } from '@/components/ProgressIndicators';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { SyncEverythingLayout } from '@/layouts/SyncEverything';
import { ActionableState } from '@/types';
import { useState } from 'react';
import { Text, View } from 'react-native';

export default function Page() {
    const [uploadState, setUploadState] = useState<ActionableState>({ status: 'in_progress' });
    const [generationState, setGenerationState] = useState<ActionableState>({ status: 'unset' });

    return (
        <StandardFullPage>
            {uploadState.status === 'in_progress' && (
                <SyncEverythingLayout
                    offloadSamplesFirst
                    onComplete={() => {
                        setUploadState({ status: 'succeeded' });
                        setGenerationState({ status: 'in_progress' });
                    }}
                />
            )}
            {generationState.status === 'in_progress' && (
                <View className="flex flex-col gap-4 items-center justify-center h-full">
                    <View className="w-full flex-center px-6 aspect-square">
                        <IndeterminateSpinnerProgressIndicator />
                    </View>
                    <View className="grow flex-center">
                        <Text className="text-2xl">Generating Report...</Text>
                    </View>
                </View>
            )}
        </StandardFullPage>
    );
}
