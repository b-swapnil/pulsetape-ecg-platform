import { RootLogger } from '@/common/logging';
import { ControlledInputField, RHFControlledInputField, type DateType } from '@/components/ControlledInputField';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { globalFlags, ToastManager } from '@/store';
import { applyValidationErrorsToForm, UnexpectedServerResponseError } from '@/types';
import { API } from '@/utils/api';
import { DANGER__getDummyUserData } from '@/utils/dx';
import { useAppRouter } from '@/utils/hooks';
import { getMobileDeviceAlias } from '@/utils/misc';
import { clsx } from 'clsx';
import dayjs from 'dayjs';
import { delay } from 'es-toolkit';
import { useEffect, useRef, useState } from 'react';
import { SubmitHandler, useForm } from 'react-hook-form';
import { KeyboardAvoidingView, Text, TouchableOpacity, View } from 'react-native';

type FieldValues = {
    first_name: string;
    last_name: string;
    email: string;
    phone_number: string;
    date_of_birth: string;
    sex_at_birth: 'M' | 'F';
};

export default function Page() {
    const router = useAppRouter();
    const form = useForm<FieldValues>({});
    const onSubmit: SubmitHandler<FieldValues> = async (formData) => {
        try {
            const phone_name_or_id = await getMobileDeviceAlias();
            // Normalize email to lowercase before storing to local DB and registering
            const email = formData.email.toLowerCase();
            // Normalize phone to just digits
            const phone_number = formData.phone_number.replace(/\D/g, '');
            await API.register({
                email,
                phone_number: phone_number,
                first_name: formData.first_name,
                last_name: formData.last_name,
                sex_at_birth: formData.sex_at_birth,
                date_of_birth: formData.date_of_birth,
                phone_name_or_id,
            });
            router.navigate('/onboarding/step2_email_confirm');
        } catch (error) {
            applyValidationErrorsToForm({ form, error });
            let errStr = error + '';
            if (error instanceof UnexpectedServerResponseError) {
                errStr =
                    'Failed to process registration request. Please double check your registration details and that a user with this email does not already exist.';
            }
            console.error(errStr);
            ToastManager.show({ variant: 'error', text: errStr });
        }
    };

    const [dobField, setDobField] = useState({
        value: undefined as undefined | DateType,
        formValue: '',
        valueToDisplay: '',
    });

    const dobFieldModalSetter = useRef<((isModalOpen: boolean) => void) | null>(null);
    const [privacyPolicyAcknowledged, setPrivacyPolicyAcknowledged] = useState(false);

    // DEMO ONLY
    useEffect(() => {
        if (globalFlags.demoModeEnabled) {
            DANGER__getDummyUserData().then(async (userData) => {
                // Fill in form, element by element, with small delay between
                for (const [_key, value] of Object.entries(userData)) {
                    const key = _key as keyof FieldValues;
                    if (key === 'date_of_birth') {
                        const dateObj = dayjs(value);
                        setDobField({
                            value: dateObj.toDate(),
                            formValue: dateObj.format('YYYY-MM-DD'),
                            valueToDisplay: dateObj.format('MM/DD/YYYY'),
                        });
                    } else if (key === 'sex_at_birth') {
                    } else {
                        form.setValue(key, value);
                    }
                    await delay(200);
                }
            });
        }
    }, [form]);

    return (
        <StandardFullPage screenOptions={{ title: 'Register' }} className="justify-evenly gap-2 !bg-white">
            <View className="flex flex-col gap-1 -mt-2">
                <Text className="text-2xl font-bold">Sign Up</Text>
                <Text className="text-lg text-gray-600">Create an account to get started</Text>
            </View>
            <KeyboardAvoidingView className="flex flex-col flex-nowrap gap-2" behavior="padding">
                <RHFControlledInputField
                    required
                    form={form}
                    name="first_name"
                    type="text"
                    label="First Name"
                    placeholder="First"
                    autoCorrect={false}
                />
                <RHFControlledInputField
                    required
                    form={form}
                    name="last_name"
                    type="text"
                    label="Last Name"
                    placeholder="Last"
                    autoCorrect={false}
                />
                <RHFControlledInputField
                    required
                    form={form}
                    name="email"
                    type="text"
                    label="Email"
                    placeholder="Email"
                    pattern={/^.+@.+$/}
                    keyboardType="email-address"
                    autoCorrect={false}
                />
                <RHFControlledInputField
                    form={form}
                    name="phone_number"
                    type="text"
                    label="Phone Number"
                    placeholder="Phone"
                    keyboardType="phone-pad"
                    returnKeyType="done"
                    required
                />
                <RHFControlledInputField
                    form={form}
                    name="date_of_birth"
                    label="Date of Birth"
                    type="date"
                    modalUseExplicitSave
                    pickerProps={{
                        display: 'spinner',
                        maximumDate: dayjs().subtract(18, 'years').toDate(),
                    }}
                    onChange={({ date }) => {
                        const dateObj = dayjs(date);
                        const formValue = dateObj.format('YYYY-MM-DD');
                        setDobField({
                            value: date,
                            formValue,
                            valueToDisplay: dateObj.format('MM/DD/YYYY'),
                        });
                        form.setValue('date_of_birth', formValue);
                        dobFieldModalSetter.current?.(false);
                    }}
                    {...dobField}
                    placeholder="__/__/__"
                    getModalSetter={(setter) => {
                        dobFieldModalSetter.current = setter;
                    }}
                />
                <RHFControlledInputField
                    required
                    form={form}
                    name="sex_at_birth"
                    type="select"
                    label="Sex assigned at Birth"
                    value=""
                    options={[
                        { value: 'M', label: 'Male' },
                        { value: 'F', label: 'Female' },
                    ]}
                />
            </KeyboardAvoidingView>

            {/* Privacy Policy */}
            <View className="flex w-full pr-4">
                <ControlledInputField
                    value=""
                    label="I've read and agree with the Terms and Conditions and the Privacy Policy."
                    labelProps={{
                        className: 'text-info-700 ml-2 pr-2 text-sm',
                    }}
                    type="checkbox"
                    isChecked={privacyPolicyAcknowledged}
                    onChange={setPrivacyPolicyAcknowledged}
                />
            </View>

            <View className="flex w-full flex-col gap-2">
                {/* Create Account */}
                <TouchableOpacity
                    className={clsx('w-full rounded-md py-4 flex-center', {
                        'bg-info-500': privacyPolicyAcknowledged,
                        'bg-gray-500': !privacyPolicyAcknowledged,
                    })}
                    onPress={form.handleSubmit(onSubmit, (fieldErrors) => {
                        RootLogger.error('Form validation failed', { fields: Object.keys(fieldErrors) });
                    })}
                    disabled={!privacyPolicyAcknowledged}
                >
                    <Text className="text-white text-base">Next</Text>
                </TouchableOpacity>

                {/* Existing Account */}
                <TouchableOpacity
                    className="w-full rounded-md bg-none py-4 flex-center"
                    onPress={() => router.navigate('/login?alreadyRequestedOTP=true')}
                >
                    <Text className="text-info-600 text-base">Sign In To Existing Account</Text>
                </TouchableOpacity>
            </View>
        </StandardFullPage>
    );
}
