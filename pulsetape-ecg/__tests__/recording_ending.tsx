import { bleState, userState } from '@/store';
import { attemptEffectsRun, createSimulatedTestEnvironment, renderSubPageInShell, useMockRouter } from '@/testUtils';
import type { BackendModels } from '@/types';
import { describe, expect, jest, test } from '@jest/globals';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { assert } from 'es-toolkit';
import { type Href } from 'expo-router';

const UPLOAD_HOLD_PAGE = '/prepped/end_recording/upload_hold_page' satisfies Href;

describe('Implements an appropriate guided workflow for ending a recording and stopping use', () => {
    test('Requires confirmation and clinic code to stop recording | <REQ: REQ-4-3, REQ-4-4>', async () => {
        await createSimulatedTestEnvironment({
            preConnectDevice: true,
        });
        const { appShell } = await renderSubPageInShell({
            initialPage: '/prepped/end_recording/user_initiated',
            additionalPages: [
                {
                    id: '/prepped/end_recording/upload_hold_page',
                    content: () => <></>,
                },
            ],
        });

        // Make sure no clinic code is set, for purpose of exercising check
        act(() => {
            userState.server!.clinics = [];
        });

        // Make sure text that says you must set a clinic code is present, and the
        // primary confirm buttons is _not_ present
        expect(screen.getByTestId('EndRecording__NoClinicCode')).toBeTruthy();
        expect(screen.queryByTestId('EndRecording__PrimaryConfirmButton')).toBeNull();

        // Set clinic code, and then check that inverse of previous checks are true
        act(() => {
            userState.server!.clinics.push({} as any);
        });

        expect(screen.queryByTestId('EndRecording__NoClinicCode')).toBeNull();
        expect(screen.getByTestId('EndRecording__PrimaryConfirmButton')).toBeTruthy();

        // Make sure "This action is irreversible" is present in the layout
        expect(
            screen.getByText('This action is irreversible. Are you sure you want to stop the recording?'),
        ).toBeTruthy();

        // Press the primary confirm button and then verify the secondary modal pops up
        const primaryConfirmButton = await screen.findByTestId('EndRecording__PrimaryConfirmButton');
        fireEvent.press(primaryConfirmButton);

        await screen.findByText('Are you sure?', {}, { timeout: 2000 });
        await screen.findByText('Stop Recording Anyways');

        // Press the secondary confirmation, and verify that the user gets navigated to the upload hold page
        const secondaryConfirmButton = screen.getByText('Stop Recording Anyways');
        fireEvent.press(secondaryConfirmButton);

        await waitFor(() => {
            expect(appShell.getPathname()).toBe(UPLOAD_HOLD_PAGE);
        });
    });

    test(
        'Sends power-off command to device firmware on recording completion | <REQ: REQ-4-6>',
        async () => {
            const { mockRouter, disposeMockRouter } = useMockRouter();
            await createSimulatedTestEnvironment({
                preConnectDevice: true,
            });
            assert(!!bleState.hmd, 'Need mock HMD to test with');
            const mockWriteSetting = jest.spyOn(bleState.hmd.wrappedDevice.utils, 'writeSetting');
            await renderSubPageInShell({
                initialPage: '/prepped/end_recording/upload_completed_page',
                additionalPages: [
                    {
                        id: '/prepped/end_recording/dispose_instructions',
                        content: () => <></>,
                    },
                ],
            });
            await screen.findByTestId('UploadCompleted__PrimaryText');
            await screen.findByText(/Please wait/);
            await attemptEffectsRun();
            await waitFor(
                () => {
                    console.log({ mockWriteSetting });
                    expect(mockWriteSetting).toHaveBeenCalledWith('OPERATING_STATE', { state: 1 });
                },
                { timeout: 6000 },
            );
            await attemptEffectsRun();
            await waitFor(
                () => {
                    expect(mockRouter.replace).toHaveBeenCalled();
                },
                { timeout: 3000 },
            );
            disposeMockRouter();
        },
        1000 * 20,
    );
});
