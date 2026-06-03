import { getCombinedStateWithConfig, stringifyState } from '@/app/debug/(tabs)/state';
import { LEDPatterns } from '@/common/ble_spec';
import { IS_DEV, IS_EMBEDDED_SIMULATOR_FORCED_AVAILABLE } from '@/common/isomorphic';
import { Button } from '@/components/Button';
import { FancyCalloutBox } from '@/components/CalloutBox';
import { PulseBackground } from '@/components/PulseBackground';
import { VariantToHexColor, VariantToIconMap } from '@/components/Variants';
import { getColorStr } from '@/components/vendor/gluestack/gluestack-ui-provider/colors';
import { DEVICE_SETUP_PREMATURE_BATTERY_DISCHARGE_THRESHOLD } from '@/constants';
import { hmdInit } from '@/init';
import {
    globalFlags,
    InteractivePairingDeviceStateID,
    interactivePairingState,
    LastConnectedHMD,
    LOCKS,
    SkinPrepStep,
} from '@/store';
import { runSignalQualityCheck } from '@/tasks';
import { API } from '@/utils/api';
import { useAppRouter, useDeviceScanner } from '@/utils/hooks';
import { useSignals } from '@/utils/signalsRuntime';
import { shallow } from 'deepsignal/react';
import { delay, range } from 'es-toolkit';
import { fromPairs } from 'es-toolkit/compat';
import { Image } from 'expo-image';
import { Link } from 'expo-router';
import LottieView from 'lottie-react-native';
import { CircleSmallIcon } from 'lucide-react-native';
import { ComponentProps, useEffect, useRef } from 'react';
import { ScrollView, Text, View } from 'react-native';

type InteractivePairingDeviceStateStepDetails = {
    ifuSection?: `${number}`;
};

export const SetupStepToIFUSectionNumber: Partial<
    Record<InteractivePairingDeviceStateID, InteractivePairingDeviceStateStepDetails>
> = {
    'unboxing-0': { ifuSection: '4.3' },
    'unboxing-1': { ifuSection: '4.3' },
    waiting_on_warmup_before_power_on: { ifuSection: '4.4' },
    'pre-scanning': { ifuSection: '4.5' },
    waiting_on_device_selection_confirmation: { ifuSection: '4.5' },
    ...fromPairs(range(4).map((i) => [`skin-prep-${i}`, { ifuSection: '5' }])),
    warning_before_completing_setup: { ifuSection: '8' },
};

type ImageWithMeta = {
    src: any;
    aspectRatio: number;
};

const IMAGES = {
    deviceInTray: {
        src: require('@/assets/images/ifu/device_in_tray.png'),
        aspectRatio: 800 / 400,
    },
    peelOpenTray: {
        src: require('@/assets/images/ifu/peel_open_tray.png'),
        aspectRatio: 800 / 864,
    },
    silhouette: {
        src: require('@/assets/images/ifu/silhouette_crop.png'),
        aspectRatio: 525 / 525,
    },
    preferredPlacementSite: {
        src: require('@/assets/images/ifu/primary_location_site.png'),
        aspectRatio: 525 / 525,
    },
    figure7ShaveArea: {
        src: require('@/assets/images/ifu/figure_7_shave_area.png'),
        aspectRatio: 1574 / 1354,
    },
    figure8ExfoliatingAreaA: {
        src: require('@/assets/images/ifu/figure_8_exfoliating_area-a.png'),
        aspectRatio: 477 / 403,
    },
    figure8ExfoliatingAreaB: {
        src: require('@/assets/images/ifu/figure_8_exfoliating_area-b.png'),
        aspectRatio: 440 / 352,
    },
    figure9AlcoholWipeArea: {
        src: require('@/assets/images/ifu/figure_9_alcohol_wipe_area.png'),
        aspectRatio: 440 / 352,
    },
    hmdPowerButton: {
        src: require('@/assets/images/ifu/hmd_power_button.png'),
        aspectRatio: 1464 / 1136,
    },
    hmdPowerButtonAngled: {
        src: require('@/assets/images/ifu/ecg_device_power_button_angled.png'),
        aspectRatio: 1014 / 564,
    },
    hmdTopView: {
        src: require('@/assets/images/ifu/figure_10_hmd_top_view.png'),
        aspectRatio: 2332 / 823,
    },
    wingBurstPatternHighlight: {
        src: require('@/assets/images/ifu/wing_burst_pattern_highlight.png'),
        aspectRatio: 2332 / 823,
    },
    batteryDepleted: {
        src: require('@/assets/images/errors/battery_low.svg'),
        aspectRatio: 1,
    },
} satisfies Record<string, ImageWithMeta>;

const SuccessAnimation = () => (
    <PulseBackground animate={false}>
        <Image
            source={IMAGES.hmdTopView.src}
            style={{ aspectRatio: IMAGES.hmdTopView.aspectRatio, width: '90%', height: 'auto', position: 'absolute' }}
        />
        <LottieView
            autoPlay
            loop={false}
            source={require('@/assets/animations/check_mark_success.json')}
            style={{ width: 100, height: 100 }}
        />
    </PulseBackground>
);

const ConnectingAnimation = () => (
    <PulseBackground animate={false}>
        <Image
            source={IMAGES.hmdTopView.src}
            style={{ aspectRatio: IMAGES.hmdTopView.aspectRatio, width: '90%', height: 'auto', position: 'absolute' }}
        />
        <LottieView
            autoPlay
            loop={true}
            source={require('@/assets/animations/connecting_uqrA4Zm7DC.json')}
            style={{ width: 100, height: 100 }}
        />
    </PulseBackground>
);

const SignalCheckAnimation = (pulseProps: ComponentProps<typeof PulseBackground>) => (
    <View className="flex-center w-full" style={{ aspectRatio: IMAGES.silhouette.aspectRatio }}>
        <Image
            source={IMAGES.silhouette.src}
            style={{
                aspectRatio: IMAGES.silhouette.aspectRatio,
                width: '100%',
                height: 'auto',
                position: 'absolute',
            }}
        />
        <View className="w-3/12 mt-[30%]">
            <PulseBackground {...pulseProps}>
                <LottieView
                    autoPlay
                    loop={true}
                    source={require('@/assets/animations/connecting_uqrA4Zm7DC.json')}
                    style={{ width: 60, height: 60 }}
                />
            </PulseBackground>
        </View>
    </View>
);

const halfHeightTopNodeImageClassName = 'flex-1 flex-center overflow-hidden w-full';

export const InteractivePairing = ({ onPairingComplete }: { onPairingComplete: () => void }) => {
    useSignals();
    const state = interactivePairingState;
    const router = useAppRouter();
    const longScanTimeout = useRef<null | number>(null);
    const { deviceList, forceReScan } = useDeviceScanner({
        filter: 'HMD',
        disabledOnStart: false,
        continuousForcedReScan: true,
    });
    let topNode: React.ReactNode = undefined;
    let topImage: ImageWithMeta | undefined = undefined;
    let topText = '' as string | null;
    let bottomNode: React.ReactNode = undefined;
    let nextButton:
        | undefined
        | {
              text: string;
              onPress: () => void;
          } = undefined;

    const stepDetails = SetupStepToIFUSectionNumber[state.hmd.pairingState];

    // Once matching device appears, set LED pattern active and ask for confirmation
    useEffect(() => {
        (async () => {
            console.log({ deviceList });
            if (state.hmd.pairingState !== 'scanning' || !deviceList.length) {
                return;
            }

            // Filter out ignored devices (e.g., other PulseTape devices in the vicinity, but not
            // the one belonging to the user)
            const nonIgnoredMatches = deviceList.filter((d) => state.deviceIdsToIgnore.includes(d.id) === false);
            nonIgnoredMatches.sort((a, b) => {
                // Put null values at the end
                if (a.rssi === null && b.rssi === null) return 0;
                if (a.rssi === null) return 1;
                if (b.rssi === null) return -1;

                // Sort non-null values in descending order (most positive first)
                return b.rssi - a.rssi;
            });
            if (!nonIgnoredMatches.length) {
                return;
            }

            state.hmd.pairingState = 'triggering_led_pattern';

            let matchingDevice = nonIgnoredMatches[0];
            const initRes = await hmdInit({
                hmdToConnectTo: matchingDevice,
            });
            const { wrappedDevice } = initRes;
            const xmd_local_id = await wrappedDevice.utils.getDeviceLocalIDAsync();
            await wrappedDevice.utils.writeSetting('LED_MODE', {
                LED_status: LEDPatterns.Device_Identification,
                start_time: 0,
                xmd_local_id,
            });
            state.hmd.initRes = shallow(initRes);
            state.hmd.pairingState = 'waiting_on_device_selection_confirmation';
        })();
    }, [deviceList, deviceList.length, state, state.hmd.pairingState, state.deviceIdsToIgnore]);

    // Catch when it is taking a really long time to find a device
    useEffect(() => {
        if (state.hmd.pairingState === 'scanning') {
            longScanTimeout.current = setTimeout(async () => {
                try {
                    const combinedState = await getCombinedStateWithConfig();
                    API.log({
                        message: 'Stuck on scanning phase',
                        extra_details: stringifyState(combinedState),
                    });
                } catch {}
            }, 1000 * 20);
        } else if (longScanTimeout.current) {
            clearTimeout(longScanTimeout.current);
        }
    }, [state.hmd.pairingState]);

    // After LED confirmation, finalize device connection
    useEffect(() => {
        (async () => {
            if (state.hmd.pairingState !== 'device_selection_confirmed' || !state.hmd.initRes) {
                return;
            }
            state.hmd.pairingState = 'connecting';
            await Promise.all([delay(4000), state.hmd.initRes.wrappedDevice.utils.getState()]);
            state.hmd.pairingState = 'running_device_checks';
        })();
    }, [state, state.hmd.pairingState]);

    // DX
    useEffect(() => {
        if (!IS_DEV) {
            return;
        }
        console.log({
            pairingState: state.hmd.pairingState,
        });
    }, [state.hmd.pairingState]);

    if (state.hmd.pairingState === 'unboxing-0') {
        topNode = (
            <View className="flex flex-col flex-wrap w-full grow">
                <View className={halfHeightTopNodeImageClassName}>
                    <Image
                        source={IMAGES.deviceInTray.src}
                        contentFit="fill"
                        style={{ aspectRatio: IMAGES.deviceInTray.aspectRatio, width: '80%', maxHeight: '100%' }}
                    />
                </View>
                <View className={halfHeightTopNodeImageClassName}>
                    <Image
                        source={IMAGES.peelOpenTray.src}
                        contentFit="cover"
                        style={{ aspectRatio: IMAGES.peelOpenTray.aspectRatio, width: '100%', maxHeight: '100%' }}
                    />
                </View>
            </View>
        );
        topText = 'Peel open the device tray from either side';
        nextButton = {
            text: "I've peeled open the device tray",
            onPress: () => (state.hmd.pairingState = 'unboxing-1'),
        };
    } else if (state.hmd.pairingState === 'unboxing-1') {
        topText = 'Remove the ECG device carefully to avoid pressing the Power button.';
        topImage = IMAGES.hmdPowerButtonAngled;
        nextButton = {
            text: "I've unboxed it",
            onPress: () => (state.hmd.pairingState = 'waiting_on_warmup_before_power_on'),
        };
    } else if (state.hmd.pairingState === 'waiting_on_warmup_before_power_on') {
        topText = null;
        topNode = (
            <View className="flex-center grow p-4">
                <Text className="text-center text-2xl font-semibold">
                    Before powering on your device, please complete the skin preparation steps.
                </Text>
            </View>
        );
        nextButton = {
            text: 'Continue',
            onPress: () => (state.hmd.pairingState = 'skin-prep-0'),
        };
    } else if (state.hmd.pairingState.startsWith('skin-prep')) {
        const pairingStep = state.hmd.pairingState as SkinPrepStep;
        const currentIndex = parseInt(pairingStep.split('-').pop()!);
        topText = 'Skin Site Preparation';
        const locationSites = (
            <View className="flex flex-row flex-wrap w-full px-6">
                <View className="w-full flex-center gap-2">
                    <Image
                        source={IMAGES.preferredPlacementSite.src}
                        contentFit="contain"
                        style={{ aspectRatio: IMAGES.preferredPlacementSite.aspectRatio, width: '100%' }}
                    />
                </View>
            </View>
        );
        const shaveSite = (
            <View className="w-full flex-center">
                <Image
                    source={IMAGES.figure7ShaveArea.src}
                    style={{ aspectRatio: IMAGES.figure7ShaveArea.aspectRatio, width: '70%', height: 'auto' }}
                    contentFit="contain"
                />
            </View>
        );
        nextButton = {
            text: 'Next Step',
            onPress: () => {
                if (currentIndex >= 3) {
                    state.hmd.pairingState = 'pre-scanning';
                    return;
                }
                state.hmd.pairingState = `skin-prep-${currentIndex + 1}` as SkinPrepStep;
            },
        };
        topNode = {
            'skin-prep-0': locationSites,
            'skin-prep-1': shaveSite,
            'skin-prep-2': (
                <Image
                    source={IMAGES.figure8ExfoliatingAreaA.src}
                    style={{ aspectRatio: IMAGES.figure8ExfoliatingAreaA.aspectRatio }}
                    contentFit="contain"
                />
            ),
            'skin-prep-3': (
                <Image
                    source={IMAGES.figure9AlcoholWipeArea.src}
                    style={{ aspectRatio: IMAGES.figure9AlcoholWipeArea.aspectRatio }}
                    contentFit="contain"
                />
            ),
        }[pairingStep];
        bottomNode = {
            'skin-prep-0': (
                <FancyCalloutBox
                    className="w-full"
                    noIcon
                    variant="info"
                    title="NOTE"
                    text="If the device cannot be placed in the primary location, then refer to the IFU for the secondary location."
                />
            ),
            'skin-prep-1': (
                <View className="flex flex-col grow justify-evenly">
                    <FancyCalloutBox
                        noIcon
                        variant="info"
                        text="Shave the area on the chest where the ECG device will be applied, even if hair is not visible."
                    />
                    <FancyCalloutBox
                        variant="info"
                        noIcon
                        text="Ensure that the skin is fully clean and dry before you continue."
                    />
                </View>
            ),
            'skin-prep-2': (
                <View className="flex flex-col gap-4">
                    <Text className="text-base">Remove the exfoliating skin pad from your PulseTape ECG package.</Text>
                    <Text className="text-base">
                        Gently exfoliate the entire application site with the rough side of the abrasive skin pad, as
                        shown.
                    </Text>
                    <FancyCalloutBox variant="warning" noIcon text="Skin irritation or redness may occur." />
                </View>
            ),
            'skin-prep-3': (
                <Text className="text-lg px-1">
                    Use the alcohol prep wipe to clean the application site and allow the area to dry for at least 1
                    minute.
                </Text>
            ),
        }[pairingStep];
    } else if (state.hmd.pairingState === 'placing-0') {
        topText = 'Find the burst pattern on the wing of the device. This will be the top of the device when placed.';
        topImage = IMAGES.wingBurstPatternHighlight;
        nextButton = {
            text: "I've Located It!",
            onPress: () => (state.hmd.pairingState = 'placing-1'),
        };
    } else if (state.hmd.pairingState === 'placing-1') {
        topText = 'Find the center of your chest just below the spot where your collar bones meet';
        topImage = IMAGES.preferredPlacementSite;
        bottomNode = (
            <View className="grow flex-center">
                <Text className="text-lg">
                    Place the top of the device at this spot, centered on the chest. The device should be positioned
                    straight up and down.
                </Text>
            </View>
        );
        nextButton = {
            text: "I've Placed It!",
            onPress: () => (state.hmd.pairingState = 'placement-check-running'),
        };
    } else if (state.hmd.pairingState === 'running_device_checks') {
        topText = 'Running device checks...';
        topNode = <SignalCheckAnimation animate />;
        (async () => {
            if (!state.hmd.initRes) {
                return;
            }
            const batteryStatus = await state.hmd.initRes.wrappedDevice.utils.readSetting('BATTERY_STATUS');
            state.hmd.batteryDischargeCheck =
                batteryStatus.level < DEVICE_SETUP_PREMATURE_BATTERY_DISCHARGE_THRESHOLD ? 'FAIL' : 'PASS';
            state.hmd.pairingState = 'device_checks_complete';
        })();
    } else if (state.hmd.pairingState === 'device_checks_complete') {
        topText = 'Device Connected!';
        topNode = <SuccessAnimation />;
        nextButton = {
            text: 'Continue',
            onPress: () => (state.hmd.pairingState = 'placing-0'),
        };
    } else if (state.hmd.pairingState === 'placement-check-running') {
        topText = 'Running signal checks...';
        topNode = <SignalCheckAnimation animate />;
        (async () => {
            try {
                // WARNING: Make sure if this effect fires multiple times, we don't re-run
                // signal check *concurrently*
                if (LOCKS.LiveDataStreamTurnedOn.isLocked) {
                    return;
                }
                if (globalFlags.demoModeEnabled) {
                    await delay(4000);
                    state.hmd.pairingState = 'placement-results-PASS';
                    return;
                }
                const [signalQualityCheckResults] = await Promise.allSettled([runSignalQualityCheck(), delay(5000)]);
                const verdict =
                    signalQualityCheckResults.status === 'fulfilled' ? signalQualityCheckResults.value.verdict : 'FAIL';
                state.hmd.pairingState = `placement-results-${verdict}`;
            } catch (err) {
                console.error(err);
                state.hmd.pairingState = `placement-results-FAIL`;
            }
        })();
    } else if (state.hmd.pairingState === 'placement-results-PASS') {
        topNode = <SuccessAnimation />;
        topText = 'Placement Complete!';
        nextButton = {
            text: 'Continue',
            onPress: () => (state.hmd.pairingState = 'warning_before_completing_setup'),
        };
    } else if (state.hmd.pairingState === 'placement-results-FAIL') {
        topNode = <SignalCheckAnimation animate={false} pulseColor={getColorStr('--color-warning-400')} />;
        topText = 'The device does not appear to be properly adhered. Please check placement and skin contact.';
        bottomNode = (
            <View className="flex flex-col flex-wrap w-full gap-4">
                <Button
                    variant="info"
                    onPress={() => {
                        // Trigger a re-check of signal quality
                        state.hmd.pairingState = 'placement-check-running';
                    }}
                    text="Check Placement Again"
                    className="w-full"
                />
                {(IS_DEV || IS_EMBEDDED_SIMULATOR_FORCED_AVAILABLE) && (
                    <Button
                        variant="warning"
                        onPress={() => {
                            state.hmd.pairingState = 'placement-results-PASS';
                        }}
                        text="DEV: Bypass check"
                        className="w-full"
                    />
                )}
            </View>
        );
    } else if (state.hmd.pairingState === 'warning_before_completing_setup') {
        const ifuActiveUseWarnings = [
            'Avoid exercise for at least 30 minutes after applying the device.',
            'It is OK to shower with your device.',
        ];
        topText = 'Safety & Usage';
        bottomNode = (
            <View className="flex flex-col justify-evenly w-full grow">
                {/* Bulleted list */}
                <View className="flex flex-row flex-wrap w-full gap-14 pl-4">
                    {ifuActiveUseWarnings.map((warning) => (
                        <View
                            key={`ifu-warning-${warning}`}
                            className="w-full flex flex-row gap-1 flex-nowrap overflow-hidden"
                        >
                            {/* List item disc, should be justified to top */}
                            <View className="flex flex-col justify-start pt-2">
                                <CircleSmallIcon fill="black" size={12} />
                            </View>
                            <Text className="text-wrap shrink text-xl">{warning}</Text>
                        </View>
                    ))}
                </View>

                {/* Warning */}
                <View className="flex flex-row w-full flex-nowrap">
                    <View className="rounded-full p-2 flex-center">
                        <VariantToIconMap.error color={VariantToHexColor.error} />
                    </View>
                    <FancyCalloutBox className="shrink" variant="error" noIcon>
                        <Text className="text-base">
                            If you believe that you are experiencing a medical emergency, call emergency services
                            immediately.
                        </Text>
                    </FancyCalloutBox>
                </View>
            </View>
        );
        nextButton = {
            text: 'I Understand',
            onPress: () => (state.hmd.pairingState = 'setup_complete'),
        };
    } else if (state.hmd.pairingState === 'setup_complete') {
        topNode = <SuccessAnimation />;
        topText = 'Device Setup Complete!';
        nextButton = {
            text: 'Continue',
            onPress: onPairingComplete,
        };
    } else if (
        state.hmd.pairingState === 'connecting' ||
        state.hmd.pairingState === 'triggering_led_pattern' ||
        state.hmd.pairingState === 'scanning'
    ) {
        topText =
            state.hmd.pairingState === 'connecting' || state.hmd.pairingState === 'triggering_led_pattern'
                ? 'Found device! Please wait while a connection is made...'
                : 'Scanning for Device...';
        topNode = <ConnectingAnimation />;
    } else if (state.hmd.pairingState === 'pre-scanning') {
        topText = 'Press the side button to power on the device. A flashing light pattern will confirm it is on.';
        topImage = IMAGES.hmdPowerButtonAngled;
        nextButton = {
            text: "I've Turned It On",
            onPress: () => {
                state.hmd.pairingState = 'scanning';
                if (!deviceList.length) {
                    forceReScan();
                }
            },
        };
    } else if (state.hmd.pairingState === 'waiting_on_device_selection_confirmation') {
        topText = 'Please confirm that your device is flashing a blue-green pattern';
        topImage = IMAGES.hmdTopView;
        bottomNode = (
            <View className="flex flex-col gap-4">
                <Button
                    variant="info"
                    text="Yes!"
                    onPress={() => {
                        state.hmd.pairingState = 'device_selection_confirmed';
                    }}
                />
                <Button
                    variant="warning"
                    text="No, it is not."
                    onPress={async () => {
                        const deviceId = state.hmd.initRes?.device?.id;
                        if (deviceId) {
                            state.deviceIdsToIgnore = [...state.deviceIdsToIgnore, deviceId];
                        }
                        await state.hmd.initRes?.device.cancelConnection();
                        await delay(100);
                        state.hmd.initRes?.wrappedDevice.utils.teardown();
                        await LastConnectedHMD.forget();
                        state.hmd.initRes = undefined;
                        state.hmd.pairingState = 'scanning';
                    }}
                />
            </View>
        );
    }

    // If the battery check at any point gets flagged, immediately override all logic to display
    // the dedicated error
    if (state.hmd.batteryDischargeCheck === 'FAIL') {
        topText = 'Insufficient Battery Level Detected';
        topImage = IMAGES.batteryDepleted;
        bottomNode = (
            <View className="flex flex-col flex-wrap w-full gap-4">
                <Button
                    variant="info"
                    text="Contact Support"
                    onPress={() => {
                        router.navigate('/informational/support');
                    }}
                />
            </View>
        );
    }

    return (
        <View className="flex size-full flex-col">
            <View className="flex flex-col grow gap-4 flex-wrap w-full">
                {topText !== null && <Text className="w-full text-center text-2xl font-semibold">{topText}</Text>}

                {topNode ||
                    (topImage && (
                        <View className="w-full flex-center grow">
                            <View className="w-full overflow-hidden" style={{ aspectRatio: topImage.aspectRatio }}>
                                <Image
                                    source={topImage.src}
                                    style={{
                                        aspectRatio: topImage.aspectRatio,
                                        width: '100%',
                                        maxWidth: '100%',
                                        height: 'auto',
                                    }}
                                    contentFit="contain"
                                />
                            </View>
                        </View>
                    ))}

                <ScrollView
                    className="w-full grow"
                    contentContainerClassName="w-full flex flex-col grow justify-around"
                >
                    {state.hmd.pairingState === 'scanning' && (
                        <View className="flex w-full flex-col gap-6">
                            <Text className="w-full text-center text-brand-silver-300 text-base">
                                Scanning for nearby PulseTape ECG devices ...
                            </Text>

                            <Link href="/informational/pairing_help">
                                <Text className="w-full text-center text-info-500 text-base">
                                    Having Issues Connecting?
                                </Text>
                            </Link>
                        </View>
                    )}

                    {bottomNode}
                </ScrollView>
            </View>

            <View className="mt-auto w-full flex-center min-h-20">{!!nextButton && <Button {...nextButton} />}</View>

            <View className="mt-auto w-full flex-center min-h-20">
                {!!stepDetails && !!stepDetails.ifuSection && (
                    <Text className="italic text-sm text-typography-600">For details, please refer to the IFU</Text>
                )}
            </View>
        </View>
    );
};
