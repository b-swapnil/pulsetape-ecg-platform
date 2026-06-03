import { Button } from '@/components/Button';
import { FancyCalloutBox } from '@/components/CalloutBox';
import { useToast } from '@/components/vendor/gluestack/toast';
import { dialogState, ToastManager } from '@/store';
import { clsx } from 'clsx';
import { merge } from 'es-toolkit';
import { uniqueId } from 'es-toolkit/compat';
import { Text, View } from 'react-native';
import { tv } from 'tailwind-variants';

const toastStyle = tv({
    base: 'rounded-md shadow-md p-2 w-full border-2',
    variants: {
        variant: {
            default: 'bg-white text-black border-black shadow-black/50',
            success: 'bg-success-50 text-black border-success-200 shadow-success-200/50',
            warning: 'bg-warning-400 shadow-warning-400/50',
            error: 'bg-error-400 shadow-error-400/50',
        },
    },
    defaultVariants: {
        variant: 'default',
    },
});

export type ToastHook = ReturnType<typeof useToast>;
export type ToastMessageProps = Parameters<ToastHook['show']>[0] & {
    asPopup?: boolean;
    variant?: keyof typeof toastStyle.variants.variant;
    text?: string;
    title?: string;
};

export const getToastManager = (toastHook: ReturnType<typeof useToast>) => {
    return {
        ...toastHook,
        showUnStyled: toastHook.show,
        show: ({ variant, text, title, asPopup = true, ...showProps }: ToastMessageProps) => {
            const toastId = showProps.id || uniqueId();
            if (asPopup) {
                const bodyContent = text ? (
                    <FancyCalloutBox text={text} variant={variant || 'info'} title={title} noIcon={!title} />
                ) : (
                    text
                );
                dialogState.addPopup({
                    id: toastId,
                    dismissible: true,
                    variant: 'sticky',
                    content: {
                        children: bodyContent,
                        footer: <Button text="Close" onPress={dialogState.closeCurrentPopup} />,
                    },
                });
                return;
            }

            toastHook.show({
                placement: 'top',
                ...showProps,
                id: toastId,
                render: ({ id }) => (
                    <View className="w-screen p-4 mt-[25%]">
                        <View className={toastStyle({ variant })}>
                            {showProps.render && showProps.render({ id })}
                            {text && (
                                <Text
                                    className={clsx({
                                        'text-white': variant === 'error',
                                    })}
                                >
                                    {text}
                                </Text>
                            )}
                        </View>
                    </View>
                ),
            });
        },
    };
};

export const ToastManagerLoader = () => {
    const toastHook = useToast();
    merge(ToastManager, getToastManager(toastHook));

    return <></>;
};
