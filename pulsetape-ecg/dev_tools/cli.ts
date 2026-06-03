import {
    computeHistoricalInfo,
    computeSampleTrackingInfo,
    ParsedData,
    parseHistoricalDataPayload,
    parseSettingReadRequestWrapper,
    parseSettingReadResponseWrapper,
    parseSettingWriteRequestWrapper,
    parseSettingWriteResponseWrapper,
    SENSORS,
    SETTINGS,
    XMDSetting__Readable,
    XMDSetting__Writable,
} from '@/common/ble_spec';
import { BlenoPeripheralManager } from '@/emulator/peripheral_bleno';
import { charToDataView } from '@/utils/buffers';
import { spawn } from 'child_process';
import { command, option, positional, run, string, subcommands } from 'cmd-ts';
import { Directory as CmdTSDirectory, ExistingPath as CmdTSExistingPath } from 'cmd-ts/dist/esm/batteries/fs';
import { assert, omit } from 'es-toolkit';
import { existsSync } from 'fs';
import { readFile, writeFile } from 'fs/promises';
import path from 'path';
import { parseMeasurementData, parsePacketWrapper } from '../common/ble_spec/ble_utils';
import { processCsv, processCsvDir } from '../emulator/mock_data_parser';

const MOBILE_APP_ROOT = path.join(__dirname, '..');
const PROJECT_ROOT = path.join(MOBILE_APP_ROOT, '..');

const csvDir = option({
    long: 'csv-dir',
    short: 'd',
    type: CmdTSDirectory,
    defaultValue: () => path.join(PROJECT_ROOT, 'scratch', 'ExampleDataForInnolitics_20250411'),
});

let peripheralManagerInstance: undefined | BlenoPeripheralManager = undefined;

run(
    subcommands({
        name: 'Dev Utils',
        version: 'v1.0.0',
        cmds: {
            parseBLEPacket: command({
                name: 'Parse BLE Packet',
                aliases: ['parse'],
                description: 'Parses a captured raw BLE packet, encoded as a base64 string',
                args: {
                    base64String: positional({
                        description: 'The raw bytes of the packet, encoded as base64',
                        type: string,
                    }),
                },
                handler: ({ base64String }) => {
                    const getSettingById = <T extends 'R' | 'W'>(
                        setting_id: number,
                        supports: T,
                    ): T extends 'R' ? XMDSetting__Readable : XMDSetting__Writable => {
                        const setting = Object.values(SETTINGS).find((s) => s.id === setting_id);
                        assert(!!setting, 'Could not locate setting');
                        assert('handlers' in setting, 'No handlers!');
                        if (supports === 'R') {
                            assert('read' in setting.handlers, '');
                            return setting as T extends 'R' ? XMDSetting__Readable : XMDSetting__Writable;
                        } else {
                            assert('write' in setting.handlers, '');
                            return setting as T extends 'R' ? XMDSetting__Readable : XMDSetting__Writable;
                        }
                    };

                    const dataView = charToDataView({ value: base64String });
                    const parsedWrapper = parsePacketWrapper(dataView);
                    const { payload_type } = parsedWrapper;
                    if (payload_type) {
                        const parsedMeasurement = parseMeasurementData(parsedWrapper.payload_data);
                        console.log(parsedWrapper);
                        console.log(JSON.stringify(omit(parsedMeasurement, ['data'])));
                        const sensor = Object.values(SENSORS).find(
                            (s) => s.type === parsedMeasurement.sensor_type && s.id === s.id,
                        );
                        if (sensor) {
                            const parsedValue = sensor.handlers.parseBLEPayload(parsedWrapper);
                            console.log(parsedValue.payload_data);
                        } else {
                            console.warn(
                                `Could not find a sensor that matches Type=${parsedMeasurement.sensor_type} and ID=${parsedMeasurement.sensor_id}`,
                            );
                        }
                        return;
                    } else if (payload_type === 'PAYLOAD_MEAS_HIST') {
                        const parsedMeasurement = parseMeasurementData(parsedWrapper.payload_data);
                        const parsedHistorical = parseHistoricalDataPayload(parsedMeasurement);
                        console.log(parsedWrapper);
                        console.log(JSON.stringify(omit(parsedHistorical, ['data'])));
                        const computedHistorical = computeHistoricalInfo(parsedHistorical);
                        const computedTracking = computeSampleTrackingInfo({
                            blocks: computedHistorical.contiguousBlocks,
                            sampleRateHz: 400,
                        });
                        console.log({ computedHistorical, computedTracking });
                        return;
                    } else if (
                        payload_type === 'PAYLOAD_SETTING_WRITE' ||
                        payload_type === 'PAYLOAD_SETTING_WRITE_RESP'
                    ) {
                        const partialParsed =
                            parsedWrapper.payload_type === 'PAYLOAD_SETTING_WRITE'
                                ? parseSettingWriteRequestWrapper(parsedWrapper)
                                : parseSettingWriteResponseWrapper(parsedWrapper);
                        const setting = getSettingById(partialParsed.payload_data.setting_id, 'W');
                        const parsed =
                            payload_type === 'PAYLOAD_SETTING_WRITE'
                                ? setting.handlers.write.request.parseBLEPayload(parsedWrapper)
                                : setting.handlers.write.response.parseBLEPayload(parsedWrapper);
                        console.log({
                            parsed,
                            parsedWrapper,
                            value: 'value' in parsed.payload_data ? parsed.payload_data.value : 'NA',
                        });
                    } else if (
                        payload_type === 'PAYLOAD_SETTING_READ' ||
                        payload_type === 'PAYLOAD_SETTING_READ_RESP'
                    ) {
                        const partialParsed =
                            payload_type === 'PAYLOAD_SETTING_READ'
                                ? parseSettingReadRequestWrapper(parsedWrapper)
                                : parseSettingReadResponseWrapper(parsedWrapper);
                        try {
                            const setting = getSettingById(partialParsed.payload_data.setting_id, 'R');
                            const parsed =
                                payload_type === 'PAYLOAD_SETTING_READ'
                                    ? setting.handlers.read.request.parseBLEPayload(parsedWrapper)
                                    : setting.handlers.read.response.parseBLEPayload(parsedWrapper);
                            const value = 'value' in parsed.payload_data ? parsed.payload_data.value : null;
                            console.log({ parsed, parsedWrapper, value });
                        } catch (err) {
                            console.error(`Could not parse full packet info: ${err}`);
                            console.warn('Partially extracted packet:');
                            console.info(partialParsed);
                        }
                    } else {
                        console.warn('Unknown or unhandled packet type; dumping parsed wrapper:');
                        console.log('Parsed packet:', parsedWrapper);
                    }
                },
            }),
            emulate: command({
                name: 'Run from CSV',
                args: {
                    csvDir,
                },
                handler: async ({ csvDir }) => {
                    if (!existsSync(csvDir)) {
                        throw new Error(`${csvDir} does not exist!`);
                    }
                    console.log('📤 Parsing / Loading CSVs');
                    const dataStreams = await processCsvDir(csvDir);
                    console.log('✅ Data loading complete; booting up emulator');
                    peripheralManagerInstance = new BlenoPeripheralManager({
                        dataStreams,
                    });

                    // Trap exit
                    process.on('SIGINT', async () => {
                        console.log('🔌 SIGINT received, shutting down...');
                        await peripheralManagerInstance?.tearDown();
                        console.log('Shutdown complete; goodbye! 👋');
                        process.exit(0);
                    });
                },
            }),
            buildSimulatorDataFilesFromCSV: command({
                name: 'Build simulator data files from CSV',
                args: {
                    csvDir,
                },
                handler: async ({ csvDir }) => {
                    console.log('📤 Parsing / Loading CSVs');
                    const dataStreams = await processCsvDir(csvDir);
                    console.log('💾 Saving as JSON');
                    const outFilePath = path.join(MOBILE_APP_ROOT, 'emulator', 'data', 'simulator_data.json');
                    await writeFile(outFilePath, JSON.stringify(dataStreams, null, 0));
                },
            }),
            patchECGDataFromUpdatedCSV: command({
                name: 'Patch the simulator ECG data from the updated format CSV',
                args: {
                    csvPath: option({
                        type: CmdTSExistingPath,
                        long: 'csv',
                    }),
                },
                handler: async ({ csvPath }) => {
                    const outFilePath = path.join(MOBILE_APP_ROOT, 'emulator', 'data', 'simulator_data.json');
                    const existingData = JSON.parse((await readFile(outFilePath)).toString()) as ParsedData;
                    const updatedECGData = await processCsv(csvPath, 'ecg', 'time_float,sec,val');
                    existingData.ecg = updatedECGData;
                    await writeFile(outFilePath, JSON.stringify(existingData, null, 0));
                },
            }),
            runECGDataAgainstPanTompkins: command({
                name: 'Run ECG data against the Pan-Tompkins bundled algorithm',
                args: {
                    csvPath: option({
                        type: CmdTSExistingPath,
                        long: 'csv',
                    }),
                },
                handler: async ({ csvPath }) => {
                    const panTompkinsCLIBinPath = path.join(
                        PROJECT_ROOT,
                        'pan-tompkins-nitro',
                        'cpp',
                        'PanTompkinsQRS',
                        'pan-tompkins-cli',
                    );
                    if (!existsSync(panTompkinsCLIBinPath)) {
                        throw new Error(
                            `Could not find Pan-Tompkins CLI binary at expected path: ${panTompkinsCLIBinPath}`,
                        );
                    }
                    const { sampleRateInHz, samples } = await processCsv(csvPath, 'ecg', 'time_float,sec,val');
                    const stdinStr = samples.map((s) => s.value).join('\n');

                    // Spawn the Pan-Tompkins CLI with the sample rate
                    const ptProcess = spawn(panTompkinsCLIBinPath, ['--sampleRateInHz', String(sampleRateInHz)]);

                    // Collect stdout (TSV data) and stderr (diagnostics)
                    let stdout = '';
                    let stderr = '';

                    ptProcess.stdout.on('data', (data: Buffer) => {
                        stdout += data.toString();
                    });

                    ptProcess.stderr.on('data', (data: Buffer) => {
                        stderr += data.toString();
                    });

                    // Pipe the samples to stdin and close it
                    ptProcess.stdin.write(stdinStr);
                    ptProcess.stdin.end();

                    // Wait for process to complete
                    const exitCode = await new Promise<number>((resolve) => {
                        ptProcess.on('close', resolve);
                    });

                    if (exitCode !== 0) {
                        console.error('Pan-Tompkins CLI stderr:', stderr);
                        throw new Error(`Pan-Tompkins CLI exited with code ${exitCode}`);
                    }

                    // Parse TSV output: original_value\tbeat_detected\tsample_index
                    const lines = stdout.trim().split('\n');
                    const results = lines.map((line) => {
                        const [originalValue, beatDetected, sampleIndex] = line.split('\t');
                        return {
                            originalValue: Number(originalValue),
                            beatDetected: beatDetected === '1',
                            sampleIndex: Number(sampleIndex),
                        };
                    });

                    // Filter to just the beats
                    const detectedBeats = results.filter((r) => r.beatDetected);

                    // Log summary
                    console.log(`Processed ${results.length} samples`);
                    console.log(`Detected ${detectedBeats.length} QRS complexes`);
                    console.log('Beat indices:', detectedBeats.map((b) => b.sampleIndex).join(', '));

                    // Print stderr diagnostics from the C CLI
                    if (stderr) {
                        console.log('\nDiagnostics from Pan-Tompkins CLI:');
                        console.log(stderr);
                    }
                },
            }),
        },
    }),
    process.argv.slice(2),
);
