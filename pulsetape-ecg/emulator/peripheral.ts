import { type ParsedData, type ParsedWrapper, type SensorID, type SensorType } from '@/common/ble_spec/ble_types';

import type { Sensor } from '@/common/ble_spec/ble_spec-sensors';
import { encodeSamplesToHistoricalBlocks, SENSORS } from '@/common/ble_spec/ble_spec-sensors';
import type {
    ParsedSettingReadRequestWrapper,
    ParsedSettingWriteRequestWrapper,
    XMDSetting__Readable,
    XMDSettingToParsedReadShape,
    XMDSettingToParsedWriteRequest,
    XMDSettingToParsedWriteShape,
} from '@/common/ble_spec/ble_spec-settings';
import {
    encodeDeviceIdHex,
    OperatingModes,
    parseDeviceId,
    parseSettingReadRequestWrapper,
    parseSettingWriteRequestWrapper,
    SETTINGS,
} from '@/common/ble_spec/ble_spec-settings';
import { IS_TEST, withLastUpdated, WithLastUpdated } from '@/common/isomorphic';
import { BLELogger } from '@/common/logging';
import {
    CRITICAL_BATTERY_DISCHARGE_THRESHOLD,
    LOW_BATTERY_DISCHARGE_THRESHOLD,
    VALID_FIRMWARE_VERSIONS,
} from '@/constants';
import { NotImplementedError, PeripheralType } from '@/types';
import { Logger } from '@logtape/logtape';
import { assert, delay, isEqual, Mutex, pick, random, shuffle } from 'es-toolkit';
import { padEnd, uniqueId } from 'es-toolkit/compat';
import type { Characteristic } from 'react-native-ble-plx';
import { hex_md5 } from 'react-native-uuid/dist/md5';
import { Merge, SetRequired, Writable } from 'type-fest';

const PERIPHERAL_MAIN_LOOP_LOCKS_BY_DEVICE_ID = {} as Record<string, Mutex>;

// buff size
// ST M95P32-IXMGT
// has 8192 pages * 512 bytes = 4_194_304 bytes

/**
 * Based on the ST M95P32-IXMGT spec:
 *     8192 pages * 512 bytes = 4_194_304 bytes
 * However, this is set a bit higher to account for the fact that the actual
 * firmware is likely using bit-packing + diff format to squeeze some extra
 * samples in there, which the simulator / emulator does not use.
 *
 * 5_760_000 is equal to 2 hours of storage, assuming a 400hz sample rate and int16s
 */
const DEFAULT_MAX_BUFF_SIZE_BYTES = 5_760_000;

const statesByPercentage: Array<XMDSettingToParsedReadShape['MEMORY_STATUS']> = [
    { ram_level: 0, flash_level: 0 },
    { ram_level: 1, flash_level: 0 },
    { ram_level: 2, flash_level: 0 },
    { ram_level: 2, flash_level: 1 },
    { ram_level: 2, flash_level: 2 },
];

export interface PeripheralManagerConfig {
    deviceName: string;
    deviceIdHexStr: string;
    deviceMAC: string;
    initialRssi: number;
    type: PeripheralType;
    dataStreams: ParsedData;
    internalMemoryMaxBytes: number;
    maxBatteryLevelInDays: number;

    silent: boolean;
    /**
     * The minimum amount of time a work cycle should take, before being allowed
     * to repeat
     **/
    minLoopIntervalMs: number;
    /**
     * If simulated data streams should start over at their beginning if the
     * end is reach.
     *
     * @default true
     */
    loopSamplePlayback: boolean;
    /**
     * If true, the data stream will emit an unusable ECG stream on the very first
     * live data read, which should trigger a failure of the signal quality check
     *
     * @default true
     */
    emitBadSignalOnFirstRead: boolean;
}

export type MinimalPeripheralManagerConfig = SetRequired<Partial<PeripheralManagerConfig>, 'dataStreams'>;

type StreamType = keyof ParsedData;

type EncodedPlaybackSamples<ST extends StreamType> = {
    payload: DataView;
    internal: {
        samples: ParsedData[ST]['samples'];
        sampleCount: number;
        startIdx: number;
        endIdx: number;
    };
};

/**
 * Raw data streams, with attached tracking metadata (playback position)
 */
type DataStreamsWithTrackers = {
    [ST in StreamType]: ParsedData[ST] & {
        bufferedSamples: Array<EncodedPlaybackSamples<ST>>;
        sampleCount: number;
        /**
         *
         */
        currentIdx: number;
        virtualStartIdx: number;
        virtualCurrentIdx: number;
        currentOffsetMs: number;
        lastActualIdxSent: number;
        lastActualTimeSentMs: number;
    };
};

/**
 * A base class to manage a simulated or mocked peripheral
 *
 * Any logic that is dependent on the implementation details of the BLE stack
 * itself (such as RSSI, advertising packets, etc.) should go in the customized
 * class that extends this, otherwise if the logic is agnostic of connection
 * (e.g., simulated battery life logic) it should go in the base class.
 */
export abstract class PeripheralManagerBase {
    protected _connectionState: WithLastUpdated<boolean>;
    protected _usedMemoryBufferByteCount = 0;
    protected _previousDisconnectInitiator?: 'device' | 'app' = undefined;
    protected _stepCount = 0;
    protected _fallCount = 0;
    protected _liveDataUsageCount = 0;
    protected _config: PeripheralManagerConfig;
    protected _deviceIdView: DataView;
    protected _deviceIdHexStr: string;
    protected _settings: Merge<
        Partial<Writable<XMDSettingToParsedReadShape> & Writable<XMDSettingToParsedWriteShape>>,
        { SAMPLE_RATE?: Partial<Record<SensorType, XMDSettingToParsedReadShape['SAMPLE_RATE']>> }
    >;
    protected _sampleRatesBySensor: Array<{
        sensor_type: SensorType;
        sensor_id: SensorID;
        sample_rate: number;
    }>;
    protected _batteryLevel = 100;
    protected _isAuthenticated = false;
    /**
     * Use with caution; this should terminate the entire main loop if set to true,
     * cancelling all timers
     */

    protected _killed = false;
    private _mainLoopRunning = withLastUpdated(false);
    private _mainLoopLock: Mutex;
    protected _lastTurnOnTimeMs = 0;
    private _lastWorkTickTimeMs: number | null = null;

    protected _notifyCallbacks: Set<(data: DataView) => void> = new Set();

    protected _timestampMsOfFirstBoot = 0;

    public logger: Logger;

    public readonly dataStreams: DataStreamsWithTrackers;

    constructor(
        _config: MinimalPeripheralManagerConfig,
        protected _initialSettings: Partial<XMDSettingToParsedReadShape>,
    ) {
        const deviceType = _config?.type || 'HMD';
        const deviceName = _config?.deviceName || `PT-${deviceType.toLowerCase()}-EMU${Date.now()}`;
        const deviceMAC = _config.deviceMAC || `${padEnd(uniqueId(), 8, '0')}-abcd-89ef-01e2-f34a567bc8de`;
        const deviceIdHexStr = _config.deviceIdHexStr || hex_md5(deviceMAC).slice(16);
        this._deviceIdHexStr = deviceIdHexStr;
        this._config = {
            deviceName,
            deviceMAC,
            deviceIdHexStr,
            type: deviceType,
            initialRssi: -82,
            internalMemoryMaxBytes: _config.internalMemoryMaxBytes || DEFAULT_MAX_BUFF_SIZE_BYTES,
            maxBatteryLevelInDays: _config.maxBatteryLevelInDays || 14,
            dataStreams: _config.dataStreams,
            silent: typeof _config.silent === 'boolean' ? _config.silent : false,
            minLoopIntervalMs: _config.minLoopIntervalMs || 25,
            loopSamplePlayback: typeof _config.loopSamplePlayback === 'boolean' ? _config.loopSamplePlayback : true,
            emitBadSignalOnFirstRead:
                typeof _config.emitBadSignalOnFirstRead === 'boolean' ? _config.emitBadSignalOnFirstRead : false,
        };
        this._deviceIdView = encodeDeviceIdHex(deviceIdHexStr);
        const mainLoopMutex = new Mutex();
        this._mainLoopLock = mainLoopMutex;
        PERIPHERAL_MAIN_LOOP_LOCKS_BY_DEVICE_ID[deviceMAC] = mainLoopMutex;
        this._connectionState = withLastUpdated(false);
        const _this = this;
        this._settings = {
            ..._initialSettings,
            BATTERY_STATUS: {
                level: 100,
            },
            get CURRENT_TIME() {
                return {
                    current_time: Date.now(),
                };
            },
            LOCAL_ID: {
                local_id: 0,
            },
            get DEVICE_ID() {
                return parseDeviceId(_this._deviceIdView);
            },
            get STEP_COUNT() {
                return {
                    step_count: ++_this._stepCount,
                };
            },
            get FALL_COUNT() {
                return {
                    fall_count: ++_this._fallCount,
                };
            },
            ENABLE_MEAS_FLOW: {
                status: 0,
            },
            get AUTH_DATA() {
                return new DataView(new ArrayBuffer(16));
            },
            AUTH1: new DataView(new ArrayBuffer(16)),
            AUTH2: new DataView(new ArrayBuffer(32)),
            SYSTEM_INFORMATION: {
                firmware_version: VALID_FIRMWARE_VERSIONS[VALID_FIRMWARE_VERSIONS.length - 1],
                manufacturing_data: new DataView(new ArrayBuffer(24)),
                serial: new DataView(new ArrayBuffer(8)),
            },
            MEMORY_STATUS: {
                ram_level: 0,
                flash_level: 0,
            },
            OPERATING_MODE: {
                mode: OperatingModes.Un_Configured_Default,
            },
            SAMPLE_RATE: {},
        };

        // Per-sensor sample rates, emitted as separate packets (like the real firmware)
        this._sampleRatesBySensor = [
            {
                sensor_type: SENSORS.ECG.type,
                sensor_id: SENSORS.ECG.id,
                sample_rate: _config.dataStreams.ecg.sampleRateInHz / 0.01,
            },
            {
                sensor_type: SENSORS.ACCELEROMETER.type,
                sensor_id: SENSORS.ACCELEROMETER.id,
                sample_rate: _config.dataStreams.accelerometer.sampleRateInHz / 0.01,
            },
        ];

        this.dataStreams = (Object.keys(_config.dataStreams) as unknown as (keyof DataStreamsWithTrackers)[]).reduce(
            (acc, curr) => {
                const stream = _config.dataStreams[curr];
                const dataStream: DataStreamsWithTrackers[typeof curr] = {
                    ...stream,
                    bufferedSamples: [],
                    sampleCount: stream.samples.length,
                    currentIdx: 0,
                    virtualStartIdx: 0,
                    virtualCurrentIdx: 0,
                    currentOffsetMs: 0,
                    lastActualIdxSent: 0,
                    lastActualTimeSentMs: Date.now(),
                };
                return {
                    ...acc,
                    [curr]: dataStream,
                };
            },
            {} as DataStreamsWithTrackers,
        );

        this.logger = BLELogger.getChild('Peripheral').getChild(deviceIdHexStr);
    }

    protected async _main() {
        if (this._mainLoopRunning._value || this._mainLoopLock.isLocked) {
            return;
        }
        await this._mainLoopLock.acquire();
        this._mainLoopRunning.value = true;
        const batteryLifeInMs = this._config.maxBatteryLevelInDays * 24 * 60 * 60 * 1000;
        const onePercentBatteryInMs = batteryLifeInMs * 0.01;
        let accumulatedWorkTimeMs = 0;

        this.logger.info('🚀 Starting main loop');
        this.logger.info(pick(this._config, ['deviceName', 'deviceMAC']));

        while (!this._killed && this._batteryLevel > 0) {
            const workStartMs = Date.now();

            // Actually do the work, with a minimum amount of time to avoid
            // hogging the main event loop
            try {
                await Promise.all([this._onTickDoWork(), delay(this.config.minLoopIntervalMs)]);
            } catch (err) {
                console.error(err);
                await delay(this.config.minLoopIntervalMs);
            }

            // Check if we should decrease battery level a percent
            accumulatedWorkTimeMs += Date.now() - workStartMs;
            if (accumulatedWorkTimeMs > onePercentBatteryInMs) {
                this._batteryLevel--;
                this.logger.trace(`🔋 Battery decremented - current = ${this._batteryLevel}`);
                accumulatedWorkTimeMs = 0;
            }

            const timeSinceLastLoopMs = workStartMs - this._mainLoopRunning.lastUpdatedMs;
            if (timeSinceLastLoopMs >= 1000 * 30) {
                this.logger.trace('30 seconds elapsed in simulator');
                this._mainLoopRunning.value = true;
            }
        }
        // Teardowns are a normal part of tests, so this adds a lot of noise to logging
        !IS_TEST &&
            this.logger.warn('🚨 EXITED MAIN LOOP!', {
                killed: this._killed,
                batteryLevel: this._batteryLevel,
            });
        this._mainLoopRunning.value = false;
        this._mainLoopLock.release();
    }

    protected _addNotifySubscription(callback: (data: DataView) => void) {
        this._notifyCallbacks.add(callback);
        return {
            remove: () => {
                this._notifyCallbacks.delete(callback);
            },
        };
    }

    /**
     * Generic handler / router for any incoming parsed packet, which will handle
     * crafting a response if necessary and triggering subscribers
     */
    protected _handleParsedPacketWrapper(parsedWrapper: ParsedWrapper) {
        // READ _request_ (not response)
        if (parsedWrapper.payload_type === 'PAYLOAD_SETTING_READ') {
            const settingReadRequest = parseSettingReadRequestWrapper(parsedWrapper);
            const settingId = settingReadRequest.payload_data.setting_id;
            const settingKey = Object.values(SETTINGS).find((s) => s.id === settingId)?.key as
                | undefined
                | XMDSetting__Readable['key'];
            if (!settingKey) {
                throw new Error(`Could not find matching setting interface for setting ID ${settingId}`);
            }
            const setting = SETTINGS[settingKey];
            if (!('handlers' in setting && 'read' in setting.handlers)) {
                throw new Error(`Setting ${settingKey} (ID = ${settingId}) does not support reads!`);
            }
            // SAMPLE_RATE is special: the real firmware sends one packet per sensor
            // in non-guaranteed order, so we emulate that by emitting multiple responses
            if (settingKey === 'SAMPLE_RATE') {
                for (const sensorRate of shuffle(this._sampleRatesBySensor)) {
                    this._emitSettingReadResponse({
                        settingKey: 'SAMPLE_RATE',
                        settingValue: sensorRate,
                        settingReadRequest,
                    });
                }
            } else {
                const settingValue = this._settings[settingKey];
                if (settingValue === undefined) {
                    throw new Error(
                        `Tried to generate a read response for ${settingKey} (ID = ${settingId}), but setting value does not exist in state`,
                    );
                }
                this._emitSettingReadResponse({
                    settingKey,
                    settingValue,
                    settingReadRequest,
                });
            }
        }
        // WRITE _request_ (not response)
        else if (parsedWrapper.payload_type === 'PAYLOAD_SETTING_WRITE') {
            const settingWriteRequest = parseSettingWriteRequestWrapper(parsedWrapper);
            const settingId = settingWriteRequest.payload_data.setting_id;
            const settingKey = Object.values(SETTINGS).find((s) => s.id === settingId)?.key as
                | undefined
                | keyof XMDSettingToParsedWriteShape;
            if (!settingKey) {
                throw new Error(`Could not find matching setting interface for setting ID ${settingId}`);
            }

            const setting = SETTINGS[settingKey];
            if (!('write' in setting.handlers)) {
                throw new Error(`Setting ${settingKey} (ID = ${settingId}) does not support writes!`);
            }

            const encoded = setting.handlers.write.request.parseBLEPayload(parsedWrapper);
            this.logger.debug(`Setting ${settingKey} to {value}`, {
                value: encoded.payload_data.value,
            });

            if (setting.key === 'READ_MEAS_HIST') {
                assert('sample_id_start' in encoded.payload_data.value, 'Invalid payload');
                this.handleReadMeasurementHistoryRequest(
                    encoded as XMDSettingToParsedWriteRequest['READ_MEAS_HIST'],
                ).catch((err) => this.logger.error(err));
            } else {
                // @ts-expect-error
                this._settings[settingKey] = encoded.payload_data.value;
            }

            // Live data stream
            if (setting.key === 'ENABLE_MEAS_FLOW' && 'status' in encoded.payload_data.value) {
                const newState = encoded.payload_data.value.status === 1 ? 'ENABLE' : 'DISABLE';
                if (newState === 'ENABLE') {
                    this._liveDataUsageCount++;
                }
            }

            // !!! Power OFF command received!
            if (setting.key === 'OPERATING_STATE' && 'state' in encoded.payload_data.value) {
                const newState = encoded.payload_data.value.state === 1 ? 'OFF' : 'ON';
                if (newState !== 'OFF') {
                    throw new Error(
                        'Received setting write request to set device ON / state = 0. This does not make sense and is an invalid request.',
                    );
                }
                // Simulate complete device termination
                this.tearDown();
                return;
            }

            this._emitSettingWriteResponse({
                settingKey,
                settingWriteRequest,
            });
        }
    }

    protected _makeMockChar = (props?: Partial<Characteristic>) => {
        return { ...(props || {}) } as Characteristic;
    };

    /**
     * Generates and send a settings read / settings value, from the peripheral
     * to the DCD (via notify subscriptions)
     */
    private _emitSettingReadResponse<SettingKey extends keyof XMDSettingToParsedReadShape>({
        settingKey,
        settingValue,
        settingReadRequest,
    }: {
        settingKey: SettingKey;
        settingValue: XMDSettingToParsedReadShape[SettingKey];
        settingReadRequest: ParsedSettingReadRequestWrapper;
    }) {
        const setting = SETTINGS[settingKey];
        const readResponse = setting.handlers.read.response.createBLEPayload({
            source_dev: settingReadRequest.dest_dev,
            dest_dev: settingReadRequest.source_dev,
            payload_data: {
                result_code: 'OK',
                setting_id: setting.id,
                transaction_id: settingReadRequest.payload_data.transaction_id,
                // @ts-expect-error Need to clean up this type inference
                value: settingValue,
                // @TODO
                value_length: 0,
            },
        });
        this._notifyCallbacks.forEach((cb) => cb(readResponse));
    }

    private _emitSettingWriteResponse<SettingKey extends keyof XMDSettingToParsedWriteShape>({
        settingKey,
        settingWriteRequest,
    }: {
        settingKey: SettingKey;
        settingWriteRequest: ParsedSettingWriteRequestWrapper;
    }) {
        const setting = SETTINGS[settingKey];
        const writeResponse = setting.handlers.write.response.createBLEPayload({
            source_dev: settingWriteRequest.dest_dev,
            dest_dev: settingWriteRequest.source_dev,
            payload_data: {
                result_code: 'OK',
                setting_id: setting.id,
                transaction_id: settingWriteRequest.payload_data.transaction_id,
            },
        });
        this._notifyCallbacks.forEach((cb) => cb(writeResponse));
    }

    /**
     * Returns a slice of samples, based on time instead of index
     */
    private getPlaybackSamplesBetween<ST extends StreamType>(
        streamType: ST,
        startOffsetTimeMs: number,
        endOffsetTimeMs: number,
    ): EncodedPlaybackSamples<ST> | null {
        const StreamTypeToSensor: Record<StreamType, Sensor> = {
            ecg: SENSORS.ECG,
            accelerometer: SENSORS.ACCELEROMETER,
            gyro: SENSORS.GYRO,
            stereoMic: SENSORS.STEREO_MIC,
            temp: SENSORS.PATIENT_TEMP,
        };
        const sensor = StreamTypeToSensor[streamType];
        const stream = this.dataStreams[streamType];
        let samples: (typeof stream)['samples'] = [];
        let startIdx: number | null = null;
        let endIdx: number | null = null;
        const timestamp_relative_ms = startOffsetTimeMs;

        for (let idx = 0; idx < stream.samples.length; idx++) {
            const streamSample = stream.samples[idx];
            if (streamSample.offsetMs >= endOffsetTimeMs) {
                break;
            } else if (streamSample.offsetMs < startOffsetTimeMs) {
                continue;
            }
            if (startIdx === null) {
                startIdx = stream.virtualStartIdx + idx;
            }
            endIdx = stream.virtualStartIdx + idx;
            // @ts-expect-error Incorrect inference
            samples.push(streamSample);
        }

        if (startIdx === null || endIdx === null) {
            return null;
        }

        // Separately constructing this here for better type-inference
        const payloadData = {
            sensor_id: sensor.id,
            sensor_type: sensor.type,
            sample_id_start: startIdx,
            timestamp_relative_ms,
        } satisfies Omit<Parameters<typeof sensor.handlers.createBLEPayload>[0]['payload_data'], 'data'>;

        const blePayload = sensor.handlers.createBLEPayload({
            source_dev: 0,
            dest_dev: 0,
            payload_data: {
                ...payloadData,
                // @ts-expect-error Incorrect inference
                data: samples.map((s) => s.value),
            },
        });

        return {
            internal: {
                samples,
                sampleCount: samples.length,
                startIdx,
                endIdx,
            },
            payload: blePayload,
        };
    }

    private async handleReadMeasurementHistoryRequest(request: XMDSettingToParsedWriteRequest['READ_MEAS_HIST']) {
        const { sensor_type, sample_count, sample_id_start, sensor_id } = request.payload_data.value;
        if (sensor_type !== SENSORS.ECG.type) {
            throw new NotImplementedError('Only ECG memory buffers are supported');
        }

        // Map memory buffer to maps of sample idx -> value and sample idx -> offsetMs
        const buffSampleByIdx = new Map<number, number | null>();
        const buffOffsetMsByIdx = new Map<number, number>();
        for (const curr of this.dataStreams.ecg.bufferedSamples) {
            const { samples, startIdx } = curr.internal;
            samples.forEach((s, sampleOffset) => {
                const idx = startIdx + sampleOffset;
                buffSampleByIdx.set(idx, s.value);
                buffOffsetMsByIdx.set(idx, s.offsetMs);
            });
        }

        // Reconstruct samples, using null values for missing values / outside memory range
        const allSamples: Array<number | null> = [];
        let sampleIdPointer = sample_id_start;
        while (allSamples.length < sample_count) {
            allSamples.push(buffSampleByIdx.get(sampleIdPointer) ?? null);
            sampleIdPointer++;
        }

        if (!allSamples.length) {
            return;
        }

        // Compute timestamp_relative_ms from the buffered sample timing data
        const sampleRateHz = this.dataStreams.ecg.sampleRateInHz;
        let timestamp_relative_ms: number | undefined;
        const firstSampleOffsetMs = buffOffsetMsByIdx.get(sample_id_start);
        if (firstSampleOffsetMs !== undefined) {
            timestamp_relative_ms = Math.round(firstSampleOffsetMs);
        } else {
            // First requested sample isn't in buffer; find nearest known sample and extrapolate
            let found = false;
            for (let i = sample_id_start + 1; i < sample_id_start + sample_count; i++) {
                const knownOffsetMs = buffOffsetMsByIdx.get(i);
                if (knownOffsetMs !== undefined) {
                    timestamp_relative_ms = Math.round(knownOffsetMs - (i - sample_id_start) * (1000 / sampleRateHz));
                    found = true;
                    break;
                }
            }
            if (!found) {
                // No samples in buffer for this range; estimate from sample rate
                timestamp_relative_ms = Math.round(sample_id_start * (1000 / sampleRateHz));
            }
        }

        assert(timestamp_relative_ms !== undefined, 'timestamp_relative_ms was not calculated');

        // Encode samples as historical payloads
        const packets = encodeSamplesToHistoricalBlocks({
            ...request,
            sensor_id,
            sensor_type,
            sample_id_start,
            allSamples,
            sampleRateHz,
            timestamp_relative_ms,
        });

        for (const packet of packets.encodedWrappers) {
            this._notifyCallbacks.forEach((cb) => cb(packet));
            await delay(20);
        }
    }

    private async _onTickDoWork() {
        const nowMs = Date.now();

        if (this._lastWorkTickTimeMs === null) {
            // This is the very first loop; no samples yet
            this._lastWorkTickTimeMs = nowMs;
            return;
        }

        for (const stream of Object.values(this.dataStreams)) {
            const elapsedMs = nowMs - this._lastWorkTickTimeMs;
            let startOffsetMs = stream.currentOffsetMs;
            // How much realtime has elapsed since last batch of sample replay?
            let endOffSetMs = startOffsetMs + elapsedMs;

            if (endOffSetMs > stream.offsetMsRange.endOffsetMs) {
                if (this._config.loopSamplePlayback) {
                    this.logger.trace(`Looping stream ${stream.type} - resetting index`);
                    stream.virtualStartIdx = stream.virtualStartIdx + stream.currentIdx;
                    stream.currentIdx = 0;
                    stream.currentOffsetMs = 0;
                    startOffsetMs = 0;
                    endOffSetMs = elapsedMs;
                } else {
                    this.logger.error(`Stream ${stream.type} reached end of samples - stopping playback`);
                    continue;
                }
            }

            // Get samples to send, encoded as a single payload
            const samplesToPlayback = this.getPlaybackSamplesBetween(stream.type, startOffsetMs, endOffSetMs);
            stream.currentOffsetMs = endOffSetMs;

            if (!samplesToPlayback) {
                continue;
            }

            const currentIdx = samplesToPlayback.internal.endIdx;
            stream.currentIdx = currentIdx;
            stream.virtualCurrentIdx += samplesToPlayback.internal.sampleCount;
            if (this._settings.ENABLE_MEAS_FLOW?.status === 1) {
                stream.lastActualTimeSentMs = nowMs;
                stream.lastActualIdxSent = currentIdx;
                let liveDataSamples = samplesToPlayback.payload;

                // Used to simulate a failed initial positioning attempt during
                // device setup, and then a subsequence success after re-positioning
                if (this._config.emitBadSignalOnFirstRead && this._liveDataUsageCount < 2 && stream.type === 'ecg') {
                    const badSignalValues: number[] = new Array(samplesToPlayback.internal.sampleCount)
                        .fill(null)
                        .map(() => random(1, 4));
                    liveDataSamples = SENSORS.ECG.handlers.createBLEPayload({
                        source_dev: 0,
                        dest_dev: 0,
                        payload_data: {
                            sensor_id: SENSORS.ECG.id,
                            sensor_type: SENSORS.ECG.type,
                            sample_id_start: samplesToPlayback.internal.startIdx,
                            data: badSignalValues,
                            timestamp_relative_ms: Math.round(startOffsetMs),
                        },
                    });
                }

                this._notifyCallbacks.forEach((cb) => cb(liveDataSamples));
            }

            if (!this.memoryFull) {
                // Only ECG buffered at the moment
                if (stream.type === 'ecg') {
                    this._usedMemoryBufferByteCount += samplesToPlayback.internal.sampleCount * 2;
                    stream.bufferedSamples.push(samplesToPlayback as EncodedPlaybackSamples<typeof stream.type>);
                }
            }

            // Check memory buffer, to see if we need to update the mock status
            const percentageOfMemoryUsed = Math.min(
                1,
                this._usedMemoryBufferByteCount / this._config.internalMemoryMaxBytes,
            );
            const memoryStateIdx = Math.floor(percentageOfMemoryUsed * (statesByPercentage.length - 1));
            const updatedMemoryState = statesByPercentage[memoryStateIdx];
            if (!isEqual(updatedMemoryState, this._settings.MEMORY_STATUS)) {
                this.logger.warn(
                    `💾 Memory buffer fill status changed: ${JSON.stringify(updatedMemoryState, null, 2)}`,
                );
                this._settings.MEMORY_STATUS = updatedMemoryState;
            }
        }

        this._lastWorkTickTimeMs = nowMs;
    }

    /**
     * Reminder: If you override this method, make sure to call super method as part of it
     */
    protected async _handleDisconnectFlow(initiator: 'device' | 'app'): Promise<void> {
        this._previousDisconnectInitiator = initiator;
    }

    public simulate = {
        lowMemory: () => {
            this._settings.MEMORY_STATUS = {
                ram_level: 1,
                flash_level: 1,
            };
        },
        fullMemory: () => {
            this._settings.MEMORY_STATUS = {
                ram_level: 2,
                flash_level: 2,
            };
        },
        lowBattery: () => {
            this._settings.BATTERY_STATUS = {
                level: LOW_BATTERY_DISCHARGE_THRESHOLD - 1,
            };
        },
        criticalBattery: () => {
            this._settings.BATTERY_STATUS = {
                level: CRITICAL_BATTERY_DISCHARGE_THRESHOLD - 1,
            };
        },
        hmdInitiatedDisconnect: () => {
            return this._handleDisconnectFlow('device');
        },
        dcdInitiatedDisconnect: () => {
            return this._handleDisconnectFlow('app');
        },
    };

    public get batteryLevel() {
        return this._batteryLevel;
    }

    public get config() {
        return this._config;
    }

    public get deviceIdHexStr() {
        return this._deviceIdHexStr;
    }

    public get memoryFull() {
        return isEqual(this._settings.MEMORY_STATUS, {
            ram_level: 2,
            flash_level: 2,
        });
    }

    public clearMemory() {
        for (const stream of Object.values(this.dataStreams)) {
            stream.bufferedSamples = [];
        }
        this._usedMemoryBufferByteCount = 0;
        this._settings.MEMORY_STATUS = {
            flash_level: 0,
            ram_level: 0,
        };
    }

    /**
     * Async to match expected shape of true BLE device API
     */
    public async isConnected(): Promise<boolean> {
        return this._isConnectedSync();
    }

    /**
     * Should only be used to check internal state, not by the actual app
     */
    protected _isConnectedSync(): boolean {
        return this._connectionState.value === true;
    }

    /**
     * Performs any cleanup necessary if the entire manager should be prepared
     * to be GC'ed or otherwise terminated
     *
     * Make sure to call the parent / super method if overriding!
     */
    public async tearDown(): Promise<void> {
        !IS_TEST && this.logger.warn(`⚠️ tearDown called; shutting down simulator loop`);
        this._killed = true;
    }

    public get killed(): boolean {
        return this._killed;
    }
}
