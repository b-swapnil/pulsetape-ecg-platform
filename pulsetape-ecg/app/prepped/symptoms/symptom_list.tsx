import { Button } from '@/components/Button';
import { CalloutBox } from '@/components/CalloutBox';
import { SymptomMappings } from '@/components/Symptoms';
import { symptomTrackerTable } from '@/db/schema';
import { LocalDBModels } from '@/db/types';
import { confirmWithPrompt } from '@/layouts/GlobalPopups';
import { GenericLoadingOverlay } from '@/layouts/LoadingOverlays';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { drizzleDb } from '@/store';
import { useAppRouter, usePageFocus } from '@/utils/hooks';
import { useSignalEffect } from '@preact/signals-react';
import dayjs from 'dayjs';
import { useDeepSignal } from 'deepsignal/react';
import { desc, eq } from 'drizzle-orm';
import { delay } from 'es-toolkit';
import { EditIcon, InfoIcon, Trash2Icon } from 'lucide-react-native';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';

const fetchSymptoms = async () =>
    drizzleDb.query.symptomTrackerTable.findMany({
        orderBy: [desc(symptomTrackerTable.estimated_time_milliseconds)],
        where: eq(symptomTrackerTable.patient_confirmed_validity, true),
    });

export default function Page() {
    const router = useAppRouter();
    const state = useDeepSignal({
        symptoms: [] as Array<LocalDBModels.Symptom>,
        isLoading: false,
    });

    let innerContent = <GenericLoadingOverlay isLoading={true} />;

    // Trigger re-load on every navigation to this page
    usePageFocus(async () => {
        state.isLoading = true;

        return () => {
            state.isLoading = true;
        };
    });

    useSignalEffect(() => {
        if (!state.isLoading) {
            return;
        }
        Promise.all([
            fetchSymptoms().then((s) => {
                state.symptoms = s;
            }),
            delay(1000),
        ]).then(() => {
            state.isLoading = false;
        });
    });

    if (!state.isLoading && !state.symptoms.length) {
        innerContent = (
            <View className="grow flex-center gap-2">
                <CalloutBox>
                    <Text className="text-base">No Symptoms Reported.</Text>
                </CalloutBox>
            </View>
        );
    } else if (!state.isLoading) {
        innerContent = (
            <FlatList
                className="size-full p-2"
                data={state.symptoms}
                renderItem={({ item: { estimated_time_milliseconds, symptom_type, id } }) => {
                    const symptomCount = symptom_type.list.length;
                    const symptomMappings = symptom_type.list.map((symptomKey) => SymptomMappings[symptomKey]);
                    const symptomStr = symptomMappings.map((sm) => sm.displayStr).join(', ');
                    const symptomIcons = symptomMappings.map((sm) => sm.icon);
                    const dateStr = dayjs(estimated_time_milliseconds).format('MMM D, YYYY h:mm A');

                    // Since icons are displayed in a stack, we have to offset each and also reduce size to fit based on count
                    const iconStackOffsetPx = 10;
                    return (
                        <TouchableOpacity
                            onPress={() => {
                                router.navigate(`/prepped/symptoms/symptom_reporting?existingSymptomRecordId=${id}`);
                            }}
                            className="bg-secondary-100 flex flex-row flex-nowrap gap-2 rounded-md p-4 w-full flex-center my-2 shadow-secondary-100/50 shadow-sm overflow-hidden"
                        >
                            {/* Left side = icon(s) */}
                            <View className="w-2/12 h-full flex flex-row flex-nowrap relative overflow-hidden min-h-8">
                                {symptomIcons.map((Icon, idx) => (
                                    <View
                                        key={`symptom-${id}-icon-${idx}`}
                                        className="absolute top-0 left-0"
                                        style={{
                                            paddingLeft: iconStackOffsetPx * idx,
                                            paddingRight: (symptomCount - idx) * iconStackOffsetPx,
                                            zIndex: 1 * idx,
                                        }}
                                    >
                                        <View className="bg-info-50 border-background-light border-2 p-4 rounded-full aspect-square relative w-full overflow-hidden">
                                            <View className="absolute inset-1">
                                                <Icon color="#0DA6F2" width="100%" height="100%" />
                                            </View>
                                        </View>
                                    </View>
                                ))}
                            </View>

                            {/* Middle = names, and date */}
                            <View className="flex flex-col gap-2 w-8/12">
                                <Text className="font-bold text-wrap w-full text-base">{symptomStr}</Text>
                                <Text className="text-typography-400 w-full text-base">{dateStr}</Text>
                            </View>

                            <View className="w-3/12 ml-[-8%] flex flex-row justify-evenly overflow-hidden gap-4">
                                <EditIcon color="#B1B1B1" />

                                <TouchableOpacity
                                    onPress={async (evt) => {
                                        evt.preventDefault();
                                        const deleteConfirmed = await confirmWithPrompt({
                                            title: 'Delete symptom?',
                                            bodyMessage: () => (
                                                <Text className="w-full text-center text-base">
                                                    Are you sure? This action is irreversible.
                                                </Text>
                                            ),
                                            subTitle: null,
                                        }).confirmationPromise;
                                        if (deleteConfirmed) {
                                            // This acts like a soft-delete
                                            await drizzleDb
                                                .update(symptomTrackerTable)
                                                .set({ patient_confirmed_validity: false })
                                                .where(eq(symptomTrackerTable.id, id));
                                            state.isLoading = true;
                                        }
                                    }}
                                >
                                    <Trash2Icon color="#B1B1B1" />
                                </TouchableOpacity>
                            </View>
                        </TouchableOpacity>
                    );
                }}
            />
        );
    }

    return (
        <StandardFullPage>
            {innerContent}
            {!state.isLoading && !state.symptoms.length && (
                <View className="flex flex-row w-full justify-evenly flex-nowrap p-4 mb-4 gap-4">
                    <InfoIcon size={32} color="#0DA6F2" />
                    <Text className="italic shrink text-wrap">
                        You can press the button below to record a new symptom at any time.
                    </Text>
                </View>
            )}
            <Button
                variant="info"
                text="+ New Symptom"
                className="mt-auto mb-4"
                disabled={state.isLoading}
                onPress={() => router.navigate('/prepped/symptoms/symptom_reporting')}
            />
        </StandardFullPage>
    );
}
