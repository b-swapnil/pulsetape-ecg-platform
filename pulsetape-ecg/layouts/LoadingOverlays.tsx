import { IndeterminateSpinnerProgressIndicator } from '@/components/ProgressIndicators';
import { globalInit } from '@/init';
import { initState } from '@/store';
import { useAppRouter, useIsMounted } from '@/utils/hooks';
import { WorkflowRoutes } from '@/utils/misc';
import { useSignals } from '@/utils/signalsRuntime';
import { useEffect, useRef } from 'react';
import { Text, View } from 'react-native';

export const GenericLoadingOverlay = ({
    isLoading,
    text = 'Please wait...',
}: {
    isLoading: boolean;
    text?: string;
}) => {
    if (!isLoading) {
        return <></>;
    }
    return (
        <View
            className="flex-center"
            style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: `#ffffff${(240).toString(16)}`,
                pointerEvents: 'auto',
            }}
        >
            <Text className="text-base">{text}</Text>
            <IndeterminateSpinnerProgressIndicator />
        </View>
    );
};

/**
 * A BLOCKING loading overlay that covers the entire screen until the
 * global initialization process is complete.
 */
export const GlobalInitLoadingOverlay = ({
    redirectAfterInit = true,
}: {
    /**
     * If `true`, auto-redirects the user to the post-init page (e.g. dashboard)
     * after init complete
     *
     * @default true
     */
    redirectAfterInit?: boolean | 'only_on_error';
}) => {
    useSignals();
    const globalInitTriggered = useRef(false);
    const router = useAppRouter();
    const mounted = useIsMounted();
    const globalInitRedirectHandled = useRef(false);
    const globalInitCompleted = initState.globalInitCompleted;

    useEffect(() => {
        if (!mounted || globalInitTriggered.current) {
            return;
        }
        globalInitTriggered.current = true;
        globalInit({ router });
    }, [mounted, globalInitTriggered, router]);

    useEffect(() => {
        if (mounted && globalInitCompleted && !globalInitRedirectHandled.current && redirectAfterInit !== false) {
            globalInitRedirectHandled.current = true;
            const redirectTarget = WorkflowRoutes.postLaunchInit;
            if (
                redirectAfterInit === true ||
                (redirectAfterInit === 'only_on_error' && redirectTarget === '/errors/AnyError')
            ) {
                router.navigate(WorkflowRoutes.postLaunchInit);
            }
        }
    }, [router, mounted, globalInitCompleted, redirectAfterInit]);

    return globalInitCompleted === true ? (
        <></>
    ) : (
        <View
            className="flex-center flex-wrap"
            style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: `#ffffff${(240).toString(16)}`,
                pointerEvents: 'auto',
            }}
        >
            <Text className="w-full text-center text-4xl">Please wait...</Text>
            <View className="w-11/12 mx-auto">
                <IndeterminateSpinnerProgressIndicator />
            </View>
        </View>
    );
};
