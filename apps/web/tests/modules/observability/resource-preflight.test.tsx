import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import type { WorkflowProgressProjectionDto } from '@gobing-ai/spur-contracts';
import { cleanup, render } from '@testing-library/react';
import { RunDetailBody, type RunDetailState, type TraceRunEntry } from '../../../src/modules/observability/TraceTab';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

registerHappyDom();
afterEach(cleanup);
afterAll(teardownHappyDom);

const run: TraceRunEntry = {
    id: 'run-preflight',
    workflowName: 'verify-standalone',
    status: 'paused',
    mode: 'state-machine',
    agent: null,
    startedAt: '2026-08-19T00:00:00.000Z',
    completedAt: null,
};

function projection(
    resourcePreflight?: WorkflowProgressProjectionDto['resourcePreflight'],
): WorkflowProgressProjectionDto {
    return {
        schemaVersion: 1,
        runId: run.id,
        workflow: 'verify-standalone',
        status: 'running',
        definitionDigest: null,
        currentState: 'verify',
        states: [],
        transitions: [],
        artifacts: [],
        nextTransitions: [],
        diagnostics: [],
        ...(resourcePreflight === undefined ? {} : { resourcePreflight }),
        projectedAt: '2026-08-19T00:01:00.000Z',
    } as WorkflowProgressProjectionDto;
}

function detail(p: WorkflowProgressProjectionDto): RunDetailState {
    return {
        projection: p,
        actions: [],
        recordOutcome: null,
        recordStatus: 'missing',
        error: null,
        loading: false,
    };
}

const waitingView = {
    status: 'waiting' as const,
    state: 'verify',
    generation: 1,
    reason: 'host pressure above limit',
    maxLevel: 1 as const,
    probes: 2,
    maxProbes: 8,
    startedAt: '2026-08-19T00:00:00.000Z',
    deadlineAt: '2026-08-19T00:02:00.000Z',
    dueAt: '2026-08-19T00:00:20.000Z',
    nextAction: 'wait for host pressure to recover (spur workflow trace --view progress)',
    observations: [
        {
            n: 1,
            observedAt: '2026-08-19T00:00:00.000Z',
            level: 2 as const,
            reason: 'pressure-exceeded',
            nextProbeAt: '2026-08-19T00:00:05.000Z',
            deadlineAt: '2026-08-19T00:02:00.000Z',
            nextAction: 'wait for host pressure to recover (spur workflow trace --view progress)',
        },
        {
            n: 2,
            observedAt: '2026-08-19T00:00:05.000Z',
            level: null,
            reason: 'probe-unavailable',
            nextProbeAt: '2026-08-19T00:00:20.000Z',
            deadlineAt: '2026-08-19T00:02:00.000Z',
            nextAction: 'wait for host pressure to recover (spur workflow trace --view progress)',
        },
    ],
};

describe('TraceTab resource-preflight view (1765 R2)', () => {
    test('RunDetailBody renders the same stage, reason, limit, probes, times and action as trace JSON', () => {
        const view = render(
            <RunDetailBody run={run} detail={detail(projection(waitingView))} wbs={null} taskStatus={null} />,
        );
        const block = view.container.querySelector('[data-resource-preflight="waiting"]');
        expect(block).toBeTruthy();
        const text = block?.textContent ?? '';
        expect(text).toContain('verify');
        expect(text).toContain('waiting');
        expect(text).toContain('limit 1');
        expect(text).toContain('probes 2/8');
        expect(text).toContain('host pressure above limit');
        expect(text).toContain('2026-08-19T00:00:20.000Z');
        expect(text).toContain('2026-08-19T00:02:00.000Z');
        expect(text).toContain('pressure-exceeded');
        expect(text).toContain('unavailable');
        expect(view.container.querySelector('[data-resource-preflight-action]')?.textContent).toContain(
            'wait for host',
        );
    });

    test('a run without the option renders no preflight block (legacy payload)', () => {
        const view = render(<RunDetailBody run={run} detail={detail(projection())} wbs={null} taskStatus={null} />);
        expect(view.container.querySelector('[data-resource-preflight]')).toBeNull();
    });
});
