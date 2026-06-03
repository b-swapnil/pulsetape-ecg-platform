import { getCombinedStateWithConfig, stringifyState } from '@/app/debug/(tabs)/state';
import { IS_DEV } from '@/common/isomorphic';
import { Button } from '@/components/Button';
import { Drawer, DrawerBackdrop, DrawerBody, DrawerContent, DrawerHeader } from '@/components/vendor/gluestack/drawer';
import { bleState, dialogState, globalFlags, recordingState, ToastManager, userState } from '@/store';
import { API } from '@/utils/api';
import { useAppRouter } from '@/utils/hooks';
import { WorkflowRoutes } from '@/utils/misc';
import { useSignals } from '@/utils/signalsRuntime';
import { useSignalEffect } from '@preact/signals-react';
import { clsx } from 'clsx';
import { Route, usePathname } from 'expo-router';
import {
    BadgeHelpIcon,
    ChevronRightIcon,
    CircleStopIcon,
    CodeIcon,
    HeartIcon,
    HelpCircleIcon,
    LogInIcon,
    LogOutIcon,
    LucideIcon,
    NotebookPenIcon,
    UploadCloudIcon,
    UserIcon,
} from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Image, Text, TouchableOpacity, View } from 'react-native';

// @TODO extract, move, type
type PageRouteItem = {
    icon: LucideIcon;
    name: string;
    route: Route;
};
const PAGE_ROUTES: PageRouteItem[] = [
    {
        icon: HeartIcon,
        name: 'Dashboard',
        route: '/prepped/dashboard',
    },
    {
        icon: UserIcon,
        name: 'My Profile',
        route: '/profile',
    },
    {
        icon: NotebookPenIcon,
        name: 'Symptom Tracker',
        route: '/prepped/symptoms/symptom_list',
    },
    {
        icon: CircleStopIcon,
        name: 'Stop Recording Early',
        route: '/prepped/end_recording/user_initiated',
    },
    {
        icon: BadgeHelpIcon,
        name: 'FAQs',
        route: '/informational/faq',
    },
];

const MenuItem = ({
    pageRoute: { icon: Icon, name, route },
    navigate,
    isActive = false,
    disabled = false,
}: {
    pageRoute: (typeof PAGE_ROUTES)[number];
    navigate: (routerPath: Route) => void;
    isActive?: boolean;
    disabled?: boolean;
}) => {
    const textColor = isActive ? 'white' : '#8c8c8c';
    return (
        <TouchableOpacity
            disabled={disabled}
            onPress={() => {
                if (!disabled) {
                    navigate(route);
                }
            }}
            className={clsx('flex w-full flex-row flex-nowrap items-center rounded-full p-4', {
                'bg-info-500': isActive,
                'bg-none': !isActive,
                'opacity-40': disabled,
            })}
        >
            <View className="w-10">
                <Icon color={textColor} />
            </View>
            <Text className="mr-auto text-base" style={{ color: textColor }}>
                {name}
            </Text>
            <ChevronRightIcon color={textColor} />
        </TouchableOpacity>
    );
};

export const MainMenu = ({ className }: { className?: string }) => {
    useSignals();
    const user = userState.localDb;
    const currentRoute = usePathname();
    const router = useAppRouter();
    let menuContent: React.ReactNode = null;
    let actionButtonsContent: React.ReactNode = null;

    const navigate = useCallback(
        (routePath: Route) => {
            setTimeout(() => (dialogState.showMainMenuDrawer = false), 100);
            router.navigate(routePath);
        },
        [router],
    );

    if (user && userState.loggedIn) {
        menuContent = (
            <View className="flex flex-col flex-wrap gap-2">
                {/* Profile Info */}
                <View className="flex w-full flex-col gap-2 pt-2 flex-center">
                    {/* Logo */}
                    <View className="w-full flex-center">
                        <Image
                            source={require('@/assets/images/logo.png')}
                            className="h-auto w-full size-32"
                            resizeMode="contain"
                        />
                    </View>
                    {/* Name + Email */}
                    <Text className="text-lg font-bold">
                        {user.first_name} {user.last_name}
                    </Text>
                    <Text numberOfLines={1} className="text-typography-600 text-base w-full">
                        {user.email}
                    </Text>
                </View>

                {/* Menu */}
                <View className="flex flex-col flex-wrap gap-3 xl:gap-4 mt-2">
                    {PAGE_ROUTES.map((pr) => (
                        <MenuItem
                            key={pr.name}
                            navigate={navigate}
                            pageRoute={pr}
                            isActive={pr.route !== '/' && currentRoute === pr.route}
                            disabled={pr.route === '/prepped/end_recording/user_initiated' && !recordingIsActive}
                        />
                    ))}
                </View>
            </View>
        );
        actionButtonsContent = (
            <Button
                className="flex flex-row gap-4"
                onPress={async () => {
                    await API.logOut();
                    setTimeout(() => (dialogState.showMainMenuDrawer = false), 100);
                    router.clear(WorkflowRoutes.postLogout);
                }}
            >
                <Text className="text-white text-base">Logout</Text>
                <LogOutIcon color="white" />
            </Button>
        );
    } else {
        actionButtonsContent = (
            <Button className="flex flex-row gap-4" onPress={() => navigate('/login')}>
                <Text className="text-white text-base">Login</Text>
                <LogInIcon color="white" />
            </Button>
        );
    }
    return (
        <View className="h-full min-h-screen bg-info-0 px-3 py-12">
            {menuContent}
            <View className="mt-auto"></View>
            {/* Footer */}
            <View className="flex flex-col mt-auto">
                <View className="flex flex-col gap-4">
                    {actionButtonsContent}

                    {/* Support link */}
                    <Button
                        className="flex flex-row gap-4 !bg-info-900"
                        onPress={() => navigate('/informational/support')}
                    >
                        <Text className="text-white text-base">Support</Text>
                        <HelpCircleIcon color="white" />
                    </Button>
                </View>

                {IS_DEV && !globalFlags.demoModeEnabled && (
                    <View className="flex flex-row mt-4 justify-around">
                        <Button
                            className="w-5/12 flex flex-row gap-4 !bg-info-900"
                            onPress={async () => {
                                try {
                                    const combinedState = await getCombinedStateWithConfig();
                                    await API.log({
                                        log_level: 'CRITICAL',
                                        message: 'SENT_STATE_BUTTON_PRESSED',
                                        extra_details: stringifyState(combinedState),
                                    });
                                    ToastManager.show({
                                        variant: 'success',
                                        text: 'State sent to sever',
                                    });
                                } catch {}
                            }}
                        >
                            <Text className="text-white text-base">Send State</Text>
                            <UploadCloudIcon color="white" />
                        </Button>
                        <Button
                            className="w-6/12 flex flex-row gap-4 !bg-info-800"
                            onPress={() => {
                                navigate('/debug/(tabs)/tasks');
                            }}
                        >
                            <Text className="text-white text-base">Debug Page</Text>
                            <CodeIcon color="white" />
                        </Button>
                    </View>
                )}
            </View>
        </View>
    );
};

export const MainMenuDrawer = () => {
    const [isOpen, setIsOpen] = useState(false);
    // Note: I'm using a signal remapped to a state since it seems like there are
    // issues with reactivity of the signal once inside Gluestack's state (likely
    // due to the babel transpiler not picking up on the transformations or something
    // like that)
    useSignalEffect(() => {
        setIsOpen(dialogState.showMainMenuDrawer);
    });
    return (
        <Drawer isOpen={isOpen} anchor="left" onClose={() => (dialogState.showMainMenuDrawer = false)} size="lg">
            <DrawerBackdrop />
            <DrawerContent className="p-0 bg-info-0">
                <DrawerHeader />
                <DrawerBody className="size-full flex flex-col p-0">
                    <View className="size-full flex flex-col">
                        <MainMenu />
                    </View>
                </DrawerBody>
            </DrawerContent>
        </Drawer>
    );
};
    const recordingIsActive =
        !bleState.deviceRecord?.terminated_at &&
        (!!bleState.hmd ||
            (!!recordingState.currentRecordingSession && !recordingState.currentRecordingSession.endTimeMs) ||
            recordingState.totalTimeMs > 0);
