import { clsx } from 'clsx';
import { View } from 'react-native';

export const IndicatorLight = ({ colorClassName }: { colorClassName: string }) => {
    const commonClasses = clsx('aspect-square size-full rounded-full');
    return (
        <View className="p-2 flex-center">
            <View className="relative m-1 my-auto aspect-square w-11 flex-center">
                <View className={clsx(commonClasses, colorClassName, 'absolute left-0 top-0 opacity-30')}></View>
                <View className={clsx(commonClasses, 'absolute left-0 top-0 p-1 flex-center')}>
                    <View className={clsx(commonClasses, colorClassName)}></View>
                </View>
            </View>
        </View>
    );
};
