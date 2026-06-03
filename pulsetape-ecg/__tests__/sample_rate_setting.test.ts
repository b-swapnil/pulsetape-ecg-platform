import { SENSORS } from '@/common/ble_spec';
import type { SensorType } from '@/common/ble_spec/ble_types';
import { bleState } from '@/store';
import { beforeEach, describe, expect, test } from '@jest/globals';
import { waitFor } from '@testing-library/react-native';
import { assert } from 'es-toolkit';
import { createSimulatedTestEnvironment } from '../testUtils';

beforeEach(async () => {
    await createSimulatedTestEnvironment({ preConnectDevice: true });
});

describe('readSampleRateSetting', () => {
    const getDeviceUtils = () => {
        assert(!!bleState.hmd, 'Device not connected');
        return bleState.hmd.wrappedDevice.utils;
    };

    test('returns the correct sample rate for a specific sensor, even if packets arrive in non-numeric order', async () => {
        const utils = getDeviceUtils();

        // The emulator shuffles the order of sensor rate packets, so we can't
        // predict which arrives first. readSampleRateSetting should wait until
        // the target sensor's packet arrives before resolving.
        const ecgRate = await utils.readSampleRateSetting(SENSORS.ECG.type);

        expect(ecgRate.sensor_type).toEqual(SENSORS.ECG.type);
        expect(ecgRate.sensor_id).toEqual(SENSORS.ECG.id);
        expect(ecgRate.sample_rate).toBeGreaterThan(0);
    });

    test('returns the correct sample rate when requesting a non-ECG sensor', async () => {
        const utils = getDeviceUtils();

        const accelRate = await utils.readSampleRateSetting(SENSORS.ACCELEROMETER.type);

        expect(accelRate.sensor_type).toEqual(SENSORS.ACCELEROMETER.type);
        expect(accelRate.sensor_id).toEqual(SENSORS.ACCELEROMETER.id);
        expect(accelRate.sample_rate).toBeGreaterThan(0);
    });

    test('caches all sensor sample rates in state, not just the requested one', async () => {
        const utils = getDeviceUtils();

        // Request ECG — but accelerometer packet should also get cached
        await utils.readSampleRateSetting(SENSORS.ECG.type);

        let cachedRates = utils.state.SETTINGS.SAMPLE_RATE;
        expect(cachedRates).toBeDefined();

        // Both sensors should be cached, since the emulator sends packets for both
        await waitFor(
            () => {
                cachedRates = utils.state.SETTINGS.SAMPLE_RATE;
                const ecgCached = cachedRates?.[SENSORS.ECG.type as SensorType];
                const accelCached = cachedRates?.[SENSORS.ACCELEROMETER.type as SensorType];

                expect(ecgCached).toBeDefined();
                expect(ecgCached?.sensor_type).toEqual(SENSORS.ECG.type);

                expect(accelCached).toBeDefined();
                expect(accelCached?.sensor_type).toEqual(SENSORS.ACCELEROMETER.type);
            },
            { timeout: 2000 },
        );
    });

    test('returns different sample rates for different sensors', async () => {
        const utils = getDeviceUtils();

        const ecgRate = await utils.readSampleRateSetting(SENSORS.ECG.type);
        const accelRate = await utils.readSampleRateSetting(SENSORS.ACCELEROMETER.type);

        // ECG and accelerometer should have different sensor types
        expect(ecgRate.sensor_type).not.toEqual(accelRate.sensor_type);
        // Both should have valid sample rates
        expect(ecgRate.sample_rate).toBeGreaterThan(0);
        expect(accelRate.sample_rate).toBeGreaterThan(0);
    });
});
