import { FAQView } from '@/layouts/FAQ';
import { StandardFullPage } from '@/layouts/StandardFullPage';

export default function Page() {
    return (
        <StandardFullPage screenOptions={{ title: 'PulseTape FAQs' }}>
            <FAQView />
        </StandardFullPage>
    );
}
