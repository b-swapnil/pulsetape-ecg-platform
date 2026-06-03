import { globalFlags } from '@/store';
import { BitPackers } from '@/utils/buffers';
import { EncodingInputsError } from '@types';
import { assert, sum, sumBy } from 'es-toolkit';
import type {
    MeasurementPayloadHandler,
    ParsedMeasurementData,
    ParsedWrapper,
    PayloadHandler,
    SensorID,
    SensorType,
    StereoMicVal,
    XYZVal,
} from './ble_types';
import {
    generateMeasurementPacketWrapper,
    MEASUREMENT_DATA_HEADER_BYTE_LENGTH,
    parseMeasurementData,
    parseMeasurementPacketWrapper,
    resolveBytesOrObjToWrapper,
} from './ble_utils';

/**
 * Note: Naming convention is taken directly from C2G Python scripts, for convenience
 */
const BlockFormatToType = {
    0: 'BLOCK_TYPE_16BIT',
    1: 'BLOCK_TYPE_8BITOFFSET',
    2: 'BLOCK_TYPE_4BITOFFSET',
    3: 'BLOCK_TYPE_EMPTY',
} as const;
type BlockFormatId = keyof typeof BlockFormatToType;
type BlockFormat = (typeof BlockFormatToType)[BlockFormatId];
export type HistoricalDataBlock = {
    /**
     * WARNING: For everything after the very first block, this is technically
     * computed rather than passed as-is from the firmware
     */
    sample_id_start: number;
} & (
    | {
          formatId: Exclude<BlockFormatId, 3>;
          format: Exclude<BlockFormat, 'BLOCK_TYPE_EMPTY'>;
          samples: number[];
      }
    | {
          formatId: 3;
          format: 'BLOCK_TYPE_EMPTY';
          /**
           * 0 = This is an `EndOfData` block
           */
          missingSampleCount: number;
      }
);

export type ParsedHistoricalMeasurementData = ParsedMeasurementData & {
    /**
     * NOTE: This is intended to hold contiguous values, with null in place of holes
     */
    allSamples: Array<number | null>;
    blocks: HistoricalDataBlock[];
    totalMissingSampleCount: number;
    /**
     * This is the range of referenced sample IDs, as observed in the response, NOT necessarily
     * always equal to `allSamples.length`. This is because there could be a difference between
     * the requested data, and what is actually available in the buffer (leaving holes)
     */
    totalSampleIdxRange: {
        start: number;
        end: number;
    };
};

export type HistoricalBlockHeaderParsed = Pick<HistoricalDataBlock, 'format' | 'formatId'> & {
    blockDataSize: number;
};

/**
 * Block header is a 1-byte chunk, with:
 *   byte[7:6] = block_format (0,1,2,3)
 *   byte[0:5] data_size_m_2
 */
export const Historical_Block_Header_Handlers = {
    /** 6-bit field stores (blockDataSize - 2), so max blockDataSize = 63 + 2 = 65 */
    MAX_BLOCK_DATA_SIZE: 65,
    encode: (decoded: HistoricalBlockHeaderParsed): number => {
        assert(decoded.blockDataSize > 0, `Cannot encode a block data size of ${decoded.blockDataSize} (invalid)`);
        assert(
            decoded.blockDataSize <= 65,
            `Block data size ${decoded.blockDataSize} exceeds 6-bit max of 65 (format=${decoded.format}, formatId=${decoded.formatId})`,
        );
        const { formatId, blockDataSize } = decoded;
        if (!([0, 1, 2, 3] as const).includes(formatId)) {
            throw new Error(`Invalid block format of ${formatId}`);
        }
        return (formatId << 6) | ((blockDataSize - 2) & 0x3f);
    },
    decode: (encoded: number): HistoricalBlockHeaderParsed => {
        const formatId = ((encoded >> 6) & 0x3) as BlockFormatId;
        if (!([0, 1, 2, 3] as const).includes(formatId)) {
            throw new Error(`Invalid block format of ${formatId}`);
        }
        const format = BlockFormatToType[formatId];
        return {
            formatId,
            format,
            blockDataSize: (encoded & 0x3f) + 2,
        };
    },
};

/**
 * Encodes an *individual* historical data block (parsed) to the representative raw bytes
 */
const encodeHistoricalDataBlock = (block: HistoricalDataBlock): ArrayBuffer => {
    if (block.format === 'BLOCK_TYPE_EMPTY') {
        // Header (1) + uint32 missing count (4) = 5 bytes
        const blockDataSize = 5;
        const buffer = new ArrayBuffer(blockDataSize);
        const view = new DataView(buffer);

        const blockHeader = Historical_Block_Header_Handlers.encode({
            ...block,
            blockDataSize,
        });
        view.setUint8(0, blockHeader);
        view.setUint32(1, block.missingSampleCount, true);

        return buffer;
    }

    const samples = block.samples;
    if (samples.length === 0) {
        throw new EncodingInputsError('Non-empty block must have samples');
    }

    const encodedData = generateBlockSampleBytes(block);

    // Total size = header (1) + int16 start value (2) + encoded data
    const totalSize = 1 + 2 + encodedData.byteLength;
    const buffer = new ArrayBuffer(totalSize);
    const view = new DataView(buffer);

    const blockDataSize = 2 + encodedData.byteLength; // int16 start value (2) + encoded data
    const blockHeaderMeta = {
        ...block,
        blockDataSize,
    };
    const blockHeader = Historical_Block_Header_Handlers.encode(blockHeaderMeta);
    view.setUint8(0, blockHeader);

    // Write int16 start value
    throwOnInt16OutOfRange(samples[0]);
    view.setInt16(1, samples[0], true);

    // Copy encoded data
    const encodedView = new DataView(encodedData);
    for (let i = 0; i < encodedData.byteLength; i++) {
        view.setUint8(3 + i, encodedView.getUint8(i));
    }

    return buffer;
};

/**
 * Check whether a block is a true EOD block
 *
 * Reminder: The primary difference between an empty block that represents gaps,
 * versus an EOD block, is that `missingSampleCount` should always be zero for
 * EOD blocks.
 */
export const getIsBlockEOD = (block: HistoricalDataBlock) => {
    return block.format === 'BLOCK_TYPE_EMPTY' && block.missingSampleCount === 0 && block.sample_id_start === 0;
};

/**
 * Given a chunk of samples, determine which bit-packing approach (if any) to take
 *
 * _WARNING_: For simulator purposes only; it is unlikely this has parity with the actual firmware
 */
const determineBestBitPackingFormat = (samples: number[]): { formatId: BlockFormatId; format: BlockFormat } => {
    if (samples.length <= 1) {
        return { formatId: 0, format: 'BLOCK_TYPE_16BIT' };
    }

    // Check if all differences fit in 4-bit signed range (-8 to 7)
    let canUse4Bit = true;
    let canUse8Bit = true;

    for (let i = 1; i < samples.length; i++) {
        const diff = samples[i] - samples[i - 1];
        if (diff < -8 || diff > 7) {
            canUse4Bit = false;
        }
        if (diff < -128 || diff > 127) {
            canUse8Bit = false;
        }
    }

    // special; since this approaches uses two offsets per byte, we have to have an even number of remaining samples
    // (remaining being the samples after the int16 start)
    if ((samples.length - 1) % 2 !== 0) {
        canUse4Bit = false;
    }

    if (canUse4Bit) {
        return { formatId: 2, format: 'BLOCK_TYPE_4BITOFFSET' };
    } else if (canUse8Bit) {
        return { formatId: 1, format: 'BLOCK_TYPE_8BITOFFSET' };
    } else {
        return { formatId: 0, format: 'BLOCK_TYPE_16BIT' };
    }
};

export type HistoricalBlockEncoderInputs = Pick<
    ParsedHistoricalMeasurementData,
    'sample_id_start' | 'timestamp_relative_ms' | 'sensor_type' | 'sensor_id' | 'allSamples'
> &
    Pick<ParsedWrapper, 'source_dev' | 'dest_dev'> & {
        sampleRateHz: number;
        /**
         * A max cap on samples ***per block*** (not packet).
         *
         * Capped at 32 because BLOCK_TYPE_16BIT uses 2 bytes per sample
         * (blockDataSize = 2 * samples), and the block header only has 6 bits
         * for blockDataSize (max 65), so max samples = floor(65 / 2) = 32.
         *
         * @default 32
         */
        maxSamplesPerBlock?: number;
        /**
         * A max cap on the number of bytes for each packet (of 1+ blocks)
         *
         * If the blocks, all put together, exceed this value, they will be separated out into multiple packets to
         * avoid exceeding the max MTU.
         *
         * @default 200
         */
        maxMtu?: number;
    };

export const encodeSamplesToHistoricalBlocks = ({
    source_dev,
    dest_dev,
    allSamples,
    sample_id_start,
    maxSamplesPerBlock = 32,
    maxMtu = 200,
    timestamp_relative_ms,
    sensor_id,
    sensor_type,
    sampleRateHz,
}: HistoricalBlockEncoderInputs) => {
    // In addition to the header for each individual block, we also have to consider the
    // overall packet header
    const maxBlockBytesPerPacket = maxMtu - MEASUREMENT_DATA_HEADER_BYTE_LENGTH;

    const encodedPackets: Array<DataView<ArrayBuffer>> = [];
    const parsedPackets: ParsedHistoricalMeasurementData[] = [];
    let globalSampleIdPointer = sample_id_start;

    let currentPacketBlocks: HistoricalDataBlock[] = [];
    let currentPacketStartSampleId = sample_id_start;
    let currentPacketMissingSampleCount = 0;
    let currentPacketBlockBytes: ArrayBuffer[] = [];
    let currentPacketBlockBytesLength = 0;

    let currentBlockEmptySampleCounter = 0;
    let currentBlockSamples: Array<number> = [];
    assert(timestamp_relative_ms !== undefined, 'timestamp_relative_ms must be set');
    let relativeMsPointer = timestamp_relative_ms;
    let cumulativeSampleCount = 0;

    const flushPacket = () => {
        const combinedBuffByteCount = sumBy(currentPacketBlockBytes, (buff) => buff.byteLength);
        assert(
            combinedBuffByteCount === currentPacketBlockBytesLength,
            'Incorrect calculation for combined block byte length',
        );
        const packetBlockBytesCombined = new DataView(new ArrayBuffer(currentPacketBlockBytesLength));
        let byteOffset = 0;
        for (const buff of currentPacketBlockBytes) {
            const view = new DataView(buff);
            for (let i = 0; i < buff.byteLength; i++) {
                packetBlockBytesCombined.setUint8(byteOffset + i, view.getUint8(i));
            }
            byteOffset += buff.byteLength;
        }

        const currentPacketAllSamples: Array<null | number> = [];
        for (const block of currentPacketBlocks) {
            if (block.format === 'BLOCK_TYPE_EMPTY') {
                for (let x = 0; x < block.missingSampleCount; x++) {
                    currentPacketAllSamples.push(null);
                }
                continue;
            }
            block.samples.forEach((s) => currentPacketAllSamples.push(s));
        }

        const parsedPacket = {
            blocks: currentPacketBlocks,
            allSamples: currentPacketAllSamples,
            sample_id_start: currentPacketStartSampleId,
            sensor_type,
            sensor_id,
            data: packetBlockBytesCombined,
            timestamp_relative_ms: relativeMsPointer,
            totalMissingSampleCount: currentPacketMissingSampleCount,
            totalSampleIdxRange: {
                start: currentPacketStartSampleId,
                end: currentPacketStartSampleId + currentPacketAllSamples.length,
            },
        } satisfies ParsedHistoricalMeasurementData;

        parsedPackets.push(parsedPacket);
        encodedPackets.push(
            Historical_Measurement_Handlers.createBLEPayload({
                source_dev,
                dest_dev,
                payload_data: {
                    ...parsedPacket,
                    data: parsedPacket,
                },
            }),
        );

        // Update tracking
        currentPacketStartSampleId += currentPacketAllSamples.length;
        cumulativeSampleCount += currentPacketAllSamples.length;
        relativeMsPointer = Math.round(timestamp_relative_ms + cumulativeSampleCount * (1000 / sampleRateHz));

        // Reset counters / buffs
        currentPacketBlocks = [];
        currentPacketBlockBytes = [];
        currentPacketBlockBytesLength = 0;
        currentPacketMissingSampleCount = 0;

        currentBlockSamples = [];
    };

    const addSampleToBlock = (sample: number | null) => {
        if (sample !== null) {
            currentBlockSamples.push(sample);
        } else {
            currentBlockEmptySampleCounter++;
            currentPacketMissingSampleCount++;
        }
    };

    const addBlockToPacket = (block: HistoricalDataBlock, forceFlushAfterAddingBlock = false) => {
        const blockBytes = encodeHistoricalDataBlock(block);

        // Check if adding new block would overflow current packet
        if (currentPacketBlockBytesLength + blockBytes.byteLength >= maxBlockBytesPerPacket) {
            flushPacket();
        }

        currentPacketBlocks.push(block);
        currentPacketBlockBytes.push(blockBytes);
        currentPacketBlockBytesLength += blockBytes.byteLength;

        const blockSampleCount = block.format === 'BLOCK_TYPE_EMPTY' ? block.missingSampleCount : block.samples.length;
        globalSampleIdPointer += blockSampleCount;

        if (forceFlushAfterAddingBlock) {
            flushPacket();
        }
    };

    for (let x = 0; x < allSamples.length; x++) {
        const sample = allSamples[x];
        const isAtVeryEnd = x === allSamples.length - 1;
        const isEndingEmptySection =
            (currentBlockEmptySampleCounter > 0 && sample !== null) || (isAtVeryEnd && sample === null);

        // If we are at the very last sample, we should add it to the block immediately, so it is there when
        // the packet is flushed
        if (isAtVeryEnd) {
            addSampleToBlock(sample);
        }

        if (isEndingEmptySection) {
            const emptyBlock = {
                format: 'BLOCK_TYPE_EMPTY',
                formatId: 3,
                missingSampleCount: currentBlockEmptySampleCounter,
                sample_id_start: globalSampleIdPointer,
            } satisfies HistoricalDataBlock;
            addBlockToPacket(emptyBlock, isAtVeryEnd);
            currentBlockEmptySampleCounter = 0;
            if (isAtVeryEnd) {
                break;
            }
        }

        const isEndingNonEmptySection = currentBlockSamples.length > 0 && sample === null;
        const isBlockAtCapacity = currentBlockSamples.length >= maxSamplesPerBlock;
        if (isEndingNonEmptySection || isBlockAtCapacity || isAtVeryEnd) {
            const { format, formatId } = determineBestBitPackingFormat(currentBlockSamples);
            assert(formatId !== 3, '');
            assert(format !== 'BLOCK_TYPE_EMPTY', '');
            const nonEmptyBlock = {
                format,
                formatId,
                sample_id_start: globalSampleIdPointer,
                samples: currentBlockSamples,
            } satisfies HistoricalDataBlock;
            addBlockToPacket(nonEmptyBlock, isAtVeryEnd);
            currentBlockSamples = [];
        }

        if (!isAtVeryEnd) {
            addSampleToBlock(sample);
        }
    }

    return {
        packets: parsedPackets,
        encodedWrappers: encodedPackets,
    };
};

const generateBlockSampleBytes = ({
    samples,
    format,
}: Exclude<HistoricalDataBlock, { format: 'BLOCK_TYPE_EMPTY' }>): ArrayBuffer => {
    if (samples.length <= 1) {
        return new ArrayBuffer(0);
    }

    // Skip first sample (already encoded as int16)
    const remainingSamples = samples.slice(1);

    switch (format) {
        case 'BLOCK_TYPE_16BIT': {
            const buffer = new ArrayBuffer(remainingSamples.length * 2);
            const view = new DataView(buffer);
            remainingSamples.forEach((sample, idx) => {
                throwOnInt16OutOfRange(sample);
                view.setInt16(idx * 2, sample, true);
            });
            return buffer;
        }

        case 'BLOCK_TYPE_8BITOFFSET': {
            const buffer = new ArrayBuffer(remainingSamples.length);
            const view = new DataView(buffer);
            let lastVal = samples[0];
            remainingSamples.forEach((sample, idx) => {
                const offset = sample - lastVal;
                view.setInt8(idx, BitPackers.fromSigned8(offset));
                lastVal = sample;
            });
            return buffer;
        }

        case 'BLOCK_TYPE_4BITOFFSET': {
            assert(remainingSamples.length % 2 === 0, '4bit offset can only be used with an even number of samples');

            // Each byte contains two 4-bit offsets
            const byteCount = Math.ceil(remainingSamples.length / 2);
            const buffer = new ArrayBuffer(byteCount);
            const view = new DataView(buffer);
            let lastVal = samples[0];

            for (let i = 0; i < remainingSamples.length; i += 2) {
                const firstOffset = remainingSamples[i] - lastVal;
                lastVal = remainingSamples[i];

                let secondOffset = 0;
                if (i + 1 < remainingSamples.length) {
                    secondOffset = remainingSamples[i + 1] - lastVal;
                    lastVal = remainingSamples[i + 1];
                }

                // Validate 4-bit range
                if (firstOffset < -8 || firstOffset > 7) {
                    throw new EncodingInputsError(`First offset ${firstOffset} out of 4-bit range`);
                }
                if (secondOffset < -8 || secondOffset > 7) {
                    throw new EncodingInputsError(`Second offset ${secondOffset} out of 4-bit range`);
                }

                const packedByte = BitPackers.fromSigned4Pair([firstOffset, secondOffset]);
                view.setInt8(Math.floor(i / 2), packedByte);
            }
            return buffer;
        }

        default:
            throw new EncodingInputsError(`Unsupported block format: ${format}`);
    }
};

export const parseHistoricalDataPayload = (measurementData: ParsedMeasurementData): ParsedHistoricalMeasurementData => {
    const blocks: HistoricalDataBlock[] = [];
    const allSamples: Array<number | null> = [];
    const { data, sample_id_start } = measurementData;
    let sampleIdPointer = sample_id_start;
    let totalMissingSampleCount = 0;
    // Should start with `0`, under normal conditions, since the parser should reset the offset when slicing
    let byteOffsetPointer = data.byteOffset;
    assert(byteOffsetPointer === 0, 'DataView byteOffset is not 0');
    /**
     * A block format can be parsed out of the block header, and this value being undefined
     * indicates that this is a "new" block.
     *
     * The significance of a block being a "new" block is that it means that there should be
     * a header block to tell us the type, and a leading int16 value to provide the initial starting value
     *
     * Once the first block is read, the only thing that can "reset" to a new block pattern is a completely
     * empty block (undocumented)
     */
    let currentBlockFormat: undefined | BlockFormat = undefined;
    let currentBlockFormatId: undefined | BlockFormatId = undefined;
    let currentBlockDataSize = 0;
    let currentBlockSamples: number[] = [];
    let int16StartVal: undefined | number = undefined;
    let lastVal: undefined | number = undefined;
    let newBlock = true;

    const endCurrentBlock = () => {
        assert(currentBlockFormat !== undefined, 'Current block format must be set');
        assert(currentBlockFormat !== 'BLOCK_TYPE_EMPTY', 'Invalid block');
        assert(currentBlockFormatId !== undefined, 'Current block format must be set');
        assert(currentBlockFormatId !== 3, 'Invalid block');
        allSamples.push(...currentBlockSamples);

        blocks.push({
            sample_id_start: sampleIdPointer,
            formatId: currentBlockFormatId,
            format: currentBlockFormat,
            samples: currentBlockSamples,
        });
        sampleIdPointer += currentBlockSamples.length;
        currentBlockSamples = [];
        currentBlockFormat = undefined;
        currentBlockFormatId = undefined;
        newBlock = true;
    };

    while (byteOffsetPointer < data.byteLength) {
        if (newBlock) {
            currentBlockSamples = [];
            const blockHeader = Historical_Block_Header_Handlers.decode(data.getUint8(byteOffsetPointer));
            currentBlockFormatId = blockHeader.formatId;
            // data size of block - 2 - header (1)
            currentBlockDataSize = blockHeader.blockDataSize;

            if (!([0, 1, 2, 3] as const).includes(currentBlockFormatId)) {
                throw new Error(`Invalid block format of ${currentBlockFormatId}`);
            }
            currentBlockFormat = BlockFormatToType[currentBlockFormatId];

            // Move offset pointer past 1-byte header
            byteOffsetPointer++;

            if (currentBlockFormat === 'BLOCK_TYPE_EMPTY') {
                // After the header, the next 4 bytes map to a uint32 containing the number of missing samples
                const missingSampleCount = data.getUint32(byteOffsetPointer, true);
                blocks.push({
                    sample_id_start: sampleIdPointer,
                    formatId: 3,
                    format: 'BLOCK_TYPE_EMPTY',
                    missingSampleCount,
                });
                totalMissingSampleCount += missingSampleCount;
                currentBlockDataSize -= 4;
                byteOffsetPointer += 4;
                sampleIdPointer += missingSampleCount;
                currentBlockSamples = [];
                Array(missingSampleCount)
                    .fill(null)
                    .forEach(() => allSamples.push(null));
            } else {
                newBlock = false;
                // Get the int16 start val
                // NOTE: This applies regardless of the offset type - all 3 (non-empty)
                // block types use an int16 start value
                int16StartVal = data.getInt16(byteOffsetPointer, true);
                currentBlockSamples.push(int16StartVal);
                lastVal = int16StartVal;
                currentBlockDataSize -= 2;
                byteOffsetPointer += 2;
            }
        }

        if (!currentBlockFormat || currentBlockFormatId === undefined) {
            throw new Error(`Invalid block format of ${currentBlockFormatId}`);
        }

        // END OF BLOCK
        if (currentBlockDataSize <= 0 && currentBlockFormat !== 'BLOCK_TYPE_EMPTY') {
            endCurrentBlock();
        } else if (currentBlockFormat === 'BLOCK_TYPE_16BIT') {
            lastVal = data.getInt16(byteOffsetPointer, true);
            currentBlockSamples.push(lastVal);

            byteOffsetPointer += 2;
            currentBlockDataSize -= 2;
        } else if (currentBlockFormat === 'BLOCK_TYPE_8BITOFFSET') {
            assert(lastVal !== undefined, 'offset can only be used when a starting value is provided');
            lastVal += BitPackers.toSigned8(data.getInt8(byteOffsetPointer));
            currentBlockSamples.push(lastVal);

            byteOffsetPointer++;
            currentBlockDataSize--;
        } else if (currentBlockFormat === 'BLOCK_TYPE_4BITOFFSET') {
            assert(lastVal !== undefined, 'offset can only be used when a starting value is provided');
            // Each byte contains two signed 4-bit offsets, with
            // [7:4] being the first offset, and [3:0] the second
            const byteVal = data.getInt8(byteOffsetPointer);
            const [firstOffset, secondOffset] = BitPackers.toSigned4Pair(byteVal);
            lastVal += firstOffset;
            currentBlockSamples.push(lastVal);
            lastVal += secondOffset;
            currentBlockSamples.push(lastVal);

            byteOffsetPointer++;
            currentBlockDataSize--;
        }

        // Loop about to end
        if (byteOffsetPointer >= data.byteLength && currentBlockFormat !== 'BLOCK_TYPE_EMPTY') {
            if (currentBlockSamples.length) {
                endCurrentBlock();
            }
        }
    }

    return {
        ...measurementData,
        allSamples,
        blocks,
        totalMissingSampleCount,
        totalSampleIdxRange: {
            start: sample_id_start,
            end: sampleIdPointer,
        },
    };
};

export type ComputedHistoricalInfo = {
    contiguousSamples: Array<number | null>;
    contiguousBlocks: Array<HistoricalDataBlock>;
    totalSampleIdxRange: {
        start: number;
        end: number;
        count: number;
    };
};

export const computeHistoricalInfo = (
    _packets: ParsedHistoricalMeasurementData | ParsedHistoricalMeasurementData[],
): ComputedHistoricalInfo => {
    const contiguousSamples: Array<number | null> = [];
    const contiguousBlocks: Array<HistoricalDataBlock> = [];
    const packets = Array.isArray(_packets) ? _packets : [_packets];
    assert(packets.length > 0, 'At least one packet must be provided');
    let startId = Number.MAX_SAFE_INTEGER;
    let endId = Number.MIN_SAFE_INTEGER;
    let lastPacket: undefined | ParsedHistoricalMeasurementData = undefined;
    for (const packet of packets) {
        const lastPacketEndIdx = lastPacket?.totalSampleIdxRange.end;
        if (lastPacketEndIdx && packet.sample_id_start > lastPacketEndIdx + 1) {
            // Packets themselves are non-contiguous!
            const missingSampleCount = packet.sample_id_start - (lastPacketEndIdx + 1);
            const missingSamples = Array(missingSampleCount).fill(null);
            missingSamples.forEach((v) => contiguousSamples.push(v));
            contiguousBlocks.push({
                format: 'BLOCK_TYPE_EMPTY',
                formatId: 3,
                missingSampleCount,
                sample_id_start: lastPacketEndIdx + 1,
            });
        }
        // Skip completely empty standalone blocks, if not the only thing
        if (packets.length > 1 && packet.totalSampleIdxRange.start === 0 && packet.totalSampleIdxRange.end === 0) {
            continue;
        }
        packet.blocks.forEach((b) => contiguousBlocks.push(b));
        packet.allSamples.forEach((s) => contiguousSamples.push(s));
        const { start, end } = packet.totalSampleIdxRange;
        startId = start < startId ? start : startId;
        endId = end > endId ? end : endId;
        lastPacket = packet;
    }
    assert(startId >= 0 && startId < Number.MAX_SAFE_INTEGER, `Invalid start index (${startId})`);
    assert(endId > 0 && endId > startId, `invalid end index (${endId})`);
    return {
        contiguousSamples,
        contiguousBlocks,
        totalSampleIdxRange: {
            start: startId,
            end: endId,
            count: endId - startId,
        },
    };
};

export type ComputedSampleTrackingInfo = {
    sample_id_start: number;
    sample_id_end: number;
    droppedSampleCount: {
        emptyBlock: number;
        other: number;
    };
    observedSampleCount: number;
    droppedTotalMicroSeconds: {
        emptyBlock: number;
        other: number;
    };
    observedTotalMicroSeconds: number;
    totalMicroSeconds: number;
    /**
     * Should not be used for any actual calculations, but useful as a sanity-check / informational
     */
    observedSampleRateHz: number;
};

/**
 * Utility function for taking in (ordered) "historical" data blocks, read out of
 * the XMD memory, and reconstructing summary stats and timing information (e.g. gaps)
 */
export const computeSampleTrackingInfo = ({
    blocks,
    sampleRateHz,
}: {
    blocks: HistoricalDataBlock[];
    sampleRateHz: number;
}): ComputedSampleTrackingInfo => {
    assert(blocks.length > 0, `Can't compute metrics if there is no data`);
    const sample_id_start = blocks[0].sample_id_start;
    assert(sampleRateHz > 0 && sampleRateHz <= 500, 'Invalid sample rate; see spec for details');
    let lastObservation:
        | undefined
        | {
              sampleId: number;
          };
    const microSecondsPerSample = 1000000 / sampleRateHz;
    let observedTotalMicroSeconds = 0;
    const droppedSampleCount = {
        emptyBlock: 0,
        other: 0,
    };
    const droppedTotalMicroSeconds = {
        emptyBlock: 0,
        other: 0,
    };
    let observedSampleCount = 0;

    for (const block of blocks) {
        // Skip EOD blocks entirely
        if (getIsBlockEOD(block)) {
            continue;
        }

        // Gaps between blocks are different from empty blocks (empty = known discarded samples)
        if (lastObservation) {
            const gapDroppedSampleCount = block.sample_id_start - lastObservation.sampleId;
            droppedSampleCount.other += gapDroppedSampleCount;
            droppedTotalMicroSeconds.other += gapDroppedSampleCount * microSecondsPerSample;
        }

        const blockSampleCount = block.format === 'BLOCK_TYPE_EMPTY' ? block.missingSampleCount : block.samples.length;
        // Regardless if empty or not, move `lastObservation` to point to the end of the block
        lastObservation = {
            sampleId: block.sample_id_start + blockSampleCount,
        };

        if (block.format === 'BLOCK_TYPE_EMPTY') {
            droppedSampleCount.emptyBlock += blockSampleCount;
            droppedTotalMicroSeconds.emptyBlock += blockSampleCount * microSecondsPerSample;
            continue;
        }

        observedSampleCount += blockSampleCount;
        observedTotalMicroSeconds += blockSampleCount * microSecondsPerSample;
    }

    const observedSampleRateHz = observedSampleCount / (observedTotalMicroSeconds / 1000000);

    return {
        sample_id_start,
        sample_id_end: lastObservation!.sampleId,
        droppedSampleCount,
        droppedTotalMicroSeconds,
        observedSampleCount,
        observedTotalMicroSeconds,
        observedSampleRateHz,
        totalMicroSeconds: observedTotalMicroSeconds + sum(Object.values(droppedTotalMicroSeconds)),
    };
};

/**
 * Converts the ADC value (int) to the equivalent millivolt (mV)
 *
 * Presets from C2G are gain of 16
 */
export const ecgADCValToMV = (adcValInt: number) => {
    if (globalFlags.useEmbeddedSimulator) {
        // Hard-coded sim data uses lower gain
        return _ST1VAFE3BX_ecgADCRawToMV(adcValInt, 2);
    }
    const GAIN_MULTIPLIER = 16 as const;
    return _ST1VAFE3BX_ecgADCRawToMV(adcValInt, GAIN_MULTIPLIER);
};

/**
 * Convert raw ADC reading (signed, already aligned to 16-bit equivalent) to mV.
 * @param adcValInt A signed integer, in the normalized “16-bit equivalent” scale.
 * @param gain The vAFE gain setting (2, 4, 8, or 16)
 * @param offset The zero offset to subtract (in same scale as adcValInt)
 *
 * WARNING: This math is based on the particular `ST1VAFE3BX` used
 * 1311.0 in particular is a magic number directly from STM, which you can find in the datasheet (AH / vAFE channel gain)
 * https://github.com/STMicroelectronics/st1vafe3bx-pid/blob/06ae6e0781936f2336d91c101300f0c0475e11fa/st1vafe3bx_reg.c#L112-L115
 */
const _ST1VAFE3BX_ecgADCRawToMV = (adcValInt: number, gain: 2 | 4 | 8 | 16, offset: number = 0): number => {
    // sensitivity in LSB per mV
    const sensitivity = 1311 * (gain / 16);
    const corrected = adcValInt - offset;
    // convert to mV
    return corrected / sensitivity;
};

export const throwOnInt16OutOfRange = (val: number) => {
    if (val > 32767 || val < -32768) {
        throw new EncodingInputsError(`Value ${val} is out of range for signed 16-bit integer`);
    }
};

export const throwOnInt8OutOfRange = (val: number) => {
    if (val > 127 || val < -128) {
        throw new EncodingInputsError(`Value ${val} is out of range for signed 8-bit integer`);
    }
};

const XYZ_Handlers: MeasurementPayloadHandler<XYZVal[]> = {
    createBLEPayload(payload) {
        return generateMeasurementPacketWrapper(payload, (data) => {
            // (x,y,z) = x3 2-byte int16
            const encodedDataView = new DataView(new ArrayBuffer(3 * 2 * data.length));
            data.forEach((d, dataIndex) =>
                [d.x, d.y, d.z].forEach((val, axisIndex) => {
                    throwOnInt16OutOfRange(val);
                    const byteOffset = dataIndex * 6 + axisIndex * 2;
                    encodedDataView.setInt16(byteOffset, val, true);
                }),
            );
            return encodedDataView;
        });
    },
    parseBLEPayload(payload) {
        return parseMeasurementPacketWrapper(payload, (rawData) => {
            const xyzVals = [] as XYZVal[];
            for (let i = 0; i < rawData.byteLength; i += 6) {
                xyzVals.push({
                    x: rawData.getInt16(i, true),
                    y: rawData.getInt16(i + 2, true),
                    z: rawData.getInt16(i + 4, true),
                });
            }
            return xyzVals;
        });
    },
};

const Int16Arr_Handlers: MeasurementPayloadHandler<number[]> = {
    createBLEPayload(payload) {
        return generateMeasurementPacketWrapper(payload, (data) => {
            const encodedDataView = new DataView(new ArrayBuffer(data.length * 2));
            data.forEach((val, idx) => {
                throwOnInt16OutOfRange(val);
                encodedDataView.setInt16(idx * 2, val, true);
            });
            return encodedDataView;
        });
    },
    parseBLEPayload(payload) {
        return parseMeasurementPacketWrapper(payload, (rawData) => {
            const tempsArr = [] as number[];
            for (let i = 0; i < rawData.byteLength; i += 2) {
                tempsArr.push(rawData.getInt16(i, true));
            }
            return tempsArr;
        });
    },
};

export const Historical_Measurement_Handlers: MeasurementPayloadHandler<ParsedHistoricalMeasurementData> = {
    createBLEPayload(payload) {
        return generateMeasurementPacketWrapper(payload, (payloadData) => payload.payload_data.data.data, true);
    },
    parseBLEPayload(_wrapper) {
        const wrapper = resolveBytesOrObjToWrapper(_wrapper);
        assert(wrapper.payload_type === 'PAYLOAD_MEAS_HIST', 'Incorrect payload type');
        const parsedMeasurement = parseMeasurementData(wrapper.payload_data);
        const parsedHistorical = parseHistoricalDataPayload(parsedMeasurement);
        return {
            ...wrapper,
            ...parsedMeasurement,
            payload_data: {
                ...parsedMeasurement,
                data: parsedHistorical,
            },
        };
    },
};

export type ParsedHistoricalMeasurementWrapper = ReturnType<
    (typeof Historical_Measurement_Handlers)['parseBLEPayload']
>;

const Stereo_Audio_Handlers: MeasurementPayloadHandler<Array<StereoMicVal>> = {
    createBLEPayload(payload) {
        return generateMeasurementPacketWrapper(payload, (data) => {
            const encodedDataView = new DataView(new ArrayBuffer(data.length * 2 * 2));
            data.forEach(({ channel0, channel1 }, idx) => {
                throwOnInt16OutOfRange(channel0);
                encodedDataView.setInt16(idx * 4, channel0, true);
                throwOnInt16OutOfRange(channel1);
                encodedDataView.setInt16(idx * 4 + 2, channel1, true);
            });
            return encodedDataView;
        });
    },
    parseBLEPayload(payload) {
        return parseMeasurementPacketWrapper(payload, (rawData) => {
            const audioArr = [] as { channel0: number; channel1: number }[];
            for (let i = 0; i < rawData.byteLength; i += 4) {
                audioArr.push({
                    channel0: rawData.getInt16(i, true),
                    channel1: rawData.getInt16(i + 2, true),
                });
            }
            return audioArr;
        });
    },
};

export type ParsedECGMeasurement = ReturnType<(typeof Int16Arr_Handlers)['parseBLEPayload']>;

export const SENSORS = {
    ACCELEROMETER: {
        type: 0,
        id: 0,
        handlers: XYZ_Handlers,
    },
    ECG: {
        type: 1,
        id: 0,
        handlers: Int16Arr_Handlers,
    },
    PATIENT_TEMP: {
        type: 2,
        id: 0,
        handlers: Int16Arr_Handlers,
    },
    ROOM_TEMP: {
        type: 2,
        id: 0,
        handlers: Int16Arr_Handlers,
    },
    PATIENT_MIC: {
        type: 3,
        id: 0,
        handlers: Int16Arr_Handlers,
    },
    ROOM_MIC: {
        type: 3,
        id: 1,
        handlers: Int16Arr_Handlers,
    },
    /**
     * Channel 0: Patient-facing
     * Channel 1: Room-facing
     */
    STEREO_MIC: {
        type: 4,
        id: 0,
        handlers: Stereo_Audio_Handlers,
    },
    /**
     * The Gyroscope data is stored as "A set of 3 signed, 16-bit, 2’s complement values. (X, Y, Z)"
     */
    GYRO: {
        type: 5,
        id: 0,
        handlers: XYZ_Handlers,
    },
} as const satisfies Record<string, { type: SensorType; id: SensorID; handlers: PayloadHandler<any> }>;
export type Sensors = typeof SENSORS;
export type SensorKey = keyof Sensors;
export type Sensor = Sensors[SensorKey];

/**
 * Utility type: Get the parsed shape expected for a given sensor
 */
export type ParsedShapeOfSensor<_Sensor extends Sensor> = ReturnType<
    _Sensor['handlers']['parseBLEPayload']
>['payload_data'];
