import { clsx } from 'clsx';
import { Text, TouchableOpacity, TouchableOpacityProps, View } from 'react-native';
import { Spinner } from './vendor/gluestack/spinner';

export type ButtonVariant = 'info' | 'warning' | 'error' | 'plain';

const ButtonVariantToClassNames = {
    plain: '',
    info: 'bg-info-500',
    warning: 'bg-warning-300',
    error: 'bg-error-500',
} satisfies Record<ButtonVariant, string>;

export const Button = ({
    variant = 'info',
    text,
    children,
    processing = false,
    softDisabled = false,
    ...touchableOpacityProps
}: TouchableOpacityProps & {
    variant?: ButtonVariant;
    /**
     * softDisabled is useful if you would like to apply disabled styling, _without_
     * preventing the user from triggering the `onPress` event
     */
    softDisabled?: boolean;
    text?: string;
    processing?: boolean;
}) => {
    const { disabled: _disabled, className } = touchableOpacityProps;
    const disabled = _disabled || softDisabled || processing;
    return (
        <TouchableOpacity
            {...touchableOpacityProps}
            className={clsx(
                'rounded-full py-4 flex-center flex-row',
                disabled ? '!bg-gray-500' : ButtonVariantToClassNames[variant],
                className,
            )}
        >
            {processing && (
                <View className="flex-center absolute top-1/2 left-4">
                    <Spinner color="white" animating={true} />
                </View>
            )}

            {!!text && <Text className="text-xl text-white grow text-center">{text}</Text>}

            {!!children && <View className={clsx('flex-row flex-center flex-nowrap gap-2 w-full')}>{children}</View>}
        </TouchableOpacity>
    );
};
