import {
    ExpoDevice,
    ExpoNotifications,
    ExpoNotificationsNamespace,
    getWorkerId,
    IS_DEV,
    IS_TEST,
    Platform,
} from '@/common/isomorphic';
import { bleState, errorState, KeyValueStore, KVStoreMappings, userState } from '@/store';
import { assert } from 'es-toolkit';
import { Href } from 'expo-router';

export const assertWithSpecificErrorType = <ErrorType extends Error>(
    condition: unknown,
    errorConstructor: new (message?: string) => ErrorType,
    message?: string,
) => {
    try {
        assert(condition, message ?? '');
    } catch (err: unknown) {
        throw new errorConstructor((err as Error).message);
    }
};

/**
 * Type utility to narrow from string to a specific route
 */
export const asRoute = <Route extends Href>(route: Route): Route => route;

/**
 * Mapping of routes by intended user workflow
 */
export class WorkflowRoutes {
    /**
     * User homepage / dashboard / vitals / etc.
     */
    public static dashboard = asRoute('/prepped/dashboard');

    public static get finishSetupOrGoToDashboard(): Href {
        if (bleState.hmd || bleState.deviceRecord) {
            // Do they need to acknowledge tips for use / IFU?
            if (!userState.initialOnboardingCompleted) {
                return '/pairing/step2_tips';
            }
            return WorkflowRoutes.dashboard;
        }

        // Flow from here on should be permissions check -> pairing
        return '/onboarding/adhoc_permissions_check';
    }

    /**
     * After login, where should the user be routed to automatically?
     */
    public static get postLogin(): Href {
        // Have they already completed the setup process and have a currently paired device?
        if (bleState.hmd || bleState.deviceRecord) {
            // Do they need to acknowledge tips for use / IFU?
            if (!userState.initialOnboardingCompleted) {
                return '/pairing/step2_tips';
            }
            return WorkflowRoutes.dashboard;
        }
        // Previously connected device?
        // TODO Check LastConnectedHMD
        // Attempt auto-reconnect
        // @TODO holding page

        return '/onboarding/adhoc_welcome_prep';
    }

    public static postLogout = asRoute('/login');

    /**
     * Probably the most important route logic; where to route after app launch and state loaded
     */
    public static get postLaunchInit(): Href {
        // Certain error modes should result in an immediate redirect to an error holding page
        if (errorState.activeErrors.initError || errorState.activeErrors.incompatibleMobileOS) {
            return '/errors/AnyError';
        }

        // Do we already know who the user is?
        if (userState.localDb) {
            // Are they logged out?
            if (!userState.loggedIn) {
                // Route directly to log in page
                return '/login';
            }

            return WorkflowRoutes.postLogin;
        }

        return '/';
    }
}

/**
 * Triggers an OS / system-level notification (UX outside of the app itself)
 *
 * @example
 * ```ts
 * showNotification({
 *     title: 'Error encountered!',
 *     interruptLevel: 'critical'
 * });
 * ```
 */
export const showNotification = (
    content: ExpoNotificationsNamespace.NotificationRequestInput['content'],
    delaySeconds = 1,
) =>
    ExpoNotifications.scheduleNotificationAsync({
        content,
        trigger: {
            type: ExpoNotifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
            seconds: delaySeconds,
        },
    });

/**
 * Returns what name string should be used as a device nickname / alias
 *
 * E.g., for use with the MobileProfile models / associating phone to user
 */
export const getMobileDeviceAlias = async (): Promise<string> => {
    let deviceAlias = ExpoDevice.deviceName || ExpoDevice.modelName || `${Platform.OS} - ${Platform.Version}`;
    if (IS_DEV || IS_TEST) {
        let uniqueIncrementingId = getWorkerId();
        if (IS_DEV) {
            uniqueIncrementingId = (await KeyValueStore.getValue(KVStoreMappings.DEVICE_ALIAS_DEV_VER)) || 0;
        }
        deviceAlias += ` [${IS_DEV ? 'dev' : 'test'}-${uniqueIncrementingId}]`;
    }
    return deviceAlias;
};

/**
 * Utility that returns true if the passed in path href matches (in practical terms),
 * the current global router path.
 *
 * Useful since strict comparison will often fail due to virtual segment paths
 */
export const getDoPathsMatch = (paths: Array<Href>) => {
    const cleanedPaths = paths.map((path) => (path as string).replace(/\(.*?\)/g, '').replace(/\/+/g, '/'));
    const pathToMatch = cleanedPaths[0];
    for (const path of cleanedPaths) {
        if (path !== pathToMatch) {
            return false;
        }
    }
    return true;
};
