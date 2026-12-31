import { describe, expect, spyOn, test } from 'bun:test';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readlinkSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    ArtifactDao,
    type ArtifactSelector,
    createMigratedDb,
    type DbAdapter,
    emptyAttributionSummary,
    type HistoryArtifact,
    historyBoardHistoryVersion,
    historyBoardRollupsFresh,
    RunSessionDao,
    semanticArtifactDigest,
} from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { resolvePaths } from '../../src/services/history-anatomy';
import {
    assertPiImporterSafe,
    DEFAULT_SOURCE_TIMEOUT_MS,
    HistoryService,
    type HistoryServiceContext,
    MIN_SAFE_PI_BASH_IMPORTER_VERSION,
    parseImporterVersion,
    readHistoryHealth,
    UnsafeHistoryImporterError,
    writeArtifact,
} from '../../src/services/history-service';
import { WorkflowAppService } from '../../src/services/workflow-service';

/** An empty directory so incremental scans find no real on-disk history (hermetic). */
function emptyRoot(): string {
    return mkdtempSync(join(tmpdir(), 'spur-hist-empty-'));
}

function makeCtx() {
    let db: DbAdapter | undefined;
    return {
        getDb: async () => {
            if (db === undefined) db = await createMigratedDb({ url: ':memory:' });
            return db;
        },
    };
}

const ALL: ArtifactSelector = {
    since: null,
    until: null,
    sources: null,
    sessionId: null,
    runId: null,
    taskWbs: null,
};

interface Msg {
    record_hash: string;
    session_id: string;
    seq: number;
    ts: string;
    model: string | null;
    role?: string;
    input?: number | null;
    output?: number | null;
    cost?: number | null;
    disposition?: string;
    record_type?: string;
    provenance?: string;
    duration_ms?: number | null;
    source?: string;
}

async function insertMessage(db: DbAdapter, m: Msg): Promise<void> {
    await db.run(
        `INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq,
             role, record_type, disposition, ts, model, input_tokens, output_tokens, cost_usd,
             provenance, duration_ms, imported_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        m.record_hash,
        m.source ?? 'claude',
        'test.jsonl',
        1,
        m.session_id,
        m.seq,
        m.role ?? 'assistant',
        m.record_type ?? 'message',
        m.disposition ?? 'conversation',
        m.ts,
        m.model,
        m.input ?? null,
        m.output ?? null,
        m.cost ?? null,
        m.provenance ?? 'agent',
        m.duration_ms ?? null,
        '2026-06-01T00:00:00Z',
    );
}

interface ToolCall {
    record_hash: string;
    message_hash: string;
    session_id: string;
    seq: number;
    tool_name: string;
    args_digest: string | null;
    status: string;
    duration_ms: number | null;
}

async function insertToolCall(db: DbAdapter, t: ToolCall): Promise<void> {
    await db.run(
        `INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line,
             session_id, seq, tool_name, args_digest, status, duration_ms, imported_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        t.record_hash,
        t.message_hash,
        'claude',
        'test.jsonl',
        1,
        t.session_id,
        t.seq,
        t.tool_name,
        t.args_digest,
        t.status,
        t.duration_ms,
        '2026-06-01T00:00:00Z',
    );
}

/** Seed one session with two messages, one unknown record, and three tool calls. */
async function seed(ctx: HistoryServiceContext): Promise<void> {
    const db = await ctx.getDb();
    await insertMessage(db, {
        record_hash: 'm1',
        session_id: 'sess-1',
        seq: 1,
        ts: '2026-05-30T10:00:00Z',
        model: 'claude-opus-5',
        input: 1000,
        output: 500,
        cost: 0.05,
        duration_ms: 4000,
    });
    await insertMessage(db, {
        record_hash: 'm2',
        session_id: 'sess-1',
        seq: 2,
        ts: '2026-05-30T11:00:00Z',
        model: 'claude-opus-5',
        input: 500,
        output: 200,
        cost: 0.02,
        duration_ms: 6000,
    });
    await insertMessage(db, {
        record_hash: 'm3',
        session_id: 'sess-1',
        seq: 3,
        ts: '2026-05-31T10:00:00Z',
        model: null,
        disposition: 'unknown',
        record_type: 'id+ts+content',
        duration_ms: null,
    });
    await insertToolCall(db, {
        record_hash: 'tc1',
        message_hash: 'm1',
        session_id: 'sess-1',
        seq: 1,
        tool_name: 'Read',
        args_digest: 'abc',
        status: 'success',
        duration_ms: 100,
    });
    await insertToolCall(db, {
        record_hash: 'tc2',
        message_hash: 'm1',
        session_id: 'sess-1',
        seq: 2,
        tool_name: 'Read',
        args_digest: 'abc',
        status: 'success',
        duration_ms: 150,
    });
    await insertToolCall(db, {
        record_hash: 'tc3',
        message_hash: 'm2',
        session_id: 'sess-1',
        seq: 3,
        tool_name: 'Bash',
        args_digest: null,
        status: 'success',
        duration_ms: 300,
    });
}

describe('HistoryService', () => {
    describe('analyze', () => {
        test('returns a versioned artifact with zeroed totals for an empty corpus', async () => {
            const svc = new HistoryService(makeCtx());
            const artifact = await svc.analyze(ALL);
            expect(artifact.schemaVersion).toBe(1);
            expect(artifact.totals.messages).toBe(0);
            expect(artifact.totals.toolCalls).toBe(0);
            expect(artifact.totals.costUsd).toBe(0);
            expect(artifact.coverage).toEqual([]);
            expect(artifact.loops).toEqual([]);
            expect(artifact.warnings).toEqual([]);
        });

        test('D65 1239: the verified-outcome block stays absent when there is no task locator', async () => {
            // The rewritten task pipeline writes no proof chain, so every new run lands in the
            // derivation's proofAbsent bucket. History keeps rendering historical runs because
            // the block is OPTIONAL: without a locator the fold is skipped and the artifact is
            // emitted without it — absence reads as "not reported", never as a failure.
            const svc = new HistoryService(makeCtx());
            const artifact = await svc.analyze(ALL);
            expect('verifiedOutcome' in artifact).toBe(false);
            expect(artifact.schemaVersion).toBe(1);
        });

        // 2026-12-08: the batch used to be a `Promise.all` over 19 analyzer queries on ONE
        // synchronous `bun:sqlite` connection. That buys no parallelism — every query suspends
        // at its first `await` and leaves its statement plus its sorter open — so all 19 sorters
        // spilled concurrently. On the dogfood corpus the spill reached 33 GiB of `etilqs_*`
        // temp files, exhausted a ~30 GiB-free host volume, and failed every scheduled refresh
        // with SQLITE_FULL ("database or disk is full"). Sequential awaits bound the peak to the
        // single heaviest query. Measured in-flight peak: 22 before, 3 after (the remaining 3 is
        // `sessionWatermarks`' small read fan-out).
        test('analyze does not interleave its analyzer batch on the single connection', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            const wrapped = new Set(['exec', 'run', 'queryFirst', 'queryAll', 'batch']);
            let inFlight = 0;
            let peak = 0;
            const gauged = new Proxy(db, {
                get(target, prop) {
                    const value = Reflect.get(target as object, prop, target);
                    if (typeof value === 'function' && wrapped.has(prop as string)) {
                        return (...args: unknown[]) => {
                            inFlight += 1;
                            peak = Math.max(peak, inFlight);
                            const out = (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
                            return Promise.resolve(out).finally(() => {
                                inFlight -= 1;
                            });
                        };
                    }
                    return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
                },
            }) as DbAdapter;
            await new HistoryService({ getDb: async () => gauged }).analyze(ALL);
            expect(peak).toBeLessThanOrEqual(4);
        });

        // 1326 R1/R2/AC1: the same instants expressed with a local offset and in UTC must select
        // the same rows across every plane analyze reads — including a seconds-only timestamp at
        // the inclusive upper-bound second, which selector-only normalization would miss.
        test('R1: offset-form and Z-form selectors analyze the same rows', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            const svc = new HistoryService(ctx);
            const rows: Array<{ hash: string; ts: string }> = [
                { hash: 'ms-inside', ts: '2026-11-08T10:00:00.000Z' },
                { hash: 'sec-inside', ts: '2026-11-08T11:00:00Z' },
                { hash: 'sec-at-upper', ts: '2026-11-09T07:59:59Z' },
                { hash: 'shifted-before', ts: '2026-11-08T05:00:00.000Z' },
                { hash: 'after-upper', ts: '2026-11-09T08:00:01.000Z' },
            ];
            for (const [i, row] of rows.entries()) {
                await insertMessage(db, {
                    record_hash: row.hash,
                    session_id: 'sess-day',
                    seq: i + 1,
                    ts: row.ts,
                    model: 'claude-opus-5',
                    input: 10,
                });
            }
            await insertMessage(db, {
                record_hash: 'null-ts',
                session_id: 'sess-day',
                seq: rows.length + 1,
                ts: '2026-11-08T10:00:00.000Z',
                model: 'claude-opus-5',
                input: 10,
            });
            await db.run(`UPDATE history_message SET ts = NULL WHERE record_hash = 'null-ts'`);

            const offsetForm = await svc.analyze({
                ...ALL,
                since: '2026-11-08T00:00:00.000-08:00',
                until: '2026-11-08T23:59:59.999-08:00',
            });
            const utcForm = await svc.analyze({
                ...ALL,
                since: '2026-11-08T08:00:00.000Z',
                until: '2026-11-09T07:59:59.999Z',
            });

            expect(utcForm.totals.messages).toBe(offsetForm.totals.messages);
            expect(utcForm.coverage).toEqual(offsetForm.coverage);
            expect(utcForm.bySource).toEqual(offsetForm.bySource);
            expect(utcForm.pairings).toEqual(offsetForm.pairings);
            expect(utcForm.verifiedOutcome).toEqual(offsetForm.verifiedOutcome);
            // millisecond row, seconds-only row, and the seconds-only row at the upper bound.
            expect(offsetForm.totals.messages).toBe(3);
        });

        // 1326 R3/AC2: the DST-aware bounds resolvePaths emits must actually drive the query — a
        // spring-forward local day selects 23 hourly rows and a fall-back day selects 25, not a
        // fixed 24 h slice.
        test('R3: DST day bounds from resolvePaths select 23 h and 25 h populations', async () => {
            const boundsFor = (date: string): { since: string; until: string } => {
                const env = resolvePaths({ helper: '/p/h.mjs', reportDir: 'r', date, tz: 'America/Los_Angeles' });
                const get = (k: string): string =>
                    env
                        .split('\n')
                        .find((l) => l.startsWith(`${k}=`))
                        ?.slice(k.length + 1) ?? '';
                return { since: get('HA_SINCE'), until: get('HA_UNTIL') };
            };
            const hourlyCount = async (date: string, startIso: string, hours: number, outsideIso: string) => {
                const ctx = makeCtx();
                const db = await ctx.getDb();
                const start = Date.parse(startIso);
                for (let h = 0; h < hours; h++) {
                    await insertMessage(db, {
                        record_hash: `h-${h}`,
                        session_id: 'sess-dst',
                        seq: h + 1,
                        ts: new Date(start + h * 3_600_000).toISOString(),
                        model: 'claude-opus-5',
                    });
                }
                await insertMessage(db, {
                    record_hash: 'h-outside',
                    session_id: 'sess-dst',
                    seq: hours + 1,
                    ts: outsideIso,
                    model: 'claude-opus-5',
                });
                const bounds = boundsFor(date);
                const artifact = await new HistoryService(ctx).analyze({ ...ALL, ...bounds });
                return artifact.totals.messages;
            };

            // 2026-03-08 spring-forward: 08:00Z … next-day 06:00Z is 23 hourly rows.
            expect(await hourlyCount('2026-03-08', '2026-03-08T08:00:00.000Z', 23, '2026-03-09T07:00:00.000Z')).toBe(
                23,
            );
            // 2026-11-01 fall-back: 07:00Z … next-day 07:00Z is 25 hourly rows.
            expect(await hourlyCount('2026-11-01', '2026-11-01T07:00:00.000Z', 25, '2026-11-02T08:00:00.000Z')).toBe(
                25,
            );
        });

        test('analyze materializes all 11 rollup tables once and stamps the matching history version', async () => {
            const ctx = makeCtx();
            await seed(ctx);
            const db = await ctx.getDb();
            const svc = new HistoryService(ctx);
            await svc.analyze(ALL);

            // Single refresh choke point: analyze leaves rollups fresh and version-stamped.
            expect(await historyBoardRollupsFresh(db)).toBe(true);
            const version = await historyBoardHistoryVersion(db);
            const meta = await db.queryFirst<{ history_version: string }>(
                'SELECT history_version FROM history_board_rollup_meta',
            );
            expect(meta?.history_version).toBe(version);

            // Message rollup: every deduped message lands with its tokens.
            const msg = await db.queryFirst<{ messages: number; input_tokens: number; output_tokens: number }>(
                'SELECT SUM(messages) AS messages, SUM(fresh_input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens FROM history_board_message_5m',
            );
            expect(msg?.messages).toBe(3);
            expect(msg?.input_tokens).toBe(1500);
            expect(msg?.output_tokens).toBe(700);
            // Tool rollup: all three calls, duration preserved.
            const tool = await db.queryFirst<{ calls: number; duration_ms: number }>(
                'SELECT SUM(calls) AS calls, SUM(duration_ms) AS duration_ms FROM history_board_tool_5m',
            );
            expect(tool?.calls).toBe(3);
            expect(tool?.duration_ms).toBe(550);
            // Session/model/source aggregates.
            expect(
                await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM history_board_session_stats'),
            ).toMatchObject({ n: 1 });
            expect(
                await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM history_board_model_stats'),
            ).toMatchObject({ n: 1 });
            expect(
                await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM history_board_tool_stats'),
            ).toMatchObject({ n: 2 }); // Read + Bash
            expect(
                await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM history_board_source_stats'),
            ).toMatchObject({ n: 1 });
            expect(
                await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM history_board_source_daily'),
            ).toMatchObject({ n: 2 });
            expect(
                await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM history_board_ranked_steps'),
            ).toMatchObject({ n: 4 }); // 2 by-tokens + 2 by-duration
            expect(await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM history_daily_stats')).toMatchObject({
                n: 2,
            });
            // Legitimate zero count: this fixture has no loops, so loop findings stays empty
            // while every other table carries its aggregate.
            expect(
                await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM history_board_loop_findings'),
            ).toMatchObject({ n: 0 });

            // Re-analyzing the unchanged corpus performs no duplicate refresh work.
            const { refreshHistoryRollups } = await import('../../src/services/history-analysis-service');
            expect((await refreshHistoryRollups(db)).status).toBe('unchanged');
        });

        test('tool output distinguishes absent, measured zero and partial byte coverage', async () => {
            const ctx = makeCtx();
            await seed(ctx);
            const svc = new HistoryService(ctx);
            const db = await ctx.getDb();
            expect((await svc.analyze(ALL)).byTool[0]?.resultBytes).toBeNull();
            await db.run(
                "UPDATE history_tool_call SET result_bytes = CASE record_hash WHEN 'tc1' THEN 42 WHEN 'tc3' THEN 0 END",
            );
            const rows = (await svc.analyze(ALL)).byTool;
            expect(rows.find((row) => row.toolName === 'Bash')).toMatchObject({
                resultBytes: 0,
                resultBytesMeasured: 1,
            });
            expect(rows.find((row) => row.toolName === 'Read')).toMatchObject({
                resultBytes: 42,
                resultBytesMeasured: 1,
                calls: 2,
            });
        });

        test('assembles the artifact from SQL aggregation', async () => {
            const ctx = makeCtx();
            await seed(ctx);
            const svc = new HistoryService(ctx);
            const artifact = await svc.analyze(ALL);

            expect(artifact.schemaVersion).toBe(1);
            expect(artifact.selector.sources).toBeNull();
            // totals
            expect(artifact.totals.messages).toBe(3);
            expect(artifact.totals.toolCalls).toBe(3);
            expect(artifact.totals.inputTokens).toBe(1500);
            expect(artifact.totals.outputTokens).toBe(700);
            expect(artifact.totals.costUsd).toBeCloseTo(0.07);
            expect(artifact.totals.recordsWithUsage).toBe(2); // m1 + m2
            // Assistant duration: role-filtered sum + unmeasured count (0507 R2).
            expect(artifact.totals.assistantDurationMs).toBe(10000); // m1 4000 + m2 6000
            expect(artifact.totals.assistantDurationUnmeasured).toBe(1); // m3
            expect(artifact.totals.durationMs).toBe(550); // tool calls only — unchanged semantics
            // bySource / byModel / daily
            expect(artifact.bySource.claude?.messages).toBe(3);
            expect(artifact.byModel['claude-opus-5']?.messages).toBe(3);
            expect(artifact.byModel.unknown).toBeUndefined();
            expect(artifact.daily.map((d) => d.date).sort()).toEqual(['2026-05-30', '2026-05-31']);
            // byTool ranked by duration
            expect(artifact.byTool[0]?.toolName).toBe('Bash');
            expect(artifact.byTool.find((t) => t.toolName === 'Read')?.calls).toBe(2);
            // bySession
            expect(artifact.bySession[0]?.sessionId).toBe('sess-1');
            expect(artifact.bySession[0]?.topTool).toBe('Read');
            expect(artifact.bySession[0]?.assistantDurationMs).toBe(10000);
            expect(artifact.bySession[0]?.assistantDurationUnmeasured).toBe(1);
            expect(artifact.bySession[0]?.sessionState).toBe('complete');
            // loops: Read/abc repeated 2 — below the >=3 threshold, so none
            expect(artifact.loops).toEqual([]);
            // HA-S1: true population recorded, not the bounded array lengths.
            expect(artifact.population).toMatchObject({ sessions: 1, tools: 2, loops: 0, appliedTop: 20 });
            // drift warning
            expect(artifact.warnings.some((w) => w.code === 'unknown-drift')).toBe(true);
            // coverage
            expect(artifact.coverage[0]?.source).toBe('claude');
            expect(artifact.coverage[0]?.messages).toBe(3);
            expect(artifact.coverage[0]?.toolCalls).toBe(3);
            expect(artifact.coverage[0]?.unknownRecords).toBe(1);
        });

        test('HA-S1: analyze --top 2 records the true population, not the bounded depth', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            // Three sessions, two distinct tools — population must be 3/2 even at top=2.
            for (const s of ['sess-a', 'sess-b', 'sess-c']) {
                await insertMessage(db, {
                    record_hash: `m-${s}`,
                    session_id: s,
                    seq: 1,
                    ts: '2026-05-30T10:00:00Z',
                    model: 'claude-opus-5',
                    input: 100,
                    output: 50,
                    cost: 0.01,
                    duration_ms: 1000,
                });
            }
            for (const tool of ['Read', 'Bash']) {
                await insertToolCall(db, {
                    record_hash: `tc-${tool}`,
                    message_hash: 'm-sess-a',
                    session_id: 'sess-a',
                    seq: 1,
                    tool_name: tool,
                    args_digest: null,
                    status: 'success',
                    duration_ms: 100,
                });
            }
            const svc = new HistoryService(ctx);
            const artifact = await svc.analyze(ALL, { top: 2 });
            // True population exceeds the bounded leaderboard depth (2).
            expect(artifact.population?.sessions).toBe(3);
            expect(artifact.population?.tools).toBe(2);
            expect(artifact.population?.appliedTop).toBe(2);
            // Bounded leaderboards stay at depth.
            expect(artifact.bySession).toHaveLength(2);
        });

        test('marks a still-appending session in-progress and excludes the trailing turn', async () => {
            const ctx = makeCtx();
            await seed(ctx);
            const db = await ctx.getDb();
            await insertMessage(db, {
                record_hash: 'm-live',
                session_id: 'sess-1',
                seq: 4,
                ts: '2026-05-31T10:01:00Z',
                model: null,
                role: 'user',
                input: 777,
                output: 0,
                cost: 9,
            });
            const svc = new HistoryService(ctx);
            const first = await svc.analyze(ALL);
            expect(first.bySession[0]?.sessionState).toBe('in-progress');
            expect(first.totals.messages).toBe(3);
            expect(first.bySource.claude?.messages).toBe(3);
            const second = await svc.analyze(ALL);
            expect(second.bySession).toHaveLength(1);
            expect(second.bySession[0]?.sessionState).toBe('in-progress');
        });

        test('reports loop findings when a digest repeats >= 3 times', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await seed(ctx);
            await insertToolCall(db, {
                record_hash: 'tc4',
                message_hash: 'm1',
                session_id: 'sess-1',
                seq: 4,
                tool_name: 'Read',
                args_digest: 'abc',
                status: 'success',
                duration_ms: 90,
            });
            const svc = new HistoryService(ctx);
            const artifact = await svc.analyze(ALL);
            expect(artifact.loops).toHaveLength(1);
            expect(artifact.loops[0]?.toolName).toBe('Read');
            expect(artifact.loops[0]?.repeats).toBe(3);
        });

        test('R5 — a corpus with no duration data yields durationUnmeasured, not a fabricated zero total', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await insertMessage(db, {
                record_hash: 'm1',
                session_id: 'sess-1',
                seq: 1,
                ts: '2026-05-30T10:00:00Z',
                model: 'claude-opus-5',
                input: 100,
                output: 50,
            });
            await insertToolCall(db, {
                record_hash: 'tc1',
                message_hash: 'm1',
                session_id: 'sess-1',
                seq: 1,
                tool_name: 'Read',
                args_digest: null,
                status: 'success',
                duration_ms: null,
            });
            // Task 0550: the watermark treats an assistant message with an open tool call as
            // a mid-turn message — a session ending on one is `in-progress` and its data is
            // excluded. Add a closing assistant response so this fixture stays a complete
            // session and the test keeps asserting the durationUnmeasured semantics it was
            // written for (R5: never a fabricated zero total).
            await insertMessage(db, {
                record_hash: 'm2',
                session_id: 'sess-1',
                seq: 2,
                ts: '2026-05-30T10:01:00Z',
                model: 'claude-opus-5',
                input: 50,
                output: 20,
            });
            const svc = new HistoryService(ctx);
            const artifact = await svc.analyze(ALL);
            expect(artifact.totals.toolCalls).toBe(1);
            expect(artifact.totals.durationUnmeasured).toBe(1);
            expect(artifact.totals.durationMs).toBe(0);
        });

        // Task 0550 R1/R2: watermark — an in-progress session (trailing partial turn) is
        // marked `in-progress` and its partial turn is excluded from every derived total.
        test('0550 R1/R2 — an in-progress session is marked and its partial turn excluded from totals', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            // Complete turn 1: user + assistant (no tool call) → closes the turn.
            await insertMessage(db, {
                record_hash: 'w1',
                session_id: 'sess-w',
                seq: 1,
                ts: '2026-06-01T00:00:00Z',
                model: 'claude-opus-5',
                role: 'user',
                input: 100,
                output: 0,
            });
            await insertMessage(db, {
                record_hash: 'w2',
                session_id: 'sess-w',
                seq: 2,
                ts: '2026-06-01T00:01:00Z',
                model: 'claude-opus-5',
                input: 200,
                output: 100,
            });
            // Partial turn 2: user message only — no assistant response yet (still appending).
            await insertMessage(db, {
                record_hash: 'w3',
                session_id: 'sess-w',
                seq: 3,
                ts: '2026-06-01T00:02:00Z',
                model: 'claude-opus-5',
                role: 'user',
                input: 500,
                output: 0,
            });
            const svc = new HistoryService(ctx);
            const artifact = await svc.analyze(ALL);
            expect(artifact.bySession[0]?.sessionState).toBe('in-progress');
            // Totals exclude the trailing partial turn: 2 messages, 300 input (not 800).
            expect(artifact.totals.messages).toBe(2);
            expect(artifact.totals.inputTokens).toBe(300);
            // Task 1660 R4: accounting exposes the watermark exclusion explicitly.
            expect(artifact.messageAccounting).toEqual([
                { source: 'claude', raw: 3, watermarkExcluded: 1, requestDedupExcluded: 0, folded: 2 },
            ]);
        });

        // Task 1660 R4/AC4: one watermark-excluded row and one streamed duplicate reconcile with
        // the analytics count per source and keep the raw import totals unchanged.
        test('1660 AC4 — messageAccounting reconciles watermark and request-dedup exclusions per source', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await insertMessage(db, {
                record_hash: 'agy-1',
                session_id: 'sess-agy',
                seq: 1,
                ts: '2026-06-01T00:00:00Z',
                model: null,
                role: 'user',
                input: 10,
                output: 0,
                source: 'agy',
            });
            await insertMessage(db, {
                record_hash: 'agy-2',
                session_id: 'sess-agy',
                seq: 2,
                ts: '2026-06-01T00:01:00Z',
                model: null,
                input: 20,
                output: 5,
                source: 'agy',
            });
            await insertMessage(db, {
                record_hash: 'agy-3',
                session_id: 'sess-agy',
                seq: 3,
                ts: '2026-06-01T00:02:00Z',
                model: null,
                role: 'user',
                input: 99,
                output: 0,
                source: 'agy',
            });
            for (const [hash, seq] of [
                ['cl-1', 1],
                ['cl-2', 2],
                ['cl-3', 3],
            ] as const) {
                await insertMessage(db, {
                    record_hash: hash,
                    session_id: 'sess-cl',
                    seq,
                    ts: `2026-06-01T00:0${seq}:00Z`,
                    model: 'claude-opus-5',
                    input: 10,
                    output: 5,
                    source: 'claude',
                });
            }
            await db.run("UPDATE history_message SET request_id = 'req-dup' WHERE record_hash IN ('cl-1', 'cl-2')");

            const svc = new HistoryService(ctx);
            const artifact = await svc.analyze(ALL);
            expect(artifact.messageAccounting).toEqual([
                { source: 'agy', raw: 3, watermarkExcluded: 1, requestDedupExcluded: 0, folded: 2 },
                { source: 'claude', raw: 3, watermarkExcluded: 0, requestDedupExcluded: 1, folded: 2 },
            ]);
            expect(artifact.totals.messages).toBe(4);
            expect(artifact.messageAccounting?.reduce((sum, row) => sum + row.raw, 0)).toBe(6);
            expect(artifact.messageAccounting?.reduce((sum, row) => sum + row.folded, 0)).toBe(
                artifact.totals.messages,
            );
            for (const row of artifact.messageAccounting ?? []) {
                expect(row.raw).toBe(row.watermarkExcluded + row.requestDedupExcluded + row.folded);
            }
        });

        // Task 1661 R3/AC3: unknownModelRecordsBySource composes byModel.unknown.records on the
        // same watermarked/deduped rollup; legacy artifacts remain readable.
        test('1661 AC3 — unknownModelRecordsBySource sums exactly to byModel.unknown.records', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await insertMessage(db, {
                record_hash: 'um-agy-1',
                session_id: 'sess-um-agy',
                seq: 1,
                ts: '2026-06-01T00:00:00Z',
                model: null,
                role: 'assistant',
                input: 10,
                output: 5,
                source: 'agy',
            });
            await insertMessage(db, {
                record_hash: 'um-dsh-1',
                session_id: 'sess-um-dsh',
                seq: 1,
                ts: '2026-06-01T00:00:00Z',
                model: null,
                role: 'assistant',
                input: 10,
                output: 5,
                source: 'deepseek',
            });
            await insertMessage(db, {
                record_hash: 'um-dsh-2',
                session_id: 'sess-um-dsh',
                seq: 2,
                ts: '2026-06-01T00:01:00Z',
                model: 'deepseek-chat',
                role: 'assistant',
                input: 10,
                output: 5,
                source: 'deepseek',
            });
            await insertMessage(db, {
                record_hash: 'um-cl-1',
                session_id: 'sess-um-cl',
                seq: 1,
                ts: '2026-06-01T00:00:00Z',
                model: null,
                role: 'assistant',
                input: 10,
                output: 5,
                source: 'claude',
            });
            await db.run("UPDATE history_message SET request_id = 'req-dup' WHERE record_hash = 'um-cl-1'");
            await insertMessage(db, {
                record_hash: 'um-cl-2',
                session_id: 'sess-um-cl',
                seq: 2,
                ts: '2026-06-01T00:01:00Z',
                model: null,
                role: 'assistant',
                input: 10,
                output: 5,
                source: 'claude',
            });
            await db.run("UPDATE history_message SET request_id = 'req-dup' WHERE record_hash = 'um-cl-2'");

            const svc = new HistoryService(ctx);
            const artifact = await svc.analyze(ALL);
            // deepseek's unknown row shares a session with a known-model row, so the rollup's
            // session-local model propagation resolves it to deepseek-chat — not unknown.
            expect(artifact.unknownModelRecordsBySource).toEqual({ agy: 1, claude: 1 });
            const unknownByModel = artifact.byModel.unknown?.records ?? 0;
            expect(unknownByModel).toBe(2);
            expect(Object.values(artifact.unknownModelRecordsBySource ?? {}).reduce((sum, n) => sum + n, 0)).toBe(
                unknownByModel,
            );
            // Additive absence compat: a pre-1661 artifact (field deleted) still renders/reads.
            const legacy = { ...artifact };
            delete legacy.unknownModelRecordsBySource;
            expect(legacy.unknownModelRecordsBySource).toBeUndefined();
            expect(artifact.derived?.timeDecomposition.spanMs).toBeGreaterThanOrEqual(0);
        });

        test('unknown model evidence counts missing identity with and without token usage', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            for (const seq of [1, 2]) {
                await insertMessage(db, {
                    record_hash: `no-model-${seq}`,
                    session_id: 'unknown-session',
                    seq,
                    ts: '2026-06-01T00:00:00Z',
                    model: null,
                    input: seq === 1 ? 0 : null,
                });
            }
            const artifact = await new HistoryService(ctx).analyze(ALL);
            expect(artifact.unknownModelReasonsBySource).toEqual({
                claude: { missingWithUsage: 1, missingWithoutUsage: 1 },
            });
            expect(artifact.byModel.unknown?.records).toBe(2);
        });

        // Task 0550 R2: a complete session is marked complete and its data counted in full.
        test('0550 R2 — a complete session is marked complete and its data counted in full', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await insertMessage(db, {
                record_hash: 'c1',
                session_id: 'sess-c',
                seq: 1,
                ts: '2026-06-01T00:00:00Z',
                model: 'claude-opus-5',
                role: 'user',
                input: 100,
                output: 0,
            });
            await insertMessage(db, {
                record_hash: 'c2',
                session_id: 'sess-c',
                seq: 2,
                ts: '2026-06-01T00:01:00Z',
                model: 'claude-opus-5',
                input: 200,
                output: 100,
            });
            const svc = new HistoryService(ctx);
            const artifact = await svc.analyze(ALL);
            expect(artifact.bySession[0]?.sessionState).toBe('complete');
            expect(artifact.totals.messages).toBe(2);
            expect(artifact.totals.inputTokens).toBe(300);
        });

        // Task 0550 R5: supersede, do not accumulate. Re-analyzing a growing session leaves
        // exactly ONE bySession record per analyze — the watermark excludes the partial turn
        // while it is live, and the completed re-analysis supersedes the in-progress result
        // instead of stacking a second record. Three analyses while running + one after =
        // one final record, never four.
        test('0550 R5 — re-analyzing a growing session supersedes the in-progress result, never duplicates it', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            // Turn 1 complete: user + assistant (no tool call).
            await insertMessage(db, {
                record_hash: 's1',
                session_id: 'sess-s',
                seq: 1,
                ts: '2026-06-01T00:00:00Z',
                model: 'claude-opus-5',
                role: 'user',
                input: 100,
                output: 0,
            });
            await insertMessage(db, {
                record_hash: 's2',
                session_id: 'sess-s',
                seq: 2,
                ts: '2026-06-01T00:01:00Z',
                model: 'claude-opus-5',
                input: 200,
                output: 100,
            });
            // Partial turn 2: user message only — the agent is still writing.
            await insertMessage(db, {
                record_hash: 's3',
                session_id: 'sess-s',
                seq: 3,
                ts: '2026-06-01T00:02:00Z',
                model: 'claude-opus-5',
                role: 'user',
                input: 500,
                output: 0,
            });
            const svc = new HistoryService(ctx);

            // First refresh while running: one in-progress record, partial turn excluded.
            const first = await svc.analyze(ALL);
            expect(first.bySession).toHaveLength(1);
            expect(first.bySession[0]?.sessionState).toBe('in-progress');
            expect(first.bySession[0]?.messages).toBe(2);

            // Second refresh while still running: still exactly one record, still in-progress.
            const second = await svc.analyze(ALL);
            expect(second.bySession).toHaveLength(1);
            expect(second.bySession[0]?.sessionState).toBe('in-progress');

            // The session completes: assistant response closes turn 2.
            await insertMessage(db, {
                record_hash: 's4',
                session_id: 'sess-s',
                seq: 4,
                ts: '2026-06-01T00:03:00Z',
                model: 'claude-opus-5',
                input: 50,
                output: 20,
            });

            // Final refresh after completion: ONE complete record supersedes the partials.
            const final = await svc.analyze(ALL);
            expect(final.bySession).toHaveLength(1);
            expect(final.bySession[0]?.sessionState).toBe('complete');
            // Full final data, not four partial records — 4 messages, 850 input tokens.
            expect(final.bySession[0]?.messages).toBe(4);
            expect(final.totals.messages).toBe(4);
            expect(final.totals.inputTokens).toBe(850);
        });

        test('R4 — the same selector twice resolves to the same artifact path', async () => {
            const cwd = mkdtempSync(join(tmpdir(), 'spur-artifact-'));
            const ctx = makeCtx();
            const svc = new HistoryService(ctx);
            const first = await svc.analyze(ALL, { cwd });
            const second = await svc.analyze(ALL, { cwd });
            const firstPath = readlinkSync(join(cwd, '.spur', 'reports', 'history', 'latest.json'));
            const secondPath = readlinkSync(join(cwd, '.spur', 'reports', 'history', 'latest.json'));
            expect(firstPath).toBe(secondPath);
            expect(existsSync(firstPath)).toBe(true);
            const written = JSON.parse(readFileSync(firstPath, 'utf8')) as HistoryArtifact;
            expect(written.schemaVersion).toBe(1);
            expect(written.totals).toEqual(first.totals);
            expect(second.totals).toEqual(first.totals);
            rmSync(cwd, { recursive: true, force: true });
        });

        test('respects --out for ad-hoc artifact paths', async () => {
            const cwd = mkdtempSync(join(tmpdir(), 'spur-artifact-out-'));
            const ctx = makeCtx();
            await seed(ctx);
            const svc = new HistoryService(ctx);
            const out = join(cwd, 'custom.json');
            await svc.analyze(ALL, { out });
            expect(existsSync(out)).toBe(true);
            expect(existsSync(`${out.replace(/\.json$/, '')}.errors.jsonl`)).toBe(false); // no errors → no sidecar
            rmSync(cwd, { recursive: true, force: true });
        });

        test('1131 R4 — --session matching zero rows warns session-not-found and suggests the stored id', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            // pi stores sessions as <file-stem>_<uuid>; operators pass the bare uuid tail.
            await insertMessage(db, {
                record_hash: 'pi-m1',
                session_id: '2026-10-07T22-44-33-625Z_01a1188a-36d8-72ae-b267-dac37608899b',
                seq: 1,
                ts: '2026-10-07T22:44:40Z',
                model: null,
                role: 'user',
                source: 'pi',
            });
            const svc = new HistoryService(ctx);
            const artifact = await svc.analyze({
                ...ALL,
                sessionId: '01a1188a-36d8-72ae-b267-dac37608899b',
            });
            const warning = artifact.warnings.find((w) => w.code === 'session-not-found');
            expect(warning).toBeDefined();
            expect(warning?.detail).toContain('01a1188a-36d8-72ae-b267-dac37608899b');
            expect(warning?.detail).toContain('2026-10-07T22-44-33-625Z_01a1188a-36d8-72ae-b267-dac37608899b');
        });

        test('1131 R4 — an exact --session match stays silent (no session-not-found)', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            await insertMessage(db, {
                record_hash: 'pi-m1',
                session_id: '2026-10-07T22-44-33-625Z_01a1188a-36d8-72ae-b267-dac37608899b',
                seq: 1,
                ts: '2026-10-07T22:44:40Z',
                model: null,
                role: 'user',
                source: 'pi',
            });
            const svc = new HistoryService(ctx);
            const artifact = await svc.analyze({
                ...ALL,
                sessionId: '2026-10-07T22-44-33-625Z_01a1188a-36d8-72ae-b267-dac37608899b',
            });
            expect(artifact.warnings.find((w) => w.code === 'session-not-found')).toBeUndefined();
        });
    });

    describe('writeArtifact (R6 bounding)', () => {
        function makeArtifact(validationErrorSamples: string[]): HistoryArtifact {
            return {
                schemaVersion: 1,
                generatedAt: '2026-08-07T00:00:00Z',
                spurVersion: '0.0.0-test',
                selector: ALL,
                coverage: [
                    {
                        source: 'claude',
                        status: 'ok',
                        files: 1,
                        messages: 10,
                        toolCalls: 5,
                        unknownRecords: 0,
                        lastImportedAt: '2026-08-07T00:00:00Z',
                        parseErrors: 0,
                        validationErrors: validationErrorSamples.length,
                        parseErrorSamples: [],
                        validationErrorSamples,
                    },
                ],
                totals: {
                    inputTokens: 0,
                    outputTokens: 0,
                    cacheReadTokens: 0,
                    cacheWriteTokens: 0,
                    costUsd: 0,
                    records: 0,
                    recordsWithUsage: 0,
                    messages: 10,
                    toolCalls: 5,
                    durationMs: 0,
                    durationUnmeasured: 0,
                    assistantDurationMs: 0,
                    assistantDurationUnmeasured: 0,
                },
                bySource: {},
                byModel: {},
                daily: [],
                byTool: [],
                bySession: [],
                loops: [],
                warnings: [],
            };
        }

        test('caps error samples at 20 per source and streams the remainder to the sidecar', () => {
            const cwd = mkdtempSync(join(tmpdir(), 'spur-bounding-'));
            const out = join(cwd, 'analyze-abc.json');
            const samples = Array.from({ length: 25 }, (_, i) => `err-${i}`);
            const { sidecarPath } = writeArtifact(makeArtifact(samples), { out, cwd });

            const written = JSON.parse(readFileSync(out, 'utf8')) as HistoryArtifact;
            expect(written.coverage[0]?.validationErrorSamples).toHaveLength(20);
            expect(written.coverage[0]?.validationErrors).toBe(25); // true count preserved

            const sidecar = readFileSync(sidecarPath, 'utf8').trim().split('\n');
            expect(sidecar).toHaveLength(5); // 25 - 20 overflow
            for (const line of sidecar) {
                const parsed = JSON.parse(line) as { source: string; kind: string; sample: string };
                expect(parsed.source).toBe('claude');
                expect(parsed.kind).toBe('validation');
            }
            expect(sidecar.map((l) => JSON.parse(l).sample)).toEqual([
                'err-20',
                'err-21',
                'err-22',
                'err-23',
                'err-24',
            ]);
            rmSync(cwd, { recursive: true, force: true });
        });

        test('writes no sidecar when samples are within bounds', () => {
            const cwd = mkdtempSync(join(tmpdir(), 'spur-bounding-ok-'));
            const out = join(cwd, 'analyze.json');
            const { sidecarPath } = writeArtifact(makeArtifact(['only-one']), { out, cwd });
            expect(existsSync(sidecarPath)).toBe(false);
            rmSync(cwd, { recursive: true, force: true });
        });
    });

    describe('pi importer provenance guard (0726 R1)', () => {
        /** makeCtx with an open counter so tests can prove the DB was never touched. */
        function makeGuardCtx(importerVersion: string) {
            const ctx = makeCtx();
            let dbOpens = 0;
            const svc = new HistoryService({
                getDb: async () => {
                    dbOpens++;
                    return ctx.getDb();
                },
                importerVersion,
            });
            return { svc, dbOpens: () => dbOpens };
        }

        async function importError(promise: Promise<unknown>): Promise<UnsafeHistoryImporterError> {
            let caught: unknown;
            try {
                await promise;
            } catch (e) {
                caught = e;
            }
            expect(caught).toBeInstanceOf(UnsafeHistoryImporterError);
            return caught as UnsafeHistoryImporterError;
        }

        test('parseImporterVersion accepts exact triples and rejects unknown/malformed/prerelease', () => {
            expect(parseImporterVersion('0.4.48')).toEqual([0, 4, 48]);
            expect(parseImporterVersion('1.0.0')).toEqual([1, 0, 0]);
            expect(parseImporterVersion('unknown')).toBeNull();
            expect(parseImporterVersion('')).toBeNull();
            expect(parseImporterVersion(undefined)).toBeNull();
            expect(parseImporterVersion('1.2')).toBeNull();
            expect(parseImporterVersion('0.4.49-beta.1')).toBeNull();
            expect(parseImporterVersion(' 0.4.49 ')).toEqual([0, 4, 49]);
        });

        test('assertPiImporterSafe gates only non-dry-run full imports containing pi', () => {
            const base = { importerVersion: '0.4.48', mode: 'full', dryRun: false };
            // pi + full + real run on the destructive version → throws.
            expect(() => assertPiImporterSafe({ ...base, sources: ['pi'] })).toThrow(UnsafeHistoryImporterError);
            // Dry-run is always safe (no persistence).
            expect(() => assertPiImporterSafe({ ...base, dryRun: true, sources: ['pi'] })).not.toThrow();
            // Incremental/force-file modes are append-scoped, not reconciliation.
            expect(() => assertPiImporterSafe({ ...base, mode: 'incremental', sources: ['pi'] })).not.toThrow();
            expect(() => assertPiImporterSafe({ ...base, mode: 'force-file', sources: ['pi'] })).not.toThrow();
            // Non-pi sources are out of the guard's scope.
            expect(() => assertPiImporterSafe({ ...base, sources: ['claude'] })).not.toThrow();
            expect(() => assertPiImporterSafe({ ...base, sources: ['pi', 'claude'] })).toThrow(
                UnsafeHistoryImporterError,
            );
            // Boundary: exactly the minimum is safe, one patch below is not.
            expect(() =>
                assertPiImporterSafe({ ...base, importerVersion: MIN_SAFE_PI_BASH_IMPORTER_VERSION, sources: ['pi'] }),
            ).not.toThrow();
            expect(() => assertPiImporterSafe({ ...base, importerVersion: '0.4.49-beta.1', sources: ['pi'] })).toThrow(
                UnsafeHistoryImporterError,
            );
        });

        test('import rejects a full pi import on 0.4.48 before any database access', async () => {
            const { svc, dbOpens } = makeGuardCtx('0.4.48');
            const err = await importError(svc.import('pi', { mode: 'full', root: emptyRoot() }));
            expect(err.code).toBe('unsafe-history-importer');
            expect(err.installedVersion).toBe('0.4.48');
            expect(err.minSafeVersion).toBe('0.4.49');
            expect(err.message).toContain('96762d5');
            expect(err.message).toContain('--dry-run');
            expect(dbOpens()).toBe(0);
        });

        test('import rejects unknown, malformed, and prerelease versions (fail closed)', async () => {
            for (const version of ['unknown', '1.2', '0.4.49-rc.1', '']) {
                const { svc, dbOpens } = makeGuardCtx(version);
                await importError(svc.import('pi', { mode: 'full', root: emptyRoot() }));
                expect(dbOpens()).toBe(0);
            }
        });

        test('import lets a safe importer run a full pi scan (hermetic empty root)', async () => {
            const { svc, dbOpens } = makeGuardCtx('0.4.49');
            const result = await svc.import('pi', { mode: 'full', root: emptyRoot() });
            expect(result.source).toBe('pi');
            expect(result.mode).toBe('full');
            expect(dbOpens()).toBeGreaterThan(0);
        });

        test('importAll rejects before any source fan-out when pi is included and version is unsafe', async () => {
            const { svc, dbOpens } = makeGuardCtx('0.4.48');
            // Default source list includes pi; a full non-dry-run fan-out must not start.
            const err = await importError(svc.importAll({ mode: 'full' }));
            expect(err.code).toBe('unsafe-history-importer');
            expect(dbOpens()).toBe(0);
        });

        test('importAll dry-run and non-full modes skip the guard entirely', async () => {
            const dryRun = makeGuardCtx('0.4.48');
            const result = await dryRun.svc.importAll({ mode: 'full', dryRun: true, root: emptyRoot() });
            expect(result.entries.length).toBeGreaterThan(0);

            const incremental = makeGuardCtx('0.4.48');
            const incrementalResult = await incremental.svc.importAll({ mode: 'incremental', root: emptyRoot() });
            expect(incrementalResult.entries.length).toBeGreaterThan(0);
        });
    });

    describe('import', () => {
        test('throws for invalid source name', async () => {
            const svc = new HistoryService(makeCtx());
            await expect(svc.import('not-a-source')).rejects.toThrow('Invalid history source');
        });

        test('throws for invalid mode', async () => {
            const svc = new HistoryService(makeCtx());
            await expect(svc.import('claude', { mode: 'bad-mode' })).rejects.toThrow('Invalid history import mode');
        });

        test('runs incremental import for a known source with no files', async () => {
            const svc = new HistoryService(makeCtx());
            const result = await svc.import('claude', { mode: 'incremental', root: emptyRoot() });
            expect(result.source).toBe('claude');
            expect(result.mode).toBe('incremental');
            expect(result.scannedFiles).toBe(0);
        });

        test('defaults mode to incremental when no file is provided', async () => {
            const svc = new HistoryService(makeCtx());
            const result = await svc.import('pi', { root: emptyRoot() });
            expect(result.mode).toBe('incremental');
        });

        test('Codex rollout input already includes cached tokens', async () => {
            const root = emptyRoot();
            try {
                const ctx = makeCtx();
                const svc = new HistoryService(ctx);
                const file = join(root, 'rollout-2026-12-29T00-00-00-01234567-0123-4567-89ab-0123456789ab.jsonl');
                const usage = { input_tokens: 100, cached_input_tokens: 90, output_tokens: 5, total_tokens: 105 };
                const rows = [
                    {
                        type: 'response_item',
                        payload: {
                            type: 'message',
                            role: 'assistant',
                            content: [{ type: 'output_text', text: 'done' }],
                        },
                    },
                    { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: usage } } },
                ];
                writeFileSync(
                    file,
                    rows.map((row) => JSON.stringify({ timestamp: '2026-12-29T00:00:00Z', ...row })).join('\n'),
                );
                await svc.import('codex', { root, file });
                const artifact = await svc.analyze(ALL);
                expect(artifact.bySource.codex?.cacheReadTokens).toBe(90);
                expect(artifact.totals.inputTokens).toBe(100);
                expect(artifact.bySource.codex?.inputTokens).toBe(100);
                const db = await ctx.getDb();
                await insertMessage(db, {
                    source: 'codex',
                    record_hash: 'partial',
                    session_id: 'cache-only',
                    seq: 1,
                    ts: '2026-12-29T00:01:00Z',
                    model: null,
                });
                await db.run("UPDATE history_message SET cache_read_tokens = 5 WHERE record_hash = 'partial'");
                expect((await svc.analyze(ALL)).totals.inputTokens).toBe(105);
            } finally {
                rmSync(root, { recursive: true, force: true });
            }
        });

        test('accepts explicit full import mode for a known source', async () => {
            const svc = new HistoryService(makeCtx());
            const result = await svc.import('codex', { mode: 'full', root: emptyRoot() });
            expect(result.source).toBe('codex');
            expect(result.mode).toBe('full');
        });

        test('uses force-file mode when a file path is provided, rejecting a missing file', async () => {
            const svc = new HistoryService(makeCtx());
            await expect(svc.import('claude', { file: '/tmp/spur-nonexistent.jsonl' })).rejects.toThrow();
        });

        test('passes dryRun true through to the importer without error', async () => {
            const svc = new HistoryService(makeCtx());
            const result = await svc.import('claude', { mode: 'incremental', root: emptyRoot(), dryRun: true });
            expect(result.source).toBe('claude');
            expect(result.mode).toBe('incremental');
            expect(result.scannedFiles).toBe(0);
        });

        test('routes opencode source to the SQLite importer (dry-run)', async () => {
            const svc = new HistoryService({
                ...makeCtx(),
                openCodeSourceDatabase: join(emptyRoot(), 'opencode.db'),
            });
            const result = await svc.import('opencode', { mode: 'full', dryRun: true });
            expect(result.source).toBe('opencode');
            expect(result.mode).toBe('full');
        });

        test('treats empty string file as absent, defaulting to force-file mode without a files list', async () => {
            const svc = new HistoryService(makeCtx());
            const result = await svc.import('claude', { file: '', root: emptyRoot() });
            expect(result.mode).toBe('force-file');
            expect(result.scannedFiles).toBe(0);
        });

        test('treats empty string root as absent, scanning the provided file instead', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'spur-hist-file-'));
            const file = join(dir, 'empty.jsonl');
            writeFileSync(file, '');
            const svc = new HistoryService(makeCtx());
            const result = await svc.import('claude', { root: '', file });
            expect(result.mode).toBe('force-file');
            expect(result.scannedFiles).toBe(1);
            expect(result.processedLines).toBe(0);
        });

        // R5 (task 0559): provenance is launch provenance, derived from the run→session
        // mapping — a cwd under a /spur path is not evidence of a spur launch.
        describe('provenance correction (R5)', () => {
            function writeClaudeSession(cwd: string, sessionId: string): string {
                const dir = mkdtempSync(join(tmpdir(), 'spur-hist-prov-'));
                const file = join(dir, 'session.jsonl');
                writeFileSync(
                    file,
                    `${JSON.stringify({
                        sessionId,
                        type: 'user',
                        timestamp: '2026-05-30T00:00:00.000Z',
                        content: 'hello',
                        cwd,
                    })}\n`,
                );
                return file;
            }

            async function provenanceOf(db: DbAdapter): Promise<string[]> {
                const rows = await db.queryAll<{ provenance: string }>(
                    'SELECT provenance FROM history_message ORDER BY record_hash',
                );
                return rows.map((r) => r.provenance);
            }

            test('a session merely run inside a /spur directory imports as ambient when unmapped', async () => {
                const ctx = makeCtx();
                const db = await ctx.getDb();
                const svc = new HistoryService(ctx);
                await svc.import('claude', {
                    file: writeClaudeSession('/home/user/projects/spur-work', 'sess-ambient'),
                });

                expect(await provenanceOf(db)).toEqual(['ambient']);
            });

            test('a session present in history_run_session imports as spur-run (mapped)', async () => {
                const ctx = makeCtx();
                const db = await ctx.getDb();
                await new RunSessionDao(db).insert({
                    runId: 'run-prov',
                    source: 'claude',
                    sessionId: 'sess-mapped',
                    exactness: 'exact',
                    mechanism: 'observed',
                    resolvedAt: '2026-05-30T01:00:00.000Z',
                });
                const svc = new HistoryService(ctx);
                await svc.import('claude', {
                    file: writeClaudeSession('/home/user/projects/spur-work', 'sess-mapped'),
                });

                expect(await provenanceOf(db)).toEqual(['spur-run']);
            });

            test('a mapped ambient-cwd session is promoted to spur-run even when the cwd is not under /spur', async () => {
                const ctx = makeCtx();
                const db = await ctx.getDb();
                await new RunSessionDao(db).insert({
                    runId: 'run-prov2',
                    source: 'claude',
                    sessionId: 'sess-mapped2',
                    exactness: 'estimated',
                    mechanism: 'inferred',
                    resolvedAt: '2026-05-30T01:00:00.000Z',
                });
                const svc = new HistoryService(ctx);
                await svc.import('claude', {
                    file: writeClaudeSession('/home/user/projects/elsewhere', 'sess-mapped2'),
                });

                expect(await provenanceOf(db)).toEqual(['spur-run']);
            });

            test('dry-run never corrects provenance (no rows written)', async () => {
                const ctx = makeCtx();
                const db = await ctx.getDb();
                const svc = new HistoryService(ctx);
                await svc.import('claude', {
                    file: writeClaudeSession('/home/user/projects/spur-work', 'sess-dry'),
                    dryRun: true,
                });

                expect(await provenanceOf(db)).toEqual([]);
            });
        });

        describe('run-session discovery augmentation (0624 R5)', () => {
            test('migration redirects artifacts, state and real imported sessions before repeated scratch disposal', async () => {
                const home = emptyRoot();
                const cwd = emptyRoot();
                const runId = 'run-storage-import';
                const stem = '2026-08-20T10-00-00-000Z_0123456789abcdef';
                const sessionDir = join(cwd, '.spur/run', runId, 'agent-sessions', 'coder');
                mkdirSync(sessionDir, { recursive: true });
                const sessionFile = join(sessionDir, `${stem}.jsonl`);
                writeFileSync(
                    sessionFile,
                    `${JSON.stringify({
                        type: 'session',
                        version: 3,
                        id: 'evt-storage',
                        timestamp: '2026-08-20T10:00:00Z',
                        cwd,
                    })}\n`,
                );
                const ctx = { ...makeCtx(), historyHome: home, cwd };
                const db = await ctx.getDb();
                try {
                    await db.run(
                        "INSERT INTO runs (id,status,started_at,metadata_json) VALUES (?,'done',?,?)",
                        runId,
                        '2026-08-20T10:00:00Z',
                        JSON.stringify({ sessionDir }),
                    );
                    await db.run(
                        "INSERT INTO workflow_states (id,run_id,state,data_json) VALUES ('state-storage',?,'done',?)",
                        runId,
                        JSON.stringify({ vars: { '__session.coder.dir': sessionDir } }),
                    );
                    await new RunSessionDao(db).insert({
                        runId,
                        source: 'omp',
                        sessionId: null,
                        exactness: 'unresolved',
                        mechanism: 'observed',
                        resolvedAt: '2026-08-20T10:01:00Z',
                    });
                    const artifactPath = join(cwd, '.spur/run/handoff.txt');
                    writeFileSync(artifactPath, 'handoff bytes');
                    await new ArtifactDao(db).record({ path: artifactPath, kind: 'handoff', runId });
                    const history = new HistoryService(ctx);
                    const beforeImport = await history.import('omp');
                    expect(beforeImport.scannedFiles).toBe(1);
                    const snapshot = () =>
                        db.queryAll(
                            'SELECT session_id, role, record_type, disposition, ts, provenance FROM history_message ORDER BY seq',
                        );
                    const before = await snapshot();
                    expect(before.length).toBeGreaterThan(0);
                    const unused = () => {
                        throw new Error('unused migration dependency');
                    };
                    const workflow = new WorkflowAppService({
                        cwd,
                        getDb: ctx.getDb,
                        agentService: unused,
                        ruleService: unused,
                        hitlResponder: unused,
                    });
                    expect((await workflow.migrateRunStorage({ dryRun: true })).failures).toEqual([]);
                    expect((await workflow.migrateRunStorage()).failures).toEqual([]);
                    const durableSession = realpathSync(join(cwd, '.spur/memory/runs', runId, 'agent-sessions/coder'));
                    const metadata = await db.queryFirst<{ metadata_json: string }>(
                        'SELECT metadata_json FROM runs WHERE id=?',
                        runId,
                    );
                    expect(JSON.parse(metadata?.metadata_json ?? '{}').sessionDir).toBe(durableSession);
                    const state = await db.queryFirst<{ data_json: string }>(
                        "SELECT data_json FROM workflow_states WHERE id='state-storage'",
                    );
                    expect(JSON.parse(state?.data_json ?? '{}').vars['__session.coder.dir']).toBe(durableSession);
                    const artifacts = await new ArtifactDao(db).artifactsByRunId(runId);
                    expect(readFileSync(artifacts[0]?.path as string, 'utf8')).toBe('handoff bytes');
                    // Copies must not be discovered twice while compatibility scratch still exists.
                    expect((await history.import('omp')).scannedFiles).toBe(1);
                    expect(await snapshot()).toEqual(before);
                    for (let i = 0; i < 2; i++) {
                        rmSync(join(cwd, '.spur/run'), { recursive: true, force: true });
                        expect((await history.import('omp')).scannedFiles).toBe(1);
                        expect(await snapshot()).toEqual(before);
                        expect(
                            (await new RunSessionDao(db).getByRunId(runId)).some(
                                (row) => row.session_id === stem && row.exactness === 'exact',
                            ),
                        ).toBe(true);
                    }
                    expect(
                        await db.queryAll<{ source_file: string }>('SELECT source_file FROM history_import_checkpoint'),
                    ).toHaveLength(1);
                    expect((await history.import('omp', { mode: 'full' })).scannedFiles).toBe(1);
                    expect(await snapshot()).toEqual(before);
                } finally {
                    db.close();
                    rmSync(home, { recursive: true, force: true });
                    rmSync(cwd, { recursive: true, force: true });
                }
            });

            test('a role-named run dir resolves its source mapping and persists the exact imported session', async () => {
                const home = emptyRoot();
                const cwd = emptyRoot();
                const runId = 'run-r5';
                const stem = '2026-08-20T10-00-00-000Z_0123456789abcdef';
                const sessionDir = join(cwd, '.spur', 'run', runId, 'agent-sessions', 'coder');
                mkdirSync(sessionDir, { recursive: true });
                writeFileSync(
                    join(sessionDir, `${stem}.jsonl`),
                    `${JSON.stringify({
                        type: 'session',
                        version: 3,
                        id: 'evt-1',
                        timestamp: '2026-08-20T10:00:00.000Z',
                        cwd,
                    })}\n`,
                );
                const ctx = { ...makeCtx(), historyHome: home, cwd };
                const db = await ctx.getDb();
                await new RunSessionDao(db).insert({
                    runId,
                    source: 'omp',
                    sessionId: null,
                    exactness: 'unresolved',
                    mechanism: 'observed',
                    resolvedAt: '2026-08-20T10:01:00.000Z',
                });
                const svc = new HistoryService(ctx);

                const result = await svc.import('omp');

                expect(result.scannedFiles).toBe(1);
                const rows = await db.queryAll<{ session_id: string; provenance: string }>(
                    'SELECT session_id, provenance FROM history_message',
                );
                expect(rows.length).toBeGreaterThanOrEqual(1);
                expect(rows.every((r) => r.session_id === stem && r.provenance === 'spur-run')).toBe(true);
                const mappings = await new RunSessionDao(db).getByRunId(runId);
                expect(mappings.some((m) => m.session_id === stem && m.exactness === 'exact')).toBe(true);
            });

            test('an incremental re-import promotes only the sessions it imported, not the run root corpus', async () => {
                const home = emptyRoot();
                const cwd = emptyRoot();
                const runId = 'run-scope';
                const sessionDir = join(cwd, '.spur', 'run', runId, 'agent-sessions', 'omp');
                mkdirSync(sessionDir, { recursive: true });
                const sessionLine = (id: string): string =>
                    `${JSON.stringify({ type: 'session', version: 3, id, timestamp: '2026-08-20T10:00:00.000Z', cwd })}\n`;
                writeFileSync(join(sessionDir, 'session-a.jsonl'), sessionLine('evt-a'));
                try {
                    const ctx = { ...makeCtx(), historyHome: home, cwd };
                    const db = await ctx.getDb();
                    const dao = new RunSessionDao(db);
                    const svc = new HistoryService(ctx);
                    await svc.import('omp');
                    expect((await dao.getByRunId(runId)).some((m) => m.session_id === 'session-a')).toBe(true);

                    // Drop the mapping as a failed write would, then import new work from the
                    // same run root. The promotion is scoped to this import's rows, so the
                    // stale session is not re-visited (that sweep scanned the source's whole
                    // row set per run root); `--mode full` remains the repair path.
                    await db.run('DELETE FROM history_run_session WHERE run_id = ?', runId);
                    // `since` is the import's ms-resolution start stamp compared with `>=`; on a
                    // fast machine both imports can land in the same millisecond, which makes
                    // session-a's rows look like this import's delta. Let the clock advance.
                    await Bun.sleep(2);
                    writeFileSync(join(sessionDir, 'session-b.jsonl'), sessionLine('evt-b'));
                    const second = await svc.import('omp');
                    expect(second.importedRecords).toBeGreaterThan(0);
                    const promoted = (await dao.getByRunId(runId)).map((m) => m.session_id);
                    expect(promoted).toContain('session-b');
                    expect(promoted).not.toContain('session-a');
                } finally {
                    rmSync(home, { recursive: true, force: true });
                    rmSync(cwd, { recursive: true, force: true });
                }
            });

            test('an explicit root bypasses run-dir augmentation (caller-directed scan)', async () => {
                const home = emptyRoot();
                const cwd = emptyRoot();
                const runId = 'run-r5b';
                const sessionDir = join(cwd, '.spur', 'run', runId, 'agent-sessions', 'omp');
                mkdirSync(sessionDir, { recursive: true });
                writeFileSync(
                    join(sessionDir, 's.jsonl'),
                    `${JSON.stringify({ type: 'session', version: 3, id: 'evt-2', timestamp: '2026-08-20T11:00:00.000Z', cwd })}\n`,
                );
                const ctx = { ...makeCtx(), historyHome: home, cwd };
                const svc = new HistoryService(ctx);

                const result = await svc.import('omp', { root: emptyRoot() });

                expect(result.scannedFiles).toBe(0);
                const rows = await (await ctx.getDb()).queryAll('SELECT 1 FROM history_message');
                expect(rows.length).toBe(0);
            });
        });
    });

    describe('importAll degraded classification (0504 R2)', () => {
        test('a source with parse/validation errors is degraded — never clean ok — and forces a non-zero exit', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'spur-hist-degraded-'));
            const file = join(dir, 'history.jsonl');
            writeFileSync(
                file,
                `${[
                    JSON.stringify({ id: 'ok-1', timestamp: '2026-05-30T00:00:00.000Z', content: 'hello' }),
                    '{',
                    JSON.stringify({ id: 'bad-1', timestamp: '2026-05-30T00:00:00.000Z' }),
                ].join('\n')}\n`,
            );
            const svc = new HistoryService(makeCtx());
            try {
                const result = await svc.importAll({ sources: ['antigravity'], file, mode: 'full' });
                const entry = result.entries.find((e) => e.source === 'antigravity');
                expect(entry?.status).toBe('degraded');
                expect(entry?.parseErrors).toBe(1);
                expect(entry?.validationErrors).toBe(1);
                expect(result.exitCode).toBe(2);
                expect(result.warnings.some((w) => w.code === 'source-degraded')).toBe(true);
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });

        test('a fully clean source stays ok with exit code 0', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'spur-hist-ok-'));
            const file = join(dir, 'history.jsonl');
            writeFileSync(
                file,
                `${JSON.stringify({ id: 'ok-1', timestamp: '2026-05-30T00:00:00.000Z', content: 'hello' })}\n`,
            );
            const svc = new HistoryService(makeCtx());
            try {
                const result = await svc.importAll({ sources: ['antigravity'], file, mode: 'full' });
                const entry = result.entries.find((e) => e.source === 'antigravity');
                expect(entry?.status).toBe('ok');
                expect(result.exitCode).toBe(0);
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });
    });

    describe('importAll deferred classification (0624 R4)', () => {
        test('a deferred-set source scanning 0 files is deferred, not empty, and emits no source-empty warning', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'spur-hist-deferred-'));
            const svc = new HistoryService(makeCtx());
            try {
                // emptyRoot scans 0 files: antigravity is in DEFERRED_SOURCES → deferred
                const result = await svc.importAll({ sources: ['antigravity'], root: dir, mode: 'incremental' });
                const entry = result.entries.find((e) => e.source === 'antigravity');
                expect(entry?.status).toBe('deferred');
                expect(result.warnings.some((w) => w.code === 'source-empty' && w.source === 'antigravity')).toBe(
                    false,
                );
                // deferred is not a failure: exit code stays 0
                expect(result.exitCode).toBe(0);
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });

        test('openclaw default discovery scans .openclaw/agents and ignores .openclaw/logs/config-audit.jsonl', async () => {
            const home = mkdtempSync(join(tmpdir(), 'spur-openclaw-home-'));
            const logsDir = join(home, '.openclaw', 'logs');
            const sessionsDir = join(home, '.openclaw', 'agents', 'main', 'sessions');
            mkdirSync(logsDir, { recursive: true });
            mkdirSync(sessionsDir, { recursive: true });
            writeFileSync(
                join(logsDir, 'config-audit.jsonl'),
                `${JSON.stringify({
                    ts: '2026-11-25T19:37:53.801Z',
                    source: 'config-io',
                    event: 'config.write',
                    configPath: join(home, '.openclaw', 'openclaw.json'),
                    result: 'rename',
                })}\n`,
            );

            const svc = new HistoryService({ ...makeCtx(), historyHome: home, cwd: home });
            try {
                // Only logs/config-audit.jsonl exists -> must not scan or degrade openclaw
                const emptyAgents = await svc.importAll({ sources: ['openclaw'], mode: 'incremental' });
                const emptyEntry = emptyAgents.entries.find((e) => e.source === 'openclaw');
                expect(emptyEntry?.files).toBe(0);
                expect(emptyEntry?.status).toBe('deferred');
                expect(emptyEntry?.validationErrors).toBe(0);
                expect(emptyAgents.exitCode).toBe(0);

                // Valid transcript under .openclaw/agents/main/sessions/ is discovered and imported cleanly
                writeFileSync(
                    join(sessionsDir, 'session-1.jsonl'),
                    `${JSON.stringify({
                        id: 'oc-1',
                        timestamp: '2026-11-25T19:40:00.000Z',
                        content: 'hello from openclaw',
                        role: 'user',
                    })}\n`,
                );
                const withSession = await svc.importAll({ sources: ['openclaw'], mode: 'incremental' });
                const okEntry = withSession.entries.find((e) => e.source === 'openclaw');
                expect(okEntry?.files).toBe(1);
                expect(okEntry?.messages).toBe(1);
                expect(okEntry?.status).toBe('ok');
                expect(okEntry?.validationErrors).toBe(0);
                expect(withSession.exitCode).toBe(0);
            } finally {
                rmSync(home, { recursive: true, force: true });
            }
        });

        test('a non-deferred source scanning 0 files stays empty; analyze warns source-empty while deferred does not', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'spur-hist-empty-'));
            const svc = new HistoryService(makeCtx());
            try {
                const result = await svc.importAll({ sources: ['pi'], root: dir, mode: 'incremental' });
                const entry = result.entries.find((e) => e.source === 'pi');
                expect(entry?.status).toBe('empty');

                // buildWarnings runs in analyze: importCoverage entries drive source-empty.
                const deferredDir = mkdtempSync(join(tmpdir(), 'spur-hist-empty2-'));
                try {
                    const deferredResult = await svc.importAll({
                        sources: ['antigravity'],
                        root: deferredDir,
                        mode: 'incremental',
                    });
                    const analyzed = await svc.analyze(ALL, {
                        importCoverage: [...result.entries, ...deferredResult.entries],
                    });
                    expect(analyzed.warnings.some((w) => w.code === 'source-empty' && w.source === 'pi')).toBe(true);
                    expect(analyzed.warnings.some((w) => w.code === 'source-empty' && w.source === 'antigravity')).toBe(
                        false,
                    );
                } finally {
                    rmSync(deferredDir, { recursive: true, force: true });
                }
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });

        test('a deferred-set source that imports records keeps its import-derived status (label, not gate)', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'spur-hist-deferred-ok-'));
            const file = join(dir, 'history.jsonl');
            writeFileSync(
                file,
                `${JSON.stringify({ id: 'ok-1', timestamp: '2026-05-30T00:00:00.000Z', content: 'hello' })}\n`,
            );
            const svc = new HistoryService(makeCtx());
            try {
                // gemini is in DEFERRED_SOURCES but scans a file with valid records → ok
                const result = await svc.importAll({ sources: ['gemini'], file, mode: 'full' });
                const entry = result.entries.find((e) => e.source === 'gemini');
                expect(entry?.status).toBe('ok');
                expect(result.exitCode).toBe(0);
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });
    });

    describe('importAll reconciliation pass-through (0505 R1)', () => {
        test('full-mode entries carry the importer reconciliation summary; stale rows surface after source shrink', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'spur-hist-recon-'));
            const file = join(dir, 'history.jsonl');
            const record = (id: string) => JSON.stringify({ id, timestamp: '2026-05-30T00:00:00.000Z', content: id });
            writeFileSync(file, `${record('keep')}\n${record('stale')}\n`);
            const svc = new HistoryService(makeCtx());
            try {
                const first = await svc.importAll({ sources: ['antigravity'], file, mode: 'full' });
                const firstEntry = first.entries.find((e) => e.source === 'antigravity');
                expect(firstEntry?.reconciliation).toEqual({
                    staleTargetRows: 0,
                    staleLedgerRows: 0,
                    staleCheckpointRows: 0,
                });

                // The `stale` record is no longer produced by the source.
                writeFileSync(file, `${record('keep')}\n`);
                const second = await svc.importAll({ sources: ['antigravity'], file, mode: 'full' });
                const secondEntry = second.entries.find((e) => e.source === 'antigravity');
                expect(secondEntry?.reconciliation).toEqual({
                    staleTargetRows: 1,
                    staleLedgerRows: 1,
                    staleCheckpointRows: 0,
                });

                // Incremental runs never carry the field.
                const incremental = await svc.importAll({ sources: ['antigravity'], file, mode: 'incremental' });
                expect(incremental.entries.find((e) => e.source === 'antigravity')?.reconciliation).toBeUndefined();
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });

        test('importAll incrementally refreshes rollups so rollups are fresh', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            const svc = new HistoryService(ctx);
            const dir = mkdtempSync(join(tmpdir(), 'spur-import-fresh-'));
            const file = join(dir, 'test.jsonl');
            try {
                const line = JSON.stringify({
                    type: 'message',
                    sessionId: 'sess-fresh-1',
                    messageId: 'msg-fresh-1',
                    ts: '2026-09-01T10:00:00Z',
                    role: 'user',
                    content: 'hello',
                });
                writeFileSync(file, `${line}\n`);
                await svc.importAll({ sources: ['claude'], file, mode: 'force-file' });
                expect(await historyBoardRollupsFresh(db)).toBe(true);
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });
    });

    // Task 0550 R3/R4: honest coverage — a refresh reports which sources it refreshed,
    // which it skipped as unsupported, and the window covered. Never bare success.
    describe('daily coverage (0550 R3/R4)', () => {
        test('reports refreshed + skipped sources by name and the covered window', async () => {
            const ctx = makeCtx();
            const db = await ctx.getDb();
            // Seed messages so the covered window is non-null. The daily analyze reads
            // whatever is in the DB; the import fan-out over the empty root adds nothing.
            await insertMessage(db, {
                record_hash: 'd1',
                session_id: 'sess-d',
                seq: 1,
                ts: '2026-06-01T00:00:00Z',
                model: 'claude-opus-5',
                role: 'user',
                input: 100,
                output: 0,
            });
            await insertMessage(db, {
                record_hash: 'd2',
                session_id: 'sess-d',
                seq: 2,
                ts: '2026-06-01T00:01:00Z',
                model: 'claude-opus-5',
                input: 200,
                output: 100,
            });
            const cwd = mkdtempSync(join(tmpdir(), 'spur-daily-cov-'));
            const svc = new HistoryService(ctx);
            try {
                const result = await svc.daily({ cwd, root: emptyRoot(), sourceTimeout: 500 });
                // Refreshed = the six full-fidelity sources that did not fail. Under an empty
                // root every source is `empty` (not failed), so all six qualify.
                expect(result.coverage.refreshed.sort()).toEqual([
                    'agy',
                    'claude',
                    'codex',
                    'deepseek',
                    'grok',
                    'omp',
                    'pi',
                ]);
                // Skipped = the five unsupported sources (operator ruling 2026-08-06).
                expect(result.coverage.skipped.sort()).toEqual([
                    'antigravity',
                    'gemini',
                    'hermes',
                    'openclaw',
                    'opencode',
                ]);
                // Window = MIN/MAX message ts the analyze covered (recency without the DB).
                expect(result.coverage.window).toEqual({
                    since: '2026-06-01T00:00:00Z',
                    until: '2026-06-01T00:01:00Z',
                });
                // The coverage is carried on the daily result — never bare success.
                expect(result.coverage).toBeDefined();
            } finally {
                rmSync(cwd, { recursive: true, force: true });
            }
        });

        test('a failed full-fidelity source is excluded from refreshed (still named in the fan-out)', async () => {
            const ctx = makeCtx();
            const cwd = mkdtempSync(join(tmpdir(), 'spur-daily-cov-fail-'));
            // Mock the import fan-out so `claude` fails while every other source is ok.
            // daily → buildRefreshCoverage then filters FULL_FIDELITY_SOURCES against the
            // entries, so a failed full-fidelity source drops out of `refreshed`.
            const entry = (source: string, status: 'ok' | 'failed' | 'empty') => ({
                source,
                status,
                files: 0,
                messages: 0,
                toolCalls: 0,
                unknownRecords: 0,
                lastImportedAt: null,
                parseErrors: 0,
                validationErrors: 0,
                parseErrorSamples: [],
                validationErrorSamples: [],
            });
            const spy = spyOn(HistoryService.prototype, 'importAll').mockResolvedValueOnce({
                entries: [
                    entry('claude', 'failed'),
                    entry('codex', 'ok'),
                    entry('pi', 'ok'),
                    entry('omp', 'ok'),
                    entry('agy', 'ok'),
                    entry('grok', 'ok'),
                    entry('gemini', 'empty'),
                ],
                exitCode: 2,
                warnings: [{ code: 'source-failed', source: 'claude', detail: 'forced' }],
                attribution: emptyAttributionSummary(),
            });
            const svc = new HistoryService(ctx);
            try {
                const result = await svc.daily({ cwd, root: emptyRoot(), sourceTimeout: 500 });
                // claude failed → dropped; the other five full-fidelity sources in this scripted
                // fan-out refreshed (deepseek is absent from the scripted entries, so not listed).
                expect(result.coverage.refreshed.sort()).toEqual(['agy', 'codex', 'grok', 'omp', 'pi']);
                // Skipped is a static ruling — still the five unsupported sources.
                expect(result.coverage.skipped.sort()).toEqual([
                    'antigravity',
                    'gemini',
                    'hermes',
                    'openclaw',
                    'opencode',
                ]);
                // Nothing was analyzed, so the window is empty.
                expect(result.coverage.window).toEqual({ since: null, until: null });
            } finally {
                spy.mockRestore();
                rmSync(cwd, { recursive: true, force: true });
            }
        });
    });

    describe('maintain', () => {
        test('runs maintenance via HistoryService', async () => {
            const ctx = makeCtx();
            const svc = new HistoryService(ctx);
            const result = await svc.maintain();
            expect(result.optimized).toBe(true);
            expect(result.checkpointed).toBe(true);
            expect(result.vacuumed).toBe(false);
            expect(result.bytesBefore).toBeGreaterThan(0);
        });

        test('runs vacuum maintenance via HistoryService', async () => {
            const ctx = makeCtx();
            const svc = new HistoryService(ctx);
            const result = await svc.maintain({ vacuum: true });
            expect(result.optimized).toBe(true);
            expect(result.checkpointed).toBe(true);
            expect(result.vacuumed).toBe(true);
        });
    });
});

describe('importAll bounded SQLITE_BUSY tolerance (task 0803 R3)', () => {
    /** Scripted per-source failures at the public `import` seam — exercises the importAll
     * BUSY-tolerance loop without real SQLite contention (tests are typechecked, so the
     * override keeps the real signature). */
    class ScriptedFailureHistoryService extends HistoryService {
        private readonly failures: Map<string, string>;
        readonly attempted: string[] = [];

        constructor(ctx: HistoryServiceContext, failures: Map<string, string>) {
            super(ctx);
            this.failures = failures;
        }

        override async import(
            source: string,
            opts: { file?: string; root?: string; mode?: string; dryRun?: boolean } = {},
        ): Promise<Awaited<ReturnType<HistoryService['import']>>> {
            this.attempted.push(source);
            const failure = this.failures.get(source);
            if (failure !== undefined) throw new Error(failure);
            return super.import(source, opts);
        }
    }

    async function catchAsError(promise: Promise<unknown>): Promise<Error> {
        try {
            await promise;
        } catch (e) {
            return e as Error;
        }
        throw new Error('expected the promise to reject');
    }

    test('two consecutive busy-classified source failures abort the remaining sources', async () => {
        const svc = new ScriptedFailureHistoryService(
            makeCtx(),
            new Map([
                ['antigravity', 'SQLiteError: database is locked'],
                ['claude', 'SQLITE_BUSY: database table is locked'],
            ]),
        );
        const err = await catchAsError(
            svc.importAll({ sources: ['antigravity', 'claude', 'codex'], mode: 'incremental', root: emptyRoot() }),
        );
        expect(err.message).toBe('history import aborted: sustained SQLITE_BUSY contention (2 consecutive sources)');
        // codex was never attempted — the abort short-circuits the remaining fan-out.
        expect(svc.attempted).toEqual(['antigravity', 'claude']);
    });

    test('a non-busy failure between busy failures resets the counter (B/N/B does not abort)', async () => {
        const svc = new ScriptedFailureHistoryService(
            makeCtx(),
            new Map([
                ['antigravity', 'SQLiteError: database is locked'],
                ['codex', 'exploded: not a lock error'],
                ['gemini', 'database is locked (SQLITE_BUSY)'],
            ]),
        );
        const result = await svc.importAll({
            sources: ['antigravity', 'codex', 'gemini'],
            mode: 'incremental',
            root: emptyRoot(),
        });
        expect(svc.attempted).toEqual(['antigravity', 'codex', 'gemini']);
        expect(result.entries.map((e) => e.status)).toEqual(['failed', 'failed', 'failed']);
        expect(result.exitCode).toBe(1); // all failed (0 ok/empty, 1 all failed, 2 mixed)
    });

    test('a single busy failure does not abort and a subsequent clean source still runs', async () => {
        const svc = new ScriptedFailureHistoryService(makeCtx(), new Map([['antigravity', 'database is locked']]));
        const result = await svc.importAll({
            sources: ['antigravity', 'claude'],
            mode: 'incremental',
            root: emptyRoot(),
        });
        expect(svc.attempted).toEqual(['antigravity', 'claude']);
        expect(result.entries.map((e) => e.status)).toEqual(['failed', 'empty']);
    });
});

describe('importAll per-source timeout containment (task 0806 R2)', () => {
    /** A source whose import never settles — the caller-side deadline (Promise.race)
     * must fire, record the source as failed, and halt the remaining fan-out. */
    class HangingImportService extends HistoryService {
        readonly attempted: string[] = [];

        override async import(
            source: string,
            _opts: { file?: string; root?: string; mode?: string; dryRun?: boolean } = {},
        ): Promise<Awaited<ReturnType<HistoryService['import']>>> {
            this.attempted.push(source);
            return new Promise(() => {});
        }
    }

    test('a hung source times out, aborts the whole run, and carries a source-timeout warning', async () => {
        const svc = new HangingImportService(makeCtx());
        const err = (await svc
            .importAll({
                sources: ['antigravity', 'claude'],
                mode: 'incremental',
                root: emptyRoot(),
                sourceTimeout: 20,
            })
            .catch((e: unknown) => e)) as Error;
        // The whole import aborts (the hung writer may still hold the lock), not just the source.
        expect(err.message).toContain("source 'antigravity' exceeded its 20ms budget");
        expect(err.message).toContain('remaining sources not started');
        // 1144 R2: the abort now names the proportionate forms as well as the budget.
        expect(err.message).toContain(
            '; for one session use --source antigravity --file <path>; narrow with --root <dir>; ' +
                'for a deliberate full replay pass --source-timeout none',
        );
        expect(svc.attempted).toEqual(['antigravity']);
    });

    test('task 0813 R2: explicit unlimited arms no timer — null is never coerced to the ten-minute default', async () => {
        // A source that finishes AFTER any plausible short deadline but well under the
        // ten-minute default: under explicit `null` it must complete untouched.
        class SlowImportService extends HistoryService {
            override async import(
                source: string,
                opts: { file?: string; root?: string; mode?: string; dryRun?: boolean } = {},
            ): Promise<Awaited<ReturnType<HistoryService['import']>>> {
                await Bun.sleep(40);
                return super.import(source, opts);
            }
        }
        const svc = new SlowImportService(makeCtx());
        // Spy on the timer seam: if the null policy were silently coerced to the
        // 600000ms default, the old caller-side race would arm exactly that timer.
        const originalSetTimeout = globalThis.setTimeout;
        let sawDefaultTimer = false;
        globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
            if (ms === 600_000) sawDefaultTimer = true;
            return originalSetTimeout(fn as Parameters<typeof originalSetTimeout>[0], ms, ...rest);
        }) as typeof setTimeout;
        try {
            const result = await svc.importAll({
                sources: ['claude'],
                mode: 'incremental',
                root: emptyRoot(),
                sourceTimeout: null,
            });
            expect(result.entries.map((e) => e.status)).toEqual(['empty']);
            expect(result.warnings.some((w) => w.code === 'source-timeout')).toBe(false);
        } finally {
            globalThis.setTimeout = originalSetTimeout;
        }
        expect(sawDefaultTimer).toBe(false);
    });

    test('task 0813 R3: the exported application default stays ten minutes', () => {
        expect(DEFAULT_SOURCE_TIMEOUT_MS).toBe(600_000);
    });
});

describe('importAll rollup-refresh failure surfacing (task 0807 R1)', () => {
    test('a rejecting rollup refresh becomes a warning plus a failed marker, not a swallowed error', async () => {
        const ctx = makeCtx();
        const db = await ctx.getDb();
        // Force refreshHistoryRollups to reject: drift the recorded importer schema
        // version so checkImporterSchemaVersion throws HistorySchemaVersionMismatchError.
        await db.run(
            `UPDATE "__spur_cli_migrations" SET id = 'importer_schema@0.0.0-bogus' WHERE id LIKE 'importer_schema@%'`,
        );
        const svc = new HistoryService(ctx);
        const result = await svc.importAll({ sources: ['claude'], mode: 'incremental', root: emptyRoot() });
        // The failed refresh is surfaced on the fan-out, never swallowed.
        expect(result.rollupRefresh?.status).toBe('failed');
        expect(result.rollupRefresh?.error).toContain('History schema version mismatch');
        const warning = result.warnings.find((w) => w.code === 'rollup-refresh-failed');
        expect(warning?.detail).toContain('board rollup refresh failed after import');
        // The import itself still succeeded — the fan-out entries stay data-plane truth.
        expect(result.entries.map((e) => e.source)).toEqual(['claude']);
    });
});

describe('import scope reporting (task 1144 R1/R2)', () => {
    /** A source that never settles, so a tiny injected budget fires the caller-side deadline. */
    class HangingScopeService extends HistoryService {
        override async import(
            _source: string,
            _opts: { file?: string; root?: string; mode?: string; dryRun?: boolean } = {},
        ): Promise<Awaited<ReturnType<HistoryService['import']>>> {
            return new Promise(() => {});
        }
    }

    const mb = (bytes: number): string => (bytes / (1024 * 1024)).toFixed(1);
    const jsonl = (id: string, content: string): string =>
        `${JSON.stringify({ id, timestamp: '2026-05-30T00:00:00.000Z', content })}\n`;

    test('R1/AC1 — --file reports one file and its byte size before the import, and the coverage entry carries the same scope', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-hist-scope-file-'));
        const file = join(dir, 'session.jsonl');
        const body = jsonl('m1', 'hello');
        writeFileSync(file, body);
        const bytes = Buffer.byteLength(body);
        const lines: string[] = [];
        const svc = new HistoryService(makeCtx());
        try {
            const result = await svc.importAll({
                sources: ['codex'],
                file,
                mode: 'force-file',
                sourceTimeout: 4321,
                onScope: (line) => lines.push(line),
            });
            expect(lines).toEqual([
                `history import: codex scope ≈ 1 files, ${mb(bytes)} MB (mode force-file, budget 4321)`,
            ]);
            expect(result.entries.find((e) => e.source === 'codex')?.scope).toEqual({ files: 1, bytes });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('R1/AC1 — --root counts every **/*.jsonl under the root and sums their bytes, ignoring other files', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-hist-scope-root-'));
        mkdirSync(join(dir, 'nested'), { recursive: true });
        const bodyA = jsonl('a', 'a');
        const bodyB = jsonl('b', 'bb');
        const bodyC = jsonl('c', 'ccc');
        writeFileSync(join(dir, 'a.jsonl'), bodyA);
        writeFileSync(join(dir, 'nested', 'b.jsonl'), bodyB);
        writeFileSync(join(dir, 'nested', 'c.jsonl'), bodyC);
        writeFileSync(join(dir, 'notes.txt'), 'not part of the scope walk');
        const bytes = Buffer.byteLength(bodyA) + Buffer.byteLength(bodyB) + Buffer.byteLength(bodyC);
        const lines: string[] = [];
        const svc = new HistoryService(makeCtx());
        try {
            const result = await svc.importAll({
                sources: ['codex'],
                root: dir,
                mode: 'incremental',
                onScope: (line) => lines.push(line),
            });
            expect(lines).toEqual([
                `history import: codex scope ≈ 3 files, ${mb(bytes)} MB (mode incremental, budget 600000)`,
            ]);
            expect(result.entries.find((e) => e.source === 'codex')?.scope).toEqual({ files: 3, bytes });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('R1 — with neither --file nor --root the scope covers the discovered run-session root', async () => {
        const home = mkdtempSync(join(tmpdir(), 'spur-hist-scope-home-'));
        const cwd = mkdtempSync(join(tmpdir(), 'spur-hist-scope-cwd-'));
        const agentDir = join(cwd, '.spur', 'run', 'run-1144', 'agent-sessions', 'claude');
        mkdirSync(agentDir, { recursive: true });
        const body = jsonl('m1', 'discovered');
        writeFileSync(join(agentDir, 'sess.jsonl'), body);
        const bytes = Buffer.byteLength(body);
        const lines: string[] = [];
        const svc = new HistoryService({ ...makeCtx(), historyHome: home, cwd });
        try {
            const result = await svc.importAll({
                sources: ['claude'],
                mode: 'incremental',
                onScope: (line) => lines.push(line),
            });
            expect(lines).toEqual([
                `history import: claude scope ≈ 1 files, ${mb(bytes)} MB (mode incremental, budget 600000)`,
            ]);
            expect(result.entries.find((e) => e.source === 'claude')?.scope).toEqual({ files: 1, bytes });
        } finally {
            rmSync(home, { recursive: true, force: true });
            rmSync(cwd, { recursive: true, force: true });
        }
    });

    test('R1 — a missing root reports a zero scope instead of failing the walk', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-hist-scope-missing-'));
        const lines: string[] = [];
        const svc = new HistoryService(makeCtx());
        try {
            const result = await svc.importAll({
                sources: ['pi'],
                root: join(dir, 'does-not-exist'),
                mode: 'incremental',
                onScope: (line) => lines.push(line),
            });
            expect(lines).toEqual(['history import: pi scope ≈ 0 files, 0.0 MB (mode incremental, budget 600000)']);
            expect(result.entries.find((e) => e.source === 'pi')?.scope).toEqual({ files: 0, bytes: 0 });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('R1 — opencode scope is the size of the source database file', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-hist-scope-opencode-'));
        const sourceDatabase = join(dir, 'opencode.db');
        writeFileSync(sourceDatabase, 'x'.repeat(2048));
        const lines: string[] = [];
        const svc = new HistoryService({ ...makeCtx(), openCodeSourceDatabase: sourceDatabase });
        try {
            // The bogus database fails the import itself; the scope line is emitted before it runs.
            await svc
                .importAll({ sources: ['opencode'], mode: 'incremental', onScope: (line) => lines.push(line) })
                .catch(() => {});
            expect(lines).toEqual([
                `history import: opencode scope ≈ 1 files, ${mb(2048)} MB (mode incremental, budget 600000)`,
            ]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('R2 — the per-source source-timeout warning keeps its code and carries the remedy', async () => {
        const svc = new HangingScopeService(makeCtx());
        const isolated = svc as unknown as {
            importOneIsolated(
                source: string,
                opts: unknown,
                timeoutMs: number,
                runStartedAt: string,
            ): Promise<{ sourceWarnings: Array<{ code: string; detail?: string }> }>;
        };
        const { sourceWarnings } = await isolated.importOneIsolated(
            'antigravity',
            { mode: 'incremental', root: emptyRoot() },
            20,
            new Date().toISOString(),
        );
        const warning = sourceWarnings.find((w) => w.code === 'source-timeout');
        expect(warning?.code).toBe('source-timeout');
        expect(warning?.detail).toContain(
            '; for one session use --source antigravity --file <path>; narrow with --root <dir>; ' +
                'for a deliberate full replay pass --source-timeout none',
        );
    });

    test('R1 — the O(stat) walk over 5000 jsonl files stays cheap and the count is exact', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-hist-scope-bulk-'));
        const count = 5000;
        for (let i = 0; i < count; i++) writeFileSync(join(dir, `f${i}.jsonl`), '');
        const lines: string[] = [];
        const svc = new HistoryService(makeCtx());
        try {
            const startedAt = Date.now();
            const result = await svc.importAll({
                sources: ['claude'],
                root: dir,
                mode: 'incremental',
                sourceTimeout: null,
                onScope: (line) => lines.push(line),
            });
            const elapsedMs = Date.now() - startedAt;
            expect(lines[0]).toContain(`history import: claude scope ≈ ${count} files, 0.0 MB`);
            expect(result.entries.find((e) => e.source === 'claude')?.scope?.files).toBe(count);
            // The design's failure inventory: the walk must not dominate the import. The
            // whole no-op import (walk + 5000 empty-file scans) stays well under this bound.
            expect(elapsedMs).toBeLessThan(5000);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('HistoryService.readHistoryHealth (task 1178 R3)', () => {
    test('returns null (unavailable) when a required table is absent', async () => {
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            const svc = new HistoryService(makeCtx());
            expect(await svc.readHistoryHealth({ date: '2026-09-01', db })).toBeNull();
        } finally {
            db.close();
        }
    });

    test('returns a measured zero (not null) when the tables exist but are empty', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            const svc = new HistoryService(makeCtx());
            const reading = await svc.readHistoryHealth({ date: '2026-09-01', db });
            expect(reading).toEqual({ toolCalls: 0, toolErrors: 0, errorRatePct: 0, loops: [] });
        } finally {
            db.close();
        }
    });

    test('filters loops and tool totals to the requested day', async () => {
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            for (const [startedAt, repeats, tool] of [
                ['2026-09-01T10:00:00Z', 4, 'grep'],
                ['2026-09-02T10:00:00Z', 9, 'read'],
                [null, 3, 'bash'],
            ] as const) {
                await db.run(
                    `INSERT INTO history_board_loop_findings (source, session_id, model, started_at, tool_name, args_digest, repeats, first_seq, last_seq)
                     VALUES ('claude', ?, 'm', ?, ?, 'digest', ?, 1, ?)`,
                    `s-${tool}`,
                    startedAt,
                    tool,
                    repeats,
                    repeats,
                );
            }
            for (const [bucket, calls, errors] of [
                ['2026-09-01T10:00:00Z', 100, 20],
                ['2026-09-02T10:00:00Z', 7, 7],
            ] as const) {
                await db.run(
                    `INSERT INTO history_board_tool_5m (bucket_start, session_id, source, model, tool_name, skill_name, fresh_input_tokens_alloc, cache_read_tokens_alloc, output_tokens_alloc, calls, errors, duration_ms)
                     VALUES (?, 's', 'claude', 'm', 'tool', '', 0, 0, 0, ?, ?, 0)`,
                    bucket,
                    calls,
                    errors,
                );
            }

            const svc = new HistoryService(makeCtx());
            const reading = await svc.readHistoryHealth({ date: '2026-09-01', db });
            expect(reading?.toolCalls).toBe(100);
            expect(reading?.toolErrors).toBe(20);
            expect(reading?.errorRatePct).toBeCloseTo(20);
            // Untimed findings stay in the daily view; another day's finding and tool bucket drop out.
            expect(reading?.loops.map((l) => l.toolName).sort()).toEqual(['bash', 'grep']);
            expect(reading?.loops.find((l) => l.toolName === 'grep')?.repeats).toBe(4);
        } finally {
            db.close();
        }
    });

    test('readHistoryHealth(dbPath) reads a real file database', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-hist-health-'));
        const dbPath = join(dir, 'spur.db');
        const db = await createMigratedDb({ url: dbPath });
        await db.run(
            `INSERT INTO history_board_tool_5m (bucket_start, session_id, source, model, tool_name, skill_name, fresh_input_tokens_alloc, cache_read_tokens_alloc, output_tokens_alloc, calls, errors, duration_ms)
             VALUES ('2026-09-01T10:00:00Z', 's', 'claude', 'm', 'tool', '', 0, 0, 0, 5, 1, 0)`,
        );
        db.close();
        try {
            const reading = await readHistoryHealth({ date: '2026-09-01', dbPath });
            expect(reading?.toolCalls).toBe(5);
            expect(reading?.toolErrors).toBe(1);
            expect(await readHistoryHealth({ date: '2026-09-01', dbPath: join(dir, 'missing.db') })).toBeNull();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

// ─── feature E11 / task 1471: dsh (deepseek) is enrolled ──────────────────────────────────────
describe('deepseek enrolment (1471, feature E11 R1)', () => {
    /** A v4 dsh session with user and assistant messages, a tool call, and a torn tail. */
    function dshHome(): string {
        const home = mkdtempSync(join(tmpdir(), 'spur-dsh-home-'));
        const dir = join(home, '.dsh', 'sessions', '--tmp--proj--', 'session-11111111-2222-4333-8444-555555555555');
        mkdirSync(dir, { recursive: true });
        const lines = [
            JSON.stringify({
                type: 'session',
                version: 4,
                id: '11111111-2222-4333-8444-555555555555',
                createdAt: 1795501024185,
                cwd: '/tmp/proj',
                isSeeded: false,
            }),
            JSON.stringify({
                type: 'user/message',
                seq: 1,
                time: 1795501024200,
                data: { message: { role: 'user', id: 'm-1', content: [{ type: 'text', text: 'from dsh' }] } },
            }),
            JSON.stringify({
                type: 'assistant/message',
                seq: 2,
                time: 1795501024300,
                data: {
                    message: {
                        role: 'assistant',
                        id: 'm-2',
                        content: [
                            { type: 'text', text: 'dsh answers' },
                            { type: 'tool-call', id: 'dsh-call', name: 'read', arguments: '{"file":"fixture"}' },
                        ],
                        source: { provider: 'deepseek', model: 'deepseek-v4' },
                        usage: { input_tokens: 7, output_tokens: 3 },
                    },
                },
            }),
            '{"type":"user/message","seq":3,"time":1795501024',
        ];
        writeFileSync(join(dir, 'session.v4.jsonl'), `${lines.join('\n')}\n`);
        return home;
    }

    test('imports a dsh session tree, attributed to deepseek, tolerating a torn tail', async () => {
        const home = dshHome();
        const ctx = makeCtx();
        const svc = new HistoryService(ctx);
        try {
            const first = await svc.importAll({ sources: ['deepseek'], root: home, mode: 'full' });
            const entry = first.entries.find((e) => e.source === 'deepseek');
            expect(entry?.status).toBe('ok');
            expect(first.exitCode).toBe(0);
            const db = await ctx.getDb();
            const messages = await db.queryAll<{ role: string; content_text: string; session_id: string }>(
                "SELECT role, content_text, session_id FROM history_message WHERE session_id = '11111111-2222-4333-8444-555555555555' ORDER BY seq",
            );
            // The session header is bookkeeping (`meta`); the two message records follow it.
            expect(messages.map((row) => row.role)).toEqual(['meta', 'user', 'assistant']);
            expect(messages[1]?.content_text).toBe('from dsh');
            expect(entry?.toolCalls).toBe(1);
            const tools = await db.queryAll(
                `SELECT t.source, t.call_id, t.tool_name, m.role
                 FROM history_tool_call t JOIN history_message m ON m.record_hash = t.message_hash`,
            );
            expect(tools).toEqual([{ source: 'deepseek', call_id: 'dsh-call', tool_name: 'read', role: 'assistant' }]);

            // Idempotent: a second full import of the same tree adds no rows.
            const before = await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM history_message');
            await svc.importAll({ sources: ['deepseek'], root: home, mode: 'full' });
            const after = await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM history_message');
            expect(after?.n).toBe(before?.n ?? -1);
            expect(await db.queryFirst('SELECT COUNT(*) AS n FROM history_tool_call')).toEqual({ n: 1 });
        } finally {
            rmSync(home, { recursive: true, force: true });
        }
    });
});

describe('HistoryService.analyze failure clusters (1622 R1-R3)', () => {
    const WINDOW: ArtifactSelector = {
        since: '2026-12-17T00:00:00.000Z',
        until: '2026-12-17T23:59:59.999Z',
        sources: null,
        sessionId: null,
        runId: null,
        taskWbs: null,
    };

    async function seededCtx() {
        const ctx = makeCtx();
        const db = await ctx.getDb();
        const inMs = Date.parse('2026-12-17T12:00:00.000Z');
        for (const [i, runId] of ['run-1', 'run-2', 'run-3'].entries()) {
            await db.run(
                'INSERT INTO runs (id, workflow_name, mode, status, started_at, completed_at, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                runId,
                'task-pipeline',
                'state-machine',
                i < 2 ? 'failed' : 'done',
                inMs,
                inMs + i,
                '{}',
                inMs,
                inMs,
            );
            await db.run(
                'INSERT INTO task_run_links (id, wbs, run_id, kind, created_at) VALUES (?, ?, ?, ?, ?)',
                `l-${i}`,
                '1622',
                runId,
                'run',
                inMs,
            );
        }
        return ctx;
    }

    test('a plain window selector surfaces failureClusters with run ids and order-independent digest', async () => {
        const artifact = await new HistoryService(await seededCtx()).analyze(WINDOW);
        const cluster = artifact.failureClusters?.[0];
        expect(cluster?.category).toBe('workflow');
        expect(cluster?.ownerSurface).toBe('task-pipeline');
        expect(cluster?.count).toBe(2);
        expect(cluster?.failingRunIds).toEqual(['run-1', 'run-2']);
        expect(cluster?.passingRunIds).toEqual(['run-3']);
        expect(artifact.warnings.some((w) => w.code === 'failure-clusters')).toBe(false);

        // The artifact digest treats failureClusters as a set: a reordered copy digests identically.
        const reordered = {
            ...artifact,
            failureClusters: [...(artifact.failureClusters ?? [])].reverse().map((c) => ({ ...c })),
        };
        expect(semanticArtifactDigest(reordered)).toBe(semanticArtifactDigest(artifact));
    });

    test('a narrowed selector omits the fold with an explicit warning instead of widening', async () => {
        const artifact = await new HistoryService(await seededCtx()).analyze({
            ...WINDOW,
            sources: ['claude'],
        });
        expect('failureClusters' in artifact).toBe(false);
        expect(
            artifact.warnings.some((w) => w.code === 'failure-clusters' && w.detail === 'omitted-narrowed-selector'),
        ).toBe(true);
    });

    test('an empty corpus still emits an empty failureClusters array for a plain window', async () => {
        const artifact = await new HistoryService(makeCtx()).analyze(WINDOW);
        expect(artifact.failureClusters).toEqual([]);
    });
});
