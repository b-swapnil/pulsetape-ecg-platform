import { Button } from '@/components/Button';
import { FancyCalloutBox } from '@/components/CalloutBox';
import { ControlledInputField, RHFControlledInputField } from '@/components/ControlledInputField';
import { Modal } from '@/components/Modal';
import { bleState, ToastManager, userState } from '@/store';
import type { BackendModels } from '@/types';
import { API } from '@/utils/api';
import { useAppRouter } from '@/utils/hooks';
import { WorkflowRoutes } from '@/utils/misc';
import { useSignals } from '@/utils/signalsRuntime';
import { clsx } from 'clsx';
import { useDeepSignal } from 'deepsignal/react';
import { clone } from 'es-toolkit';
import { ChevronLeftIcon } from 'lucide-react-native';
import { useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { Text, TouchableOpacity, View } from 'react-native';
import { ClinicCard, ClinicCodeSelector, SharedClinicCodeEntryState } from './ClinicCodeEntry';
import { GenericLoadingOverlay } from './LoadingOverlays';

export const ProfileEditor = () => {
    useSignals();
    const router = useAppRouter();
    const state = useDeepSignal({
        userClone: clone(userState.server),
        isSaving: false,
        isFetching: false,
        showClinicPicker: false,
        get isBusy(): boolean {
            return state.isSaving || state.isFetching;
        },
        get selectedClinic(): BackendModels.Clinic | undefined {
            return state.userClone?.clinics[0];
        },
        async refreshFromServer() {
            if (state.isFetching) {
                return;
            }
            state.isFetching = true;
            state.userClone = (await API.getMobileUserInfo()).user;
            userForm.reset(state.userClone);
            state.isFetching = false;
        },
        get clinicPickerBackAction() {
            return SharedClinicCodeEntryState.backAction;
        },
        get configuredDurationString(): string | null {
            const liveClinicDurationInMinutes = (userState.server?.clinics?.[0] as any)?.configured_session_duration_in_hours;
            const configuredSessionDurationInMinutes =
                liveClinicDurationInMinutes ??
                (state.selectedClinic as any)?.configured_session_duration_in_hours ??
                bleState.deviceRecord?.configuredSessionDurationInHours;
            if (!configuredSessionDurationInMinutes) {
                return null;
            }
            if (configuredSessionDurationInMinutes < 60) {
                return `${configuredSessionDurationInMinutes} Minute${configuredSessionDurationInMinutes > 1 ? 's' : ''}`;
            }
            const totalHours = Math.floor(configuredSessionDurationInMinutes / 60);
            if (totalHours < 24) {
                return `${totalHours} Hour${totalHours > 1 ? 's' : ''}`;
            }
            const days = Math.floor(totalHours / 24);
            const hours = totalHours % 24;
            if (hours === 0) {
                return `${days} Day${days > 1 ? 's' : ''}`;
            }
            return `${days} Days ${hours} Hours`;
        },
    });

    const clinicCodeSelectorModalContent = useMemo(() => {
        return (
            <ClinicCodeSelector
                onClinicSelect={(updatedClinic) => {
                    state.showClinicPicker = false;
                    if (!updatedClinic || !state.userClone) {
                        return;
                    }
                    state.userClone.clinics = [updatedClinic];
                }}
            />
        );
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const userForm = useForm({
        values: {
            first_name: state.userClone?.first_name,
            last_name: state.userClone?.last_name,
            phone_number: state.userClone?.phone_number,
        },
    });

    if (!userState.loggedIn) {
        router.navigate(WorkflowRoutes.postLogout);
        return <></>;
    }

    if (!state.userClone || state.isFetching) {
        state.refreshFromServer();
        return <GenericLoadingOverlay isLoading />;
    }

    return (
        <View className="flex flex-col gap-4 grow p-4">
            <Text className="font-bold w-full text-left py-2 text-2xl">Edit Your Profile</Text>

            {/* Email serves as the user name and is not editable once an account is created */}
            <ControlledInputField type="text" required label="Email" readOnly value={state.userClone.email} />

            <RHFControlledInputField
                required
                form={userForm}
                name="first_name"
                type="text"
                label="First Name"
                placeholder="First"
            />
            <RHFControlledInputField
                required
                form={userForm}
                name="last_name"
                type="text"
                label="Last Name"
                placeholder="Last"
            />

            <View className="w-full justify-center items-stretch p-2">
                {state.selectedClinic ? (
                    <ClinicCard clinic={state.selectedClinic} />
                ) : (
                    <FancyCalloutBox variant="warning" text="No Clinic Assigned" />
                )}
            </View>
            <Button
                text={state.selectedClinic ? 'Change Clinic' : 'Add Clinic'}
                onPress={() => (state.showClinicPicker = true)}
            />

            {/* Configured duration (if configured) */}
            {!!state.configuredDurationString && (
                <FancyCalloutBox
                    className="mx-2 my-auto"
                    noIcon
                    variant="info"
                    text={`Configured Recording Duration: ${state.configuredDurationString}`}
                />
            )}

            {/* Action buttons */}
            <View className="w-full mt-auto flex-center">
                <Button
                    processing={state.isSaving}
                    text="Save"
                    onPress={async () => {
                        const patchResponse = await API.client.PATCH('/api/mobile/user', {
                            body: {
                                clinic_codes: state.selectedClinic ? [state.selectedClinic.clinic_code] : [],
                                ...userForm.getValues(),
                            },
                        });
                        if (patchResponse.error) {
                            ToastManager.show({ variant: 'error', text: 'Something went wrong!' });
                        } else {
                            ToastManager.show({ variant: 'success', text: 'Changes saved!' });
                        }
                        // Force a full refresh
                        await API.getMobileUserInfo();
                    }}
                />
            </View>

            <Modal
                variant="sticky"
                disableBodyScrollView
                isOpen={state.showClinicPicker}
                onClose={() => {
                    state.showClinicPicker = false;
                }}
                closeOnOverlayClick
                showCloseButton
                headerContentLeftContent={
                    <TouchableOpacity
                        onPress={state.clinicPickerBackAction}
                        className={clsx('bg-none flex-center', {
                            '!hidden': !state.clinicPickerBackAction,
                        })}
                    >
                        <ChevronLeftIcon color="black" />
                    </TouchableOpacity>
                }
            >
                {clinicCodeSelectorModalContent}
            </Modal>
        </View>
    );
};
