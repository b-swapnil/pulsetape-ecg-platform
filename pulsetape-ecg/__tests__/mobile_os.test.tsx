import { Platform } from '@/common/isomorphic';
import { errorState, mobileDeviceState } from '@/store';
import { renderSubPageInShell, waitForInit } from '@/testUtils';
import { beforeEach, describe, expect, test } from '@jest/globals';
import { screen } from '@testing-library/react-native';
import { assert, pick } from 'es-toolkit';

describe('Mobile OS handling', () => {
    beforeEach(async () => {
        Platform.Version = '18.4';
    });

    test('Checks minimum system requirements (rejects) | <REQ: REQ-2-6>', async () => {
        Platform.Version = '15.0';

        const { assertCurrentPathIs } = await renderSubPageInShell({
            initialPage: '/',
            additionalPages: ['/errors/AnyError'],
        });
        await waitForInit();

        expect(mobileDeviceState.systemInfo?.Platform).toMatchObject({
            OS: 'ios',
            Version: '15.0',
        });
        expect(errorState.activeErrors.incompatibleMobileOS?.id).toBeDefined();
        // We should have been auto-redirected to the error page
        assertCurrentPathIs('/errors/AnyError');
        const errorTitle = await screen.findByTestId('ErrorContent__title');
        expect(errorTitle).toBeVisible();
        expect(errorTitle).toHaveTextContent(/Incompatible Mobile OS/);
    });

    test('Checks minimum system requirements (passes) | <REQ: REQ-2-6>', async () => {
        const { assertCurrentPathIs } = await renderSubPageInShell({
            initialPage: '/',
            additionalPages: ['/errors/AnyError'],
        });
        await waitForInit();

        assert(!!mobileDeviceState.systemInfo?.Platform, 'Platform is not populated in state');
        expect(pick(mobileDeviceState.systemInfo.Platform, ['OS', 'Version'])).toMatchObject({
            OS: 'ios',
            Version: '18.4',
        });
        expect(errorState.activeErrors.incompatibleMobileOS?.id).toBeUndefined();
        assertCurrentPathIs('/');
    });
});
