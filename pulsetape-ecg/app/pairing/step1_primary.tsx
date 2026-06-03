import { IS_DEV, IS_EMBEDDED_SIMULATOR_FORCED_AVAILABLE } from '@/common/isomorphic';
import { FancyCalloutBox } from '@/components/CalloutBox';
import { confirmWithPrompt } from '@/layouts/GlobalPopups';
import { InteractivePairing } from '@/layouts/InteractivePairing';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { globalFlags } from '@/store';
import { useAppRouter } from '@/utils/hooks';
import { useSignals } from '@/utils/signalsRuntime';
import { useIsFocused } from '@react-navigation/native';
import { delay } from 'es-toolkit';
import { useEffect, useState } from 'react';

export default function Page() {
    useSignals();
    const isFocused = useIsFocused();
    const router = useAppRouter();
    const [deviceTypeConfirmed, setDeviceTypeConfirmed] = useState(false);
    const [isPrompting, setIsPrompting] = useState(false);

    // On mount, we should re-confirm with dev what runtime option they
    // want to use for the HMD (real or simulated)
    useEffect(() => {
        (async () => {
            if (deviceTypeConfirmed || isPrompting || !isFocused) {
                return;
            }
            if ((!IS_DEV && !IS_EMBEDDED_SIMULATOR_FORCED_AVAILABLE) || globalFlags.demoModeEnabled) {
                setDeviceTypeConfirmed(true);
                return;
            }
            setIsPrompting(true);
            const embeddedSimulatorEnabled = globalFlags.useEmbeddedSimulator === true;
            const selectionConfirmed = await confirmWithPrompt({
                dismissible: false,
                title: '(DEV) Confirm Device Type',
                bodyMessage: `You are about to enter device pairing, which will attempt to use a ${embeddedSimulatorEnabled ? 'SIMULATED' : 'Physical (REAL)'} device. ${embeddedSimulatorEnabled ? 'This will allow you to proceed without a physical HMD present.' : 'This will require a physical HMD to be present and functional.'}`,
                confirmText: 'Yes / Confirm',
                rejectText: 'No / Change',
                closeOnConfirmSelected: true,
            }).confirmationPromise;
            if (selectionConfirmed) {
                setDeviceTypeConfirmed(true);
            } else {
                router.unsafeNavigate('/pairing/DEV_ONLY_device_selector');
            }
        })();
    }, [router, deviceTypeConfirmed, isPrompting, isFocused]);

    useEffect(() => {
        if (!isFocused) {
            setIsPrompting(false);
        }
    }, [isFocused]);

    return (
        <StandardFullPage className="flex flex-col justify-evenly p-2">
            {deviceTypeConfirmed ? (
                <InteractivePairing
                    onPairingComplete={async () => {
                        // Let component perform last state updates before navigating
                        await delay(100);
                        router.navigate('/pairing/step2_tips');
                    }}
                />
            ) : (
                <FancyCalloutBox variant="info" text="Waiting on device type confirmation..." />
            )}
        </StandardFullPage>
    );
}
