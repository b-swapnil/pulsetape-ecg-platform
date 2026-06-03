import { IS_DEV, IS_EMBEDDED_SIMULATOR_FORCED_AVAILABLE } from '@/common/isomorphic';
import { PermissionsCheck } from '@/layouts/PermissionsCheck';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { globalFlags } from '@/store';
import { useAppRouter } from '@/utils/hooks';
import { delay } from 'es-toolkit';

export default function Page() {
    const router = useAppRouter();

    return (
        <StandardFullPage>
            <PermissionsCheck
                onComplete={async () => {
                    // Let component perform last state updates before navigating
                    await delay(100);
                    if ((IS_DEV || IS_EMBEDDED_SIMULATOR_FORCED_AVAILABLE) && !globalFlags.demoModeEnabled) {
                        router.navigate('/pairing/DEV_ONLY_device_selector');
                    } else {
                        router.navigate('/pairing/step1_primary');
                    }
                }}
            />
        </StandardFullPage>
    );
}
