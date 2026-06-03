import { IS_DEV, Platform } from '@/common/isomorphic';
import { Modal } from '@/components/Modal';
import { PDFWebView } from '@/components/PDFWebView';
import { SimpleTable } from '@/components/SimpleTable';
import { BUILD_INFO, PUBLIC_BACKEND_API_BASE_URL, SUPPORT_EMAIL } from '@/constants';
import { bleState, globalFlags } from '@/store';
import { useAssetURI } from '@/utils/hooks';
import type { Signal } from '@preact/signals-react';
import { clsx } from 'clsx';
import { applicationId, nativeApplicationVersion, nativeBuildVersion } from 'expo-application';
import { Link } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { BookOpenIcon, ExternalLinkIcon, LucideIcon, MailIcon } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';

const PDFAssetURIs = {
    termsOfService: require('@/assets/docs/DOC-SW-16_Terms_and_Conditions.docx.pdf'),
    privacyPolicy: require('@/assets/docs/DOC-SW-15_Privacy_Policy_Rev_A.docx.pdf'),
};

const HelpRow = ({
    children,
    Icon,
    className,
    iconBgClassName = 'bg-info-500',
}: {
    children?: React.ReactNode;
    Icon: LucideIcon;
    className?: string;
    iconBgClassName?: string;
}) => {
    return (
        <View className={clsx('flex flex-row items-center gap-4', className)}>
            {/* Icon wrapper */}
            <View className={clsx('rounded-full flex-center size-14', iconBgClassName)}>
                <Icon color="#FFFFFF" size={28} />
            </View>

            {/* Text wrapper */}
            <View className="flex-1">
                <View className="flex flex-col gap-1">{children}</View>
            </View>
        </View>
    );
};

export const SupportView = () => {
    const [showTOS, setShowTOS] = useState(false);
    const [showPrivacyPolicy, setShowPrivacyPolicy] = useState(false);
    const webviewPDFUri = useAssetURI(showPrivacyPolicy ? PDFAssetURIs.privacyPolicy : PDFAssetURIs.termsOfService);

    return (
        <View className="flex flex-col flex-wrap grow gap-4 p-2">
            {/* Card container for top section */}
            <View className="rounded-xl shadow-lg shadow-info-500/20 bg-white m-2 p-5">
                {/* Help rows */}
                <View className="flex flex-col gap-5">
                    <HelpRow Icon={MailIcon} iconBgClassName="bg-info-500">
                        <Text className="text-lg font-semibold text-typography-900">Contact Support</Text>
                        <Link className="text-base text-info-600 underline" href={`mailto:${SUPPORT_EMAIL}`}>
                            {SUPPORT_EMAIL}
                        </Link>
                    </HelpRow>

                    {/* Divider */}
                    <View className="h-px bg-outline-200" />

                    <HelpRow Icon={BookOpenIcon} iconBgClassName="bg-success-500">
                        <Text className="text-lg font-semibold text-typography-900">User Manual</Text>
                        <Text className="text-base text-typography-500">Coming soon</Text>
                    </HelpRow>
                </View>

                {/* Document buttons */}
                <View className="flex flex-row gap-3 mt-6">
                    <TouchableOpacity
                        onPress={() => setShowTOS(true)}
                        className="flex-1 bg-info-500 py-3 px-4 rounded-full flex-center"
                    >
                        <Text className="text-white font-semibold text-center text-base">Terms of Service</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        onPress={() => setShowPrivacyPolicy(true)}
                        className="flex-1 bg-info-500 py-3 px-4 rounded-full flex-center"
                    >
                        <Text className="text-white font-semibold text-center text-base">Privacy Policy</Text>
                    </TouchableOpacity>
                </View>
            </View>

            <ScrollView className="mt-auto w-full shrink overflow-hidden">
                <SystemInformationBox />
            </ScrollView>

            {(showTOS || showPrivacyPolicy) && (
                <Modal
                    variant="sticky"
                    isOpen={true}
                    onClose={() => {
                        setShowPrivacyPolicy(false);
                        setShowTOS(false);
                    }}
                    closeOnOverlayClick
                    showCloseButton
                    disableBodyScrollView
                    headerContentLeftContent={
                        <TouchableOpacity
                            onPress={() => {
                                if (!webviewPDFUri) {
                                    return;
                                }
                                Sharing.shareAsync(webviewPDFUri);
                            }}
                            className="flex flex-row w-full gap-2 items-center justify-start"
                        >
                            <Text className="text-base">Open PDF</Text>
                            <ExternalLinkIcon />
                        </TouchableOpacity>
                    }
                >
                    <View className="flex flex-wrap flex-col grow gap-4">
                        <PDFWebView source={webviewPDFUri} className="size-full" />
                    </View>
                </Modal>
            )}
        </View>
    );
};

export const SystemInformationBox = () => {
    const deviceUtils = bleState.hmd?.wrappedDevice?.utils;
    const SYSTEM_INFORMATION = deviceUtils?.state.INITIAL_SYNC_DONE ? deviceUtils?.state.SYSTEM_INFORMATION : undefined;
    const FLAGS = {
        IS_DEV,
        ...globalFlags,
    } satisfies Record<string, boolean | Signal<boolean> | undefined>;
    let keyValuesPairs: Record<string, string | undefined | null> = {
        'Application ID': applicationId,
        'App Version': nativeApplicationVersion,
        'Build Version': nativeBuildVersion,
        'Build Hash': BUILD_INFO.GIT_HASH,
        'Build Name': BUILD_INFO.BUILD_NAME,
        'Device ID': deviceUtils?.deviceIdHexStr,
        'Firmware Version': SYSTEM_INFORMATION?.firmware_version,
        'Mobile OS (name)': Platform.OS,
        'Mobile OS (version)': Platform.Version + '',
        Flags: Object.entries(FLAGS)
            .filter(([_, value]) => value === true)
            .map(([key]) => key)
            .join(', '),
    };
    if (IS_DEV) {
        keyValuesPairs = {
            ...keyValuesPairs,
            PUBLIC_BACKEND_API_BASE_URL,
        };
    }
    return (
        <SimpleTable
            hideHeaderRow
            keyValuePairs={keyValuesPairs}
            classNames={{
                rows: 'flex-nowrap',
                keys: 'max-w-[30%] px-1 text-wrap text-center break-normal',
            }}
        />
    );
};
