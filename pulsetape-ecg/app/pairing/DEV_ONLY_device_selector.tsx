import { IS_SIM } from '@/common/isomorphic';
import { CalloutBox } from '@/components/CalloutBox';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { getBleManager, globalFlags, KeyValueStore, KVStoreMappings, ToastManager } from '@/store';
import { useAppRouter } from '@/utils/hooks';
import { useSignals } from '@/utils/signalsRuntime';
import { clsx } from 'clsx';
import { Text, TouchableOpacity, View } from 'react-native';

export default function Page() {
    useSignals();
    const router = useAppRouter();

    const SelectionButton = ({ useSimulator }: { useSimulator: boolean }) => {
        const disabled = !useSimulator && IS_SIM;
        return (
            <TouchableOpacity
                className={clsx('shadow-black/50 shadow-lg p-4 aspect-[16/9] flex-center', {
                    'bg-gray-400': disabled,
                    'bg-info-800': useSimulator && !disabled,
                    'bg-info-0': !useSimulator && !disabled,
                })}
                onPress={async () => {
                    if (disabled) {
                        ToastManager.show({
                            variant: 'error',
                            text: 'Physical device usage is disabled when running inside an iOS simulator (no BLE support)',
                        });
                        return;
                    }
                    await KeyValueStore.setValue(KVStoreMappings.DEV_USE_EMBEDDED_SIM, useSimulator);
                    // Note: The above should have automatically set the global flag, but just in case:
                    globalFlags.useEmbeddedSimulator = useSimulator;
                    // Force reconstruction of the BLE manager, setting it to the mock instead of the real BLE stack
                    if (useSimulator) {
                        await getBleManager({ forceRefresh: true });
                    }
                    router.navigate('/pairing/step1_primary');
                }}
            >
                <Text
                    className={clsx(
                        'text-3xl font-semibold w-full text-center',
                        useSimulator ? 'text-white' : 'text-info-800',
                    )}
                >
                    {useSimulator ? 'Use embedded simulator (no device required)' : 'Use physical PulseTape ECG device'}
                </Text>
            </TouchableOpacity>
        );
    };

    return (
        <StandardFullPage className="justify-evenly">
            <CalloutBox text="NOTE: This selection screen is a DEVELOPMENT-ONLY feature" className="bg-info-0" />

            <View className="flex flex-col grow justify-evenly p-4">
                <SelectionButton useSimulator={true} />
                <SelectionButton useSimulator={false} />
            </View>
        </StandardFullPage>
    );
}
