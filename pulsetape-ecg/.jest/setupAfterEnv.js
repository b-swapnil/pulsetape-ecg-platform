/* eslint-disable import/first */
// @ts-check

import { afterAll, beforeEach, jest } from '@jest/globals';
import { View } from 'react-native';
import { resetGlobalTestState } from '../testUtils';

/**
 * NOTE: This is here because jest (annoyingly) doesn't allow access to outer-scoped
 * variables, unless they begin with `mock`.
 */
const mock_GLOBALS = {
    RN: {
        View,
    },
    jest,
    jestTestsCompleted: false,
};

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/**
 * !!! USE WITH CAUTION !!!
 *
 * Flipping this flag causes not just jest / our tests, but the *entire* runtime to
 * act very differently!
 */
const mock_USE_REAL_TIMERS = process.env.USE_REAL_TIMERS === '1';
if (mock_USE_REAL_TIMERS) {
    jest.useRealTimers();
} else {
    jest.useFakeTimers();
}

jest.mock('es-toolkit', () => {
    /** @type {import('es-toolkit')} */
    const originalModule = jest.requireActual('es-toolkit');

    // Mixing delays implemented as promise resolvers, with jest's fake OR real timers, is
    // an absolute dumpster-fire / nightmare
    // See https://github.com/jestjs/jest/issues/7151 for partial background into why this workaround
    // is at all necessary.
    /** @type {typeof import('es-toolkit')['delay']} */
    const mockDelay = (ms, options) => {
        // Edge-case: Make sure we don't trigger a `ReferenceError: You are trying to access a property or
        // method of the Jest environment after it has been torn down` error, if a delay is still waiting when
        // tests are torn down
        if (mock_GLOBALS.jestTestsCompleted) {
            return (async () => {})();
        }
        if (mock_USE_REAL_TIMERS) {
            return new Promise((res) => setTimeout(res, ms));
        }

        return jest.advanceTimersByTimeAsync(ms);
    };
    return {
        __esModule: true,
        ...originalModule,
        delay: mockDelay,
    };
});

// (ノ ゜Д゜)ノ ︵ ┻━┻
// https://github.com/expo/expo/issues/36831#issuecomment-3310563804
jest.mock('expo/src/winter/ImportMetaRegistry', () => ({
    ImportMetaRegistry: {
        get url() {
            return null;
        },
    },
}));
if (typeof global.structuredClone === 'undefined') {
    global.structuredClone = (object) => JSON.parse(JSON.stringify(object));
}

jest.mock('react-native/Libraries/LogBox/LogBox', () => ({
    __esModule: true,
    default: {
        ignoreLogs: jest.fn(),
        ignoreAllLogs: jest.fn(),
    },
}));

// You can set auto-mocks for entire modules here, e.g.:
//     `jest.mock('my-module')`
// *However*, for mocks where you need a more fleshed out implementation,
// you should use the manual mocks, e.g. __mocks__ dir, instead.
jest.mock('@/global.css');
jest.mock('@/utils/api', () => {
    /** @type {import('../utils/api')} */
    const originalModule = jest.requireActual('../utils/api');

    return {
        __esModule: true,
        ...originalModule,
        API: {
            ...originalModule.API,
            ...require('../__mocks__/api').MockAPI,
        },
    };
});

jest.mock('@shopify/react-native-skia/lib/module', () => {
    return {
        Canvas: mock_GLOBALS.RN.View,
        Fill: mock_GLOBALS.RN.View,
        Path: mock_GLOBALS.RN.View,
        Rect: mock_GLOBALS.RN.View,
        Skia: {
            Path: {
                Make: () => ({
                    reset: jest.fn(),
                    moveTo: jest.fn(),
                    lineTo: jest.fn(),
                }),
            },
        },
    };
});

jest.mock('react-native-keyboard-controller', () => {
    return {
        // @ts-ignore
        KeyboardProvider: ({ children }) => <mock_GLOBALS.RN.View>{children}</mock_GLOBALS.RN.View>,
    };
});

import { GLOBAL_BLE_MOCKS } from '../ble_devices/simulator';
import { DANGER__forceResetDatabase } from '../utils/dx';

import 'react-native-gesture-handler/jestSetup';
import { setUpTests as setUpReactNativeReAnimatedJest } from 'react-native-reanimated';

setUpReactNativeReAnimatedJest();

// Configure global isolated test setup
beforeEach(async () => {
    if (mock_USE_REAL_TIMERS) {
        jest.runOnlyPendingTimers();
        jest.useRealTimers();
    } else {
        jest.useFakeTimers();
    }
    resetGlobalTestState();
    await DANGER__forceResetDatabase({
        seedAfterReset: true,
        keepDevice: false,
        // Important: We don't want to run init right away, since that makes monkey-patching state
        // harder in mocks, etc.
        runInitAfter: false,
        router: undefined,
    });
});

afterAll(async () => {
    console.log(`Global afterAll teardown running @ ${Date.now()}`);
    // This should kill the main() event loop in the mock device, which is necessary,
    // unless jest will hang, thinking the test is still running
    await Promise.all(Object.entries(GLOBAL_BLE_MOCKS).map((mockDevice) => mockDevice[1].tearDown()));

    jest.runOnlyPendingTimers();
    if (mock_USE_REAL_TIMERS) {
        jest.useRealTimers();
    }

    mock_GLOBALS.jestTestsCompleted = true;
});
