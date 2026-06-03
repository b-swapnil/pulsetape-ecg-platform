export const PrimaryServiceUUID = '3ff23ab1-72e8-434d-af89-4587a94a9b4b';
export const PrimaryCharUUID = '00004f41-0000-1000-8000-00805f9b34fb';

/**
 * Expected value for `source_dev`, when the DCD is the thing originating a packet
 */
export const DCD_SOURCE_DEV = 0xf;

// TODO
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const MAX_PAYLOAD_BYTES = 65536 - 4;

export * from './ble_spec-sensors';
export * from './ble_spec-settings';
export * from './ble_types';
export * from './ble_utils';
