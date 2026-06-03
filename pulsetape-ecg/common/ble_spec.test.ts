import { charToDataView } from '@/utils/buffers';
import { describe, expect, test } from '@jest/globals';
import { merge, omit, pick, range, sumBy } from 'es-toolkit';
import { concat } from 'es-toolkit/compat';
import {
    computeHistoricalInfo,
    computeSampleTrackingInfo,
    DataEncoderDecoder,
    encodeSamplesToHistoricalBlocks,
    getIsBlockEOD,
    getSingleNumberSettingHandlers,
    Historical_Block_Header_Handlers,
    Historical_Measurement_Handlers,
    HistoricalBlockEncoderInputs,
    HistoricalBlockHeaderParsed,
    HistoricalDataBlock,
    LEDPatterns,
    MEASUREMENT_DATA_HEADER_BYTE_LENGTH,
    OperatingModes,
    PACKET_WRAPPER_HEADER_BYTE_LENGTH,
    ParsedHistoricalMeasurementData,
    ParsedHistoricalMeasurementWrapper,
    ParsedMeasurementData,
    ParsedSettingReadResponseWrapper,
    ParsedShapeOfSensor,
    ParsedWrapper,
    parseHistoricalDataPayload,
    parseMeasurementData,
    parsePacketWrapper,
    PAYLOAD_TYPES,
    READ_SETTING_RESPONSE_HEADER_BYTE_LENGTH,
    RESULT_CODE_ID_BY_KEY,
    RESULT_CODES,
    ResultCodeID,
    Sensor,
    SENSORS,
    SETTINGS,
    SupportedSingleNumberByteSizes,
    XMDSetting__Readable,
    XMDSettings,
    XMDSettingToParsedReadShape,
    XMDSettingToParsedWriteShape,
} from './ble_spec';

const mockMeasurementPacketWrapper = {
    source_dev: 0,
    dest_dev: 15,
    payload_type: 'PAYLOAD_MEAS_DATA',
    payload_type_id: PAYLOAD_TYPES.PAYLOAD_MEAS_DATA,
    payload_data: {
        sample_id_start: 0,
        timestamp_relative_ms: 0,
    },
} satisfies Partial<DataEncoderDecoder<Partial<ParsedMeasurementData>>['DecodedParsed']>;

type SettingWriteRequestTestCase = {
    [k in keyof XMDSettingToParsedWriteShape]: {
        setting: XMDSettings[k];
        values: Array<XMDSettingToParsedWriteShape[k]>;
    };
}[keyof XMDSettingToParsedWriteShape];

type SettingReadResponseTestCase = {
    [k in keyof XMDSettingToParsedReadShape]: {
        setting: XMDSettings[k];
        values: Array<XMDSettingToParsedReadShape[k]>;
    };
}[keyof XMDSettingToParsedReadShape];

/**
 * Reconstruct a BLE packet directly from a stored hex string
 *
 * This test utility can be useful for reconstructing packets from real packets
 * received from an xMD (either via the demo Python code, or through this app)
 */
const reconstructPacketFromHexStr = (hexStr: string): ParsedWrapper => {
    const bytes = hexStr.split(' ');
    const dataView = new DataView(new ArrayBuffer(bytes.length));
    bytes.forEach((byte, index) => {
        dataView.setUint8(index, parseInt(byte, 16));
    });
    return parsePacketWrapper(dataView);
};

/**
 * Same as `reconstructPacketFromHexStr`, but with a base64-encoded input
 */
const reconstructPacketFromBase64Str = (b64String: string): ParsedWrapper =>
    parsePacketWrapper(charToDataView({ value: b64String }));

const createMeasurementWrapper = <_Sensor extends Sensor>(
    sensor: _Sensor,
    data: ParsedShapeOfSensor<_Sensor>['data'],
    dataByteTotal: number,
) =>
    merge(structuredClone(mockMeasurementPacketWrapper), {
        packet_length: PACKET_WRAPPER_HEADER_BYTE_LENGTH + MEASUREMENT_DATA_HEADER_BYTE_LENGTH + dataByteTotal,
        payload_data: { sensor_type: sensor.type, sensor_id: sensor.id, data },
    });

const reconstructHistoricalEcg = (charVal: string) => {
    const parsedWrapper = reconstructPacketFromBase64Str(charVal);
    expect(parsedWrapper.payload_type === 'PAYLOAD_MEAS_HIST').toBe(true);

    const parsedMeasurement = parseMeasurementData(parsedWrapper.payload_data);
    expect(parsedMeasurement.sensor_id === SENSORS.ECG.id).toBe(true);
    expect(parsedMeasurement.sensor_type === SENSORS.ECG.type).toBe(true);

    const parsedHistorical = parseHistoricalDataPayload(parsedMeasurement);

    return { parsedWrapper, parsedHistorical, parsedMeasurement };
};

const mockSettingsReadWrapper = {
    source_dev: 0,
    dest_dev: 15,
    payload_type: 'PAYLOAD_SETTING_READ_RESP',
    payload_type_id: PAYLOAD_TYPES.PAYLOAD_SETTING_READ_RESP,
} satisfies Partial<DataEncoderDecoder<Partial<ParsedSettingReadResponseWrapper>>['DecodedParsed']>;

const createSettingsReadResponseWrapper = <_Setting extends XMDSetting__Readable>(
    setting: _Setting,
    data: XMDSettingToParsedReadShape[_Setting['key']],
    value_length: number,
    result_code_id: ResultCodeID = RESULT_CODE_ID_BY_KEY.OK,
) => {
    return merge(structuredClone(mockSettingsReadWrapper), {
        packet_length: PACKET_WRAPPER_HEADER_BYTE_LENGTH + READ_SETTING_RESPONSE_HEADER_BYTE_LENGTH + value_length,
        payload_data: {
            transaction_id: 1,
            setting_id: setting.id,
            result_code: RESULT_CODES[result_code_id],
            result_code_id,
            value: data,
            value_length,
        },
    });
};

describe('data conversion (encode / decode) (sensors)', () => {
    describe('ecg handlers', () => {
        const sensor = SENSORS.ECG;

        test('throws if raw values exceed int16 ', () => {
            const values = [0, 32768];
            expect(() => {
                sensor.handlers.createBLEPayload(createMeasurementWrapper(sensor, values, 4));
            }).toThrow('out of range');
        });

        test('successful encoding / decoding', () => {
            const mockPacket = createMeasurementWrapper(sensor, [-32000, 32000, 0, -1, 40, 80], 2 * 6);
            const roundTrippedPacket = sensor.handlers.parseBLEPayload(sensor.handlers.createBLEPayload(mockPacket));
            expect(omit(roundTrippedPacket, ['packet_raw_b64_str'])).toEqual(mockPacket);
        });
    });

    test('XYZ handling (IMU, Gyro)', () => {
        [SENSORS.ACCELEROMETER, SENSORS.GYRO].forEach((sensor) => {
            // int16 overflow should throw
            expect(() => {
                sensor.handlers.createBLEPayload(createMeasurementWrapper(sensor, [{ x: 32767 + 1, y: 1, z: 1 }], 6));
            }).toThrow('out of range');

            // Encoding / Decoding
            const mockPacket = createMeasurementWrapper(
                sensor,
                [
                    { x: -100, y: 200, z: 20 },
                    { x: 49, y: -1, z: -1 },
                    { x: 100, y: 100, z: 100 },
                ],
                18,
            );
            const roundTrippedPacket = sensor.handlers.parseBLEPayload(sensor.handlers.createBLEPayload(mockPacket));
            expect(omit(roundTrippedPacket, ['packet_raw_b64_str'])).toEqual(mockPacket);
        });
    });

    test('Temperature handling (Patient, Room) | <REQ: REQ-3-12>', () => {
        [SENSORS.PATIENT_TEMP, SENSORS.ROOM_TEMP].forEach((sensor) => {
            // int16 overflow should throw
            expect(() => {
                sensor.handlers.createBLEPayload(createMeasurementWrapper(sensor, [0, 32768, 4, 0, 4], 10));
            }).toThrow('out of range');

            // Encoding / decoding
            const mockPacket = createMeasurementWrapper(sensor, [32767, -32767, 100, 0, 4], 10);
            const roundTrippedPacket = sensor.handlers.parseBLEPayload(sensor.handlers.createBLEPayload(mockPacket));
            expect(omit(roundTrippedPacket, ['packet_raw_b64_str'])).toEqual(mockPacket);
        });
    });

    test('Audio stream handling (Patient, Room)', () => {
        [SENSORS.PATIENT_MIC, SENSORS.ROOM_MIC].forEach((sensor) => {
            // int16 overflow should throw
            expect(() => {
                sensor.handlers.createBLEPayload(createMeasurementWrapper(sensor, [0, 32768, 4, 0, 4], 10));
            }).toThrow('out of range');

            // Encoding / decoding
            const mockPacket = createMeasurementWrapper(sensor, [32767, -32767, 100, 0, 4], 10);
            const roundTrippedPacket = sensor.handlers.parseBLEPayload(sensor.handlers.createBLEPayload(mockPacket));
            expect(omit(roundTrippedPacket, ['packet_raw_b64_str'])).toEqual(mockPacket);
        });
    });

    test('Audio stream handling (Stereo)', () => {
        const sensor = SENSORS.STEREO_MIC;
        // Data size is 4 bytes per sample (int16 x 2 channel)
        // int16 overflow should throw
        expect(() => {
            sensor.handlers.createBLEPayload(createMeasurementWrapper(sensor, [{ channel0: 32768, channel1: 0 }], 4));
        }).toThrow('out of range');

        // Encoding / decoding
        const mockPacket = createMeasurementWrapper(
            sensor,
            [
                { channel0: 32767, channel1: -32767 },
                { channel0: 100, channel1: 0 },
                { channel0: 4, channel1: 4 },
            ],
            12,
        );
        const roundTrippedPacket = sensor.handlers.parseBLEPayload(sensor.handlers.createBLEPayload(mockPacket));
        expect(omit(roundTrippedPacket, ['packet_raw_b64_str'])).toEqual(mockPacket);
    });
});

describe('data conversion (encode / decode) (settings)', () => {
    test('Device / system information handling (read)', () => {
        /**
         * Generated with v1.0.0, git hash 3ad8477f2a24f401e06f3d6ec3c28ee1f3fcf435, spec "revision 4"
         * Transaction ID = 7
         * {   'serial_number': 'ÿÿÿÿÿÿÿÿ',
         *      'manufacturer_data': 'ÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿ',
         *      'fw_version': '1.0.0-unstable+0'}
         */
        const actualDevKitPacketAsHexStr =
            '4c 00 0f 02 07 00 13 00 00 00 40 00 ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff 31 2e 30 2e 30 2d 75 6e 73 74 61 62 6c 65 2b 30 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00';

        const setting = SETTINGS.SYSTEM_INFORMATION;
        const readResponseHandlers = setting.handlers.read.response;
        const parsedData: XMDSettingToParsedReadShape['SYSTEM_INFORMATION'] = {
            serial: new DataView(new ArrayBuffer(8)),
            manufacturing_data: new DataView(new ArrayBuffer(24)),
            firmware_version: '1.0.0-unstable+0',
        };
        const mockPacket = createSettingsReadResponseWrapper(setting, parsedData, 64);
        // Packet wrapper header + payload header + value
        expect(mockPacket.packet_length).toEqual(4 + 8 + 64);
        const roundTrippedPacket = readResponseHandlers.parseBLEPayload(
            readResponseHandlers.createBLEPayload(mockPacket),
        );
        expect(omit(roundTrippedPacket, ['packet_raw_b64_str'])).toEqual(mockPacket);

        // Check against real data
        // The only difference should be the transaction ID
        const packetFromHex = reconstructPacketFromHexStr(actualDevKitPacketAsHexStr);
        expect(packetFromHex.packet_length).toEqual(4 + 8 + 64);
        expect(omit(readResponseHandlers.parseBLEPayload(packetFromHex), ['packet_raw_b64_str'])).toEqual({
            ...mockPacket,
            payload_data: {
                ...mockPacket.payload_data,
                transaction_id: 7,
            },
        });
    });

    type SingleNumberTestCase = {
        numType: Required<Parameters<typeof getSingleNumberSettingHandlers>[0]>['numType'];
        maxVal?: number;
        value: number | bigint;
        expectErr?: true | string;
    };

    test.each<SingleNumberTestCase>([
        // Is smaller than natural limit, but has an artificial maxVal
        { numType: 'Uint8', maxVal: 4, value: 5, expectErr: true },
        // Is larger than natural limit, with no explicit limit set
        { numType: 'Uint8', value: 256, expectErr: true },
        // All good
        { numType: 'Uint8', value: 255 },
        // Now, same as all three above, but for all num types
        // Uint16
        { numType: 'Uint16', maxVal: 4, value: 5, expectErr: true },
        { numType: 'Uint16', value: 65536, expectErr: true },
        { numType: 'Uint16', value: 65535 },
        // Uint32
        { numType: 'Uint32', maxVal: 4, value: 5, expectErr: true },
        { numType: 'Uint32', value: 4294967296, expectErr: true },
        { numType: 'Uint32', value: 4294967295 },
        // Uint48
        { numType: 'Uint48', maxVal: 4, value: 5, expectErr: true },
        { numType: 'Uint48', value: 281474976710656, expectErr: true },
        { numType: 'Uint48', value: 281474976710655 },
        // BigUint64
        { numType: 'BigUint64', maxVal: 4, value: 5, expectErr: true },
        // The upper range of BigInt doesn't really make sense to test against
    ])('Single number settings ($numType) (expectErr = $expectErr)', ({ numType, maxVal, value, expectErr }) => {
        // The setting used to test with doesn't really matter within the
        // context of this test, other than it needing to be something
        // that uses a single number value representation
        const setting = SETTINGS.CURRENT_TIME;
        const key = 'current_time';

        const handlers = getSingleNumberSettingHandlers({
            // This doesn't really matter in this context / for testing
            setting_id: setting.id,
            key,
            // Optional
            maxVal,
            // Required
            numType,
        }).read.response;

        if (expectErr) {
            const expectedErrStr = typeof expectErr === 'string' ? expectErr : 'exceeded max';
            expect(() => {
                handlers.createBLEPayload(
                    createSettingsReadResponseWrapper(
                        setting,
                        {
                            current_time: value as number,
                        },
                        0,
                    ),
                );
            }).toThrow(expectedErrStr);
            return;
        }

        const mockPacket = createSettingsReadResponseWrapper(
            setting,
            {
                current_time: value as number,
            },
            SupportedSingleNumberByteSizes[numType],
        );
        const roundTrippedPacket = handlers.parseBLEPayload(handlers.createBLEPayload(mockPacket));
        expect(omit(roundTrippedPacket, ['packet_raw_b64_str'])).toEqual(mockPacket);
    });

    // Bulk test of setting WRITE requests
    const SettingWriteRequestTestCases = [
        {
            setting: SETTINGS.READ_MEAS_HIST,
            values: [
                {
                    sample_count: 100,
                    sample_id_start: 0,
                    sensor_id: SENSORS.ECG.id,
                    sensor_type: SENSORS.ECG.type,
                },
                {
                    sample_count: 10091,
                    sample_id_start: 48,
                    sensor_id: SENSORS.ECG.id,
                    sensor_type: SENSORS.ECG.type,
                },
            ],
        },
        {
            setting: SETTINGS.LED_MODE,
            values: [
                {
                    xmd_local_id: 9,
                    start_time: 0,
                    LED_status: LEDPatterns.Device_Identification,
                },
                {
                    xmd_local_id: 10,
                    start_time: 8,
                    LED_status: LEDPatterns.No_Pattern,
                },
            ],
        },
        {
            setting: SETTINGS.OPERATING_MODE,
            values: [
                {
                    mode: OperatingModes.Un_Configured_Default,
                },
                {
                    mode: OperatingModes.ECG_Mode,
                },
            ],
        },
    ] satisfies Array<SettingWriteRequestTestCase>;
    test.each<SettingWriteRequestTestCase>(SettingWriteRequestTestCases)(
        'setting write [REQUEST] handlers (round-trip) for $setting.key',
        ({ setting, values }) => {
            for (const value of values) {
                const encoded = {
                    source_dev: 0,
                    dest_dev: 1,
                    payload_data: {
                        setting_id: setting.id,
                        transaction_id: 900,
                        value,
                    },
                };
                // @ts-expect-error
                const encodedBytes = setting.handlers.write.request.createBLEPayload(encoded);
                const decoded = setting.handlers.write.request.parseBLEPayload(encodedBytes);
                const commonKeys = ['source_dev', 'dest_dev'] as const;
                const commonPayloadKeys = ['setting_id', 'transaction_id', 'value'] as const;
                expect({
                    ...pick(encoded, commonKeys),
                    payload_data: pick(encoded.payload_data, commonPayloadKeys),
                }).toEqual({
                    ...pick(decoded, commonKeys),
                    payload_data: pick(decoded.payload_data, commonPayloadKeys),
                });
            }
        },
    );

    // Bulk test of setting READ responses
    const settingReadResponseTestCases = [
        {
            setting: SETTINGS.BATTERY_STATUS,
            values: [
                {
                    level: 50,
                },
            ],
        },
    ] satisfies Array<SettingReadResponseTestCase>;
    test.each<SettingReadResponseTestCase>(settingReadResponseTestCases)(
        'setting read [RESPONSE] handlers (round-trip) for $setting.key',
        ({ setting, values }) => {
            for (const value of values) {
                const encoded = {
                    source_dev: 0,
                    dest_dev: 1,
                    payload_data: {
                        setting_id: setting.id,
                        transaction_id: 900,
                        result_code: 'OK',
                        value,
                        value_length: 0,
                    },
                };
                // @ts-expect-error
                const encodedBytes = setting.handlers.read.response.createBLEPayload(encoded);
                const decoded = setting.handlers.read.response.parseBLEPayload(encodedBytes);
                const commonKeys = ['source_dev', 'dest_dev'] as const;
                const commonPayloadKeys = ['setting_id', 'transaction_id', 'value'] as const;
                expect({
                    ...pick(encoded, commonKeys),
                    payload_data: pick(encoded.payload_data, commonPayloadKeys),
                }).toEqual({
                    ...pick(decoded, commonKeys),
                    payload_data: pick(decoded.payload_data, commonPayloadKeys),
                });
            }
        },
    );
});

describe('Historical measurement sample interface', () => {
    test('should be able to round-trip decode/encode historical block headers', () => {
        const testCases: HistoricalBlockHeaderParsed[] = [
            {
                format: 'BLOCK_TYPE_16BIT',
                formatId: 0,
                blockDataSize: 10,
            },
            {
                format: 'BLOCK_TYPE_8BITOFFSET',
                formatId: 1,
                blockDataSize: 4,
            },
            {
                format: 'BLOCK_TYPE_4BITOFFSET',
                formatId: 2,
                blockDataSize: 2,
            },
            {
                format: 'BLOCK_TYPE_EMPTY',
                formatId: 3,
                blockDataSize: 5,
            },
        ];
        for (const decoded of testCases) {
            const encoded = Historical_Block_Header_Handlers.encode(decoded);
            expect(Historical_Block_Header_Handlers.decode(encoded)).toEqual(decoded);
        }
    });
    test('should be able to handle multiple blocks, with mixed offset types', async () => {
        const charVal =
            'bgAPBgkAAACEK+lKN4kBAEL0/gjwgfj+wEL0/gjwhfT+AAAATAxC8P4IAIH4/gxC9P4Q6IX0/sBAQMDMg/j+BAgAQvz+5AyB7P4EQ/D+CPz4hfT+AMBMTEBC6P4IBIj0/gAEQAQEwMAAQtz+GAg=';
        const { parsedMeasurement, parsedHistorical } = reconstructHistoricalEcg(charVal);
        expect(parsedMeasurement.sample_id_start).toEqual(9);

        const expected = {
            sample_id_start: 9,
            timestamp_relative_ms: 150870573001604,
            sensor_type: 1,
            sensor_id: 0,
            allSamples: [
                -268, -260, -276, -264, -268, -268, -268, -260, -276, -268, -268, -268, -268, -268, -268, -268, -264,
                -268, -268, -272, -272, -264, -264, -264, -264, -268, -268, -252, -276, -268, -272, -272, -268, -268,
                -264, -264, -268, -268, -272, -276, -264, -264, -260, -260, -268, -268, -268, -260, -288, -276, -276,
                -276, -272, -272, -264, -268, -276, -268, -268, -268, -272, -272, -268, -272, -268, -272, -268, -268,
                -280, -272, -268, -268, -268, -268, -268, -264, -260, -260, -260, -256, -256, -252, -256, -256, -260,
                -260, -260, -260, -292, -268, -260,
            ],
            blocks: [
                { sample_id_start: 9, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [-268, -260, -276] },
                { sample_id_start: 12, formatId: 2, format: 'BLOCK_TYPE_4BITOFFSET', samples: [-264, -268, -268] },
                { sample_id_start: 15, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [-268, -260, -276] },
                {
                    sample_id_start: 18,
                    formatId: 2,
                    format: 'BLOCK_TYPE_4BITOFFSET',
                    samples: [-268, -268, -268, -268, -268, -268, -268, -264, -268, -268, -272],
                },
                { sample_id_start: 29, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [-272, -264, -264] },
                { sample_id_start: 32, formatId: 2, format: 'BLOCK_TYPE_4BITOFFSET', samples: [-264, -264, -268] },
                { sample_id_start: 35, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [-268, -252, -276] },
                {
                    sample_id_start: 38,
                    formatId: 2,
                    format: 'BLOCK_TYPE_4BITOFFSET',
                    samples: [-268, -272, -272, -268, -268, -264, -264, -268, -268, -272, -276],
                },
                {
                    sample_id_start: 49,
                    formatId: 2,
                    format: 'BLOCK_TYPE_4BITOFFSET',
                    samples: [-264, -264, -260, -260, -268, -268, -268],
                },
                { sample_id_start: 56, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [-260, -288, -276] },
                { sample_id_start: 59, formatId: 2, format: 'BLOCK_TYPE_4BITOFFSET', samples: [-276, -276, -272] },
                {
                    sample_id_start: 62,
                    formatId: 1,
                    format: 'BLOCK_TYPE_8BITOFFSET',
                    samples: [-272, -264, -268, -276],
                },
                {
                    sample_id_start: 66,
                    formatId: 2,
                    format: 'BLOCK_TYPE_4BITOFFSET',
                    samples: [-268, -268, -268, -272, -272, -268, -272, -268, -272, -268, -268],
                },
                { sample_id_start: 77, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [-280, -272, -268] },
                {
                    sample_id_start: 80,
                    formatId: 2,
                    format: 'BLOCK_TYPE_4BITOFFSET',
                    samples: [
                        -268, -268, -268, -268, -264, -260, -260, -260, -256, -256, -252, -256, -256, -260, -260, -260,
                        -260,
                    ],
                },
                { sample_id_start: 97, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [-292, -268, -260] },
            ],
            totalMissingSampleCount: 0,
            totalSampleIdxRange: { start: 9, end: 100 },
        };
        expect(expected.allSamples).toEqual(concat(...expected.blocks.map((b) => b.samples)));
        expect(omit(parsedHistorical, ['data'])).toEqual(expected);
    });

    test('should be able to handle a completely empty block response', async () => {
        const charVal = 'FQAPBgAAAACy3NVKN4kBAMIJAAAA';
        const { parsedMeasurement, parsedHistorical } = reconstructHistoricalEcg(charVal);
        expect(parsedMeasurement.sample_id_start).toEqual(0);

        expect(omit(parsedHistorical, ['data'])).toEqual({
            sample_id_start: 0,
            timestamp_relative_ms: 150870571736242,
            sensor_type: 1,
            sensor_id: 0,
            allSamples: Array(9).fill(null),
            blocks: [
                {
                    sample_id_start: 0,
                    formatId: 3,
                    format: 'BLOCK_TYPE_EMPTY',
                    missingSampleCount: 9,
                },
            ],
            totalMissingSampleCount: 9,
            totalSampleIdxRange: {
                start: 0,
                end: 9,
            },
        });
    });

    test('should be able to handle a single 16-bit block', async () => {
        const charVal = 'FQAPBgAAAACRlR5KN4kBAAL9E+pM';
        const { parsedMeasurement, parsedHistorical } = reconstructHistoricalEcg(charVal);
        expect(parsedMeasurement.sample_id_start).toEqual(0);

        expect(omit(parsedHistorical, ['data'])).toEqual({
            sample_id_start: 0,
            timestamp_relative_ms: 150870559724945,
            sensor_type: 1,
            sensor_id: 0,
            allSamples: [5117, 19690],
            blocks: [
                {
                    sample_id_start: 0,
                    formatId: 0,
                    format: 'BLOCK_TYPE_16BIT',
                    samples: [5117, 19690],
                },
            ],
            totalMissingSampleCount: 0,
            totalSampleIdxRange: {
                start: 0,
                end: 2,
            },
        });
    });

    test('can handle non-zero start', () => {
        const charVal =
            '0wAPBrVZAACVKWEDAAABAD7l+rj4LPfK9vr3b/q4+076Svj79uX2iPjv+q37zPno99f2Ifcw+VL7X/tA+Xj3uPZq98T5nPv0+tD4Q/fU9vf3PnD6yft0+mT4Avfp9n/44/qz++H57vfd9iL3JflU+4L7Yfmb98n2cvfD+Z/7Cfvf+Ef3y/by90f6r/tt+lv4+/Y+3PZn+M/6s/vy+Qb45vYd9w35Q/t++2/5qvfQ9mP3o/mH+w/78fhP99H23vdN+sz7p/qW+DD38vZl+Mr6v/sM+g==';
        const { parsedMeasurement, parsedHistorical } = reconstructHistoricalEcg(charVal);
        expect(parsedMeasurement.sample_id_start).toEqual(22965);

        expect(omit(parsedHistorical, ['data'])).toEqual({
            sample_id_start: 22965,
            timestamp_relative_ms: 56699285,
            sensor_type: 1,
            sensor_id: 0,
            allSamples: [
                -1307, -1864, -2260, -2358, -2054, -1425, -1096, -1458, -1974, -2309, -2331, -1912, -1297, -1107, -1588,
                -2072, -2345, -2271, -1744, -1198, -1185, -1728, -2184, -2376, -2198, -1596, -1124, -1292, -1840, -2237,
                -2348, -2057, -1424, -1079, -1420, -1948, -2302, -2327, -1921, -1309, -1101, -1567, -2066, -2339, -2270,
                -1755, -1196, -1150, -1695, -2149, -2359, -2190, -1597, -1121, -1271, -1825, -2233, -2357, -2062, -1465,
                -1105, -1427, -1957, -2309, -2340, -1945, -1329, -1101, -1550, -2042, -2330, -2275, -1779, -1213, -1154,
                -1681, -2134, -2352, -2205, -1629, -1145, -1265, -1807, -2225, -2351, -2082, -1459, -1076, -1369, -1898,
                -2256, -2318, -1947, -1334, -1089, -1524,
            ],
            blocks: [
                {
                    sample_id_start: 22965,
                    formatId: 0,
                    format: 'BLOCK_TYPE_16BIT',
                    samples: [
                        -1307, -1864, -2260, -2358, -2054, -1425, -1096, -1458, -1974, -2309, -2331, -1912, -1297,
                        -1107, -1588, -2072, -2345, -2271, -1744, -1198, -1185, -1728, -2184, -2376, -2198, -1596,
                        -1124, -1292, -1840, -2237, -2348, -2057,
                    ],
                },
                {
                    sample_id_start: 22997,
                    formatId: 0,
                    format: 'BLOCK_TYPE_16BIT',
                    samples: [
                        -1424, -1079, -1420, -1948, -2302, -2327, -1921, -1309, -1101, -1567, -2066, -2339, -2270,
                        -1755, -1196, -1150, -1695, -2149, -2359, -2190, -1597, -1121, -1271, -1825, -2233, -2357,
                        -2062, -1465, -1105, -1427, -1957, -2309,
                    ],
                },
                {
                    sample_id_start: 23029,
                    formatId: 0,
                    format: 'BLOCK_TYPE_16BIT',
                    samples: [
                        -2340, -1945, -1329, -1101, -1550, -2042, -2330, -2275, -1779, -1213, -1154, -1681, -2134,
                        -2352, -2205, -1629, -1145, -1265, -1807, -2225, -2351, -2082, -1459, -1076, -1369, -1898,
                        -2256, -2318, -1947, -1334, -1089, -1524,
                    ],
                },
            ],
            totalMissingSampleCount: 0,
            totalSampleIdxRange: { start: 22965, end: 23061 },
        });
    });

    /**
     * If `.push(...values)` is used to fill empty values, instead of a loop, the parser
     * will end up triggering a callstack size overrun exception; this test exercises that
     * the proper construction method is used
     */
    test('can handle large null samples without exceeding stack', () => {
        const charVal = 'FQAPBgAAAABSNXtLN4kBAMJjqQMA';
        const { parsedMeasurement, parsedHistorical } = reconstructHistoricalEcg(charVal);
        expect(parsedMeasurement.sample_id_start).toEqual(0);

        expect(omit(parsedHistorical, ['data'])).toEqual({
            sample_id_start: 0,
            timestamp_relative_ms: 150870582572370,
            sensor_type: 1,
            sensor_id: 0,
            allSamples: Array(239971).fill(null),
            blocks: [{ sample_id_start: 0, formatId: 3, format: 'BLOCK_TYPE_EMPTY', missingSampleCount: 239971 }],
            totalMissingSampleCount: 239971,
            totalSampleIdxRange: { start: 0, end: 239971 },
        });
    });

    test('Can handle edge-case with many mixed sample types', () => {
        const charVal =
            'vAAPBrI8nQAUlur4BQABABJIAyQE2QPAAhIC9AF8ApkDJQRzA0JsAoAfBtoC9AMrBC4DQkQCn0kGKwMXBOwD1AJCGALSfRKOAzcEmwOHAv4BBgLBAt0DLwRHA0JTAps/BiMDGwQJBPQCQjMCzGwSfQM4BL8DpgIGAvwBoALEAzgEXQNCXAKSKAb8Av8DCATuAkIiArxgEk4DHwS6A6UCAQL0AYkCqgMuBGwDQmgChB8G4AL0AxYEEwMAMwI=';
        const { parsedMeasurement, parsedHistorical } = reconstructHistoricalEcg(charVal);
        expect(parsedMeasurement.sample_id_start).toEqual(10304690);
        expect(parsedMeasurement.timestamp_relative_ms).toEqual(25650959892);

        // Snapshot comparison
        expect(omit(parsedHistorical, ['data'])).toEqual({
            sample_id_start: 10304690,
            timestamp_relative_ms: 25650959892,
            sensor_type: 1,
            sensor_id: 0,
            allSamples: [
                840, 1060, 985, 704, 530, 500, 636, 921, 1061, 883, 620, 492, 523, 730, 1012, 1067, 814, 580, 483, 556,
                811, 1047, 1004, 724, 536, 490, 615, 910, 1079, 923, 647, 510, 518, 705, 989, 1071, 839, 595, 494, 557,
                803, 1051, 1033, 756, 563, 511, 619, 893, 1080, 959, 678, 518, 508, 672, 964, 1080, 861, 604, 494, 534,
                764, 1023, 1032, 750, 546, 478, 574, 846, 1055, 954, 677, 513, 500, 649, 938, 1070, 876, 616, 492, 523,
                736, 1012, 1046, 787, 563,
            ],
            blocks: [
                {
                    sample_id_start: 10304690,
                    formatId: 0,
                    format: 'BLOCK_TYPE_16BIT',
                    samples: [840, 1060, 985, 704, 530, 500, 636, 921, 1061, 883],
                },
                { sample_id_start: 10304700, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [620, 492, 523] },
                { sample_id_start: 10304703, formatId: 0, format: 'BLOCK_TYPE_16BIT', samples: [730, 1012, 1067, 814] },
                { sample_id_start: 10304707, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [580, 483, 556] },
                { sample_id_start: 10304710, formatId: 0, format: 'BLOCK_TYPE_16BIT', samples: [811, 1047, 1004, 724] },
                { sample_id_start: 10304714, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [536, 490, 615] },
                {
                    sample_id_start: 10304717,
                    formatId: 0,
                    format: 'BLOCK_TYPE_16BIT',
                    samples: [910, 1079, 923, 647, 510, 518, 705, 989, 1071, 839],
                },
                { sample_id_start: 10304727, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [595, 494, 557] },
                { sample_id_start: 10304730, formatId: 0, format: 'BLOCK_TYPE_16BIT', samples: [803, 1051, 1033, 756] },
                { sample_id_start: 10304734, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [563, 511, 619] },
                {
                    sample_id_start: 10304737,
                    formatId: 0,
                    format: 'BLOCK_TYPE_16BIT',
                    samples: [893, 1080, 959, 678, 518, 508, 672, 964, 1080, 861],
                },
                { sample_id_start: 10304747, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [604, 494, 534] },
                { sample_id_start: 10304750, formatId: 0, format: 'BLOCK_TYPE_16BIT', samples: [764, 1023, 1032, 750] },
                { sample_id_start: 10304754, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [546, 478, 574] },
                {
                    sample_id_start: 10304757,
                    formatId: 0,
                    format: 'BLOCK_TYPE_16BIT',
                    samples: [846, 1055, 954, 677, 513, 500, 649, 938, 1070, 876],
                },
                { sample_id_start: 10304767, formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET', samples: [616, 492, 523] },
                { sample_id_start: 10304770, formatId: 0, format: 'BLOCK_TYPE_16BIT', samples: [736, 1012, 1046, 787] },
                { sample_id_start: 10304774, formatId: 0, format: 'BLOCK_TYPE_16BIT', samples: [563] },
            ],
            totalMissingSampleCount: 0,
            totalSampleIdxRange: { start: 10304690, end: 10304775 },
        });
    });
});

describe('Historical measurement processing / computation', () => {
    const _standaloneEODPacket = {
        charVal: 'FQAPBgAAAAAAAAAAAAABAMIAAAAA',
        parsed: {
            sample_id_start: 0,
            timestamp_relative_ms: 0,
            sensor_type: 1,
            sensor_id: 0,
            allSamples: [],
            blocks: [{ sample_id_start: 0, formatId: 3, format: 'BLOCK_TYPE_EMPTY', missingSampleCount: 0 }],
            totalMissingSampleCount: 0,
            totalSampleIdxRange: { start: 0, end: 0 },
        },
    };
    const getStandaloneEODPacket = () => {
        const reconstructed = reconstructHistoricalEcg(_standaloneEODPacket.charVal);
        expect(omit(reconstructed.parsedHistorical, ['data'])).toEqual(_standaloneEODPacket.parsed);
        expect(getIsBlockEOD(reconstructed.parsedHistorical.blocks[0])).toBe(true);
        return reconstructed;
    };

    describe('Historical computation edge-cases', () => {
        test('Can process with EOD as separate packet', () => {
            const packetWithData = reconstructHistoricalEcg('GgAPBlkkUgDkkvYcAwABAEIc/+QIggj/AAg');
            const expectedPacketWithDataContents = {
                sample_id_start: 5383257,
                timestamp_relative_ms: 13370823396,
                sensor_type: 1,
                sensor_id: 0,
                allSamples: [-228, -256, -248, -248, -248, -248, -248, -256],
                blocks: [
                    {
                        sample_id_start: 5383257,
                        formatId: 1,
                        format: 'BLOCK_TYPE_8BITOFFSET',
                        samples: [-228, -256, -248],
                    },
                    {
                        sample_id_start: 5383260,
                        formatId: 2,
                        format: 'BLOCK_TYPE_4BITOFFSET',
                        samples: [-248, -248, -248, -248, -256],
                    },
                ],
                totalMissingSampleCount: 0,
                totalSampleIdxRange: { start: 5383257, end: 5383265 },
            };
            expect(omit(packetWithData.parsedHistorical, ['data'])).toEqual(expectedPacketWithDataContents);
            const eodPacket = getStandaloneEODPacket();

            const computedHistoricalInfo = computeHistoricalInfo([
                packetWithData.parsedHistorical,
                eodPacket.parsedHistorical,
            ]);
            expect(computedHistoricalInfo).toEqual({
                contiguousSamples: expectedPacketWithDataContents.allSamples,
                contiguousBlocks: expectedPacketWithDataContents.blocks,
                totalSampleIdxRange: { start: 5383257, end: 5383265, count: 8 },
            });

            // We should get the same results, whether or not the EOD block is included
            const blockTests = [
                expectedPacketWithDataContents.blocks,
                [...expectedPacketWithDataContents.blocks, _standaloneEODPacket.parsed.blocks[0]],
            ] as Array<Array<HistoricalDataBlock>>;
            for (const blocks of blockTests) {
                const computedTrackingInfo = computeSampleTrackingInfo({ blocks, sampleRateHz: 400 });
                expect(computedTrackingInfo).toEqual({
                    sample_id_start: 5383257,
                    sample_id_end: 5383265,
                    droppedSampleCount: { emptyBlock: 0, other: 0 },
                    droppedTotalMicroSeconds: { emptyBlock: 0, other: 0 },
                    observedSampleCount: 8,
                    observedTotalMicroSeconds: 20000,
                    observedSampleRateHz: 400,
                    totalMicroSeconds: 20000,
                });
            }
        });
        test('Throws if there is nothing to compute', () => {
            const { parsedHistorical } = getStandaloneEODPacket();
            expect(() => computeHistoricalInfo(parsedHistorical)).toThrow();
        });
    });
});

describe('can encode samples to the historical block format, for simulator usage', () => {
    const mockSharedProps = {
        source_dev: 0,
        dest_dev: 1,
        sampleRateHz: 400,
        sensor_id: SENSORS.ECG.id,
        sensor_type: SENSORS.ECG.type,
    } satisfies Partial<HistoricalBlockEncoderInputs>;

    /**
     * Validates that the encoder output is consistent with its inputs, then
     * performs a full round-trip (encode → raw bytes → decode) to verify
     * the binary representation can be faithfully reconstructed.
     */
    const testEncoderInputsAgainstOutputs = ({
        encoderInputs: _inputs,
        encoded: { packets, encodedWrappers },
    }: {
        encoderInputs: HistoricalBlockEncoderInputs;
        encoded: ReturnType<typeof encodeSamplesToHistoricalBlocks>;
    }) => {
        // Derive the expected missing-sample count from nulls in the input
        const inputs = {
            ..._inputs,
            totalMissingSampleCount: _inputs.allSamples.filter((v) => v === null).length,
        };

        let outputSamplePointer: null | number = null;
        let outputAllSamples: typeof inputs.allSamples = [];

        // Sensor metadata that must be identical between input and every output packet
        const sharedCheckKeys = ['sensor_id', 'sensor_type'] satisfies Array<
            keyof (HistoricalBlockEncoderInputs | ParsedHistoricalMeasurementData)
        >;

        for (const packet of packets) {
            // Accumulate samples across packets so we can compare against the full input later
            outputAllSamples = outputAllSamples.concat(packet.allSamples);

            // Each packet must carry the same sensor metadata as the input
            expect(pick(inputs, sharedCheckKeys)).toEqual(pick(packet, sharedCheckKeys));

            // Track the running sample index to verify contiguous, gap-free packet offsets
            if (outputSamplePointer === null) {
                expect(packet.sample_id_start).toEqual(inputs.sample_id_start);
                outputSamplePointer = packet.sample_id_start;
            }
            outputSamplePointer += packet.allSamples.length;
            expect(outputSamplePointer).toEqual(packet.totalSampleIdxRange.end);
        }

        // The concatenated samples from all packets must exactly match the original input
        expect(outputAllSamples).toEqual(inputs.allSamples);

        // Round-trip: decode each raw BLE packet and verify it matches the parsed output
        encodedWrappers.forEach((rawBytes, idx) => {
            let decoded: ParsedHistoricalMeasurementWrapper;
            try {
                decoded = Historical_Measurement_Handlers.parseBLEPayload(rawBytes);
            } catch (err) {
                console.log('Round-trip decode failed for packet', idx, packets[idx]);
                throw err;
            }
            const parsedHistorical = decoded.payload_data.data;
            // First, compare parsed omitting raw data
            expect(omit(parsedHistorical, ['data'])).toEqual(omit(packets[idx], ['data']));
            // Separately compare actual bytes
            expect(parsedHistorical.data).toEqual(packets[idx].data);
        });
    };

    test('can encode small differences, with diff encoding', () => {
        const encoderInputs = {
            ...mockSharedProps,
            sample_id_start: 1,
            allSamples: [1000, 1001, 1002, 999, 998, 1003],
            timestamp_relative_ms: 0,
        } satisfies HistoricalBlockEncoderInputs;
        const encoded = encodeSamplesToHistoricalBlocks(encoderInputs);
        expect(encoded.packets).toHaveLength(1);

        testEncoderInputsAgainstOutputs({
            encoderInputs,
            encoded,
        });
    });

    test('can encode with empty samples / blocks', () => {
        const encoderInputs = {
            ...mockSharedProps,
            sample_id_start: 0,
            allSamples: [null, null, null, 500, 501, null, null],
            timestamp_relative_ms: 0,
        };
        const encoded = encodeSamplesToHistoricalBlocks(encoderInputs);
        expect(encoded.packets).toHaveLength(1);

        testEncoderInputsAgainstOutputs({
            encoderInputs,
            encoded,
        });

        expect(encoded.packets[0].blocks).toEqual([
            {
                sample_id_start: 0,
                formatId: 3,
                format: 'BLOCK_TYPE_EMPTY',
                missingSampleCount: 3,
            },
            {
                sample_id_start: 3,
                formatId: 1,
                format: 'BLOCK_TYPE_8BITOFFSET',
                samples: [500, 501],
            },
            {
                sample_id_start: 5,
                formatId: 3,
                format: 'BLOCK_TYPE_EMPTY',
                missingSampleCount: 2,
            },
        ]);
    });

    test('can encode differences that require avoiding bit-packing', () => {
        const allSamples = [32000, -32000, 30000, -30000];
        const encoderInputs = {
            ...mockSharedProps,
            sample_id_start: 50,
            allSamples,
            timestamp_relative_ms: 0,
        };
        const encoded = encodeSamplesToHistoricalBlocks(encoderInputs);
        expect(encoded.packets).toHaveLength(1);

        testEncoderInputsAgainstOutputs({
            encoderInputs,
            encoded,
        });

        expect(encoded.packets[0].blocks).toEqual([
            {
                sample_id_start: 50,
                formatId: 0,
                format: 'BLOCK_TYPE_16BIT',
                samples: allSamples,
            },
        ]);
    });

    test('can encode to multiple packets to avoid MTU overflow', () => {
        const allSamples = [
            20000,
            20040,
            300,
            -20,
            4000,
            20310,
            20320,
            20321,
            null,
            null,
            null,
            9000,
            8282,
            1414,
            1413,
            1414,
            1414,
            133,
            0,
            0,
            1,
        ];
        const encoderInputs = {
            ...mockSharedProps,
            sample_id_start: 50,
            allSamples,
            timestamp_relative_ms: 0,
            //
            maxMtu: 40,
        } satisfies HistoricalBlockEncoderInputs;
        const encoded = encodeSamplesToHistoricalBlocks(encoderInputs);
        expect(sumBy(encoded.packets, (p) => p.data.byteLength)).toEqual(43);
        expect(encoded.packets).toHaveLength(2);

        testEncoderInputsAgainstOutputs({
            encoderInputs,
            encoded,
        });

        expect(encoded.packets[0].blocks).toEqual([
            {
                format: 'BLOCK_TYPE_16BIT',
                formatId: 0,
                sample_id_start: 50,
                samples: [20000, 20040, 300, -20, 4000, 20310, 20320, 20321],
            },
            {
                format: 'BLOCK_TYPE_EMPTY',
                formatId: 3,
                missingSampleCount: 3,
                sample_id_start: 58,
            },
        ]);

        expect(encoded.packets[1].blocks).toEqual([
            {
                format: 'BLOCK_TYPE_16BIT',
                formatId: 0,
                sample_id_start: 61,
                samples: [9000, 8282, 1414, 1413, 1414, 1414, 133, 0, 0, 1],
            },
        ]);
    });

    test('handles non-integer ms-per-sample without floating-point timestamp errors', () => {
        // At 360Hz, ms/sample = 1000/360 ≈ 2.778, so most packet splits produce float timestamps.
        // Large differences force BLOCK_TYPE_16BIT (2 bytes/sample), and small maxSamplesPerBlock
        // ensures multiple blocks that overflow the MTU into separate packets.
        const allSamples = range(0, 20).map((i) => (i % 2 === 0 ? 1000 : -1000));
        const encoderInputs = {
            ...mockSharedProps,
            sampleRateHz: 360,
            sample_id_start: 0,
            allSamples,
            timestamp_relative_ms: 100,
            maxMtu: 30,
            maxSamplesPerBlock: 5,
        } satisfies HistoricalBlockEncoderInputs;
        const encoded = encodeSamplesToHistoricalBlocks(encoderInputs);
        expect(encoded.packets.length).toBeGreaterThan(1);

        for (const packet of encoded.packets) {
            expect(Number.isInteger(packet.timestamp_relative_ms)).toBe(true);
        }

        testEncoderInputsAgainstOutputs({
            encoderInputs,
            encoded,
        });
    });

    test('non-zero starting timestamp remains integer across packet boundaries', () => {
        // Large differences force 16-bit encoding; small blocks + small MTU force multi-packet
        const allSamples = range(0, 21).map((i) => (i % 2 === 0 ? 500 : -500));
        const encoderInputs = {
            ...mockSharedProps,
            sample_id_start: 100,
            allSamples,
            timestamp_relative_ms: 12345,
            maxMtu: 30,
            maxSamplesPerBlock: 5,
        } satisfies HistoricalBlockEncoderInputs;
        const encoded = encodeSamplesToHistoricalBlocks(encoderInputs);
        expect(encoded.packets.length).toBeGreaterThan(1);

        for (const packet of encoded.packets) {
            expect(Number.isInteger(packet.timestamp_relative_ms)).toBe(true);
        }

        testEncoderInputsAgainstOutputs({
            encoderInputs,
            encoded,
        });
    });

    test('can round-trip encode and decode historical data', () => {
        const allSamples = range(-32768, 32768);

        const encoderInputs = {
            ...mockSharedProps,
            sample_id_start: 50,
            allSamples,
            timestamp_relative_ms: 0,
            maxMtu: 480,
        } satisfies HistoricalBlockEncoderInputs;
        const encoded = encodeSamplesToHistoricalBlocks(encoderInputs);
        expect(encoded.packets).toHaveLength(158);

        // Round-trip decode is now handled inside testEncoderInputsAgainstOutputs
        testEncoderInputsAgainstOutputs({
            encoderInputs,
            encoded,
        });
    });

    test('16BIT blocks with many samples do not overflow the 6-bit block header data size field', () => {
        // 40 samples of alternating large deltas force BLOCK_TYPE_16BIT.
        // With the old default maxSamplesPerBlock=40, blockDataSize=80 overflows the
        // 6-bit header field (max 65), silently truncating to 16 and corrupting the
        // packet so that the decoder misinterprets ECG data bytes as block headers.
        const allSamples = range(0, 40).map((i) => (i % 2 === 0 ? 30000 : -30000));

        const encoderInputs = {
            ...mockSharedProps,
            sample_id_start: 0,
            allSamples,
            timestamp_relative_ms: 0,
        } satisfies HistoricalBlockEncoderInputs;

        const encoded = encodeSamplesToHistoricalBlocks(encoderInputs);

        // Round-trip: decode each encoded packet and verify all samples survive intact
        testEncoderInputsAgainstOutputs({
            encoderInputs,
            encoded,
        });
    });
});
