import { type WrappedDevice } from '@/ble_devices/device_wrapper';
import { IS_DEV, IS_TEST } from '@/common/isomorphic';
import { BLELogger, RootLogger } from '@/common/logging';
import { hmdInit } from '@/init';
import {
    bleState,
    getBleManager,
    globalFlags,
    interactivePairingState,
    LastConnectedHMD,
    LOCKS,
    userState,
} from '@/store';
import { BLEDevice, NotImplementedError, PeripheralType } from '@/types';
import { useSignals } from '@/utils/signalsRuntime';
import { isPromise, pick } from 'es-toolkit';
import { Asset } from 'expo-asset';
import {
    Href,
    Route,
    useFocusEffect,
    useNavigation,
    useNavigationContainerRef,
    usePathname,
    useRouter,
} from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScanOptions, UUID } from 'react-native-ble-plx';
import { getDoPathsMatch, WorkflowRoutes } from './misc';

export const useIsCurrentPath = (path: Href) => {
    const currentPath = usePathname();
    return getDoPathsMatch([path, currentPath as Href]);
};

export const useCounter = () => {
    const [counter, setCounter] = useState(0);
    const increment = useCallback(() => setCounter((c) => c + 1), []);
    return [counter, increment] as const;
};

/**
 * This is just a wrapper around `useRouter()`, to make it easier to inject
 * custom middleware and attach debugging breakpoints on route changes
 */
export const useAppRouter = () => {
    const logger = useMemo(() => RootLogger.getChild('useAppRouter'), []);
    const mounted = useIsMounted();
    const router = useRouter();

    const currentRouteInfo = useCurrentRouteInfo();
    // Use a ref so `clear` reads the latest route without needing it as a
    // dependency — keeping the returned router object reference-stable across
    // route changes. An unstable router reference causes any useEffect that
    // lists `router` in its deps to re-fire on every navigation.
    const currentRouteRef = useRef(currentRouteInfo.currentRoute);
    currentRouteRef.current = currentRouteInfo.currentRoute;

    const rootNavigation = useNavigationContainerRef();
    type RouteEntries = Exclude<
        ReturnType<typeof rootNavigation.getState>['routes'][number]['state'],
        undefined
    >['routes'];

    const routeHistory = useMemo<RouteEntries>(
        () => (rootNavigation.isReady() ? rootNavigation.getState().routes[0]?.state?.routes || [] : []),
        [rootNavigation],
    );
    // Assuming there is only one stack, this should actually be equivalent to rootNavigation
    const navigation = useNavigation();

    const canGoBack = useMemo(() => {
        if (interactivePairingState.isInProgress) {
            return false;
        }

        return routeHistory.length > 1;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [interactivePairingState.isInProgress, routeHistory]);

    const navigate = useCallback(
        (...params: Parameters<typeof router.navigate>) => {
            if (IS_TEST) {
                console.log(`Navigating to ${params[0]}`);
            }
            if (!mounted) {
                // We shouldn't be triggering navigation from unmounted pages / layouts
                logger.warn(`Tried to navigate to ${params[0]} from an unmounted component`);
                return;
            }
            router.navigate(...params);
        },
        [router, mounted, logger],
    );

    const unsafeNavigate = useCallback(
        (...params: Parameters<typeof router.navigate>) => {
            router.navigate(...params);
        },
        [router],
    );

    /**
     * DANGER: Clears the _entire_ navigation history
     */
    const clear = useCallback(
        (_newRoute?: Route) => {
            // Default to staying on the current page
            let newRoute = _newRoute || currentRouteRef.current;

            // Edge-case: If foot-gun of clearing on same page is detected, bail early
            if (routeHistory.length <= 1 && currentRouteRef.current === newRoute) {
                return;
            }

            // Annoying: the underlying `@react-navigation` library, which powers expo-router, uses a slightly
            // modified syntax for route naming / keys
            let newRouteNormalized = newRoute.replace(/^\//, '');
            if (newRouteNormalized === '') {
                newRouteNormalized = 'index';
            }

            const newState = {
                routes: [
                    {
                        name: newRouteNormalized,
                    },
                ],
            };
            try {
                rootNavigation.reset(newState);
            } catch (err) {
                throw err;
            }
        },
        [routeHistory, rootNavigation],
    );

    return useMemo(
        () => ({
            ...router,
            stateful: { canGoBack },
            navigation,
            rootNavigation,
            navigate,
            unsafeNavigate,
            clear,
        }),
        [router, canGoBack, navigation, rootNavigation, navigate, unsafeNavigate, clear],
    );
};

export type AppRouter = ReturnType<typeof useAppRouter>;

export const useCurrentRouteInfo = () => {
    const currentRoute = usePathname() as Extract<Href, string>;

    return {
        currentRoute,
        get canNavigateToHome(): boolean {
            // Are we already on the homepage?
            if (currentRoute === WorkflowRoutes.dashboard) {
                return false;
            }

            // Is user unable to access dashboard because they still have steps to complete?
            if (!userState.loggedIn || !userState.initialOnboardingCompleted || !bleState.hmd) {
                return false;
            }

            return true;
        },
    };
};

/**
 * WARNING: This can be misleading, in that Expo Router / navigation stacks can leave
 * components as "mounted" even when they have been navigated away from and are no longer
 * rendered on-screen. So, you can generally trust when this value is `true`, but for knowing
 * if a component is no longer "rendered", you should prefer to use the page focus hook(s)
 */
export const useIsMounted = () => {
    const [mounted, setMounted] = useState(false);
    useEffect(() => {
        setMounted(true);
        return () => {
            setMounted(false);
        };
    }, []);
    return mounted;
};

/**
 * This should ONLY be used in dev mode, and thus has an internal check to make sure it
 * is a noop outside of dev mode
 */
export const useConnectToFirstAvailableDevice = ({
    deviceType,
    disabled = false,
    autoConnectOnMount = true,
    onConnectionSuccess = () => {},
}: {
    deviceType: PeripheralType;
    disabled?: boolean;
    autoConnectOnMount?: boolean;
    onConnectionSuccess?: () => void | (() => Promise<void>);
}) => {
    const mounted = useIsMounted();
    const {
        deviceList,
        unFilteredDeviceList,
        blePlxState,
        cleanup,
        forceReScan: _forceReScan,
    } = useDeviceScanner({
        filter: deviceType,
        continuousForcedReScan: false,
        disabledOnStart: disabled || !autoConnectOnMount,
    });
    const [connectedDevice, setConnectedDevice] = useState<WrappedDevice | undefined>(undefined);
    const [isConnectingToDeviceListMatch, setIsConnectingToDeviceListMatch] = useState(false);
    const [scanLogicState, setScanLogicState] = useState<'needs_to_run' | 'running' | 'done'>('needs_to_run');

    const onConnectionSuccessRef = useRef(onConnectionSuccess);

    /**
     * Because updates to `deviceList` could be missed due to the effect already
     * being in progress while another update comes in, we are using a timer
     * to periodically force a re-check of the list.
     * NOTE: This is just re-checking the variable, NOT re-scanning on the BLE stack
     */
    const deviceListReScanTimer = useRef<number>(undefined);
    const [deviceListReScanCount, setDeviceListReScanCount] = useState(0);

    useEffect(() => {
        if (disabled || !mounted) {
            return;
        }
        // Start scan on first run
        deviceListReScanTimer.current = setTimeout(() => setDeviceListReScanCount((c) => ++c), 1000);
        return () => {
            if (deviceListReScanTimer.current) {
                clearInterval(deviceListReScanTimer.current);
                deviceListReScanTimer.current = undefined;
            }
        };
    }, [mounted, disabled]);

    useEffect(() => {
        const logger = BLELogger.with({ prefix: '[auto-connector]' });
        logger.info(
            `{prefix} effect fire. C=${deviceListReScanCount}, DL=${deviceList.length}, UDL=${unFilteredDeviceList.length}`,
        );
        if (!IS_DEV) {
            logger.warn('{prefix} Tried to use [unsafe] connectToFirstAvailableDevice in non-dev mode!');
            return;
        }
        (async () => {
            if (isConnectingToDeviceListMatch || scanLogicState !== 'needs_to_run') {
                return;
            }
            setScanLogicState('running');
            await LOCKS.GlobalInitLock.acquire();
            LOCKS.GlobalInitLock.release();

            if (connectedDevice || disabled) {
                logger.debug('{prefix} Early exit: ' + connectedDevice ? 'already connected' : 'disabled');
                return;
            }

            if (deviceType === 'HMD') {
                if (bleState.hmd) {
                    logger.debug('{prefix} Found already connected device in state; returning early');
                    setConnectedDevice(bleState.hmd.wrappedDevice);
                    onConnectionSuccessRef.current();
                    return;
                }

                // TODO: For right now, assume just a single device is tracked
                const alreadyConnectedDevice = await LastConnectedHMD.get();
                if (alreadyConnectedDevice) {
                    logger.info('{prefix}  There is a previously connected ID stored. Will try to re-connect now.');
                    setIsConnectingToDeviceListMatch(true);
                    try {
                        const bleManager = await getBleManager();
                        const hmd = await bleManager.connectToDevice(alreadyConnectedDevice.bleUUID);
                        const { wrappedDevice } = await hmdInit({
                            hmdToConnectTo: hmd,
                            deviceRecord: alreadyConnectedDevice,
                        });
                        setConnectedDevice(wrappedDevice);
                        onConnectionSuccessRef.current();
                        return;
                    } catch (err) {
                        logger.warning(`{prefix} failed to reconnect to stored device: ${err}`);
                        setIsConnectingToDeviceListMatch(false);
                    }
                }
            }

            if (!deviceList.length) {
                // Refresh later
                setIsConnectingToDeviceListMatch(false);
                deviceListReScanTimer.current = setTimeout(() => setDeviceListReScanCount((c) => ++c), 1000);
                return;
            }

            const matchingDevice = deviceList[0];
            setIsConnectingToDeviceListMatch(true);
            logger.info(`{prefix} Found match for device of type ${deviceType}! Pairing to {device}`, {
                device: pick(matchingDevice, ['id', 'localName', 'name', 'rssi']),
            });
            // Important: Stop scanning before initiating connection!
            await cleanup();
            if (deviceType !== 'HMD') {
                throw new NotImplementedError('EMD support not implemented');
            }
            const { wrappedDevice } = await hmdInit({ hmdToConnectTo: matchingDevice });
            setConnectedDevice(wrappedDevice);
            try {
                onConnectionSuccessRef.current();
            } catch {}
            // Cleanup
            setIsConnectingToDeviceListMatch(false);
            cleanup();
        })().finally(() => {
            setScanLogicState('done');
        });
    }, [
        deviceList,
        deviceList.length,
        deviceListReScanCount,
        deviceType,
        cleanup,
        connectedDevice,
        disabled,
        scanLogicState,
        isConnectingToDeviceListMatch,
        unFilteredDeviceList.length,
    ]);

    const forceReScan = useCallback(() => {
        setConnectedDevice(undefined);
        setIsConnectingToDeviceListMatch(false);
        setScanLogicState('needs_to_run');
        _forceReScan();
    }, [_forceReScan]);

    return {
        connectedDevice,
        deviceList,
        unFilteredDeviceList,
        deviceType,
        blePlxState,
        forceReScan,
        isConnectingToDeviceListMatch,
    };
};

export const useDeviceScanner = ({
    filter,
    continuousForcedReScan = false,
    UUIDs = null,
    scanOptions = null,
    disabledOnStart = false,
}: {
    filter: PeripheralType;
    continuousForcedReScan?: boolean;
    UUIDs?: UUID[] | null;
    scanOptions?: ScanOptions | null;
    disabledOnStart?: boolean;
}) => {
    useSignals();
    const [_scanStartedCount, setScanStartedCount] = useState(0);
    const [forcedReScanCounter, setForcedReScanCounter] = useState(0);
    const forcedReScanIntervalMs = 1000 * 10;
    const blePlxState = bleState.bleRadioState;
    const reScanTimer = useRef<number | null>(null);
    const [filteredDeviceList, setFilteredDeviceList] = useState<BLEDevice[]>([]);
    const [unFilteredDeviceList, setUnFilteredDeviceList] = useState<BLEDevice[]>([]);
    const [deviceFilter, setDeviceFilter] = useState(filter);
    const [disabled, setDisabled] = useState(disabledOnStart);

    /**
     * This takes responsibility for:
     * - Clearing the list of seen devices in the scan list
     * - Clearing the timeout to run a re-scan
     * - Calling stopDeviceScan on the BLE manager
     */
    const cleanup = useCallback(async () => {
        const logger = BLELogger.getChild('useDeviceScanner');
        setFilteredDeviceList([]);
        setUnFilteredDeviceList([]);
        if (reScanTimer.current !== null) {
            clearTimeout(reScanTimer.current);
            reScanTimer.current = null;
        }
        try {
            const bleManager = await getBleManager();
            await bleManager.stopDeviceScan();
        } finally {
            logger.debug('Releasing GlobalDeviceScanInProgressLock');
            LOCKS.GlobalDeviceScanInProgressLock.release();
        }
    }, []);

    useEffect(() => {
        const logger = BLELogger.getChild('useDeviceScanner');
        if (disabled) {
            return;
        }
        logger.debug(`Scan triggered (forcedReScanCounter = ${forcedReScanCounter})`);
        let nameFilter =
            deviceFilter === 'HMD'
                ? /^Dandelion PulseTape \((PT-.*)\)$|^Dandelion PulseTape$/
                : /^DO_NOT_MATCH_EMD_NOT_SUPPORTED/;
        if (IS_DEV || IS_TEST || globalFlags.useEmbeddedSimulator) {
            nameFilter =
                deviceFilter === 'HMD'
                    ? /^PT-hmd-|^Dandelion PulseTape \((PT-.*)\)|^Dandelion PulseTape/
                    : /^PT-emd-|^Dandelion PulseTape/;
        }
        const scan = async () => {
            const bleManager = await getBleManager();
            // If we, or anyone else, is scanning - immediately return
            if (LOCKS.GlobalDeviceScanInProgressLock.isLocked) {
                logger.debug('Ignoring scan() call; scan is already locked elsewhere');
                return;
            }
            setScanStartedCount((c) => {
                logger.debug(`Starting scan (#${++c}) (filter = ${nameFilter})`);
                return c;
            });
            // WARNING: We aren't going to release this lock until an explicit teardown is
            // triggered. We have to do this since `startDeviceScan` doesn't actually timeout
            // at any point - so we will always be scanning until we call stop
            await LOCKS.GlobalDeviceScanInProgressLock.acquire();
            logger.info('Acquired device scanner lock. Running startDeviceScan!');
            bleManager.startDeviceScan(
                UUIDs,
                // scanMode 2 is the LowLatency mode
                { ...(scanOptions || {}), legacyScan: true, scanMode: 2 },
                (err, device) => {
                    let isPreviouslySeen = false;
                    if (err) {
                        logger.warn({ err });
                        return;
                    }

                    if (!device) {
                        return;
                    }

                    setUnFilteredDeviceList((dl) => {
                        // The same device can be scanned multiple times
                        if (dl.find((d) => d.id === device.id)) {
                            isPreviouslySeen = true;
                            return dl;
                        }
                        return [...dl, device];
                    });

                    let { name, localName } = device;

                    // Definitely skip if no name at all!
                    if (!localName && !name) {
                        return;
                    }

                    if (!nameFilter.test(localName || '') && !nameFilter.test(name || '')) {
                        if (!isPreviouslySeen) {
                            logger.info(`Ignoring device ${name} (${localName}) (${device.id})`);
                        }
                        return;
                    }

                    setFilteredDeviceList((dl) => {
                        logger.info(`Device ${name} (${localName}) made it past scan filters`);
                        // The same device can be scanned multiple times
                        if (dl.find((d) => d.id === device.id)) {
                            return dl;
                        }
                        return [...dl, device];
                    });
                },
            );

            if (continuousForcedReScan) {
                reScanTimer.current = setTimeout(scan, forcedReScanIntervalMs);
            }
        };

        if (blePlxState === 'PoweredOn') {
            scan();
        } else {
            logger.info(`BLE is not powered on (state = ${blePlxState}), cleaning up scanner`);
            cleanup();
        }

        return () => {
            cleanup();
        };
    }, [
        blePlxState,
        continuousForcedReScan,
        scanOptions,
        UUIDs,
        forcedReScanIntervalMs,
        deviceFilter,
        forcedReScanCounter,
        cleanup,
        disabled,
    ]);

    const forceReScan = useCallback(async () => {
        const logger = BLELogger.getChild('useDeviceScanner');
        logger.info('forceReScan called!');
        setForcedReScanCounter((c) => ++c);
        await cleanup();
        setDisabled(false);
    }, [cleanup]);

    return {
        blePlxState,
        deviceList: filteredDeviceList,
        unFilteredDeviceList,
        cleanup,
        setDeviceFilter,
        forceReScan,
    };
};

/**
 * Wrapper around `useFocusEffect` to automatically memoize the callback and avoid render loops
 *
 * It also can handle async callbacks with/without cleanup - automatically!
 */
export const usePageFocus = (callback: () => void | Promise<void> | (() => any) | Promise<() => any>) => {
    useSignals();
    // Purposefully force callback to permanently memoized from initial prop, to permit
    // inline function definitions without trigger infinite render loops
    const memoizedCallback = useCallback(() => {
        let callbackResponse = callback();
        return () => {
            (async () => {
                let cleanupFn = isPromise(callbackResponse) ? await callbackResponse : callbackResponse;
                if (typeof cleanupFn === 'function') {
                    cleanupFn();
                }
            })();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return useFocusEffect(memoizedCallback);
};

export const useAssetURI = (requireID: number | string) => {
    const [uri, setUri] = useState<string | null>(null);
    useEffect(() => {
        if (typeof requireID !== 'number') {
            setUri(requireID);
            return;
        }
        Asset.fromModule(requireID)
            .downloadAsync()
            .then((asset) => {
                setUri(asset.localUri);
            });
    }, [requireID]);

    return uri;
};

/**
 * This is a bit of a hack, in order to implement error catching outside of
 * directly in React render functions - so that things like inline callbacks and
 * event handlers can trigger an error boundary instead of silently failing.
 *
 * @see https://github.com/facebook/react/issues/14981#issuecomment-468460187
 */
export const useTryCatchWrapper = () => {
    const [_, setState] = useState(null);

    return {
        tryCatchWrap: <Fn extends (...args: any[]) => any>(fn: Fn) => {
            return (...args: Parameters<Fn>): ReturnType<Fn> | undefined => {
                try {
                    return fn(...args);
                } catch (err) {
                    setState(() => {
                        throw err;
                    });
                }
            };
        },
    };
};
