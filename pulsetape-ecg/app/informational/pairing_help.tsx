import { IS_ANDROID } from '@/common/isomorphic';
import { Button } from '@/components/Button';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { useAppRouter } from '@/utils/hooks';

import { Text, View } from 'react-native';

const TROUBLESHOOTING_STEPS = [
    "Confirm the LED on the device is on. If it's not, try pressing the button again.",
    'Ensure the device is within 3 to 5 feet of your phone.',
    'Disable and re-enable Bluetooth in Settings → Bluetooth.',
].concat(IS_ANDROID ? ['Disable NFC'] : []);

export default function Page() {
    const router = useAppRouter();

    return (
        <StandardFullPage className="!py-14 px-8 gap-20">
            <Text className="w-full text-center font-extrabold text-2xl">Connection Issues?</Text>
            <Text className="w-full text-center font-bold text-info-400 text-base">
                We will try again together — let's walk through a few steps:
            </Text>
            <View className="flex flex-col gap-8 w-full">
                {TROUBLESHOOTING_STEPS.map((stepText, idx) => (
                    <View key={stepText} className="flex flex-row w-full overflow-hidden gap-2">
                        <Text className="text-base">{idx + 1}.</Text>
                        <Text className="shrink text-base">{stepText}</Text>
                    </View>
                ))}
            </View>
            <Button className="mt-auto" variant="info" text="Let's Take Another Look" onPress={() => router.back()} />
        </StandardFullPage>
    );
}
