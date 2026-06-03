import { DeviceUtils } from '@/ble_devices/device_wrapper';
import { liveDataStreamUsageTable } from '@/db/schema';
import { drizzleDb, liveDataStreamState } from '@/store';
import * as tasks from '@/tasks';
import { beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { assert, delay } from 'es-toolkit';
import { View } from 'react-native';
import { createSimulatedTestEnvironment, renderSubPageInShell, SimulatedTestEnv, waitForInit } from '../testUtils';

const mock_GLOBALS = {
    RN: {
        View,
    },
    jest,
};

let mockEnv: SimulatedTestEnv;
let mockRunLiveDataStream: jest.SpiedFunction<(typeof tasks)['runLiveDataStream']>;

beforeAll(() => {
    jest.mock<typeof import('@components/WaveFormRendering')>('@components/WaveFormRendering', () => {
        const { View } = mock_GLOBALS.RN;
        const originalModule = mock_GLOBALS.jest.requireActual(
            '@components/WaveFormRendering',
        ) as typeof import('@components/WaveFormRendering');
        return {
            __esModule: true,
            ...originalModule,
            WaveFormRenderer: () => <View />,
        };
    });
});

beforeEach(async () => {
    mockEnv = await createSimulatedTestEnvironment({
        preConnectDevice: true,
    });
    mockRunLiveDataStream = jest.spyOn(tasks, 'runLiveDataStream');
    mockRunLiveDataStream.mockImplementation(async () => {
        const now = new Date();
        console.log('running MOCK runLiveDataStream');
        liveDataStreamState.currentlyStreaming = true;
        await delay(200);
        await drizzleDb
            .insert(liveDataStreamUsageTable)
            .values({
                user_initiated: true,
                device: mockEnv.deviceRecord!.id,
                started_at: now,
                max_duration_seconds: -1,
            })
            .returning();
        liveDataStreamState.currentlyStreaming = false;
        console.log('finished MOCK runLiveDataStream');
    });
});

const runLiveDataStreamUX = async () => {
    const runButtonSelector = 'Dashboard__RefreshButton__Enabled';
    const runButton = await screen.findByTestId(runButtonSelector);
    fireEvent.press(runButton);
    // Icon is not rendered while streaming
    await waitFor(() => {
        expect(screen.queryByTestId('Dashboard__RefreshButton__Icon')).toBeFalsy();
    });
    const reRunButton = screen.queryByTestId(runButtonSelector);
    return { canReRun: !!reRunButton };
};

describe('Optimizes HMD battery life', () => {
    test('Rate limits the use of live data stream | <REQ: REQ-3-14>', async () => {
        await renderSubPageInShell({
            initialPage: '/prepped/dashboard',
        });
        await waitForInit();

        // There should be zero user-initiated live-data usage at this point
        assert(!!mockEnv.deviceRecord, 'Missing device record');
        let liveDataUsage = await DeviceUtils.getLiveDataUsage(mockEnv.deviceRecord);
        expect(liveDataUsage.counts.user.lastHour).toBe(0);
        expect(liveDataUsage.userUsageRateLimitHit.limitHit).toBe(false);

        await runLiveDataStreamUX();
        liveDataUsage = await DeviceUtils.getLiveDataUsage(mockEnv.deviceRecord);
        expect(liveDataUsage.counts.user.lastHour).toBe(1);
        expect(liveDataUsage.userUsageRateLimitHit.limitHit).toBe(false);

        // Run 9 times
        for (let i = 0; i < 9; i++) {
            await runLiveDataStreamUX();
        }

        liveDataUsage = await DeviceUtils.getLiveDataUsage(mockEnv.deviceRecord);
        expect(liveDataUsage.counts.user.lastHour).toBe(10);
        expect(liveDataUsage.counts.user.today).toBe(10);
        expect(liveDataUsage.userUsageRateLimitHit.limitHit).toBe(true);
    });
});
