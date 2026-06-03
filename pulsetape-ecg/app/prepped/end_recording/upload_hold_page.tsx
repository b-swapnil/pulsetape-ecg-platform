import { StandardFullPage } from '@/layouts/StandardFullPage';
import { SyncEverythingLayout } from '@/layouts/SyncEverything';
import { useAppRouter } from '@/utils/hooks';

export default function Page() {
    const router = useAppRouter();
    return (
        <StandardFullPage>
            <SyncEverythingLayout
                onComplete={() => {
                    router.replace('/prepped/end_recording/upload_completed_page');
                }}
            />
        </StandardFullPage>
    );
}
