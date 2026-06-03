import {
    ComputedHistoricalInfo,
    computeHistoricalInfo,
    DCD_SOURCE_DEV,
    generateSettingReadRequest,
    getIsBlockEOD,
    ParsedHistoricalMeasurementData,
    ParsedMeasurementData,
    ParsedSettingReadResponseWrapper,
    ParsedSettingWriteResponseWrapper,
    ParsedWrapper,
    parseHistoricalDataPayload,
    parseMeasurementData,
    parsePacketWrapper,
    parseSettingReadResponseWrapper,
    parseSettingWriteResponseWrapper,
    PrimaryCharUUID,
    PrimaryServiceUUID,
    SensorID,
    SENSORS,
    SensorType,
    SettingReqOrResMetaData,
    SETTINGS,
    XMDSetting__Readable,
    XMDSetting__Writable,
    XMDSettingToParsedReadShape,
    XMDSettingToParsedWriteShape,
} from '@/common/ble_spec';
import { AppState, IS_DEV, IS_TEST } from '@/common/isomorphic';
import { BLELogger, RootLogger } from '@/common/logging';
import {
    CheckInInitiator,
    deviceCheckInTable,
    deviceDataTransferRecordsTable,
    deviceTable,
    liveDataStreamUsageTable,
    recordedSamplesTable,
    recordingSessionsTable,
    symptomTrackerTable,
} from '@/db/schema';
import { LocalDBModels } from '@/db/types';
import { populateGlobalPopupItemQueue } from '@/layouts/GlobalPopups';
import {
    bleState,
    drizzleDb,
    getNewTransactionId,
    getOrCreateRecordingSession,
    globalTasksState,
    liveDataStreamState,
    LOCKS,
    recordingState,
} from '@/store';
import { offloadSamplesFromHMD, runLiveDataStream } from '@/tasks';
import { BLEDevice, PeripheralType } from '@/types';
import { charToDataView, dataViewToBase64 } from '@/utils/buffers';
import { showNotification } from '@/utils/misc';
import { Logger } from '@logtape/logtape';
import dayjs, { Dayjs } from 'dayjs';
import { deepSignal, DeepSignal } from 'deepsignal/react';
import { and, desc, eq } from 'drizzle-orm';
import { assert, debounce, Mutex, omit, pick, TimeoutError, withTimeout } from 'es-toolkit';
import { assignIn, inRange, uniqueId } from 'es-toolkit/compat';
import type { BleError, Characteristic, Subscription } from 'react-native-ble-plx';
import { EmptyObject, ExcludeStrict, Merge } from 'type-fest';

type InternalDeviceState = {
    DEVICE: Pick<BLEDevice, 'id' | 'name' | 'localName'>;
    SETTINGS: Partial<
        Merge<
            XMDSettingToParsedReadShape,
            {
                SAMPLE_RATE?: Partial<Record<SensorType, XMDSettingToParsedReadShape['SAMPLE_RATE']>>;
            }
        >
    >;
} & (
    | {
          INITIAL_SYNC_DONE: false;
      }
    | {
          INITIAL_SYNC_DONE: true;
          SYSTEM_INFORMATION: XMDSettingToParsedReadShape['SYSTEM_INFORMATION'];
          LOCK_STATE: 'LOCKED' | 'UNLOCKED';
          DISCONNECTED: boolean;
      }
);

type MessageCallback = {
    callbackId: string;
    once?: true;
};

type SettingReqOrResCallback = MessageCallback & SettingReqOrResMetaData;

type SettingChangeCallback = SettingReqOrResCallback & {
    settingKey: XMDSetting__Readable['key'];
    callback: (props: {
        parsedWrapper: ParsedWrapper;
        parsedSettingReadResponseWrapper: ParsedSettingReadResponseWrapper;
    }) => void | Promise<void>;
};

type SettingWriteResponseCallback = SettingReqOrResCallback & {
    settingKey: XMDSetting__Writable['key'];
    callback: (props: {
        parsedWrapper: ParsedWrapper;
        parsedSettingWriteResponseWrapper: ParsedSettingWriteResponseWrapper;
    }) => void | Promise<void>;
};

type MeasurementCallback<T extends 'PAYLOAD_MEAS_HIST' | 'PAYLOAD_MEAS_DATA'> = MessageCallback & {
    callback: (
        props: {
            parsedWrapper: ParsedWrapper;
            parsedMeasurement: ParsedMeasurementData;
        } & (T extends 'PAYLOAD_MEAS_HIST'
            ? {
                  parsedHistorical: ParsedHistoricalMeasurementData;
              }
            : EmptyObject),
    ) => void | Promise<void>;
};

type DeviceSubscriptions = {
    monitorCharacteristicForService: Subscription;
    onDisconnected: Subscription;
};

interface WrappedDeviceConfig {
    device: BLEDevice;
    deviceType: PeripheralType;
    deviceIdHexStr?: string;
    /**
     * If the construction of a class instance should also trigger a full state fetch
     *
     * @default true
     */
    fetchStateOnConstruction?: boolean;
}

export type LiveDataUsage = {
    counts: Record<'system' | 'user', { total: number; today: number; lastHour: number }>;
    /**
     * Whether or not the user can (themselves) enable live data streams (i.e., live waveform),
     * based on historical usage and a rate-limit that is implemented to preserve HMD battery life
     *
     * NOTE: This excludes usage that is coming from the system itself / non-user-initiated usage
     */
    userUsageRateLimitHit: { limitHit: false } | { limitHit: true; until: Dayjs };
};

export class DeviceUtils {
    private tornDown = false;
    public readonly device: BLEDevice;
    public readonly deviceType: PeripheralType;
    private _deviceRecord: LocalDBModels.Device | undefined = undefined;
    private _deviceRecordId: string | undefined = undefined;
    private _userDemoAlreadyExecuted: true | undefined = undefined;
    private _LOCKS: {
        initialStateSetup: Mutex;
    };
    protected _deviceIdHexStr: string | undefined;
    /**
     * The maximum ms to wait for a response to a specific setting read request,
     * before considering the request to have failed to evoke a response
     */
    protected readonly READ_SETTING_TIMEOUT_MS = 1000 * 4;
    protected settingChangeCallbacks: Map<string, SettingChangeCallback>;
    protected settingWriteCallbacks: Map<string, SettingWriteResponseCallback>;
    protected measurementCallbacks: {
        live: Map<string, MeasurementCallback<'PAYLOAD_MEAS_DATA'>>;
        historical: Map<string, MeasurementCallback<'PAYLOAD_MEAS_HIST'>>;
    };
    protected subs: DeviceSubscriptions;
    protected _state: DeepSignal<InternalDeviceState>;
    public readonly logger: Logger;

    constructor({ device, deviceType, deviceIdHexStr, fetchStateOnConstruction = true }: WrappedDeviceConfig) {
        this._LOCKS = {
            initialStateSetup: new Mutex(),
        };
        this._state = deepSignal({
            INITIAL_SYNC_DONE: false,
            DEVICE: pick(device, ['id', 'localName', 'name']),
            SETTINGS: {},
        });
        this.device = device;
        this.deviceType = deviceType;
        this._deviceIdHexStr = deviceIdHexStr;
        this.settingChangeCallbacks = new Map();
        this.settingWriteCallbacks = new Map();
        this.measurementCallbacks = {
            live: new Map(),
            historical: new Map(),
        };
        this.subs = this.registerListeners();
        this.logger = BLELogger.getChild(device.id);
        if (fetchStateOnConstruction) {
            // Trigger full state sync
            this.getState();
        }
    }

    public async handleBleChar(
        err: BleError | null,
        char: (Partial<Characteristic> & Pick<Characteristic, 'value'>) | null,
    ) {
        bleState.comms.onRx();
        if (err) {
            this.logger.warn(err.message);
            return;
        }
        const parsedWrapper = parsePacketWrapper(charToDataView(char));
        let foundMatchingCallback = false;
        let parsedTransactionId: number | undefined = undefined;

        if (parsedWrapper.payload_type === 'PAYLOAD_SETTING_READ_RESP') {
            const parsedSettingReadResponseWrapper = parseSettingReadResponseWrapper(parsedWrapper);
            const { setting_id, transaction_id } = parsedSettingReadResponseWrapper.payload_data;
            parsedTransactionId = transaction_id;
            const settingKey = Object.values(SETTINGS).find((s) => s.id === setting_id)
                ?.key as keyof XMDSettingToParsedReadShape;
            if (!settingKey) {
                throw new Error(`Could not find matching setting interface for setting ID ${setting_id}`);
            }
            this.logger.debug(`Packet router | SETTING_READ_RESP | {settingKey} | {parsedSettingReadResponseWrapper}`, {
                parsedSettingReadResponseWrapper,
                settingKey,
            });
            for (const cb of this.settingChangeCallbacks.values()) {
                // Match by both setting and transaction ID
                if (cb.settingKey !== settingKey || cb.transaction_id !== transaction_id) {
                    continue;
                }
                foundMatchingCallback = true;

                // Note: We are not `await`-ing the callback here, since we don't actually
                // care about how it chooses to handle the response
                cb.callback({
                    parsedWrapper,
                    parsedSettingReadResponseWrapper,
                });
                if (cb.once) {
                    this.settingChangeCallbacks.delete(cb.callbackId);
                }
            }

            // SPECIAL: The xMD firmware is pre-configured to send the DCD a `MEMORY_STATUS` packet
            // every 30 minutes, as both a general ping to help keep the app prioritized by the OS,
            // and also so the DCD can keep tabs on the amount of free memory easier
            if (settingKey === 'MEMORY_STATUS' && !foundMatchingCallback) {
                foundMatchingCallback = true;
                const parsedMemoryResponse =
                    SETTINGS.MEMORY_STATUS.handlers.read.response.parseBLEPayload(parsedWrapper);
                // Create a HMD-initiated check-in record, and trigger the data sync workflow (if applicable)
                const deviceRecordId = await this.getDeviceRecordId();
                const deviceCheckIn = (
                    await drizzleDb
                        .insert(deviceCheckInTable)
                        .values({
                            device: deviceRecordId,
                            connected: true,
                            initiator: 'HMD',
                            connection_details: {
                                rssi: this.device.rssi,
                                MEMORY_STATUS: parsedMemoryResponse.payload_data.value,
                            },
                            appStateStatus: AppState.currentState,
                        })
                        .returning()
                )[0];

                offloadSamplesFromHMD({
                    initiator: 'HMD',
                    deviceCheckIn,
                    connectedDevice: this,
                    forceDataPull: false,
                });
            }

            // SPECIAL: The xMD firmware is [...]
            if (settingKey === 'FALL_COUNT' && !foundMatchingCallback) {
                foundMatchingCallback = true;
                const session = await getOrCreateRecordingSession();
                // Create pre-filled symptom report, to await user ack / confirmation
                await drizzleDb.insert(symptomTrackerTable).values({
                    origin: 'system',
                    session_id: session.sessionId,
                    estimated_time_milliseconds: new Date(),
                    symptom_type: {
                        list: ['FAINTING'],
                    },
                    // Mark null, so patient has to set value
                    patient_confirmed_validity: null,
                    patient_indicated_physical_activity: false,
                    patient_notes: 'SYSTEM: Fall Detection Triggered',
                });
                populateGlobalPopupItemQueue();
                if (!globalTasksState.appIsForeground) {
                    // @TODO:
                    showNotification({});
                }
            }
        } else if (parsedWrapper.payload_type === 'PAYLOAD_SETTING_WRITE_RESP') {
            const parsedSettingWriteResponseWrapper = parseSettingWriteResponseWrapper(parsedWrapper);
            const { setting_id, transaction_id } = parsedSettingWriteResponseWrapper.payload_data;
            parsedTransactionId = transaction_id;
            const settingKey = Object.values(SETTINGS).find((s) => s.id === setting_id)
                ?.key as keyof XMDSettingToParsedReadShape;
            if (!settingKey) {
                throw new Error(`Could not find matching setting interface for setting ID ${setting_id}`);
            }
            this.logger.debug(
                `Packet router | SETTING_WRITE_RESP | {settingKey} | {parsedSettingWriteResponseWrapper}`,
                {
                    parsedSettingWriteResponseWrapper,
                    settingKey,
                },
            );

            for (const cb of this.settingWriteCallbacks.values()) {
                // Match by both setting and transaction ID
                if (cb.settingKey !== settingKey || cb.transaction_id !== transaction_id) {
                    continue;
                }
                foundMatchingCallback = true;

                // Note: We are not `await`-ing the callback here, since we don't actually
                // care about how it chooses to handle the response
                cb.callback({
                    parsedWrapper,
                    parsedSettingWriteResponseWrapper,
                });
                if (cb.once) {
                    this.settingChangeCallbacks.delete(cb.callbackId);
                }
            }
        } else if (
            parsedWrapper.payload_type === 'PAYLOAD_MEAS_DATA' ||
            parsedWrapper.payload_type === 'PAYLOAD_MEAS_HIST'
        ) {
            foundMatchingCallback = true;
            this.logger.debug(`Packet router | ${parsedWrapper.payload_type} | {parsedWrapper}`, {
                parsedWrapper,
            });
            this.handleMeasurementPacket(parsedWrapper).catch((err) => {
                this.logger.error('Error parsing historical packet\nbase64: {base64}\n\n{err}', {
                    err: err + '',
                    base64: parsedWrapper.packet_raw_b64_str,
                });
            });
        } else {
            this.logger.warn(`Ignoring packet type of ${parsedWrapper.payload_type}`);
        }

        if (!foundMatchingCallback) {
            this.logger.warn(`Could not match incoming message to any callback: {msg}`, {
                msg: { ...parsedWrapper, parsedTransactionId },
            });
        }
    }

    private registerListeners(): DeviceSubscriptions {
        const monitorCharacteristicForService = this.device.monitorCharacteristicForService(
            PrimaryServiceUUID,
            PrimaryCharUUID,
            (err, char) => this.handleBleChar(err, char),
        );

        const onDisconnected = this.device.onDisconnected((err, device) => {
            if (this.deviceType === 'HMD') {
                BLELogger.warning(`Device ${device.id} disconnected! {err}`, { err });
                bleState.hmd = null;
            }
        });

        return {
            monitorCharacteristicForService,
            onDisconnected,
        };
    }

    /**
     * A wrapper around accessing device state, necessary because the state
     * might or might not be in-sync at this point, and we need to make sure
     * it is before returning a value
     */
    public async getState() {
        await this._LOCKS.initialStateSetup.acquire();
        if (this._state.INITIAL_SYNC_DONE) {
            this._LOCKS.initialStateSetup.release();
            return this._state;
        }
        if (!this._deviceIdHexStr) {
            // This is usually the very first operation performed against the encrypted char,
            // which will trigger an OS-level bonding prompt, so we should give a longer
            // timeout since the user might not confirm right away
            this._deviceIdHexStr = (await this.readSetting('DEVICE_ID', 1000 * 10)).deviceIdHex;
        }
        const SYSTEM_INFORMATION = await this.readSetting('SYSTEM_INFORMATION');
        const constructedState: Extract<InternalDeviceState, { INITIAL_SYNC_DONE: true }> = {
            ...this._state,
            INITIAL_SYNC_DONE: true,
            LOCK_STATE: 'UNLOCKED',
            SYSTEM_INFORMATION,
            DISCONNECTED: false,
        };
        this._state = deepSignal(constructedState);
        this._LOCKS.initialStateSetup.release();
        return this._state;
    }

    public get state() {
        return this._state;
    }

    public async readSetting<SettingKey extends ExcludeStrict<keyof XMDSettingToParsedReadShape, 'SAMPLE_RATE'>>(
        settingKey: SettingKey,
        timeoutMs = this.READ_SETTING_TIMEOUT_MS,
    ): Promise<XMDSettingToParsedReadShape[SettingKey]> {
        let readSettingResponseReceived = false;
        const setting = SETTINGS[settingKey];
        const callbackId = uniqueId('readSetting');
        const transactionId = getNewTransactionId();
        const deviceLocalId = this._state.SETTINGS.LOCAL_ID?.local_id || 0;

        this.logger.debug('constructing readSetting call {details}', {
            details: {
                settingKey,
                callbackId,
                transactionId,
                deviceLocalId,
            },
        });

        return new Promise<XMDSettingToParsedReadShape[SettingKey]>(async (resolve, reject) => {
            // Tie the resolver to the setting being changed
            this.settingChangeCallbacks.set(callbackId, {
                callbackId,
                setting_id: setting.id,
                transaction_id: transactionId,
                settingKey,
                once: true,
                callback: async ({
                    parsedWrapper,
                    parsedSettingReadResponseWrapper: { payload_data, packet_raw_b64_str },
                }) => {
                    readSettingResponseReceived = true;
                    try {
                        const parsedValue = setting.handlers.read.response.parseBLEPayload(parsedWrapper).payload_data
                            .value as XMDSettingToParsedReadShape[SettingKey];
                        this.logger.debug(`Setting read response received! {details}`, {
                            details: {
                                settingKey,
                                callbackId,
                                transactionId,
                                deviceLocalId,
                                parsedValue,
                                payload_data,
                            },
                        });
                        if (payload_data.result_code !== 'OK') {
                            throw new Error(
                                `Bad write response for ${settingKey}, ${payload_data.result_code} (${payload_data.result_code_id})`,
                            );
                        }
                        this._state['SETTINGS'][settingKey] = parsedValue;

                        // Certain settings have value trackers in the global store; when
                        // we get responses for those settings, we should mirror the updates
                        // back to the global store
                        if (settingKey === 'BATTERY_STATUS') {
                            const batteryLevel = (parsedValue as XMDSettingToParsedReadShape['BATTERY_STATUS']).level;
                            bleState.hmdBatteryLevel.value = batteryLevel;
                        }

                        resolve(parsedValue);
                    } catch (err) {
                        this.logger.error(err + '');
                        if (packet_raw_b64_str) {
                            this.logger.error(`Full Packet: ${packet_raw_b64_str}`);
                        }
                        reject(err);
                    }
                },
            });

            try {
                // Sent the setting read request, which should eventually return
                // a read response, and our callback above
                const encodedSettingReadRequestPacket = generateSettingReadRequest({
                    source_dev: DCD_SOURCE_DEV,
                    dest_dev: deviceLocalId,
                    payload_data: {
                        setting_id: setting.id,
                        transaction_id: transactionId,
                    },
                });
                const encodedSettingReadRequestPacketBase64 = dataViewToBase64(encodedSettingReadRequestPacket);
                this.logger.debug(`Sending setting read request...`);
                const charRes = await this.device.writeCharacteristicWithoutResponseForService(
                    PrimaryServiceUUID,
                    PrimaryCharUUID,
                    encodedSettingReadRequestPacketBase64,
                );
                bleState.comms.onTx();
                this.logger.debug(`Setting read request sent! {setting}`, { setting: setting.key, charRes });

                // Reject on timeout exceeded
                setTimeout(() => {
                    if (!readSettingResponseReceived) {
                        const errorMsg = `Read setting for ${settingKey} (ID = ${setting.id}) timeout (${timeoutMs}ms) exceeded.`;
                        this.logger.error(errorMsg);
                        reject(errorMsg);
                    }
                }, timeoutMs);
            } catch (err) {
                this.logger.error(`Failed to construct setting read request, ${err}`);
                reject(err);
            }
        });
    }

    /**
     * This is a convenience function to use instead of `readSetting` for reading the sample rate for
     * a _specific_ sensor, since querying the SAMPLE_RATE actually results in the XMD sending rates
     * for all the sensors, with ***multiple*** packets (one per sensor) in a non-guaranteed order
     */
    public async readSampleRateSetting(
        sensor_type: SensorType,
        timeoutMs = this.READ_SETTING_TIMEOUT_MS,
    ): Promise<XMDSettingToParsedReadShape['SAMPLE_RATE']> {
        let responseReceived = false;
        const setting = SETTINGS.SAMPLE_RATE;
        const callbackId = uniqueId('readSampleRateSetting');
        const transactionId = getNewTransactionId();
        const deviceLocalId = this._state.SETTINGS.LOCAL_ID?.local_id || 0;

        this.logger.debug('constructing readSampleRateSetting call {details}', {
            details: {
                sensor_type,
                callbackId,
                transactionId,
                deviceLocalId,
            },
        });

        return new Promise<XMDSettingToParsedReadShape['SAMPLE_RATE']>(async (resolve, reject) => {
            this.settingChangeCallbacks.set(callbackId, {
                callbackId,
                setting_id: setting.id,
                transaction_id: transactionId,
                settingKey: 'SAMPLE_RATE',
                // Intentionally omitting `once: true` — the XMD sends one packet per sensor,
                // so we need to keep listening until we receive the packet for our target sensor_id
                callback: async ({
                    parsedWrapper,
                    parsedSettingReadResponseWrapper: { payload_data, packet_raw_b64_str },
                }) => {
                    try {
                        const parsedValue =
                            setting.handlers.read.response.parseBLEPayload(parsedWrapper).payload_data.value;
                        this.logger.debug('SAMPLE_RATE response received {details}', {
                            details: {
                                callbackId,
                                transactionId,
                                parsedValue,
                                targetSensorType: sensor_type,
                            },
                        });
                        if (payload_data.result_code !== 'OK') {
                            throw new Error(
                                `Bad read response for SAMPLE_RATE, ${payload_data.result_code} (${payload_data.result_code_id})`,
                            );
                        }

                        // Cache every sensor's sample rate in state, keyed by sensor_type
                        this._state.SETTINGS.SAMPLE_RATE = this._state.SETTINGS.SAMPLE_RATE || {};
                        this._state.SETTINGS.SAMPLE_RATE[parsedValue.sensor_type] = parsedValue;

                        // Only resolve once we receive the packet for the sensor we actually requested
                        if (parsedValue.sensor_type === sensor_type) {
                            responseReceived = true;
                            this.settingChangeCallbacks.delete(callbackId);
                            resolve(parsedValue);
                        }
                    } catch (err) {
                        this.logger.error(err + '');
                        if (packet_raw_b64_str) {
                            this.logger.error(`Full Packet: ${packet_raw_b64_str}`);
                        }
                        this.settingChangeCallbacks.delete(callbackId);
                        reject(err);
                    }
                },
            });

            try {
                const encodedSettingReadRequestPacket = generateSettingReadRequest({
                    source_dev: DCD_SOURCE_DEV,
                    dest_dev: deviceLocalId,
                    payload_data: {
                        setting_id: setting.id,
                        transaction_id: transactionId,
                    },
                });
                const encodedSettingReadRequestPacketBase64 = dataViewToBase64(encodedSettingReadRequestPacket);
                this.logger.debug('Sending SAMPLE_RATE read request...');
                const charRes = await this.device.writeCharacteristicWithoutResponseForService(
                    PrimaryServiceUUID,
                    PrimaryCharUUID,
                    encodedSettingReadRequestPacketBase64,
                );
                bleState.comms.onTx();
                this.logger.debug('SAMPLE_RATE read request sent! {charRes}', { charRes });

                setTimeout(() => {
                    if (!responseReceived) {
                        this.settingChangeCallbacks.delete(callbackId);
                        const errorMsg = `readSampleRateSetting for sensor_type=${sensor_type} timeout (${timeoutMs}ms) exceeded.`;
                        this.logger.error(errorMsg);
                        reject(errorMsg);
                    }
                }, timeoutMs);
            } catch (err) {
                this.logger.error(`Failed to construct SAMPLE_RATE read request, ${err}`);
                this.settingChangeCallbacks.delete(callbackId);
                reject(err);
            }
        });
    }

    public async writeSetting<SettingKey extends keyof XMDSettingToParsedWriteShape>(
        settingKey: SettingKey,
        settingValue: XMDSettingToParsedWriteShape[SettingKey],
        responseTimeoutMs = 8000,
    ): Promise<number> {
        const setting = SETTINGS[settingKey];
        const callbackId = uniqueId('writeSetting');
        const transactionId = getNewTransactionId();
        const deviceLocalId = this._state.SETTINGS.LOCAL_ID?.local_id || 0;

        this.logger.debug('constructing writeSetting call {details}', {
            details: {
                settingKey,
                callbackId,
                transactionId,
                deviceLocalId,
                settingValue,
            },
        });
        const isPowerOffCommand =
            settingKey === 'OPERATING_STATE' &&
            typeof settingValue === 'object' &&
            settingValue !== null &&
            'state' in settingValue &&
            (settingValue as { state: number }).state === 1;

        return new Promise(async (resolve, reject) => {
            let receivedWriteResponse = false;
            setTimeout(() => {
                if (!receivedWriteResponse) {
                    const err = `Failed to receive write response in first ${responseTimeoutMs}ms`;
                    this.settingWriteCallbacks.delete(callbackId);
                    if (isPowerOffCommand) {
                        // Device can power off before sending an ACK for this command.
                        // Treat this as a warning and continue as success to avoid
                        // false-positive failures when stopping a study.
                        this.logger.warn(`${err} (power-off command may have succeeded before ACK)`);
                        resolve(transactionId);
                        return;
                    } else {
                        this.logger.error(err);
                    }
                    reject(err);
                }
            }, responseTimeoutMs);
            // Register callback to get notified of the write response
            this.settingWriteCallbacks.set(callbackId, {
                callbackId,
                setting_id: setting.id,
                transaction_id: transactionId,
                settingKey,
                once: true,
                callback: async ({ parsedSettingWriteResponseWrapper: { payload_data } }) => {
                    receivedWriteResponse = true;
                    this.logger.debug(`Setting write response received! {details}`, {
                        details: {
                            settingKey,
                            callbackId,
                            transactionId,
                            deviceLocalId,
                            ...omit(payload_data, ['setting_id', 'transaction_id']),
                        },
                    });
                    if (payload_data.result_code !== 'OK') {
                        reject(
                            `Bad write response for ${settingKey}, ${payload_data.result_code} (${payload_data.result_code_id})`,
                        );
                    }
                    resolve(transactionId);
                },
            });

            try {
                const encodedSettingWriteRequestPacket = setting.handlers.write.request.createBLEPayload({
                    source_dev: DCD_SOURCE_DEV,
                    dest_dev: deviceLocalId,
                    payload_data: {
                        setting_id: setting.id,
                        transaction_id: transactionId,
                        // @ts-expect-error Need to clean up this type inference
                        value: settingValue,
                    },
                });
                const charRes = await this.device.writeCharacteristicWithoutResponseForService(
                    PrimaryServiceUUID,
                    PrimaryCharUUID,
                    dataViewToBase64(encodedSettingWriteRequestPacket),
                );
                bleState.comms.onTx();
                this.logger.info(`Setting write request sent!`, { charRes });
            } catch (err) {
                this.logger.error(`Failed to construct setting write request, ${err}`);
                reject(err);
            }
        });
    }

    public async handleMeasurementPacket(parsedWrapper: ParsedWrapper) {
        const { payload_type } = parsedWrapper;
        assert(payload_type === 'PAYLOAD_MEAS_DATA' || payload_type === 'PAYLOAD_MEAS_HIST', 'Invalid payload_type');
        const parsedMeasurement = parseMeasurementData(parsedWrapper.payload_data);

        if (parsedMeasurement.sensor_type !== SENSORS.ECG.type) {
            return;
        }

        if (payload_type === 'PAYLOAD_MEAS_HIST') {
            // Make sure that we have a recording session initiated
            await getOrCreateRecordingSession();

            const parsedHistorical = parseHistoricalDataPayload(parsedMeasurement);
            this.logger.debug({
                packet_raw_b64_str: parsedWrapper.packet_raw_b64_str,
                ...omit(parsedHistorical, ['data', 'allSamples', 'blocks']),
            });

            for (const cb of this.measurementCallbacks.historical.values()) {
                cb.callback({
                    parsedHistorical,
                    parsedMeasurement,
                    parsedWrapper,
                });
                if (cb.once) {
                    this.measurementCallbacks.historical.delete(cb.callbackId);
                }
            }

            return;
        }

        // Live data
        const deviceRecord = await this.getDeviceRecord({ cache: true });
        for (const cb of this.measurementCallbacks.live.values()) {
            cb.callback({
                parsedMeasurement,
                parsedWrapper,
            });
        }

        const updatedAtMs = Date.now();
        const parsedEcg = SENSORS.ECG.handlers.parseBLEPayload(parsedWrapper);

        liveDataStreamState.ecgNumBuff.updatedAtMs = updatedAtMs;

        const rawEcgValues = parsedEcg.payload_data.data;
        const lastSample = liveDataStreamState.lastEcgSample;

        liveDataStreamState.lastEcgSample = parsedEcg.payload_data;

        if (lastSample) {
            const currSample = parsedEcg.payload_data;
            const timeDiffMs = parsedEcg.payload_data.timestamp_relative_ms - lastSample.timestamp_relative_ms;
            // time diff is MICROseconds, not MILLIseconds
            const timeSpanSeconds = timeDiffMs / 1000000;
            const expectedSampleCount =
                Math.floor(timeSpanSeconds * deviceRecord.ecg_sample_rate_hz) - lastSample.data.length;
            this.logger.debug(`Diff info: {diffInfo}`, {
                diffInfo: {
                    lastSample: {
                        ...pick(lastSample, ['sample_id_start', 'timestamp_relative_ms']),
                        dataLength: lastSample.data.length,
                    },
                    currSample: {
                        ...pick(currSample, ['sample_id_start', 'timestamp_relative_ms']),
                        dataLength: currSample.data.length,
                    },
                    timeSpanSeconds: timeSpanSeconds.toFixed(4),
                    expected: expectedSampleCount,
                    timestamp: parsedEcg.payload_data.timestamp_relative_ms,
                },
            });
        }

        for (const rawEcgValue of rawEcgValues) {
            liveDataStreamState.totalRawSampleCountReceived++;
            liveDataStreamState.ecgNumBuff.raw.push(rawEcgValue);
        }
    }

    public async getHistoricalMeasurementPackets({
        reqStartIdx,
        reqSampleCount = 10 * 1000,
        maxBatchSize = 40 * 1000,
        maxRunTimeMs = 20 * 1000,
        device_check_in,
        session,
    }: {
        reqStartIdx: number;
        /**
         * How many samples, past the starting index, should be returned.
         *
         * If `all_available` is used, this function will attempt to retrieve all available samples,
         * until the HMD tells us that it has reached EOD.
         *
         * @default 10_0000
         */
        reqSampleCount?: number | 'all_available';
        /**
         * @default 40_000
         */
        maxBatchSize?: number;
        /**
         * Maximum execution / run-time, in milliseconds.
         *
         * If the time is reached, this function should resolve, even if there
         * are still more samples available to retrieve.
         *
         * @default 20_000 // 20 seconds
         */
        maxRunTimeMs?: number;
        device_check_in?: LocalDBModels.DeviceCheckIn;
        session?: LocalDBModels.RecordingSession;
    }): Promise<{
        dataTransferRecord: LocalDBModels.DeviceDataTransferRecord;
        done: boolean;
        receivedPackets: ParsedHistoricalMeasurementData[];
        computedHistorical: ComputedHistoricalInfo;
    }> {
        const triggered_at = new Date();
        // const logger = this.logger.getChild('getHistoricalMeasurementPackets');
        const logger = RootLogger.getChild('getHistoricalMeasurementPackets');
        const contiguousSamples: Array<number | null> = [];
        const callbackId = uniqueId('getHistoricalMeasurementPackets');
        const receivedPackets: ParsedHistoricalMeasurementData[] = [];
        let currentIdx = reqStartIdx;
        const reqEndIdx = typeof reqSampleCount === 'number' ? reqStartIdx + reqSampleCount : undefined;
        let currentBatchEndIdx = 0;
        let done = false;
        let computedHistorical: undefined | ComputedHistoricalInfo = undefined;

        // To make things a lot simpler, we should only ever have one historical data fetching process
        // active at a time.
        logger.debug(`Acquiring historical data lock`);
        await withTimeout(() => LOCKS.HistoricalDataAcquisitionInProgress.acquire(), 1000 * 60);
        logger.debug(`Acquired historical data lock`);

        const started_at = new Date();
        let totalRequestsMadeCount = 0;

        // Technically, we should know when we are doing waiting on all the responses to our request,
        // by waiting for the EOD block, but just to be safe, we are wrapping our new batch requests
        // in a debounced wrapper
        const triggerNewBatchFetch = debounce(async () => {
            if (done) {
                return;
            }
            const remainingSamples = reqEndIdx ? reqEndIdx - currentIdx : maxBatchSize;
            const batchSize = Math.min(remainingSamples, maxBatchSize);
            this.logger.info(`Fetching historical data batch (start = ${currentIdx}, n = ${batchSize})`);
            currentBatchEndIdx = currentIdx + batchSize;
            totalRequestsMadeCount++;
            await this.writeSetting('READ_MEAS_HIST', {
                sensor_id: SENSORS.ECG.id,
                sensor_type: SENSORS.ECG.type,
                sample_id_start: currentIdx,
                sample_count: batchSize,
            });
        }, 20);

        const allMeasurementsReceivedPromise = new Promise(async (resolve, reject) => {
            logger.debug(`Existing callback count = ${this.measurementCallbacks.historical.size}`);
            this.measurementCallbacks.historical.set(callbackId, {
                callbackId,
                callback: async ({ parsedHistorical }) => {
                    let eodReached = false;
                    const { blocks, totalSampleIdxRange } = parsedHistorical;
                    const isFinalBlockMatchingRequest = totalSampleIdxRange.end >= currentBatchEndIdx;
                    // A 0:0 block, with no missing samples, would indicate a completed EOD
                    if (
                        (totalSampleIdxRange.start === 0 && totalSampleIdxRange.end === 0) ||
                        (blocks.length && getIsBlockEOD(blocks[blocks.length - 1]))
                    ) {
                        eodReached = true;
                    }
                    // If outside range, than we don't care about packet
                    else if (!inRange(currentIdx, totalSampleIdxRange.start, totalSampleIdxRange.end)) {
                        logger.warn(`Ignoring historical packet ({totalSampleIdxRange})`, {
                            totalSampleIdxRange,
                        });
                    } else {
                        receivedPackets.push(parsedHistorical);
                        for (const block of blocks) {
                            if (block.format === 'BLOCK_TYPE_EMPTY') {
                                Array(block.missingSampleCount).forEach(() => contiguousSamples.push(null));
                                currentIdx += block.missingSampleCount;
                                continue;
                            }
                            contiguousSamples.push(...block.samples);
                            currentIdx += block.samples.length;
                        }
                    }

                    recordingState.historicalSampleCounter += totalSampleIdxRange.end - totalSampleIdxRange.start;

                    // Check if we are (completely) done
                    // Note that the only way we consider a request completely done is if the
                    // target index has been reached, OR HMD has explicitly sent EOD back; empty blocks don't necessarily
                    // mean that there is no more data to be fetched
                    const reachedRequestedIdx = eodReached || (reqEndIdx !== undefined && currentIdx >= reqEndIdx);

                    logger.debug(`{info}`, {
                        info: {
                            reachedRequestedIdx,
                            eodReached,
                            currentBatchEndIdx,
                            currentIdx,
                            totalSampleIdxRange,
                        },
                    });

                    if (reachedRequestedIdx) {
                        done = true;
                        resolve(true);
                        return;
                    }

                    // If we are only partially done, we should wait for more responses
                    if (!isFinalBlockMatchingRequest) {
                        logger.debug(`Still waiting: On idx ${currentIdx} / ${currentBatchEndIdx}`);
                        return;
                    } else {
                        // We are done with the current batch, but still are not "done" completely
                        triggerNewBatchFetch();
                    }
                },
            });
            // Kick off promise chain
            triggerNewBatchFetch();
            triggerNewBatchFetch.flush();
        });

        let deviceRecordId: undefined | string = undefined;
        let exceptionStr: undefined | string = undefined;
        let exception: undefined | Error = undefined;
        let transferOutcome: LocalDBModels.DeviceDataTransferRecord['status'] = 'SUCCESS';

        const maxTimeMsBeforeFirstPacketExpected = 2000;
        class FirstPacketTimeoutError extends Error {}

        try {
            deviceRecordId = await this.getDeviceRecordId();
            await withTimeout(
                () =>
                    Promise.race([
                        allMeasurementsReceivedPromise,
                        new Promise((_, reject) => {
                            setTimeout(() => {
                                if (!receivedPackets.length) {
                                    // reject(`Failed to receive a packet within first ${maxTimeMsBeforeFirstPacketExpected}ms`);
                                    reject(new FirstPacketTimeoutError());
                                }
                            }, maxTimeMsBeforeFirstPacketExpected);
                        }),
                    ]),
                maxRunTimeMs,
            );
        } catch (err) {
            exception = err as Error;
            if (err instanceof TimeoutError) {
                exceptionStr = `Exceeded maximum run time of ${maxRunTimeMs}ms`;
                transferOutcome = 'TIMEOUT_REACHED';
            } else if (err instanceof FirstPacketTimeoutError) {
                exceptionStr = `Failed to receive first packet within ${maxTimeMsBeforeFirstPacketExpected}ms`;
                transferOutcome = 'FAILED_TO_START';
            } else {
                transferOutcome = 'UNKNOWN_ERROR';
                exceptionStr = `Unexpected error: ${err}`;
            }
            logger.error(exceptionStr);
        }

        const ended_at = new Date();
        this.measurementCallbacks.historical.delete(callbackId);
        LOCKS.HistoricalDataAcquisitionInProgress.release();

        if (!exception) {
            computedHistorical = computeHistoricalInfo(receivedPackets);
        }

        assert(!!deviceRecordId, 'Device is unset!');
        const dataTransferRecord = (
            await drizzleDb
                .insert(deviceDataTransferRecordsTable)
                .values({
                    device: deviceRecordId,
                    device_check_in_id: device_check_in?.id,
                    triggered_at,
                    started_at,
                    ended_at,
                    status: transferOutcome,
                    consumedRunTimeMs: ended_at.getTime() - started_at.getTime(),
                    reqStartIdx,
                    maxBatchSize,
                    maxRunTimeMs,
                    reqSampleCount: reqSampleCount + '',
                    session_id: session?.id,
                    totalRequestsMadeCount,
                    exception: exceptionStr,
                    transfer_details: { totalSampleIdxRange: computedHistorical?.totalSampleIdxRange },
                })
                .returning()
        )[0];

        if (exception) {
            throw exception;
        }

        assert(!!computedHistorical, 'Failed to compute historical info');
        return {
            done,
            dataTransferRecord,
            receivedPackets,
            computedHistorical,
        };
    }

    public get deviceIdHexStr(): string {
        assert(!!this._deviceIdHexStr, '_deviceIdHexStr is not set');
        return this._deviceIdHexStr;
    }

    public async getDeviceIdHexStrAsync(): Promise<string> {
        if (this._deviceIdHexStr) {
            return this._deviceIdHexStr;
        }
        await this.getState();
        return this.deviceIdHexStr;
    }

    public async getDeviceLocalIDAsync(): Promise<number> {
        let local_id = this._state.SETTINGS.LOCAL_ID?.local_id;
        if (typeof local_id === 'number') {
            return local_id;
        }
        // This should automatically also copy the value to SETTINGS['LOCAL_ID']
        const localIdSetting = await this.readSetting('LOCAL_ID');
        assert(
            this._state.SETTINGS.LOCAL_ID?.local_id === localIdSetting.local_id,
            'Failed to retrieve / update LOCAL_ID',
        );
        return localIdSetting.local_id;
    }

    public async getDeviceRecord(opts?: { cache?: boolean }) {
        if (this._deviceRecord && opts?.cache) {
            return this._deviceRecord;
        }
        const deviceRecord = await drizzleDb
            .select()
            .from(deviceTable)
            .where(eq(deviceTable.deviceIdHex, this.deviceIdHexStr))
            .get();
        assert(!!deviceRecord, `No device record exists for ${this.deviceIdHexStr}`);
        this._deviceRecord = deviceRecord;
        return deviceRecord;
    }

    public async getDeviceRecordId(): Promise<string> {
        if (!this._deviceRecordId) {
            const deviceRecord = await this.getDeviceRecord();
            assert(!!deviceRecord, 'No device record exists');
            this._deviceRecordId = deviceRecord.id;
        }
        return this._deviceRecordId;
    }

    public async getLastRecordedSampleRecord(
        sensor_type_id: SensorID = SENSORS.ECG.id,
    ): Promise<LocalDBModels.RecordedSample | undefined> {
        const deviceRecordId = await this.getDeviceRecordId();
        const results = await drizzleDb
            .select()
            .from(recordedSamplesTable)
            .innerJoin(recordingSessionsTable, eq(recordedSamplesTable.session_id, recordingSessionsTable.id))
            .where(
                and(
                    eq(recordingSessionsTable.device, deviceRecordId),
                    eq(recordedSamplesTable.sensor_type_id, sensor_type_id),
                ),
            )
            .orderBy(desc(recordedSamplesTable.createdAt))
            .get();
        return results?.recorded_samples;
    }

    public async getECGSampleIndexes(): Promise<{
        recordedIdx: number;
        maxSeenIdx: number;
    }> {
        const lastRecordedSample = await this.getLastRecordedSampleRecord(SENSORS.ECG.id);
        const recordedIdx = lastRecordedSample?.sample_id_end || 0;

        // TODO - ask C2G team if there is a more optimal firmware integration for fetching this
        // in the meantime, fetching a little bit of live data should enable us to get the current
        // sample index
        await runLiveDataStream({ maxDurationSeconds: 1, userInitiated: false });
        assert(liveDataStreamState.lastSampleIdxReceived !== null, 'Could not retrieve latest sample IDX');
        const maxLiveSampleIdx = liveDataStreamState.lastSampleIdxReceived;

        return {
            recordedIdx,
            maxSeenIdx: Math.max(recordedIdx, maxLiveSampleIdx),
        };
    }

    public static async getLiveDataUsage(deviceRecord: LocalDBModels.Device): Promise<LiveDataUsage> {
        const deviceRecordId = deviceRecord.id;

        const liveDataUsageEntries = await drizzleDb.query.liveDataStreamUsageTable.findMany({
            columns: {
                id: true,
                started_at: true,
                ended_at: true,
                user_initiated: true,
            },
            where: eq(liveDataStreamUsageTable.device, deviceRecordId),
            orderBy: desc(liveDataStreamUsageTable.started_at),
        });
        const counts = {
            system: {
                total: 0,
                today: 0,
                lastHour: 0,
            },
            user: {
                total: 0,
                today: 0,
                lastHour: 0,
            },
        };
        const lastUsedStamps = {
            system: {
                ms: 0,
            },
            user: {
                ms: 0,
            },
        };

        const now = dayjs(new Date());
        const startOfDayMs = now.startOf('day').valueOf();
        const hourAgoMs = now.subtract(1, 'hour').valueOf();

        for (const entry of liveDataUsageEntries) {
            const usageType = entry.user_initiated ? 'user' : 'system';
            const subCounts = counts[usageType];
            subCounts.total++;
            const subLastUsedStamps = lastUsedStamps[usageType];
            const entryStartMs = entry.started_at.getTime();
            if (entryStartMs > subLastUsedStamps.ms) {
                subLastUsedStamps.ms = entryStartMs;
            }
            if (entryStartMs >= startOfDayMs) {
                subCounts.today++;
            }
            if (entryStartMs >= hourAgoMs) {
                subCounts.lastHour++;
            }
        }

        // Cap usage at 10x a day
        if (counts.user.today < 10) {
            return { counts, userUsageRateLimitHit: { limitHit: false } };
        }

        // Rate-limited until tomorrow
        return {
            counts,
            userUsageRateLimitHit: {
                limitHit: true,
                until: dayjs(lastUsedStamps.user.ms).endOf('day').add(1, 'minute'),
            },
        };
    }

    /**
     * Get whether or not the live data "demo" should be auto-run for this device,
     * when the user loads the dashboard
     */
    public async getShouldRunDashboardLiveDataDemo(): Promise<boolean> {
        // Check cached value first
        if (this._userDemoAlreadyExecuted) {
            return false;
        }
        const deviceRecord = await this.getDeviceRecord();
        const liveDataUsageCounts = await DeviceUtils.getLiveDataUsage(deviceRecord);
        if (liveDataUsageCounts.counts.user.total > 0) {
            // Cache
            this._userDemoAlreadyExecuted = true;
            return false;
        }

        return true;
    }

    /**
     * Performs a "check-in" with the HMD to:
     * A) Check if connected at all (!)
     * B) If connected, get device info critical to operation
     * C) Keep a log of both of the above in the local DB, so they
     *    don't have to be constantly re-checked
     */
    public async checkIn({ initiator, forceCheck = false }: { forceCheck?: boolean; initiator: CheckInInitiator }) {
        // TODO move this const elsewhere
        const MAX_CHECK_IN_WAIT_MS = 1000 * 60 * 30;
        const deviceRecordId = await this.getDeviceRecordId();

        // Do we need to refresh based on time since last check-in?
        let isFreshCheckIn = false;
        let lastCheckIn = await drizzleDb.query.deviceCheckInTable.findFirst({
            where: eq(deviceCheckInTable.device, deviceRecordId),
            orderBy: [desc(deviceCheckInTable.modifiedAt)],
        });

        if (
            forceCheck ||
            !lastCheckIn ||
            Date.now() - lastCheckIn.createdAt.getMilliseconds() >= MAX_CHECK_IN_WAIT_MS
        ) {
            isFreshCheckIn = true;
            let connection_details: LocalDBModels.DeviceCheckIn['connection_details'] = null;
            const connected = !!bleState.hmd;
            if (connected) {
                const BATTERY_STATUS = await this.readSetting('BATTERY_STATUS');
                const MEMORY_STATUS = await this.readSetting('MEMORY_STATUS');
                const rssi = (await this.device.readRSSI()).rssi || Number.MAX_SAFE_INTEGER;
                connection_details = {
                    rssi,
                    BATTERY_STATUS,
                    MEMORY_STATUS,
                };
            }
            const insertQuery = drizzleDb.insert(deviceCheckInTable).values({
                device: deviceRecordId,
                connected,
                connection_details,
                initiator,
                appStateStatus: AppState.currentState,
            });
            const insertResponse = await insertQuery.returning();
            lastCheckIn = insertResponse[0];
        }

        return {
            deviceCheckIn: lastCheckIn,
            isFreshCheckIn,
        };
    }

    public teardown() {
        if (this.tornDown) {
            return;
        }
        this.logger.debug('Tearing down device utils instance');
        this.tornDown = true;
        this.settingWriteCallbacks = new Map();
        this.settingChangeCallbacks = new Map();
        this.measurementCallbacks = {
            historical: new Map(),
            live: new Map(),
        };
        Object.values(this.subs).forEach((sub) => sub.remove());
    }

    public async simulate(evtType: 'fall' | 'step') {
        if (!(IS_DEV || IS_TEST)) {
            throw new Error('Use of simulate methods is not permitted in non-dev/test mode');
        }
        let encodedCharValBase64 = '';
        const transaction_id = getNewTransactionId();
        const source_dev = await this.getDeviceLocalIDAsync();
        const mockIds = {
            source_dev,
            dest_dev: DCD_SOURCE_DEV,
        };
        if (evtType === 'fall') {
            const currentFallCount = this.state.SETTINGS['FALL_COUNT']?.fall_count || 0;
            encodedCharValBase64 = dataViewToBase64(
                SETTINGS.FALL_COUNT.handlers.read.response.createBLEPayload({
                    ...mockIds,
                    payload_data: {
                        transaction_id,
                        setting_id: SETTINGS.FALL_COUNT.id,
                        result_code: 'OK',
                        value: {
                            fall_count: currentFallCount + 1,
                        },
                        value_length: 0,
                    },
                }),
            );
        } else if (evtType === 'step') {
            const currentStepCount = this.state.SETTINGS['STEP_COUNT']?.step_count || 0;
            encodedCharValBase64 = dataViewToBase64(
                SETTINGS.STEP_COUNT.handlers.read.response.createBLEPayload({
                    ...mockIds,
                    payload_data: {
                        transaction_id,
                        setting_id: SETTINGS.FALL_COUNT.id,
                        result_code: 'OK',
                        value: {
                            step_count: currentStepCount + 1,
                        },
                        value_length: 0,
                    },
                }),
            );
        }

        return this.handleBleChar(null, { value: encodedCharValBase64 });
    }
}

export type WrappedDevice = BLEDevice & {
    utils: DeviceUtils;
};

export const wrapDevice = (config: WrappedDeviceConfig): WrappedDevice => {
    const utils = new DeviceUtils(config);
    return assignIn(config.device, { utils });
};
