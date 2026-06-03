import { quickBase64 } from '@/common/isomorphic';
import { describe, expect, test } from '@jest/globals';
import { base64ToDataView, BitPackers, dataViewToBase64, RunLengthEncoders } from './buffers';

describe('RLE handling', () => {
    const testCases = [
        {
            unpacked: [1, -2, 0.1, null, null, null, undefined, undefined, null, 4, 1, 5, 5, 2],
            packed: [1, -2, 0.1, [3, null], [2, undefined], null, 4, 1, [2, 5], 2],
        },
        { unpacked: [null, null, null, null], packed: [[4, null]] },
        { unpacked: [1, 1, 1, 1], packed: [[4, 1]] },
        { unpacked: [undefined, 2, 2, 2, 3], packed: [undefined, [3, 2], 3] },
        { unpacked: [5, null, 5, null, 5, null], packed: [5, null, 5, null, 5, null] },
        { unpacked: [], packed: [] },
    ];

    test.each(testCases)('packs and unpacks correctly for %#', ({ unpacked, packed }) => {
        expect(RunLengthEncoders.toPackedArr(unpacked)).toEqual(packed);
        expect(RunLengthEncoders.fromPackedArr(packed)).toEqual(unpacked);
    });
});

describe('Bitpackers', () => {
    describe('toSigned4Pair and fromSigned4Pair', () => {
        const testCases = [
            { byte: 0x00, expected: [0, 0] },
            { byte: 0x11, expected: [1, 1] },
            { byte: 0x77, expected: [7, 7] },
            { byte: 0x88, expected: [-8, -8] },
            { byte: 0xff, expected: [-1, -1] },
            { byte: 0x87, expected: [-8, 7] },
            { byte: 0x78, expected: [7, -8] },
            { byte: 0x12, expected: [1, 2] },
            { byte: 0x34, expected: [3, 4] },
            { byte: 0x9a, expected: [-7, -6] },
            { byte: 0xfe, expected: [-1, -2] },
        ];

        test.each(testCases)('unpacks byte $byte to $expected', ({ byte, expected }) => {
            expect(BitPackers.toSigned4Pair(byte)).toEqual(expected);
        });

        test.each(testCases)('packs $expected to byte $byte', ({ byte, expected }) => {
            expect(BitPackers.fromSigned4Pair(expected as [number, number])).toBe(byte);
        });

        test('round trip conversion preserves values', () => {
            for (let byte = 0; byte <= 255; byte++) {
                const unpacked = BitPackers.toSigned4Pair(byte);
                const repacked = BitPackers.fromSigned4Pair(unpacked as [number, number]);
                expect(repacked).toBe(byte);
            }
        });

        test('fromSigned4Pair throws error for wrong array length', () => {
            expect(() => BitPackers.fromSigned4Pair([1] as any)).toThrow('Expected 2 values');
            expect(() => BitPackers.fromSigned4Pair([1, 2, 3] as any)).toThrow('Expected 2 values');
        });

        test('fromSigned4Pair throws error for out of range values', () => {
            expect(() => BitPackers.fromSigned4Pair([8, 0])).toThrow('Value out of range for signed 4-bit number');
            expect(() => BitPackers.fromSigned4Pair([-9, 0])).toThrow('Value out of range for signed 4-bit number');
            expect(() => BitPackers.fromSigned4Pair([0, 8])).toThrow('Value out of range for signed 4-bit number');
            expect(() => BitPackers.fromSigned4Pair([0, -9])).toThrow('Value out of range for signed 4-bit number');
        });
    });

    describe('toSigned8 and fromSigned8', () => {
        const testCases = [
            { byte: 0x00, expected: 0 },
            { byte: 0x01, expected: 1 },
            { byte: 0x7f, expected: 127 },
            { byte: 0x80, expected: -128 },
            { byte: 0xff, expected: -1 },
            { byte: 0xfe, expected: -2 },
            { byte: 0x81, expected: -127 },
            { byte: 0x40, expected: 64 },
            { byte: 0xc0, expected: -64 },
        ];

        test.each(testCases)('unpacks byte $byte to $expected', ({ byte, expected }) => {
            expect(BitPackers.toSigned8(byte)).toBe(expected);
        });

        test.each(testCases)('packs $expected to byte $byte', ({ byte, expected }) => {
            expect(BitPackers.fromSigned8(expected)).toBe(byte);
        });

        test('round trip conversion preserves values', () => {
            for (let byte = 0; byte <= 255; byte++) {
                const unpacked = BitPackers.toSigned8(byte);
                const repacked = BitPackers.fromSigned8(unpacked);
                expect(repacked).toBe(byte);
            }
        });

        test('fromSigned8 throws error for out of range values', () => {
            expect(() => BitPackers.fromSigned8(128)).toThrow('Value out of range for signed 8-bit number');
            expect(() => BitPackers.fromSigned8(-129)).toThrow('Value out of range for signed 8-bit number');
            expect(() => BitPackers.fromSigned8(256)).toThrow('Value out of range for signed 8-bit number');
        });

        test('fromSigned8 accepts boundary values', () => {
            expect(() => BitPackers.fromSigned8(127)).not.toThrow();
            expect(() => BitPackers.fromSigned8(-128)).not.toThrow();
        });
    });
});

describe('nodejs base64 handling', () => {
    test('Can handle bi-direction conversion under nodejs isomorphic usage (base64, byte arrays, dataviews)', () => {
        const testDataStr = 'Hello world! 🌎';
        const expectedBase64Str = 'SGVsbG8gd29ybGQhIPCfjI4=';
        const uint8Arr = new TextEncoder().encode(testDataStr);

        // Test base64 <-> byte array
        const base64Str = quickBase64.fromByteArray(uint8Arr);
        expect(base64Str).toEqual(expectedBase64Str);
        const roundTrippedBytes = quickBase64.toByteArray(base64Str);
        expect(new TextDecoder().decode(roundTrippedBytes)).toEqual(testDataStr);

        // Test dataview conversion
        const dataViewFromBase64 = base64ToDataView(expectedBase64Str);
        const roundTrippedBase64Str = dataViewToBase64(dataViewFromBase64);
        expect(roundTrippedBase64Str).toEqual(expectedBase64Str);
    });
});
