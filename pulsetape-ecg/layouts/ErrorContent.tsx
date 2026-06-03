import { Platform } from '@/common/isomorphic';
import { Button } from '@/components/Button';
import { ExclamationMarkIcon } from '@/components/Icons';
import { getColorStr } from '@/components/vendor/gluestack/gluestack-ui-provider/colors';
import { ErrorID, ErrorMetaMapping, KnownErrorID } from '@/errors';
import { bleState, permissionsState, ToastManager } from '@/store';
import { type AppRouter, useAppRouter } from '@/utils/hooks';
import { uniqueId } from 'es-toolkit/compat';
import { Image } from 'expo-image';
import { Link } from 'expo-router';
import {
    BatteryWarningIcon,
    BluetoothOffIcon,
    CheckCircle2,
    CircleParkingOffIcon,
    LightbulbIcon,
    LucideIcon,
    RadarIcon,
    SignalHighIcon,
    SignalLowIcon,
    TriangleAlertIcon,
    XCircleIcon,
} from 'lucide-react-native';
import React, { useRef } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { openSettings } from 'react-native-permissions';
import { checkPermissions } from './PermissionsCheck';

export type ErrorContentMapping = {
    /**
     * A Lucide Icon to render
     */
    icon?: LucideIcon | React.ReactNode;
    /**
     * The full message to be shown to the user, in places where you would usually call
     * a message "body" (e.g., below the title in a notification message or center of the page
     * on an error page)
     *
     * @example "Your device is running with battery optimization and/or low-power mode enabled. Please disable to avoid issues with background data transfer."
     */
    messageBody?: string | React.ReactNode;
    /**
     * An action to be performed, with user confirmation, to try and rectify the situation (i.e. "retry")
     */
    actionContent?: (props: { router: AppRouter }) => React.ReactNode;
};

const TroubleshootingList = ({
    troubleshootingItems,
    listStyle = 'bulb',
}: {
    troubleshootingItems: string[];
    listStyle?: 'bulb' | 'number';
}) => {
    const listId = useRef(uniqueId('trouble-list-')).current;
    return (
        <View className="w-full flex flex-col gap-4 flex-wrap">
            <Text className="w-full text-2xl">Troubleshooting:</Text>
            {troubleshootingItems.map((item, idx) => (
                <View key={`${listId}-${item}-${idx}`} className="w-full flex flex-row gap-4 flex-nowrap">
                    {listStyle === 'bulb' ? <LightbulbIcon /> : <Text className="text-base">{idx + 1}.</Text>}
                    <Text className="shrink text-base">{item}</Text>
                </View>
            ))}
        </View>
    );
};

const ProblemListEntry = ({
    hasIssue,
    onPress,
    text,
    hideIfNoIssue = true,
}: {
    hasIssue: boolean;
    onPress?: () => void;
    text: string;
    hideIfNoIssue?: boolean;
}) => {
    if (!hasIssue && hideIfNoIssue) {
        return null;
    }
    return (
        <TouchableOpacity
            onPress={onPress}
            className="flex flex-row w-full flex-nowrap items-center gap-4 rounded-md border border-info-100 bg-info-0 shadow-md shadow-info-200/50 p-4 overflow-hidden"
        >
            <View className="size-10 flex-center">
                {hasIssue ? (
                    <XCircleIcon color={getColorStr('--color-error-50')} fill={getColorStr('--color-error-900')} />
                ) : (
                    <CheckCircle2 color={getColorStr('--color-success-50')} fill={getColorStr('--color-success-900')} />
                )}
            </View>
            <Text className="text-2xl text-wrap max-w-full shrink">{text}</Text>
        </TouchableOpacity>
    );
};

const PermissionsActionContent = () => {
    return (
        <View className="flex flex-col flex-wrap w-full gap-10">
            {!permissionsState.bleGranted && (
                <Button text="Grant Bluetooth Access" onPress={() => openSettings('application')} />
            )}
            {!permissionsState.notificationsGranted && (
                <Button text="Grant Notifications Access" onPress={() => openSettings('notifications')} />
            )}
        </View>
    );
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const BLESignalStrengthIndicator = () => {
    let strength: 'NA' | 'low' | 'OK' = 'NA';
    if (typeof bleState.hmdRssi.value === 'number' && !!bleState.hmd) {
        strength = bleState.hmdRssi.value < -90 ? 'low' : 'OK';
    }
    const commonIconProps = { size: 60, style: { marginTop: -30 } };
    return (
        <View className="flex-center aspect-square text-center p-2">
            {strength === 'NA' && <RadarIcon {...commonIconProps} color={getColorStr('--color-typography-400')} />}
            {strength === 'low' && <SignalLowIcon {...commonIconProps} color={getColorStr('--color-error-400')} />}
            {strength === 'OK' && <SignalHighIcon {...commonIconProps} color={getColorStr('--color-success-400')} />}
        </View>
    );
};

const BluetoothTroubleShooter = () => {
    return (
        <View className="flex flex-col flex-wrap w-full gap-10">
            <ProblemListEntry
                text="Bluetooth Radio Enabled"
                hideIfNoIssue={false}
                hasIssue={bleState.bleRadioState !== 'PoweredOn'}
                onPress={async () => {
                    await checkPermissions();
                    if (bleState.bleRadioState !== 'PoweredOn') {
                        ToastManager.show({
                            asPopup: true,
                            variant: 'warning',
                            title: 'Bluetooth Non-Functional',
                            text: "PulseTape is unable to access your phone's Bluetooth. Please verify that Bluetooth is enabled and airplane mode is off.",
                        });
                    }
                }}
            />
            <ProblemListEntry
                text="Bluetooth Permission Granted"
                hideIfNoIssue={false}
                hasIssue={!permissionsState.bleGranted}
                onPress={() => openSettings('application')}
            />
        </View>
    );
};

export const ErrorContentMappings: { [key in KnownErrorID | 'UnexpectedError']: ErrorContentMapping | undefined } = {
    initError: {
        icon: <TriangleAlertIcon size={64} color="red" strokeWidth={2} />,
        messageBody:
            'We ran into a problem while starting up. Please close the app and try again. If this keeps happening, contact support using the link below.',
    },
    internetIssue: {
        icon: (
            <Image
                style={{ aspectRatio: 180 / 118, width: '100%', height: 'auto' }}
                contentFit="cover"
                source={require('@/assets/images/errors/connection_lost-internet.svg')}
            />
        ),
        messageBody:
            'There seems to be problem with your internet connection. Please check your settings and turn off Airplane mode if applicable.',
    },
    permissionsIssue: {
        icon: CircleParkingOffIcon,
        actionContent: PermissionsActionContent,
    },
    bluetoothRadioIssue: {
        icon: BluetoothOffIcon,
        actionContent: BluetoothTroubleShooter,
    },
    bluetoothSignalIssue: {
        icon: SignalLowIcon,
        actionContent: () => (
            <TroubleshootingList
                troubleshootingItems={[
                    'Keep your phone as near to the HMD as possible',
                    'Keep your phone away from sources of radio interference (microwaves, radar, etc.)',
                    'Disable other non-essential radios on your phone (i.e. NFC)',
                ]}
            />
        ),
    },
    hmdDisconnectIssue: {
        icon: (
            <Image
                style={{ aspectRatio: 1, width: '100%', height: 'auto' }}
                contentFit="cover"
                source={require('@/assets/images/errors/connection_lost-ble.svg')}
            />
        ),
        messageBody: (
            <View className="w-full flex flex-col flex-wrap gap-6">
                <Text className="font-bold text-lg text-center w-full px-8">We've lost connection to your device.</Text>
                <Text className="text-lg text-center w-full">
                    This usually happens when your phone is too far from the sensor.
                </Text>
            </View>
        ),
    },
    hmdBatteryDepleted: {
        icon: (
            <Image
                style={{ aspectRatio: 1, width: '100%', height: 'auto' }}
                contentFit="cover"
                source={require('@/assets/images/errors/battery_low.svg')}
            />
        ),
        actionContent: ({ router }) => (
            <Button onPress={() => router.navigate('/prepped/end_recording/user_initiated')} text="End Recording" />
        ),
    },
    mobileDeviceBatteryRestrictedIssue: {
        icon: BatteryWarningIcon,
        messageBody:
            'Your device is running with battery optimization and/or low-power mode enabled. Please disable to avoid issues with background data transfer.',
    },
    UnexpectedError: {
        messageBody: 'An unexpected error has been encountered.',
        icon: (
            <View className="rounded-full bg-error-50 aspect-square p-8 flex-center shadow-md shadow-error-500/50">
                <TriangleAlertIcon size={120} color="red" strokeWidth={2} />
            </View>
        ),
    },
    incompatibleMobileOS: {
        icon: (
            <View className="aspect-square bg-error-50 rounded-full overflow-hidden flex-center p-4">
                <ExclamationMarkIcon width="100%" />
            </View>
        ),
        messageBody: `We have detected that your mobile OS (${Platform.OS} - ${Platform.Version}) is not compatible with this application.`,
    },
};

export const ErrorContent = (props: ErrorMetaMapping<ErrorID> & { errorContent?: Partial<ErrorContentMapping> }) => {
    const router = useAppRouter();
    const { notificationTitle, id } = props;
    const errorContent = {
        ...(ErrorContentMappings[id] || {}),
        ...(props.errorContent || {}),
    };
    const { icon: Icon, messageBody, actionContent: ActionContent } = errorContent;
    let LucideIconConstructor: LucideIcon | undefined = undefined;
    let anyIcon: React.ReactNode | undefined = undefined;
    if (Icon) {
        if (typeof Icon === 'function' || (Icon && typeof Icon === 'object' && 'render' in Icon)) {
            LucideIconConstructor = Icon as LucideIcon;
        } else {
            anyIcon = Icon;
        }
    }
    return (
        <View className="w-full flex flex-col gap-8 grow pb-6">
            {/* Icon + Error Messages */}
            <View className="w-full flex-col justify-center gap-10 py-6 px-3 grow">
                {(!!LucideIconConstructor || !!anyIcon) && (
                    <View className="w-full flex-center px-20">
                        {!!LucideIconConstructor ? <LucideIconConstructor size={82} /> : anyIcon}
                    </View>
                )}
                <Text className="text-black text-3xl w-full text-center font-bold" testID="ErrorContent__title">
                    {notificationTitle}
                </Text>

                {typeof messageBody === 'string' ? (
                    <Text className="text-lg w-full text-center">{messageBody}</Text>
                ) : (
                    messageBody
                )}
            </View>

            {/* Problem-specific action UX */}
            {!!ActionContent && (
                <View className="flex flex-col gap-8 flex-wrap min-h-40 w-full">
                    <ActionContent router={router} />
                </View>
            )}

            {/* Generic help center link pushed to bottom */}
            <View className="w-full flex-center mt-auto">
                <Link className="text-info-500 text-center text-lg" href="/informational/support">
                    Visit our Help Center
                </Link>
            </View>
        </View>
    );
};

/**
 * This is a fallback / generic error view, which should be used sparingly. The
 * preference is to provide users with as specific errors and actionable UX as
 * possible
 */
export const GenericErrorContent = (props: Partial<ErrorMetaMapping<'UnexpectedError'>>) => {
    const errorProps: ErrorMetaMapping<'UnexpectedError'> = {
        id: 'UnexpectedError',
        notificationTitle: 'Unexpected Error',
        ...props,
    };
    return <ErrorContent {...errorProps} />;
};
