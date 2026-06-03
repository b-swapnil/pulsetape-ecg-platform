import { MockDevice } from '@/ble_devices';
import { AppState } from '@/common/isomorphic';
import { ERROR_MAPPINGS } from '@/errors';
import { bleState, drizzleDb, userState } from '@/store';
import type { BackendModels } from '@/types';
import { WorkflowRoutes } from '@/utils/misc';
import { beforeEach, describe, expect, test } from '@jest/globals';
import { waitFor } from '@testing-library/react-native';
import { assert } from 'es-toolkit';
import * as BackgroundTask from 'expo-background-task';
import { act } from 'react';
import { assertErrorState, createSimulatedTestEnvironment, renderSubPageInShell, waitForInit } from '../testUtils';

let mockDevice: MockDevice;

beforeEach(async () => {
    const mockEnv = await createSimulatedTestEnvironment({
        preConnectDevice: true,
    });
    mockDevice = mockEnv.mockDevice;

    AppState.currentState = 'active';
});

describe('Handles unsolicited messages from HMD / firmware', () => {
    describe('handles fall events', () => {
        const getAllSymptoms = () => drizzleDb.query.symptomTrackerTable.findMany().execute();
        const triggerFall = () => {
            assert(!!bleState.hmd, 'Device not set');
            return bleState.hmd.wrappedDevice.utils.simulate('fall');
        };

        test('Creates un-acknowledged symptom on fall detection trigger | <REQ: REQ-3-11, REQ-3-12>', async () => {
            expect((await getAllSymptoms()).length).toEqual(0);

            await triggerFall();

            const symptoms = await getAllSymptoms();
            expect(symptoms.length).toEqual(1);
            expect(symptoms[0].symptom_type.list).toEqual(['FAINTING']);
            expect(symptoms[0].origin).toEqual('system');
            // Important: `null` is used as flag that user has not yet made determination (instead of false)
            expect(symptoms[0].patient_confirmed_validity).toEqual(null);
        });
    });

    describe('handles hmd connectivity changes', () => {
        test('provides a UX to the user to notify when an unexpected disconnect has occurred | <REQ: REQ-3-1, REQ-3-2>', async () => {
            const { appShell } = await renderSubPageInShell({
                initialPage: WorkflowRoutes.dashboard,
                additionalPages: ['/errors/AnyError'],
            });
            await waitForInit();
            act(() => {
                userState.server!.clinics.push({} as any);
            });
            await assertErrorState(appShell, 'none');

            await mockDevice.simulate.hmdInitiatedDisconnect();

            await assertErrorState(appShell, ERROR_MAPPINGS.hmdDisconnectIssue);
        });

        test('attempts an automated reconnect to the disconnected device | <REQ: REQ-3-8>', async () => {
            await renderSubPageInShell({ initialPage: '/prepped/symptoms/symptom_list' });
            await waitForInit();
            expect(await mockDevice.isConnected()).toBe(true);
            expect(bleState.hmd?.bleDevice.id).toEqual(mockDevice.id);

            // Mock sudden (non-user-initiated) disconnect
            await act(async () => {
                await mockDevice.simulate.hmdInitiatedDisconnect();
            });

            await waitFor(async () => {
                const updatedConnectionState = await mockDevice.isConnected();
                expect(updatedConnectionState).toBe(false);
            });

            // Run background task that tries to reconnect
            // (this should work even if the app is backgrounded)
            act(() => (AppState.currentState = 'background'));
            await act(async () => {
                await BackgroundTask.triggerTaskWorkerForTestingAsync();
            });

            await waitFor(
                async () => {
                    expect(await mockDevice.isConnected()).toBe(true);
                },
                { timeout: 2000 },
            );
            expect(bleState.hmd?.bleDevice.id).toEqual(mockDevice.id);
        });
    });
});
