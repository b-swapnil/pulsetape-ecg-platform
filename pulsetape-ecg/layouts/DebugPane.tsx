import { IS_DEV } from '@/common/isomorphic';
import {
    Drawer,
    DrawerBackdrop,
    DrawerBody,
    DrawerContent,
    DrawerFooter,
    DrawerHeader,
} from '@/components/vendor/gluestack/drawer';
import { dialogState } from '@/store';
import { XCircleIcon } from 'lucide-react-native';
import { Platform, Text, TouchableOpacity, View } from 'react-native';

export const DebugPane = () => {
    if (!IS_DEV) {
        return <></>;
    }

    return (
        <View>
            <Text className="text-base">
                OS: {Platform.OS} - {Platform.Version}
            </Text>
        </View>
    );
};

export const DebugPaneDrawer = () => {
    if (!IS_DEV) {
        return <></>;
    }

    return (
        <Drawer isOpen={dialogState.showDebugPane} anchor="bottom" onClose={() => (dialogState.showDebugPane = false)}>
            <DrawerBackdrop />
            <DrawerContent>
                <DrawerHeader>
                    <View className="flex w-full flex-row flex-nowrap items-center">
                        <Text className="font-mono text-base">Debug Pane</Text>
                        <TouchableOpacity className="ml-auto" onPress={() => (dialogState.showDebugPane = false)}>
                            <XCircleIcon />
                        </TouchableOpacity>
                    </View>
                </DrawerHeader>
                <DrawerBody>
                    <View className="mb-2 h-px w-full bg-typography-400 opacity-70" />
                    <DebugPane />
                </DrawerBody>
                <DrawerFooter />
            </DrawerContent>
        </Drawer>
    );
};
