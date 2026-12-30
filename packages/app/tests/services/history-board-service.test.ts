import { describe, expect, test } from 'bun:test';
import { historySessionItemSchema } from '@gobing-ai/spur-contracts';
import { applyCliMigrations, CLI_SCHEMA_SQL } from '@gobing-ai/spur-domain';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import { refreshHistoryRollups } from '../../src/services/history-analysis-service';
import { LiveHistoryBoardService, toolCategory } from '../../src/services/history-board-service';

async function setupTestDb(): Promise<DbAdapter> {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    for (const statement of CLI_SCHEMA_SQL.split(';')
        .map((s) => s.trim())
        .filter(Boolean)) {
        await adapter.exec(statement);
    }
    await applyCliMigrations(adapter);
    return adapter;
}

async function seedCorpus(
    db: DbAdapter,
    sessionCount = 50,
    messagesPerSession = 10,
): Promise<{ messages: number; toolCalls: number }> {
    const sources = ['claude', 'codex', 'agy', 'omp', 'openclaw', 'hermes', 'grok', 'opencode', 'pi', 'deepseek'];
    const models = ['claude-opus-4.6', 'claude-sonnet-4.6', 'gpt-5.6-sol', 'gemini-3.0-flash'];
    // >15 distinct tools so topTools' displayed top-15 is a strict subset of all tools —
    // pins that share columns normalize over the displayed rows, not all tools.
    const tools = [
        'Read',
        'Write',
        'Edit',
        'Bash',
        'Glob',
        'Grep',
        'WebFetch',
        'WebSearch',
        'TodoWrite',
        'Task',
        'NotebookEdit',
        'MultiEdit',
        'ExitPlanMode',
        'SlashCommand',
        'KillShell',
        'TaskOutput',
        'AskFollowupQuestion',
        'ListMcpResources',
        'ReadMcpResource',
        'ToolSearch',
        'ContextCompile',
        'EnterWorktree',
        'ApplyPatch',
        'SnapshotMemory',
        'RouteAgent',
        'SummarizeSession',
    ];

    let messageTotal = 0;
    let toolCallTotal = 0;

    for (let s = 1; s <= sessionCount; s++) {
        const sessionId = `sess-${s}`;
        const source = sources[s % sources.length] ?? 'claude';
        const model = models[s % models.length] ?? 'claude-opus-4.6';

        for (let m = 1; m <= messagesPerSession; m++) {
            const recordHash = `msg-${s}-${m}`;
            const role = m % 2 === 1 ? 'user' : 'assistant';
            const ts = new Date(
                Date.now() - (sessionCount - s) * 3600 * 1000 - (messagesPerSession - m) * 60 * 1000,
            ).toISOString();

            await db.run(
                `INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq, turn_index,
                     role, record_type, disposition, ts, model, input_tokens, output_tokens, cost_usd,
                     cache_read_tokens, provenance, duration_ms, imported_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                recordHash,
                source,
                'test.jsonl',
                m,
                sessionId,
                m,
                Math.ceil(m / 2),
                role,
                'message',
                'ok',
                ts,
                model,
                role === 'assistant' ? 120 : 50,
                role === 'assistant' ? 80 : 0,
                0.001,
                role === 'assistant' ? 300 : 0,
                'agent',
                role === 'assistant' ? 450 : null,
                '2026-06-01T00:00:00Z',
            );
            messageTotal += 1;

            if (role === 'assistant') {
                const toolName = tools[(s + m) % tools.length] ?? 'Read';
                const toolHash = `tc-${s}-${m}`;
                await db.run(
                    `INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line,
                         session_id, seq, tool_name, args_digest, args_raw, status, duration_ms, imported_at)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                    toolHash,
                    recordHash,
                    source,
                    'test.jsonl',
                    1,
                    sessionId,
                    1,
                    toolName,
                    'hash-abc',
                    `{"action": "${toolName}"}`,
                    'success',
                    150,
                    '2026-06-01T00:00:00Z',
                );
                toolCallTotal += 1;
            }
        }
    }

    return { messages: messageTotal, toolCalls: toolCallTotal };
}

describe('LiveHistoryBoardService', () => {
    test('getSummary returns aggregated KPIs and time series', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 10, 6);
        const svc = new LiveHistoryBoardService({ db });

        const summary = await svc.getSummary({ range: '30d', bucket: '1d' });
        expect(summary.kpis.sessionsCount).toBe(10);
        expect(summary.kpis.totalBilledTokens).toBeGreaterThan(0);
        expect(summary.kpis.cacheSavedTokens).toBeGreaterThan(0);
        expect(summary.topModels.length).toBeGreaterThan(0);
        expect(summary.topSources.length).toBeGreaterThan(0);
        expect(summary.topTools.length).toBeGreaterThan(0);
        // Each share dimension must sum to ~100% over the displayed rows (≤0.75 drift from 0.1% rounding).
        for (const key of ['usageShare', 'timeShare', 'tokenShare'] as const) {
            const sum = summary.topTools.reduce((acc, t) => acc + (t[key] ?? 0), 0);
            expect(Math.abs(sum - 100)).toBeLessThan(1);
        }
        expect(summary.cacheEfficiency.hitRatio).toBeGreaterThan(0);
        expect(summary.cacheEfficiency.bySource?.length).toBeGreaterThan(0);
        expect(summary.cacheEfficiency.bySource?.[0]?.hitRatio).toBeGreaterThanOrEqual(0);
        expect(summary.previousKpis).not.toBeNull();

        // 1H range resolves to 1m bucket interval
        const summary1h = await svc.getSummary({ range: '1h' });
        expect(summary1h.cacheEfficiency.bySource).toBeDefined();

        // 4H range resolves to 1m bucket interval
        const summary4h = await svc.getSummary({ range: '4h' });
        expect(summary4h.cacheEfficiency.bySource).toBeDefined();
    });

    test('fresh unfiltered Summary across all four dimensions reads only rollup tables (no raw scans)', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 12, 6);
        // Add a mixed message: one non-skill and one skill tool call on the same message.
        const mixedTs = new Date(Date.now() - 3600_000).toISOString();
        await db.run(
            `INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq, turn_index,
                 role, record_type, disposition, ts, model, input_tokens, output_tokens, cache_read_tokens,
                 provenance, duration_ms, imported_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            'msg-skill-mixed',
            'claude',
            'test.jsonl',
            1,
            'sess-1',
            99,
            50,
            'assistant',
            'message',
            'ok',
            mixedTs,
            'claude-opus-4.6',
            300,
            90,
            100,
            'agent',
            100,
            '2026-06-01T00:00:00Z',
        );
        await db.run(
            `INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line,
                 session_id, seq, tool_name, args_digest, args_raw, status, duration_ms, imported_at)
             VALUES ('tc-mixed-1', 'msg-skill-mixed', 'claude', 'test.jsonl', 1, 'sess-1', 1, 'Read', 'h1',
                     '{"file": "a.ts"}', 'success', 10, '2026-06-01T00:00:00Z')`,
        );
        await db.run(
            `INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line,
                 session_id, seq, tool_name, args_digest, args_raw, status, duration_ms, imported_at)
             VALUES ('tc-mixed-2', 'msg-skill-mixed', 'claude', 'test.jsonl', 1, 'sess-1', 2, 'skill', 'h2',
                     '{"skill": "sp-code-testing"}', 'success', 20, '2026-06-01T00:00:00Z')`,
        );
        const refreshed = await refreshHistoryRollups(db);
        expect(refreshed.status).toBe('refreshed');

        const queries: string[] = [];
        const recording: DbAdapter = new Proxy(db, {
            get(target, prop) {
                const value = Reflect.get(target, prop, target);
                if (typeof prop === 'string' && ['queryAll', 'queryFirst', 'run', 'exec'].includes(prop)) {
                    return (sql: string, ...params: unknown[]) => {
                        queries.push(sql);
                        return (value as (...args: unknown[]) => unknown).call(target, sql, ...params);
                    };
                }
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });

        const svc = new LiveHistoryBoardService({ db: recording });
        for (const dimension of ['model', 'source', 'tool', 'skill'] as const) {
            const summary = await svc.getSummary({ range: '24h', bucket: '10m', dimension });
            expect(summary.kpis.totalBilledTokens).toBeGreaterThan(0);
            expect(summary.skillTimeSeries).toBeDefined();
            expect(summary.previousKpis).not.toBeNull();
            expect(summary.kpiTrend.length).toBe(30);
        }
        // Skill extras appear for non-skill dimensions too, from the rollup.
        const modelSummary = await svc.getSummary({ range: '24h', bucket: '10m', dimension: 'model' });
        const allSeries = modelSummary.skillTimeSeries.flatMap((p) => Object.keys(p.series));
        expect(allSeries).toContain('sp-code-testing');

        // The only tolerated raw-table reference is the freshness version probe: a
        // single-row `ORDER BY rowid DESC LIMIT 1` read, never a scan or aggregate.
        const rawReads = queries.filter(
            (sql) => /history_message|history_tool_call/.test(sql) && !sql.includes('ORDER BY rowid DESC LIMIT 1'),
        );
        expect(rawReads).toEqual([]);
    });

    test('dropdown filter selections (tools, skills, models, sources) execute via rollups without raw scans or errors', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 12, 6);
        await seedSkillCalls(db);
        await refreshHistoryRollups(db);

        const queries: string[] = [];
        const recording: DbAdapter = new Proxy(db, {
            get(target, prop) {
                const value = Reflect.get(target, prop, target);
                if (typeof prop === 'string' && ['queryAll', 'queryFirst', 'run', 'exec'].includes(prop)) {
                    return (sql: string, ...params: unknown[]) => {
                        queries.push(sql);
                        return (value as (...args: unknown[]) => unknown).call(target, sql, ...params);
                    };
                }
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });

        const svc = new LiveHistoryBoardService({ db: recording });

        // Tool filter: existing tool 'Read' and non-existent tool 'nonexistent_tool'
        const toolSummary = await svc.getSummary({ range: '4h', tools: ['Read'] });
        expect(toolSummary.kpis.sessionsCount).toBeGreaterThan(0);
        expect(toolSummary.topTools.length).toBeGreaterThan(0);
        expect(toolSummary.topTools.some((t) => t.id === 'Read')).toBe(true);
        expect(toolSummary.toolTimeSeries?.length).toBeGreaterThan(0);
        expect(toolSummary.modelTimeSeries?.length).toBeGreaterThan(0);
        expect(toolSummary.sourceTimeSeries?.length).toBeGreaterThan(0);

        const missingToolSummary = await svc.getSummary({ range: '4h', tools: ['nonexistent_tool'] });
        expect(missingToolSummary.kpis.sessionsCount).toBe(0);
        expect(missingToolSummary.topTools).toEqual([]);

        // Explicitly seed a session with 'run_terminal_command'
        const nowTs = new Date(Date.now() - 30 * 60 * 1000).toISOString();
        await db.run(
            `INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq, turn_index,
                 role, record_type, disposition, ts, model, input_tokens, output_tokens, cache_read_tokens,
                 provenance, duration_ms, imported_at)
             VALUES ('msg-rtc-1', 'opencode', 'test.jsonl', 1, 'sess-rtc-1', 1, 1, 'assistant', 'message', 'ok',
                     ?, 'claude-sonnet-4', 500, 200, 100, 'agent', 120, '2026-08-31T00:00:00Z')`,
            nowTs,
        );
        await db.run(
            `INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line,
                 session_id, seq, tool_name, args_digest, args_raw, status, duration_ms, imported_at)
             VALUES ('tc-rtc-1', 'msg-rtc-1', 'opencode', 'test.jsonl', 1, 'sess-rtc-1', 1, 'run_terminal_command',
                     'h-rtc', '{"command": "ls"}', 'success', 50, '2026-08-31T00:00:00Z')`,
        );
        await refreshHistoryRollups(db);

        const rtcSummary = await svc.getSummary({ range: '4h', tools: ['run_terminal_command'] });
        expect(rtcSummary.kpis.sessionsCount).toBe(1);
        expect(rtcSummary.kpis.totalBilledTokens).toBe(700);
        expect(rtcSummary.topTools.map((t) => t.id)).toEqual(['run_terminal_command']);
        expect(rtcSummary.toolTimeSeries?.length).toBeGreaterThan(0);
        expect(rtcSummary.toolTimeSeries?.some((p) => p.series.run_terminal_command === 700)).toBe(true);
        expect(rtcSummary.modelTimeSeries?.length).toBeGreaterThan(0);
        expect(rtcSummary.modelTimeSeries?.some((p) => p.series['claude-sonnet-4'] === 700)).toBe(true);
        expect(rtcSummary.modelTimeSeries?.some((p) => p.gainRatio === 25)).toBe(true);
        expect(rtcSummary.sourceTimeSeries?.length).toBeGreaterThan(0);
        expect(rtcSummary.sourceTimeSeries?.some((p) => p.series.opencode === 700)).toBe(true);

        // Skill filter: 'sp-code-testing' and missing skill
        const skillSummary = await svc.getSummary({ range: '4h', skills: ['sp-code-testing'] });
        expect(skillSummary.kpis.sessionsCount).toBeGreaterThan(0);

        // Model and Source filters
        const modelSummary = await svc.getSummary({ range: '4h', models: ['claude-opus-4.6'] });
        expect(modelSummary.kpis.sessionsCount).toBeGreaterThan(0);

        const sourceSummary = await svc.getSummary({ range: '4h', sources: ['claude'] });
        expect(sourceSummary.kpis.sessionsCount).toBeGreaterThan(0);

        // Filtered Sessions and Insights queries
        const toolSessions = await svc.getSessions({ filter: { tools: ['Read'] }, page: 1, pageSize: 20 });
        expect(toolSessions.items.length).toBeGreaterThan(0);

        const toolInsights = await svc.getInsights({ tools: ['Read'] });
        expect(toolInsights).toBeDefined();

        // Ensure all filtered queries hit rollup tables rather than raw message/tool scans
        const rawScans = queries.filter(
            (sql) =>
                /FROM history_message|FROM history_tool_call/.test(sql) && !sql.includes('ORDER BY rowid DESC LIMIT 1'),
        );
        expect(rawScans).toEqual([]);
    });

    test('getTimeline returns session metadata and blocks', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 5, 6);
        const svc = new LiveHistoryBoardService({ db });

        const timeline = await svc.getTimeline({ mode: 'session', source: 'codex', sessionId: 'sess-1' });
        expect(timeline.scope.sessionId).toBe('sess-1');
        expect(timeline.scope.messageCount).toBe(6);
        expect(timeline.scope.toolCallCount).toBe(3);
        expect(timeline.blocks.length).toBe(3);
        expect(timeline.blocks[0]?.events.length).toBe(3);
        expect(timeline.blocks[0]?.events.map(({ eventType, kind }) => ({ eventType, kind }))).toEqual([
            { eventType: 'message', kind: 'user' },
            { eventType: 'message', kind: 'assistant' },
            { eventType: 'tool', kind: 'bash' },
        ]);
        // Check prompt token telemetry on user event
        expect(timeline.blocks[0]?.events[0]?.promptTokens).toBeDefined();
        expect(timeline.blocks[0]?.events[0]?.promptTokens?.billedTokens).toBeGreaterThan(0);
    });

    test('consolidated timeline keeps same-id sessions and prompt attribution source-safe', async () => {
        const db = await setupTestDb();
        await db.exec(`INSERT INTO history_message (
            record_hash, source, source_file, source_line, session_id, seq, turn_index, role,
            record_type, disposition, ts, model, input_tokens, output_tokens, cache_read_tokens,
            content_text, provenance, imported_at
        ) VALUES
            ('agy-user', 'agy', 'agy.jsonl', 1, 'shared-id', 1, 1, 'user', 'message', 'ok',
             '2026-08-23T10:00:00Z', NULL, NULL, NULL, NULL, 'agy prompt', 'ambient', '2026-08-23T12:00:00Z'),
            ('agy-assistant', 'agy', 'agy.jsonl', 2, 'shared-id', 2, 1, 'assistant', 'message', 'ok',
             '2026-08-23T10:00:01Z', 'gemini-3-pro', 10, 2, 5, 'agy reply', 'ambient', '2026-08-23T12:00:00Z'),
            ('codex-user', 'codex', 'codex.jsonl', 1, 'shared-id', 1, 1, 'user', 'message', 'ok',
             '2026-08-23T10:00:02Z', NULL, NULL, NULL, NULL, 'codex prompt', 'ambient', '2026-08-23T12:00:00Z'),
            ('codex-assistant', 'codex', 'codex.jsonl', 2, 'shared-id', 2, 1, 'assistant', 'message', 'ok',
             '2026-08-23T10:00:03Z', 'gpt-5.6-sol', 100, 20, 50, 'codex reply', 'ambient', '2026-08-23T12:00:00Z')`);

        const timeline = await new LiveHistoryBoardService({ db }).getTimeline({ mode: 'consolidated' });
        expect(timeline.scope.sessionCount).toBe(2);
        expect(timeline.scope.tokens).toMatchObject({ billedTokens: 132, cacheReadTokens: 55 });
        expect(timeline.blocks.map((block) => block.key)).toEqual(['agy:::shared-id:::1', 'codex:::shared-id:::1']);
        const agyPrompt = timeline.blocks[0]?.events.find((event) => event.kind === 'user');
        const codexPrompt = timeline.blocks[1]?.events.find((event) => event.kind === 'user');
        expect(agyPrompt?.promptTokens).toMatchObject({ freshInputTokens: 10, cacheReadTokens: 5, outputTokens: 2 });
        expect(codexPrompt?.promptTokens).toMatchObject({
            freshInputTokens: 100,
            cacheReadTokens: 50,
            outputTokens: 20,
        });
    });

    test('sentinel session ids stay out of navigable session projections', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 2, 2);
        await db.run(
            `INSERT INTO history_message (
                 record_hash, source, source_file, source_line, session_id, seq, role,
                 record_type, disposition, ts, provenance, imported_at
             ) VALUES ('unknown-message', 'agy', 'legacy.jsonl', 1, 'unknown', 1, 'assistant',
                       'message', 'ok', '2026-08-21T00:00:00Z', 'agent', '2026-08-21T00:00:00Z')`,
        );
        await db.run(
            `INSERT INTO history_message (
                 record_hash, source, source_file, source_line, session_id, seq, role,
                 record_type, disposition, ts, provenance, imported_at
             ) VALUES ('generic-session-message', 'agy', 'legacy.jsonl', 2, 'session', 2, 'assistant',
                       'message', 'ok', '2026-08-21T00:00:01Z', 'agent', '2026-08-21T00:00:01Z')`,
        );
        const svc = new LiveHistoryBoardService({ db });

        const sessions = await svc.getSessions({ page: 1, pageSize: 20 });
        expect(sessions.total).toBe(2);
        expect(sessions.items.some((session) => session.id === 'unknown')).toBe(false);
        await expect(svc.getTimeline({ mode: 'session', source: 'agy', sessionId: 'unknown' })).rejects.toThrow(
            'History session not found',
        );
        await expect(svc.getTimeline({ mode: 'session', source: 'agy', sessionId: 'session' })).rejects.toThrow(
            'History session not found',
        );
    });

    test('getSessions returns sorted paginated session items', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 25, 4);
        const svc = new LiveHistoryBoardService({ db });

        const sessions = await svc.getSessions({ page: 1, pageSize: 10, sortBy: 'billedTokens', sortDir: 'desc' });
        expect(sessions.total).toBe(25);
        expect(sessions.items.length).toBe(10);
        expect(sessions.page).toBe(1);
        expect(sessions.pageSize).toBe(10);
    });

    test('getSessions narrows a mixed corpus to dsh on both read paths', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 12, 2);
        const svc = new LiveHistoryBoardService({ db });
        const page = { page: 1, pageSize: 20 };
        expect((await svc.getSessions(page)).total).toBe(12);

        const filtered = { ...page, filter: { sources: ['deepseek'] } };
        const fallback = await svc.getSessions(filtered);
        expect(fallback.total).toBe(1);
        expect(fallback.items.map((session) => session.source)).toEqual(['deepseek']);

        await refreshHistoryRollups(db);
        const materialized = await svc.getSessions(filtered);
        expect(materialized.total).toBe(1);
        expect(materialized.items.map((session) => session.source)).toEqual(['deepseek']);
    });

    test('getInsights returns loops, heavy sessions, slow steps, and model comparison', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 10, 6);
        const svc = new LiveHistoryBoardService({ db });

        const insights = await svc.getInsights();
        expect(insights.heavySessions.length).toBeGreaterThan(0);
        expect(insights.modelComparison.length).toBeGreaterThan(0);
    });

    test('getSources returns overview and 10 agent heatmaps, dsh among them', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 18, 4);
        const svc = new LiveHistoryBoardService({ db });

        const sources = await svc.getSources();
        expect(sources.agents.length).toBe(10);
        expect(sources.roots.length).toBe(10);
        expect(sources.overview.totalSessions).toBeGreaterThan(0);
        expect(sources.agents.find((agent) => agent.id === 'agy')?.sessionCount).toBeGreaterThan(0);
        // 1472 R1/R3: the dsh descriptor is frozen here and its rows are the deepseek ones.
        const dsh = sources.agents.find((agent) => agent.id === 'deepseek');
        expect(dsh).toMatchObject({
            name: 'DeepSeek dsh',
            color: '#65a30d',
            filePattern: 'session.v{3,4}.jsonl[.zstd]',
        });
        expect(dsh?.sessionCount).toBeGreaterThan(0);
        // The roots come from the same descriptor, so the dsh path is listed there too.
        expect(sources.roots.some((root) => root.path === '~/.dsh/sessions/')).toBe(true);
    });

    test('getSources folds in messages imported since the last rollup refresh', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 12, 4);
        await refreshHistoryRollups(db);
        const svc = new LiveHistoryBoardService({ db });

        const before = await svc.getSources();
        const codexBefore = before.agents.find((a) => a.id === 'codex');
        expect(codexBefore).toBeDefined();

        // A new message AFTER the rollup watermark makes the rollups stale; the bounded
        // delta scan must fold it into the materialized read (exact, no full-corpus scan).
        const now = new Date().toISOString();
        await db.run(
            `INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq, turn_index,
                 role, record_type, disposition, ts, model, input_tokens, output_tokens, cache_read_tokens,
                 provenance, duration_ms, imported_at)
             VALUES ('delta-1', 'codex', 'delta.jsonl', 1, 'sess-delta', 1, 1, 'assistant', 'message', 'ok', ?, 'gpt-5.6-sol',
                     300, 75, 150, 'agent', 100, ?)`,
            now,
            now,
        );
        await db.run(
            `INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line,
                 session_id, seq, tool_name, args_digest, args_raw, status, duration_ms, imported_at)
             VALUES ('delta-tc', 'delta-1', 'codex', 'delta.jsonl', 1, 'sess-delta', 1, 'Read', 'h', '{}', 'success', 10, ?)`,
            now,
        );
        // Advance the checkpoint so the rollups read as stale (new version vs meta).
        await db.run(
            `UPDATE history_import_checkpoint SET last_imported_line = 2, updated_at = ? WHERE source = 'codex'`,
            now,
        );

        const after = await svc.getSources();
        const codexAfter = after.agents.find((a) => a.id === 'codex');
        expect(codexAfter).toBeDefined();
        // 300 fresh + 75 output added to the codex total; cache is tracked separately.
        expect(codexAfter?.totalTokens).toBe((codexBefore?.totalTokens ?? 0) + 375);
        expect(codexAfter?.sessionCount).toBe((codexBefore?.sessionCount ?? 0) + 1);
        expect(codexAfter?.cacheSavedTokens).toBe((codexBefore?.cacheSavedTokens ?? 0) + 150);
        // The delta lands on today's heatmap cell.
        const today = now.slice(0, 10);
        const heatCell = codexAfter?.heatmapDays.find((d) => d.date === today);
        expect(heatCell && heatCell.tokens > 0).toBe(true);
    });

    test('triggerImport returns pending job status', async () => {
        const svc = new LiveHistoryBoardService({
            triggerImport: async (mode) => ({
                runId: 'history-refresh-test',
                status: 'queued',
                message: `${mode} import queued`,
            }),
        });
        const res = await svc.triggerImport('incremental');
        expect(res.status).toBe('queued');
    });

    test('fresh-rollup latency regression: median of 5 serial reads <50ms per tab (50 sessions, 500 messages, 252 tool calls incl. 2 skill)', async () => {
        const db = await setupTestDb();
        const stats = await seedCorpus(db, 50, 10);
        expect(stats.messages).toBe(500);
        expect(stats.toolCalls).toBe(250);
        await seedSkillCalls(db);
        await refreshHistoryRollups(db);

        const svc = new LiveHistoryBoardService({
            db,
            triggerImport: async () => ({ runId: 'history-refresh-benchmark', status: 'queued', message: 'queued' }),
        });

        const reads: [string, () => Promise<unknown>][] = [
            ['summary:model', () => svc.getSummary({ range: '30d', bucket: '1d', dimension: 'model' })],
            ['summary:source', () => svc.getSummary({ range: '30d', bucket: '1d', dimension: 'source' })],
            ['summary:tool', () => svc.getSummary({ range: '30d', bucket: '1d', dimension: 'tool' })],
            ['summary:skill', () => svc.getSummary({ range: '30d', bucket: '1d', dimension: 'skill' })],
            ['timeline', () => svc.getTimeline({ mode: 'session', source: 'codex', sessionId: 'sess-1' })],
            ['sessions', () => svc.getSessions({ page: 1, pageSize: 20 })],
            ['insights', () => svc.getInsights()],
            ['sources', () => svc.getSources()],
        ];
        // triggerImport is excluded from the latency matrix: it is a job enqueue, not a read path.

        for (const [name, read] of reads) {
            await read(); // warm cache/prepared statements once, then sample serially
            const samples: number[] = [];
            for (let i = 0; i < 5; i++) {
                const t0 = performance.now();
                await read();
                samples.push(performance.now() - t0);
            }
            const mid = median(samples);
            expect(
                mid,
                `${name} median ${mid.toFixed(1)}ms of [${samples.map((s) => s.toFixed(1)).join(', ')}]`,
            ).toBeLessThan(50);
        }
    });

    test('deterministic access paths: fresh Sessions/Insights/Sources hit only rollups; no tab leaks currency fields', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 12, 6); // raw rows carry cost_usd = 0.001
        await seedSkillCalls(db);
        await refreshHistoryRollups(db);

        const queries: string[] = [];
        let tag = '';
        const recording: DbAdapter = new Proxy(db, {
            get(target, prop) {
                const value = Reflect.get(target, prop, target);
                if (typeof prop === 'string' && ['queryAll', 'queryFirst', 'run', 'exec'].includes(prop)) {
                    return (sql: string, ...params: unknown[]) => {
                        queries.push(`${tag}::${sql}`);
                        return (value as (...args: unknown[]) => unknown).call(target, sql, ...params);
                    };
                }
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });

        const svc = new LiveHistoryBoardService({ db: recording });
        const responses: Record<string, unknown> = {};
        const read = async (name: string, fn: () => Promise<unknown>) => {
            tag = name;
            try {
                responses[name] = await fn();
            } finally {
                tag = '';
            }
        };
        await read('summary', () => svc.getSummary({ range: '24h', bucket: '10m' }));
        await read('sessions', () => svc.getSessions({ page: 1, pageSize: 20 }));
        await read('insights', () => svc.getInsights());
        await read('sources', () => svc.getSources());
        await read('timeline', () => svc.getTimeline({ mode: 'session', source: 'codex', sessionId: 'sess-1' }));

        // Timeline is the documented indexed raw-read exception; the other four must not
        // touch history_message/history_tool_call beyond the single-row freshness probe.
        const rawReads = queries.filter(
            (entry) =>
                !entry.startsWith('timeline::') &&
                /history_message|history_tool_call/.test(entry) &&
                !entry.includes('ORDER BY rowid DESC LIMIT 1') &&
                // 0817: header chip reads the live last-import scalar (single MAX probe).
                !entry.includes('MAX(imported_at)'),
        );
        expect(rawReads).toEqual([]);

        // Recursively: no Board response key matches cost/currency naming despite cost_usd in raw rows.
        for (const [tab, response] of Object.entries(responses)) {
            expect(forbiddenCurrencyKeys(response), `${tab} leaked currency keys`).toEqual([]);
        }
    });

    test('toolCategory matches precedence table correctly', () => {
        expect(toolCategory('mcp__context__read_file')).toBe('mcp');
        expect(toolCategory('mcp_search')).toBe('mcp');
        expect(toolCategory('run_agent')).toBe('mcp');
        expect(toolCategory('invoke_subagent')).toBe('mcp');
        expect(toolCategory('sp_skill_run')).toBe('mcp');
        expect(toolCategory('grep_search')).toBe('search');
        expect(toolCategory('Glob')).toBe('search');
        expect(toolCategory('WebSearch')).toBe('search');
        expect(toolCategory('write_to_file')).toBe('write');
        expect(toolCategory('edit_file')).toBe('write');
        expect(toolCategory('apply_patch')).toBe('write');
        expect(toolCategory('view_file')).toBe('read');
        expect(toolCategory('read_url_content')).toBe('read');
        expect(toolCategory('run_command')).toBe('bash');
        expect(toolCategory('bash_exec')).toBe('bash');
        expect(toolCategory('unknown_custom_tool')).toBe('other');
    });

    test('getToolSequence returns sequence and splits tokens evenly across linked tools', async () => {
        const db = await setupTestDb();
        const service = new LiveHistoryBoardService({ db });

        // Seed single message with 2 linked tool calls
        await db.run(
            `INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq, turn_index,
                 role, record_type, disposition, ts, model, input_tokens, output_tokens, cache_read_tokens,
                 provenance, duration_ms, imported_at)
             VALUES ('msg-seq-1', 'claude', 'test.jsonl', 1, 'sess-seq-1', 1, 1,
                     'assistant', 'message', 'ok', '2026-08-31T01:00:00Z', 'claude-opus-4.6',
                     400, 100, 600, 'agent', 500, '2026-06-01T00:00:00Z')`,
        );

        await db.run(
            `INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line,
                 session_id, seq, tool_name, args_digest, args_raw, status, duration_ms, imported_at)
             VALUES ('tc-seq-1', 'msg-seq-1', 'claude', 'test.jsonl', 1, 'sess-seq-1', 1,
                     'view_file', 'src/a.ts', '{"path":"src/a.ts"}', 'ok', 120, '2026-06-01T00:00:00Z')`,
        );

        await db.run(
            `INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line,
                 session_id, seq, tool_name, args_digest, args_raw, status, duration_ms, error_text, imported_at)
             VALUES ('tc-seq-2', 'msg-seq-1', 'claude', 'test.jsonl', 2, 'sess-seq-1', 2,
                     'run_command', 'bun test', '{"cmd":"bun test"}', 'error', null, 'Failed test', '2026-06-01T00:00:00Z')`,
        );

        const res = await service.getToolSequence({
            mode: 'session',
            source: 'claude',
            sessionId: 'sess-seq-1',
        });

        expect(res.mode).toBe('session');
        expect(res.truncated).toBe(false);
        expect(res.items.length).toBe(2);

        // Check tool 1
        const item1 = res.items[0];
        expect(item1).toBeDefined();
        expect(item1?.toolName).toBe('view_file');
        expect(item1?.category).toBe('read');
        expect(item1?.status).toBe('ok');
        expect(item1?.durationMs).toBe(120);
        expect(item1?.durationSource).toBe('measured');
        // Tokens: 400 / 2 = 200 fresh, 600 / 2 = 300 cache, 100 / 2 = 50 out => billed = 250
        expect(item1?.tokens.freshInputTokens).toBe(200);
        expect(item1?.tokens.cacheReadTokens).toBe(300);
        expect(item1?.tokens.outputTokens).toBe(50);
        expect(item1?.tokens.billedTokens).toBe(250);

        // Check tool 2
        const item2 = res.items[1];
        expect(item2).toBeDefined();
        expect(item2?.toolName).toBe('run_command');
        expect(item2?.category).toBe('bash');
        expect(item2?.status).toBe('error');
        expect(item2?.durationMs).toBeNull();
        expect(item2?.durationSource).toBe('unmeasured');
        expect(item2?.errorText).toBe('Failed test');

        // Check scope metrics
        expect(res.scope.totalCalls).toBe(2);
        expect(res.scope.uniqueTools).toBe(2);
        expect(res.scope.errorCount).toBe(1);
        expect(res.scope.errorRate).toBe(0.5);
        expect(res.scope.totalDurationMs).toBe(120);
        expect(res.scope.meanDurationMs).toBe(120);
        expect(res.scope.durationUnmeasured).toBe(1);
        expect(res.scope.tokens.billedTokens).toBe(500); // Sum of shares equals original message total!
        expect(res.scope.tokens.cacheReadTokens).toBe(600);
    });

    test('getToolSequence token shares sum to message totals when not evenly divisible', async () => {
        const db = await setupTestDb();
        const service = new LiveHistoryBoardService({ db });

        // 401 / 3 and 101 / 3 do not divide evenly — rounding each share independently
        // would over- or under-attribute the message totals in the scope aggregate.
        await db.run(
            `INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq, turn_index,
                 role, record_type, disposition, ts, model, input_tokens, output_tokens, cache_read_tokens,
                 provenance, duration_ms, imported_at)
             VALUES ('msg-odd-1', 'claude', 'odd.jsonl', 1, 'sess-odd-1', 1, 1,
                     'assistant', 'message', 'ok', '2026-08-31T02:00:00Z', 'claude-opus-4.6',
                     401, 101, 205, 'agent', 500, '2026-06-01T00:00:00Z')`,
        );
        for (const [i, hash] of ['tc-odd-1', 'tc-odd-2', 'tc-odd-3'].entries()) {
            await db.run(
                `INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line,
                     session_id, seq, tool_name, args_digest, args_raw, status, duration_ms, imported_at)
                 VALUES (?, 'msg-odd-1', 'claude', 'odd.jsonl', ?, 'sess-odd-1', ?,
                         'view_file', 'src/a.ts', '{"path":"src/a.ts"}', 'ok', 10, '2026-06-01T00:00:00Z')`,
                hash,
                i + 1,
                i + 1,
            );
        }

        const res = await service.getToolSequence({ mode: 'session', source: 'claude', sessionId: 'sess-odd-1' });

        expect(res.items.length).toBe(3);
        const sum = (pick: (t: (typeof res.items)[number]['tokens']) => number) =>
            res.items.reduce((acc, item) => acc + pick(item.tokens), 0);
        expect(sum((t) => t.freshInputTokens)).toBeCloseTo(401, 6);
        expect(sum((t) => t.outputTokens)).toBeCloseTo(101, 6);
        expect(sum((t) => t.cacheReadTokens)).toBeCloseTo(205, 6);
        expect(res.scope.tokens.freshInputTokens).toBeCloseTo(401, 6);
        expect(res.scope.tokens.outputTokens).toBeCloseTo(101, 6);
        expect(res.scope.tokens.cacheReadTokens).toBeCloseTo(205, 6);
        expect(res.scope.tokens.billedTokens).toBeCloseTo(502, 6);
    });

    test('getSummary skillBreakdown reads history_board_skill_5m, not history_skill_call (task 0737 AC3)', async () => {
        const db = await setupTestDb();
        // Seed one corpus row so the rollups are non-empty, then seed skill_call rows.
        await db.run(
            `INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq, turn_index,
                 role, record_type, disposition, ts, model, input_tokens, output_tokens, cache_read_tokens,
                 provenance, duration_ms, imported_at)
             VALUES ('sb-msg-1', 'claude', 'test.jsonl', 1, 'sb-sess', 1, 1, 'assistant', 'message', 'ok',
                     '2026-06-01T09:58:10Z', 'claude-opus-4.6', 100, 50, 300, 'agent', 100, '2026-06-01T00:00:00Z')`,
        );
        const skillTs = '2026-06-01T09:58:10Z';
        // Confirmed loads (E93 1029): the legacy arrays count evidence_kind='load' AND
        // status='ok' rows, so the fixture seeds classified rows.
        await db.run(
            `INSERT INTO history_skill_call (record_hash, message_hash, source, source_file, source_line,
                 session_id, seq, skill_name, invocation_kind, status, started_at, imported_at,
                 capability_kind, evidence_kind)
             VALUES ('sb-sk-1', 'sb-msg-1', 'claude', 'test.jsonl', 1, 'sb-sess', 1, 'sp-code-testing', 'model',
                     'ok', ?, '2026-06-01T00:00:00Z', '', 'load')`,
            skillTs,
        );
        await db.run(
            `INSERT INTO history_skill_call (record_hash, message_hash, source, source_file, source_line,
                 session_id, seq, skill_name, invocation_kind, status, started_at, imported_at,
                 capability_kind, evidence_kind)
             VALUES ('sb-sk-2', 'sb-msg-1', 'claude', 'test.jsonl', 1, 'sb-sess', 2, 'sp-code-testing', 'user',
                     'ok', '2026-06-01T10:05:00Z', '2026-06-01T00:00:00Z', '', 'load')`,
        );
        await refreshHistoryRollups(db);

        const queries: string[] = [];
        const recording: DbAdapter = new Proxy(db, {
            get(target, prop) {
                const value = Reflect.get(target, prop, target);
                if (typeof prop === 'string' && ['queryAll', 'queryFirst', 'run', 'exec'].includes(prop)) {
                    return (sql: string, ...params: unknown[]) => {
                        queries.push(sql);
                        return (value as (...args: unknown[]) => unknown).call(target, sql, ...params);
                    };
                }
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });
        const svc = new LiveHistoryBoardService({ db: recording });
        const summary = await svc.getSummary({ range: 'all', bucket: '5m' });

        // The detail table is never scanned in the request path; only history_board_skill_5m is.
        expect(queries.filter((sql) => /FROM history_skill_call/.test(sql))).toEqual([]);
        expect(queries.some((sql) => /FROM history_board_skill_5m/.test(sql))).toBe(true);

        // Correct per-key counts for a seeded fixture (AC1).
        expect(summary.skillBreakdown.bySkill).toEqual([{ skillName: 'sp-code-testing', calls: 2 }]);
        expect(summary.skillBreakdown.bySource).toEqual([{ source: 'claude', calls: 2 }]);
        expect(summary.skillBreakdown.byInvocationKind).toEqual([
            { invocationKind: 'model', calls: 1 },
            { invocationKind: 'user', calls: 1 },
        ]);
        // Trend is a 5m re-bucketed call-count series over the window.
        expect(summary.skillBreakdown.trend.length).toBeGreaterThan(0);
        expect(summary.skillBreakdown.trend.every((p) => Object.keys(p.series).includes('sp-code-testing'))).toBe(true);
    });

    test('getSummary skillBreakdown is empty (no crash) when the rollup has zero skill rows (task 0737 AC4)', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 4, 4); // messages/tool calls only, never any history_skill_call rows
        await refreshHistoryRollups(db);
        const svc = new LiveHistoryBoardService({ db });
        const summary = await svc.getSummary({ range: '30d', bucket: '1d' });
        expect(summary.skillBreakdown).toEqual({
            bySkill: [],
            bySource: [],
            byInvocationKind: [],
            byCapability: [],
            trend: [],
            fresh: true,
        });
    });

    test('getSummary flags skillBreakdown as not-fresh on a stale/never-analyzed rollup (task 0737 AC5)', async () => {
        const db = await setupTestDb();
        // Seed skill-call rows into history_skill_call but DO NOT refresh the rollup, so
        // historyBoardRollupsFresh is false and the exact (not-fresh) path runs.
        await seedCorpus(db, 4, 4);
        await seedSkillCalls(db);
        const svc = new LiveHistoryBoardService({ db });
        const summary = await svc.getSummary({ range: '30d', bucket: '1d' });
        // Not silent-empty: the stale rollup is explicitly flagged so the UI can render the
        // "run history analyze" state instead of "no skill activity" (AC5).
        expect(summary.skillBreakdown.fresh).toBe(false);
    });

    test('without a database every view answers an empty shape instead of failing', async () => {
        const service = new LiveHistoryBoardService({ getDb: async () => undefined });
        const summary = await service.getSummary();
        expect(summary.kpis).toMatchObject({ totalBilledTokens: 0, sessionsCount: 0, errorRate: 0 });
        expect(summary.previousKpis).toBeNull();
        expect(summary.skillBreakdown.bySkill).toEqual([]);

        const session = await service.getTimeline({ mode: 'session', sessionId: 'sess-1', source: 'codex' });
        expect(session).toMatchObject({ truncated: false, blocks: [] });
        expect(session.scope).toMatchObject({ sessionId: 'sess-1', source: 'codex', messageCount: 0 });

        const sources = await service.getSources();
        expect(sources).toMatchObject({ overview: { totalFiles: 0, lastImportedAt: null }, agents: [], roots: [] });
    });

    test('a session timeline names what it could not find, while an empty consolidated one stays empty', async () => {
        const service = new LiveHistoryBoardService({ db: await setupTestDb() });
        const read = (source: string, sessionId: string) => service.getTimeline({ mode: 'session', source, sessionId });
        await expect(read('codex', '')).rejects.toThrow('History session not found: (empty)');
        await expect(read('codex', 'unknown')).rejects.toThrow('History session not found: unknown');
        await expect(read('unknown', 'sess-1')).rejects.toThrow('History source not found: unknown');
        await expect(read('codex', 'sess-gone')).rejects.toThrow('History session not found: sess-gone');

        const empty = await service.getTimeline({ mode: 'consolidated' });
        expect(empty).toMatchObject({ mode: 'consolidated', truncated: false, blocks: [] });
        expect(empty.scope.sessionId).toBeNull();
    });

    test('getToolSequence handles empty db cleanly', async () => {
        const service = new LiveHistoryBoardService({});
        const res = await service.getToolSequence({ mode: 'consolidated' });
        expect(res.items).toEqual([]);
        expect(res.scope.totalCalls).toBe(0);
    });
});

/** Mixed skill/non-skill tool calls on one shared message (0632 fixture shape, reused for 0633). */
async function seedSkillCalls(db: DbAdapter): Promise<void> {
    const ts = new Date(Date.now() - 3600_000).toISOString();
    await db.run(
        `INSERT INTO history_message (record_hash, source, source_file, source_line, session_id, seq, turn_index,
             role, record_type, disposition, ts, model, input_tokens, output_tokens, cache_read_tokens,
             provenance, duration_ms, imported_at)
         VALUES ('msg-skill-mixed', 'claude', 'test.jsonl', 1, 'sess-1', 99, 50,
                 'assistant', 'message', 'ok', ?, 'claude-opus-4.6', 300, 90, 100, 'agent', 100, '2026-06-01T00:00:00Z')`,
        ts,
    );
    await db.run(
        `INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line,
             session_id, seq, tool_name, args_digest, args_raw, status, duration_ms, imported_at)
         VALUES ('tc-benchmark-skill', 'msg-skill-mixed', 'claude', 'test.jsonl', 1, 'sess-1', 3, 'skill', 'hs',
                 '{"skill": "sp-code-testing"}', 'success', 20, '2026-06-01T00:00:00Z')`,
    );
    await db.run(
        `INSERT INTO history_tool_call (record_hash, message_hash, source, source_file, source_line,
             session_id, seq, tool_name, args_digest, args_raw, status, duration_ms, imported_at)
         VALUES ('tc-benchmark-plain', 'msg-skill-mixed', 'claude', 'test.jsonl', 1, 'sess-1', 4, 'Read', 'hp',
                 '{"file": "a.ts"}', 'success', 10, '2026-06-01T00:00:00Z')`,
    );
}

function median(xs: number[]): number {
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)] ?? 0;
}

function forbiddenCurrencyKeys(value: unknown, path = '$'): string[] {
    if (Array.isArray(value)) return value.flatMap((v) => forbiddenCurrencyKeys(v, path));
    if (value !== null && typeof value === 'object') {
        return Object.entries(value).flatMap(([k, v]) =>
            /cost|usd|dollar|currency/i.test(k) ? [`${path}.${k}`] : forbiddenCurrencyKeys(v, `${path}.${k}`),
        );
    }
    return [];
}

describe('LiveHistoryBoardService mart read routing (0743)', () => {
    function recordingDb(db: DbAdapter): { db: DbAdapter; statements: string[] } {
        const statements: string[] = [];
        const recorded = new Proxy(db, {
            get(target, prop) {
                const value = Reflect.get(target, prop, target);
                if (typeof prop === 'string' && ['queryAll', 'queryFirst', 'run', 'exec'].includes(prop)) {
                    return (sql: string, ...params: unknown[]) => {
                        statements.push(sql);
                        return (value as (...args: unknown[]) => unknown).call(target, sql, ...params);
                    };
                }
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });
        return { db: recorded, statements };
    }

    test('fresh mart-eligible Summary (30d/1d) reads from the marts with fewer aggregation queries than the raw fan-out', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 12, 6);
        await refreshHistoryRollups(db);
        const { db: recording, statements } = recordingDb(db);
        const svc = new LiveHistoryBoardService({ db: recording });

        const summary = await svc.getSummary({ range: '30d', bucket: '1d', dimension: 'model' });
        expect(summary.kpis.sessionsCount).toBeGreaterThan(0);
        expect(summary.kpis.totalBilledTokens).toBeGreaterThan(0);
        expect(summary.timeSeries.length).toBeGreaterThan(0);
        expect(summary.kpiTrend.length).toBe(30);
        expect(summary.previousKpis).not.toBeNull();

        // R6: no executed statement groups or aggregates over the raw tables (the freshness probe is tolerated).
        const rawAggr = statements.filter(
            (s) => /history_message|history_tool_call/.test(s) && !s.includes('ORDER BY rowid DESC LIMIT 1'),
        );
        expect(rawAggr).toEqual([]);

        // R4: the current per-request 5-way raw fan-out issues 5 raw aggregation queries; the mart path
        // issues none. Recorded here pre=5 post=0 (the task record carries the measured numbers).
        const rawAggregationQueries = statements.filter(
            (s) =>
                /history_message|history_tool_call/.test(s) &&
                !s.includes('ORDER BY rowid DESC LIMIT 1') &&
                /\bGROUP BY\b|\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/i.test(s),
        );
        expect(rawAggregationQueries.length).toBeLessThan(5);
        expect(rawAggregationQueries.length).toBe(0);
    });

    test('non-qualifying Summary (4h/five-minute bucket) resolves from the five-minute rollups without touching a raw table', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 12, 6);
        await refreshHistoryRollups(db);
        const { db: recording, statements } = recordingDb(db);
        const svc = new LiveHistoryBoardService({ db: recording });

        const summary = await svc.getSummary({ range: '4h', bucket: '3m', dimension: 'model' });
        expect(summary.kpis.totalBilledTokens).toBeGreaterThan(0);
        const rawAgg = statements.filter(
            (s) => /history_message|history_tool_call/.test(s) && !s.includes('ORDER BY rowid DESC LIMIT 1'),
        );
        expect(rawAgg).toEqual([]);
    });

    test('bounded stale fallback reports freshness through the existing response fields and stays within the named caps', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 8, 6);
        // No refresh: rollups are never materialized, so the request falls through to the bounded stale fallback.
        const { db: recording, statements } = recordingDb(db);
        const svc = new LiveHistoryBoardService({ db: recording });

        const summary = await svc.getSummary({ range: '30d', bucket: '1d' });
        expect(summary.kpis.sessionsCount).toBe(8);
        // Existing response field reports the not-fresh state.
        expect(summary.skillBreakdown.fresh).toBe(false);
        // The fallback is bounded by a named row cap on the raw tool/skill/session analyzers.
        const cappedRaw = statements.filter(
            (s) => /history_tool_call|history_message/.test(s) && /\bLIMIT\s+\d+/i.test(s),
        );
        expect(cappedRaw.length).toBeGreaterThan(0);
    });

    test('fallback and materialized read paths return the same page and total for a fixed sort (0744)', async () => {
        const db = await setupTestDb();
        await seedCorpus(db, 12, 4);
        const svc = new LiveHistoryBoardService({ db });

        // No refresh: the request serves from the stale fallback (bySessionPage).
        const fallback = await svc.getSessions({ page: 1, pageSize: 8, sortBy: 'start', sortDir: 'desc' });
        await refreshHistoryRollups(db);
        // Rollups fresh: the request serves from the materialized path.
        const materialized = await svc.getSessions({ page: 1, pageSize: 8, sortBy: 'start', sortDir: 'desc' });

        expect(materialized.total).toBe(fallback.total);
        expect(materialized.page).toBe(fallback.page);
        expect(materialized.pageSize).toBe(fallback.pageSize);
        // Same ordering and membership for a fixed filter/sort on both read paths.
        expect(materialized.items.map((i) => i.id)).toEqual(fallback.items.map((i) => i.id));
    });

    test('getSessions items match the contract shape on both read paths (0744 R4)', async () => {
        const shape = historySessionItemSchema.shape as Record<string, { isOptional?: () => boolean }>;
        const requiredKeys = Object.keys(shape)
            .filter((k) => !shape[k]?.isOptional?.())
            .sort();

        const db = await setupTestDb();
        await seedCorpus(db, 12, 4);
        const svc = new LiveHistoryBoardService({ db });

        // Stale fallback path (no rollups refreshed).
        const fallback = await svc.getSessions({ page: 1, pageSize: 8, sortBy: 'billedTokens', sortDir: 'desc' });
        expect(fallback.items.length).toBeGreaterThan(0);
        for (const item of fallback.items) {
            expect(Object.keys(item).sort()).toEqual(requiredKeys);
        }

        // Materialized path (rollups refreshed).
        await refreshHistoryRollups(db);
        const materialized = await svc.getSessions({ page: 1, pageSize: 8, sortBy: 'billedTokens', sortDir: 'desc' });
        expect(materialized.items.length).toBeGreaterThan(0);
        for (const item of materialized.items) {
            expect(Object.keys(item).sort()).toEqual(requiredKeys);
        }
    });
});
