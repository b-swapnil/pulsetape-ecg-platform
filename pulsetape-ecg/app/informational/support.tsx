import { StandardFullPage } from '@/layouts/StandardFullPage';
import { SupportView } from '@/layouts/Support';

export default function Page() {
    return (
        <StandardFullPage screenOptions={{ title: 'PulseTape Support' }}>
            <SupportView />
        </StandardFullPage>
    );
}
