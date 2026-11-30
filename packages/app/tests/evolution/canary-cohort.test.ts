import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { measureCanaryCohort, TRIPWIRE_EVENT_NAME } from '../../src/evolution/canary-cohort';

/**
 * Canary cohort measurement (feature I623 R4).
 *
 * The numbers this returns decide whether a promotion is rolled back, so the failure modes are:
 *   - counting runs that started before the promotion
 *   - reporting a rate the cohort cannot support (0 instead of null)
 *   - an empty cohort producing a tripwire rate rather than null
 */
describe('measureCanaryCohort (I623 R4)', () => {
    test('counts only terminal runs started after the promotion, with null rates on an empty cohort', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        const dir = mkdtempSync(join(tmpdir(), 'rsi-cohort-'));
        try {
            await adapter.queryAll(
                `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json)
                 VALUES ('before','task-pipeline','done','2026-11-28T23:00:00.000Z','2026-11-28T23:10:00.000Z','{}')`,
            );
            for (const [id, status] of [
                ['after-1', 'done'],
                ['after-2', 'failed'],
                ['running', 'running'],
            ] as const) {
                await adapter.queryAll(
                    `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json)
                     VALUES ('${id}','task-pipeline','${status}','2026-11-29T01:00:00.000Z','2026-11-29T01:05:00.000Z','{}')`,
                );
            }
            await adapter.queryAll(
                `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json)
                 VALUES ('after-dry','task-pipeline','done','2026-11-29T01:30:00.000Z','2026-11-29T01:35:00.000Z','{"dryRun":true}')`,
            );
            await adapter.queryAll(
                `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json)
                 VALUES ('after-cutoff','task-pipeline','done','2026-11-29T03:00:00.000Z','2026-11-29T03:05:00.000Z','{}')`,
            );
            const cohort = await measureCanaryCohort({
                db: adapter,
                projectRoot: dir,
                sinceIso: '2026-11-29T00:00:00.000Z',
                untilIso: '2026-11-29T02:00:00.000Z',
                countTripwireRuns: async (runIds) => {
                    expect([...runIds].sort()).toEqual(['after-1', 'after-2']);
                    return 1;
                },
            });
            expect(cohort.runs).toBe(2);
            // No task links in this fixture: the verified rate is unmeasured, not zero.
            expect(cohort.verifiedRate).toBeNull();
            expect(cohort.tripwireRate).toBe(0.5);
            expect(TRIPWIRE_EVENT_NAME).toBe('workflow.tripwire.fired');
        } finally {
            await adapter.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('reads tripwire events directly from the ledger and ignores malformed dry metadata', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        const dir = mkdtempSync(join(tmpdir(), 'rsi-cohort-ledger-'));
        try {
            for (const [id, metadata] of [
                ['after-1', '{}'],
                ['after-2', '{}'],
                ['malformed-dry', '{not-json'],
            ] as const) {
                await adapter.queryAll(
                    `INSERT INTO runs (id, workflow_name, status, started_at, completed_at, metadata_json)
                     VALUES ('${id}','task-pipeline','done','2026-11-29T01:00:00.000Z','2026-11-29T01:05:00.000Z','${metadata}')`,
                );
            }
            for (const runId of ['after-1', 'after-2']) {
                await adapter.queryAll(
                    `INSERT INTO system_events (id, event_name, occurred_at, payload_json, run_id)
                     VALUES ('${runId}-event','workflow.tripwire.fired','2026-11-29T01:06:00.000Z','{}','${runId}')`,
                );
            }
            const cohort = await measureCanaryCohort({
                db: adapter,
                projectRoot: dir,
                sinceIso: '2026-11-29T00:00:00.000Z',
            });
            expect(cohort).toEqual({ runs: 3, verifiedRate: null, tripwireRate: 2 / 3 });
        } finally {
            await adapter.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('an empty cohort reports a null tripwire rate', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        await applyCliMigrations(adapter);
        const dir = mkdtempSync(join(tmpdir(), 'rsi-cohort-empty-'));
        try {
            const cohort = await measureCanaryCohort({
                db: adapter,
                projectRoot: dir,
                sinceIso: '2026-11-29T00:00:00.000Z',
                countTripwireRuns: async () => 0,
            });
            expect(cohort).toEqual({ runs: 0, verifiedRate: null, tripwireRate: null });
        } finally {
            await adapter.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
