import { Dashboard } from '@/layouts/Dashboard';
import { StandardFullPage } from '@/layouts/StandardFullPage';
import { useAppRouter, usePageFocus } from '@/utils/hooks';

export default function Page() {
    const router = useAppRouter();
    usePageFocus(() => {
        // Any time that the dashboard is reached, we should completely reset the navigation history
        // This will remove the back button and treat the dashboard as the new root / index0
        router.clear();
    });

    return (
        <StandardFullPage screenOptions={{ title: 'Recording' }}>
            <Dashboard />
        </StandardFullPage>
    );
}
