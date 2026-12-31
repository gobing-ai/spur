import { describe, expect, test } from 'bun:test';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import { WORKFLOW_ENGINE_SCHEMA_SQL } from '@gobing-ai/ts-dual-workflow-engine';
import { HISTORY_IMPORT_SCHEMA_SQL } from '@gobing-ai/ts-llm-jsonl-importer';
import { RULE_ENGINE_SCHEMA_SQL } from '@gobing-ai/ts-rule-engine';
import { applyCliMigrations, collectFailureClusters, normalizeFailureSignature } from '../../src/index';

const SINCE = '2026-12-17T00:00:00.000Z';
const UNTIL = '2026-12-17T23:59:59.999Z';
const IN = '2026-12-17T12:00:00.000Z';

async function freshDb(withEngine = true): Promise<DbAdapter> {
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    if (withEngine) {
        for (const sql of [WORKFLOW_ENGINE_SCHEMA_SQL, HISTORY_IMPORT_SCHEMA_SQL, RULE_ENGINE_SCHEMA_SQL]) {
            for (const stmt of sql.split(';')) {
                if (stmt.trim() === '') continue;
                try {
                    await db.run(stmt);
                } catch {
                    // best-effort engine schema: some statements are idempotent duplicates
                }
            }
        }
    }
    return db;
}

async function seedRun(
    db: DbAdapter,
    id: string,
    status: string,
    completedAt: number | string | null,
    metadataJson = '{}',
) {
    await db.run(
        'INSERT INTO runs (id, workflow_name, mode, status, started_at, completed_at, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id,
        'task-pipeline',
        'state-machine',
        status,
        1765970000000,
        completedAt,
        metadataJson,
        1765970000000,
        1765970000000,
    );
}

async function seedLink(db: DbAdapter, id: string, runId: string, kind = 'run') {
    await db.run(
        'INSERT INTO task_run_links (id, wbs, run_id, kind, created_at) VALUES (?, ?, ?, ?, ?)',
        id,
        '1622',
        runId,
        kind,
        1765970000000,
    );
}

async function seedAction(
    db: DbAdapter,
    id: string,
    runId: string,
    opts: { status: string; ok: number; resultJson?: string; node?: string },
) {
    await db.run(
        'INSERT INTO action_runs (id, run_id, node, kind, status, duration_ms, ok, result_json, started_at, completed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id,
        runId,
        opts.node ?? 'gate',
        'command.gate',
        opts.status,
        10,
        opts.ok,
        opts.resultJson ?? '{}',
        IN,
        IN,
        1765970000000,
        1765970000000,
    );
}

async function seedRuleEval(
    db: DbAdapter,
    evalId: string,
    runId: string,
    ruleId: string,
    status: string,
    error: string | null,
) {
    await db.run(
        'INSERT INTO rule_eval_runs (id, run_id, rule_id, severity, evaluator, status, finding_count, fix_count, duration_ms, error, findings_json, fixes_json, started_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        evalId,
        runId,
        ruleId,
        'error',
        'native',
        status,
        0,
        0,
        5,
        error,
        '[]',
        '[]',
        IN,
        IN,
        IN,
    );
}

async function seedRuleRun(db: DbAdapter, id: string) {
    await db.run(
        'INSERT INTO rule_runs (id, preset, source_kind, source_value, status, rule_count, finding_count, fix_count, applied_fix_count, fail_on, stop_on_first, fix_mode, dry_run, started_at, completed_at, duration_ms, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id,
        'recommended-pre-check',
        'cli',
        'spur rule run',
        'failed',
        1,
        0,
        0,
        0,
        'warning',
        false,
        false,
        false,
        IN,
        IN,
        5,
        '{}',
        IN,
        IN,
    );
}

async function seedToolCall(
    db: DbAdapter,
    hash: string,
    opts: { status: string; tool?: string; effective?: string | null; error?: string | null; ts?: number | string },
) {
    await db.run(
        'INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq, role, record_type, disposition, provenance, imported_at, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        `m-${hash}`,
        'codex',
        's.jsonl',
        1,
        'sess-1',
        1,
        'assistant',
        'assistant',
        'ok',
        'import',
        IN,
        opts.ts ?? IN,
    );
    await db.run(
        'INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line, session_id, seq, tool_name, call_id, args_digest, args_raw, status, started_at, duration_ms, result_bytes, error_text, imported_at, effective_tool_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        hash,
        `m-${hash}`,
        'codex',
        's.jsonl',
        1,
        'sess-1',
        1,
        opts.tool ?? 'Bash',
        'call-1',
        'digest',
        '{}',
        opts.status,
        IN,
        10,
        5,
        opts.error ?? null,
        IN,
        opts.effective ?? null,
    );
}

describe('collectFailureClusters (1622 R1/R2)', () => {
    test('invalid, over-long or narrowed windows omit the fold with a typed warning', async () => {
        const db = await freshDb();
        expect(await collectFailureClusters(db, { since: null, until: UNTIL })).toEqual({
            failureClusters: [],
            warnings: ['window-invalid'],
            truncated: false,
        });
        expect(await collectFailureClusters(db, { since: '2026-11-01T00:00:00.000Z', until: UNTIL })).toEqual({
            failureClusters: [],
            warnings: ['window-exceeds-31d'],
            truncated: false,
        });
        expect(await collectFailureClusters(db, { since: SINCE, until: UNTIL, narrowed: true })).toEqual({
            failureClusters: [],
            warnings: ['omitted-narrowed-selector'],
            truncated: false,
        });
    });

    test('workflow-run failures fold by workflow + link kind with the failing runs and contrastive passes', async () => {
        const db = await freshDb();
        const inMs = Date.parse(IN);
        await seedRun(db, 'run-1', 'failed', inMs);
        await seedRun(db, 'run-2', 'failed', inMs + 1000);
        await seedRun(db, 'run-3', 'done', inMs + 2000);
        await seedRun(db, 'run-outside', 'failed', Date.parse('2026-12-16T12:00:00.000Z'));
        for (const [i, runId] of ['run-1', 'run-2', 'run-3', 'run-outside'].entries()) {
            await seedLink(db, `l-${i}`, runId, 'run');
        }
        // A second link row for the same run + kind dedupes to one event.
        await seedLink(db, 'l-dup', 'run-1', 'run');

        const result = await collectFailureClusters(db, { since: SINCE, until: UNTIL });
        expect(result.warnings).toEqual([]);
        const cluster = result.failureClusters[0];
        expect(cluster?.category).toBe('workflow');
        expect(cluster?.ownerSurface).toBe('task-pipeline');
        expect(cluster?.toolOrStage).toBe('run');
        expect(cluster?.count).toBe(2);
        expect(cluster?.failingRunIds).toEqual(['run-1', 'run-2']);
        expect(cluster?.passingRunIds).toEqual(['run-3']);
        expect(cluster?.failureRefs).toEqual([
            { kind: 'workflow-run', id: 'run-1' },
            { kind: 'workflow-run', id: 'run-2' },
        ]);
        expect(cluster?.passingRefs).toEqual([{ kind: 'workflow-run', id: 'run-3' }]);
        expect(cluster?.key).toMatch(/^workflow:task-pipeline:run:[a-f0-9]{10}$/);
        expect(cluster?.firstSeen).toBe(new Date(inMs).toISOString());
        expect(cluster?.truncated).toBe(false);
    });

    test('failed runs carry their recorded reason, redacted and bounded, without changing the grouping (1725)', async () => {
        const db = await freshDb();
        const at = Date.parse(IN);
        const reasons = {
            'run-1': JSON.stringify({ failureReason: 'agent exited with code 3' }),
            'run-2': JSON.stringify({ failureReason: `token=hunter2hunter2 ${'x'.repeat(2000)}` }),
            'run-3': '{}',
            'run-4': 'not json',
        };
        for (const [id, metadata] of Object.entries(reasons)) {
            await seedRun(db, id, 'failed', at, metadata);
            await seedLink(db, `l-${id}`, id);
        }

        const result = await collectFailureClusters(db, { since: SINCE, until: UNTIL }, { maxRefs: 4 });
        expect(result.warnings).toEqual([]);
        expect(result.failureClusters).toHaveLength(1);
        const refs = result.failureClusters[0]?.failureRefs ?? [];
        expect(refs[0]).toEqual({ kind: 'workflow-run', id: 'run-1', reason: 'agent exited with code 3' });
        expect(refs[1]?.reason).toContain('[REDACTED]');
        expect(refs[1]?.reason).not.toContain('hunter2');
        expect(refs[1]?.reason?.length).toBeLessThanOrEqual(301);
        expect(refs[2]).toEqual({ kind: 'workflow-run', id: 'run-3' });
        expect(refs[3]).toEqual({ kind: 'workflow-run', id: 'run-4' });
        db.close();
    });

    test('action-run failures group by stage and count only definite outcomes, never pending rows', async () => {
        const db = await freshDb();
        await seedRun(db, 'run-1', 'failed', Date.parse(IN));
        await seedLink(db, 'l-1', 'run-1');
        await seedRun(db, 'run-2', 'done', Date.parse(IN) + 500);
        await seedLink(db, 'l-2', 'run-2');
        await seedAction(db, 'a-1', 'run-1', {
            status: 'failed',
            ok: 0,
            resultJson: '{"error":"quality gate lock 12345 timeout"}',
        });
        await seedAction(db, 'a-2', 'run-1', {
            status: 'failed',
            ok: 0,
            resultJson: '{"error":"quality gate lock 99999 timeout"}',
        });
        await seedAction(db, 'a-3', 'run-2', { status: 'done', ok: 1 });
        await seedAction(db, 'a-4', 'run-2', { status: 'paused', ok: -1 });

        const result = await collectFailureClusters(db, { since: SINCE, until: UNTIL });
        const actionCluster = result.failureClusters.find((c) => c.toolOrStage === 'gate:command.gate');
        expect(actionCluster?.count).toBe(2);
        // Volatile numbers collapse to the same normalized signature.
        expect(actionCluster?.errorSignature).toBe('quality gate lock <n> timeout');
        expect(actionCluster?.failingRunIds).toEqual(['run-1']);
        expect(actionCluster?.passingRunIds).toEqual(['run-2']);
    });

    test('native rule failures use typed rule-run refs and never masquerade as workflow runs', async () => {
        const db = await freshDb();
        await seedRuleRun(db, 'rr-1');
        await seedRuleRun(db, 'rr-2');
        await seedRuleEval(db, 'e-1', 'rr-1', 'sp-runtime-path', 'failed', 'no-console-output rule failed');
        await seedRuleEval(db, 'e-2', 'rr-1', 'sp-runtime-path', 'failed', 'no-console-output rule failed');
        await seedRuleEval(db, 'e-3', 'rr-2', 'sp-runtime-path', 'done', null);

        const result = await collectFailureClusters(db, { since: SINCE, until: UNTIL });
        const ruleCluster = result.failureClusters.find((c) => c.category === 'rule');
        expect(ruleCluster?.ownerSurface).toBe('sp-runtime-path');
        expect(ruleCluster?.count).toBe(2);
        expect(ruleCluster?.failureRefs).toEqual([{ kind: 'rule-run', id: 'rr-1' }]);
        expect(ruleCluster?.passingRefs).toEqual([{ kind: 'rule-run', id: 'rr-2' }]);
        expect(ruleCluster?.failingRunIds).toEqual([]);
        expect(ruleCluster?.key).toMatch(/^rule:sp-runtime-path:native:[a-f0-9]{10}$/);
    });

    test('tool-call failures fold by effective tool name with typed tool-call refs', async () => {
        const db = await freshDb();
        await seedToolCall(db, 'tc-1', { status: 'error', tool: 'bash', effective: 'Bash', error: 'command exited 1' });
        await seedToolCall(db, 'tc-2', {
            status: 'failed',
            tool: 'bash',
            effective: 'Bash',
            error: 'command exited 2',
        });
        await seedToolCall(db, 'tc-3', { status: 'ok', tool: 'bash', effective: 'Bash' });

        const result = await collectFailureClusters(db, { since: SINCE, until: UNTIL });
        const toolCluster = result.failureClusters.find((c) => c.category === 'telemetry');
        expect(toolCluster?.ownerSurface).toBe('Bash');
        expect(toolCluster?.count).toBe(2);
        expect(toolCluster?.failureRefs).toEqual([
            { kind: 'tool-call', id: 'tc-1' },
            { kind: 'tool-call', id: 'tc-2' },
        ]);
        expect(toolCluster?.passingRefs).toEqual([{ kind: 'tool-call', id: 'tc-3' }]);
    });

    test('a single failure event stays below the min-events threshold and caps truncate with a warning', async () => {
        const db = await freshDb();
        await seedRun(db, 'run-1', 'failed', Date.parse(IN));
        await seedLink(db, 'l-1', 'run-1');
        expect((await collectFailureClusters(db, { since: SINCE, until: UNTIL })).failureClusters).toEqual([]);

        await seedRun(db, 'run-2', 'failed', Date.parse(IN) + 10);
        await seedLink(db, 'l-2', 'run-2');
        await seedRun(db, 'run-3', 'failed', Date.parse(IN) + 20);
        await seedLink(db, 'l-3', 'run-3');
        const capped = await collectFailureClusters(db, { since: SINCE, until: UNTIL }, { maxPerProducer: 2 });
        expect(capped.truncated).toBe(true);
        expect(capped.warnings).toContain('producer-truncated:runs');
        expect(capped.warnings).toContain('producer-coverage:runs:cap=2:matchedAtLeast=3');
        const exact = await collectFailureClusters(db, { since: SINCE, until: UNTIL }, { maxPerProducer: 3 });
        expect(exact.warnings.some((w) => w.startsWith('producer-coverage:runs:'))).toBe(false);
        expect(capped.failureClusters[0]?.truncated).toBe(true);
    });

    test('duplicate links cannot hide a capped daily failure cluster', async () => {
        const db = await freshDb();
        for (const id of ['r1', 'r2', 'r3']) await seedRun(db, id, 'failed', Date.parse(IN));
        await seedLink(db, 'l1', 'r1');
        await seedLink(db, 'l2', 'r1');
        await seedLink(db, 'l3', 'r2');
        await seedLink(db, 'l4', 'r3');
        const result = await collectFailureClusters(db, { since: SINCE, until: UNTIL }, { maxPerProducer: 2 });
        expect(result.warnings).toContain('producer-truncated:runs');
        expect(result.failureClusters[0]?.failingRunIds).toEqual(['r1', 'r2']);
    });

    test('clusters order count DESC then key ASC and the top cap marks truncation', async () => {
        const db = await freshDb();
        const inMs = Date.parse(IN);
        for (const [index, runId] of ['r1', 'r2', 'r3'].entries()) {
            await seedRun(db, runId, 'failed', inMs + index);
            await seedLink(db, `l-${runId}`, runId);
        }
        // Two rule clusters with different counts.
        await seedRuleRun(db, 'rr-a');
        await seedRuleRun(db, 'rr-b');
        await seedRuleEval(db, 'ea1', 'rr-a', 'rule-alpha', 'failed', 'alpha failed');
        await seedRuleEval(db, 'ea2', 'rr-a', 'rule-alpha', 'failed', 'alpha failed');
        await seedRuleEval(db, 'eb1', 'rr-b', 'rule-beta', 'failed', 'beta failed');
        await seedRuleEval(db, 'eb2', 'rr-b', 'rule-beta', 'failed', 'beta failed');
        await seedRuleEval(db, 'eb3', 'rr-b', 'rule-beta', 'failed', 'beta failed');

        const all = await collectFailureClusters(db, { since: SINCE, until: UNTIL });
        expect(all.failureClusters.map((c) => c.ownerSurface)).toEqual(['rule-beta', 'task-pipeline', 'rule-alpha']);
        expect(all.truncated).toBe(false);

        const top = await collectFailureClusters(db, { since: SINCE, until: UNTIL }, { maxClusters: 1 });
        expect(top.failureClusters).toHaveLength(1);
        expect(top.truncated).toBe(true);
    });

    test('missing source tables degrade to an empty fold with typed warnings, never a throw', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        const result = await collectFailureClusters(db, { since: SINCE, until: UNTIL });
        expect(result.failureClusters).toEqual([]);
        expect(result.warnings).toContain('missing-source:runs');
        expect(result.warnings).toContain('missing-source:actions');
        expect(result.warnings).toContain('missing-source:rules');
        expect(result.warnings).toContain('missing-source:tools');
    });

    test('normalizeFailureSignature collapses volatile ids and bounds the label', () => {
        expect(normalizeFailureSignature('Timeout after 3000ms for run abcdef123456\nstack line')).toBe(
            'Timeout after <n>ms for run <id>',
        );
        expect(normalizeFailureSignature('request failed: token=private-value')).not.toContain('private-value');
        expect(normalizeFailureSignature('   ')).toBe('unspecified-failure');
        expect(normalizeFailureSignature('word '.repeat(200)).length).toBe(120);
    });
});
