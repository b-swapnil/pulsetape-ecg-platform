import { clsx } from 'clsx';
import { Text, View } from 'react-native';
import { UXVariant, VariantToHexColor, VariantToIconMap } from './Variants';

export const CalloutBox = (props: ({ text: string } | { children: React.ReactNode }) & { className?: string }) => {
    return (
        <View
            className={clsx(
                'rounded-md border border-solid border-outline-200 bg-background-50 p-6 flex-center',
                props.className,
            )}
        >
            {'text' in props ? (
                <Text className="text-center text-typography-700 text-lg">{props.text}</Text>
            ) : (
                props.children
            )}
        </View>
    );
};

type FancyCalloutBoxProps = {
    variant: UXVariant;
    title?: string;
    noIcon?: boolean;
    className?: string;
} & (
    | {
          text: string;
      }
    | {
          children: React.ReactNode;
      }
);

/**
 * Callout box with background, border, heading, etc.
 */
export const FancyCalloutBox = ({ variant, title, noIcon = false, className, ...props }: FancyCalloutBoxProps) => {
    const Icon = noIcon ? undefined : VariantToIconMap[variant];
    const variantHexColor = VariantToHexColor[variant];
    const hasHeaderRow = !(!Icon && !title);
    return (
        <View
            className={clsx(
                'flex flex-col border gap-4 p-4 md:px-6 rounded-xl',
                {
                    'bg-info-0 border-info-100': variant === 'info' || variant === 'success',
                    'bg-error-0 border-error-200': variant === 'error',
                    'bg-warning-0 border-tertiary-400': variant === 'warning',
                },
                className,
            )}
        >
            {/* Heading */}
            {hasHeaderRow && (
                <View className="flex flex-row items-center justify-start gap-4 w-full">
                    {Icon && (
                        <View className="rounded-full border-white border-8 border-solid p-2 flex-center">
                            <Icon color={variantHexColor} />
                        </View>
                    )}
                    {title && (
                        <Text className="font-bold text-lg" style={{ color: variantHexColor }}>
                            {title}
                        </Text>
                    )}
                </View>
            )}

            {/* Body */}
            {'text' in props ? (
                <Text
                    className={clsx('w-full text-typography-700 text-base', {
                        // Center if there is no header row entirely and make font bolder
                        'text-center font-bold': !hasHeaderRow,
                    })}
                >
                    {props.text}
                </Text>
            ) : (
                props.children
            )}
        </View>
    );
};
