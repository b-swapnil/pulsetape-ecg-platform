import * as duration from 'duration-fns';
import { assert } from 'es-toolkit';
import { readdir, readFile } from 'fs/promises';
import path from 'path';
import { ParsedData } from '../common/ble_spec';

type CSVFormat = 'time_float,val' | 'time_float,sec,val';

export const processCsv = async <DataType extends keyof ParsedData>(
    csvPaths: string[] | string,
    dataType: DataType,
    csvFormat: CSVFormat = 'time_float,val',
): Promise<ParsedData[DataType]> => {
    const fileFilterStr = (
        {
            ecg: 'ECG0',
            gyro: 'GY0',
            stereoMic: 'Stereo0',
            temp: 'Temp0',
            accelerometer: 'XL0',
        } satisfies Record<keyof ParsedData, string>
    )[dataType];
    const matchingFile = Array.isArray(csvPaths)
        ? csvPaths.filter((p) => p.endsWith(`${fileFilterStr}.csv`))[0]
        : csvPaths;
    if (!matchingFile) {
        throw new Error(`Could not locate mock data file matching ${fileFilterStr} (${dataType})`);
    }

    const fileRows = (await readFile(matchingFile, 'utf-8'))
        .toString()
        .split('\n')
        .map((r) => r.split(','));
    // Remove header
    fileRows.shift();
    // Remove trailing line break
    if (fileRows[fileRows.length - 1].filter((v) => !!v).length === 0) {
        fileRows.pop();
    }

    let offsetMs = 0;
    let currentRowTimeStampMs = 0;

    const parseTime = (row: string[]) => {
        let previousTimeStampMs = currentRowTimeStampMs;
        const currentRowTimeStampSec = parseFloat(row[0]);
        assert(!Number.isNaN(currentRowTimeStampSec), 'Could not parse timestamp in row');
        currentRowTimeStampMs = currentRowTimeStampSec * 1000;
        // If first row, timeDiff should be zero
        previousTimeStampMs = previousTimeStampMs || currentRowTimeStampMs;
        const timeDiff = currentRowTimeStampMs - previousTimeStampMs;
        offsetMs = offsetMs + timeDiff;
        return {
            offsetMs,
            trueTimeMs: currentRowTimeStampMs,
        };
    };

    const computeHzFromSamples = <T extends ReturnType<typeof parseTime>>(samples: T[]) => {
        const firstSample = samples[0];
        const lastSample = samples[samples.length - 1];
        const totalMs = lastSample.trueTimeMs - firstSample.trueTimeMs;
        const totalSeconds = totalMs / 1000;
        return {
            sampleRateInHz: samples.length / totalSeconds,
            totalMs,
            offsetMsRange: {
                startOffsetMs: firstSample.offsetMs,
                endOffsetMs: lastSample.offsetMs,
            },
        };
    };

    let samples: undefined | Array<ParsedData[DataType]['samples'][number] & ReturnType<typeof parseTime>>;

    const valueColumnOffset = csvFormat === 'time_float,val' ? 0 : 1;

    if (dataType === 'accelerometer' || dataType === 'gyro') {
        samples = fileRows.map((r) => ({
            ...parseTime(r),
            value: {
                x: parseInt(r[valueColumnOffset + 1]),
                y: parseInt(r[valueColumnOffset + 2]),
                z: parseInt(r[valueColumnOffset + 3]),
            },
        }));
    } else if (dataType === 'ecg' || dataType === 'temp') {
        samples = fileRows.map((r) => ({
            ...parseTime(r),
            value: parseFloat(r[valueColumnOffset + 1]),
        }));
    } else if (dataType === 'stereoMic') {
        samples = fileRows.map((r) => ({
            ...parseTime(r),
            value: {
                channel0: parseInt(r[valueColumnOffset + 1]),
                channel1: parseInt(r[valueColumnOffset + 2]),
            },
        }));
    } else {
        throw new Error('not yet implemented');
    }

    const computed = computeHzFromSamples(samples);

    const normalizedDuration = duration.normalize({ milliseconds: Math.ceil(computed.totalMs) });
    console.log(dataType, { ...computed, normalizedDuration });

    return {
        type: dataType,
        samples,
        ...computed,
    } as ParsedData[DataType];
};

export const processCsvDir = async (csvDirPath: string): Promise<ParsedData> => {
    const csvPaths = (await readdir(csvDirPath)).filter((c) => c.endsWith('.csv')).map((p) => path.join(csvDirPath, p));
    return {
        ecg: await processCsv(csvPaths, 'ecg'),
        gyro: await processCsv(csvPaths, 'gyro'),
        stereoMic: await processCsv(csvPaths, 'stereoMic'),
        temp: await processCsv(csvPaths, 'temp'),
        accelerometer: await processCsv(csvPaths, 'accelerometer'),
    };
};
