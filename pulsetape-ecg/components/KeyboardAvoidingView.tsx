import { IS_ANDROID } from '@/common/isomorphic';
import { useHeaderHeight } from '@react-navigation/elements';
import { ComponentProps } from 'react';
import { KeyboardAvoidingView as _KeyboardAvoidingView } from 'react-native-keyboard-controller';

type KeyboardAvoidingViewProps = ComponentProps<typeof _KeyboardAvoidingView>;

/**
 * This is a wrapper around `react-native-keyboard-controller`'s `KeyboardAvoidingView`,
 * to auto-set behavior and vertical offset props to their optimal values
 */
export const KeyboardAvoidingView = (
    props: Omit<Exclude<KeyboardAvoidingViewProps, { behavior: 'position' }>, 'behavior'>,
) => {
    const headerHeight = useHeaderHeight();
    const combinedProps = {
        ...props,
        behavior: IS_ANDROID ? 'height' : 'padding',
        keyboardVerticalOffset: headerHeight,
    } as Exclude<KeyboardAvoidingViewProps, { behavior: 'position' }>;

    return <_KeyboardAvoidingView {...combinedProps} />;
};
