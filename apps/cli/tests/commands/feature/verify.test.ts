/**
 * Thin-wrapper tests for `spur feature verify` (apps/cli/src/commands/feature/verify.ts; script-absorption PR-5).
 * The app operation is pinned by packages/app tests and the golden parity test
 * (apps/cli/tests/script-absorption-pr5-parity.test.ts); this pins the flag/env mapping, the
 * message prefix and the exit codes through `main()`.
 */

import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { invalidateSpurConfig } from '@gobing-ai/spur-config/loader';
import { main } from '../../../src/index';
import { createCapturedOutput, runCli, runMain } from '../../helpers';

let cwd: string;

beforeAll(async () => {
    cwd = mkdtempSync(join(tmpdir(), 'spur-feature-verify-test-'));
    await mkdir(join(cwd, 'docs', 'features'), { recursive: true });
});

afterAll(() => {
    rmSync(cwd, { recursive: true, force: true });
});

async function run(argv: string[], env: Record<string, string | undefined> = {}) {
    const output = createCapturedOutput();
    let stderr = '';
    const errSpy = spyOn(process.stderr, 'write').mockImplementation((chunk) => {
        stderr += String(chunk);
        return true;
    });
    try {
        const exitCode = await main(argv, { cwd, output, env: { PATH: getEnvVars().PATH, ...env } });
        return { exitCode, out: output.messages.join('\n'), err: output.errors.join('\n'), stderr };
    } finally {
        errSpy.mockRestore();
    }
}

const DEPRECATION_WARNING =
    'warning: `spur feature verify` is deprecated and will be removed in the next release; use `spur feature check <id> --verify` instead.';

describe('spur feature check --verify', () => {
    test('an unsafe feature id is refused with exit 1 and no deprecation warning', async () => {
        const r = await run(['feature', 'check', '../x', '--verify', '--run-id', 'v1']);
        expect(r.exitCode).toBe(1);
        expect(r.err).toBe('feature verify: Error: refusing unsafe feature id: ../x');
    });

    test('ids and command fall back to the workflow env names', async () => {
        const unknown = await run(['feature', 'check', '--verify'], {
            featureId: 'D9',
            __runId: 'v2',
            verificationCmd: 'true',
        });
        expect(unknown.exitCode).toBe(1);
        expect(unknown.err).toBe('feature verify: Error: feature D9 not found in the configured features directory');
        const noRun = await run(['feature', 'check', 'D9', '--verify', '--cmd', 'true']);
        expect(noRun.exitCode).toBe(1);
        expect(noRun.err).toBe('feature verify: Error: feature D9 not found in the configured features directory');
    });

    test('--json --json-envelope failure emits structured JSON error', async () => {
        const r = await run(['feature', 'check', '../x', '--verify', '--run-id', 'v1', '--json', '--json-envelope']);
        expect(r.exitCode).toBe(1);
        expect(JSON.parse(r.out)).toMatchObject({
            ok: false,
            error: { message: expect.stringContaining('refusing unsafe feature id') },
        });
    });

    test('completes PASS in human, --json, and composite-progress modes', async () => {
        const repo = mkdtempSync(join(tmpdir(), 'spur-feature-verify-ok-'));
        try {
            await mkdir(join(repo, 'docs', 'features'), { recursive: true });
            await mkdir(join(repo, '.spur'), { recursive: true });
            writeFileSync(
                join(repo, 'docs', 'features', 'Q_sample.md'),
                '---\nid: Q\nname: Sample\nstatus: active\n---\n\n# Q: Sample\n',
            );
            writeFileSync(
                join(repo, '.spur', 'config.yaml'),
                'builder:\n  actions:\n    check-feature:\n      - step1\n    step1: "true"\n',
            );
            writeFileSync(join(repo, '.gitignore'), '.spur/\n');
            const git = (args: string[]) => {
                const res = spawnSync('git', args, { cwd: repo, stdio: 'ignore' });
                if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed`);
            };
            git(['init', '-q', '.']);
            git(['add', '.gitignore', 'docs/features/Q_sample.md']);
            git(['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'init']);

            // Human mode + explicit --cmd override (opens its own run row)
            const human = await runMain(['feature', 'check', 'Q', '--verify', '--cmd', 'true'], repo, {
                SPUR_SKIP_GLOBAL_CONFIG: 'true',
                __runId: '',
            });
            expect(human.code, human.stderr).toBe(0);
            expect(human.stdout).toContain('feature verify: Q verification PASS');

            // --json mode + composite check-feature (exercises onProgress + toEnvelopeJson)
            const json = await runMain(['feature', 'check', 'Q', '--verify', '--json'], repo, {
                SPUR_SKIP_GLOBAL_CONFIG: 'true',
                __runId: '',
            });
            expect(json.code, json.stderr).toBe(0);
            expect(JSON.parse(json.stdout)).toMatchObject({ status: 'PASS', featureId: 'Q' });
            expect(json.stderr).toContain('[1/1] true');

            // A completed verification failure is still recorded for lifecycle human mode, but
            // JSON callers must receive a nonzero process status instead of trusting the receipt
            // only after the command has already succeeded.
            const failedJson = await runMain(['feature', 'check', 'Q', '--verify', '--cmd', 'false', '--json'], repo, {
                SPUR_SKIP_GLOBAL_CONFIG: 'true',
                __runId: '',
            });
            expect(failedJson.code, failedJson.stderr).toBe(1);
            const failed = JSON.parse(failedJson.stdout) as {
                status: string;
                featureId: string;
                effectiveCmd: string;
                receiptPath: string;
                logPath: string;
            };
            expect(failed).toMatchObject({ status: 'FAIL', featureId: 'Q', effectiveCmd: 'false' });
            expect(readFileSync(failed.receiptPath, 'utf8')).toContain('"status": "FAIL"');
            expect(readFileSync(failed.logPath, 'utf8')).toBe('');

            // Process-level probe: the real `bun run .../src/index.ts` entry preserves the same
            // JSON payload while returning the nonzero exit to a shell caller.
            const child = await runCli(['feature', 'check', 'Q', '--verify', '--cmd', 'false', '--json'], repo, {
                SPUR_SKIP_GLOBAL_CONFIG: 'true',
                __runId: '',
            });
            expect(child.code, child.stderr).toBe(1);
            expect(child.json).toMatchObject({ status: 'FAIL', featureId: 'Q' });
        } finally {
            invalidateSpurConfig();
            rmSync(repo, { recursive: true, force: true });
        }
    });
});

describe('spur feature verify (deprecated alias)', () => {
    test('emits deprecation warning and delegates refusal with exit 1', async () => {
        const r = await run(['feature', 'verify', '../x', '--run-id', 'v1']);
        expect(r.exitCode).toBe(1);
        expect(r.err).toBe(`${DEPRECATION_WARNING}\nfeature verify: Error: refusing unsafe feature id: ../x`);
    });

    test('ids and command fall back to the workflow env names', async () => {
        const unknown = await run(['feature', 'verify'], {
            featureId: 'D9',
            __runId: 'v2',
            verificationCmd: 'true',
        });
        expect(unknown.exitCode).toBe(1);
        expect(unknown.err).toBe(
            `${DEPRECATION_WARNING}\nfeature verify: Error: feature D9 not found in the configured features directory`,
        );
        const noRun = await run(['feature', 'verify', 'D9', '--cmd', 'true']);
        // 1246 R2: an empty run id is no longer refused — the pass opens its own feature-lifecycle
        // run row (and finalizes it failed when the pass cannot run, as here for unknown D9).
        expect(noRun.exitCode).toBe(1);
        expect(noRun.err).toBe(
            `${DEPRECATION_WARNING}\nfeature verify: Error: feature D9 not found in the configured features directory`,
        );
    });
});
