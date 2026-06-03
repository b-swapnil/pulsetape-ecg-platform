import { BLECommsDebugger } from '@/layouts/BLECommsDebugger';
import { View } from 'react-native';

export default function Tab() {
    return (
        <View className="flex flex-col w-full">
            <BLECommsDebugger />
        </View>
    );
}
