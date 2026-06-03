import type { OmitNever } from '@/types';
import { EncodingInputsError, UnexpectedByteLengthMismatch } from '@/types/errors';
import { invert, mapValues, merge, omit } from 'es-toolkit';
import { ValueOf } from 'type-fest';
import {
    InferPayloadShape,
    MinimalWrapperWithPayload,
    ParsedWrapper,
    PAYLOAD_TYPES,
    PayloadHandler,
    SensorID,
    SensorType,
} from './ble_types';
import {
    generateWrapper,
    PACKET_WRAPPER_HEADER_BYTE_LENGTH,
    readUint48LE,
    resolveBytesOrObjToWrapper,
    writeUint48LE,
} from './ble_utils';

export const RESULT_CODES = {
    0: 'OK',
    1: 'ERR',
    2: 'SETTING_UNKNOWN',
    3: 'SETTING_INVALID',
    4: 'MISSING',
    5: 'RC_NO_AUTH',
    6: 'RC_AUTH_ERROR',
} as const;
export type ResultCodeID = keyof typeof RESULT_CODES;
type ResultCode = (typeof RESULT_CODES)[ResultCodeID];
export const RESULT_CODE_ID_BY_KEY = mapValues(invert(RESULT_CODES), (v) => parseInt(v + '') as ResultCodeID);

// Aliases, for more clear readability
export type SettingReqOrResMetaData = {
    /**
     * ID that identifies this request. Used by the client to unambiguously correlate requests and responses. The server copies the value of this field to the Write Setting Response.
     */
    transaction_id: number;

    /**
     * ID of the setting
     */
    setting_id: number;
};

type ParsedReadSettingResponsePayload<SettingValueType> = SettingReqOrResMetaData & {
    result_code: ResultCode;
    value: SettingValueType;
    value_length: number;
};

type ParsedWriteSettingResponsePayload = SettingReqOrResMetaData & {
    result_code: ResultCode;
};

type ParsedReadSettingRequestPayload = SettingReqOrResMetaData;
type ParsedWriteSettingRequestPayload<SettingValueType> = SettingReqOrResMetaData & {
    value: SettingValueType;
};

/**
 * Composed of: [transaction_id, setting_id, result_code, value_length]
 */
export const READ_SETTING_RESPONSE_HEADER_BYTE_LENGTH = 8;

/**
 * Takes parsed (non-raw) settings data, runs it through an encoder callback, and
 * produces a wrapped setting packet with the contents.
 *
 * @param payload_data The (minimal) inputs to the dataEncoder
 * @param dataEncoder The `dataEncoder` should take in a parsed settings object, and encode
 * it as an ***unwrapped*** payload_data object, as its raw form (DataView)
 * @returns A wrapped settings packet, as a raw DataView
 */
export const generateSettingsWrapperWithValue = <
    ParsedWrapperShape extends MinimalWrapperWithPayload<
        ParsedReadSettingResponsePayload<any> | ParsedWriteSettingRequestPayload<any>
    >,
    ParsedShape = InferPayloadShape<ParsedWrapperShape>['value'],
>(
    parsedWrapper: ParsedWrapperShape,
    dataEncoder?: (parsedShape: ParsedShape, fullWrapper: ParsedWrapperShape) => DataView,
) => {
    let payload_type: 'PAYLOAD_SETTING_READ_RESP' | 'PAYLOAD_SETTING_WRITE';
    const { dest_dev, source_dev, payload_data } = parsedWrapper;
    const commonResponseVals = [payload_data.transaction_id, payload_data.setting_id];

    if ('result_code' in payload_data) {
        payload_type = 'PAYLOAD_SETTING_READ_RESP';
        commonResponseVals.push(RESULT_CODE_ID_BY_KEY[payload_data.result_code]);
    } else {
        payload_type = 'PAYLOAD_SETTING_WRITE';
    }

    let encodedValueView: DataView | undefined = undefined;
    // If the value is a regular object (parsed, not raw bytes), but an encoder is passed in,
    // then call the encoder with the value, to get the encoded raw bytes
    if (!('result_code' in payload_data) || payload_data.result_code === 'OK') {
        if (!(payload_data.value instanceof DataView) && dataEncoder) {
            encodedValueView = dataEncoder(payload_data.value, parsedWrapper);
        } else if (payload_data.value instanceof DataView) {
            // If the value is already a DataView, use it directly
            encodedValueView = payload_data.value;
        }
        // This really shouldn't happen
        if (!encodedValueView) {
            throw new Error(`Couldn't figure out how to reconstruct encoded value from inputs`);
        }
    }
    const value_length = encodedValueView?.byteLength || 0;
    commonResponseVals.push(value_length);
    const commonResponseValsByteLength = commonResponseVals.length * 2;
    const encodedPayloadView = new DataView(new ArrayBuffer(commonResponseValsByteLength + value_length));
    commonResponseVals.forEach((n, idx) => {
        encodedPayloadView.setUint16(idx * 2, n, true);
    });
    if (encodedValueView) {
        for (let i = 0; i < value_length; i++) {
            encodedPayloadView.setUint8(commonResponseValsByteLength + i, encodedValueView.getUint8(i));
        }
    }

    return generateWrapper({
        source_dev,
        dest_dev,
        packet_length: PACKET_WRAPPER_HEADER_BYTE_LENGTH + encodedPayloadView.byteLength,
        payload_type,
        payload_type_id: PAYLOAD_TYPES[payload_type],
        payload_data: encodedPayloadView,
    });
};

type GenerateSettingsWrapperEncoder<
    ParsedWrapperShape extends MinimalWrapperWithPayload<
        ParsedReadSettingResponsePayload<any> | ParsedWriteSettingRequestPayload<any>
    >,
> = Parameters<typeof generateSettingsWrapperWithValue<ParsedWrapperShape>>[1];

export const generateSettingsWrapperWithoutValue = <
    ParsedWrapperShape extends MinimalWrapperWithPayload<
        ParsedWriteSettingResponsePayload | ParsedReadSettingRequestPayload
    >,
>(
    parsedWrapper: ParsedWrapperShape,
): DataView<ArrayBuffer> => {
    const { source_dev, dest_dev, payload_data } = parsedWrapper;
    let encodedPayloadView: DataView<ArrayBuffer>;
    let payload_type: 'PAYLOAD_SETTING_READ' | 'PAYLOAD_SETTING_WRITE_RESP';

    const commonResponseVals = [payload_data.transaction_id, payload_data.setting_id];

    if ('result_code' in payload_data) {
        payload_type = 'PAYLOAD_SETTING_WRITE_RESP';
        commonResponseVals.push(RESULT_CODE_ID_BY_KEY[payload_data.result_code]);
    } else {
        // Read request
        payload_type = 'PAYLOAD_SETTING_READ';
    }

    const commonResponseValsByteLength = commonResponseVals.length * 2;
    encodedPayloadView = new DataView(new ArrayBuffer(commonResponseValsByteLength));
    commonResponseVals.forEach((n, idx) => {
        encodedPayloadView.setUint16(idx * 2, n, true);
    });

    return generateWrapper({
        source_dev,
        dest_dev,
        packet_length: PACKET_WRAPPER_HEADER_BYTE_LENGTH + encodedPayloadView.byteLength,
        payload_type,
        payload_type_id: PAYLOAD_TYPES[payload_type],
        payload_data: encodedPayloadView,
    });
};

export const parseSettingWriteResponseWrapper = (wrapper: DataView<ArrayBuffer> | ArrayBuffer | ParsedWrapper) => {
    const { payload_data, ...rawPayload } = resolveBytesOrObjToWrapper(wrapper);
    if (rawPayload.payload_type !== 'PAYLOAD_SETTING_WRITE_RESP' && rawPayload.payload_type) {
        throw new Error(`Attempting to parse non-setting read response type (${rawPayload.payload_type})`);
    }

    // These properties are all uint16
    const [transaction_id, setting_id, result_code] = [0, 2, 4].map((byteOffset) =>
        payload_data.getUint16(byteOffset, true),
    );

    return {
        ...rawPayload,
        payload_data: {
            transaction_id,
            setting_id,
            result_code: RESULT_CODES[result_code as ResultCodeID],
            result_code_id: result_code as ResultCodeID,
        },
    };
};
export type ParsedSettingWriteResponseWrapper = ReturnType<typeof parseSettingWriteResponseWrapper>;

// @TODO this could be refactored and merged into others

export const parseSettingWriteRequestWrapper = (wrapper: DataView<ArrayBuffer> | ArrayBuffer | ParsedWrapper) => {
    const { payload_data, ...rawPayload } = resolveBytesOrObjToWrapper(wrapper);
    if (rawPayload.payload_type !== 'PAYLOAD_SETTING_WRITE') {
        throw new Error(`Attempting to parse non-setting write response type (${rawPayload.payload_type})`);
    }

    // These properties are all uint16
    const [transaction_id, setting_id, value_length] = [0, 2, 4].map((byteOffset) =>
        payload_data.getUint16(byteOffset, true),
    );

    const encodedDataView = new DataView(payload_data.buffer, payload_data.byteOffset + 6, value_length);

    return {
        ...rawPayload,
        payload_data: {
            transaction_id,
            setting_id,
            value_length,
            encodedDataView,
        },
    };
};

export type ParsedSettingWriteRequestWrapper = ReturnType<typeof parseSettingWriteRequestWrapper>;

export const parseSettingWriteRequest = <DataShape>(
    wrapper: DataView<ArrayBuffer> | ArrayBuffer | ParsedWrapper,
    dataDecoder: (data: DataView) => DataShape,
) => {
    const settingWriteRequest = parseSettingWriteRequestWrapper(wrapper);
    return {
        ...settingWriteRequest,
        payload_data: {
            ...omit(settingWriteRequest.payload_data, ['encodedDataView']),
            value: dataDecoder(settingWriteRequest.payload_data.encodedDataView),
        },
    };
};

// @TODO this could be refactored and merged into others
export const parseSettingReadRequestWrapper = (wrapper: DataView<ArrayBuffer> | ArrayBuffer | ParsedWrapper) => {
    const { payload_data, ...rawPayload } = resolveBytesOrObjToWrapper(wrapper);
    if (rawPayload.payload_type !== 'PAYLOAD_SETTING_READ') {
        throw new Error(`Attempting to parse non-setting write response type (${rawPayload.payload_type})`);
    }

    // These properties are all uint16
    const [transaction_id, setting_id] = [0, 2].map((byteOffset) => payload_data.getUint16(byteOffset, true));

    return {
        ...rawPayload,
        payload_data: {
            transaction_id,
            setting_id,
        },
    };
};
export type ParsedSettingReadRequestWrapper = ReturnType<typeof parseSettingReadRequestWrapper>;

export const parseSettingReadResponseWrapper = (wrapper: DataView<ArrayBuffer> | ArrayBuffer | ParsedWrapper) => {
    const { payload_data, ...rawPayload } = resolveBytesOrObjToWrapper(wrapper);
    if (rawPayload.payload_type !== 'PAYLOAD_SETTING_READ_RESP') {
        throw new Error(`Attempting to parse non-setting read response type (${rawPayload.payload_type})`);
    }

    // These properties are all uint16
    const [transaction_id, setting_id, result_code, value_length] = [0, 2, 4, 6].map((byteOffset) =>
        payload_data.getUint16(byteOffset, true),
    );

    const encodedDataView = new DataView(payload_data.buffer, payload_data.byteOffset + 8, value_length);

    return {
        ...rawPayload,
        payload_data: {
            transaction_id,
            setting_id,
            result_code: RESULT_CODES[result_code as ResultCodeID],
            result_code_id: result_code as ResultCodeID,
            value_length,
            encodedDataView,
        },
    };
};

export type ParsedSettingReadResponseWrapper = ReturnType<typeof parseSettingReadResponseWrapper>;

export const parseSettingReadResponse = <DataShape>(
    wrapper: DataView<ArrayBuffer> | ArrayBuffer | ParsedWrapper,
    dataDecoder: (data: DataView<ArrayBuffer>) => DataShape,
) => {
    const settingReadResponse = parseSettingReadResponseWrapper(wrapper);
    return {
        ...settingReadResponse,
        payload_data: {
            ...omit(settingReadResponse.payload_data, ['encodedDataView']),
            value: dataDecoder(settingReadResponse.payload_data.encodedDataView),
        },
    };
};

export const generateSettingReadRequest = <
    ParsedPayloadShape extends MinimalWrapperWithPayload<ParsedReadSettingRequestPayload>,
>(
    parsedPayload: ParsedPayloadShape,
) => generateSettingsWrapperWithoutValue(parsedPayload);

export const generateSettingWriteRequest = <
    ParsedPayloadShape extends MinimalWrapperWithPayload<ParsedWriteSettingRequestPayload<any>>,
    EncoderShape extends Parameters<typeof generateSettingsWrapperWithValue<ParsedPayloadShape>>[1],
>(
    parsedPayload: ParsedPayloadShape,
    dataEncoder: EncoderShape,
) => generateSettingsWrapperWithValue(parsedPayload, dataEncoder);

const GenericSettingsReadRequestHandlers = {
    createBLEPayload: generateSettingReadRequest,
    parseBLEPayload: parseSettingReadRequestWrapper,
};

const GenericSettingsWriteResponseHandlers = {
    createBLEPayload: generateSettingsWrapperWithoutValue,
    parseBLEPayload: parseSettingWriteResponseWrapper,
};

export const SupportedSingleNumberByteSizes = {
    Uint8: 1,
    Uint16: 2,
    Uint32: 4,
    Uint48: 6,
    BigUint64: 8,
};

/**
 * Shortcut for constructing settings handlers, if the underlying value is just a basic numeric type
 *
 * @param key A single string to use as the key in a key-value pair for the parsed shape. This is
 * enforced to simplify the typing and type-inference.
 * @param [numType] The underlying numeric data type. Default = Uint16.
 * @param [maxVal] The maximum value that can be represented by `numType`. This gets automatically
 * computed, and should only be defined if different from the natural / expected computation (e.g.,
 * because part of the payload is "reserved")
 */
export const getSingleNumberSettingHandlers = <Key extends string, NumberType = number>({
    setting_id,
    key,
    numType = 'Uint16',
    maxVal,
}: {
    setting_id: number;
    key: Key;
    numType?: 'Uint8' | 'Uint16' | 'Uint32' | 'Uint48' | 'BigUint64';
    maxVal?: number;
}): SettingsHandlerSingleKeyRW<Key, NumberType> => {
    const byteCount = SupportedSingleNumberByteSizes[numType];
    // Was an invalid numType passed?
    if (byteCount === undefined) {
        throw new EncodingInputsError(`Invalid numType (${numType}) - not accepted by function.`);
    }
    const bitCount = byteCount * 8;
    if (typeof maxVal !== 'number') {
        maxVal = Math.pow(2, bitCount) - 1;
    }
    const encoder: GenerateSettingsWrapperEncoder<
        MinimalWrapperWithPayload<ParsedReadSettingResponsePayload<Record<Key, NumberType>>>
    > = (data, fullWrapper) => {
        const rawValue = data[key] as number | bigint;
        if (rawValue > maxVal) {
            throw new EncodingInputsError(`Value of ${rawValue} exceeded max value of ${maxVal}`);
        }
        const encoded = new DataView(new ArrayBuffer(byteCount));
        if (numType === 'BigUint64') {
            encoded.setBigUint64(0, rawValue as bigint, true);
        } else if (numType === 'Uint48') {
            writeUint48LE(encoded, 0, rawValue as number);
        } else if (numType === 'Uint8') {
            encoded.setUint8(0, rawValue as number);
        }
        // Multi-byte LE
        else {
            encoded[`set${numType}`](0, rawValue as number, true);
        }
        return encoded;
    };
    const decoder = (dataView: DataView) => {
        if (numType === 'BigUint64') {
            return {
                [key]: dataView.getBigUint64(0, true),
            } as Record<Key, NumberType>;
        } else if (numType === 'Uint48') {
            return {
                [key]: readUint48LE(dataView, 0),
            } as Record<Key, NumberType>;
        } else if (numType === 'Uint8') {
            return {
                [key]: dataView.getUint8(0),
            } as Record<Key, NumberType>;
        }

        // multi-byte LE
        return {
            [key]: dataView[`get${numType}`](0, true),
        } as Record<Key, NumberType>;
    };
    type Handlers = SettingsHandlerSingleKeyRW<Key, NumberType>;
    const write: Handlers['write'] = {
        request: {
            createBLEPayload: (wrapper) =>
                generateSettingWriteRequest(wrapper, (data, fullWrapper) => {
                    // @TODO clean this up
                    const shimValues = { value_length: 0, result_code: 'OK' as ResultCode };
                    return encoder(data, {
                        ...fullWrapper,
                        payload_data: {
                            ...fullWrapper.payload_data,
                            value: data,
                            ...shimValues,
                        },
                    });
                }),
            parseBLEPayload: (wrapper) => parseSettingWriteRequest(wrapper, decoder),
        },
        response: GenericSettingsWriteResponseHandlers,
    };
    const read: Handlers['read'] = {
        request: GenericSettingsReadRequestHandlers,
        response: {
            createBLEPayload: (wrapper) =>
                generateSettingsWrapperWithValue(wrapper, (data, fullWrapper) => {
                    // @TODO clean this up
                    const shimValues = { value_length: 0, result_code: 'OK' as ResultCode };
                    return encoder(data, {
                        ...fullWrapper,
                        payload_data: {
                            ...fullWrapper.payload_data,
                            value: data,
                            ...shimValues,
                        },
                    });
                }),
            parseBLEPayload: (wrapper) => parseSettingReadResponse(wrapper, decoder),
        },
    };

    return {
        read,
        write,
    } as SettingsHandlerSingleKeyRW<Key, NumberType>;
};

export type ECGConfig = {
    sensor_id: number;
    impedance: number;
    filter: {
        value: number;
        low_pass_filter_enabled: boolean;
    };
};

const _ECG_Config_Handlers = {
    encoder: ({ sensor_id, filter, impedance }: ECGConfig): DataView<ArrayBuffer> => {
        if (filter.value < 0 || filter.value > 255) {
            throw new EncodingInputsError(`Filter value must be between 0-255 (inclusive). Received ${filter.value}`);
        }
        const encodedDataView = new DataView(new ArrayBuffer(3));
        [sensor_id, impedance, filter.value].forEach((val, idx) => encodedDataView.setUint8(idx, val));
        return encodedDataView;
    },
    decoder: (dataView: DataView<ArrayBuffer>): ECGConfig => {
        if (dataView.byteLength < 3) {
            throw new Error(`Expected at least 3 bytes of data, got ${dataView.byteLength}`);
        }
        const sensor_id = dataView.getUint8(0);
        const impedance = dataView.getUint8(1);
        const filter_value = dataView.getUint8(2);
        return {
            sensor_id,
            impedance,
            filter: {
                value: filter_value,
                low_pass_filter_enabled: filter_value > 0,
            },
        };
    },
};

const ECG_Config_Handlers = {
    /**
     * WARNING: Writes are only permitted in dev mode, and are not intended for production use
     */
    write: {
        request: {
            createBLEPayload: (wrapper) =>
                generateSettingWriteRequest(wrapper, (config) => {
                    return _ECG_Config_Handlers.encoder(config);
                }),
            parseBLEPayload: (wrapper) =>
                parseSettingWriteRequest(wrapper, (data) => {
                    return _ECG_Config_Handlers.decoder(data as DataView<ArrayBuffer>);
                }),
        },
        response: GenericSettingsWriteResponseHandlers,
    },
} satisfies SettingsHandler<ECGConfig>;

export const OperatingModes = {
    Un_Configured_Default: 0,
    Critical_Care: 1,
    ECG_Mode: 2,
} as const;
export type OperatingMode = (typeof OperatingModes)[keyof typeof OperatingModes];

const Operating_Mode_Handlers = getSingleNumberSettingHandlers({
    setting_id: 6,
    key: 'mode',
    numType: 'Uint8',
}) satisfies SettingsHandler<{
    mode: OperatingMode;
}>;

export const LEDPatterns = {
    No_Pattern: 0,
    Pulse_Status_Unknown: 1,
    Pulse_Detected: 2,
    Pulse_Missing: 3,
    Device_Identification: 4,
} as const;
export type LEDPattern = (typeof LEDPatterns)[keyof typeof LEDPatterns];

type LEDSettingPayload = {
    start_time: number;
    xmd_local_id: number;
    LED_status: LEDPattern;
};

/**
 * @TODO Technically, this should be able to support bulk updates by repeating
 * the ID+Pattern end (see spec for details), but we don't need this at the
 * moment, so holding off on implementation
 */
const LED_Setting_Handlers = {
    write: {
        request: {
            createBLEPayload: (wrapper) => {
                return generateSettingWriteRequest(wrapper, ({ start_time, LED_status, xmd_local_id }) => {
                    // 48 + 8 + 8
                    const dataView = new DataView(new ArrayBuffer(8));
                    writeUint48LE(dataView, 0, start_time);
                    dataView.setUint8(6, xmd_local_id);
                    dataView.setUint8(7, LED_status);
                    return dataView;
                });
            },
            parseBLEPayload: (wrapper) =>
                parseSettingWriteRequest(wrapper, (data) => {
                    if (data.byteLength < 8) {
                        throw new Error(`Expected at least 8 bytes of data, got ${data.byteLength}`);
                    }
                    const start_time = readUint48LE(data, 0);
                    const xmd_local_id = data.getUint8(6);
                    const LED_status = data.getUint8(7) as LEDPattern;
                    return {
                        start_time,
                        xmd_local_id,
                        LED_status,
                    };
                }),
        },
        response: GenericSettingsWriteResponseHandlers,
    },
} satisfies SettingsHandler<LEDSettingPayload>;

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const MemoryLevels = {
    Normal: 0,
    Nearly_Full: 1,
    Full: 2,
} as const;
type MemoryLevel = ValueOf<typeof MemoryLevels>;

const Memory_Status_Handlers = {
    read: {
        request: GenericSettingsReadRequestHandlers,
        response: {
            createBLEPayload: (wrapper) => {
                return generateSettingsWrapperWithValue(wrapper, ({ ram_level, flash_level }) => {
                    const encodedDataView = new DataView(new ArrayBuffer(2));
                    [ram_level, flash_level].forEach((v, i) => encodedDataView.setUint8(i, v));
                    return encodedDataView;
                });
            },
            parseBLEPayload: (wrapper) =>
                parseSettingReadResponse(wrapper, (rawData) => {
                    return {
                        ram_level: rawData.getUint8(0) as MemoryLevel,
                        flash_level: rawData.getUint8(1) as MemoryLevel,
                    };
                }),
        },
    },
} satisfies SettingsHandler<{
    ram_level: MemoryLevel;
    flash_level: MemoryLevel;
}>;

const Read_Measurement_History_Handlers = {
    write: {
        request: {
            createBLEPayload: (wrapper) =>
                generateSettingWriteRequest(wrapper, ({ sensor_type, sensor_id, sample_id_start, sample_count }) => {
                    const encodedDataView = new DataView(new ArrayBuffer(10));
                    [sensor_type, sensor_id].forEach((v, i) => encodedDataView.setInt8(i, v));
                    [sample_id_start, sample_count].forEach((v, i) => encodedDataView.setUint32(i * 4 + 2, v, true));
                    return encodedDataView;
                }),
            parseBLEPayload: (wrapper) =>
                parseSettingWriteRequest(wrapper, (rawData) => {
                    return {
                        sensor_type: rawData.getUint8(0) as SensorType,
                        sensor_id: rawData.getUint8(1) as SensorID,
                        sample_id_start: rawData.getUint32(2, true),
                        sample_count: rawData.getUint32(6, true),
                    };
                }),
        },
        response: GenericSettingsWriteResponseHandlers,
    },
} satisfies SettingsHandler<{
    sensor_type: SensorType;
    sensor_id: SensorID;
    sample_id_start: number;
    sample_count: number;
}>;

type SecondaryListDeviceInfo = {
    device_info: {
        device_id: number;
        local_id: number;
        connected: boolean;
    };
};

const Secondary_List_Handlers = {
    read: {
        request: GenericSettingsReadRequestHandlers,
        // Device info is a repeatable 10-byte payload
        // bytes 0-7 are uint48 device ID, 8 is local ID, and 9 is connection state
        response: {
            createBLEPayload: (payload) =>
                generateSettingsWrapperWithValue(payload, (deviceArr) => {
                    const encodedDataView = new DataView(new ArrayBuffer(deviceArr.length * 10));
                    deviceArr.forEach(({ device_info: { device_id, local_id, connected } }, deviceIdx) => {
                        writeUint48LE(encodedDataView, deviceIdx * 10, device_id);
                        encodedDataView.setUint8(deviceIdx * 10 + 8, local_id);
                        encodedDataView.setUint8(deviceIdx * 10 + 9, connected ? 1 : 0);
                    });
                    return encodedDataView;
                }),
            parseBLEPayload: (wrapper) =>
                parseSettingReadResponse(wrapper, (data) => {
                    const devices: SecondaryListDeviceInfo[] = [];

                    for (let offset = 0; offset + 10 <= data.byteLength; offset += 10) {
                        const device_id = readUint48LE(data, offset);
                        const local_id = data.getUint8(offset + 8);
                        const connected = data.getUint8(offset + 9) === 1;
                        devices.push({
                            device_info: {
                                device_id,
                                local_id,
                                connected,
                            },
                        });
                    }
                    return devices;
                }),
        },
    },
} satisfies SettingsHandler<Array<SecondaryListDeviceInfo>>;

type SystemInformation = {
    /**
     * The device serial number.
     *
     * WARNING: Spec leaves actual details as open-ended; we should not assume
     * this is possible to be decoded to text and just treat as raw data
     *
     * (8 bytes)
     */
    serial: DataView;
    /**
     * The firmware version, in string format. E.g., “0.3.99-unstable+0”
     * The string begins in byte 0. Unused characters are set to 0.
     *
     * WARNING: Spec doesn't specify text encoding type currently, but this is
     * assumed to always be standard ASCII compatible
     *
     * (32 bytes)
     */
    firmware_version: string;
    /**
     * Manufacturing data
     *
     * WARNING: Spec leaves actual details as open-ended; we should not assume
     * this is possible to be decoded to text and just treat as raw data
     *
     * (24 bytes)
     */
    manufacturing_data: DataView;
};

const System_Information_Handlers = {
    read: {
        request: GenericSettingsReadRequestHandlers,
        response: {
            createBLEPayload: (wrapper) =>
                generateSettingsWrapperWithValue(wrapper, (data) => {
                    const { serial, manufacturing_data, firmware_version } = data;
                    if (serial.byteLength !== 8 || manufacturing_data.byteLength !== 24) {
                        throw new EncodingInputsError(
                            `Invalid serial or manufacturing data length: ${serial.byteLength}, ${manufacturing_data.byteLength}`,
                        );
                    }
                    const encodedDataView = new DataView(new ArrayBuffer(64));
                    for (let i = 0; i < 8; i++) {
                        encodedDataView.setUint8(i, serial.getUint8(i));
                    }
                    for (let i = 0; i < 24; i++) {
                        encodedDataView.setUint8(8 + i, manufacturing_data.getUint8(i));
                    }
                    // Firmware version is a null-terminated string in ISO-8859-1
                    for (let i = 0; i < firmware_version.length && i < 32; i++) {
                        encodedDataView.setUint8(32 + i, firmware_version.charCodeAt(i));
                    }
                    return encodedDataView;
                }),
            parseBLEPayload: (wrapper) =>
                parseSettingReadResponse(wrapper, (data) => {
                    const view = data;
                    if (view.byteLength !== 64) {
                        const error = `Invalid DEVICE_INFORMATION payload length (${view.byteLength})`;
                        console.warn(error);
                        throw new Error(error);
                    }

                    try {
                        const serial = new DataView(data.buffer.slice(0, 8));
                        const manufacturing_data = new DataView(data.buffer.slice(8, 32));

                        // Firmware version: 32–63 (null-terminated ISO-8859-1 string)
                        let firmware_version = '';
                        for (let i = 32; i < 64; i++) {
                            const byte = view.getUint8(i);
                            // null terminator
                            if (byte === 0) break;
                            firmware_version += String.fromCharCode(byte);
                        }

                        return {
                            serial,
                            manufacturing_data,
                            firmware_version,
                        };
                    } catch (err) {
                        console.warn('Invalid DEVICE_INFORMATION received', err);
                        throw err;
                    }
                }),
        },
    },
} satisfies SettingsHandler<SystemInformation>;

type SampleRateInfo = {
    sensor_type: SensorType;
    sensor_id: SensorID;
    /**
     * The sample rate, in units of 0.01 Hz.
     */
    sample_rate: number;
};

const SampleRateHandlers = {
    read: {
        request: GenericSettingsReadRequestHandlers,
        response: {
            createBLEPayload: (wrapper) => {
                return generateSettingsWrapperWithValue(wrapper, ({ sensor_id, sensor_type, sample_rate }) => {
                    const encodedDataView = new DataView(new ArrayBuffer(6));
                    encodedDataView.setUint8(0, sensor_type);
                    encodedDataView.setUint8(1, sensor_id);
                    encodedDataView.setUint32(2, sample_rate, true);
                    return encodedDataView;
                });
            },
            parseBLEPayload: (wrapper) => {
                return parseSettingReadResponse(wrapper, (rawData) => {
                    if (rawData.byteLength !== 6) {
                        throw new UnexpectedByteLengthMismatch();
                    }
                    return {
                        sensor_type: rawData.getUint8(0) as SensorType,
                        sensor_id: rawData.getUint8(1) as SensorID,
                        sample_rate: rawData.getUint32(2, true),
                    };
                });
            },
        },
    },
} satisfies SettingsHandler<SampleRateInfo>;

const GenericRawDataViewHandlers = {
    write: {
        request: {
            createBLEPayload: (wrapper) => generateSettingsWrapperWithValue(wrapper, (value) => value),
            parseBLEPayload: (wrapper) => {
                const parsed = parseSettingWriteRequestWrapper(wrapper);
                return merge(parsed, {
                    payload_data: {
                        value: parsed.payload_data.encodedDataView,
                    },
                });
            },
        },
        response: {
            createBLEPayload: (wrapper) => generateSettingsWrapperWithoutValue(wrapper),
            parseBLEPayload: (wrapper) => parseSettingReadResponseWrapper(wrapper),
        },
    },
    read: {
        request: {
            createBLEPayload: (wrapper) => generateSettingReadRequest(wrapper),
            parseBLEPayload: (wrapper) => parseSettingReadRequestWrapper(wrapper),
        },
        response: {
            createBLEPayload: (wrapper) => generateSettingsWrapperWithValue(wrapper),
            parseBLEPayload: (wrapper) => {
                const parsed = parseSettingReadResponseWrapper(wrapper);
                return merge(parsed, {
                    payload_data: {
                        value: parsed.payload_data.encodedDataView,
                    },
                });
            },
        },
    },
} satisfies SettingsHandler<DataView>;

const getFixedLengthRawDataViewHandlers = (expectedByteLength: number) => {
    const handlers = {
        ...GenericRawDataViewHandlers,
        read: {
            ...GenericRawDataViewHandlers.read,
            response: {
                createBLEPayload: (wrapper) => {
                    if (wrapper.payload_data.value.byteLength !== expectedByteLength) {
                        throw new UnexpectedByteLengthMismatch();
                    }
                    return GenericRawDataViewHandlers.read.response.createBLEPayload(wrapper);
                },
                parseBLEPayload: (wrapper) => {
                    const parsed = GenericRawDataViewHandlers.read.response.parseBLEPayload(wrapper);
                    if (parsed.payload_data.value.byteLength !== expectedByteLength) {
                        throw new UnexpectedByteLengthMismatch();
                    }
                    return parsed;
                },
            },
        },
    } satisfies SettingsHandler<DataView>;
    return handlers;
};

/**
 * WARNING: DEVICE_ID is pretty much the only place where LE encoding is *NOT* used,
 * and additionally in some places the hex string value is used, whereas in others
 * the raw bytes are used
 */
export const parseDeviceId = (deviceIdDataView: DataView) => {
    const deviceIdUint32Tuple = [deviceIdDataView.getUint32(0, false), deviceIdDataView.getUint32(4, false)];
    const deviceIdHex = deviceIdUint32Tuple.map((v) => v.toString(16).padStart(8, '0')).join('');
    // deviceIdDataView can contain part of the wrapper, so make sure to slice to just the device_id
    const deviceIdRawDataView = new DataView(
        deviceIdDataView.buffer.slice(deviceIdDataView.byteOffset, deviceIdDataView.byteOffset + 8),
    );
    return {
        deviceIdUint32Tuple,
        deviceIdHex,
        deviceIdRawDataView,
    };
};

/**
 * Inverse of `parseDeviceId` - constructs a DataView from a hex string representation
 * of a device ID.
 *
 * @param deviceIdHex A 16-character hex string representing 8 bytes (e.g., "0123456789abcdef")
 * @returns A DataView containing the encoded device ID bytes
 */
export const encodeDeviceIdHex = (deviceIdHex: string): DataView => {
    if (deviceIdHex.length !== 16) {
        throw new Error(`Expected 16-character hex string, got ${deviceIdHex.length} characters`);
    }
    if (!/^[0-9a-f]+$/i.test(deviceIdHex)) {
        throw new Error(`Invalid hex string: ${deviceIdHex}`);
    }

    const buffer = new ArrayBuffer(8);
    const dataView = new DataView(buffer);

    // Parse as two big-endian uint32 values (matching parseDeviceId which uses false for littleEndian)
    const highUint32 = parseInt(deviceIdHex.slice(0, 8), 16);
    const lowUint32 = parseInt(deviceIdHex.slice(8, 16), 16);

    dataView.setUint32(0, highUint32, false);
    dataView.setUint32(4, lowUint32, false);

    return dataView;
};

const DeviceIDHandlers = {
    read: {
        ...GenericRawDataViewHandlers.read,
        response: {
            createBLEPayload: (wrapper) => {
                return generateSettingsWrapperWithValue(wrapper, (payload) => {
                    return payload.deviceIdRawDataView;
                });
            },
            parseBLEPayload: (wrapper) => {
                return parseSettingReadResponse(wrapper, (rawData) => {
                    return parseDeviceId(rawData);
                });
            },
        },
    },
} satisfies SettingsHandler<ReturnType<typeof parseDeviceId>>;

type SettingsReadPayloadHandler<ParsedShape> = {
    /**
     * The request to read a setting, which doesn't necessarily result
     * in an immediate response, other than an ACK
     */
    request: PayloadHandler<ParsedReadSettingRequestPayload>;
    /**
     * Note: 'response' in this context could be received async, as a separate
     * notification, after a read request has been sent by the DCD, or even
     * unprompted, if the HMD needs to notify the DCD of a setting change
     */
    response: PayloadHandler<ParsedReadSettingResponsePayload<ParsedShape>>;
};
// These are essentially the reverse of the above
type SettingsWritePayloadHandler<ParsedShape> = {
    request: PayloadHandler<ParsedWriteSettingRequestPayload<ParsedShape>>;
    response: PayloadHandler<ParsedWriteSettingResponsePayload>;
};

type SettingsHandlerSingleKeyRW<Key extends string, ParsedShape> = {
    read: SettingsReadPayloadHandler<Record<Key, ParsedShape>>;
    write: SettingsWritePayloadHandler<Record<Key, ParsedShape>>;
};

type SettingsHandler<ParsedShape> =
    | {
          read: SettingsReadPayloadHandler<ParsedShape>;
          write: SettingsWritePayloadHandler<ParsedShape>;
      }
    | {
          read: SettingsReadPayloadHandler<ParsedShape>;
      }
    | {
          write: SettingsWritePayloadHandler<ParsedShape>;
      };

export const SETTINGS = {
    /**
     * The power state of the device
     *
     * Encoded value:
     * - 0 = On
     * - 1 = Off (for somewhat obvious reasons (device being off), this can only be written, not read)
     */
    OPERATING_STATE: {
        key: 'OPERATING_STATE',
        id: 0,
        handlers: getSingleNumberSettingHandlers({
            setting_id: 0,
            key: 'state',
            numType: 'Uint8',
        }),
    },
    SAMPLE_RATE: {
        key: 'SAMPLE_RATE',
        id: 1,
        handlers: SampleRateHandlers,
    },
    ECG_CONFIG: {
        key: 'ECG_CONFIG',
        id: 2,
        handlers: ECG_Config_Handlers,
    },
    BATTERY_STATUS: {
        key: 'BATTERY_STATUS',
        id: 3,
        handlers: {
            read: getSingleNumberSettingHandlers({
                setting_id: 3,
                key: 'level',
                numType: 'Uint8',
            }).read,
        },
    },
    /**
     * @deprecated This is part of the firmware spec, but unused - thus,
     * no encoders or decoders are currently implemented for it.
     */
    CLOUD_STREAM_ID: {
        key: 'CLOUD_STREAM_ID',
        id: 4,
    },
    CURRENT_TIME: {
        key: 'CURRENT_TIME',
        id: 5,
        handlers: {
            read: getSingleNumberSettingHandlers({
                setting_id: 5,
                key: 'current_time',
                numType: 'Uint48',
            }).read,
        },
    },
    /**
     * Device runtime configuration
     *
     * Encoded values:
     * - 0: Unconfigured (default)
     * - 1: Critical Care mode
     * - 2: ECG mode
     */
    OPERATING_MODE: {
        key: 'OPERATING_MODE',
        id: 6,
        handlers: Operating_Mode_Handlers,
    },
    LED_MODE: {
        key: 'LED_MODE',
        id: 7,
        handlers: LED_Setting_Handlers,
    },
    LOCAL_ID: {
        key: 'LOCAL_ID',
        id: 8,
        handlers: getSingleNumberSettingHandlers({
            setting_id: 8,
            key: 'local_id',
            numType: 'Uint8',
            // Spec: Bits 7:4 are reserved & value 15 is also reserved for the DCD
            maxVal: 14,
        }),
    },
    /**
     * DEVICE_ID is the permanent self-assigned ID of the HMD, assumed to be stable
     * throughout the life of the device.
     *
     * It is an 8-*BYTE* arbitrary value, and for convenience is often portrayed as
     * a hex string (e.g., in the Python utils provided by C2G)
     */
    DEVICE_ID: {
        key: 'DEVICE_ID',
        id: 9,
        handlers: DeviceIDHandlers,
    },
    SECONDARY_ADD: {
        key: 'SECONDARY_ADD',
        id: 10,
        handlers: {
            write: getSingleNumberSettingHandlers({
                setting_id: 10,
                key: 'device_id',
                numType: 'Uint8',
            }).write,
        },
    },
    SECONDARY_REMOVE: {
        key: 'SECONDARY_REMOVE',
        id: 11,
        handlers: {
            write: getSingleNumberSettingHandlers({
                setting_id: 11,
                key: 'device_id',
                numType: 'Uint8',
            }).write,
        },
    },
    SECONDARY_LIST: {
        key: 'SECONDARY_LIST',
        id: 12,
        handlers: Secondary_List_Handlers,
    },
    ENABLE_MEAS_FLOW: {
        key: 'ENABLE_MEAS_FLOW',
        id: 13,
        handlers: getSingleNumberSettingHandlers({
            setting_id: 13,
            key: 'status',
            numType: 'Uint8',
        }),
    },
    READ_MEAS_HIST: {
        key: 'READ_MEAS_HIST',
        id: 14,
        handlers: Read_Measurement_History_Handlers,
    },
    MEMORY_STATUS: {
        key: 'MEMORY_STATUS',
        id: 15,
        handlers: Memory_Status_Handlers,
    },
    AUTH_DATA: {
        key: 'AUTH_DATA',
        id: 16,
        handlers: {
            read: getFixedLengthRawDataViewHandlers(16).read,
        },
    },
    /**
     * Read-ONLY setting, used to get random challenge bytes
     * 16 bytes
     */
    AUTH1: {
        key: 'AUTH1',
        id: 17,
        handlers: {
            read: getFixedLengthRawDataViewHandlers(16).read,
        },
    },
    /**
     * Write-ONLY setting, used to pass the stored auth key back to the xMD
     * 32 bytes
     */
    AUTH2: {
        key: 'AUTH2',
        id: 18,
        handlers: {
            write: GenericRawDataViewHandlers.write,
        },
    },
    SYSTEM_INFORMATION: {
        key: 'SYSTEM_INFORMATION',
        id: 19,
        handlers: System_Information_Handlers,
    },
    STEP_COUNT: {
        key: 'STEP_COUNT',
        id: 20,
        handlers: {
            read: getSingleNumberSettingHandlers({
                setting_id: 20,
                key: 'step_count',
                numType: 'Uint32',
            }).read,
        },
    },
    FALL_COUNT: {
        key: 'FALL_COUNT',
        id: 21,
        handlers: {
            read: getSingleNumberSettingHandlers({
                setting_id: 21,
                key: 'fall_count',
                numType: 'Uint32',
            }).read,
        },
    },
} as const satisfies Record<string, { key: string; id: number; handlers?: SettingsHandler<any> }>;

export type XMDSettings = typeof SETTINGS;
export type XMDSetting = XMDSettings[keyof XMDSettings];

export type XMDSetting__Readable = Extract<XMDSetting, { handlers: { read: any } }>;
export type XMDSetting__Writable = Extract<XMDSetting, { handlers: { write: any } }>;

export type XMDSettingToParsedReadShape = OmitNever<{
    [K in keyof XMDSettings]: XMDSettings[K] extends XMDSetting__Readable
        ? Parameters<XMDSettings[K]['handlers']['read']['response']['createBLEPayload']>[0]['payload_data']['value']
        : never;
}>;

export type XMDSettingToParsedWriteRequest = OmitNever<{
    [K in keyof XMDSettings]: XMDSettings[K] extends XMDSetting__Writable
        ? Parameters<XMDSettings[K]['handlers']['write']['request']['createBLEPayload']>[0]
        : never;
}>;

export type XMDSettingToParsedWriteShape = OmitNever<{
    [K in keyof XMDSettingToParsedWriteRequest]: XMDSettingToParsedWriteRequest[K]['payload_data']['value'];
}>;
