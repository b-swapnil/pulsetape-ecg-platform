import { ExpoNotifications, IS_ANDROID, IS_JEST, IS_SIM, OS_VERSION_NUMBER } from '@/common/isomorphic';
import { RootLogger } from '@/common/logging';
import { Button } from '@/components/Button';
import { IndeterminateSpinnerProgressIndicator } from '@/components/ProgressIndicators';
import { ToastManager } from '@/store';
import { clone, delay } from 'es-toolkit';
import { uniqueId } from 'es-toolkit/compat';
import { BellIcon, BluetoothIcon, InfoIcon } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import {
    check,
    checkNotifications,
    openSettings,
    Permission,
    PERMISSIONS,
    request,
    requestNotifications,
    type PermissionStatus,
} from 'react-native-permissions';

type PermissionStatusWithIndeterminate = PermissionStatus | 'indeterminate';

export type PermissionsStatusMap = Record<'bluetooth' | 'notifications', PermissionStatusWithIndeterminate>;

const INITIAL_PERMISSIONS_STATUS: PermissionsStatusMap = {
    bluetooth: 'indeterminate',
    notifications: 'indeterminate',
};

export const checkPermissions = async (onUpdate: (updated: PermissionsStatusMap) => void = () => {}) => {
    let statusMap = clone(INITIAL_PERMISSIONS_STATUS);
    const dispatchUpdate = () => onUpdate({ ...statusMap });
    dispatchUpdate();

    let blePermStatus: PermissionStatusWithIndeterminate = 'granted';
    const blePerms: Permission[] = IS_ANDROID
        ? [PERMISSIONS.ANDROID.BLUETOOTH_CONNECT, PERMISSIONS.ANDROID.BLUETOOTH_SCAN]
        : [PERMISSIONS.IOS.BLUETOOTH];
    if (IS_ANDROID && OS_VERSION_NUMBER && OS_VERSION_NUMBER >= 31) {
        // TODO: Is this actually necessary?
        // blePerms.push(PERMISSIONS.ANDROID.ACCESS_FINE_LOCATION);
    }
    for (const perm of blePerms) {
        RootLogger.debug(`Checking ${perm}`);
        let permStatus = await check(perm);
        RootLogger.debug(`  -> Original Status = ${permStatus}`);
        if (permStatus !== 'granted') {
            permStatus = await request(perm);
            RootLogger.debug(`  -> Updated Status = ${permStatus}`);
        }
        if (permStatus !== 'granted') {
            blePermStatus = 'denied';
        }
    }
    statusMap.bluetooth = blePermStatus;
    // Simulators do not support emulation of the BLE hardware stack,
    // so bypass for development
    if (IS_SIM && !IS_JEST) {
        RootLogger.debug('Overriding Bluetooth permission to GRANTED, due to sim usage');
        statusMap.bluetooth = 'granted';
    }
    dispatchUpdate();

    RootLogger.debug('Checking notification permissions');
    let notificationPermissionStatus: PermissionStatusWithIndeterminate = 'indeterminate';
    notificationPermissionStatus = (await checkNotifications()).status;
    if (notificationPermissionStatus === 'granted') {
        RootLogger.debug('Notifications granted');
    } else {
        RootLogger.debug('Notifications are not enabled! Requesting now...');
        if (Platform.OS === 'android') {
            // This is kind of silly; on Android, the OS will refuse to show a notification permission dialog
            // until a notification "channel" is created.
            // So, this is basically a dummy notification to get the OS to recognize that we will be making use of
            // notifications from now on
            await ExpoNotifications.scheduleNotificationAsync({
                content: {
                    title: 'Notifications Enabled',
                    body: 'Thank you for enabling notifications',
                },
                // fire immediately
                trigger: null,
            });
        }

        let notificationRequestResults = await requestNotifications(['alert', 'badge', 'sound'], {
            title: 'Please enable notifications to continue',
            buttonPositive: 'Enable / Accept',
            message:
                'We need notifications enabled, so we can alert you when action is required to keep PulseTape functional',
        });
        notificationPermissionStatus = notificationRequestResults.status;
    }

    statusMap.notifications = notificationPermissionStatus;
    dispatchUpdate();

    RootLogger.debug('Check permissions completed {statusMap}', { statusMap });

    return statusMap;
};

export const PermissionsCheck = ({ onComplete }: { onComplete: () => void }) => {
    const toastIds = useRef<Record<keyof PermissionsStatusMap | 'explainer' | 'actions', undefined | string>>({
        actions: undefined,
        bluetooth: undefined,
        explainer: undefined,
        notifications: undefined,
    });
    const [scanProgress, setScanProgress] = useState<'not_started' | 'in_progress' | 'done' | 'failed'>('not_started');
    const [permissionsStatus, setPermissionsStatus] = useState<PermissionsStatusMap>(clone(INITIAL_PERMISSIONS_STATUS));
    const [onCompleteCalled, setOnCompleteCalled] = useState(false);

    useEffect(() => {
        if (scanProgress !== 'done' && scanProgress !== 'failed') {
            return;
        }
        let showPermissionsError = {
            bluetooth: false,
            notifications: false,
        };
        if (permissionsStatus.bluetooth !== 'granted' && !toastIds.current.bluetooth) {
            showPermissionsError.bluetooth = true;
            const bleToastId = uniqueId();
            toastIds.current.bluetooth = bleToastId;
            ToastManager.show({
                id: bleToastId,
                duration: null,
                render: () => (
                    <View className="flex flex-row items-center gap-4 p-2">
                        <View className="rounded-full bg-brand-blue aspect-square p-2">
                            <BluetoothIcon color="white" />
                        </View>
                        <Text className="font-bold text-base">Bluetooth (BLE) {permissionsStatus.bluetooth}</Text>
                        <Button text="Enable" onPress={() => openSettings('application')} className="ml-auto px-4" />
                    </View>
                ),
            });
            RootLogger.warn(`Missing BLE permissions. Showing toast ${bleToastId}.`);
        }
        if (permissionsStatus.notifications !== 'granted' && !toastIds.current.notifications) {
            showPermissionsError.notifications = true;
            const notifToastId = uniqueId();
            toastIds.current.notifications = notifToastId;
            ToastManager.show({
                id: notifToastId,
                duration: null,
                render: () => (
                    <View className="flex flex-row items-center gap-4 p-2">
                        <View className="rounded-full bg-red-400 aspect-square p-2">
                            <BellIcon color="white" />
                        </View>
                        <Text className="font-bold text-base">Notifications</Text>
                        <Button text="Enable" onPress={() => openSettings('notifications')} className="ml-auto px-4" />
                    </View>
                ),
            });
        }
        if (showPermissionsError.bluetooth || showPermissionsError.notifications) {
            if (!toastIds.current.explainer) {
                const explainerToastId = uniqueId();
                toastIds.current.explainer = explainerToastId;
                ToastManager.show({
                    id: explainerToastId,
                    duration: null,
                    render: () => (
                        <View className="w-full flex flex-col gap-6 p-4">
                            <View className="flex flex-row gap-4">
                                <InfoIcon color="green" />
                                <Text className="italic text-base">Why do we need these permissions?</Text>
                            </View>

                            {showPermissionsError.bluetooth && (
                                <View className="flex flex-col gap-2">
                                    <Text className="font-bold text-base">Bluetooth</Text>
                                    <Text className="text-typography-600 text-base">
                                        To transfer data from your PulseTape device.
                                    </Text>
                                </View>
                            )}

                            {showPermissionsError.notifications && (
                                <View className="flex flex-col gap-2">
                                    <Text className="font-bold text-base">Notifications</Text>
                                    <Text className="text-typography-600 text-base">
                                        So we can alert you when action is required to keep PulseTape functional
                                    </Text>
                                </View>
                            )}
                        </View>
                    ),
                });
            }
            if (!toastIds.current.actions) {
                const actionsToastId = uniqueId();
                toastIds.current.actions = actionsToastId;
                ToastManager.show({
                    id: actionsToastId,
                    duration: null,
                    render: () => (
                        <View className="flex-center w-full p-8">
                            <Button
                                className="w-full"
                                onPress={() => {
                                    Object.values(toastIds.current).map((i) => i && ToastManager.close(i));
                                    toastIds.current = {
                                        actions: undefined,
                                        bluetooth: undefined,
                                        explainer: undefined,
                                        notifications: undefined,
                                    };
                                    setScanProgress('not_started');
                                }}
                                text="Re-Check Permissions"
                            />
                        </View>
                    ),
                });
            }
        }
    }, [permissionsStatus, scanProgress]);

    useEffect(() => {
        (async () => {
            if (scanProgress !== 'not_started') {
                return;
            }
            setScanProgress('in_progress');
            let _permissionStatus = clone(permissionsStatus);
            try {
                await Promise.all([
                    checkPermissions((updatedPermissionStatus) => {
                        _permissionStatus = updatedPermissionStatus;
                        setPermissionsStatus(_permissionStatus);
                    }),
                    delay(1000 * 4),
                ]);
            } catch (err) {
                console.warn(err);
            }
            const allPermissionsGranted = Object.values(_permissionStatus).every((v) => v === 'granted');
            setScanProgress(allPermissionsGranted ? 'done' : 'failed');
        })();
    }, [scanProgress, permissionsStatus]);

    useEffect(() => {
        if (scanProgress === 'done' && !onCompleteCalled) {
            setOnCompleteCalled(true);
            // Close any opened toasts
            Object.values(toastIds.current).map((i) => i && ToastManager.close(i));
            RootLogger.debug('Permissions check complete! Calling onComplete');
            onComplete();
        }
    }, [scanProgress, onCompleteCalled, onComplete]);

    return (
        <>
            <View className="flex flex-col gap-4 items-center justify-center h-full">
                <View className="w-full flex-center px-6 aspect-square">
                    <IndeterminateSpinnerProgressIndicator />
                </View>

                <View className="grow flex-center">
                    <Text className="text-2xl">Please wait... checking a few things...</Text>
                </View>
            </View>
            {/* Obscure layer */}
            {scanProgress === 'failed' && Object.values(toastIds.current).filter((i) => !!i).length > 0 && (
                <View className="absolute top-0 left-0 w-screen h-screen bg-white opacity-90" />
            )}
        </>
    );
};
