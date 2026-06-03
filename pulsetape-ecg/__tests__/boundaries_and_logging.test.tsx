import { ErrorBoundary } from '@/app/_layout';
import { attemptEffectsRun, createMockResponse, MockAppShell, renderSubPageInShell } from '@/testUtils';
import { API } from '@/utils/api';
import { DANGER__forceThrowException } from '@/utils/dx';
import { WorkflowRoutes } from '@/utils/misc';
import { describe, expect, jest, test } from '@jest/globals';
import { act, screen, waitFor } from '@testing-library/react-native';

describe('ErrorBoundary', () => {
    test('Captures errors as they are generated | <REQ: REQ-14-3>', async () => {
        const mockError = new Error('Test error message');
        const spy = jest
            .spyOn(API, 'log')
            .mockReturnValueOnce(Promise.resolve(createMockResponse('POST', '/api/log', 201, { id: 'log-123' })));

        await renderSubPageInShell({ initialPage: WorkflowRoutes.dashboard });

        // Force an error to be triggered
        let manualThrowWorks = false;
        try {
            act(() => {
                DANGER__forceThrowException();
            });
            await attemptEffectsRun();
        } catch {
            manualThrowWorks = true;
        }
        expect(manualThrowWorks).toBe(true);

        await renderSubPageInShell({
            initialPage: {
                id: '/',
                content: () => (
                    <MockAppShell>
                        <ErrorBoundary error={new Error('Kaboom')} retry={async () => {}} />
                    </MockAppShell>
                ),
            },
        });
        expect(screen.getByText('Unexpected Error')).toBeTruthy();
        expect(screen.getByText('An unexpected error has been encountered.')).toBeTruthy();

        await waitFor(() => {
            expect(spy).toHaveBeenCalledWith({
                log_level: 'CRITICAL',
                message: 'Error Boundary Triggered',
                extra_details: JSON.stringify(mockError),
            });
        });

        await waitFor(() => {
            const logIdElement = screen.getByTestId('remote-log-entry-id');
            expect(logIdElement).toHaveTextContent('ID: log-123');
        });
    });
});
