import { errorState } from '@/store';
import { useAppRouter } from '@/utils/hooks';
import { useSignals } from '@/utils/signalsRuntime';
import { TriangleAlertIcon } from 'lucide-react-native';
import { Text, TouchableOpacity } from 'react-native';
import Animated, { SlideInUp, SlideOutDown } from 'react-native-reanimated';

export const PersistentAlertBar = () => {
    useSignals();
    const router = useAppRouter();

    if (!errorState.showErrorAlertBar) {
        return <></>;
    }

    return (
        <Animated.View
            entering={SlideInUp.duration(600)}
            exiting={SlideOutDown.duration(600)}
            className="w-full flex flex-row flex-wrap p-6 bg-error-100 justify-start items-center gap-4"
            testID="PersistentAlertBar"
        >
            <TriangleAlertIcon color="#DC2626" />
            <Text className="text-black text-base">Something went wrong.</Text>
            <TouchableOpacity
                testID="PersistentAlertBar__Button"
                className="bg-error-500 flex-center rounded-md px-5 py-3 ml-auto"
                onPress={() => {
                    router.navigate('/errors/AnyError');
                }}
            >
                <Text className="text-white font-bold text-base">View details</Text>
            </TouchableOpacity>
        </Animated.View>
    );
};
