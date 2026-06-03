import { KeyValueStore, KVStoreMappings } from '@/store';
import { createSimulatedTestEnvironment, renderSubPageInShell, waitForInit } from '@/testUtils';
import { describe, expect, test } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';

describe('Device setup', () => {
    test('Initial legal disclaimer shown', async () => {
        expect(await KeyValueStore.getValue(KVStoreMappings.INITIAL_LEGAL_DISCLAIMER_ACK)).toBeFalsy();
        await renderSubPageInShell({ initialPage: '/onboarding/adhoc_welcome_prep', autoAcceptTOS: false });
        await waitForInit();
        const legalDisclaimerModal = await screen.findByTestId('GlobalPopupModal');
        expect(legalDisclaimerModal).toBeVisible();
        expect(legalDisclaimerModal).toHaveTextContent(/experiencing a medical emergency/);
    });

    test.skip('Checks for invalid / incompatible firmware version | <REQ: REQ-2-5>', async () => {
        //
    });

    test.skip('Handles multiple unpaired devices during setup | <REQ: REQ-9-9>', async () => {
        //
    });

    // Marking this as a skip until IFU setup steps are finalized
    test.skip('Checks for premature battery discharge of device | <REQ: REQ-2-7, REQ-3-9>', async () => {
        const { mockDevice } = await createSimulatedTestEnvironment({
            preConnectDevice: false,
        });

        // Set up mock device with low battery level (below threshold)
        mockDevice.simulate.lowBattery();

        renderSubPageInShell({ initialPage: '/pairing/step1_primary' });
        await waitForInit();

        // Progress through unboxing step
        const unboxedButton = await screen.findByText("I've Unboxed It");
        fireEvent.press(unboxedButton);

        // Progress through power button step, after which device should auto-connect
        const turnedOnButton = await screen.findByText("I've Turned It On");
        fireEvent.press(turnedOnButton);

        // Confirm device LED pattern when prompted
        await waitFor(() => screen.getByText('Please confirm that your device is flashing a blue-green pattern'), {
            timeout: 10000,
        });

        const confirmLedButton = await screen.findByText('Yes!');
        fireEvent.press(confirmLedButton);

        // Wait for device checks to complete and battery error to appear
        await waitFor(() => screen.getByText('Insufficient Battery Level Detected'), { timeout: 15000 });

        // Assert that the contact support button is present
        const contactSupportButton = await screen.findByText('Contact Support');
        expect(contactSupportButton).toBeVisible();

        // Verify no continue button is present (flow should be blocked)
        expect(screen.queryByText('Continue')).toBeNull();
    });
});
