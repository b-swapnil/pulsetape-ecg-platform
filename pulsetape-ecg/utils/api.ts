import { RootLogger } from '@/common/logging';
import { PUBLIC_BACKEND_API_BASE_URL } from '@/constants';
import { userTable } from '@/db/schema';
import { internetState, syncConfiguredDurationFromServer, userState } from '@/store';
import type { APIJSONRequestBody, APIJSONResponse, BackendModels, SchemaPaths } from '@/types';
import { UnexpectedServerResponseError, wrapAPIErrorResponse } from '@/types';
import { eq } from 'drizzle-orm';
import { clone } from 'es-toolkit';
import createFetchClient, { Middleware } from 'openapi-fetch';
import { SetOptional } from 'type-fest';
import { drizzleDb } from '../common/isomorphic';

const getShouldIgnoreErrorsOnAPIPath = (apiPath: string): boolean => {
    const API_PATHS_TO_IGNORE_ERRORS_ON = ['/api/public-log', '/api/log'] as const;
    return API_PATHS_TO_IGNORE_ERRORS_ON.some((pathToIgnore) => apiPath.includes(pathToIgnore));
};

const APIMiddleware: Middleware = {
    async onRequest({ request }) {
        internetState.comms.onTx();
        const requestPath = request.url;
        const isOtpFlowRequest =
            requestPath.includes('/_allauth/app/v1/auth/code/request') || requestPath.includes('/api/mobile/login');
        // During OTP login flow, we must prefer the temporary session token returned by
        // `/_allauth/app/v1/auth/code/request`. Using a stale persisted auth token here can
        // cause valid OTP codes to be rejected against the wrong session.
        const persistedAuthToken =
            userState.localDb?.auth_token &&
            userState.localDb.auth_token.expires_at_ms > Date.now() &&
            userState.localDb.auth_token.token
                ? userState.localDb.auth_token.token
                : undefined;
        const session_token = isOtpFlowRequest
            ? userState.session_token
            : userState.loggedIn
              ? persistedAuthToken
              : userState.session_token;
        if (session_token) {
            request.headers.set('X-Session-Token', session_token);
        }
        return request;
    },
    async onResponse(_data) {
        internetState.comms.onRx();
        let errorDetails = {} as Record<string, any>;
        const requestedURL = _data.request.url;
        const responseCopy = _data.response.clone();
        const { status, statusText } = responseCopy;
        if (![200, 201, 401].includes(status) && !getShouldIgnoreErrorsOnAPIPath(requestedURL)) {
            const API_CLIENT_LOGGER = RootLogger.getChild('API');
            errorDetails = {
                requestedURL,
                status,
                statusText,
            } as Record<string, any>;
            try {
                errorDetails.bodyJSON = clone(await responseCopy.json());
            } catch (err) {
                API_CLIENT_LOGGER.trace(`Could not parse error response body as JSON. Error: ${err}`);
            }
            API_CLIENT_LOGGER.error(
                `Network Request Failed:\n${JSON.stringify(errorDetails ?? { requestedURL, status, statusText }, null, 2)}`,
            );
        }
        return _data.response;
    },
    async onError(data) {
        const requestedURL = data.request.url;
        if (!getShouldIgnoreErrorsOnAPIPath(requestedURL)) {
            const API_CLIENT_LOGGER = RootLogger.getChild('API');
            API_CLIENT_LOGGER.error(`Network Request Failed - ${requestedURL}.\nException: ${data.error}`);
        }
    },
};

/**
 * This is a type-safe API client, that checks types against the schema
 * generated and exported directly from our Django API routes
 */
export const API = {
    __backendBaseUrl: PUBLIC_BACKEND_API_BASE_URL,
    get backendBaseUrl() {
        return API.__backendBaseUrl;
    },
    set backendBaseUrl(updatedBackendBaseURL: string) {
        API.__backendBaseUrl = updatedBackendBaseURL;
        API.client = createFetchClient<SchemaPaths>({
            baseUrl: updatedBackendBaseURL,
        });
        API.client.use(APIMiddleware);
    },
    client: createFetchClient<SchemaPaths>({
        baseUrl: PUBLIC_BACKEND_API_BASE_URL,
    }),
    requestOTP: async (email: string): Promise<{ session_token: string }> => {
        const { response, error } = await API.client.POST('/_allauth/app/v1/auth/code/request', {
            body: {
                email,
            },
        });
        if (response.status !== 401 || !error) {
            throw new UnexpectedServerResponseError(response);
        }
        userState.session_token = error.meta.session_token;
        return error.meta;
    },
    logIn: async (otpCode: string) => {
        if (userState.loggedIn) {
            return;
        }
        if (!userState.session_token) {
            throw new Error('Session token must be set before logging in via OTP');
        }
        const { error, data, response } = await API.client.POST('/api/mobile/login', {
            body: {
                code: otpCode,
            },
        });
        if (response.status === 401) {
            const backendDetail =
                typeof error === 'object' && error !== null && 'detail' in error
                    ? ((error as { detail?: string }).detail ?? '')
                    : '';
            const loginErrorMessage =
                backendDetail || 'Session expired. Please request a new login code and try again.';
            if (loginErrorMessage.toLowerCase().includes('session expired')) {
                userState.session_token = undefined;
            }
            throw new Error(loginErrorMessage);
        }
        if (error) {
            throw wrapAPIErrorResponse(error);
        }
        if (response.status !== 200) {
            throw new UnexpectedServerResponseError(response);
        }
        // Upsert into DB and then refresh local state
        // Note: This is an upsert, as opposed to a pure update, since localDb might not
        // actually be set at this point
        await userState.mergeBackendVersion({
            ...data.user,
            session: data.session,
        });
    },
    getMobileUserInfo: async () => {
        if (!userState.loggedIn) {
            throw new Error('Can only get session details when logged in');
        }
        const { error, data } = await API.client.GET('/api/mobile/me');
        if (error) {
            throw wrapAPIErrorResponse(error);
        }
        userState.server = data.user;
        // Upsert values
        await userState.mergeBackendVersion(data.user);
        await syncConfiguredDurationFromServer();
        return data;
    },
    logOut: async () => {
        if (!userState.loggedIn || !userState.localDb) {
            return;
        }
        await API.client.DELETE('/api/mobile/auth/session', {
            params: {
                // @ts-ignore
                header: {
                    'X-Session-Token': userState.localDb.auth_token?.token,
                },
            },
        });
        await drizzleDb.update(userTable).set({ auth_token: null }).where(eq(userTable.id, userState.localDb.id));
        userState.localDb.auth_token = null;
    },
    register: async (
        formData: SchemaPaths['/api/mobile/registration']['post']['requestBody']['content']['application/json'],
    ) => {
        const { phone_number } = formData;
        if (!phone_number) {
            throw new Error('Phone number required');
        }
        const { data, error } = await API.client.POST('/api/mobile/registration', {
            body: formData,
        });
        if (error) {
            throw wrapAPIErrorResponse(error);
        }
        const user = (
            await drizzleDb
                .insert(userTable)
                .values({
                    ...formData,
                    phone_number,
                })
                .returning()
        )[0];
        // Note: This is just the session key; we still need to confirm OTP to get auth
        userState.session_token = data.session.session_key;
        userState.localDb = user;
        userState.server = data.user;
        userState.mobileProfile = {
            phone_name_or_id: data.mobile_app_profile.phone_name_or_id,
            remote_copy_id: data.mobile_app_profile.id!,
        };
        return user;
    },
    registerDevice: async (
        data: APIJSONRequestBody<'POST', '/api/mobile/device_registration'>,
    ): Promise<APIJSONResponse<'POST', '/api/mobile/device_registration', 201>> => {
        const { data: payload, error, response } = await API.client.POST('/api/mobile/device_registration', { body: data });
        if (error) {
            const details = typeof error === 'object' && error !== null ? JSON.stringify(error) : String(error);
            throw new Error(`Could not register device: ${details}`);
        }
        if (response.status !== 201 || !payload) {
            throw new UnexpectedServerResponseError(response);
        }
        return payload;
    },
    endStudy: async (device_remote_copy_id: string) => {
        const response = await API.client.POST('/api/mobile/end_study', {
            body: {
                device_id: device_remote_copy_id,
            },
        });
        if (response.error || !response.data) {
            throw new Error('Could not end study');
        }
        return response.data;
    },
    log: async ({ log_level = 'INFO', ...logParams }: SetOptional<BackendModels.Log, 'log_level'>) => {
        if (userState.loggedIn && userState.mobileProfile) {
            return API.client.POST('/api/log', {
                body: {
                    ...logParams,
                    log_level,
                    mobile_app_profile_id: userState.mobileProfile.remote_copy_id,
                },
            });
        }

        return API.client.POST('/api/public-log', {
            body: {
                ...logParams,
                log_level,
                user_email: userState.localDb?.email,
            },
        });
    },
    getLatestStudy: async (
        device_remote_copy_id: string,
    ): Promise<APIJSONResponse<'GET', '/api/mobile/latest_study'> | undefined> => {
        const response = await API.client.GET('/api/mobile/latest_study', {
            params: {
                query: {
                    device_id: device_remote_copy_id,
                },
            },
        });
        if (response.error || !response.data) {
            return undefined;
        }

        return response.data;
    },
    getOrCreateActiveStudy: async (
        device_remote_copy_id: string,
    ): Promise<APIJSONResponse<'POST', '/api/mobile/active_study'> | undefined> => {
        const response = await API.client.POST('/api/mobile/active_study', {
            body: {
                device_id: device_remote_copy_id,
            },
        });
        if (response.error || !response.data) {
            return undefined;
        }
        return response.data;
    },
};

API.client.use(APIMiddleware);
