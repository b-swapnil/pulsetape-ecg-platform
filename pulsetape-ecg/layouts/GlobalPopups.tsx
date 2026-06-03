import { IS_DEV } from '@/common/isomorphic';
import { Button } from '@/components/Button';
import { FancyCalloutBox } from '@/components/CalloutBox';
import { Modal, PopupVariant } from '@/components/Modal';
import { APP_NAME, BUILD_INFO } from '@/constants';
import { symptomTrackerTable } from '@/db/schema';
import { globalInit } from '@/init';
import { dialogState, drizzleDb, KeyValueStore, KVStoreMappings, ToastManager } from '@/store';
import { DANGER__forceResetDatabase } from '@/utils/dx';
import { useSignals } from '@/utils/signalsRuntime';
import { and, eq, isNull } from 'drizzle-orm';
import { uniqueId } from 'es-toolkit/compat';
import { ComponentProps } from 'react';
import { Text, View } from 'react-native';
import { ReleaseNotes } from './ReleaseNotes';

export const confirmWithPrompt = ({
    popupId,
    title,
    subTitle = 'Please confirm:',
    bodyMessage,
    confirmText = 'Yes',
    rejectText = 'No',
    dismissible = false,
    closeOnConfirmSelected = true,
    variant = 'modal',
}: {
    title: string;
    subTitle?: string | null;
    bodyMessage: string | ((...args: any[]) => React.ReactNode);
    popupId?: string;
    confirmText?: string;
    rejectText?: string;
    dismissible?: boolean;
    closeOnConfirmSelected?: boolean;
    variant?: PopupVariant;
}) => {
    let resolver: (confirmed: boolean) => void;
    const confirmationPromise = new Promise<boolean>((resolve) => {
        resolver = (confirmed) => {
            resolve(confirmed);
            if (closeOnConfirmSelected) {
                dialogState.closeCurrentPopup();
            }
        };
    });
    const modalBody = (
        <View className="flex flex-col gap-4">
            <Text className="text-xl w-full text-center font-bold">{title}</Text>
            {typeof subTitle === 'string' && <Text className="italic w-full text-center text-lg">{subTitle}</Text>}
            {typeof bodyMessage === 'string' ? (
                <Text className="text-left text-base">{bodyMessage}</Text>
            ) : (
                bodyMessage()
            )}
        </View>
    );

    const modalFooter = (
        <View className="flex flex-row flex-nowrap w-full justify-around">
            <Button
                className="w-5/12"
                text={rejectText}
                onPress={() => {
                    resolver(false);
                }}
            />
            <Button
                className="w-5/12"
                text={confirmText}
                variant="warning"
                onPress={() => {
                    resolver(true);
                }}
            />
        </View>
    );
    popupId = popupId || uniqueId();
    dialogState.addPopup({
        id: popupId,
        dismissible,
        variant,
        content: {
            children: modalBody,
            footer: modalFooter,
        },
    });
    return {
        confirmationPromise,
        popupId,
    };
};

const NewInstallDetectedContent = ({
    previouslyInstalledBuildString,
    currentBuildString,
    onComplete,
}: {
    previouslyInstalledBuildString: string;
    currentBuildString: string;
    onComplete: () => void;
}) => {
    const saveUpdatedVersion = () =>
        KeyValueStore.setValue(KVStoreMappings.INSTALLED_BUILD_STRING, currentBuildString, 'keychain');

    if (!IS_DEV) {
        return <></>;
    }
    return (
        <View className="flex flex-col gap-4">
            <FancyCalloutBox variant="info" noIcon text="A new build has been detected!" />

            <Text className="text-2xs">New: {currentBuildString}</Text>

            <Text className="w-full text-center text-base">Release notes (scrollable)</Text>
            <View className="w-full h-60 grow border border-brand-blue-400/40 rounded-md p-2 shadow-brand-blue-400/40 shadow-md">
                <ReleaseNotes />
            </View>

            <FancyCalloutBox variant="warning" noIcon>
                <Text className="text-base">It is recommended to force-reset data between builds.</Text>
            </FancyCalloutBox>

            <View className="w-full flex flex-col gap-2">
                <Button
                    variant="warning"
                    text="Reset"
                    onPress={async () => {
                        await saveUpdatedVersion();
                        await DANGER__forceResetDatabase({ router: undefined });
                        await globalInit({ reRun: true });
                        onComplete();
                    }}
                />
                <Button
                    variant="error"
                    text="Ignore"
                    onPress={async () => {
                        await saveUpdatedVersion();
                        onComplete();
                    }}
                />
            </View>
        </View>
    );
};

/**
 * Check for any items in state and/or DB that should trigger a global popup
 */
export const populateGlobalPopupItemQueue = async () => {
    // Check if legal disclaimer needs to be displayed
    const legalDisclaimerAcknowledged = await KeyValueStore.getValue(KVStoreMappings.INITIAL_LEGAL_DISCLAIMER_ACK);
    const legalDisclaimerPopupID = 'legal-ack-modal';
    if (!legalDisclaimerAcknowledged && !dialogState.globalPopupIDs.includes(legalDisclaimerPopupID)) {
        dialogState.addPopup({
            id: legalDisclaimerPopupID,
            variant: 'modal',
            content: {
                children: (
                    <View className="flex flex-col gap-8">
                        <Text className="w-full text-center font-bold text-xl">Please Read Before Use</Text>

                        <Text className="text-base">
                            {APP_NAME} is not intended for live diagnostics, and its output should only be reviewed by a
                            qualified healthcare professional.
                        </Text>

                        <Text className="text-base">
                            If you believe that you are experiencing a medical emergency, call emergency services
                            immediately.
                        </Text>
                    </View>
                ),
                footer: (
                    <View className="w-full flex-center">
                        <Button
                            text="OK"
                            onPress={async () => {
                                await KeyValueStore.setValue(KVStoreMappings.INITIAL_LEGAL_DISCLAIMER_ACK, true);
                                dialogState.closeCurrentPopup();
                            }}
                        />
                    </View>
                ),
            },
        });
    }

    // Check for unconfirmed fall detection instances
    const unConfirmedFalls = await drizzleDb.query.symptomTrackerTable.findMany({
        where: and(eq(symptomTrackerTable.origin, 'system'), isNull(symptomTrackerTable.patient_confirmed_validity)),
    });
    for (const symptom of unConfirmedFalls) {
        const popupId = `sym-confirm-${symptom.id}`;
        if (dialogState.globalPopupIDs.includes(popupId)) {
            continue;
        }
        const bodyMessage = `Did you have a fall around ${symptom.estimated_time_milliseconds.toLocaleString(
            undefined,
            {
                dateStyle: 'medium',
                timeStyle: 'short',
            },
        )}`;

        const fallConfirmed = await confirmWithPrompt({
            popupId,
            title: 'Fall Detected!',
            subTitle: 'Please confirm:',
            bodyMessage,
        }).confirmationPromise;

        await drizzleDb
            .update(symptomTrackerTable)
            .set({ patient_confirmed_validity: fallConfirmed })
            .where(eq(symptomTrackerTable.id, symptom.id));
    }

    // DEV-ONLY app state reset
    if (!IS_DEV) {
        return;
    }
    const newBuildDetectedPopupId = 'new-build-detected-popup';
    const previouslyInstalledBuildString =
        (await KeyValueStore.getValue(KVStoreMappings.INSTALLED_BUILD_STRING, 'keychain')) || '(UNSET)';
    const currentBuildString = `${BUILD_INFO.BUILD_NAME}::${BUILD_INFO.BUILD_STAMP_SEC}`;
    if (
        previouslyInstalledBuildString !== currentBuildString &&
        !dialogState.globalPopupIDs.includes(legalDisclaimerPopupID)
    ) {
        dialogState.addPopup({
            variant: 'modal',
            id: newBuildDetectedPopupId,
            content: {
                children: (
                    <NewInstallDetectedContent
                        previouslyInstalledBuildString={previouslyInstalledBuildString}
                        currentBuildString={currentBuildString}
                        onComplete={() => {
                            dialogState.closeCurrentPopup();
                            ToastManager.show({
                                variant: 'success',
                                text: 'Data updated!',
                            });
                        }}
                    />
                ),
            },
        });
    }
};

export type GlobalPopupItem = {
    id: string;
    dismissible?: boolean;
    content: ComponentProps<typeof Modal>;
    variant: 'modal' | 'sticky';
};

export const GlobalPopupsLoader = () => {
    useSignals();
    const activePopup = dialogState.currentPopup as GlobalPopupItem | undefined;

    if (!activePopup) {
        return <></>;
    }

    const { variant } = activePopup;
    const { key, ...modalProps }: typeof activePopup.content = {
        ...activePopup.content,
        isOpen: true,
        variant,
    };

    return (
        <Modal
            testID="GlobalPopupModal"
            key={key}
            {...modalProps}
            size={variant === 'sticky' ? 'full' : 'md'}
            onClose={() => {
                if (!activePopup.dismissible) {
                    return;
                }
                dialogState.closeCurrentPopup();
            }}
        />
    );
};
