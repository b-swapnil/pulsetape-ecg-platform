import { RootLogger } from '@/common/logging';
import { IndeterminateSpinnerProgressIndicator } from '@/components/ProgressIndicators';
import { deviceTable, recordingStudiesTable } from '@/db/schema';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { bleState, drizzleDb } from '@/store';
import { API } from '@/utils/api';
import { useAppRouter, useIsMounted } from '@/utils/hooks';
import { useSignals } from '@/utils/signalsRuntime';
import { clsx } from 'clsx';
import { and, eq, isNull } from 'drizzle-orm';
import { debounce, delay } from 'es-toolkit';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

export default function Page() {
    useSignals();
    const hmd = bleState.hmd;
    const router = useAppRouter();
    const [terminateConfirmed, setTerminateConfirmed] = useState(false);
    const [terminationInProgress, setTerminationInProgress] = useState(false);
    const mounted = useIsMounted();

    // Create a debounced function that sets terminateConfirmed to true after 5 seconds
    const debouncedConfirmTerminate = useRef(
        debounce(() => {
            setTerminateConfirmed(true);
        }, 5000),
    ).current;

    useEffect(() => {
        if (!mounted) {
            return;
        }
        if (mounted && hmd) {
            debouncedConfirmTerminate();
        } else {
            debouncedConfirmTerminate.cancel();
        }
    }, [mounted, hmd, debouncedConfirmTerminate]);

    useEffect(() => {
        if (!terminateConfirmed || terminationInProgress || !hmd) {
            return;
        }

        const { deviceIdHexStr } = hmd;

        RootLogger.warn(`Terminating device / powering off ${deviceIdHexStr}`);

        setTerminationInProgress(true);
        hmd.wrappedDevice.utils
            .writeSetting('OPERATING_STATE', { state: 1 })
            .catch((err) => {
                // TODO decide
            })
            .finally(async () => {
                const endedAt = new Date();
                const activeStudy = bleState.deviceRecord
                    ? await drizzleDb.query.recordingStudiesTable.findFirst({
                          where: and(
                              eq(recordingStudiesTable.device, bleState.deviceRecord.id),
                              isNull(recordingStudiesTable.ended_at),
                          ),
                      })
                    : undefined;
                await Promise.allSettled([
                    delay(2000),
                    drizzleDb
                        .update(deviceTable)
                        .set({
                            terminated_at: endedAt,
                        })
                        .where(eq(deviceTable.deviceIdHex, deviceIdHexStr)),
                    ...(activeStudy
                        ? [
                              drizzleDb
                                  .update(recordingStudiesTable)
                                  .set({
                                      ended_at: endedAt,
                                  })
                                  .where(eq(recordingStudiesTable.id, activeStudy.id)),
                          ]
                        : []),
                    ...(bleState.deviceRecord?.remote_copy_id
                        ? [API.endStudy(bleState.deviceRecord.remote_copy_id)]
                        : []),
                ]);
                router.replace('/prepped/end_recording/dispose_instructions');
            });
    }, [terminationInProgress, terminateConfirmed, hmd, router]);

    return (
        <StandardFullPage screenOptions={{ title: 'Final Steps' }} className="justify-evenly">
            <View className="w-full flex-center">
                <Image
                    style={{ aspectRatio: 1, width: '60%', height: 'auto' }}
                    contentFit="cover"
                    source={
                        bleState.hmd
                            ? require('@/assets/images/hmd_connection.svg')
                            : require('@/assets/images/errors/connection_lost-ble.svg')
                    }
                />
            </View>

            <Text className="font-bold text-xl w-full text-center" testID="UploadCompleted__PrimaryText">
                {bleState.hmd
                    ? 'Please wait while we prepare the device for disposal'
                    : 'Please bring your device within range of your phone and make sure your bluetooth is enabled.'}
            </Text>

            <View
                className={clsx('flex flex-col justify-end items-center w-full gap-4 shrink', {
                    'opacity-0': !bleState.hmd,
                })}
            >
                <Text className="w-full text-center text-lg italic text-typography-600">
                    Running some final operations...
                </Text>
                <IndeterminateSpinnerProgressIndicator className="size-48 shrink" />
            </View>
        </StandardFullPage>
    );
}
