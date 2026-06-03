import { parsePacketWrapper, PrimaryServiceUUID } from '@/common/ble_spec';
import {
    default as _blenoGlobal,
    State as BlenoState,
    Characteristic,
    ConnectionHandle,
    PrimaryService,
    UpdateValueCallback,
} from '@stoprocent/bleno';
import { MinimalPeripheralManagerConfig, PeripheralManagerBase } from './peripheral';

export class BlenoPeripheralManager extends PeripheralManagerBase {
    private _mainChar: {
        char: Characteristic;
        subscriptions: UpdateValueCallback[];
    };
    private _blenoState: BlenoState = 'unknown';
    private _connection: null | {
        handle: ConnectionHandle;
    } = null;

    constructor(
        _config: MinimalPeripheralManagerConfig,
        private bleno: typeof _blenoGlobal = _blenoGlobal,
    ) {
        super(_config, {});
        // Get values after base class constructor has parsed and set defaults
        const { deviceName } = this._config;

        this._mainChar = {
            char: new Characteristic({
                uuid: '20cbda4c-16ef-4ce9-a215-74176307cab9',
                properties: ['read', 'write', 'notify'],
                onSubscribe: (handle, maxValueSize, updateValueCallback) => {
                    console.log('onSub', { handle, maxValueSize });
                    this._connection = { handle };
                    this._addNotifySubscription((dataView) => {
                        updateValueCallback(Buffer.from(dataView.buffer));
                    });
                },
                onUnsubscribe: (handle) => {
                    console.log('unsub', handle);
                    this._connection = null;
                    this._notifyCallbacks.clear();
                },
                onWriteRequest: (handle, data, offset, withoutResponse, callback) => {
                    const dataView = new DataView(data.buffer);
                    const wrapper = parsePacketWrapper(dataView as DataView<ArrayBuffer>);
                    this._handleParsedPacketWrapper(wrapper);
                },
                onReadRequest: (handle, offset, callback) => {
                    //
                },
            }),
            subscriptions: [],
        };

        bleno.on('stateChange', (state) => {
            this.logger.info(`🔄 State Changed: '${this._blenoState}' -> ${state}`);
            this._blenoState = state;
            if (state === 'poweredOn') {
                this.logger.info('🔌 Powered On!');
                this._killed = false;
                this._lastTurnOnTimeMs = Date.now();
                if (this._timestampMsOfFirstBoot === 0) {
                    this._timestampMsOfFirstBoot = this._lastTurnOnTimeMs;
                }
                bleno.startAdvertising(deviceName, [PrimaryServiceUUID], (err) => {
                    if (err) {
                        this.logger.error(err.message);
                        throw err;
                    }
                });
            } else if (state === 'poweredOff') {
                this.logger.info('🔌 Powered Off!');
                bleno.stopAdvertising();
                this._killed = true;
            }
        });

        bleno.on('advertisingStart', (err) => {
            if (err) {
                throw err;
            }

            this.logger.info('🔊 Advertising started');
            bleno.setServices(
                [
                    new PrimaryService({
                        uuid: PrimaryServiceUUID,
                        characteristics: [this._mainChar.char],
                    }),
                ],
                (err) => {
                    if (err) {
                        console.error(err);
                        throw err;
                    }
                },
            );
        });

        bleno.on('advertisingStop', () => {
            this.logger.info('🔇 Advertising stopped');
        });

        bleno.on('accept', (address, handle) => {
            this.logger.info(`🔗  Connection: Accepted\n\t${address}`);
            this._connection = { handle };
            this._connectionState.value = true;
        });

        bleno.on('disconnect', (address, handle) => {
            this.logger.info(`⛓️‍💥 Connection: Disconnected!\n\t${address}`);
            this._connectionState.value = false;
        });

        // Start main loop
        this._main();
    }

    public disconnect() {
        this._connectionState.value = false;
    }

    public async tearDown() {
        await this.bleno.stopAdvertisingAsync();
        await super.tearDown();
        this._connectionState.value = false;
    }

    public get batteryLevel() {
        return this._batteryLevel;
    }
}
