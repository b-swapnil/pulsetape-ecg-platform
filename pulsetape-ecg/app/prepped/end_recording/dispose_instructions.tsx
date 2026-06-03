import { Button } from '@/components/Button';
import { CalloutBox } from '@/components/CalloutBox';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { useAppRouter } from '@/utils/hooks';
import { CheckCircle2, Trash2Icon, TriangleAlertIcon } from 'lucide-react-native';
import { Text, View } from 'react-native';

const DISCARD_STEPS = [
    'Remove the device from your body.',
    'Verify that the LED is not on.',
    'Discard the device in accordance with your local guidelines.',
];

export default function Page() {
    const router = useAppRouter();

    return (
        <StandardFullPage screenOptions={{ title: 'Disposing of Your Device' }}>
            <View className="flex flex-col gap-12 w-full">
                <View className="w-full flex-center flex-col gap-8">
                    <View className="bg-info-50 rounded-full p-6">
                        <Trash2Icon color="#0DA6F2" size={46} strokeWidth={1.5} />
                    </View>
                    <Text className="font-bold text-2xl">How to Dispose</Text>
                </View>
                {DISCARD_STEPS.map((t) => (
                    <View key={t} className="flex w-full flex-row flex-nowrap items-center gap-4">
                        <CheckCircle2 color="#0DA6F2" />
                        <Text className="text-wrap shrink text-xl">{t}</Text>
                    </View>
                ))}
            </View>

            <View className="mt-auto flex flex-col gap-8">
                <CalloutBox className="bg-error-0 !border-error-200">
                    {/* Heading */}
                    <View className="flex flex-row items-center justify-start gap-4 w-full">
                        <View className="rounded-full border-white border-8 border-solid p-2 flex-center">
                            <TriangleAlertIcon color="#E63535" />
                        </View>
                        <Text className="font-bold text-error-500 text-base">Important</Text>
                    </View>

                    {/* Body */}
                    <Text className="w-full mt-4 text-base">
                        The device contains a Lithium battery. Please consult your local guidelines and regulations
                        before disposing.
                    </Text>
                </CalloutBox>
                <Button
                    text="Done"
                    onPress={() => {
                        router.navigate('/offboarding/device_use_ended');
                    }}
                />
            </View>
        </StandardFullPage>
    );
}
