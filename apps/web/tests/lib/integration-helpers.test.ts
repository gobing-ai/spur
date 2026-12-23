/**
 * Integrations module projections (A82 1424).
 *
 * These are the rules the task pins and the components must not re-invent: the three state chips,
 * the copyable snippet that names a variable instead of a token, the `a2a:` request-key family, and
 * the two deep-link URL shapes.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { resetBasePathForTesting } from '../../src/lib/base-path';
import {
    a2aRequests,
    inboxLink,
    messageLink,
    projectProtocolEvent,
    requestState,
    sortRowsBy,
    surfaceState,
    systemEventLink,
    toggleTableSort,
    traceLink,
} from '../../src/lib/integration-helpers';
import { registerHappyDom, teardownHappyDom } from '../happy-dom';

registerHappyDom();
afterAll(teardownHappyDom);

describe('1424 — surface state vocabulary', () => {
    test('exactly three states, and only a missing token is the error tone', () => {
        expect(surfaceState({ enabled: false, auth: { tokenPresent: true } })).toBe('off');
        expect(surfaceState({ enabled: true, auth: { tokenPresent: true } })).toBe('on');
        expect(surfaceState({ enabled: true, auth: { tokenPresent: false } })).toBe('on · token unset');
    });
});

describe('1424 — activity projections', () => {
    test('only the a2a: request-key family is A2A work', () => {
        const rows = [
            {
                messageId: 'a',
                requestKey: 'a2a:proj-coder:m1',
                status: 'claimed',
                runId: 'r1',
                taskId: null,
                outcome: null,
            },
            {
                messageId: 'b',
                requestKey: 'fleet:task:1421:1',
                status: 'claimed',
                runId: 'r2',
                taskId: '1421',
                outcome: null,
            },
            { messageId: 'c', requestKey: null, status: 'queued', runId: null, taskId: null, outcome: null },
        ];
        expect(a2aRequests(rows).map((row) => row.messageId)).toEqual(['a']);
    });

    test('a run status outranks the delivery status', () => {
        const base = {
            messageId: 'a',
            requestKey: 'a2a:x:y',
            status: 'claimed',
            runId: 'r1',
            taskId: null,
            outcome: null,
        };
        expect(requestState({ ...base, runStatus: 'running' })).toBe('running');
        expect(requestState({ ...base, runStatus: null })).toBe('claimed');
    });

    test('an events-history row keeps its catalog fields and drops non-rows', () => {
        const row = {
            id: 'e1',
            eventName: 'mcp.tool.called',
            occurredAt: '2026-11-22T01:00:00.000Z',
            runId: null,
            payload: { data: { tool: 'sp_task_list', durationMs: 12, outcome: 'ok', errorCode: 'invalid_arguments' } },
        };
        expect(projectProtocolEvent(row)).toMatchObject({
            id: 'e1',
            tool: 'sp_task_list',
            durationMs: 12,
            outcome: 'ok',
            errorCode: 'invalid_arguments',
        });
        expect(projectProtocolEvent(null)).toBeNull();
        expect(projectProtocolEvent({ nope: true })).toBeNull();
    });
});

describe('1424 — deep links', () => {
    test('the inbox link is the path segment, not a query', () => {
        expect(inboxLink()).toBe('/board/projects/inbox');
    });

    test('a system event link carries the tab and its filter', () => {
        expect(systemEventLink('a2a.task.cancelled', 'run-1')).toBe(
            '/board/observability?tab=system-events&eventName=a2a.task.cancelled&runId=run-1',
        );
        expect(systemEventLink('mcp.tool.failed')).toBe(
            '/board/observability?tab=system-events&eventName=mcp.tool.failed',
        );
    });

    test('message and trace links point directly to Observability', () => {
        const runId = '9f1d2c3b-4a5e-4f60-8b71-2c3d4e5f6071';
        expect(traceLink(runId)).toBe(`/board/observability?tab=trace&runId=${runId}`);
        expect(traceLink('run-1')).toBeNull();
        expect(traceLink(null)).toBeNull();
        expect(messageLink({ id: 'm1', threadId: 't1', createdAt: null })).toBe(
            '/board/observability?tab=a2a&a2a.threadId=t1&a2a.messageId=m1',
        );
    });

    test('deep links respect the gateway base-path meta tag', () => {
        const meta = document.createElement('meta');
        meta.name = 'spur-base';
        meta.content = '/spur-new/';
        document.head.appendChild(meta);
        resetBasePathForTesting();
        try {
            expect(inboxLink()).toBe('/spur-new/board/projects/inbox');
            expect(messageLink({ id: 'm1', threadId: null, createdAt: null })).toBe(
                '/spur-new/board/observability?tab=a2a&a2a.messageId=m1',
            );
            expect(systemEventLink('a2a.message.received')).toBe(
                '/spur-new/board/observability?tab=system-events&eventName=a2a.message.received',
            );
        } finally {
            meta.remove();
            resetBasePathForTesting();
        }
    });
});

describe('generic table sorting', () => {
    test('generic table sorting helpers handle strings, numbers and missing values', () => {
        const s1 = toggleTableSort(null, 'calls');
        expect(s1).toEqual({ column: 'calls', dir: 'asc' });
        expect(toggleTableSort(s1, 'calls')).toEqual({ column: 'calls', dir: 'desc' });

        const rows = [
            {
                id: 'b',
                label: 'Beta',
                endpoint: '/b',
                envName: 'TOK_B',
                state: 'on',
                calls: 10,
                ms: null as number | null,
            },
            { id: 'a', label: 'Alpha', endpoint: '/a', envName: '', state: 'off', calls: 2, ms: 15 },
            {
                id: 'c',
                label: 'Gamma',
                endpoint: '/c',
                envName: 'TOK_C',
                state: 'on · token unset',
                calls: Number.NaN,
                ms: 5,
            },
        ];

        expect(
            sortRowsBy(
                rows,
                { column: 'ms', dir: 'asc' },
                (r) => r.ms,
                (r) => r.id,
            ).map((r) => r.id),
        ).toEqual(['c', 'a', 'b']);
        expect(
            sortRowsBy(
                rows,
                { column: 'calls', dir: 'desc' },
                (r) => r.calls,
                (r) => r.id,
            ).map((r) => r.id),
        ).toEqual(['b', 'a', 'c']);
        expect(
            sortRowsBy(
                rows,
                { column: 'label', dir: 'asc' },
                (r) => r.label,
                (r) => r.id,
            ).map((r) => r.id),
        ).toEqual(['a', 'b', 'c']);
    });
});
