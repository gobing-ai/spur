import { describe, expect, test } from 'bun:test';
import type { DbAdapter } from '@gobing-ai/spur-domain';
import { buildProgram, main } from '../../../src';
import { formatMaintenanceResult } from '../../../src/commands/self/maintain';
import { createCliContext, createMigratedDbAdapter } from '../../../src/context';
import type { CommandOutput } from '../../../src/output';

function capturingOutput(): { output: CommandOutput; lines: string[] } {
    const lines: string[] = [];
    return {
        output: {
            write: (chunk: string) => lines.push(chunk),
            error: (chunk: string) => lines.push(chunk),
        },
        lines,
    };
}

describe('self maintain command', () => {
    test('runs default maintenance (optimize + wal_checkpoint) via spur self maintain', async () => {
        const cwd = process.cwd();
        const db = await createMigratedDbAdapter(cwd, {}, ':memory:');
        const { output, lines } = capturingOutput();

        const exitCode = await main(['self', 'maintain'], { output, cwd, db });

        expect(exitCode).toBe(0);
        const joined = lines.join('\n');
        expect(joined).toContain('database maintenance completed');
        expect(joined).toContain('optimize: ok');
        expect(joined).toContain('wal_checkpoint: ok (truncated)');
        expect(joined).toContain('vacuum: skipped');
        expect(joined).toContain('size:');
    });

    test('runs vacuum maintenance with --json via spur self maintain', async () => {
        const cwd = process.cwd();
        const db = await createMigratedDbAdapter(cwd, {}, ':memory:');
        const { output, lines } = capturingOutput();

        const exitCode = await main(['self', 'maintain', '--vacuum', '--json'], { output, cwd, db });

        expect(exitCode).toBe(0);
        const parsed = JSON.parse(lines.join(''));
        expect(parsed.optimized).toBe(true);
        expect(parsed.checkpointed).toBe(true);
        expect(parsed.vacuumed).toBe(true);
        expect(parsed.bytesBefore).toBeGreaterThan(0);
        expect(parsed.bytesAfter).toBeGreaterThan(0);
        expect(parsed.durationMs).toBeGreaterThanOrEqual(0);
    });

    test('--retention purges expired rows before maintenance and reports them', async () => {
        const cwd = process.cwd();
        const db = await createMigratedDbAdapter(cwd, {}, ':memory:');
        const { output, lines } = capturingOutput();
        // One terminal queue job well past the 30-day window.
        const staleMs = Date.now() - 90 * 24 * 60 * 60 * 1000;
        await db.run(
            `INSERT INTO queue_jobs (id, type, payload, status, attempts, max_retries, created_at, updated_at, next_retry_at)
             VALUES ('stale', 'x', '{}', 'completed', 1, 0, ?, ?, NULL)`,
            staleMs,
            staleMs,
        );

        const exitCode = await main(['self', 'maintain', '--retention'], { output, cwd, db });

        expect(exitCode).toBe(0);
        const joined = lines.join('\n');
        expect(joined).toContain('retention: 1 rows');
        expect(joined).toContain('queue_jobs 1');
    });

    test('--retention --json nests the retention counts without changing the maintenance shape', async () => {
        const cwd = process.cwd();
        const db = await createMigratedDbAdapter(cwd, {}, ':memory:');
        const { output, lines } = capturingOutput();

        const exitCode = await main(['self', 'maintain', '--retention', '--json'], { output, cwd, db });

        expect(exitCode).toBe(0);
        const parsed = JSON.parse(lines.join(''));
        expect(parsed.optimized).toBe(true);
        expect(parsed.retention).toBeDefined();
        expect(parsed.retention.queueJobs).toBe(0);
        // Retention never owns VACUUM: the flag pair is explicit.
        expect(parsed.retention.compaction.skippedReason).toBe('caller-owned');
    });

    test('runs via legacy hidden top-level alias `spur self maintain`', async () => {
        const cwd = process.cwd();
        const db = await createMigratedDbAdapter(cwd, {}, ':memory:');
        const { output, lines } = capturingOutput();

        const exitCode = await main(['self', 'maintain', '--json'], { output, cwd, db });

        expect(exitCode).toBe(0);
        const parsed = JSON.parse(lines.join(''));
        expect(parsed.optimized).toBe(true);
        expect(parsed.checkpointed).toBe(true);
    });

    test('formatMaintenanceResult handles reclaimed bytes and skip reasons', () => {
        const textReclaimed = formatMaintenanceResult({
            optimized: true,
            checkpointed: true,
            vacuumed: true,
            bytesBefore: 10 * 1024 * 1024,
            bytesAfter: 8 * 1024 * 1024,
            bytesReclaimed: 2 * 1024 * 1024,
            durationMs: 120,
        });
        expect(textReclaimed).toContain('reclaimed: 2.00 MB');
        expect(textReclaimed).toContain('size: 8.00 MB (was 10.00 MB)');

        const textSkippedReason = formatMaintenanceResult({
            optimized: false,
            checkpointed: false,
            vacuumed: false,
            vacuumSkippedReason: 'insufficient-disk',
            bytesBefore: 1024,
            bytesAfter: 1024,
            bytesReclaimed: 0,
            durationMs: 5,
        });
        expect(textSkippedReason).toContain('vacuum: skipped (insufficient-disk)');
        expect(textSkippedReason).toContain('optimize: failed');
        expect(textSkippedReason).toContain('wal_checkpoint: failed');
    });

    test('exits non-zero when both optimize and checkpoint fail', async () => {
        const cwd = process.cwd();
        const mockDb = {
            exec: async () => {
                throw new Error('disk failure');
            },
            run: async () => {},
            all: async () => [],
            get: async () => undefined,
            close: async () => {},
        };
        const { output } = capturingOutput();
        const exitCode = await main(['self', 'maintain', '--json'], {
            output,
            cwd,
            db: mockDb as unknown as DbAdapter,
        });
        expect(exitCode).toBe(1);
    });

    // ── A372 1594: the destructive history wipe moves here ───────────────
    test('A372 1594 R4: --reset-history --yes prints exactly what `history reset --yes` prints', async () => {
        const cwd = process.cwd();
        const viaMaintain = capturingOutput();
        const maintainDb = await createMigratedDbAdapter(cwd, {}, ':memory:');
        expect(
            await main(['self', 'maintain', '--reset-history', '--yes', '--json'], {
                output: viaMaintain.output,
                cwd,
                db: maintainDb,
            }),
        ).toBe(0);

        const viaAlias = capturingOutput();
        const aliasDb = await createMigratedDbAdapter(cwd, {}, ':memory:');
        expect(
            await main(['history', 'reset', '--yes', '--json'], {
                output: viaAlias.output,
                cwd,
                db: aliasDb,
            }),
        ).toBe(0);
        // One function behind both spellings: the payload is the same object shape and content.
        expect(JSON.parse(viaMaintain.lines.join(''))).toEqual(JSON.parse(viaAlias.lines.join('')));
    });

    test('A372 1594 R4: without --yes it refuses with the same message and exit 1', async () => {
        const cwd = process.cwd();
        const { output, lines } = capturingOutput();
        const db = await createMigratedDbAdapter(cwd, {}, ':memory:');
        const exitCode = await main(['self', 'maintain', '--reset-history', '--json'], { output, cwd, db });
        expect(exitCode).toBe(1);
        const parsed = JSON.parse(lines.join('')) as { status: string; message: string };
        expect(parsed.status).toBe('error');
        expect(parsed.message).toContain('Refusing to wipe history tables without --yes.');
    });

    test('A372 1594 R4: --reset-history with --vacuum is a usage error (exit 2)', async () => {
        const cwd = process.cwd();
        const { output, lines } = capturingOutput();
        const db = await createMigratedDbAdapter(cwd, {}, ':memory:');
        const exitCode = await main(['self', 'maintain', '--reset-history', '--vacuum', '--json'], {
            output,
            cwd,
            db,
        });
        expect(exitCode).toBe(2);
        expect(lines.join('')).toContain('--reset-history cannot be combined with --vacuum or --retention');
    });

    test('A372 1594 R4: `history reset` is hidden from --help but still registered', () => {
        const output: CommandOutput = { write: () => {}, error: () => {} };
        const program = buildProgram(createCliContext({ output }), output) as unknown as {
            commands: Array<{ name(): string; commands: Array<{ name(): string; _hidden?: boolean }> }>;
        };
        const history = program.commands.find((c) => c.name() === 'history');
        const reset = history?.commands.find((c) => c.name() === 'reset');
        expect(reset).toBeDefined();
        expect(reset?._hidden).toBe(true);
    });
});
