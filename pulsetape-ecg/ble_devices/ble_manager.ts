/* eslint-disable @typescript-eslint/no-require-imports */
import { IS_DEV } from '@/common/isomorphic';
import { BLELogger } from '@/common/logging';
import { globalFlags } from '@/store';
import { BlePlxLogLevels } from '@/types';
import type { BleManager } from 'react-native-ble-plx';
import { getMockDevice, MockBleEManager } from './simulator';

export const constructBleManagerInstance = async (restoreStateIdentifier: string): Promise<BleManager> => {
    if (globalFlags.useEmbeddedSimulator) {
        BLELogger.info('BLE Manager = SIMULATOR');
        return new MockBleEManager({
            initialDeviceList: [
                // Nearest device, by RSSI
                getMockDevice({
                    forceAsNewDevice: true,
                    deviceConfig: {
                        deviceName: 'PT-hmd-<SIM>-<NEAR>',
                        initialRssi: -80,
                    },
                }),
                // Valid match, but further away (by RSSI)
                getMockDevice({
                    forceAsNewDevice: true,
                    deviceConfig: {
                        deviceName: 'PT-hmd-<SIM>-<FAR>',
                        initialRssi: -90,
                    },
                }),
            ],
        }) as unknown as BleManager;
    }

    BLELogger.info('BLE Manager = REAL DEVICE');
    const managerConstructor = require('react-native-ble-plx').BleManager as typeof BleManager;
    const manager = new managerConstructor({
        restoreStateIdentifier,
        restoreStateFunction: (restoredState) => {
            if (restoredState == null) {
                // First construction
            } else {
                // BleManager was restored. Check `restoredState.connectedPeripherals` property.
                BLELogger.info(`BLE Restored! Peripherals: ${restoredState.connectedPeripherals.join(', ')}`);
            }
        },
    });
    if (IS_DEV) {
        BLELogger.warn('Increasing ble manager log level');
        manager.setLogLevel(BlePlxLogLevels.Verbose);
    }
    return manager;
};
