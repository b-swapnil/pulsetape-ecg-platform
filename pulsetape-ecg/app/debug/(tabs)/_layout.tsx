import { IS_DEV } from '@/common/isomorphic';
import { LiveDataDebugger } from '@/components/LiveDataDebugger';
import { Modal } from '@/components/Modal';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { globalFlags, liveDataStreamState } from '@/store';
import { useAppRouter, useIsCurrentPath, useIsMounted } from '@/utils/hooks';
import { useSignals } from '@/utils/signalsRuntime';
import { clsx } from 'clsx';
import { Href } from 'expo-router';
import { TabList, Tabs, TabSlot, TabTrigger } from 'expo-router/ui';
import { PressableProps, Text, TouchableOpacity, View } from 'react-native';

const TabContent = ({ name, href, onPress }: { name: string; href: Href; onPress?: PressableProps['onPress'] }) => {
    const active = useIsCurrentPath(href);
    return (
        <TouchableOpacity
            onPress={onPress || (() => {})}
            className={clsx('w-3/12 flex-center py-4', {
                'bg-emerald-50': active,
                'bg-gray-400 opacity-85': !active,
            })}
        >
            <Text>{name}</Text>
        </TouchableOpacity>
    );
};

export default function Layout() {
    useSignals();
    const router = useAppRouter();
    const mounted = useIsMounted();

    if (!IS_DEV) {
        router.back();
    }

    if (!IS_DEV || !mounted) {
        return <></>;
    }

    return (
        <StandardFullPage className="size-full !p-0">
            <Tabs className="flex flex-col">
                <TabList className="w-full flex flex-row flex-nowrap">
                    <TabTrigger name="Tasks" href="/debug/(tabs)/tasks" asChild>
                        <TabContent name="Tasks" href="/debug/(tabs)/tasks" />
                    </TabTrigger>
                    <TabTrigger name="BLE Debug" href="/debug/(tabs)/bluetooth_comms" asChild>
                        <TabContent name="BLE Debug" href="/debug/(tabs)/bluetooth_comms" />
                    </TabTrigger>
                    <TabTrigger name="State" href="/debug/(tabs)/state" asChild>
                        <TabContent name="State" href="/debug/(tabs)/state" />
                    </TabTrigger>
                    <TabTrigger name="Scratchpad" href="/debug/(tabs)/scratchpad" asChild>
                        <TabContent name="Scratchpad" href="/debug/(tabs)/scratchpad" />
                    </TabTrigger>
                </TabList>
                <View className="grow">
                    <TabSlot />
                </View>
            </Tabs>

            {globalFlags.showDebugUx && liveDataStreamState.currentlyStreaming && (
                <Modal variant="sticky" isOpen disableBodyScrollView>
                    <LiveDataDebugger />
                </Modal>
            )}
        </StandardFullPage>
    );
}
