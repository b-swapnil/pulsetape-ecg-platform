import { IS_DEV, IS_TEST } from '@/common/isomorphic';
import { dataViewToBase64 } from '@/utils/buffers';
import { assert } from 'es-toolkit';
import { BLELogger } from '../logging';
import {
    MeasurementPayloadHandler,
    ParsedMeasurementData,
    ParsedWrapper,
    PAYLOAD_TYPE_BY_ID,
    PAYLOAD_TYPES,
    SensorID,
    SensorType,
} from './ble_types';

export const readUint48LE = (dataView: DataView, byteOffset: number) => {
    if (dataView.byteLength < byteOffset + 6) {
        throw new RangeError('Not enough bytes to read a 48-bit value');
    }
    // Read the lower 32 bits first (little-endian)
    const low = dataView.getUint32(byteOffset, true);
    const high = dataView.getUint16(byteOffset + 4, true);

    // Combine them into a single 48-bit unsigned number
    return high * 2 ** 32 + low;
};

export const writeUint48LE = (dataView: DataView, byteOffset: number, value: number) => {
    // Split the 48-bit number into two parts
    const low = value & 0xffffffff; // Lower 32 bits
    const high = (value / 2 ** 32) & 0xffff; // Upper 16 bits

    // Write them to the DataView
    dataView.setUint32(byteOffset, low, true);
    dataView.setUint16(byteOffset + 4, high, true);
};

export const encodeText = (dataView: DataView, text: string, byteOffset = 0) => {
    for (let i = 0; i < text.length; i++) {
        dataView.setUint8(byteOffset + i, text.charCodeAt(i));
    }
};

export const PACKET_WRAPPER_HEADER_BYTE_LENGTH = 4;
export const generateWrapper = (parsedWrapper: ParsedWrapper): DataView<ArrayBuffer> => {
    const { packet_length, source_dev, dest_dev, payload_type_id, payload_data } = parsedWrapper;
    if (packet_length !== 4 + payload_data.byteLength) {
        throw new Error(`Mis-matched packet sizing (${packet_length} != 4 + ${payload_data.byteLength})`);
    }
    const buffer = new ArrayBuffer(packet_length);
    const dataView = new DataView(buffer);
    dataView.setUint16(0, packet_length, true);
    dataView.setUint8(2, (source_dev << 4) | dest_dev);
    dataView.setUint8(3, payload_type_id);
    // Copy the payload data into the new buffer
    for (let i = 0; i < payload_data.byteLength; i++) {
        dataView.setUint8(4 + i, payload_data.getUint8(i));
    }
    if (IS_DEV && payload_type_id !== PAYLOAD_TYPES.PAYLOAD_MEAS_DATA) {
        // Print raw data as Uint8 readable
        const rawData = new Uint8Array(dataView.buffer);
        BLELogger.trace(
            `Generated wrapper: ${rawData
                .reduce((acc, byte) => acc + byte.toString(16).padStart(2, '0') + ' ', '')
                .trim()}`,
        );
    }
    return dataView;
};

export const parsePacketWrapper = (encodedWrapper: ArrayBuffer | DataView<ArrayBuffer>): ParsedWrapper => {
    const dataView = encodedWrapper instanceof DataView ? encodedWrapper : new DataView(encodedWrapper);
    // At a minimum, packet wrapper should contain 4 byte header of [packet_length (2 byte), routing_info, payload_type]
    // and then actual payload follows the header (of variable length)
    assert(dataView.byteLength >= 4, `Packet wrapper length of ${dataView.byteLength} is less than 4 bytes`);
    const payload_type_id = dataView.getUint8(3) as keyof typeof PAYLOAD_TYPE_BY_ID;

    const source_dev = dataView.getUint8(2) >> 4;
    const dest_dev = dataView.getUint8(2) & 0x0f;

    // Everything after the header (first 4 bytes) is the actual payload
    // Note: Using slice() to reset offset to zero and avoid having to separately track offsets
    const payloadBufferSlice = dataView.buffer.slice(
        dataView.byteOffset + 4,
        4 + dataView.byteOffset + dataView.byteLength,
    );

    const parsed: ParsedWrapper = {
        packet_length: dataView.getUint16(0, true),
        payload_type_id,
        payload_type: PAYLOAD_TYPE_BY_ID[payload_type_id],
        source_dev,
        dest_dev,
        payload_data: new DataView(payloadBufferSlice),
        packet_raw_b64_str: IS_DEV || IS_TEST ? dataViewToBase64(dataView) : undefined,
    };

    if (!(payload_type_id in PAYLOAD_TYPE_BY_ID)) {
        const errorMsg = `Cannot understand payload type of ${payload_type_id}`;
        throw new Error(errorMsg);
    }

    return parsed;
};

export const resolveBytesOrObjToWrapper = (
    data: DataView<ArrayBuffer> | ArrayBuffer | ParsedWrapper,
): ParsedWrapper => {
    if ('payload_type' in data) {
        return data;
    }

    return parsePacketWrapper(data);
};

export const parseMeasurementPacketWrapper = <DataShape>(
    wrapper: DataView<ArrayBuffer> | ArrayBuffer | ParsedWrapper,
    dataDecoder: (data: DataView<ArrayBuffer>) => DataShape,
) => {
    const { payload_data, ...rawPayload } = resolveBytesOrObjToWrapper(wrapper);
    if (rawPayload.payload_type !== 'PAYLOAD_MEAS_DATA' && rawPayload.payload_type !== 'PAYLOAD_MEAS_HIST') {
        throw new Error(`Attempted to parse non-measurement type (${rawPayload.payload_type})`);
    }
    const { data: rawData, ...parsedMeasurement } = parseMeasurementData(payload_data);
    return {
        ...rawPayload,
        payload_data: {
            ...parsedMeasurement,
            data: dataDecoder(rawData),
        },
    };
};
export type ParsedMeasurementPacketWrapper<DecodedShape> = ReturnType<
    typeof parseMeasurementPacketWrapper<DecodedShape>
>;

export const MEASUREMENT_DATA_HEADER_BYTE_LENGTH = 12;
export const parseMeasurementData = (payloadData: DataView<ArrayBuffer> | ArrayBuffer): ParsedMeasurementData => {
    const dataView = payloadData instanceof DataView ? payloadData : new DataView(payloadData);
    return {
        sample_id_start: dataView.getUint32(0, true),
        timestamp_relative_ms: readUint48LE(dataView, 4),
        sensor_type: dataView.getInt8(10) as SensorType,
        sensor_id: dataView.getInt8(11) as SensorID,
        // Data structure is dependent on sensor type and chunking,
        // but regardless is going to be multiples of 8 bits
        // Note: Technically we could just do:
        //     new DataView(dataView.buffer, dataView.byteOffset + 12, dataView.byteLength - 12)
        // ^ but that would require checking offsets everywhere, instead of just resetting
        // back to zero
        data: new DataView(dataView.buffer.slice(12)),
    };
};

const generateMeasurementData = (payloadData: ParsedMeasurementData): DataView<ArrayBuffer> => {
    const { data: rawData, sample_id_start, timestamp_relative_ms, sensor_id, sensor_type } = payloadData;
    assert(Number.isInteger(timestamp_relative_ms), `Timestamp must be an integer (received ${timestamp_relative_ms})`);
    // There is a fixed 12 bytes of metadata before the raw data
    assert(MEASUREMENT_DATA_HEADER_BYTE_LENGTH === 12, 'Measurement Data Header Byte Length Mismatch');
    const totalBuffByteSize = 12 + rawData.byteLength;
    const buffer = new ArrayBuffer(totalBuffByteSize);
    const dataView = new DataView(buffer);
    dataView.setUint32(0, sample_id_start, true);
    writeUint48LE(dataView, 4, timestamp_relative_ms);
    dataView.setUint8(10, sensor_type);
    dataView.setUint8(11, sensor_id);
    // Copy the raw data into the new buffer
    for (let i = 0; i < rawData.byteLength; i++) {
        dataView.setUint8(12 + i, rawData.getUint8(i));
    }
    return dataView;
};

export const generateMeasurementPacketWrapper = <CreateShape>(
    { source_dev, dest_dev, payload_data }: Parameters<MeasurementPayloadHandler<CreateShape>['createBLEPayload']>[0],
    dataEncoder: (data: CreateShape) => DataView<ArrayBuffer>,
    historical = false,
): DataView<ArrayBuffer> => {
    const encodedDataView = dataEncoder(payload_data.data);
    const payload_type = historical ? 'PAYLOAD_MEAS_HIST' : 'PAYLOAD_MEAS_DATA';
    return generateWrapper({
        source_dev,
        dest_dev,
        packet_length:
            PACKET_WRAPPER_HEADER_BYTE_LENGTH + MEASUREMENT_DATA_HEADER_BYTE_LENGTH + encodedDataView.byteLength,
        payload_type_id: PAYLOAD_TYPES[payload_type],
        payload_type,
        payload_data: generateMeasurementData({
            ...payload_data,
            data: encodedDataView,
        }),
    });
};
