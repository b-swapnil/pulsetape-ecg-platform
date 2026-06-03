import { clsx } from 'clsx';
import { XIcon } from 'lucide-react-native';
import { ComponentProps } from 'react';
import { ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import {
    Modal as GluestackModal,
    ModalBackdrop,
    ModalBody,
    ModalCloseButton,
    ModalContent,
    ModalFooter,
    ModalHeader,
} from './vendor/gluestack/modal';

export type PopupVariant = 'modal' | 'sticky';

export type AppModalProps = ComponentProps<typeof GluestackModal> & {
    footer?: React.ReactNode;
    disableBodyScrollView?: boolean;
    variant?: PopupVariant;
    showCloseButton?: boolean;
    headerContentLeftContent?: React.ReactNode;
};

export const Modal = ({
    children,
    footer,
    disableBodyScrollView = false,
    variant = 'modal',
    testID,
    showCloseButton = false,
    headerContentLeftContent,
    ...modalProps
}: AppModalProps) => {
    const ModalInnerContentWrapper = disableBodyScrollView ? View : ScrollView;

    return (
        <GluestackModal {...modalProps}>
            <ModalBackdrop />
            <KeyboardAvoidingView
                behavior={disableBodyScrollView ? 'padding' : 'padding'}
                className={clsx({
                    'w-10/12': variant !== 'sticky',
                    'absolute bottom-0 left-0 w-full rounded-t-2xl flex flex-col': variant === 'sticky',
                })}
            >
                <ModalContent testID={testID} className="w-full grow flex flex-col flex-nowrap overflow-visible !p-0">
                    <ModalInnerContentWrapper className="w-full p-4 grow">
                        <ModalHeader className="flex flex-row flex-nowrap w-full">
                            {headerContentLeftContent && <View className="mr-auto">{headerContentLeftContent}</View>}
                            {showCloseButton && (
                                <ModalCloseButton className="ml-auto">
                                    <XIcon color="#292D32" />
                                </ModalCloseButton>
                            )}
                        </ModalHeader>
                        {disableBodyScrollView ? (
                            // eslint-disable-next-line tailwindcss/no-custom-classname
                            <View className="-max-h-screen-safe-offset-28">{children}</View>
                        ) : (
                            <ModalBody>{children}</ModalBody>
                        )}
                        <ModalFooter>{footer}</ModalFooter>
                    </ModalInnerContentWrapper>
                </ModalContent>
            </KeyboardAvoidingView>
        </GluestackModal>
    );
};
