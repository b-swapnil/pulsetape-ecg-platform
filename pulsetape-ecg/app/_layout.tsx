import { type ExpoDevSQLiteDB, IS_DEV } from '@/common/isomorphic';
import { Spinner } from '@/components/vendor/gluestack/spinner';
import '@/global.css';
import { DebugPaneDrawer } from '@/layouts/DebugPane';
import { DebugOverlay } from '@/layouts/DebugStatusDisplay';
import { GlobalPopupsLoader } from '@/layouts/GlobalPopups';
import { GlobalInitLoadingOverlay } from '@/layouts/LoadingOverlays';
import { MainMenuDrawer } from '@/layouts/MainMenu';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { ToastManagerLoader } from '@/layouts/ToastManagerLoader';
import { appState, dialogState, expoSQLiteDB, globalFlags, interactivePairingState } from '@/store';
import { useCurrentRouteInfo } from '@/utils/hooks';
import { useSignals } from '@/utils/signalsRuntime';
import { DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { debounce } from 'es-toolkit';
import { useDrizzleStudio } from 'expo-drizzle-studio-plugin';
import { ErrorBoundaryProps, Stack, useNavigationContainerRef } from 'expo-router';
import { MenuIcon } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ButtonProps, TouchableOpacity, View } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { GluestackUIProvider } from '../components/vendor/gluestack/gluestack-ui-provider/index';
import { CustomErrorBoundary } from '../layouts/ErrorBoundary';

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
    return (
        <CustomErrorBoundary
            error={error}
            retry={retry}
            Shell={({ children }) => (
                <ThemeShell>
                    <StandardFullPage>{children}</StandardFullPage>
                </ThemeShell>
            )}
        />
    );
}

/**
 * This might seem silly, but the useDrizzleHook has to be wrapped in a component,
 * since React does not allow conditional use of hooks (but does allow conditional
 * render of components)
 */
const DrizzleStudio = () => {
    useDrizzleStudio(expoSQLiteDB as unknown as ExpoDevSQLiteDB);

    return <></>;
};

export const ThemeShell = ({ children }: { children: React.ReactNode }) => {
    useSignals();

    return (
        <KeyboardProvider>
            <GluestackUIProvider mode="light">
                <ThemeProvider
                    value={{
                        ...DefaultTheme,
                        colors: {
                            ...DefaultTheme.colors,
                            background: 'white',
                        },
                    }}
                >
                    {children}
                    {globalFlags.showDebugUx && <DebugOverlay />}
                    <DebugPaneDrawer />
                    <MainMenuDrawer />
                    <ToastManagerLoader />
                    <GlobalPopupsLoader />
                    <NavigationTracker />
                </ThemeProvider>
            </GluestackUIProvider>
        </KeyboardProvider>
    );
};

const TopNavButton = ({ children, onPress }: { children: React.ReactNode; onPress: ButtonProps['onPress'] }) => {
    return (
        <View className="flex-center h-full aspect-square p-[6]">
            <TouchableOpacity
                className="bg-info-500 active:bg-info-200 rounded-full flex-center aspect-square size-full"
                onPress={onPress}
            >
                {children}
            </TouchableOpacity>
        </View>
    );
};

const NavigationTracker = () => {
    useSignals();
    const rootNavigation = useNavigationContainerRef();
    const currentRouteInfo = useCurrentRouteInfo();

    // Track navigation in global store
    useEffect(() => {
        appState.currentRoute = currentRouteInfo.currentRoute;
        const nestedRootState = rootNavigation?.getState().routes[0]?.state;
        if (nestedRootState) {
            appState.routerState = nestedRootState;
        }
    }, [currentRouteInfo.currentRoute, rootNavigation]);

    return <></>;
};

export default function RootLayout() {
    useSignals();

    return (
        <ThemeShell>
            <Stack
                screenOptions={{
                    headerShown: true,
                    headerBackButtonDisplayMode: 'minimal',
                    headerBackVisible: !interactivePairingState.isInProgress,
                    headerRight: () => (
                        <View className="flex flex-row flex-nowrap gap-4 shrink min-w-[50px]">
                            <ActivityIndicator />
                            <View className="flex-center h-full aspect-square">
                                {/* Hide menu button if interactive pairing is in progress */}
                                {!interactivePairingState.isInProgress && <MenuButton />}
                            </View>
                        </View>
                    ),
                    // Default to empty title
                    title: '',
                    // Disable the bottom border / shadow
                    headerShadowVisible: false,
                }}
            />

            <GlobalInitLoadingOverlay />

            {IS_DEV && <DrizzleStudio />}
        </ThemeShell>
    );
}

const ActivityIndicator = () => {
    const [isActive, _setIsActive] = useState(false);
    const setInactive = useMemo(
        () =>
            debounce(() => {
                _setIsActive(false);
            }, 2000),
        [_setIsActive],
    );

    useEffect(() => {
        if (globalFlags.workInProgress) {
            _setIsActive(true);
        } else {
            setInactive();
        }
        // The eslint rule below can't properly track signals
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [globalFlags.workInProgress]);

    const contents = isActive ? <Spinner /> : <></>;

    return (
        // The entire progress indicator area is usable as a quick dev-UX on/off toggle button, useful for demos
        <TouchableOpacity
            className="flex-center h-full aspect-square"
            onPress={() => {
                if (IS_DEV) {
                    globalFlags.showDebugUx = !globalFlags.showDebugUx;
                }
            }}
        >
            {contents}
        </TouchableOpacity>
    );
};

const MenuButton = () => (
    <TopNavButton
        onPress={() => {
            dialogState.showMainMenuDrawer = !dialogState.showMainMenuDrawer;
        }}
    >
        <MenuIcon color="white" size={20} />
    </TopNavButton>
);
