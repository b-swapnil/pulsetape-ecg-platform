import { IS_DEV, IS_JEST, IS_SIM, IS_TEST } from '@/common/isomorphic';
import { BUILD_INFO, PUBLIC_BACKEND_API_BASE_URL } from '@/constants';
import {
    appState,
    backgroundTaskState,
    bleState,
    dialogState,
    errorState,
    globalFlags,
    globalTasksState,
    initState,
    interactivePairingState,
    internetState,
    KeyValueStore,
    KeyValueStoreMappingsToType,
    KVStoreMappings,
    mobileDeviceState,
    permissionsState,
    recordingState,
    userState,
} from '@/store';
import { useSignals } from '@/utils/signalsRuntime';
import { omit, pickBy } from 'es-toolkit';
import { ScrollView, Text } from 'react-native';
import { stringify } from 'telejson';
import { UnionToIntersection } from 'type-fest';

export const getCombinedState = () => ({
    // Constants first
    BUILD_INFO,
    CONSTANTS: {
        IS_DEV,
        IS_SIM,
        IS_JEST,
        IS_TEST,
        PUBLIC_BACKEND_API_BASE_URL,
    },
    // Then dynamic state
    appState,
    userState,
    bleState,
    interactivePairingState,
    permissionsState,
    initState,
    backgroundTaskState,
    globalTasksState,
    globalFlags,
    dialogState,
    internetState,
    mobileDeviceState,
    recordingState,
    errorState,
});

export const getCombinedKeyValueStore = async (): Promise<KeyValueStoreMappingsToType> => {
    const extractedValues = {
        BLE_RESTORATION_KEY_VERSIONING_INT: null,
        DEV_OVERRIDE_BACKEND_API_BASE_URL: null,
        DEV_USE_EMBEDDED_SIM: null,
        DEVICE_ALIAS_DEV_VER: null,
        INITIAL_LEGAL_DISCLAIMER_ACK: null,
        INITIAL_TIPS_ACK: null,
        INSTALLED_BUILD_STRING: null,
        MOBILE_PROFILE: null,
        TEMP_DEV_VALUE: null,
        USERS_UNIQUE_PRIVATE_DB_KEY: null,
    } satisfies KeyValueStoreMappingsToType;
    await Promise.all(
        Object.values(KVStoreMappings).map(async (kvm) => {
            let value = null;
            try {
                value = await KeyValueStore.getValue(kvm, 'sqlite');
            } catch {}
            extractedValues[kvm.storageKey as keyof typeof extractedValues] = value;
        }),
    );
    return extractedValues;
};

export const getCombinedStateWithConfig = async () => {
    const combinedState = getCombinedState();
    const keyValueStore = await getCombinedKeyValueStore();
    return {
        ...combinedState,
        keyValueStore,
    };
};

export type CombinedState =
    | ReturnType<typeof getCombinedState>
    | Awaited<ReturnType<typeof getCombinedStateWithConfig>>;

export const stringifyState = (combinedState: Partial<CombinedState>) => {
    const keys = Object.keys(combinedState) as (keyof typeof combinedState)[];
    type StateSectionSubKey = keyof UnionToIntersection<CombinedState[keyof CombinedState]>;

    const simplifiedState: Record<string, any> = {};
    for (const key of keys) {
        const stateObj = combinedState[key];
        if (!stateObj) {
            continue;
        }
        // This has a lot of recursive (expensive) state
        if (key === 'bleState') {
            const bleStateObj = combinedState.bleState;
            simplifiedState[key] = {
                ...stateObj,
                _manager: bleStateObj?._manager ? '<BleManager>' : undefined,
                manager: bleStateObj?.manager ? '<BleManager>' : undefined,
                deviceRecord:
                    bleStateObj?.deviceRecord && omit(bleStateObj.deviceRecord, ['auth_2_stored_hash', 'deviceIdRaw']),
                hmd: {
                    deviceIdHexStr: bleStateObj?.hmd?.deviceIdHexStr,
                },
            };
        } else {
            simplifiedState[key] = pickBy(stateObj, (v, _stateKey) => {
                const stateKey = _stateKey as StateSectionSubKey;
                if (['setTxInactive', 'setRxInactive'].includes(stateKey)) {
                    return false;
                }
                return !stateKey.startsWith('$');
            });
        }
    }
    try {
        return stringify(simplifiedState, {
            space: 2,
            maxDepth: 6,
        });
    } catch (e) {
        console.error(e);
        return `Could not stringify due to error at ${(e as any).path}`;
    }
};

export default function Tab() {
    useSignals();
    const combinedState = getCombinedState();

    return (
        <ScrollView className="size-full flex flex-col gap-20">
            <Text>{stringifyState(combinedState)}</Text>
        </ScrollView>
    );
}
