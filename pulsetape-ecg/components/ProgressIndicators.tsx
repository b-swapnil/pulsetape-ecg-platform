import { clsx } from 'clsx';
import LottieView from 'lottie-react-native';
import { View } from 'react-native';

export const IndeterminateSpinnerProgressIndicator = ({ className }: { className?: string }) => {
    return (
        <View className={clsx('flex-center aspect-square', className)}>
            <LottieView
                autoPlay
                loop={true}
                source={require('@/assets/animations/Loader.json')}
                style={{ width: '100%', height: '100%' }}
            />
        </View>
    );
};
