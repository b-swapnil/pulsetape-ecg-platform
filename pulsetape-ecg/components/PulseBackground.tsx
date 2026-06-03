import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
    useAnimatedProps,
    useSharedValue,
    withRepeat,
    withSequence,
    withTiming,
} from 'react-native-reanimated';
import { Circle, Svg } from 'react-native-svg';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export const PulseBackground = ({
    pulseColor = '#4499F0',
    innerCircleOpacity = 0.1,
    animate = false,
    children,
}: {
    pulseColor?: string;
    innerCircleOpacity?: number;
    animate?: boolean;
    children?: React.ReactNode;
}) => {
    // Animation values
    const scale = useSharedValue(1);
    const opacity = useSharedValue(0.1);
    // If pulsing / scaling the outer ring larger, we need to add a buffer so it
    // doesn't clip past the bounds of the box
    const boxPadding = animate ? 20 : 0;
    const viewBoxSize = 380;
    const innerRadius = viewBoxSize / 2 - 60 - boxPadding;
    const maxOuterRadius = viewBoxSize / 2 - boxPadding;

    useEffect(() => {
        if (animate) {
            scale.value = withRepeat(
                withSequence(withTiming(1, { duration: 900 }), withTiming(0.9, { duration: 900 })),
                -1,
                true,
            );
            opacity.value = withRepeat(
                withSequence(withTiming(0.22, { duration: 900 }), withTiming(0.1, { duration: 900 })),
                -1,
                true,
            );
        } else {
            scale.value = 1;
            opacity.value = 0.22;
        }
    }, [animate, scale, opacity]);

    const animatedProps = useAnimatedProps(() => ({
        opacity: opacity.value,
        r: maxOuterRadius * scale.value,
    }));

    return (
        <View className="relative aspect-square max-w-full">
            <Svg width="100%" height="100%" viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`} fill="none">
                <AnimatedCircle animatedProps={animatedProps} cx="190" cy="190" fill={pulseColor} />
                {/* Static inner ring */}
                <Circle opacity={innerCircleOpacity} cx="190" cy="190" r={innerRadius} fill={pulseColor} />
            </Svg>
            <View className="absolute flex-center size-full">{children}</View>
        </View>
    );
};
