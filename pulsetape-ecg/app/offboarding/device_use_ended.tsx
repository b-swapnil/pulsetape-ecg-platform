import { Button } from '@/components/Button';
import { FancyCalloutBox } from '@/components/CalloutBox';
import { Divider } from '@/components/Divider';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { useAppRouter } from '@/utils/hooks';
import { WorkflowRoutes } from '@/utils/misc';
import { Image, Text, View } from 'react-native';

export default function Page() {
    const router = useAppRouter();

    return (
        <StandardFullPage screenOptions={{ title: 'Congrats!' }} className="flex flex-col flex-wrap gap-8">
            <View className="w-full flex flex-col justify-around grow">
                <View className="w-full flex-center">
                    <View className="aspect-square w-8/12 flex-center">
                        <Image
                            source={require('@/assets/images/logo.png')}
                            className="max-w-80 h-auto aspect-square"
                            resizeMode="contain"
                        />
                    </View>
                </View>

                <FancyCalloutBox
                    variant="success"
                    title="Thank You for Using PulseTape ECG"
                    text="Your health matters - and we're grateful to be part of your journey."
                />
            </View>

            <View className="flex-center w-full px-4">
                <Divider />
            </View>

            <View className="flex flex-col w-full gap-8">
                <Text className="w-full text-xl text-left font-bold">Have another PulseTape ECG to set up?</Text>
                <Button
                    variant="info"
                    text="Set Up a New Device"
                    onPress={() => {
                        router.navigate(WorkflowRoutes.postLaunchInit);
                    }}
                />
            </View>
        </StandardFullPage>
    );
}
