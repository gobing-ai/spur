import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import DecisionsView from '../../../src/modules/settings/DecisionsView';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});
afterAll(teardownHappyDom);

const CATALOG = {
    files: [
        {
            file: 'e2e.yaml',
            path: '/tmp/e2e.yaml',
            layer: 'project',
            defaults: {},
            rawYaml: 'version: 1\n',
            decisions: [
                {
                    id: 'e2e-pick',
                    type: 'choice',
                    question: 'Which option wins?',
                    answers: [
                        { value: 'alpha', criteria: 'first', fallback: false },
                        { value: 'beta', criteria: 'second', fallback: true },
                    ],
                    parameters: {},
                    makerInstructions: 'Answer carefully.',
                    minConfidence: 0.8,
                },
            ],
        },
    ],
    loadErrors: [],
    duplicateIds: [],
};

describe('DecisionsView', () => {
    test('View invocations deep-links the selected decision to Observability → Decisions', async () => {
        const mockFetch = Object.assign(
            async (input: string | URL | Request) => {
                const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
                const body = url.includes('/reliability') ? { samples: 0 } : CATALOG;
                return new Response(JSON.stringify(body), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                });
            },
            { preconnect: () => {} },
        ) as unknown as typeof fetch;
        setFetchForTesting(mockFetch);

        const view = render(<DecisionsView />);
        await waitFor(() => expect(view.container.querySelector('[data-decision-item="e2e-pick"]')).not.toBeNull());
        fireEvent.click(view.container.querySelector('[data-decision-item="e2e-pick"]') as HTMLElement);
        await waitFor(() => expect(view.container.querySelector('[data-answers-table]')).not.toBeNull());
        expect(view.container.querySelector('[data-view-invocations]')?.getAttribute('href')).toBe(
            '/board/observability?tab=decisions&decision=e2e-pick',
        );
    });
});
