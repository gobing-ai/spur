import { describe, expect, test } from 'bun:test';
import {
    JOB_CONTRACT_SCHEMA,
    jobCancelResultSchema,
    jobStateSchema,
    jobStatusResultSchema,
    jobSubmitResultSchema,
} from '../src/external-jobs';
import { externalJobViewSchema } from '../src/runs';

describe('external job contract (spur.job/v1)', () => {
    test('accepts a submit answer with and without the version literal', () => {
        expect(jobSubmitResultSchema.parse({ jobId: 'j-1' }).jobId).toBe('j-1');
        expect(
            jobSubmitResultSchema.parse({ schema: JOB_CONTRACT_SCHEMA, jobId: 'j-1', provider: 'replicate' }),
        ).toEqual({ schema: JOB_CONTRACT_SCHEMA, jobId: 'j-1', provider: 'replicate' });
        expect(jobSubmitResultSchema.safeParse({ jobId: '' }).success).toBe(false);
        expect(jobSubmitResultSchema.safeParse({ provider: 'x' }).success).toBe(false);
    });

    test('accepts a running status answer with progress and a succeeded one with outputs', () => {
        expect(jobStatusResultSchema.parse({ state: 'running', progress: 0.4 })).toEqual({
            state: 'running',
            progress: 0.4,
        });
        expect(
            jobStatusResultSchema.parse({ state: 'succeeded', outputs: { path: 'out.mp4' }, message: 'ok' }),
        ).toEqual({ state: 'succeeded', outputs: { path: 'out.mp4' }, message: 'ok' });
    });

    test('terminal states are exactly succeeded and failed, and an unknown state is rejected with its path', () => {
        expect(jobStateSchema.options).toEqual(['pending', 'running', 'succeeded', 'failed']);
        const rejected = jobStatusResultSchema.safeParse({ state: 'done' });
        expect(rejected.success).toBe(false);
        if (!rejected.success) expect(rejected.error.issues[0]?.path).toEqual(['state']);
        expect(jobStatusResultSchema.parse({ state: 'failed', error: 'quota exceeded' }).error).toBe('quota exceeded');
    });

    test('rejects out-of-range progress and non-string outputs', () => {
        expect(jobStatusResultSchema.safeParse({ state: 'running', progress: 1.4 }).success).toBe(false);
        expect(jobStatusResultSchema.safeParse({ state: 'running', progress: -0.1 }).success).toBe(false);
        expect(jobStatusResultSchema.safeParse({ state: 'succeeded', outputs: { path: 1 } }).success).toBe(false);
    });

    test('a cancel answer carries a boolean and an optional message', () => {
        expect(jobCancelResultSchema.parse({ cancelled: true })).toEqual({ cancelled: true });
        expect(jobCancelResultSchema.parse({ cancelled: false, message: 'no cancel verb' }).message).toBe(
            'no cancel verb',
        );
        expect(jobCancelResultSchema.safeParse({ cancelled: 'yes' }).success).toBe(false);
    });
});

describe('external job view (D93 R3)', () => {
    test('projects a waiting job with a nullable provider, progress and message', () => {
        const view = {
            key: 'render:job',
            node: 'render',
            provider: null,
            jobId: 'j-1',
            state: 'running' as const,
            progress: 0.25,
            message: null,
            submittedAt: new Date(0).toISOString(),
            elapsedMs: 1_500,
        };
        expect(externalJobViewSchema.parse(view)).toEqual(view);
    });

    test('rejects an unknown job state and a non-numeric elapsed', () => {
        const base = {
            key: 'render:job',
            node: 'render',
            provider: 'replicate',
            jobId: 'j-1',
            state: 'succeeded',
            progress: null,
            message: null,
            submittedAt: new Date(0).toISOString(),
            elapsedMs: 10,
        };
        expect(externalJobViewSchema.safeParse({ ...base, state: 'done' }).success).toBe(false);
        expect(externalJobViewSchema.safeParse({ ...base, elapsedMs: 'fast' }).success).toBe(false);
    });
});
