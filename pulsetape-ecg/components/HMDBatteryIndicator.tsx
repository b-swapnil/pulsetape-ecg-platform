import { bleState } from '@/store';
import { useSignals } from '@/utils/signalsRuntime';
import { clsx } from 'clsx';
import {
    BatteryChargingIcon,
    BatteryFullIcon,
    BatteryLowIcon,
    BatteryMediumIcon,
    BatteryWarningIcon,
    LucideIcon,
} from 'lucide-react-native';
import { View } from 'react-native';
import { VariantToHexColor } from './Variants';

export type BatteryBucket = 'UNKNOWN' | 'CRITICAL' | 'LOW' | 'OK' | 'GOOD';

const PropsByBucket = {
    UNKNOWN: { hex: VariantToHexColor.default, icon: BatteryChargingIcon },
    GOOD: { hex: VariantToHexColor.success, icon: BatteryFullIcon },
    OK: { hex: VariantToHexColor.warning, icon: BatteryMediumIcon },
    LOW: { hex: VariantToHexColor.warning, icon: BatteryLowIcon },
    CRITICAL: { hex: VariantToHexColor.error, icon: BatteryWarningIcon },
} satisfies Record<BatteryBucket, { hex: `#${string}`; icon: LucideIcon }>;

export const HMDBatteryIndicator = ({ className, size = 32 }: { className?: string; size?: string | number }) => {
    useSignals();
    const hmdBatteryLevel = bleState.hmdBatteryLevel.value;
    let bucketProps: (typeof PropsByBucket)[BatteryBucket] = PropsByBucket.UNKNOWN;

    if (hmdBatteryLevel !== null) {
        if (hmdBatteryLevel > 25) {
            bucketProps = PropsByBucket.GOOD;
        } else if (hmdBatteryLevel > 5) {
            bucketProps = PropsByBucket.OK;
        } else if (hmdBatteryLevel > 1) {
            bucketProps = PropsByBucket.LOW;
        } else {
            bucketProps = PropsByBucket.CRITICAL;
        }
    }
    const { icon: Icon, hex } = bucketProps;

    return (
        <View className={clsx('flex-center', className)}>
            <Icon color={hex} size={size} />
        </View>
    );
};
