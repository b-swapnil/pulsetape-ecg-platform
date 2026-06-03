import { Button } from '@/components/Button';
import { ControlledInputField } from '@/components/ControlledInputField';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { KeyValueStore, KVStoreMappings, ToastManager, userState } from '@/store';
import { useAppRouter } from '@/utils/hooks';
import { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

const TIPS = [
    'Keep your phone charged above 20% — so your device stays connected.',
    "Keep your phone nearby — your PulseTape stays synced when you're close.",
    'Keep Bluetooth on and skip Airplane Mode — so we can track every beat without interruption.',
];

export default function Page() {
    const router = useAppRouter();
    const [acknowledgedTipCount, setAcknowledgedTipCount] = useState(0);
    const allTipsAcknowledged = acknowledgedTipCount >= TIPS.length;

    return (
        <StandardFullPage className="flex flex-col gap-4">
            <View className="flex flex-col gap-4">
                <Text className="w-full text-2xl font-semibold px-2">A Few Tips to Keep Things Running Smoothly</Text>

                <Text className="text-xl">Just keep these in mind:</Text>

                <View className="flex flex-col gap-6 xl:gap-10 w-full">
                    {TIPS.filter((_, index) => index <= acknowledgedTipCount).map((tip, index) => {
                        const acknowledgeTip = () => {
                            // Only allow checking, not un-checking
                            if (acknowledgedTipCount !== index) {
                                // noop
                                return;
                            }
                            setAcknowledgedTipCount((c) => ++c);
                        };
                        return (
                            <TouchableOpacity
                                key={tip}
                                className="flex w-full flex-row flex-nowrap gap-4"
                                onPress={acknowledgeTip}
                            >
                                <ControlledInputField
                                    type="checkbox"
                                    isChecked={index < acknowledgedTipCount}
                                    value=""
                                    onChange={acknowledgeTip}
                                />
                                <Text className="text-wrap shrink text-base">{tip}</Text>
                            </TouchableOpacity>
                        );
                    })}
                </View>
            </View>

            <Animated.View className="mt-auto flex flex-col gap-6" entering={FadeInDown.duration(1400)}>
                {allTipsAcknowledged && (
                    <Animated.View
                        className="rounded-md bg-info-0 p-6 flex-center"
                        entering={FadeInDown.duration(1400)}
                    >
                        <Text className="font-semibold text-typography-900 text-base sm:text-xl">
                            You're doing great — we've got the rest covered!
                        </Text>
                    </Animated.View>
                )}
                <Button
                    softDisabled={!allTipsAcknowledged}
                    text="Let's Get Started!"
                    onPress={async () => {
                        if (!allTipsAcknowledged) {
                            ToastManager.show({
                                variant: 'warning',
                                text: 'Please acknowledge all tips before proceeding.',
                            });
                            return;
                        }
                        await KeyValueStore.setValue(KVStoreMappings.INITIAL_TIPS_ACK, true);
                        userState.initialOnboardingCompleted = true;
                        router.navigate('/prepped/dashboard');
                    }}
                />
            </Animated.View>
        </StandardFullPage>
    );
}
