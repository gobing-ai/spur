import { describe, expect, test } from 'bun:test';
import type { ExternalJobRecord } from '@gobing-ai/spur-contracts';
import { applyCliMigrations, RunDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { ExternalJobStore } from '../../src/workflow/external-job-store';
import { projectExternalJobs } from '../../src/workflow/progress-projection';

const SUBMITTED = '2026-01-01T00:00:00.000Z';

/** A record with the fields the view projects. */
function record(overrides: Partial<ExternalJobRecord> = {}): ExternalJobRecord {
    return {
        node: 'render',
        id: 'job',
        attempt: 1,
        provider: 'replicate',
        jobId: 'j-1',
        key: 'run_1:render:job',
        submittedAt: SUBMITTED,
        state: 'running',
        progress: 0.4,
        message: 'rendering',
        lastPolledAt: null,
        terminalAt: null,
        cancel: null,
        commandTimeoutMs: 60_000,
        ...overrides,
    };
}

describe('projectExternalJobs (D93 R3)', () => {
    test('projects a waiting job with elapsed measured from submittedAt to now', () => {
        const now = Date.parse(SUBMITTED) + 30_000;
        const views = projectExternalJobs({ externalJobs: { 'render:job': record() } }, now);
        expect(views).toEqual([
            {
                key: 'render:job',
                node: 'render',
                provider: 'replicate',
                jobId: 'j-1',
                state: 'running',
                progress: 0.4,
                message: 'rendering',
                submittedAt: SUBMITTED,
                elapsedMs: 30_000,
            },
        ]);
    });

    test('a settled job stops counting up at terminalAt', () => {
        const terminalAt = new Date(Date.parse(SUBMITTED) + 12_000).toISOString();
        const views = projectExternalJobs(
            { externalJobs: { 'render:job': record({ state: 'succeeded', terminalAt }) } },
            Date.parse(SUBMITTED) + 3_600_000,
        );
        expect(views[0]?.elapsedMs).toBe(12_000);
    });

    test('an unparsable submittedAt yields zero instead of NaN', () => {
        const views = projectExternalJobs({ externalJobs: { 'render:job': record({ submittedAt: 'not-a-date' }) } }, 5);
        expect(views[0]?.elapsedMs).toBe(0);
    });

    test('a run with no jobs projects an empty list', () => {
        expect(projectExternalJobs(undefined, 0)).toEqual([]);
        expect(projectExternalJobs({ externalJobs: {} }, 0)).toEqual([]);
    });

    test('a real run row round-trips through the store into the view', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(db);
        try {
            const run = await new RunDao(db).open({});
            await new ExternalJobStore(async () => db).put(run.id, record());
            const row = await new RunDao(db).findById(run.id);
            const views = projectExternalJobs(JSON.parse(row?.metadataJson ?? '{}'), Date.parse(SUBMITTED));
            expect(views).toHaveLength(1);
            expect(views[0]?.key).toBe('render:job');
        } finally {
            db.close();
        }
    });
});
