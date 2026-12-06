/**
 * `spur workflow eval` transport (A94 1413 R1).
 *
 * Failure modes first — each one would make a downstream comparison lie or fork unbounded work:
 *   - `--runs` outside 1-20 accepted (an unbounded comparison)
 *   - an unknown fixture reported as a clean run instead of a usage error listing the searched paths
 *   - `--dry-run` creating a worktree, a fixture or a report
 *   - an eval started inside an eval (the nesting refusal) resuming instead of refusing
 */
import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as appModule from '@gobing-ai/spur-app';
import { getEnvVars, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { main } from '../../../src';

interface Captured {
    code: number;
    messages: string[];
    json: unknown;
}

/** 1505 R1: a pipeline whose implement stage requires two attested capabilities. */
const CAPABILITY_PIPELINE_YAML = `name: task-pipeline
kind: state-machine
initialState: implement
vars:
  pinnedExecutor: unattested-exec
states:
  - id: implement
    onEnter:
      - kind: agent.run
        options:
          agent: \${vars.pinnedExecutor}
          prompt: hi
          requiresCapabilities:
            fsWrite: available
            processSpawn: available
  - id: done
transitions:
  - from: implement
    to: done
terminalStates:
  - done
`;

/** The pinned executor: unattested by default, attesting both required axes on request. */
function capabilityConfigYaml(attested: boolean): string {
    const attestation = attested
        ? `      executionCapabilities:\n        version: 1\n        axes:\n          fsWrite:\n            state: available\n            provenance: operator-configured\n          processSpawn:\n            state: available\n            provenance: operator-configured\n`
        : '';
    return `tasks:\n  folders: {}\n\nfeatures:\n  folders: {}\n\nagent:\n  default: coder\n  executors:\n    - name: unattested-exec\n      agent: echo-agent\n      tier: standard\n${attestation}`;
}

async function run(
    args: string[],
    cwd: string,
    env: Record<string, string | undefined> = getEnvVars(),
): Promise<Captured> {
    const messages: string[] = [];
    const code = await main(args, {
        cwd,
        env,
        output: { write: (m) => messages.push(m), error: (m) => messages.push(m) },
    });
    let json: unknown;
    try {
        json = JSON.parse(messages.at(-1) ?? '{}');
    } catch {
        json = undefined;
    }
    return { code, messages, json };
}

describe('spur workflow eval', () => {
    beforeEach(() => {
        // A killed slow case must not leak the process-global nesting refusal into its siblings.
        removeEnvVar('SPUR_EVAL_PIPELINE_ACTIVE');
    });

    test('--dry-run prints the resolved plan and creates nothing', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-eval-plan-'));
        try {
            const result = await run(['workflow', 'eval', '--dry-run', '--fixture', 'fixture-minimal'], cwd);
            const text = result.messages.join('\n');
            expect(result.code, text).toBe(0);
            expect(text).toContain('fixture-minimal');
            expect(text).toContain('runs: 1');
            // The plan names the worktree root but never creates it.
            expect(text).toContain('worktree root:');
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });

    test('an unknown fixture is a usage error naming the searched paths', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-eval-fixture-'));
        try {
            const result = await run(['workflow', 'eval', '--dry-run', '--fixture', 'nope'], cwd);
            expect(result.code).toBe(2);
            expect(result.messages.join('\n')).toContain('unknown fixture: nope');
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });

    test('--runs outside 1-20 is a usage error', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-eval-runs-'));
        try {
            for (const runs of ['0', '21']) {
                const result = await run(['workflow', 'eval', '--dry-run', '--runs', runs], cwd);
                expect([runs, result.code]).toEqual([runs, 2]);
                expect(result.messages.join('\n')).toContain('between 1 and 20');
            }
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });

    test('the nesting guard refuses and says why', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-eval-nested-'));
        try {
            // The guard reads the process environment (it must reach forked children), so set it here
            // rather than through the injectable env bag.
            setEnvVar('SPUR_EVAL_PIPELINE_ACTIVE', '1');
            const result = await run(['workflow', 'eval', '--dry-run'], cwd);
            expect(result.code).toBe(1);
            expect(result.messages.join('\n')).toContain('REFUSING to run');
        } finally {
            removeEnvVar('SPUR_EVAL_PIPELINE_ACTIVE');
            await rm(cwd, { recursive: true, force: true });
        }
    });

    test('a text run reports each record and exits 1 when the pipeline failed', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-eval-text-'));
        try {
            seedProject(root, { pipelineExit: 1 });
            // Pinned to the single smoke fixture: this case is about the record/failure rendering, not
            // about which fixtures the flagless default selects (1486).
            const result = await run(['workflow', 'eval', '--fixture', 'fixture-minimal'], root);
            const text = result.messages.join('\n');
            expect(result.code, text).toBe(1);
            // The record line and the report path are the text contract.
            expect(text).toContain('[task-pipeline.yaml] verdict=');
            expect(text).toContain('report:');
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    }, 60_000);

    test('an unsatisfiable ladder refuses before any fixture task or worktree exists (1505 R1)', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-eval-preflight-'));
        try {
            seedProject(root);
            writeFileSync(join(root, '.spur', 'config.yaml'), capabilityConfigYaml(false));
            writeFileSync(join(root, 'config', 'workflows', 'task-pipeline.yaml'), CAPABILITY_PIPELINE_YAML);
            const worktreesBefore = Bun.spawnSync(['git', 'worktree', 'list'], { cwd: root }).stdout.toString();
            const result = await run(['workflow', 'eval', '--split', 'tuning', '--json'], root);
            const text = result.messages.join('\n');
            expect(result.code, text).toBe(1);
            expect(text).toContain('capability preflight refused');
            // The refusal names the stage, the selector, the elected executor and the unmet axes.
            expect(text).toContain("stage 'implement'");
            expect(text).toContain("selector 'unattested-exec'");
            expect(text).toContain("elected executor 'unattested-exec'");
            expect(text).toContain('fsWrite');
            expect(text).toContain('processSpawn');
            // --json stdout stays one parseable document; the diagnostic rode the error payload.
            expect(result.json).toBeDefined();
            // Nothing was spent: no fixture ran, so no worktree and no report appeared.
            const worktreesAfter = Bun.spawnSync(['git', 'worktree', 'list'], { cwd: root }).stdout.toString();
            expect(worktreesAfter).toBe(worktreesBefore);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    test('an attested ladder is not refused and the fixture runs (1505 R1/AC2)', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-eval-attested-'));
        try {
            seedProject(root);
            writeFileSync(join(root, '.spur', 'config.yaml'), capabilityConfigYaml(true));
            writeFileSync(join(root, 'config', 'workflows', 'task-pipeline.yaml'), CAPABILITY_PIPELINE_YAML);
            const result = await run(['workflow', 'eval', '--fixture', 'fixture-minimal'], root);
            const text = result.messages.join('\n');
            expect(text).not.toContain('capability preflight refused');
            expect(result.code, text).toBe(0);
            expect(text).toContain('report:');
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    }, 60_000);

    test('a harness failure is reported through the JSON error path', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-eval-broken-'));
        try {
            seedProject(root, { pipelineExit: 1 });
            // Remove the stub CLI: `task create` cannot run, so the harness fails outside the
            // usage-error family and the verb reports a plain error (exit 1).
            writeFileSync(join(root, 'apps', 'cli', 'src', 'index.ts'), 'process.exit(2);\n');
            const result = await run(['workflow', 'eval', '--json'], root);
            expect(result.code).toBe(1);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    }, 60_000);

    test('the JSON plan is emitted through the envelope', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-eval-envelope-'));
        try {
            seedProject(root);
            const result = await run(['workflow', 'eval', '--dry-run', '--json', '--json-envelope'], root);
            expect(result.code, result.messages.join('\n')).toBe(0);
            // Consumers parse all stdout, so a progress line must not precede the JSON document.
            expect(JSON.parse(result.messages.join('\n'))).toEqual(result.json);
            const payload = result.json as {
                ok: boolean;
                data?: {
                    report: {
                        runCount: number;
                        records: { split: string | null }[];
                        tuningPassRate: number | null;
                        holdoutPassRate: number | null;
                    };
                };
            };
            expect(payload.data?.report.runCount).toBe(1);
            // The flagless default is the whole manifest: 7 tuning + 3 holdout, and the pipeline
            // itself was never spawned (a dry run).
            const records = payload.data?.report.records ?? [];
            expect(records).toHaveLength(10);
            expect(records.filter((r) => r.split === 'tuning')).toHaveLength(7);
            expect(records.filter((r) => r.split === 'holdout')).toHaveLength(3);
            expect(payload.data?.report.tuningPassRate).toBeNull();
            expect(payload.data?.report.holdoutPassRate).toBeNull();
        } finally {
            await rm(root, { recursive: true, force: true });
        }
        // Two full-gate runs exceeded 120s under parallel host load (63-75s in isolation); bound only
        // this real ten-fixture integration case, never the suite-wide timeout.
        // 1505 added two real eval invocations to this file; under parallel host load the flagless
        // ten-fixture default now needs more than the 240s the two-run case alone required.
    }, 360_000);

    test('--split holdout selects only the holdout fixtures', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-eval-split-'));
        try {
            const result = await run(['workflow', 'eval', '--dry-run', '--split', 'holdout'], cwd);
            const text = result.messages.join('\n');
            expect(result.code, text).toBe(0);
            expect(text).toContain('fixture ambiguous-spec-guard (holdout)');
            expect(text).toContain('fixture holdout-bugfix-edge (holdout)');
            expect(text).toContain('fixture holdout-feature-integration (holdout)');
            expect(text).not.toContain('fixture fast-doc-edit');
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });

    test('--split bogus is a usage error', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-eval-split-bad-'));
        try {
            const result = await run(['workflow', 'eval', '--dry-run', '--split', 'bogus'], cwd);
            expect(result.code).toBe(2);
            expect(result.messages.join('\n')).toContain('unknown --split value bogus');
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });

    test('an explicit --fixture still resolves and plans cleanly', async () => {
        const cwd = mkdtempSync(join(tmpdir(), 'spur-eval-fix-one-'));
        try {
            const result = await run(
                ['workflow', 'eval', '--dry-run', '--split', 'all', '--fixture', 'fixture-minimal'],
                cwd,
            );
            const text = result.messages.join('\n');
            expect(result.code, text).toBe(0);
            expect(text).toContain('fixture fixture-minimal (explicit)');
            expect(text).not.toContain('fixture fast-doc-edit');
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    });
});

/**
 * A hermetic eval project: a git worktree-add target, a pipeline, `.spur/config.yaml`, and a stub
 * `apps/cli/src/index.ts` the harness spawns to seed fixtures (it answers with a synthetic WBS).
 */
function seedProject(root: string, options: { pipelineExit?: number } = {}): void {
    mkdirSync(join(root, 'config', 'workflows'), { recursive: true });
    mkdirSync(join(root, 'node_modules'), { recursive: true });
    mkdirSync(join(root, '.spur'), { recursive: true });
    mkdirSync(join(root, 'apps', 'cli', 'src'), { recursive: true });
    writeFileSync(join(root, '.spur', 'config.yaml'), 'tasks:\n  folders: []\n\nfeatures:\n  folders: []\n');
    writeFileSync(
        join(root, 'config', 'workflows', 'task-pipeline.yaml'),
        'name: task-pipeline\ninitialState: s\nstates:\n  - id: s\ntransitions: []\n',
    );
    // The stub answers `task create` with a WBS and exits with `pipelineExit` for a pipeline run.
    writeFileSync(
        join(root, 'apps', 'cli', 'src', 'index.ts'),
        [
            'const argv = process.argv.slice(2);',
            `if (argv[0] === "workflow") process.exit(${String(options.pipelineExit ?? 0)});`,
            'console.log(JSON.stringify({ wbs: "9500" }));',
            '',
        ].join('\n'),
    );
    writeFileSync(join(root, '.gitignore'), '.spur/run\n.spur/spur.db\nnode_modules/\n');
    for (const argv of [
        ['init', '-q', '.'],
        ['add', '.'],
        ['-c', 'user.email=a@b', '-c', 'user.name=n', 'commit', '-qm', 'init'],
    ]) {
        expect(Bun.spawnSync(['git', ...argv], { cwd: root }).exitCode).toBe(0);
    }
}

describe('spur workflow eval --improvement-request (1542)', () => {
    test('is exclusive with the legacy operands', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-eval-req-'));
        try {
            const r = await run(['workflow', 'eval', 'p.yaml', '--improvement-request', 'r.json', '--json'], dir);
            expect(r.code).toBe(2);
            expect(r.json).toMatchObject({ ok: false, error: { code: 'usage' } });
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('refuses an unreadable request with its stable code, spending nothing', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-eval-req-'));
        try {
            const r = await run(['workflow', 'eval', '--improvement-request', 'missing.json', '--json'], dir, {});
            expect(r.code).toBe(1);
            expect(r.json).toMatchObject({ ok: false, error: { code: 'request-missing' } });
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

test('--improvement-request refuses from inside a run and leaves the marker in place (1542 R1)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'spur-eval-req-'));
    try {
        const env = { SPUR_RUN_ID: 'run-parent' };
        const r = await run(['workflow', 'eval', '--improvement-request', 'r.json', '--json'], dir, env);
        expect(r.code).toBe(1);
        expect(r.json).toMatchObject({ ok: false, error: { code: 'nested-origin' } });
        expect(env.SPUR_RUN_ID).toBe('run-parent');
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('--improvement-request reports a serviced receipt in JSON and text, preflighting through the CLI (1542)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'spur-eval-req-'));
    let preflights = 0;
    mkdirSync(join(dir, 'workflows'), { recursive: true });
    writeFileSync(
        join(dir, 'workflows', 'p.yaml'),
        'name: p\ninitialState: s\nstates:\n  - id: s\n    onEnter:\n      - kind: note\n        options:\n          message: hi\ntransitions: []\n',
    );
    // Transport-only: the service itself is proven in packages/app; this pins what the CLI hands it
    // (cwd, the caller env, an installed-argv shape, a preflight seam) and how it prints the outcome.
    const spy = spyOn(appModule, 'serviceWorkflowEvalRequest').mockImplementation(async (options) => {
        expect(options.projectDir).toBe(dir);
        expect(options.spurArgv).toHaveLength(2);
        expect(await options.preflight(join(dir, 'workflows', 'p.yaml'))).toEqual([]);
        preflights++;
        return {
            status: 'replayed',
            receiptPath: join(dir, 'result.json'),
            reportPath: null,
            warnings: [],
            receipt: { requestId: 'wer_x', status: 'measured', passed: true, score: 1200, reason: null },
        } as unknown as Awaited<ReturnType<typeof appModule.serviceWorkflowEvalRequest>>;
    });
    try {
        const json = await run(['workflow', 'eval', '--improvement-request', 'r.json', '--json'], dir, {});
        expect(json.code).toBe(0);
        expect(json.json).toMatchObject({ ok: true, status: 'replayed', receipt: { requestId: 'wer_x' } });
        const text = await run(['workflow', 'eval', '--improvement-request', 'r.json'], dir, {});
        expect(text.code).toBe(0);
        expect(text.messages.join('\n')).toContain('replayed wer_x: measured passed=true score=1200');
        expect(text.messages.join('\n')).toContain(`receipt: ${join(dir, 'result.json')}`);
        expect(preflights).toBe(2);
    } finally {
        spy.mockRestore();
        await rm(dir, { recursive: true, force: true });
    }
});
