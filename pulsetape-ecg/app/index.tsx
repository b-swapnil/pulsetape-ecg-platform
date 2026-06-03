import { ECGWaveformIcon } from '@/components/Icons';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { userState } from '@/store';
import { useAppRouter } from '@/utils/hooks';
import { WorkflowRoutes } from '@/utils/misc';
import { clsx } from 'clsx';
import { LinearGradient } from 'expo-linear-gradient';
import { Image, Text, TouchableOpacity } from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';

export default function Page() {
    const router = useAppRouter();

    return (
        <StandardFullPage className="h-full gap-20 flex-center" screenOptions={{ header: () => <></> }}>
            <Animated.View entering={FadeInUp.duration(600)} className="w-full aspect-square flex-center">
                <Image
                    source={require('@/assets/images/logo.png')}
                    className="w-8/12 max-w-full"
                    resizeMode="contain"
                />
            </Animated.View>

            <Animated.View entering={FadeInDown.duration(400).delay(500)}>
                <TouchableOpacity
                    className={clsx(
                        'aspect-square size-44 rounded-[30px] outline-brand-silver flex-center overflow-hidden gap-6 bg-[#559CFF]',
                    )}
                    onPress={() => {
                        // This shouldn't really happen; they shouldn't be on this page if already logged in, but just in case
                        if (userState.localDb) {
                            router.navigate(WorkflowRoutes.postLaunchInit);
                            return;
                        }

                        router.navigate('/onboarding/step1_reg_form');
                    }}
                >
                    <LinearGradient
                        colors={['#559CFF', '#3B82F6', '#2269DD']}
                        style={{ width: '100%', height: '100%', position: 'absolute' }}
                    />
                    <ECGWaveformIcon color="#FFF" />
                    <Text className="text-white text-2xl font-bold">Get Started!</Text>
                </TouchableOpacity>
            </Animated.View>
        </StandardFullPage>
    );
}
