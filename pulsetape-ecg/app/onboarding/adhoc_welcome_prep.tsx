import { Button } from '@/components/Button';
import { CalloutBox } from '@/components/CalloutBox';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { bleState, userState } from '@/store';
import { useAppRouter, usePageFocus } from '@/utils/hooks';
import { Image, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

export default function Page() {
    const router = useAppRouter();
    const fadeInDurationMs = 800;
    const delayDurationMs = 500;

    // Only on initial mount
    usePageFocus(() => {
        // Logged out?
        if (!userState.localDb) {
            router.navigate('/login');
            return;
        }

        // Already set up / configured?
        if (bleState.hmd) {
            router.navigate('/prepped/dashboard');
            return;
        }
    });

    return (
        <StandardFullPage className="justify-evenly">
            <Animated.View entering={FadeIn.duration(fadeInDurationMs).delay(0)}>
                <Image
                    source={require('@/assets/images/logo.png')}
                    className="h-auto w-full size-40 md:size-52"
                    resizeMode="contain"
                />
            </Animated.View>

            <View className="flex-col gap-4 md:gap-8">
                <Animated.View entering={FadeIn.duration(fadeInDurationMs).delay(0)}>
                    <Text className="w-full text-center text-xl font-bold">
                        Hi, {userState.localDb?.first_name}! 👋
                    </Text>
                </Animated.View>

                <Animated.View entering={FadeIn.duration(fadeInDurationMs).delay(delayDurationMs * 1)}>
                    <Text className="w-full text-center text-2xl">Welcome to PulseTape ECG</Text>
                </Animated.View>

                <Animated.View entering={FadeIn.duration(fadeInDurationMs).delay(delayDurationMs * 2)}>
                    <CalloutBox text="We'll guide you every step of the way as you begin your journey with smarter heart monitoring." />
                </Animated.View>
            </View>

            <Animated.View entering={FadeIn.duration(fadeInDurationMs).delay(delayDurationMs * 4)}>
                <Button
                    onPress={() => {
                        if (userState.hasRegisteredClinicCode) {
                            router.navigate('/onboarding/adhoc_permissions_check');
                        } else {
                            router.navigate('/onboarding/step3_clinic_select');
                        }
                    }}
                    text="Let's Get Started"
                />
            </Animated.View>
        </StandardFullPage>
    );
}
