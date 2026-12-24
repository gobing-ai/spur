/**
 * Task 1080 R4 — the host lifecycle hook.
 *
 * The failure list this test pins (task 1080 Plan step 1):
 *   - a hook runs `spur` outside a fleet  → no CLI call at all
 *   - a hook blocks on a slow CLI         → the report child is detached/unref'd
 *   - an unrelated Notification type      → never reported as `blocked`
 * plus the event→state mapping itself, which is the whole contract.
 *
 * The binary path is exercised too: the hook must exit 0 with a stdin payload and
 * make no CLI call without `SPUR_SPEC_ID`.
 */
import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getEnvVar, getEnvVars, removeEnvVar, setEnvVar } from '../../lib/env';
import {
    lifecycleStateFor,
    parseHookPayload,
    type ReportDeps,
    reportLifecycleHook,
    reportSeq,
    runHookFromStdin,
    SPEC_ID_ENV,
} from '../../scripts/hooks/agent-lifecycle';

const HOOK = resolve(import.meta.dir, '../../scripts/hooks', 'agent-lifecycle.ts');

/** Run the hook binary with a stdin payload; returns its exit code. */
async function runHook(payload: unknown, env: Record<string, string> = {}): Promise<number> {
    const proc = Bun.spawn(['bun', HOOK], {
        stdin: new TextEncoder().encode(JSON.stringify(payload)),
        env: { ...getEnvVars(), ...env } as Record<string, string>,
        stdout: 'pipe',
        stderr: 'pipe',
    });
    return await proc.exited;
}

const CLI = resolve(import.meta.dir, '../../../../apps/cli/src/index.ts');

/** Poll `read` until it returns a value: the hook's child is detached, so its effect lands later. */
async function eventually<T>(read: () => T | undefined, timeoutMs = 20_000): Promise<T | undefined> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const value = read();
        if (value !== undefined || Date.now() > deadline) return value;
        await new Promise((r) => setTimeout(r, 50));
    }
}

/** A temp project whose PATH resolves `spur` to `script`; the hook runs with it as cwd. */
function projectWithSpur(script: string): { dir: string; hook: (payload: unknown) => Promise<number> } {
    const dir = mkdtempSync(join(tmpdir(), 'spur-lifecycle-e2e-'));
    mkdirSync(join(dir, '.spur'));
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'spur'), `#!/bin/sh\n${script}\n`);
    chmodSync(join(dir, 'bin', 'spur'), 0o755);
    const hook = async (payload: unknown): Promise<number> =>
        await Bun.spawn(['bun', HOOK], {
            cwd: dir,
            stdin: new TextEncoder().encode(JSON.stringify(payload)),
            env: {
                ...getEnvVars(),
                PATH: `${join(dir, 'bin')}:${getEnvVar('PATH') ?? ''}`,
                [SPEC_ID_ENV]: 'proj-worker',
            } as Record<string, string>,
            stdout: 'ignore',
            stderr: 'ignore',
        }).exited;
    return { dir, hook };
}

describe('agent lifecycle hook against the real CLI (1701)', () => {
    const blocked = { hook_event_name: 'Notification', notification_type: 'permission_prompt' };

    test('AC2/AC3: a permission prompt becomes one blocked ledger row, and a stale report changes nothing', async () => {
        const { dir, hook } = projectWithSpur(`exec bun '${CLI}' "$@"`);
        try {
            const migrate = Bun.spawnSync(['bun', CLI, 'self', 'migrate'], { cwd: dir });
            expect(migrate.exitCode).toBe(0);
            expect(await hook(blocked)).toBe(0);
            const row = await eventually(() => {
                const db = new Database(join(dir, '.spur', 'spur.db'), { readonly: true });
                try {
                    const rows = db
                        .query(
                            "SELECT actor, payload_json FROM system_events WHERE event_name = 'agent.lifecycle.changed'",
                        )
                        .all() as Array<{ actor: string; payload_json: string }>;
                    return rows.length > 0 ? rows : undefined;
                } finally {
                    db.close();
                }
            });
            expect(row?.length).toBe(1);
            expect(row?.[0]?.actor).toBe('proj-worker');
            const observation = JSON.parse(row?.[0]?.payload_json ?? '{}');
            expect(observation).toMatchObject({
                member: 'proj-worker',
                state: 'blocked',
            });

            for (const seq of [1, observation.seq]) {
                const stale = Bun.spawnSync(
                    ['bun', CLI, 'agent', 'report', '--state', 'idle', '--seq', String(seq), '--json'],
                    { cwd: dir, env: { ...getEnvVars(), [SPEC_ID_ENV]: 'proj-worker' } },
                );
                expect(stale.exitCode).toBe(0);
                expect(JSON.parse(stale.stdout.toString())).toMatchObject({
                    accepted: false,
                    observation: { state: 'blocked' },
                });
            }
            const db = new Database(join(dir, '.spur', 'spur.db'), { readonly: true });
            try {
                expect(
                    db.query("SELECT actor FROM system_events WHERE event_name = 'agent.lifecycle.changed'").all(),
                ).toEqual([{ actor: 'proj-worker' }]);
            } finally {
                db.close();
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 40_000);

    test('AC5: a failed report leaves its error in the project log and never blocks the host', async () => {
        const { dir, hook } = projectWithSpur("sleep 1; echo 'report exploded' >&2; exit 1");
        const log = join(dir, '.spur', 'logs', 'agent-lifecycle.log');
        try {
            expect(await hook(blocked)).toBe(0);
            // The child is still sleeping, so the hook cannot have waited for it.
            expect(existsSync(log) ? readFileSync(log, 'utf-8') : '').not.toContain('report exploded');
            const text = await eventually(() => {
                const body = existsSync(log) ? readFileSync(log, 'utf-8') : '';
                return body.includes('report exploded') ? body : undefined;
            }, 5_000);
            expect(text).toContain('report exploded');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 15_000);
});

describe('agent lifecycle hook (1080 R4)', () => {
    test('maps the host events to states, and reports nothing for an unknown event', () => {
        expect(lifecycleStateFor('SessionStart')).toBe('idle');
        expect(lifecycleStateFor('UserPromptSubmit')).toBe('working');
        expect(lifecycleStateFor('Notification', 'permission_prompt')).toBe('blocked');
        expect(lifecycleStateFor('Stop')).toBe('idle');
        // Pi (ADR-129)
        expect(lifecycleStateFor('agent_start')).toBe('working');
        expect(lifecycleStateFor('agent_settled')).toBe('idle');
        expect(lifecycleStateFor('PreToolUse')).toBeNull();
        expect(lifecycleStateFor(undefined)).toBeNull();
    });

    test('a non-permission Notification never reports blocked', () => {
        expect(lifecycleStateFor('Notification', 'idle_prompt')).toBeNull();
        expect(lifecycleStateFor('Notification', 'auth_success')).toBeNull();
        expect(lifecycleStateFor('Notification', 'elicitation_dialog')).toBeNull();
        // A host that omits the type still reports: the registered matcher already filtered.
        expect(lifecycleStateFor('Notification')).toBe('blocked');
    });

    test('outside a fleet no CLI call is made', () => {
        const spawned: string[][] = [];
        const outcome = reportLifecycleHook(
            { hook_event_name: 'UserPromptSubmit' },
            { env: {}, spawnDetached: (argv) => spawned.push([...argv]) },
        );
        expect(outcome).toEqual({ reported: false, reason: 'outside a fleet (no SPUR_SPEC_ID)' });
        expect(spawned).toEqual([]);
    });

    test('inside a fleet the report carries the state and a monotonic sequence', () => {
        const spawned: string[][] = [];
        const outcome = reportLifecycleHook(
            { hook_event_name: 'Notification', notification_type: 'permission_prompt' },
            { env: { [SPEC_ID_ENV]: 'proj-worker' }, spawnDetached: (argv) => spawned.push([...argv]), seq: '123' },
        );
        expect(outcome).toEqual({ reported: true, state: 'blocked' });
        expect(spawned).toEqual([['spur', 'agent', 'report', '--state', 'blocked', '--seq', '123']]);
    });

    test('the sequence increases across calls and stays integral (nanosecond string)', () => {
        const a = reportSeq(1_000, 1n);
        const b = reportSeq(1_000, 2n);
        expect(a).toBe('1000000001'); // 1000 ms → 1e9 ns, plus the 1 ns sub-ms part
        expect(b).toBe('1000000002');
        expect(BigInt(b) > BigInt(a)).toBe(true);
    });

    test('a spawn failure is swallowed (fail-open, never a thrown hook)', () => {
        const outcome = reportLifecycleHook(
            { hook_event_name: 'Stop' },
            {
                env: { [SPEC_ID_ENV]: 'proj-worker' },
                spawnDetached: () => {
                    throw new Error('ENOENT');
                },
            },
        );
        expect(outcome).toEqual({ reported: false, state: 'idle', reason: 'ENOENT' });
    });

    test('an event with no lifecycle meaning reports nothing even inside a fleet', () => {
        const spawned: string[][] = [];
        const outcome = reportLifecycleHook(
            { hook_event_name: 'PreToolUse' },
            { env: { [SPEC_ID_ENV]: 'proj-worker' }, spawnDetached: (argv) => spawned.push([...argv]) },
        );
        expect(outcome).toEqual({ reported: false, reason: 'event reports no lifecycle state' });
        expect(spawned).toEqual([]);
    });

    test('the default dispatch really spawns `spur agent report`, detached, without blocking', async () => {
        // The default seam is the production path (detached + unref'd), so it is exercised
        // against a shim on PATH rather than a real CLI: the shim records its argv, which is
        // exactly the contract (command, subcommand, flags) the fleet CLI must receive.
        const dir = mkdtempSync(join(tmpdir(), 'spur-lifecycle-hook-'));
        const shim = join(dir, 'spur');
        const record = join(dir, 'argv.txt');
        writeFileSync(shim, `#!/bin/sh\nprintf '%s ' "$@" > ${record}\n`);
        chmodSync(shim, 0o755);
        const previousPath = getEnvVar('PATH');
        const previousSpec = getEnvVar(SPEC_ID_ENV);
        setEnvVar('PATH', `${dir}:${previousPath ?? ''}`);
        setEnvVar(SPEC_ID_ENV, 'proj-worker-1');
        try {
            const outcome = reportLifecycleHook({ hook_event_name: 'UserPromptSubmit' }, { seq: '42' });
            // The call returning at all is the unref/no-await property; the shim lands shortly after.
            expect(outcome).toEqual({ reported: true, state: 'working' });
            // Poll the content, not existsSync: the shim's `>` redirect creates the file before
            // printf writes it, so existence alone reads back empty under load.
            const expected = 'agent report --state working --seq 42 ';
            let argv = '';
            for (let i = 0; i < 40 && argv !== expected; i++) {
                await new Promise((r) => setTimeout(r, 50));
                argv = existsSync(record) ? readFileSync(record, 'utf-8') : '';
            }
            expect(argv).toBe(expected);
        } finally {
            if (previousPath === undefined) removeEnvVar('PATH');
            else setEnvVar('PATH', previousPath);
            if (previousSpec === undefined) removeEnvVar(SPEC_ID_ENV);
            else setEnvVar(SPEC_ID_ENV, previousSpec);
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a missing `spur` binary never crashes the host', async () => {
        // The spawn error arrives asynchronously: without a listener it would be an uncaught exception.
        const dir = mkdtempSync(join(tmpdir(), 'spur-lifecycle-nobin-'));
        const previousPath = getEnvVar('PATH');
        setEnvVar('PATH', dir);
        try {
            const outcome = reportLifecycleHook(
                { hook_event_name: 'Stop' },
                { env: { [SPEC_ID_ENV]: 'proj-worker' }, seq: '1' },
            );
            expect(outcome.state).toBe('idle');
            await new Promise((r) => setTimeout(r, 100));
        } finally {
            if (previousPath === undefined) removeEnvVar('PATH');
            else setEnvVar('PATH', previousPath);
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('the entrypoint behavior parses stdin, reports, and swallows malformed input', () => {
        const spawned: string[][] = [];
        const deps: ReportDeps = {
            env: { [SPEC_ID_ENV]: 'proj-worker' },
            spawnDetached: (argv: readonly string[]) => spawned.push([...argv]),
        };

        expect(parseHookPayload('')).toEqual({});
        expect(parseHookPayload('{"hook_event_name":"Stop"}')).toEqual({ hook_event_name: 'Stop' });
        expect(expect(() => parseHookPayload('not json')).toThrow()).toBeUndefined();

        expect(runHookFromStdin('{"hook_event_name":"Stop"}', { ...deps, seq: '5' })).toEqual({
            reported: true,
            state: 'idle',
        });
        expect(spawned).toEqual([['spur', 'agent', 'report', '--state', 'idle', '--seq', '5']]);
        expect(runHookFromStdin('not json', deps)).toEqual({
            reported: false,
            reason: 'fail-open: unreadable payload',
        });
        expect(runHookFromStdin('', deps)).toEqual({ reported: false, reason: 'event reports no lifecycle state' });
    });

    test('the binary exits 0 for a valid payload without a fleet, and for malformed stdin', async () => {
        expect(await runHook({ hook_event_name: 'Stop' })).toBe(0);
        const broken = Bun.spawn(['bun', HOOK], {
            stdin: new TextEncoder().encode('not json'),
            env: getEnvVars() as Record<string, string>,
            stdout: 'pipe',
            stderr: 'pipe',
        });
        expect(await broken.exited).toBe(0);
    });
});
