/* eslint-disable @typescript-eslint/no-require-imports */

import { noop } from 'es-toolkit';
import * as DrizzleSchema from '../db/schema';

import type _ExpoNotificationsNamespace from 'expo-notifications';

/**
 * @file WARNING: The purpose of this file is to "shim" imports that have the side-effect
 * of including flow and/or other native code types, which break usage in a non-React-Native
 * environment (such as a Node CLI)
 *
 * BE VERY CAREFUL CHANGING THIS FILE!
 */

export const IS_JEST = 'beforeAll' in global || !!process.env.JEST_WORKER_ID;

export const IS_DEV = process.env.EXPO_PUBLIC_ENABLE_DEBUG === 'true';

export const IS_TEST = IS_JEST || process.env.NODE_ENV === 'test';

/**
 * WARNING: Use with caution; this will make the embedded simulator available to users
 * of the app, even if IS_DEV is false.
 *
 * This can be used for things like demos, QA testing, etc., where we want everything
 * to mirror a production build, but not requires that users/testers have a physical
 * XMD unit.
 */
export const IS_EMBEDDED_SIMULATOR_FORCED_AVAILABLE = process.env.EXPO_PUBLIC_FORCE_SIMULATOR_AVAILABLE === 'true';

/**
 * Whether or not the current runtime is ReactNative (true device, or simulated)
 */
export const IS_REACT_NATIVE =
    !IS_JEST &&
    Object.keys(global).some(
        (k) =>
            k === 'ReactNative' ||
            k.startsWith('RN$') ||
            k.startsWith('__jsi') ||
            k === 'window' ||
            (process && !process.release),
    );

export type PlatformModule = (typeof import('react-native'))['Platform'];
export let Platform: PlatformModule;
export let IS_ANDROID = false;
export let OS_VERSION_NUMBER: number | null = null;
if (IS_REACT_NATIVE) {
    Platform = require('react-native').Platform;
    IS_ANDROID = Platform.OS === 'android';
    OS_VERSION_NUMBER = typeof Platform.Version === 'number' ? Platform.Version : null;
} else {
    // @ts-ignore
    Platform = {
        OS: 'ios',
        Version: '18.4',
    };
}

type AppStateModule = (typeof import('react-native'))['AppState'];
export let AppState: AppStateModule;
if (IS_REACT_NATIVE) {
    AppState = require('react-native').AppState;
} else {
    const _listeners = new Set<(state: import('react-native').AppStateStatus) => void>();
    let _currentState: import('react-native').AppStateStatus = 'active';

    // Functional fallback: setting currentState fires 'change' listeners, just like the real AppState
    AppState = {
        get currentState() {
            return _currentState;
        },
        set currentState(value: import('react-native').AppStateStatus) {
            _currentState = value;
            _listeners.forEach((fn) => fn(value));
        },
        isAvailable: true,
        addEventListener: (type, handler) => {
            if (type === 'change') {
                _listeners.add(handler);
            }
            return {
                remove: () => {
                    _listeners.delete(handler);
                },
            };
        },
    } as AppStateModule;
}

export let ExpoDevice = {
    deviceName: 'iPhone (SIM)',
    modelName: 'iPhone 16 Pro (SIM)',
    isDevice: false,
} as typeof import('expo-device');
if (IS_REACT_NATIVE) {
    ExpoDevice = require('expo-device');
}
export const IS_SIM = !ExpoDevice.isDevice;
export namespace ExpoNotificationsNamespace {
    export type NotificationRequestInput = _ExpoNotificationsNamespace.NotificationRequestInput;
}

export let ExpoNotifications = {
    setNotificationHandler: noop as (typeof _ExpoNotificationsNamespace)['setNotificationHandler'],
    scheduleNotificationAsync: noop as unknown as (typeof _ExpoNotificationsNamespace)['scheduleNotificationAsync'],
    SchedulableTriggerInputTypes: {
        CALENDAR: 'calendar',
        DAILY: 'daily',
        WEEKLY: 'weekly',
        MONTHLY: 'monthly',
        YEARLY: 'yearly',
        DATE: 'date',
        TIME_INTERVAL: 'timeInterval',
    },
} as typeof _ExpoNotificationsNamespace;
if (IS_REACT_NATIVE) {
    ExpoNotifications = require('expo-notifications');
}

export let ExpoTaskManager: typeof import('expo-task-manager');
if (IS_REACT_NATIVE) {
    ExpoTaskManager = require('expo-task-manager');
} else {
    const _TaskManager = require('../__mocks__/expo-task-manager').default;
    ExpoTaskManager = _TaskManager as typeof ExpoTaskManager;
}

export let LogBox: typeof import('react-native').LogBox;
if (IS_REACT_NATIVE) {
    LogBox = require('react-native').LogBox;
} else {
    LogBox = {
        ignoreLogs: noop,
        ignoreAllLogs: noop,
        install: noop,
        uninstall: noop,
    };
}

export let ExpoSecureStore: typeof import('expo-secure-store');
if (IS_REACT_NATIVE) {
    ExpoSecureStore = require('expo-secure-store');
} else {
    const VirtualStore = {} as Record<string, string | null>;
    const MockExpoSecureStore = {
        getItemAsync: async (key) => {
            return VirtualStore[key];
        },
        deleteItemAsync: async (key) => {
            delete VirtualStore[key];
        },
        setItem: (key, value) => {
            VirtualStore[key] = value;
        },
    } satisfies Partial<typeof ExpoSecureStore>;
    ExpoSecureStore = MockExpoSecureStore as typeof ExpoSecureStore;
}

type DrizzleExpoInstance = ReturnType<typeof import('drizzle-orm/expo-sqlite').drizzle<typeof DrizzleSchema>>;
type DrizzleLibSQLInstance = ReturnType<typeof import('drizzle-orm/libsql').drizzle<typeof DrizzleSchema>>;
type DrizzleInstance = DrizzleExpoInstance | DrizzleLibSQLInstance;
export type ExpoDevSQLiteDB = Exclude<
    Parameters<typeof import('expo-drizzle-studio-plugin').useDrizzleStudio>[0],
    null
>;
type ExpoSQLiteDB = InstanceType<typeof import('expo-sqlite').SQLiteDatabase>;

type LocalDBWrapper = {
    migrate: () => Promise<void>;
    expoSQLiteDB: ExpoSQLiteDB;
    drizzleDb: DrizzleInstance;
};
let DBInstances = [] as LocalDBWrapper[];

export const getWorkerId = () => parseInt(process.env.JEST_WORKER_ID || '0');

/**
 * This is a special wrapper around instantiating a local sqlite database, as there are very
 * different requirements for how to spin it up properly, depending on the environment.
 *
 * In normal production use, this should instantiate Drizzle + expo-sqlite, store the database as an actual
 * sqlite file, and always use a single shared instance (n = 1).
 *
 * In a non-RN environment (e.g. Node.js), this should use Drizzle + libsql, store the database _in memory_, and use a
 * single shared instance UNLESS running with multiple jest workers, in which case it should spin up separate instances.
 */
const getLocalDB = (): LocalDBWrapper => {
    let migrate: () => Promise<void>;
    let expoSQLiteDB: ExpoSQLiteDB;
    if (IS_REACT_NATIVE) {
        if (DBInstances.length) {
            return DBInstances[0];
        }
        const ExpoSqlite = require('expo-sqlite') as typeof import('expo-sqlite');
        const { migrate: ExpoSqliteMigrate } =
            require('drizzle-orm/expo-sqlite/migrator') as typeof import('drizzle-orm/expo-sqlite/migrator');
        expoSQLiteDB = ExpoSqlite.openDatabaseSync('pt_ecg.db');
        const drizzle = require('drizzle-orm/expo-sqlite').drizzle as typeof import('drizzle-orm/expo-sqlite').drizzle;
        const expoDrizzleDb = drizzle(expoSQLiteDB, {
            schema: {
                ...DrizzleSchema,
            },
        });
        const migrations = require('@/drizzle/migrations').default;
        migrate = async () => {
            await ExpoSqliteMigrate(expoDrizzleDb, migrations);
        };
        const dbInstance = { migrate, drizzleDb: expoDrizzleDb, expoSQLiteDB };
        DBInstances.push(dbInstance);
        return dbInstance;
    }

    // SPECIAL: Jest tests do not use process isolation, so we need to make sure to only reuse a DB
    // if we are not in test mode
    if (!IS_JEST && DBInstances.length) {
        return DBInstances[0];
    }
    let dbInstanceIdx = DBInstances.length;
    if (IS_JEST) {
        const JEST_WORKER_ID = getWorkerId();
        dbInstanceIdx = JEST_WORKER_ID;
        if (!!DBInstances[JEST_WORKER_ID]) {
            return DBInstances[JEST_WORKER_ID];
        } else {
            console.warn(
                `Spinning up a new local DB for Jest worker ${JEST_WORKER_ID}, increasing unique DB count to ${DBInstances.length + 1}`,
            );
        }
    }

    const { drizzle } = require('drizzle-orm/libsql') as typeof import('drizzle-orm/libsql');
    const { migrate: LibSQLMigrate } =
        require('drizzle-orm/libsql/migrator') as typeof import('drizzle-orm/libsql/migrator');
    const FSSqlite = require('@libsql/client/sqlite3') as typeof import('@libsql/client/sqlite3');
    const client = FSSqlite.createClient({
        url: ':memory:',
    });
    const libSQLDrizzleDb = drizzle(client, {
        schema: {
            ...DrizzleSchema,
        },
    });
    const _expoSQLiteDB = {
        async execAsync(source) {
            // In-memory sqlite driver does not support PRAGMA key (and encrypting our test db is a bit overkill anyways)
            if (source.startsWith('PRAGMA key = ')) {
                console.warn(
                    `Received PRAGMA key command for in-memory DB environment, which is not supported. Ignoring command: ${source}`,
                );
                return;
            }
            await client.executeMultiple(source);
        },
        execSync(source) {
            client.execute(source);
        },
        async getAllAsync(source, ...params) {
            const results = await client.execute({
                sql: source,
            });
            return results.rows;
        },
    } satisfies Partial<ExpoSQLiteDB>;
    expoSQLiteDB = _expoSQLiteDB as ExpoSQLiteDB;
    const drizzleMigrationFolderPath = process.cwd() + '/drizzle';
    console.log(`Loading drizzle migrations from ${drizzleMigrationFolderPath}`);
    migrate = async () => {
        await LibSQLMigrate(libSQLDrizzleDb, { migrationsFolder: drizzleMigrationFolderPath });
    };
    const dbInstance: LocalDBWrapper = {
        migrate,
        drizzleDb: libSQLDrizzleDb,
        expoSQLiteDB,
    };
    DBInstances[dbInstanceIdx] = dbInstance;
    return dbInstance;
};
export const { expoSQLiteDB, drizzleDb, migrate } = getLocalDB();

export let quickBase64: Pick<typeof import('react-native-quick-base64'), 'fromByteArray' | 'toByteArray'>;
if (IS_REACT_NATIVE) {
    const { fromByteArray, toByteArray } = require('react-native-quick-base64');
    quickBase64 = {
        fromByteArray,
        toByteArray,
    };
} else {
    quickBase64 = {
        fromByteArray: (base64: Uint8Array) => {
            return Buffer.from(base64).toString('base64');
        },
        toByteArray: (b64: string) => {
            const buf = Buffer.from(b64, 'base64');
            return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        },
    };
}

export type WithLastUpdated<T> = {
    _previousValue: T;
    previousValue: T;
    _value: T;
    value: T;
    lastUpdatedMs: number;
};

export const withLastUpdated = <T>(initialValue: T): WithLastUpdated<T> => {
    return {
        _previousValue: initialValue,
        _value: initialValue,
        lastUpdatedMs: Date.now(),
        get previousValue() {
            return this._previousValue;
        },
        get value() {
            return this._value;
        },
        set value(v: T) {
            this._previousValue = this._value;
            this._value = v;
            this.lastUpdatedMs = Date.now();
        },
    };
};
