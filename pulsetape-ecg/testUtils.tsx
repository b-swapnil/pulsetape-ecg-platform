/**
 * This creates a (simulated) test environment, in which a device is already
 * connected
 */

import { hmdInit } from '@/init';
import { expect, jest } from '@jest/globals';
import { useComputed, useSignals } from '@/utils/signalsRuntime';
import { act, fireEventAsync, screen, waitFor } from '@testing-library/react-native';
import { eq } from 'drizzle-orm';
import { assert, delay } from 'es-toolkit';
import { type Href, type Router } from 'expo-router';
import { renderRouter, testRouter } from 'expo-router/testing-library';
import * as JestMockExtended from 'jest-mock-extended';
import { View } from 'react-native';
import { getMockDevice, MockDevice } from './ble_devices';
import { drizzleDb, IS_TEST } from './common/isomorphic';
import { RootLogger } from './common/logging';
import { deviceTable } from './db/schema';
import { LocalDBModels } from './db/types';
import { ErrorMapping } from './errors';
import { DebugPaneDrawer } from './layouts/DebugPane';
import { DebugOverlay } from './layouts/DebugStatusDisplay';
import { GlobalPopupsLoader } from './layouts/GlobalPopups';
import { GlobalInitLoadingOverlay } from './layouts/LoadingOverlays';
import { MainMenuDrawer } from './layouts/MainMenu';
import { ToastManagerLoader } from './layouts/ToastManagerLoader';
import {
    bleState,
    dialogState,
    errorState,
    globalFlags,
    initState,
    KeyValueStore,
    KVStoreMappings,
    mobileDeviceState,
    userState,
} from './store';
import { APIResponse, HrefString, SchemaPaths } from './types';
import { getMobileDeviceAlias } from './utils/misc';

type SimulatedTestEnvironmentConfig = {
    /**
     * Ensures that a non-killed MockDevice is initialized and attached to state
     * before continuing
     */
    preConnectDevice: boolean;
};

export type SimulatedTestEnv = {
    mockDevice: MockDevice;
    deviceRecord?: LocalDBModels.Device;
    phone_name_or_id: string;
};

export const createSimulatedTestEnvironment = async (
    config: SimulatedTestEnvironmentConfig,
): Promise<SimulatedTestEnv> => {
    let mockDevice = getMockDevice();
    // Force to top of list
    mockDevice.rssi = 1;
    console.log(`Spinning up test env scaffold, Device ID = ${mockDevice.id}`);
    if (config.preConnectDevice && !bleState.hmd) {
        if (mockDevice.killed) {
            mockDevice = getMockDevice({
                forceAsNewDevice: true,
            });
        }
        await hmdInit({
            hmdToConnectTo: mockDevice.asNonMock,
        });
    }

    const deviceRecord = await drizzleDb
        .select()
        .from(deviceTable)
        .where(eq(deviceTable.deviceIdHex, mockDevice.deviceIdHexStr))
        .get();
    const phone_name_or_id = await getMobileDeviceAlias();

    console.log(
        [
            'Simulated test env scaffolded:',
            `Device ID = ${mockDevice.id} (hexID = ${mockDevice.deviceIdHexStr})`,
            `Phone ID = ${phone_name_or_id}`,
            `Device Record ID = ${deviceRecord?.id}`,
        ].join('\n\t'),
    );

    return {
        mockDevice,
        deviceRecord,
        phone_name_or_id,
    };
};

/**
 * WARNING: This is a least-effort attempt to reset some(*) global state, which can be
 * used as part of test isolation. This is only needed because jest does not provide
 * a clean way to reset the vm between tests *in the same file* (resetModules does
 * not work well enough for this)
 *
 * * = the things most likely to cause issues between tests
 */
export const resetGlobalTestState = () => {
    assert(IS_TEST, 'Do not attempt to reset global tests outside of tests');
    userState.reset();
    dialogState.globalPopups = [];
    bleState.reset();
    mobileDeviceState.reset();
    initState.reset();
};

export const MockAppShell = ({ children }: { children?: React.ReactNode }) => {
    useSignals();
    const globalInitCompleted = useComputed(() => initState.globalInitStatus === 'success');

    return (
        <>
            {globalInitCompleted && children}
            {globalInitCompleted && <View testID="GlobalInitCompleted" style={{ display: 'none' }} />}
            {globalFlags.showDebugUx && <DebugOverlay />}
            <DebugPaneDrawer />
            <MainMenuDrawer />
            <ToastManagerLoader />
            <GlobalPopupsLoader />
            <GlobalInitLoadingOverlay redirectAfterInit={'only_on_error'} />
        </>
    );
};

export const renderSubPageInShell = async ({
    initialPage,
    additionalPages,
    autoAcceptTOS = true,
    skipOnboarding = true,
}: {
    initialPage: HrefString | { id: HrefString; content: () => React.ReactElement };
    additionalPages?: Array<HrefString | { id: HrefString; content: () => React.ReactElement }>;
    autoAcceptTOS?: boolean;
    skipOnboarding?: boolean;
}) => {
    const initialPageId = typeof initialPage === 'string' ? initialPage : initialPage.id;
    const pageUrlToPageMappings: Record<string, () => React.ReactElement> = {};

    if (autoAcceptTOS) {
        await KeyValueStore.setValue(KVStoreMappings.INITIAL_LEGAL_DISCLAIMER_ACK, true);
        dialogState.globalPopups = dialogState.globalPopups.filter((p) => p.id !== 'legal-ack-modal');
    }

    if (skipOnboarding) {
        await KeyValueStore.setValue(KVStoreMappings.INITIAL_TIPS_ACK, true);
        userState.initialOnboardingCompleted = true;
    }

    // These should always be mapped, since they are frequently hit as part of the entrypoint
    const pagesToAlwaysInclude: HrefString[] = ['/onboarding/adhoc_welcome_prep', '/pairing/step2_tips'];

    const processedPageIDs = new Set<HrefString>();
    for (const page of [...pagesToAlwaysInclude, initialPage, ...(additionalPages || [])]) {
        const pageId = typeof page === 'string' ? page : page.id;
        if (processedPageIDs.has(pageId)) {
            continue;
        }
        processedPageIDs.add(pageId);
        if (typeof page === 'object' && 'content' in page) {
            pageUrlToPageMappings[page.id.toString()] = page.content;
            continue;
        }
        let pagePath = `./app${pageId}`;
        if (pagePath.endsWith('/')) {
            pagePath += 'index.tsx';
        }
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const pageExport = require(pagePath);
        const PageComponent = pageExport.default;
        if (!PageComponent) {
            throw new Error(`No default export found for page ${pagePath}`);
        }
        pageUrlToPageMappings[pageId.toString()] = () => (
            <MockAppShell>
                <PageComponent />
            </MockAppShell>
        );
    }

    let appShell: ReturnType<typeof renderRouter>;
    try {
        appShell = renderRouter(pageUrlToPageMappings, {
            initialUrl: initialPageId.toString(),
            concurrentRoot: false,
        });
    } catch (err) {
        console.warn(`Could not render router with initial URL of ${initialPageId}`);
        console.warn({ pageUrlToPageMappings });
        throw err;
    }
    return {
        appShell,
        testRouter: {
            navigate: (href: HrefString) => testRouter.navigate(href),
        },
        /**
         * Alias for expect(CURRENT_PATHNAME).toBe(EXPECTED_PATHNAME)
         */
        assertCurrentPathIs: (href: HrefString) => expect(appShell.getPathname()).toBe(href),
        /**
         * Checks that the app is (or isn't) currently considering a certain error active
         *
         * WARNING: Make sure that you `await` this, before continuing with your test
         */
        assertErrorState: (expectedError: 'none' | ErrorMapping) => assertErrorState(appShell, expectedError),
    };
};

/**
 * Checks that the app is (or isn't) currently considering a certain error active
 *
 * WARNING: Make sure that you `await` this, before continuing with your test
 */
export const assertErrorState = async (
    appShell: ReturnType<typeof renderRouter>,
    expectedError: 'none' | ErrorMapping,
) => {
    if (expectedError === 'none') {
        expect(errorState.showErrorAlertBar).toBe(false);
        expect(errorState.orderedErrorList.length).toBe(0);
        expect(appShell.queryAllByTestId('PersistentAlertBar').length).toBe(0);
        return;
    }

    await waitFor(() => {
        expect(appShell.queryAllByTestId('PersistentAlertBar').length).toBe(1);
        expect(errorState.activeErrors[expectedError.id]).toBeDefined();
    });
    expect(appShell.queryAllByTestId('PersistentAlertBar').length).toBe(1);
    expect(errorState.activeErrors[expectedError.id]).toBeDefined();
    const notificationButton = await appShell.findByTestId('PersistentAlertBar__Button');
    await act(() => fireEventAsync.press(notificationButton));
    await waitFor(() => {
        expect(appShell.getPathname()).toBe('/errors/AnyError');
    });
    const errorTitle = await appShell.findByTestId('ErrorContent__title');
    expect(errorTitle).toBeVisible();
    expect(errorTitle).toHaveTextContent(expectedError.notificationTitle);
};

/**
 * Waits for the _global_ init process to complete
 */
export const waitForInit = async () => {
    await screen.findByTestId(
        'GlobalInitCompleted',
        {
            includeHiddenElements: true,
        },
        {
            timeout: 2000,
        },
    );
    // Let post-init effects run
    await act(() => delay(10));
};

/**
 * This is a test fixture that forces Jest to use a mocked version of expo-router,
 * so that navigation can be tracked and controlled
 */
export const useMockRouter = () => {
    let disposed = false;
    let initialRoute: Href = '/';
    let _currentRoute: Href = initialRoute;
    let routeHistory = [] as Href[];
    const mockPathname = JestMockExtended.mock<() => string>(() => {
        return _currentRoute as Extract<Href, string>;
    });
    const setCurrentRoute = (route: Href) => {
        if (disposed) {
            return;
        }
        RootLogger.debug(`mock router - navigating from\n\t${_currentRoute}\n\t\tto\n\t${route}`);
        _currentRoute = route;
    };
    const mockRouter = {
        navigate: jest.fn<Router['navigate']>((href, options) => {
            // This is a bit naive, in that it ignores options, incorrect routes, etc.
            routeHistory.push(_currentRoute);
            setCurrentRoute(href);
        }),
        back: jest.fn<Router['back']>(() => {
            const previousRoute = routeHistory.pop();
            if (previousRoute) {
                setCurrentRoute(previousRoute);
            }
        }),
        replace: jest.fn<Router['replace']>((href, options) => {
            setCurrentRoute(href);
        }),
    };

    const mockJest = jest;

    jest.mock('expo-router', () => {
        const actualRouterMethods = mockJest.requireActual('expo-router') as typeof import('expo-router');
        return {
            __esModule: true,
            ...actualRouterMethods,
            usePathname: mockPathname,
            useRouter: () => mockRouter,
        };
    });

    jest.mock('@/utils/hooks', () => {
        const originalModule = mockJest.requireActual('@/utils/hooks') as typeof import('@/utils/hooks');

        return {
            __esModule: true,
            ...originalModule,
            useAppRouter: () => mockRouter,
        };
    });

    const resetMockRouter = () => {
        _currentRoute = initialRoute;
        routeHistory = [];
    };

    const disposeMockRouter = () => {
        disposed = true;
    };

    return { mockRouter, resetMockRouter, disposeMockRouter };
};

/**
 * Tries to trigger any pending effects, by explicitly running test timers
 *
 * Note: This is likely a noop in real-timer mode / non-fake
 */
export const attemptEffectsRun = () => {
    return act(async () => jest.runOnlyPendingTimersAsync());
};

export const createMockResponse = <
    Method extends 'POST' | 'PATCH' | 'GET',
    Path extends keyof SchemaPaths,
    StatusCode extends number,
    ResponsePayload extends APIResponse<Method, Path, StatusCode>['data'],
>(
    method: Method,
    path: Path,
    statusCode?: StatusCode,
    responsePayload?: ResponsePayload,
): APIResponse<Method, Path, StatusCode> => {
    const mockResponse = {
        response: {
            json: async () => responsePayload,
        } as Response,
        data: responsePayload,
        error: undefined,
    } as APIResponse<Method, Path, StatusCode>;
    return mockResponse;
};
