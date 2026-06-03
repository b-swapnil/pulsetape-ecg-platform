import { ErrorContent } from '@/layouts/ErrorContent';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { errorState } from '@/store';
import { useAppRouter } from '@/utils/hooks';
import { useSignals } from '@/utils/signalsRuntime';

export default function Page() {
    const router = useAppRouter();
    useSignals();

    // Only show one error at a time
    const activeError = errorState.activeUnexpectedError || errorState.orderedErrorList[0];

    if (activeError === undefined) {
        router.back();
    }

    return (
        <StandardFullPage>
            <ErrorContent {...activeError} />
        </StandardFullPage>
    );
}
