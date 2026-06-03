import { ecgADCValToMV } from '@/common/ble_spec';
import { liveDataStreamState } from '@/store';
import { useSignalEffect, useSignals } from '@/utils/signalsRuntime';
import { useDeepSignal } from 'deepsignal/react';
import { View } from 'react-native';
import { SimpleTable } from './SimpleTable';
import { WaveFormRenderer } from './WaveFormRendering';

export const LiveDataDebugger = () => {
    useSignals();
    const state = useDeepSignal({
        lastEcgVal: null as number | null,
    });
    useSignalEffect(() => {
        liveDataStreamState.ecgNumBuff.raw.onPush(({ values }) => {
            state.lastEcgVal = values[values.length - 1];
        });
    });

    return (
        <View className="flex flex-col w-full flex-wrap">
            <View className="w-full">
                <SimpleTable
                    keyValuePairs={{
                        'Last ECG Val (raw)': state.lastEcgVal,
                        '--> (mV)': state.lastEcgVal === null ? '__' : ecgADCValToMV(state.lastEcgVal).toFixed(2),
                    }}
                />
            </View>
            <View className="w-full h-40 debug">
                <WaveFormRenderer />
            </View>
        </View>
    );
};
