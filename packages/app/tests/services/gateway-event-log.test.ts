import { describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem, type FileSystem } from '@gobing-ai/ts-runtime';
import { createBufferTarget, setDefaultOutputTargets } from '@gobing-ai/ts-utils';
import {
    createJsonlEventSink,
    GATEWAY_EVENT_LOG_MAX_BYTES,
    readUnattributedMcpFailures,
} from '../../src/services/gateway-event-log';

const fs = createNodeFileSystem();

/** Drain the sink's fire-and-forget async IO: one macrotask clears every pending microtask. */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function tempDir(): string {
    return mkdtempSync(join(tmpdir(), 'gateway-events-'));
}

function lines(path: string): string[] {
    return readFileSync(path, 'utf-8')
        .trimEnd()
        .split('\n')
        .filter((line) => line !== '');
}

describe('createJsonlEventSink (1384 R2)', () => {
    it('appends one valid JSON line per event', async () => {
        const dir = tempDir();
        try {
            const path = join(dir, 'gateway.events.jsonl');
            const sink = createJsonlEventSink({ path, fs });
            sink({ ts: 'T1', kind: 'guard.host', path: '/x' });
            sink({ ts: 'T2', kind: 'guard.csrf', path: '/y' });
            await flush();
            const written = lines(path);
            expect(written).toHaveLength(2);
            expect(JSON.parse(written[0] ?? '{}')).toMatchObject({ kind: 'guard.host' });
            expect(JSON.parse(written[1] ?? '{}')).toMatchObject({ kind: 'guard.csrf' });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('creates missing parent directories', async () => {
        // serve composes ~/.config/spur/logs or ~/Library/Logs/spur, neither guaranteed to exist.
        const dir = tempDir();
        try {
            const path = join(dir, 'nested/logs/gateway.events.jsonl');
            createJsonlEventSink({ path, fs })({ ts: 'T', kind: 'upstream.restart' });
            await flush();
            expect(JSON.parse(readFileSync(path, 'utf-8'))).toMatchObject({ kind: 'upstream.restart' });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('rotates to <path>.1 when the next line would cross maxBytes, overwriting any earlier .1', async () => {
        const dir = tempDir();
        try {
            const path = join(dir, 'gateway.events.jsonl');
            const sink = createJsonlEventSink({ path, maxBytes: 80, fs });
            for (let n = 0; n < 12; n++) {
                sink({ ts: 'T', kind: 'upstream.ensure', outcome: 'ok', ms: 1000 + n });
            }
            await flush();
            expect(existsSync(`${path}.1`)).toBe(true);
            // The active file stays under the cap and holds only whole JSON lines.
            expect(statSync(path).size).toBeLessThanOrEqual(80);
            for (const line of lines(path)) expect(() => JSON.parse(line)).not.toThrow();
            // The rolled file holds the earlier lines, also whole.
            expect(lines(`${path}.1`).length).toBeGreaterThan(0);
            for (const line of lines(`${path}.1`)) expect(() => JSON.parse(line)).not.toThrow();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('defaults the cap to 5 MiB', () => {
        expect(GATEWAY_EVENT_LOG_MAX_BYTES).toBe(5 * 1024 * 1024);
    });

    it('a failing fs never throws: report once on stderr, then drop', async () => {
        const stderr = createBufferTarget();
        const restore = setDefaultOutputTargets({ stderr });
        try {
            const failing = {
                stat: () => null,
                rename: () => {},
                ensureDir: () => {},
                appendFile: () => {
                    throw new Error('disk gone');
                },
            } as unknown as FileSystem;
            const sink = createJsonlEventSink({ path: '/tmp/unused.jsonl', fs: failing });
            sink({ ts: 'T', kind: 'guard.host' });
            sink({ ts: 'T', kind: 'guard.csrf' });
            await flush();
            expect(stderr.text().match(/event log write failed/g)).toHaveLength(1);
            expect(stderr.text()).toContain('disk gone');
        } finally {
            restore();
        }
    });
});

describe('readUnattributedMcpFailures (1681)', () => {
    it('counts only failures no project ledger holds, across the rotated file, inside the window', async () => {
        const dir = tempDir();
        try {
            const path = join(dir, 'gateway.events.jsonl');
            expect(await readUnattributedMcpFailures({ path, until: '2027-01-01T00:00:00.000Z', fs })).toEqual([]);

            const row = (ts: string, rest: Record<string, unknown>): string => JSON.stringify({ ts, ...rest });
            const unknown = { kind: 'mcp.call.failed', name: 'sp_task_show', reason: 'unknown-project' };
            await Bun.write(`${path}.1`, `${row('2026-12-01T00:00:00.000Z', unknown)}\n`);
            await Bun.write(
                path,
                [
                    row('2026-12-02T00:00:00.000Z', unknown),
                    // Owned by a project: its own ledger counts it.
                    row('2026-12-02T00:00:00.000Z', { ...unknown, prefix: '/a', reason: 'upstream-start-failed' }),
                    row('2026-12-02T00:00:00.000Z', { ...unknown, prefix: '/a', reason: 'namespace-collision' }),
                    row('2026-12-02T01:00:00.000Z', { kind: 'mcp.request.rejected', status: 400, reason: 'http_400' }),
                    row('2026-12-02T02:00:00.000Z', { kind: 'mcp.bridge.failed', reason: 'launch-failed' }),
                    row('2026-12-02T02:00:00.000Z', { kind: 'guard.host' }),
                    row('2026-12-03T00:00:00.000Z', unknown), // `until` is exclusive
                    '{"ts":"2026-12-02T00:00:00.000Z","kind":"mcp.call.fai',
                ].join('\n'),
            );
            const until = '2026-12-03T00:00:00.000Z';
            const all = await readUnattributedMcpFailures({ path, until, fs });
            expect(all.map((f) => [f.source, f.tool, f.reason, f.total])).toEqual([
                ['gateway', 'sp_task_show', 'unknown-project', 2],
                ['gateway', null, 'http_400', 1],
                ['bridge', null, 'launch-failed', 1],
                ['gateway', 'sp_task_show', 'namespace-collision', 1],
            ]);
            expect(all[0]?.lastAt).toBe('2026-12-02T00:00:00.000Z');
            const later = await readUnattributedMcpFailures({ path, since: '2026-12-02T00:30:00.000Z', until, fs });
            expect(later.map((f) => f.reason)).toEqual(['http_400', 'launch-failed']);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
