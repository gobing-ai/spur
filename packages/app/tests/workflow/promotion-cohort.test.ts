import { expect, test } from 'bun:test';
import { applyCliMigrations } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { collectParetoEvidence } from '../../src/workflow/promotion-evaluation';

// Failure modes: a boundary run leaks into both populations, or runIds filters only runtime metrics.
test('promotion runtime and verified metrics use the same disjoint run populations', async () => {
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    try {
        for (const [id, wbs, start] of [
            ['before', '9501', '2026-08-20T00:00:00.000Z'],
            ['boundary', '9502', '2026-08-20T00:30:00.000Z'],
            ['after', '9503', '2026-08-20T01:00:00.000Z'],
        ]) {
            db.run(
                "INSERT INTO runs (id, workflow_name, mode, status, started_at, completed_at, metadata_json) VALUES (?, 'task-pipeline', 'auto', 'done', ?, ?, '{}')",
                id,
                start,
                start,
            );
            db.run(
                "INSERT INTO task_run_links (id, wbs, run_id, kind, created_at) VALUES (?, ?, ?, 'pipeline', ?)",
                `link-${id}`,
                wbs,
                id,
                start,
            );
        }
        for (const runIds of [undefined, ['before', 'after']]) {
            const result = await collectParetoEvidence({
                db,
                projectRoot: process.cwd(),
                candidate: {
                    id: 'proof',
                    canonical: 'task-pipeline',
                    deadline: '2026-12-24',
                    createdAt: '2026-08-20',
                    rationale: 'cohort isolation proof',
                    verdict: null,
                    delta: { agentRunCount: 1 },
                    measurement: { workflow: 'task-pipeline', cutoverAt: '2026-08-20T00:30:00.000Z', runIds },
                },
                nowIso: '2026-08-21T00:00:00.000Z',
                ruleErrors: 0,
            });
            expect(result.baseline.linkedTasks).toBe(result.baseline.runs);
            expect(result.candidate.linkedTasks).toBe(result.candidate.runs);
            expect(result.baseline.runs).toBe(1);
            expect(result.candidate.runs).toBe(runIds === undefined ? 2 : 1);
        }
    } finally {
        db.close();
    }
});
