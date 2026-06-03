import { Button } from '@/components/Button';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { userState } from '@/store';
import { useAppRouter } from '@/utils/hooks';
import LottieView from 'lottie-react-native';
import { useEffect } from 'react';
import { Text, View } from 'react-native';

export default function Page() {
    const router = useAppRouter();
    const localUserRecord = userState.localDb;

    useEffect(() => {
        if (!localUserRecord || localUserRecord.email_confirmed) {
            router.navigate('/login');
        }
    }, [router, localUserRecord]);

    if (!localUserRecord) {
        return <StandardFullPage />;
    }

    return (
        <StandardFullPage className="flex flex-col gap-8 md:gap-12">
            <View className="w-full flex-center">
                <View className="w-10/12 aspect-[298/304]">
                    <LottieView
                        autoPlay
                        loop={false}
                        source={require('@/assets/animations/email_1750340344584.json')}
                        style={{ width: '100%', height: '100%' }}
                        resizeMode="contain"
                    />
                </View>
            </View>

            <Text className="w-full text-center font-bold text-2xl">
                Hi, {[localUserRecord?.first_name, localUserRecord?.last_name].join(' ')}! 👋
            </Text>
            <Text className="w-full text-center">An access code has been sent to your email.</Text>
            <Text className="w-full text-center">{localUserRecord?.email}</Text>

            <Button
                className="mt-auto"
                variant="info"
                text="Continue"
                onPress={() => {
                    router.navigate('/login?alreadyRequestedOTP=true&isNewAccount=true');
                }}
            />
        </StandardFullPage>
    );
}
