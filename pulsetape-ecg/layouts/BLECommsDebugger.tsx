import { WrappedDevice } from '@/ble_devices/device_wrapper';
import {
    LEDPatterns,
    SENSORS,
    SETTINGS,
    XMDSetting,
    XMDSetting__Readable,
    XMDSettingToParsedReadShape,
} from '@/common/ble_spec';
import { Button } from '@/components/Button';
import { ControlledInputField } from '@/components/ControlledInputField';
import { SimpleTable } from '@/components/SimpleTable';
import { hmdAuthInit } from '@/init';
import { bleState, globalFlags, LastConnectedHMD, liveDataStreamState, ToastManager } from '@/store';
import { useConnectToFirstAvailableDevice } from '@/utils/hooks';
import { useSignals } from '@/utils/signalsRuntime';
import { clsx } from 'clsx';
import { omit } from 'es-toolkit';
import { KeyRoundIcon, RefreshCwIcon, UnplugIcon } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, ScrollView, Text, TouchableOpacity, View } from 'react-native';

const ReadMeasurementHistoryForm = ({ device, onChange }: { device: WrappedDevice; onChange: () => void }) => {
    const [startIdx, setStartIdx] = useState('0');
    const [sampleCount, setSampleCount] = useState('100');
    return (
        <View className="flex flex-row gap-4 w-full">
            <ControlledInputField
                type="text"
                keyboardType="number-pad"
                value={`${startIdx}`}
                onChangeText={setStartIdx}
                label="Start IDX"
            />
            <ControlledInputField
                type="text"
                keyboardType="number-pad"
                value={`${sampleCount}`}
                onChangeText={setSampleCount}
                label="Sample Count"
            />
            <Button
                variant="info"
                className="px-1"
                onPress={async () => {
                    const reqSampleCount = parseInt(sampleCount);
                    const reqStartIdx = parseInt(startIdx);
                    if ([reqSampleCount, reqStartIdx].filter(Number.isNaN).length) {
                        ToastManager.show({ variant: 'error', text: 'Invalid values' });
                        return;
                    }
                    try {
                        const { computedHistorical, receivedPackets } =
                            await device.utils.getHistoricalMeasurementPackets({
                                reqStartIdx,
                                reqSampleCount,
                            });
                        ToastManager.show({
                            variant: 'success',
                            text: `Received ${computedHistorical.contiguousSamples.length} values (${computedHistorical.totalSampleIdxRange.start} - ${computedHistorical.totalSampleIdxRange.end}).`,
                        });
                        receivedPackets.forEach((v) => {
                            console.log(
                                JSON.stringify(
                                    {
                                        ...omit(v, ['data']),
                                        totalSampleCount: v.allSamples.length,
                                    },
                                    null,
                                    2,
                                ),
                            );
                        });
                        if (computedHistorical.totalSampleIdxRange.end > reqStartIdx) {
                            // Automatically move the starting point forward past what was just read
                            setStartIdx(`${computedHistorical.totalSampleIdxRange.end}`);
                        }
                    } catch (err) {
                        ToastManager.show({ variant: 'error', text: err + '' });
                    }
                    onChange();
                }}
                text="Execute"
            />
        </View>
    );
};

const SettingsDebuggerPane = ({
    setting,
    onPress: _onPress,
    isSelected,
    device,
}: {
    setting: XMDSetting;
    onPress: () => void;
    isSelected: boolean;
    device?: WrappedDevice;
}) => {
    useSignals();
    const [stringifiedSettingValue, setStringifiedValue] = useState<string | undefined>(undefined);
    const [settingValue, setSettingValue] = useState<
        undefined | XMDSettingToParsedReadShape[keyof XMDSettingToParsedReadShape]
    >(undefined);
    const handlers = 'handlers' in setting && !!setting.handlers ? setting.handlers : undefined;
    const capabilities = useMemo(
        () => ({
            r: 'read' in (handlers || {}),
            w: 'write' in (handlers || {}),
        }),
        [handlers],
    );
    const disabled = !device || (!capabilities.r && !capabilities.w);
    const [isExpanded, setIsExpanded] = useState(false);

    const performSettingRead = useCallback(async () => {
        if (disabled || !(handlers && 'read' in handlers && device)) {
            return;
        }

        const settingKey = (setting as XMDSetting__Readable).key;
        // SAMPLE_RATE requires the dedicated method since it returns multiple packets
        if (settingKey === 'SAMPLE_RATE') {
            const ecgSampleRate = await device.utils.readSampleRateSetting(SENSORS.ECG.type);
            const imuSampleRate = await device.utils.readSampleRateSetting(SENSORS.ACCELEROMETER.type);
            setSettingValue(ecgSampleRate);
            setStringifiedValue(
                JSON.stringify(
                    {
                        ecgSampleRate,
                        imuSampleRate,
                    },
                    null,
                    2,
                ),
            );
        } else {
            const updatedSettingValue = await device.utils.readSetting(settingKey);
            setSettingValue(updatedSettingValue);
            setStringifiedValue(JSON.stringify(updatedSettingValue, null, 2));
        }
    }, [setting, handlers, device, disabled]);

    const onPress = useCallback(async () => {
        if (disabled) {
            return;
        }
        _onPress();
        setIsExpanded((currentExpanded) => !currentExpanded);
        await performSettingRead();
    }, [_onPress, disabled, performSettingRead]);

    const getSettingWriteContent = (setting: XMDSetting) => {
        if (!device) {
            return <Text>No device connected</Text>;
        }
        let actionContent = <Text>No write actions built-out</Text>;

        if (setting.key === 'OPERATING_STATE') {
            actionContent = (
                <Button
                    variant="error"
                    text="Power Off (!!!)"
                    onPress={async () => {
                        await device.utils.writeSetting('OPERATING_STATE', { state: 0 });
                        ToastManager.show({ variant: 'success', text: 'Device shut-off command sent' });
                    }}
                />
            );
        } else if (setting.key === 'ENABLE_MEAS_FLOW') {
            actionContent = (
                <View className="flex flex-row gap-4 w-full">
                    <Button
                        text="Stop"
                        className="w-3/12"
                        onPress={async () => {
                            await device.utils.writeSetting(setting.key, {
                                status: 0,
                            });
                            await performSettingRead();
                            liveDataStreamState.currentlyStreaming = false;
                        }}
                    />
                    <Button
                        text="Start"
                        className="w-3/12"
                        onPress={async () => {
                            await device.utils.writeSetting(setting.key, {
                                status: 1,
                            });
                            await performSettingRead();
                            liveDataStreamState.currentlyStreaming = true;
                        }}
                    />

                    <Text className="w-5/12">
                        Stream = {liveDataStreamState.currentlyStreaming ? 'ON' : 'Off'}, idx ={' '}
                        {liveDataStreamState.lastSampleIdxReceived}
                    </Text>
                </View>
            );
        } else if (setting.key === 'LED_MODE') {
            actionContent = (
                <View className="flex flex-row flex-wrap gap-4 w-full">
                    {Object.keys(LEDPatterns)
                        .filter((key) => !/\d+/.test(key))
                        .map((_patternKey) => {
                            const patternKey = _patternKey as keyof typeof LEDPatterns;
                            return (
                                <Button
                                    key={patternKey}
                                    text={patternKey}
                                    onPress={async () => {
                                        const xmd_local_id = await device.utils.getDeviceLocalIDAsync();
                                        await device.utils.writeSetting('LED_MODE', {
                                            LED_status: LEDPatterns[patternKey],
                                            start_time: 0,
                                            xmd_local_id,
                                        });
                                        await performSettingRead();
                                    }}
                                />
                            );
                        })}
                </View>
            );
        } else if (setting.key === 'READ_MEAS_HIST') {
            actionContent = <ReadMeasurementHistoryForm device={device} onChange={performSettingRead} />;
        } else if (setting.key === 'OPERATING_MODE') {
            let value = settingValue as XMDSettingToParsedReadShape['OPERATING_MODE'] | undefined;
            if (!value) {
                performSettingRead();
                return <Text>Waiting for setting value...</Text>;
            }
            const valueMap = [
                [0, 'Un-Configured'],
                [1, 'Critical Care'],
                [2, 'ECG'],
            ] as const;
            actionContent = (
                <View className="flex flex-row gap-2">
                    {valueMap.map(([modeInt, modeStr]) => (
                        <Button
                            key={`op-mode-btn-${modeStr}`}
                            text={modeStr}
                            className={clsx([
                                {
                                    'bg-green-500': value.mode === modeInt,
                                    'bg-gray-400': value.mode !== modeInt,
                                },
                                'p-2',
                            ])}
                            onPress={async () => {
                                await device.utils.writeSetting('OPERATING_MODE', { mode: modeInt });
                                await performSettingRead();
                            }}
                        />
                    ))}
                </View>
            );
        }

        return actionContent;
    };

    return (
        <View>
            <TouchableOpacity
                disabled={disabled}
                className={clsx('m-2 flex w-full flex-row flex-nowrap rounded-md p-2', {
                    'bg-info-50': !disabled,
                    'bg-gray-400': disabled,
                })}
                onPress={() => {
                    if (disabled) {
                        return;
                    }
                    onPress();
                }}
            >
                <Text>{setting.key}</Text>

                {/* Pill UX, showing R/W capabilities */}
                <View className="ml-auto mr-2 flex-row rounded-sm border border-info-400">
                    <View
                        className={clsx('px-2', {
                            'bg-success-50': capabilities.r,
                            'bg-gray-400': !capabilities.r,
                        })}
                    >
                        <Text>R</Text>
                    </View>
                    <View className="h-full w-px bg-gray-400" />
                    <View
                        className={clsx('px-2', {
                            'bg-success-50': capabilities.w,
                            'bg-gray-400': !capabilities.w,
                        })}
                    >
                        <Text>W</Text>
                    </View>
                </View>
            </TouchableOpacity>

            {isExpanded && (
                <View className="-mt-2 ml-2 flex w-full flex-row">
                    <TouchableOpacity
                        className="rounded-bl-md bg-green-700 px-2 flex-center"
                        onPress={performSettingRead}
                    >
                        <RefreshCwIcon color="white" />
                    </TouchableOpacity>
                    <View className="ml-auto min-h-12 w-11/12 rounded-r-md bg-green-200 p-4">
                        <Text>{stringifiedSettingValue || 'UNSET'}</Text>
                    </View>
                </View>
            )}

            {isExpanded && capabilities.w && device && (
                <View className="flex w-full flex-row p-2">{getSettingWriteContent(setting)}</View>
            )}
        </View>
    );
};

export const SettingsDebugger = ({ device }: { device?: WrappedDevice }) => {
    const [selectedSetting, setSelectedSetting] = useState<XMDSetting | undefined>(undefined);

    return (
        <FlatList
            className="size-full"
            data={Object.values(SETTINGS)}
            renderItem={({ item: setting }) => {
                return (
                    <SettingsDebuggerPane
                        setting={setting}
                        onPress={() => {
                            if (selectedSetting?.key === setting.key) {
                                setSelectedSetting(undefined);
                                return;
                            }
                            setSelectedSetting(setting);
                        }}
                        isSelected={selectedSetting?.key === setting.key}
                        device={device}
                    />
                );
            }}
        />
    );
};

export const BLECommsDebugger = ({ autoConnectOnMount = true }: { autoConnectOnMount?: boolean }) => {
    const [forceDisconnected, setForceDisconnected] = useState(false);
    const { connectedDevice, deviceList, unFilteredDeviceList, blePlxState, forceReScan } =
        useConnectToFirstAvailableDevice({
            deviceType: 'HMD',
            autoConnectOnMount,
            onConnectionSuccess: () => {
                setForceDisconnected(false);
            },
        });

    return (
        <View className="flex size-full pb-64 flex-col flex-nowrap">
            {/* What device are we using? */}
            <View className="bg-info-800 text-white rounded-xl shadow-info-800/40 shadow-xl border-info-900 border absolute top-10 left-4 px-2">
                <Text className="text-white text-xl italic">
                    Device = {globalFlags.useEmbeddedSimulator ? 'SIM' : 'Hardware'}
                </Text>
            </View>

            <View className="flex max-h-40 w-full flex-row flex-nowrap">
                {/* Left-side: device info table */}
                <View
                    className={clsx('flex-center grow w-10/12', {
                        'bg-red-200': !connectedDevice || forceDisconnected,
                        'bg-green-100': connectedDevice && !forceDisconnected,
                    })}
                >
                    <View className="flex flex-col gap-4 flex-wrap w-full">
                        <ScrollView className="w-full">
                            <View className="w-full p-4 flex flex-row gap-2 flex-nowrap">
                                <View className="bg-info-800 text-white rounded-lg shadow-info-800/40 shadow-2xl border-info-900 border px-2">
                                    <Text className="text-white text-xl italic">
                                        Device = {globalFlags.useEmbeddedSimulator ? 'SIM' : 'Hardware'}
                                    </Text>
                                </View>
                            </View>
                            <SimpleTable
                                keyValuePairs={{
                                    id: connectedDevice?.id,
                                    name: connectedDevice?.name,
                                    localName: connectedDevice?.localName,
                                    MTU: connectedDevice?.mtu,
                                    'BLE State': blePlxState || 'UNSET',
                                    'Device Count': unFilteredDeviceList.length + '',
                                    'Device Count (filtered)': deviceList.length + '',
                                }}
                            />
                        </ScrollView>
                    </View>
                </View>
                {/* Right-side: action buttons */}
                <View className="ml-auto w-2/12 flex flex-col h-full gap-2">
                    {/* Force disconnection / reconnection */}
                    {!connectedDevice || forceDisconnected ? (
                        <TouchableOpacity
                            onPress={async () => {
                                LastConnectedHMD.forget();
                                forceReScan();
                            }}
                            className="w-full h-3/6 flex-center"
                        >
                            <RefreshCwIcon />
                        </TouchableOpacity>
                    ) : (
                        <TouchableOpacity
                            onPress={async () => {
                                if (!connectedDevice) {
                                    return;
                                }
                                try {
                                    await connectedDevice.cancelConnection();
                                } catch (err) {
                                    console.warn('Could not disconnect', err);
                                }
                                bleState.hmd = null;
                                setForceDisconnected(true);
                            }}
                            className="w-full h-3/6 flex-center bg-red-500"
                        >
                            <UnplugIcon color="white" />
                        </TouchableOpacity>
                    )}
                    {/* Force-re-auth */}
                    <TouchableOpacity
                        className={clsx('w-full h-3/6 flex-center', {
                            'bg-gray-400': !connectedDevice,
                            'bg-red-500': connectedDevice,
                        })}
                        disabled={!connectedDevice}
                        onPress={async () => {
                            if (!connectedDevice) {
                                return;
                            }
                            bleState.authHandShakeState = 'indeterminate';
                            await hmdAuthInit({
                                wrappedDevice: connectedDevice,
                            });
                        }}
                    >
                        <KeyRoundIcon color="white" />
                    </TouchableOpacity>
                </View>
            </View>
            <View className="w-full grow flex-center">
                <SettingsDebugger device={connectedDevice} />
            </View>
        </View>
    );
};
