import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import { DERIVED_DURATION_CEILING_MS, runJsonlImport } from '@gobing-ai/ts-llm-jsonl-importer';
import { deriveMissingAssistantDurations } from '../../src/analytics/derived-assistant-duration';
import { applyCliMigrations } from '../../src/migrations';

/**
 * Task 1661 R1/R2/AC1-AC2 — source timing capability matrix through the pinned importer 0.9.7
 * plus Spur's derived-assistant enrichment. Each source fixture exercises the decoder path that
 * carries (or deliberately leaves absent) duration evidence. Native/derived/start-only rows stay
 * distinguishable and repeated enrichment is idempotent.
 */

let workdir: string | undefined;
const databases: DbAdapter[] = [];

afterEach(async () => {
    for (const db of databases.splice(0)) db.close();
    if (workdir !== undefined) {
        await rm(workdir, { recursive: true, force: true });
        workdir = undefined;
    }
});

async function importFixture(source: string, lines: readonly string[], relPath: string): Promise<DbAdapter> {
    workdir = await mkdtemp(join(tmpdir(), 'spur-source-timing-'));
    const file = join(workdir, relPath);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, `${lines.join('\n')}\n`);
    const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(db);
    await runJsonlImport(source, { db, files: [file], mode: 'full' });
    databases.push(db);
    return db;
}

async function toolDuration(db: DbAdapter, callId: string) {
    return await db.queryFirst<{ duration_ms: number | null; started_at: string | null; completed_at: string | null }>(
        'SELECT duration_ms, started_at, completed_at FROM history_tool_call WHERE call_id = ?',
        callId,
    );
}

async function assistantDuration(db: DbAdapter, source: string) {
    return await db.queryAll<{ duration_ms: number | null; duration_source: string | null }>(
        "SELECT duration_ms, duration_source FROM history_message WHERE source = ? AND role = 'assistant' ORDER BY seq",
        source,
    );
}

describe('source timing capability matrix (task 1661)', () => {
    test('AC1/AC2 — claude native tool duration + derived assistant gap; missing timing stays NULL, twice-safe', async () => {
        const db = await importFixture(
            'claude',
            [
                JSON.stringify({
                    type: 'user',
                    sessionId: 'sess-claude',
                    seq: 1,
                    timestamp: '2026-12-20T10:00:00.000Z',
                    message: { role: 'user', content: [{ type: 'text', text: 'go' }] },
                }),
                JSON.stringify({
                    type: 'assistant',
                    sessionId: 'sess-claude',
                    seq: 2,
                    timestamp: '2026-12-20T10:00:05.000Z',
                    message: {
                        id: 'm1',
                        model: 'claude-opus-5',
                        content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }],
                    },
                }),
                JSON.stringify({
                    type: 'user',
                    sessionId: 'sess-claude',
                    seq: 3,
                    timestamp: '2026-12-20T10:00:06.000Z',
                    message: {
                        role: 'user',
                        content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }],
                    },
                    toolUseResult: { durationMs: 1234 },
                }),
                // A second tool_use with no result line: start-only, duration stays NULL.
                JSON.stringify({
                    type: 'assistant',
                    sessionId: 'sess-claude',
                    seq: 4,
                    timestamp: '2026-12-20T10:00:07.000Z',
                    message: {
                        id: 'm2',
                        model: 'claude-opus-5',
                        content: [{ type: 'tool_use', id: 'toolu_missing', name: 'Read', input: { file: 'x' } }],
                    },
                }),
            ],
            'claude.jsonl',
        );
        await deriveMissingAssistantDurations(db, DERIVED_DURATION_CEILING_MS);
        expect(await toolDuration(db, 'toolu_1')).toMatchObject({ duration_ms: 1234 });
        expect((await toolDuration(db, 'toolu_missing'))?.duration_ms).toBeNull();
        const assistants = await assistantDuration(db, 'claude');
        expect(assistants[0]).toEqual({ duration_ms: 5000, duration_source: 'derived' });
        expect(assistants[1]).toEqual({ duration_ms: 1000, duration_source: 'derived' });
        // Repeated enrichment preserves the same native and derived values (no fabrication drift).
        await deriveMissingAssistantDurations(db, DERIVED_DURATION_CEILING_MS);
        expect(await toolDuration(db, 'toolu_1')).toMatchObject({ duration_ms: 1234 });
        expect(await assistantDuration(db, 'claude')).toEqual(assistants);
    });

    test('AC1/AC2 — pi native wall time + native assistant duration; unmatched results attach nothing', async () => {
        const paths = 'pi-session.jsonl';
        const lines = [
            JSON.stringify({
                type: 'message',
                id: 'ev1',
                timestamp: '2026-12-20T10:00:00.000Z',
                message: { role: 'user', content: [{ type: 'text', text: 'go' }] },
            }),
            JSON.stringify({
                type: 'message',
                id: 'ev2',
                timestamp: '2026-12-20T10:00:02.000Z',
                message: {
                    role: 'assistant',
                    model: 'pi-model',
                    duration: 2000,
                    usage: { input: 10, output: 5 },
                    content: [
                        { type: 'toolCall', id: 'call_1', name: 'Read', arguments: { file: 'x' } },
                        { type: 'toolCall', id: 'call_missing', name: 'Read', arguments: { file: 'y' } },
                    ],
                },
            }),
            JSON.stringify({
                type: 'message',
                id: 'ev3',
                timestamp: '2026-12-20T10:00:04.000Z',
                message: {
                    role: 'toolResult',
                    toolCallId: 'call_1',
                    toolName: 'Read',
                    content: [{ type: 'text', text: 'ok' }],
                    details: {
                        wallTimeMs: 777,
                        toolMetadata: {
                            startedAt: '2026-12-20T10:00:02.000Z',
                            completedAt: '2026-12-20T10:00:03.000Z',
                        },
                    },
                },
            }),
            // A result for an unknown call id must neither fabricate a row nor fail the import.
            JSON.stringify({
                type: 'message',
                id: 'ev4',
                timestamp: '2026-12-20T10:00:05.000Z',
                message: {
                    role: 'toolResult',
                    toolCallId: 'ghost_call',
                    toolName: 'Read',
                    content: [],
                    details: { wallTimeMs: 50 },
                },
            }),
        ];
        const db = await importFixture('pi', lines, paths);
        await deriveMissingAssistantDurations(db, DERIVED_DURATION_CEILING_MS);
        expect(await toolDuration(db, 'call_1')).toMatchObject({
            duration_ms: 777,
            started_at: '2026-12-20T10:00:02.000Z',
            completed_at: '2026-12-20T10:00:03.000Z',
        });
        expect((await toolDuration(db, 'call_missing'))?.duration_ms).toBeNull();
        expect((await toolDuration(db, 'ghost_call'))?.duration_ms).toBeUndefined();
        expect(await assistantDuration(db, 'pi')).toContainEqual({ duration_ms: 2000, duration_source: null });

        // Re-importing the same lines is idempotent: native duration preserved, no duplicate rows.
        await runJsonlImport('pi', { db, files: [join(workdir as string, paths)], mode: 'full' });
        expect(await toolDuration(db, 'call_1')).toMatchObject({ duration_ms: 777 });
        const count = await db.queryFirst<{ n: number }>('SELECT COUNT(*) AS n FROM history_tool_call');
        expect(count?.n).toBe(2);
    });

    test('AC1/AC2 — codex attaches call identity/status but leaves tool duration start-only (NULL)', async () => {
        const db = await importFixture(
            'codex',
            [
                JSON.stringify({
                    type: 'session_meta',
                    seq: 0,
                    timestamp: '2026-12-20T10:00:00.000Z',
                    payload: { id: 'sess-codex' },
                }),
                JSON.stringify({
                    type: 'response_item',
                    seq: 1,
                    timestamp: '2026-12-20T10:00:00.000Z',
                    payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'go' }] },
                }),
                JSON.stringify({
                    type: 'response_item',
                    seq: 2,
                    timestamp: '2026-12-20T10:00:05.000Z',
                    payload: {
                        type: 'function_call',
                        call_id: 'fc_1',
                        name: 'shell',
                        arguments: '{"cmd":"ls"}',
                    },
                }),
                JSON.stringify({
                    type: 'response_item',
                    seq: 3,
                    timestamp: '2026-12-20T10:00:06.000Z',
                    payload: { type: 'agent_message', content: [{ type: 'output_text', text: 'done' }] },
                }),
                JSON.stringify({
                    type: 'response_item',
                    seq: 4,
                    timestamp: '2026-12-20T10:00:06.000Z',
                    payload: { type: 'function_call_output', call_id: 'fc_1', output: 'ok' },
                }),
            ],
            'rollout-11111111-1111-1111-1111-111111111111.jsonl',
        );
        await deriveMissingAssistantDurations(db, DERIVED_DURATION_CEILING_MS);
        // codex 0.9.7 has no native tool-duration attach path: start-only, never fabricated.
        expect((await toolDuration(db, 'fc_1'))?.duration_ms).toBeNull();
        expect((await assistantDuration(db, 'codex'))[0]).toEqual({ duration_ms: 1000, duration_source: 'derived' });
    });

    test('AC1/AC2 — agy and deepseek tool timing stay unavailable while derived assistant gaps are distinguished', async () => {
        const agyDb = await importFixture(
            'agy',
            [
                JSON.stringify({
                    type: 'USER_INPUT',
                    conversationId: 'sess-agy',
                    timestamp: '2026-12-20T10:00:00.000Z',
                    content: 'go',
                }),
                JSON.stringify({
                    type: 'PLANNER_RESPONSE',
                    conversationId: 'sess-agy',
                    timestamp: '2026-12-20T10:00:05.000Z',
                    content: 'working',
                    tool_calls: [{ name: 'read_file', arguments: { path: 'a' }, step_index: 1 }],
                }),
            ],
            'brain/22222222-2222-2222-2222-222222222222/session.jsonl',
        );
        await deriveMissingAssistantDurations(agyDb, DERIVED_DURATION_CEILING_MS);
        const agyTool = await agyDb.queryFirst<{ duration_ms: number | null }>(
            'SELECT duration_ms FROM history_tool_call WHERE source = ? LIMIT 1',
            'agy',
        );
        expect(agyTool?.duration_ms).toBeNull();
        expect(await assistantDuration(agyDb, 'agy')).toContainEqual({
            duration_ms: 5000,
            duration_source: 'derived',
        });

        const dshDb = await importFixture(
            'deepseek',
            [
                JSON.stringify({
                    type: 'session',
                    id: '33333333-3333-3333-3333-333333333333',
                    createdAt: '2026-12-20T10:00:00.000Z',
                    cwd: '/tmp',
                }),
                JSON.stringify({
                    type: 'user/message',
                    seq: 1,
                    time: '2026-12-20T10:00:00.000Z',
                    data: { message: { id: 'u1' }, content: 'go' },
                }),
                JSON.stringify({
                    type: 'assistant/message',
                    seq: 2,
                    time: '2026-12-20T10:00:05.000Z',
                    data: {
                        content: [{ type: 'tool-call', id: 'tc1', name: 'bash', arguments: { cmd: 'ls' } }],
                        source: { model: 'deepseek-v4' },
                        usage: { input_tokens: 10, output_tokens: 5 },
                    },
                }),
            ],
            'session-33333333-3333-3333-3333-333333333333/session.v4.jsonl',
        );
        await deriveMissingAssistantDurations(dshDb, DERIVED_DURATION_CEILING_MS);
        const dshTool = await dshDb.queryFirst<{ duration_ms: number | null }>(
            'SELECT duration_ms FROM history_tool_call WHERE source = ? LIMIT 1',
            'deepseek',
        );
        expect(dshTool?.duration_ms).toBeNull();
        expect(await assistantDuration(dshDb, 'deepseek')).toContainEqual({
            duration_ms: 5000,
            duration_source: 'derived',
        });
    });
});
