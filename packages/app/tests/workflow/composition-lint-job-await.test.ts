import { describe, expect, test } from 'bun:test';
import type { WorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import {
    collectJobAwaitViolations,
    collectUndeclaredShellVarViolations,
    JOB_AWAIT_KIND,
} from '../../src/workflow/composition-lint';

/** A state-machine def with one state carrying the given actions. */
function sm(actions: object[], resumeRerun = true): WorkflowDef {
    return {
        kind: 'state-machine',
        states: [{ id: 'render', resumeRerun, onEnter: actions }],
        transitions: [],
        vars: {},
    } as unknown as WorkflowDef;
}

/** A transition-flow def with one node carrying the given action. */
function flow(action: object, resumeRerun = true): WorkflowDef {
    return {
        kind: 'transition-flow',
        nodes: [{ id: 'render', resumeRerun, action }],
        edges: [],
    } as unknown as WorkflowDef;
}

/** A job.await action with the minimum valid option set. */
function jobAwait(options: Record<string, unknown> = {}): object {
    return {
        kind: JOB_AWAIT_KIND,
        options: {
            submit: ['kk', 'job', 'submit', 'image-gen'],
            status: ['kk', 'job', 'status', 'image-gen', '{jobId}'],
            deadlineMs: 3_600_000,
            ...options,
        },
    };
}

describe('collectJobAwaitViolations (D93 R4, ADR-154)', () => {
    test('accepts a complete job.await on a resumable node', () => {
        expect(collectJobAwaitViolations(sm([jobAwait()]))).toEqual([]);
        expect(collectJobAwaitViolations(flow(jobAwait()))).toEqual([]);
        expect(collectJobAwaitViolations(sm([jobAwait({ cancel: ['kk', 'job', 'cancel', '{jobId}'] })]))).toEqual([]);
    });

    test('requires submit, status and an explicit deadlineMs', () => {
        const violations = collectJobAwaitViolations(
            sm([{ kind: JOB_AWAIT_KIND, options: { status: ['kk', 'job', 'status', '{jobId}'] } }]),
        );
        expect(violations).toHaveLength(2);
        expect(violations[0]).toContain('submit');
        expect(violations[1]).toContain('deadlineMs');
    });

    test('requires a {jobId} token in the status and cancel argv', () => {
        const status = collectJobAwaitViolations(sm([jobAwait({ status: ['kk', 'job', 'status'] })]));
        expect(status).toHaveLength(1);
        expect(status[0]).toContain('{jobId}');

        const cancel = collectJobAwaitViolations(sm([jobAwait({ cancel: ['kk', 'job', 'cancel', 'image-gen'] })]));
        expect(cancel).toHaveLength(1);
        expect(cancel[0]).toContain('cancel');
    });

    test('rejects a duplicate id on one node', () => {
        const violations = collectJobAwaitViolations(
            sm([jobAwait({ id: 'render-image' }), jobAwait({ id: 'render-image' })]),
        );
        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('declared twice');
    });

    test('rejects a host node without resumeRerun', () => {
        const violations = collectJobAwaitViolations(sm([jobAwait()], false));
        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('resumeRerun: true');

        const flowViolations = collectJobAwaitViolations(flow(jobAwait(), false));
        expect(flowViolations).toHaveLength(1);
        expect(flowViolations[0]).toContain('resumeRerun: true');
    });

    test('leaves workflows without job.await untouched', () => {
        expect(collectJobAwaitViolations(sm([{ kind: 'shell', options: { command: 'true' } }], false))).toEqual([]);
    });
});

describe('job.await outputs are declared run vars for the shell-var check (0674 R5)', () => {
    const consume = { kind: 'shell', options: { command: 'printf %s "$video" > out.txt' } };

    test('a shell action may read a var a job.await binds through outputs', () => {
        expect(collectUndeclaredShellVarViolations(sm([jobAwait({ outputs: { video: 'path' } }), consume]))).toEqual(
            [],
        );
    });

    test('a var no job.await output binds is still rejected', () => {
        const violations = collectUndeclaredShellVarViolations(sm([jobAwait({ outputs: { other: 'path' } }), consume]));
        expect(violations).toHaveLength(1);
        expect(violations[0]).toContain('$video');
    });
});
