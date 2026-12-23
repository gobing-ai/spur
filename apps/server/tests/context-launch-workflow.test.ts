/**
 * E722 1685/1690 — the detached MCP workflow launcher passes `SPUR_OPERATION` from options and
 * rejects every unconfirmed reply. A stub executable stands in for the child CLI.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createServerContext } from '../src/context';
import { mockRuntime } from './middleware/helpers';

const dirs: string[] = [];
afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function makeKit() {
    const root = mkdtempSync(join(tmpdir(), 'spur-launch-workflow-'));
    dirs.push(root);
    const envOut = join(root, 'env-out.txt');
    const stub = join(root, 'stub-spur.sh');
    writeFileSync(
        stub,
        [
            '#!/bin/sh',
            'runid=""',
            'prev=""',
            'for a in "$@"; do',
            '  if [ "$prev" = "--run-id" ]; then runid="$a"; fi',
            '  prev="$a"',
            'done',
            'printf "%s" "$SPUR_OPERATION" > "$STUB_ENV_OUT"',
            '[ -n "$STUB_MODE" ] || STUB_MODE=ok',
            'case "$STUB_MODE" in',
            '  ok) printf \'{"status":"started","runId":"%s"}\' "$runid" ;;',
            '  other) printf \'{"status":"started","runId":"different"}\' ;;',
            '  malformed) printf "not json" ;;',
            '  fail) exit 3 ;;',
            'esac',
            '',
        ].join('\n'),
    );
    chmodSync(stub, 0o755);
    const baseEnv = { STUB_ENV_OUT: envOut };
    const make = (spurInvocation: readonly string[] | undefined, mode = 'ok') =>
        createServerContext(mockRuntime(), {
            cwd: root,
            fs: createNodeFileSystem(root),
            dbUrl: join(root, '.spur', 'launch.db'),
            ...(spurInvocation === undefined ? {} : { spurInvocation }),
            env: { ...baseEnv, STUB_MODE: mode },
        });
    return { root, stub, envOut, make };
}

describe('launchWorkflow (detached MCP workflow launcher)', () => {
    test('a confirmed start returns started + runId and forwards the operation as SPUR_OPERATION', async () => {
        const kit = makeKit();
        const ctx = kit.make([kit.stub]);
        const operation = { operationId: 'op-x', op: 'task.run', target: '0400', origin: 'mcp', caller: 'p1' };
        const started = await ctx.launchWorkflow?.('task-pipeline.yaml', {
            vars: { wbs: '0400' },
            operation,
        });
        expect(started?.status).toBe('started');
        expect(typeof started?.runId).toBe('string');
        expect(readFileSync(kit.envOut, 'utf8')).toBe(JSON.stringify(operation));
    });

    test('an absent operation strips the server environment value', async () => {
        const kit = makeKit();
        const ctx = kit.make([kit.stub]);
        const started = await ctx.launchWorkflow?.('task-pipeline.yaml', {});
        expect(started?.status).toBe('started');
        expect(readFileSync(kit.envOut, 'utf8')).toBe('');
    });

    test('a mismatched acknowledgement, malformed reply or failing child all throw unconfirmed', async () => {
        const kit = makeKit();
        for (const mode of ['other', 'malformed', 'fail']) {
            const ctx = kit.make([kit.stub], mode);
            await expect(ctx.launchWorkflow?.('wf.yaml', {})).rejects.toThrow('Workflow launch unconfirmed');
        }
    });

    test('without a spurInvocation the launcher is absent', () => {
        const kit = makeKit();
        const ctx = kit.make(undefined);
        expect(ctx.launchWorkflow).toBeUndefined();
    });
});
