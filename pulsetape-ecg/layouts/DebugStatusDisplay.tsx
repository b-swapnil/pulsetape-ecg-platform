import { IndicatorLight } from '@/components/IndicatorLight';
import { bleState } from '@/store';
import { useSignals } from '@/utils/signalsRuntime';
import { clsx } from 'clsx';
import { LockIcon } from 'lucide-react-native';
import { Text, View } from 'react-native';

export const getColorClassNames = (isActive: boolean | undefined = undefined) =>
    clsx({
        'bg-green-400': isActive,
        'bg-red-300': isActive === false,
        'bg-yellow-300': isActive === undefined,
    });

export const DebugStatusDisplay = ({ variant = 'horizontal' }: { variant?: 'horizontal' | 'vertical' }) => {
    useSignals();
    const indicatorRowClassName = clsx('flex flex-row justify-between items-center', {
        'w-24 gap-2': variant === 'vertical',
    });

    return (
        <View className={clsx('flex flex-wrap w-full', variant === 'vertical' ? 'flex-col gap-2' : 'flex-row gap-0')}>
            {/* Connected? */}
            <View className={indicatorRowClassName}>
                <Text>C</Text>
                <IndicatorLight colorClassName={getColorClassNames(bleState.hmd !== null)} />
            </View>
            {/* TX */}
            <View className={indicatorRowClassName}>
                <Text>TX</Text>
                <IndicatorLight colorClassName={getColorClassNames(bleState.comms.txActive)} />
            </View>
            {/* RX */}
            <View className={indicatorRowClassName}>
                <Text>RX</Text>
                <IndicatorLight colorClassName={getColorClassNames(bleState.comms.rxActive)} />
            </View>
            {/* Auth Status */}
            <View className={indicatorRowClassName}>
                <LockIcon color="black" />
                <IndicatorLight
                    colorClassName={getColorClassNames(
                        bleState.authHandShakeState === 'in_progress' || bleState.authHandShakeState === 'indeterminate'
                            ? undefined
                            : bleState.authHandShakeState === 'success',
                    )}
                />
            </View>
        </View>
    );
};

export const DebugOverlay = ({ variant = 'horizontal' }: { variant?: 'horizontal' | 'vertical' }) => {
    useSignals();
    return (
        <View
            style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'transparent',
                pointerEvents: 'none',
            }}
        >
            {/* Status indicators / LEDs */}
            <View
                className={clsx('fixed flex-center', {
                    'top-4 left-4': variant === 'vertical',
                    'top-[3.8rem] left-10': variant === 'horizontal',
                })}
            >
                <DebugStatusDisplay />
            </View>

            <View className="fixed flex-center top-1 left-1">
                <Text>{typeof bleState.hmdRssi.value === 'number' ? bleState.hmdRssi.value : '?'}</Text>
            </View>
        </View>
    );
};
