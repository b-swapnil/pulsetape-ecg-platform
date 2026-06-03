export const ORDERED_ERROR_IDS = [
    'initError',
    'incompatibleMobileOS',
    'UnexpectedError',
    'permissionsIssue',
    'bluetoothRadioIssue',
    'hmdDisconnectIssue',
    'hmdBatteryDepleted',
    'bluetoothSignalIssue',
    'mobileDeviceBatteryRestrictedIssue',
    'internetIssue',
] as const;
export type ErrorID = (typeof ORDERED_ERROR_IDS)[number];
export type KnownErrorID = Exclude<ErrorID, 'UnexpectedError'>;

export type ErrorMetaMapping<_ErrorID extends ErrorID> = {
    id: _ErrorID;
    /**
     * Short string
     *
     * @example "PulseTape Disconnected"
     */
    notificationTitle: string;
};

export const ERROR_MAPPINGS = {
    initError: {
        id: 'initError',
        notificationTitle: 'Something Went Wrong',
    },
    internetIssue: {
        id: 'internetIssue',
        notificationTitle: 'No Internet',
    },
    permissionsIssue: {
        id: 'permissionsIssue',
        notificationTitle: 'Missing Permissions',
    },
    bluetoothRadioIssue: {
        id: 'bluetoothRadioIssue',
        notificationTitle: 'Bluetooth Issue',
    },
    bluetoothSignalIssue: {
        id: 'bluetoothSignalIssue',
        notificationTitle: 'Weak HMD Signal',
    },
    hmdDisconnectIssue: {
        id: 'hmdDisconnectIssue',
        notificationTitle: 'PulseTape Disconnected',
    },
    hmdBatteryDepleted: {
        id: 'hmdBatteryDepleted',
        notificationTitle: 'PulseTape Battery Depleted',
    },
    mobileDeviceBatteryRestrictedIssue: {
        id: 'mobileDeviceBatteryRestrictedIssue',
        notificationTitle: 'Power Restricted',
    },
    incompatibleMobileOS: {
        id: 'incompatibleMobileOS',
        notificationTitle: 'Incompatible Mobile OS',
    },
} satisfies {
    [key in KnownErrorID]: ErrorMetaMapping<key>;
};
export type ErrorMapping = (typeof ERROR_MAPPINGS)[KnownErrorID];
