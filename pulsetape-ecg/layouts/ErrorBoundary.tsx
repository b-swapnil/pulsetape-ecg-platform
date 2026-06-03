import { Button } from '@/components/Button';
import { ErrorContent } from '@/layouts/ErrorContent';
import { API } from '@/utils/api';
import { ErrorBoundaryProps } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';

export function CustomErrorBoundary({
    error,
    retry,
    Shell,
}: ErrorBoundaryProps & { Shell: React.ComponentType<React.PropsWithChildren> }) {
    const [remoteLogEntryID, setRemoteLogEntryID] = useState<string | null>(null);
    const [errorDetailsExpanded, setErrorDetailsExpanded] = useState(false);

    useEffect(() => {
        (async () => {
            try {
                const logEntry = await API.log({
                    log_level: 'CRITICAL',
                    message: 'Error Boundary Triggered',
                    extra_details: JSON.stringify(error),
                });
                if (!logEntry.error) {
                    setRemoteLogEntryID(logEntry.data.id);
                }
            } catch {}
        })();
    }, [error]);
    return (
        <Shell>
            <ErrorContent
                id="UnexpectedError"
                notificationTitle="Unexpected Error"
                errorContent={{
                    actionContent: () => <Button onPress={retry} text="Retry" />,
                    messageBody: (
                        <View className="flex flex-col gap-4">
                            <Text className="text-base">An unexpected error has been encountered.</Text>
                            {remoteLogEntryID && (
                                <Text className="w-full text-sm font-mono" testID="remote-log-entry-id">
                                    ID: {remoteLogEntryID}
                                </Text>
                            )}

                            <View className="flex flex-col">
                                <TouchableOpacity
                                    className="w-full flex flex-row flex-nowrap gap-4"
                                    onPress={() => setErrorDetailsExpanded((e) => !e)}
                                >
                                    {errorDetailsExpanded ? <Text className="text-base">▼</Text> : <Text>▶</Text>}
                                    <Text className="text-base">
                                        {errorDetailsExpanded ? 'Hide' : 'Show'} Error Details
                                    </Text>
                                </TouchableOpacity>
                                {errorDetailsExpanded && (
                                    <ScrollView className="w-full pl-4 pt-4">
                                        <Text className="w-full border border-dashed border-typography-200 p-4 text-base">
                                            {error?.name}: {error?.message}
                                        </Text>
                                    </ScrollView>
                                )}
                            </View>
                        </View>
                    ),
                }}
            />
        </Shell>
    );
}
