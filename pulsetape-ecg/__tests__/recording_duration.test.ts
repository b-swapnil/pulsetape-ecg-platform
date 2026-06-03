import { deviceTable } from '@/db/schema';
import { drizzleDb, getOrCreateDeviceRegistration } from '@/store';
import { hasRecordingReachedConfiguredDuration } from '@/tasks';
import { beforeEach, describe, expect, test } from '@jest/globals';
import { eq } from 'drizzle-orm';
import { assert } from 'es-toolkit';
import { createSimulatedTestEnvironment, SimulatedTestEnv } from '../testUtils';

let mockEnv: SimulatedTestEnv;

beforeEach(async () => {
    mockEnv = await createSimulatedTestEnvironment({ preConnectDevice: true });
});

describe('recording duration behavior', () => {
    test('stores configured recording duration from backend at device registration', async () => {
        assert(mockEnv.deviceRecord, 'Device record must exist');

        await getOrCreateDeviceRegistration({
            deviceRecord: mockEnv.deviceRecord,
        });

        const updatedDevice = await drizzleDb.query.deviceTable.findFirst({
            where: eq(deviceTable.id, mockEnv.deviceRecord.id),
        });
        assert(updatedDevice, 'Updated device should exist');
        expect(updatedDevice.configuredSessionDurationInHours).toBe(14 * 24 * 60);
    });

    test('detects when configured recording duration has elapsed', () => {
        const nowMs = new Date('2026-01-15T00:00:00.000Z').getTime();
        const startedAt = new Date('2026-01-01T00:00:00.000Z');

        expect(
            hasRecordingReachedConfiguredDuration({
                startedAt,
                configuredDurationInMinutes: 14 * 24 * 60,
                nowMs,
            }),
        ).toBe(true);
        expect(
            hasRecordingReachedConfiguredDuration({
                startedAt,
                configuredDurationInMinutes: 15 * 24 * 60,
                nowMs,
            }),
        ).toBe(false);
    });
});
