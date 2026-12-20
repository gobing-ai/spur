registerHappyDom();

import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import StatusView, { attentionCount, loadSettingsStatus } from '../../../src/modules/settings/StatusView';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

const CARD = (noun: string, state: string) => ({
    schemaVersion: 1,
    noun,
    title: noun,
    command: `spur ${noun} status --json`,
    scope: 'project',
    state,
    summary: `${noun} ${state}`,
    metrics: [{ label: 'count', value: '1', tone: 'neutral' }],
    remedy: state === 'degraded' ? { command: 'spur fix it' } : null,
    link: noun === 'agent' ? '/board/settings/agents' : null,
    source: 'test-source',
    durationMs: 3,
});

const RESPONSE = {
    cards: [CARD('self.installation', 'ready'), CARD('task', 'ready'), CARD('agent', 'degraded')],
    generatedAt: '2026-12-19T00:00:00.000Z',
    partial: false,
};

afterAll(teardownHappyDom);
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});

describe('StatusView', () => {
    test('attentionCount counts degraded, missing, error and unavailable cards', () => {
        expect(
            attentionCount([
                CARD('a', 'ready'),
                CARD('b', 'degraded'),
                CARD('c', 'missing'),
                CARD('d', 'error'),
                CARD('e', 'unavailable'),
            ] as never),
        ).toBe(4);
    });

    test('filters to needs-attention, opens JSON inspect and shows the deep link', async () => {
        setFetchForTesting(
            (async () =>
                new Response(JSON.stringify(RESPONSE), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                })) as unknown as typeof fetch,
        );
        const view = render(<StatusView />);
        await waitFor(() => expect(view.container.querySelectorAll('[data-status-card]').length).toBe(2));
        expect(view.container.querySelector('[data-status-card="self.installation"]')).toBeNull();

        expect(view.container.querySelector('[data-status-link="agent"]')?.getAttribute('href')).toBe(
            '/board/settings/agents',
        );

        fireEvent.click(view.container.querySelector('[data-filter-attention]') as HTMLElement);
        await waitFor(() => expect(view.container.querySelectorAll('[data-status-card]').length).toBe(1));
        expect(view.container.querySelector('[data-status-card="agent"]')).not.toBeNull();

        fireEvent.click(view.container.querySelector('[data-inspect="agent"]') as HTMLElement);
        expect(view.container.querySelector('[data-json-dialog="agent"]')?.textContent).toContain('"noun": "agent"');
        expect(view.container.querySelector('[data-copy-remedy="agent"]')).not.toBeNull();
    });

    test('concurrent loads share one request (shell badge + Status tab)', async () => {
        let calls = 0;
        setFetchForTesting((async () => {
            calls += 1;
            return new Response(JSON.stringify(RESPONSE), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            });
        }) as unknown as typeof fetch);
        const [a, b] = await Promise.all([loadSettingsStatus(), loadSettingsStatus()]);
        expect(calls).toBe(1);
        expect(a).toBe(b);
        await loadSettingsStatus();
        expect(calls).toBe(2);
    });
});
