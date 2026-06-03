import { Button } from '@/components/Button';
import { RHFControlledInputField } from '@/components/ControlledInputField';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { API } from '@/utils/api';
import { useAppRouter } from '@/utils/hooks';
import { WorkflowRoutes } from '@/utils/misc';
import { clsx } from 'clsx';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Text, View } from 'react-native';

type FieldValues = {
    clinic_code: string;
};

export default function Page() {
    const router = useAppRouter();
    const form = useForm<FieldValues>({});
    const [isSubmitting, setIsSubmitting] = useState(false);

    const clinicCode = form.watch('clinic_code');

    const progressToNextStep = () => router.navigate(WorkflowRoutes.finishSetupOrGoToDashboard);

    const onSubmit = async (data: FieldValues) => {
        setIsSubmitting(true);
        try {
            const response = await API.client.PATCH('/api/mobile/user', {
                body: { clinic_codes: [data.clinic_code] },
            });
            if (response.error) {
                form.setError('clinic_code', { type: 'server', message: 'Invalid clinic code' });
                return;
            }
            await API.getMobileUserInfo();
            progressToNextStep();
        } catch {
            form.setError('clinic_code', { type: 'server', message: 'Invalid clinic code' });
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <StandardFullPage className="justify-start gap-6">
            <View className="mt-10 flex flex-col gap-2">
                <Text className="text-3xl font-bold">Enter Your Clinic Code</Text>
                <Text className="text-lg text-gray-600">Enter the code provided by your clinic.</Text>
            </View>

            <RHFControlledInputField
                form={form}
                name="clinic_code"
                type="text"
                keyboardType="number-pad"
                label="Type a code"
                placeholder="Code"
            />

            <Button
                className={clsx('w-full py-4 flex-center', {
                    'bg-info-500': !!clinicCode,
                    'bg-gray-500': !clinicCode,
                })}
                onPress={form.handleSubmit(onSubmit)}
                disabled={!clinicCode}
                processing={isSubmitting}
            >
                <Text className="text-white text-base">Next</Text>
            </Button>

            <Button className="!bg-brand-blue-dark-300 py-4 flex-center" onPress={progressToNextStep}>
                <Text className="w-full text-center text-white text-base">Fill in Later</Text>
            </Button>
        </StandardFullPage>
    );
}
