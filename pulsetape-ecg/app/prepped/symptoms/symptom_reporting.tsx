import { Button } from '@/components/Button';
import { ControlledInputField } from '@/components/ControlledInputField';
import { SymptomActivitySelector, SymptomSelectionGrid } from '@/components/Symptoms';
import { Symptom, symptomTrackerTable } from '@/db/schema';
import { LocalDBModels } from '@/db/types';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { drizzleDb, getOrCreateRecordingSession, getRecordingStudy, ToastManager } from '@/store';
import { runServerSync } from '@/tasks';
import { useAppRouter } from '@/utils/hooks';
import { clsx } from 'clsx';
import dayjs from 'dayjs';
import { eq } from 'drizzle-orm';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

const dateToDateState = (date: Date) => {
    const dateObj = date ? dayjs(date) : dayjs(new Date());
    return {
        value: date,
        dayjsValue: dateObj,
        formValue: dateObj.toISOString(),
        valueToDisplay: dateObj.format('MMM D, YYYY h:mm A'),
    };
};

export default function Page() {
    const router = useAppRouter();
    const { existingSymptomRecordId } = useLocalSearchParams<{ existingSymptomRecordId?: string }>();

    const [existingSymptomRecord, setExistingSymptomRecord] = useState<LocalDBModels.Symptom | undefined>(undefined);
    const [selectedSymptoms, setSelectedSymptoms] = useState<Set<Symptom>>(new Set());
    const [physicalActivityIndicated, setPhysicalActivityIndicated] = useState<boolean | undefined>(undefined);

    const [symptomDateTime, setSymptomDateTime] = useState(dateToDateState(new Date()));

    const onSavePress = useCallback(async () => {
        const errors: string[] = [];
        if (!selectedSymptoms.size) {
            errors.push('You must select at least one symptom');
        }
        if (physicalActivityIndicated === undefined) {
            errors.push('You must confirm your physical activity during the event');
        }

        if (errors.length) {
            ToastManager.show({
                variant: 'error',
                text: ['Errors:', ...errors].join('\n'),
            });
            return;
        }

        const updatedProps = {
            estimated_time_milliseconds: symptomDateTime.dayjsValue.toDate(),
            patient_confirmed_validity: true,
            patient_indicated_physical_activity: physicalActivityIndicated,
            symptom_type: { list: Array.from(selectedSymptoms) },
        };

        if (existingSymptomRecord) {
            await drizzleDb
                .update(symptomTrackerTable)
                .set(updatedProps)
                .where(eq(symptomTrackerTable.id, existingSymptomRecord.id));
        } else {
            const session = await getOrCreateRecordingSession();
            const symptomInsertResponse = await drizzleDb
                .insert(symptomTrackerTable)
                .values({
                    origin: 'patient',
                    session_id: session.sessionId,
                    ...updatedProps,
                })
                .returning();
            setExistingSymptomRecord(symptomInsertResponse[0]);
        }

        const study = await getRecordingStudy();
        await runServerSync({
            study,
            syncSamples: false,
            syncSymptoms: true,
        });

        router.replace('/prepped/symptoms/symptom_list');
    }, [existingSymptomRecord, physicalActivityIndicated, router, selectedSymptoms, symptomDateTime.dayjsValue]);

    // If this page was navigated to from an existing system record, load it
    // from the DB and reconstruct state from it
    useEffect(() => {
        (async () => {
            if (!existingSymptomRecordId) {
                return;
            }
            const symptomRecord = await drizzleDb.query.symptomTrackerTable.findFirst({
                where: eq(symptomTrackerTable.id, existingSymptomRecordId),
            });
            if (!symptomRecord) {
                return;
            }
            setExistingSymptomRecord(symptomRecord);
            setPhysicalActivityIndicated(symptomRecord.patient_indicated_physical_activity);
            setSymptomDateTime(dateToDateState(symptomRecord.estimated_time_milliseconds));
            setSelectedSymptoms(new Set(symptomRecord.symptom_type.list));
        })();
    }, [existingSymptomRecordId]);

    const saveEnabled = physicalActivityIndicated !== undefined && selectedSymptoms.size > 0;

    return (
        <StandardFullPage screenOptions={{ title: 'Symptoms' }}>
            <SymptomSelectionGrid className="grow" symptomState={[selectedSymptoms, setSelectedSymptoms]} />

            <View className="py-2 px-4 flex flex-col gap-2 xl:gap-4">
                {/* Timestamp */}
                <View className="rounded-lg flex-center w-full h-10">
                    <ControlledInputField
                        label=""
                        type="date"
                        onChange={({ date }) => {
                            if (!date) {
                                return;
                            }
                            setSymptomDateTime(dateToDateState(date));
                        }}
                        {...symptomDateTime}
                        pickerProps={{
                            mode: 'datetime',
                            maximumDate: new Date(),
                        }}
                        renderStyle="modal"
                        modalUseExplicitSave
                    />
                </View>

                <Text className="w-full text-center text-base xl:text-lg italic text-typography-500">
                    Symptom occurred while:
                </Text>
                <SymptomActivitySelector
                    onChange={setPhysicalActivityIndicated}
                    physicalActivityIndicated={physicalActivityIndicated}
                />

                {/* Action buttons */}
                <View className="flex flex-row gap-2 flex-nowrap w-full">
                    <Button
                        className={clsx('w-full flex flex-row', { '!bg-gray-400': !saveEnabled })}
                        onPress={() => onSavePress()}
                    >
                        <Text className="text-white text-lg">Save</Text>
                    </Button>
                </View>
            </View>
        </StandardFullPage>
    );
}
