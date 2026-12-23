import { afterAll, afterEach, expect, test } from 'bun:test';
import type { IntegrationsStatus, IntegrationsUsage } from '@gobing-ai/spur-contracts';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { A2aActivity } from '../../../src/modules/observability/A2aActivity';
import { McpActivity } from '../../../src/modules/observability/McpActivity';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterAll(teardownHappyDom);
afterEach(cleanup);

const now = '2026-11-22T00:00:00.000Z';
const auth = { envName: 'TOKEN', tokenPresent: true };
const status: IntegrationsStatus = {
    generatedAt: now,
    gateway: { served: false },
    mcp: {
        enabled: true,
        path: '/mcp',
        url: null,
        auth,
        protocolVersion: '2026-07-28',
        tools: [],
        resources: [{ uriTemplate: 'spur://tasks/{wbs}', description: 'Task' }],
    },
    a2a: { enabled: true, basePath: '/a2a', auth, members: [] },
};
const usage: IntegrationsUsage = {
    tools: [],
    resources: [{ uri: 'spur://tasks/1700', reads: 3, failures: 1 }],
    byActor: [{ actor: 'coder', calls: 4, failures: 1 }],
    failureClusters: [
        {
            tool: 'sp_slow',
            errorCode: 'invalid_arguments',
            count: 2,
            firstAt: now,
            lastAt: now,
            sampleEventIds: ['slow'],
        },
    ],
    a2a: [
        { member: 'proj-zeta', received: 1, replayed: 0, conflict: 0, cancelled: 0 },
        { member: 'proj-alpha', received: 5, replayed: 1, conflict: 0, cancelled: 0 },
    ],
    authDenied: [
        { surface: 'mcp', reason: 'missing', count: 1 },
        { surface: 'a2a', reason: 'expired', count: 2 },
    ],
};
const rowNames = (table: HTMLElement) =>
    Array.from(table.querySelectorAll('tbody tr td:first-child'), (cell) => cell.textContent);

test('MCP diagnostics retain resources, repeated failures, actor counts and sortable recent calls', () => {
    const view = render(
        <McpActivity
            status={status}
            usage={usage}
            events={[
                {
                    id: 'slow',
                    eventName: 'mcp.tool.failed',
                    occurredAt: now,
                    tool: 'sp_slow',
                    durationMs: 100,
                    outcome: 'failed',
                    errorCode: 'invalid_arguments',
                },
                {
                    id: 'fast',
                    eventName: 'mcp.tool.completed',
                    occurredAt: now,
                    tool: 'sp_fast',
                    durationMs: 4,
                    outcome: 'success',
                },
            ]}
        />,
    );
    expect(view.getByTestId('integrations-mcp-resources').textContent).toContain('spur://tasks/{wbs}');
    expect(view.getByTestId('integrations-mcp-usage-resources').textContent).toContain('spur://tasks/1700');
    expect(view.getByTestId('integrations-mcp-usage-clusters').textContent).toContain('invalid_arguments');
    expect(view.container.textContent).toContain('coder');
    const table = view.getByTestId('integrations-mcp-calls');
    expect(table.textContent).toContain('100ms');
    expect(table.textContent).toContain('failed');
    fireEvent.click(within(table).getByRole('button', { name: 'Duration' }));
    expect(rowNames(table)).toEqual(['sp_fast', 'sp_slow']);
    fireEvent.click(within(table).getByRole('button', { name: 'Duration' }));
    expect(rowNames(table)).toEqual(['sp_slow', 'sp_fast']);
});

test('A2A diagnostics scope refusals, preserve exact run links and sort intake and tasks', () => {
    const runId = '9f1d2c3b-4a5e-4f60-8b71-2c3d4e5f6071';
    const row = { requestKey: 'a2a:peer', status: 'claimed', taskId: null, outcome: null };
    const view = render(
        <A2aActivity
            usage={usage}
            events={[]}
            requests={[
                { ...row, messageId: 'm-a2a', runId: 'run-1' },
                { ...row, messageId: 'm-old', runId },
            ]}
        />,
    );
    const denials = view.getByTestId('integrations-a2a-usage-denials').textContent;
    expect(denials).toContain('expired');
    expect(denials).not.toContain('missing');
    expect(view.queryByTestId('integrations-a2a-run-m-a2a')).toBeNull();
    expect(view.getByTestId('integrations-a2a-run-m-old').getAttribute('href')).toBe(
        `/board/observability?tab=trace&runId=${runId}`,
    );
    const intake = view.getByTestId('integrations-a2a-usage-members');
    fireEvent.click(within(intake).getByRole('button', { name: 'Received' }));
    fireEvent.click(within(intake).getByRole('button', { name: 'Received' }));
    expect(rowNames(intake)).toEqual(['proj-alpha', 'proj-zeta']);
    const tasks = view.getByTestId('integrations-a2a-tasks');
    expect(tasks.textContent).toContain('run-1');
    fireEvent.click(within(tasks).getByRole('button', { name: 'Message' }));
    fireEvent.click(within(tasks).getByRole('button', { name: 'Message' }));
    expect(rowNames(tasks)).toEqual(['m-old', 'm-a2a']);
});
