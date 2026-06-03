import { invert } from 'es-toolkit';
import { OverrideProperties } from 'type-fest';

export type SensorType = 0 | 1 | 2 | 3 | 4 | 5;
export type SensorID = 0 | 1;
/**
 * The highest-level wrapper around each packet; every type of
 * response or request uses this to send routing info and metadata,
 * while enclosing the actual payload in `payload_data`
 *
 * Note: snake case is used to match docs
 */
export type ParsedWrapper = {
    /**
     * Length of the _entire_ packet, in bytes, including the header (4 bytes)
     */
    packet_length: number;
    /**
     * The LOCAL_ID of the device that created the packet
     *
     * A primary device should not modify the value of this field for packets that it relays.
     *
     * DCDs set this field to 15 (0xF).
     *
     * _Note: This field is primarily used for supporting relaying._
     */
    source_dev: number;
    /**
     * The LOCAL_ID of the device for which the packet is destined.
     *
     * A Dest_Dev of 0 means this xMD; in other words, an xMD will process packets that have a Dest_Dev of 0 or a Dest_Dev that matches the LOCAL_ID of the device.
     *
     * The value 15 (0xF) is reserved for the DCD.
     */
    dest_dev: number;
    /**
     * The type of payload. This value defines the structure of the Payload.
     */
    payload_type: PayloadType;
    /**
     * The original ID (int), before it got mapped to the
     * `PayloadType` string
     */
    payload_type_id: number;
    /**
     * Payload data. The structure of this data depends on the Payload_Type
     */
    payload_data: DataView<ArrayBuffer>;
    /**
     * (DEV ONLY)
     * Raw `char.value` base64 string, (header IS included)
     */
    packet_raw_b64_str?: string;
};

export type MockData<ValueType> = {
    offsetMs: number;
    trueTimeMs: number;
    value: ValueType;
};
export type MockDataArray<ValueType> = Array<MockData<ValueType>>;

export type StereoMicVal = {
    channel0: number;
    channel1: number;
};

export type XYZVal = {
    x: number;
    y: number;
    z: number;
};

type ParsedDataCommonProps = {
    sampleRateInHz: number;
    totalMs: number;
    offsetMsRange: {
        startOffsetMs: number;
        endOffsetMs: number;
    };
};

export type ParsedData = {
    ecg: {
        type: 'ecg';
        samples: MockDataArray<number>;
    } & ParsedDataCommonProps;
    gyro: {
        type: 'gyro';
        samples: MockDataArray<XYZVal>;
    } & ParsedDataCommonProps;
    stereoMic: {
        type: 'stereoMic';
        samples: MockDataArray<StereoMicVal>;
    } & ParsedDataCommonProps;
    temp: {
        type: 'temp';
        samples: MockDataArray<number>;
    } & ParsedDataCommonProps;
    accelerometer: {
        type: 'accelerometer';
        samples: MockDataArray<XYZVal>;
    } & ParsedDataCommonProps;
};

export const PAYLOAD_TYPES = {
    PAYLOAD_SETTING_READ: 0x01,
    PAYLOAD_SETTING_READ_RESP: 0x02,
    PAYLOAD_SETTING_WRITE: 0x03,
    PAYLOAD_SETTING_WRITE_RESP: 0x04,
    PAYLOAD_MEAS_DATA: 0x05,
    PAYLOAD_MEAS_HIST: 0x06,
} as const;
export type PayloadType = keyof typeof PAYLOAD_TYPES;
export const PAYLOAD_TYPE_BY_ID = invert(PAYLOAD_TYPES);

export type MinimalWrapperWithPayload<PayloadDataType> = Pick<ParsedWrapper, 'source_dev' | 'dest_dev'> & {
    payload_data: PayloadDataType;
};

export type InferPayloadShape<T> = T extends MinimalWrapperWithPayload<infer PayloadShape> ? PayloadShape : never;

export type DataEncoderDecoder<CreateShape, ParsedShape = CreateShape> = {
    EncoderInputParsed: MinimalWrapperWithPayload<CreateShape>;
    EncodedRaw: DataView<ArrayBuffer>;
    DecodedParsed: OverrideProperties<ParsedWrapper, { payload_data: ParsedShape }>;
};

export type PayloadHandler<CreateShape, ParsedShape = CreateShape> = {
    createBLEPayload: (
        payload: DataEncoderDecoder<CreateShape, ParsedShape>['EncoderInputParsed'],
    ) => DataView<ArrayBuffer>;
    parseBLEPayload: (
        payload: ArrayBuffer | DataView<ArrayBuffer> | ParsedWrapper,
    ) => DataEncoderDecoder<CreateShape, ParsedShape>['DecodedParsed'];
};

export type MeasurementPayloadHandler<CreateShape, ParsedShape = CreateShape> = PayloadHandler<
    OverrideProperties<ParsedMeasurementData, { data: CreateShape }>,
    OverrideProperties<ParsedMeasurementData, { data: ParsedShape }>
>;

export type ParsedMeasurementData = {
    sample_id_start: number;
    timestamp_relative_ms: number;
    sensor_type: SensorType;
    sensor_id: SensorID;
    data: DataView<ArrayBuffer>;
};
