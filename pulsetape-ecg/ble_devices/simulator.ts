import { parsePacketWrapper, PrimaryCharUUID, PrimaryServiceUUID, type ParsedData } from '@/common/ble_spec';
import { IS_DEV, IS_TEST, Platform, quickBase64 } from '@/common/isomorphic';
import { BLELogger } from '@/common/logging';
import { PeripheralManagerBase, type PeripheralManagerConfig } from '@/emulator/peripheral';
import { BLECharacteristic, BlePlxStateValue, BlePlxStateValues, NotImplementedError } from '@/types';
import { base64ToDataView } from '@/utils/buffers';
import { Logger } from '@logtape/logtape';
import { delay, Mutex, shuffle } from 'es-toolkit';
import { uniqueId } from 'es-toolkit/compat';
import type {
    Base64,
    BleError,
    BleManager,
    Characteristic,
    CharacteristicSubscriptionType,
    ConnectionOptions,
    Descriptor,
    Device,
    DeviceId,
    ScanOptions,
    Service,
    State,
    Subscription,
    TransactionId,
    UUID,
} from 'react-native-ble-plx';
import hex_md5 from 'react-native-uuid/dist/md5';
import { SetOptional, SetRequired } from 'type-fest';

let globalPacketCounter = 0;

const LOCKS = {
    connectingInProgress: new Mutex(),
};

export type MockDeviceConfig = SetRequired<
    Partial<PeripheralManagerConfig>,
    'initialRssi' | 'deviceName' | 'deviceMAC'
>;

export class MockDevice
    extends PeripheralManagerBase
    implements
        SetOptional<
            Device,
            | 'manufacturerData'
            | 'rawScanRecord'
            | 'requestConnectionPriority'
            | 'txPowerLevel'
            | 'solicitedServiceUUIDs'
            | 'overflowServiceUUIDs'
            | 'readDescriptorForService'
            | 'writeDescriptorForService'
        >
{
    private servicesDiscovered = false;
    private _disconnectCallbacks: Map<string, (error: BleError | null, device: Device) => void> = new Map();
    id: string;
    name: string | null;
    localName: string | null;
    rssi: number | null;
    mtu: number;
    isConnectable: boolean | null = true;
    serviceData: { [uuid: string]: string } | null = {};
    serviceUUIDs: string[] | null = [];
    logger: Logger;
    constructor(peripheralManagerConfig: SetRequired<MockDeviceConfig, 'dataStreams'>) {
        super(peripheralManagerConfig, {});
        this.logger = BLELogger.getChild('Simulator');
        const { deviceMAC, deviceName, initialRssi } = peripheralManagerConfig;
        this.id = deviceMAC;
        this.name = deviceName;
        this.localName = deviceName;
        this.rssi = initialRssi;
        this.mtu = Platform.OS === 'ios' ? 256 : 23;

        // Start main loop
        this._main();
    }

    async readRSSI(transactionId?: TransactionId): Promise<Device> {
        if (!this.rssi) {
            return this.asNonMock;
        }
        // Randomly jitter RSSI value
        const jitter = shuffle([-1, 1])[0];
        this.rssi = Math.max(this.rssi + jitter, 0);
        return this.asNonMock;
    }

    async connect(options?: ConnectionOptions): Promise<Device> {
        await LOCKS.connectingInProgress.acquire();
        if (options?.requestMTU) {
            this.requestMTU(options.requestMTU);
        }
        await delay(1000);
        this._connectionState.value = true;
        LOCKS.connectingInProgress.release();
        return this.asNonMock;
    }

    async cancelConnection(): Promise<Device> {
        await this._handleDisconnectFlow('app');
        return this.asNonMock;
    }

    async services(): Promise<Service[]> {
        throw new NotImplementedError('services');
    }

    async characteristicsForService(serviceUUID: string): Promise<Characteristic[]> {
        if (serviceUUID !== PrimaryServiceUUID) {
            throw new NotImplementedError('characteristicsForService');
        }
        await delay(500);
        // The app isn't currently using this in any meaningful way, so this is fine for now
        return [];
    }

    monitorCharacteristicForService(
        serviceUUID: UUID,
        characteristicUUID: UUID,
        listener: (error: BleError | null, characteristic: Characteristic | null) => void,
        transactionId?: TransactionId,
        subscriptionType?: CharacteristicSubscriptionType,
    ): Subscription {
        if (serviceUUID !== PrimaryServiceUUID || characteristicUUID !== PrimaryCharUUID) {
            throw new Error('Invalid service ID / Char request');
        }

        return this._addNotifySubscription((data) => listener(null, this.wrapCharValue(data)));
    }

    async readCharacteristicForService(
        serviceUUID: UUID,
        characteristicUUID: UUID,
        transactionId?: TransactionId,
    ): Promise<Characteristic> {
        throw new NotImplementedError();
    }

    async writeCharacteristicWithResponseForService(
        serviceUUID: UUID,
        characteristicUUID: UUID,
        valueBase64: Base64,
        transactionId?: TransactionId,
    ): Promise<Characteristic> {
        throw new NotImplementedError('writeCharacteristicWithResponseForService');
    }

    async writeCharacteristicWithoutResponseForService(
        serviceUUID: UUID,
        characteristicUUID: UUID,
        valueBase64: Base64,
        transactionId?: TransactionId,
    ): Promise<Characteristic> {
        if (serviceUUID !== PrimaryServiceUUID || characteristicUUID !== PrimaryCharUUID) {
            throw new NotImplementedError('writeCharacteristicWithoutResponseForService');
        }
        try {
            const packet = parsePacketWrapper(base64ToDataView(valueBase64));
            this._handleParsedPacketWrapper(packet);
        } catch (err) {
            this.logger.error(err + '');
        } finally {
            return this._makeMockChar();
        }
    }

    async discoverAllServicesAndCharacteristics(transactionId?: TransactionId): Promise<Device> {
        if (!this.servicesDiscovered) {
            await delay(2000);
        }
        this.servicesDiscovered = true;
        return this.asNonMock;
    }

    async descriptorsForService(serviceUUID: UUID, characteristicUUID: UUID): Promise<Descriptor[]> {
        throw new NotImplementedError('descriptorsForService');
    }

    onDisconnected(listener: (error: BleError | null, device: Device) => void): Subscription {
        const listenerId = uniqueId();
        this._disconnectCallbacks.set(listenerId, listener);
        return {
            remove: () => {
                this._disconnectCallbacks.delete(listenerId);
            },
        };
    }

    /**
     * Turns a char value into a full char response
     */
    public wrapCharValue(data: string | DataView | null, config: Partial<BLECharacteristic> = {}): BLECharacteristic {
        let value: null | string = typeof data === 'string' ? data : null;
        if (data instanceof DataView) {
            // Transform to base64 encoded payload for BLE PLX
            value = quickBase64.fromByteArray(new Uint8Array(data.buffer));
        }
        return {
            ...config,
            id: ++globalPacketCounter,
            deviceID: this.id,
            serviceID: 1,
            serviceUUID: PrimaryServiceUUID,
            uuid: PrimaryCharUUID,
            value,
        } as BLECharacteristic;
    }

    public async requestMTU(mtu: number, transactionId?: TransactionId): Promise<Device> {
        if (Platform.OS === 'ios') {
            console.warn('MTU request not supported on iOS');
        } else {
            this.mtu = Math.max(256, mtu);
        }
        return this.asNonMock;
    }

    public async tearDown(): Promise<void> {
        await this.cancelConnection();
        await super.tearDown();
    }

    async _handleDisconnectFlow(initiator: 'device' | 'app') {
        await super._handleDisconnectFlow(initiator);
        if (initiator !== 'app') {
            // If we are simulating the HMD disconnecting because of reasons outside of
            // intentional disconnection, we should simulate the way that we will normally
            // get provided disconnect callbacks
            this._disconnectCallbacks.forEach((cb) => cb(null, this.asNonMock));
        }
        this._connectionState.value = false;
    }

    /**
     * Simple type-cast wrapper
     */
    get asNonMock() {
        return this as unknown as Device;
    }
}

let GLOBAL_MOCK_DEVICE_COUNTER = 0;
export type MockDeviceID = `mock_${number}`;
export const GLOBAL_BLE_MOCKS = {} as Record<MockDeviceID, MockDevice>;
export const getMockDevice = (config?: {
    forceAsNewDevice?: boolean;
    deviceConfig?: Partial<MockDeviceConfig>;
}): MockDevice => {
    const { forceAsNewDevice = false, deviceConfig } = config || {};
    if (GLOBAL_BLE_MOCKS[`mock_${GLOBAL_MOCK_DEVICE_COUNTER}`] && !forceAsNewDevice) {
        return GLOBAL_BLE_MOCKS[`mock_${GLOBAL_MOCK_DEVICE_COUNTER}`];
    }
    // Make sure counter is set to highest (in case GLOBAL_BLE_MOCKS has been touched
    // outside of this file)
    GLOBAL_MOCK_DEVICE_COUNTER = Math.max(
        ...Object.keys(GLOBAL_BLE_MOCKS).map((k) => parseInt(k.replace('mock_', ''), 10)),
        GLOBAL_MOCK_DEVICE_COUNTER,
    );
    GLOBAL_MOCK_DEVICE_COUNTER++;
    return createMockDevice({
        mockDeviceID: `mock_${GLOBAL_MOCK_DEVICE_COUNTER}`,
        deviceConfig,
    });
};

export const createMockDevice = ({
    mockDeviceID,
    deviceConfig,
}: {
    mockDeviceID: MockDeviceID;
    deviceConfig?: Partial<MockDeviceConfig>;
}): MockDevice => {
    const dataStreams = require('../emulator/data/simulator_data.json') as ParsedData;
    // Since the DEVICE_ID / hex string is used as a permanent unique ID,
    // in many spots, use the mock device ID as the same
    const deviceIdHexStr = hex_md5(mockDeviceID).slice(16);
    GLOBAL_BLE_MOCKS[mockDeviceID] = new MockDevice({
        initialRssi: -80,
        deviceMAC: mockDeviceID,
        deviceName: IS_DEV || IS_TEST ? `PT-hmd-${deviceIdHexStr}` : `Dandelion PulseTape <SIM>`,
        deviceIdHexStr,
        dataStreams,
        ...(deviceConfig || {}),
    });
    return GLOBAL_BLE_MOCKS[mockDeviceID];
};

export class MockBleEManager implements Partial<BleManager> {
    private _destroyed = false;
    private _scanInProgress = false;
    private _state: State = BlePlxStateValues.PoweredOn as State;
    private _stateCallbacks: Set<(state: State) => void> = new Set();
    private _initialDeviceList: MockDevice[] = [];

    constructor({ initialDeviceList = [] }: { initialDeviceList?: MockDevice[] }) {
        this._initialDeviceList = initialDeviceList;
    }

    async startDeviceScan(
        UUIDs: UUID[] | null,
        options: ScanOptions | null,
        listener: (error: BleError | null, scannedDevice: Device | null) => void,
    ): Promise<void> {
        this.assertNotDestroyed();
        this._scanInProgress = true;
        for (const device of this._fullDeviceList) {
            if (await device.isConnected()) {
                BLELogger.debug(`Omitting ${device.name} from scan list, since it is already connected`);
                continue;
            }
            if (device.isConnectable === false) {
                BLELogger.debug(`Omitting ${device.name} from scan list, since it is marked as non-connectable`);
                continue;
            }
            await delay(1000);
            listener(null, device.asNonMock);
        }
        this._scanInProgress = false;
    }

    async stopDeviceScan(): Promise<void> {
        this.assertNotDestroyed();
        this._scanInProgress = false;
    }
    async devices(deviceIdentifiers: DeviceId[]): Promise<Device[]> {
        return [];
    }

    onStateChange(listener: (newState: State) => void, emitCurrentState?: boolean): Subscription {
        if (emitCurrentState) {
            listener(this._state);
        }
        this._stateCallbacks.add(listener);
        return {
            remove: () => {
                this._stateCallbacks.delete(listener);
            },
        };
    }

    setMockState(_newState: State | BlePlxStateValue) {
        const newState = _newState as State;
        this._state = newState;
        for (const cb of this._stateCallbacks) {
            cb(newState);
        }
    }

    async connectToDevice(deviceIdentifier: DeviceId, options?: ConnectionOptions): Promise<Device> {
        this.assertNotDestroyed();
        const matchingDevice = this._fullDeviceList.find((d) => d.id === deviceIdentifier);

        if (!matchingDevice) {
            const errMsg = `Device with ID ${deviceIdentifier} does not exist in list of device mocks.`;
            if (/mock_\d+/.test(deviceIdentifier)) {
                const mockDeviceID = deviceIdentifier as MockDeviceID;
                // Auto-recreate mock
                BLELogger.warn(errMsg + ' Recreating...');
                const mockDevice = createMockDevice({ mockDeviceID });
                GLOBAL_BLE_MOCKS[mockDeviceID] = mockDevice;
                return mockDevice.asNonMock;
            }
            throw new Error(errMsg);
        }

        if (matchingDevice.killed) {
            throw new Error(`Device with ID ${deviceIdentifier} is in list of mocks, but has already been killed`);
        }

        if (matchingDevice.isConnectable === false) {
            throw new Error(`Device with ID ${deviceIdentifier} is in list of mocks, but is marked non-connectable`);
        }

        return matchingDevice.asNonMock;
    }

    async cancelDeviceConnection(deviceIdentifier: DeviceId): Promise<Device> {
        throw new NotImplementedError('cancelDeviceConnection');
    }

    async state() {
        return this._state;
    }

    get _fullDeviceList(): Array<MockDevice> {
        return [...this._initialDeviceList, ...Object.values(GLOBAL_BLE_MOCKS)];
    }

    async destroy(): Promise<void> {
        this._destroyed = true;
        this._state = BlePlxStateValues.Unknown as State;
    }

    protected assertNotDestroyed() {
        if (this._destroyed) {
            throw new Error('Method called on a destroyed (Mock) BLE Manager instance');
        }
    }
}
