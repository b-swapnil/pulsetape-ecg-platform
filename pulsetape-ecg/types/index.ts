import type { Href } from 'expo-router';
import { FetchResponse } from 'openapi-fetch';
import type { Dispatch, SetStateAction } from 'react';
import type { TouchableOpacityProps } from 'react-native';
import type { LogLevel as _BlePlxLogLevel, State as _BlePlxState } from 'react-native-ble-plx';
import { EmptyObject } from 'type-fest';
import type { paths as _SchemaPaths } from './api';
export type { Characteristic as BLECharacteristic, Device as BLEDevice } from 'react-native-ble-plx';

export * from './errors';

// @TODO: Use this in more places, standardize
export type ActionableState<AdditionalStatuses = 'unset'> =
    | {
          status: AdditionalStatuses | 'in_progress' | 'succeeded';
      }
    | {
          status: 'failed';
          error?: Error;
      };

export type HrefString = Extract<Href, string>;

export type PeripheralType = 'HMD' | 'EMD';
export type OnPress = TouchableOpacityProps['onPress'];
export type WithUnSub = { unSub: () => void };

export type OmitNever<T> = { [K in keyof T as T[K] extends never ? never : K]: T[K] };

export type UseStateTuple<StateType> = [StateType, Dispatch<SetStateAction<StateType>>];

export type BlePlxStateValue = keyof typeof _BlePlxState;

/**
 * Note: This is recreated as an internal type, so we avoid importing any non-type (implementation)
 * code from `react-native-ble-plx`, which will throw transformer errors if used outside of RN
 */
export const BlePlxStateValues = {
    /**
     * The current state of the manager is unknown; an update is imminent.
     */
    Unknown: 'Unknown',
    /**
     * The connection with the system service was momentarily lost; an update is imminent.
     */
    Resetting: 'Resetting',
    /**
     * The platform does not support Bluetooth low energy.
     */
    Unsupported: 'Unsupported',
    /**
     * The app is not authorized to use Bluetooth low energy.
     */
    Unauthorized: 'Unauthorized',
    /**
     * Bluetooth is currently powered off.
     */
    PoweredOff: 'PoweredOff',
    /**
     * Bluetooth is currently powered on and available to use.
     */
    PoweredOn: 'PoweredOn',
} as const satisfies Record<BlePlxStateValue, BlePlxStateValue>;

export type BlePlxLogLevel = keyof typeof _BlePlxLogLevel;
const _BlePlxLogLevels = {
    /**
     * Logging in native module is disabled
     */
    None: 'None',
    /**
     * All logs in native module are shown
     */
    Verbose: 'Verbose',
    /**
     * Only debug logs and of higher importance are shown in native module.
     */
    Debug: 'Debug',
    /**
     * Only info logs and of higher importance are shown in native module.
     */
    Info: 'Info',
    /**
     * Only warning logs and of higher importance are shown in native module.
     */
    Warning: 'Warning',
    /**
     * Only error logs and of higher importance are shown in native module.
     */
    Error: 'Error',
} satisfies Record<BlePlxLogLevel, BlePlxLogLevel>;
export const BlePlxLogLevels = _BlePlxLogLevels as unknown as typeof _BlePlxLogLevel;

/**
 * The automatically generated schema has to be augmented with some stubs for libraries
 * that don't play nice with the automatic OpenAPI generator
 */
export type SchemaPaths = _SchemaPaths & {
    '/_allauth/app/v1/auth/code/request': {
        post: {
            requestBody: {
                content: {
                    'application/json': { email: string } | { phone: string };
                };
            };
            responses: {
                200: never;
                401: {
                    content: {
                        'application/json': {
                            meta: {
                                is_authenticated: boolean;
                                session_token: string;
                            };
                        };
                    };
                };
            };
        };
    };
    '/_allauth/app/v1/auth/session': {
        delete: {
            parameters: {
                query?: never;
                header: {
                    'X-Session-Token'?: string;
                };
            };
        };
    };
};

export type ClinicSearchSchema = SchemaPaths['/api/clinic-search']['get'];

export namespace BackendModels {
    export type Clinic = APIJSONResponse<'GET', '/api/clinic-search'>['items'][number];
    export type User = APIJSONResponse<'GET', '/api/mobile/me'>['user'];
    export type SessionDetails = APIJSONResponse<'POST', '/api/mobile/login'>['session'];
    export type Log = APIJSONRequestBody<'POST', '/api/log'>;
}

export type APIResponse<
    Method extends 'POST' | 'PATCH' | 'GET',
    Path extends keyof SchemaPaths,
    StatusCode extends number = 200,
    Options = EmptyObject,
> =
    SchemaPaths[Path] extends Record<
        Lowercase<Method>,
        {
            responses: {
                [code in StatusCode]: {
                    content: {
                        'application/json': any;
                    };
                };
            };
        }
    >
        ? FetchResponse<SchemaPaths[Path][Lowercase<Method>], Options, 'application/json'>
        : never;

/**
 * Extract a parsed JSON response type out of the generated API schema
 */
export type APIJSONResponse<
    Method extends 'POST' | 'PATCH' | 'GET',
    Path extends keyof SchemaPaths,
    StatusCode extends number = 200,
> =
    SchemaPaths[Path] extends Record<
        Lowercase<Method>,
        {
            responses: {
                [code in StatusCode]: {
                    content: {
                        'application/json': infer ResponseType;
                    };
                };
            };
        }
    >
        ? ResponseType
        : never;

export type APIJSONRequestBody<Method extends 'POST' | 'PATCH', Path extends keyof SchemaPaths> =
    SchemaPaths[Path] extends Record<
        Lowercase<Method>,
        {
            requestBody: {
                content: {
                    'application/json': infer ResponseType;
                };
            };
        }
    >
        ? ResponseType
        : never;
