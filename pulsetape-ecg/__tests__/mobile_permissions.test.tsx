import { MockBleEManager } from '@/ble_devices';
import { ERROR_MAPPINGS } from '@/errors';
import { bleState, internetState } from '@/store';
import { runSystemChecks } from '@/tasks';
import { createSimulatedTestEnvironment, renderSubPageInShell, waitForInit } from '@/testUtils';
import { BlePlxStateValues } from '@/types';
import * as utils from '@/utils/misc';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act } from '@testing-library/react-native';
import { assert } from 'es-toolkit';
import * as Network from 'expo-network';
import ReactNativePermissions from 'react-native-permissions';

let mockShowNotifications: jest.SpiedFunction<(typeof utils)['showNotification']>;

beforeEach(async () => {
    await createSimulatedTestEnvironment({
        preConnectDevice: true,
    });
    mockShowNotifications = jest.spyOn(utils, 'showNotification');
});

describe('Checks various permissions granted or denied by the mobile OS', () => {
    test('Checks hardware permissions appropriately | <REQ: REQ-2-3>', async () => {
        const { assertErrorState } = await renderSubPageInShell({
            initialPage: '/prepped/dashboard',
            additionalPages: ['/errors/AnyError'],
        });
        await waitForInit();

        assert(bleState.manager !== null, 'BLE manager not instantiated');
        await assertErrorState('none');

        act(() => {
            (bleState.manager as unknown as MockBleEManager).setMockState(BlePlxStateValues.Unauthorized);
        });
        await assertErrorState(ERROR_MAPPINGS.bluetoothRadioIssue);
    });

    test('Detects if the BLE radio has been disabled | <REQ: REQ-2-4>', async () => {
        const { assertErrorState } = await renderSubPageInShell({
            initialPage: '/prepped/dashboard',
            additionalPages: ['/errors/AnyError'],
        });
        await waitForInit();

        assert(bleState.manager !== null, 'BLE manager not instantiated');
        await assertErrorState('none');

        act(() => {
            (bleState.manager as unknown as MockBleEManager).setMockState(BlePlxStateValues.PoweredOff);
        });
        await assertErrorState(ERROR_MAPPINGS.bluetoothRadioIssue);

        // User should be able to auto-dismiss error by turning radio back on
        act(() => {
            (bleState.manager as unknown as MockBleEManager).setMockState(BlePlxStateValues.PoweredOn);
        });
        await assertErrorState('none');
    });

    test('Checks active Bluetooth permissions | <REQ: REQ-3-6>', async () => {
        const { assertErrorState } = await renderSubPageInShell({
            initialPage: '/prepped/dashboard',
            additionalPages: ['/errors/AnyError'],
        });
        await waitForInit();
        await assertErrorState('none');

        const checkPermissionMock = jest.spyOn(ReactNativePermissions, 'check');
        const requestPermissionMock = jest.spyOn(ReactNativePermissions, 'request');
        checkPermissionMock.mockReturnValueOnce(Promise.resolve('denied'));
        // Also deny the automated re-request
        requestPermissionMock.mockReturnValueOnce(Promise.resolve('denied'));

        await act(() => runSystemChecks());
        expect(checkPermissionMock).toHaveBeenCalledWith('ios.permission.BLUETOOTH');
        expect(requestPermissionMock).toHaveBeenCalledWith('ios.permission.BLUETOOTH');
        await assertErrorState(ERROR_MAPPINGS.permissionsIssue);
        const requestCallCount = requestPermissionMock.mock.calls.length;

        // Grant access
        checkPermissionMock.mockReturnValueOnce(Promise.resolve('granted'));
        await act(() => runSystemChecks());
        expect(checkPermissionMock).toHaveBeenCalledWith('ios.permission.BLUETOOTH');
        // Since permission was granted, no NEW re-request should be issued
        expect(requestPermissionMock).toHaveBeenCalledTimes(requestCallCount);
        await assertErrorState('none');
    });

    test('Checks for prolonged network connectivity issues | <REQ: REQ-3-7>', async () => {
        const mockGetNetworkStateAsync = jest.spyOn(Network, 'getNetworkStateAsync');
        const { assertErrorState } = await renderSubPageInShell({
            initialPage: '/prepped/dashboard',
            additionalPages: ['/errors/AnyError'],
        });
        await waitForInit();
        await assertErrorState('none');

        // Disable internet and run checks
        mockGetNetworkStateAsync.mockReturnValue(
            Promise.resolve({
                type: Network.NetworkStateType.WIFI,
                isConnected: false,
                isInternetReachable: false,
            }),
        );
        await act(() => runSystemChecks());
        expect(mockGetNetworkStateAsync).toHaveBeenCalled();
        // We should now have an internet error flag set, but no notification shown yet
        await assertErrorState(ERROR_MAPPINGS.internetIssue);

        // Mock a long time having passed, without ever reconnecting to internet
        const twoHours = 1000 * 60 * 60 * 2;
        internetState.lastTimeHadInternetMs = Date.now() - twoHours;

        // Re-run checks, which this time should trigger a notification in addition
        // to leaving the internet issue flag set
        await act(() => runSystemChecks());
        await assertErrorState(ERROR_MAPPINGS.internetIssue);
        expect(mockShowNotifications).toHaveBeenCalledTimes(1);

        // Re-enable internet (remove mock), re-check, and verify that error is cleared
        mockGetNetworkStateAsync.mockRestore();
        await act(() => runSystemChecks());
        await assertErrorState('none');
        expect(mockShowNotifications).toHaveBeenCalledTimes(1);
    });

    test('Checks if (non-Bluetooth) permissions have been revoked | <REQ: REQ-3-15>', async () => {
        // Currently, notifications is the only other non-standard permission that we require
        const { assertErrorState } = await renderSubPageInShell({
            initialPage: '/prepped/dashboard',
            additionalPages: ['/errors/AnyError'],
        });
        await waitForInit();
        await assertErrorState('none');
        // Simulate a user revoking the notification permissions
        const checkNotificationsPermissionsMock = jest
            .spyOn(ReactNativePermissions, 'checkNotifications')
            .mockReturnValueOnce(
                Promise.resolve({
                    status: 'denied',
                    settings: {},
                }),
            );
        jest.spyOn(ReactNativePermissions, 'requestNotifications').mockReturnValueOnce(
            Promise.resolve({
                status: 'denied',
                settings: {},
            }),
        );
        // Trigger a re-check of permissions
        await act(() => runSystemChecks());
        expect(checkNotificationsPermissionsMock).toHaveBeenCalled();
        await assertErrorState(ERROR_MAPPINGS.permissionsIssue);

        // Simulate user re-granting permissions
        checkNotificationsPermissionsMock.mockReturnValueOnce(
            Promise.resolve({
                status: 'granted',
                settings: {},
            }),
        );
        // Trigger a re-check of permissions
        await act(() => runSystemChecks());
        await assertErrorState('none');
    });
});
