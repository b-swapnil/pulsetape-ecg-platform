import { type AppModalProps } from '@/components/Modal';
import { View } from 'react-native';

/**
 * This is a very bare-bones mock for our internal Modal component, which
 * doesn't render correctly under jest; likely an issue with the use of
 * `@react-native-aria/dialog` under the hood of the GlueStack modal, but
 * this is a quick workaround
 */
export const Modal = ({ testID, children, footer }: AppModalProps) => {
    return (
        <View testID={testID}>
            <View>{children}</View>
            <View>{footer}</View>
        </View>
    );
};
