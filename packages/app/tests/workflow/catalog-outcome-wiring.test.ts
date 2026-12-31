/**
 * Catalog-wide outcome wiring (task 1489 R6/R7, AC5/AC6).
 *
 * Emission alone cannot produce accuracy: a decision needs (a) a settlement site that observes the
 * ground truth and (b) a `decisions.outcomeMap` entry that says which observed labels count as
 * correct. These cases pin both halves for the in-scope catalog ids, and pin the property that
 * makes the wiring safe — a settlement step never changes the routing or exit status of the step it
 * observes.
 *
 * Task 1606 adds history-anatomy's native-action wiring: the rescue `kind: decide` (R1), the
 * `command.gate` conversions plus the declared target var (R2), and the `doctor.probe` /
 * `run.artifact` steps (R3).
 */
import { describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { parse as parseYaml } from 'yaml';
import type { DecisionService } from '../../src/decision/decision-service';
import { DecideActionRunner } from '../../src/workflow/actions/decide';

const REPO_ROOT = join(import.meta.dir, '../../../..');
// Assembled so the boundary rule about literal build-time config paths stays meaningful: these are
// the repo's own definition files under test, not a runtime config read (rule sp-runtime-path).
const WORKFLOWS_DIR = ['config', 'workflows'].join('/');

interface ActionOptions {
    command?: string;
    id?: string;
    resultFile?: string;
    executable?: string;
    args?: string[];
    softFail?: boolean;
    timeoutMs?: number | string;
    logFile?: string;
    decision?: string;
    evidence?: string[];
    skipWhenEvidenceEmpty?: boolean;
    path?: string;
    var?: string;
    missing?: string;
    artifactKind?: string;
    agent?: string;
    role?: string;
    spurBin?: string;
    input?: string;
    expectFiles?: string[];
    reportPath?: string;
    reviewCooldownHours?: string;
}

interface Action {
    kind: string;
    options?: ActionOptions;
}

interface Transition {
    from: string;
    to: string;
    terminalReason?: string;
    guard?: { kind: string; options?: { command?: string } };
}

interface Workflow {
    vars?: Record<string, string>;
    states?: Array<{ id: string; onEnter?: Action[]; onExit?: Action[] }>;
    transitions?: Transition[];
}

function load(relativePath: string): { text: string; definition: Workflow } {
    const text = readFileSync(join(REPO_ROOT, relativePath), 'utf-8');
    return { text, definition: parseYaml(text) as Workflow };
}

function actions(definition: Workflow, stateId: string): Action[] {
    const state = definition.states?.find((candidate) => candidate.id === stateId);
    if (state === undefined) throw new Error(`no state ${stateId}`);
    return [...(state.onEnter ?? []), ...(state.onExit ?? [])];
}

function shellCommands(definition: Workflow, stateId: string): string[] {
    return actions(definition, stateId)
        .filter((action) => action.kind === 'shell')
        .map((action) => action.options?.command ?? '');
}

describe('outcome map (1489 R6)', () => {
    const config = load('.spur/config.yaml').text;

    test('every in-scope catalog decision is mapped with the refine-decided labels', () => {
        const parsed = parseYaml(config) as {
            decisions?: { outcomeMap?: Record<string, Record<string, string[]>> };
        };
        const map = parsed.decisions?.outcomeMap ?? {};
        expect(map['failure-class']).toEqual({ fix: ['fixed'] });
        expect(map['idea-recommendation']).toEqual({ proceed: ['approved'], reshape: ['approved'] });
        expect(map['anatomy-validation-verdict']).toEqual({ PASS: ['clean'], FAIL: ['dirty'] });
        expect(map['executor-failure-class']).toEqual({
            'resource-exhaustion': ['succeeded'],
            auth: ['succeeded'],
            'task-defect': ['failed'],
        });
        // 1609 R3: the two verification decisions now have a ground truth — the task's real
        // completion (`passed`/`failed`), or an interactive operator answer (`operator-*`).
        expect(map['task-evidence-support']).toEqual({ supports: ['passed'], contradicts: ['failed'] });
        expect(map['gate-evidence']).toEqual({
            yes: ['passed', 'operator-yes'],
            no: ['failed', 'operator-no'],
        });
    });

    test('the excluded and deferred ids stay unmapped rather than guessed', () => {
        const parsed = parseYaml(config) as { decisions?: { outcomeMap?: Record<string, unknown> } };
        const map = parsed.decisions?.outcomeMap ?? {};
        // maker-liveness has no invocation to settle; needs-design has no independent ground
        // truth (1489 Q&A) — an absent entry keeps their accuracy null.
        expect(map['maker-liveness']).toBeUndefined();
        expect(map['needs-design']).toBeUndefined();
    });
});

/** Run one extracted shell command in a scratch run dir with a fake `spur` that records its argv. */
function runWithFakeSpur(command: string, files: Record<string, string>): { exitCode: number; spurCalls: string[] } {
    const tmp = mkdtempSync(join(tmpdir(), 'ha-settle-'));
    try {
        const run = join(tmp, '.spur', 'run');
        mkdirSync(run, { recursive: true });
        for (const [name, content] of Object.entries(files)) writeFileSync(join(run, name), content);
        const callsLog = join(tmp, 'calls.log');
        const stub = join(tmp, 'stub-spur.sh');
        writeFileSync(stub, '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$CALLS_LOG"\n');
        chmodSync(stub, 0o755);
        const proc = Bun.spawnSync(['/bin/sh', '-c', command], {
            cwd: tmp,
            env: {
                PATH: `/usr/bin:/bin:${join(Bun.which('jq') ?? '/usr/bin', '..')}`,
                __runId: 'r1',
                spurBin: stub,
                CALLS_LOG: callsLog,
            },
            stdout: 'pipe',
            stderr: 'pipe',
        });
        return {
            exitCode: proc.exitCode,
            spurCalls: existsSync(callsLog) ? readFileSync(callsLog, 'utf-8').trimEnd().split('\n') : [],
        };
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
}

describe('settlement sites (1489 R7)', () => {
    test('idea-pipeline settles idea-recommendation at the idea-eval gate, best effort', () => {
        const { definition } = load(join(WORKFLOWS_DIR, 'idea-pipeline.yaml'));
        const commands = shellCommands(definition, 'idea-eval').join('\n');
        expect(commands).toContain('decision outcome');
        expect(commands).toContain('idea-recommendation.decision');
        expect(commands).toContain('approved');
        expect(commands).toContain('rejected');
        expect(commands).toContain('--source idea-eval');
        // Best effort: the settlement cannot fail the gate — it always exits 0.
        expect(commands.trimEnd().endsWith('exit 0')).toBe(true);
    });

    test('history-anatomy settles anatomy-validation-verdict from the assertion status', () => {
        const { definition } = load(join(WORKFLOWS_DIR, 'history-anatomy.yaml'));
        const commands = shellCommands(definition, 'validate').join('\n');
        // The served id comes from `.invocationId` on the decide's result row, never derived
        // from a timestamp or a log scrape.
        expect(commands).toContain('.invocationId');
        expect(commands).toContain('anatomy-verdict.decision');
        expect(commands).toMatch(/decision outcome "\$inv" "\$o" --source anatomy-assert-clean/);
        // The assertion keeps its exit status: the soft gate's typed status picks the label and
        // the shell exits 1 unless that status was PASS.
        expect(commands).toMatch(/-validate-clean\.status[\s\S]*\[ "\$o" = clean \]/);
        const gate = actions(definition, 'validate').find((action) => action.options?.id === 'validate-clean');
        expect(gate?.kind).toBe('command.gate');
        expect(gate?.options?.softFail).toBe(true);
        expect(gate?.options?.resultFile).toMatch(/-validate-clean\.status$/);
    });

    test.skipIf(Bun.which('jq') === null)('history-anatomy settlement never changes the assertion exit status', () => {
        const { definition } = load(join(WORKFLOWS_DIR, 'history-anatomy.yaml'));
        const settle =
            shellCommands(definition, 'validate').find((command) => command.includes('decision outcome')) ?? '';
        const row = 'r1-anatomy-verdict.decision';
        const served = '{"source":"model","value":"PASS","invocationId":"inv-1"}';

        expect(runWithFakeSpur(settle, { [row]: served, 'r1-validate-clean.status': 'PASS\n' })).toEqual({
            exitCode: 0,
            spurCalls: ['decision outcome inv-1 clean --source anatomy-assert-clean'],
        });
        expect(runWithFakeSpur(settle, { [row]: served, 'r1-validate-clean.status': 'FAIL\n' })).toEqual({
            exitCode: 1,
            spurCalls: ['decision outcome inv-1 dirty --source anatomy-assert-clean'],
        });
        // A degraded row opened no invocation: nothing to settle, and the status still decides the exit.
        expect(
            runWithFakeSpur(settle, { [row]: '{"invocationId":null}', 'r1-validate-clean.status': 'FAIL\n' }),
        ).toEqual({
            exitCode: 1,
            spurCalls: [],
        });
    });
});

describe('history-anatomy native action wiring (1606)', () => {
    const { definition } = load(join(WORKFLOWS_DIR, 'history-anatomy.yaml'));

    test('R2: every helper invocation is a command.gate with an explicit budget and a typed status file', () => {
        // [state, gate id, softFail] — the two soft gates route through transition guards and
        // the settle shell; the rest abort the run on a non-zero exit, as the shells did.
        // [state, gate id, helper verb, softFail] — the two soft gates route through
        // transition guards and the settle shell; the rest abort the run on a non-zero exit,
        // as the shells did.
        const expected: Array<[string, string, string, boolean]> = [
            ['enrich', 'enrich-clean', 'anatomy-assert-clean', false],
            ['structure-gate', 'anatomy-check', 'anatomy-check', true],
            ['validate', 'validate-clean', 'anatomy-assert-clean', true],
            ['correct', 'correct-clean', 'anatomy-assert-clean', false],
            ['publish', 'anatomy-publish', 'anatomy-publish', false],
        ];
        for (const [stateId, id, verb, softFail] of expected) {
            const gates = actions(definition, stateId).filter((action) => action.kind === 'command.gate');
            expect(
                gates.map((gate) => gate.options?.id),
                `${stateId} gate ids`,
            ).toEqual([id]);
            const options = gates[0]?.options as ActionOptions;
            expect(options.executable).toBe(`\${vars.spurBin}`);
            expect(options.args?.slice(0, 2), `${id} runs without the logo`).toEqual(['--no-logo', 'history']);
            expect(
                options.args?.some((arg) => arg === verb),
                `${id} invokes its helper verb`,
            ).toBe(true);
            expect(Number(options.timeoutMs), `${id} timeoutMs`).toBeGreaterThan(0);
            expect(options.softFail ?? false, `${id} softFail`).toBe(softFail);
            expect(options.resultFile).toBe(`.spur/run/\${vars.__runId}-${id}.status`);
        }
        // ADR-069 R1: no helper program stays inline shell — the remaining shells are glue.
        const everyShell = (definition.states ?? []).flatMap((state) => shellCommands(definition, state.id)).join('\n');
        expect(everyShell).not.toMatch(/history anatomy-(?:check|assert-clean|publish)\b/);
    });

    test('R2: the publication target reaches publish through a declared var, not a sourced env file', () => {
        expect(definition.vars?.targetPath).toBe('');
        const resolve = actions(definition, 'resolve-paths');
        expect(resolve[0]?.options?.command).toContain('-target.txt');
        expect(
            resolve.filter((action) => action.kind === 'file.read.into-var').map((action) => action.options),
        ).toEqual([
            { path: `.spur/run/\${vars.__runId}-skill-dir.txt`, var: 'skillDir', missing: 'empty' },
            { path: `.spur/run/\${vars.__runId}-target.txt`, var: 'targetPath' },
        ]);
        const publish = actions(definition, 'publish').find((action) => action.options?.id === 'anatomy-publish');
        expect(publish?.options?.args?.slice(-2)).toEqual([
            `.spur/run/\${vars.__runId}-publishable.md`,
            `\${vars.targetPath}`,
        ]);
        expect(shellCommands(definition, 'publish').join('\n')).not.toContain('HA_TARGET');
    });

    test('R3: start probes the executor with doctor.probe and routes on the typed status alone', () => {
        const probes = actions(definition, 'start').filter((action) => action.kind === 'doctor.probe');
        expect(probes.map((probe) => probe.options)).toEqual([
            {
                resultFile: `.spur/run/\${vars.__runId}-doctor-probe.status`,
                spurBin: `\${vars.spurBin}`,
                agent: `\${vars.agent}`,
                role: 'reviewer',
            },
        ]);
        const fromStart = (definition.transitions ?? []).filter((transition) => transition.from === 'start');
        expect(fromStart.map((transition) => transition.to)).toEqual(['resolve-paths', 'failed']);
        expect(fromStart[0]?.guard?.options?.command).toContain('-doctor-probe.status');
        expect(fromStart[0]?.guard?.options?.command).toMatch(/grep -q '\^PASS\$'/);
        // FAIL — and a BLOCKED or missing status, which the anchored PASS guard also rejects —
        // has no executor to run the agent stages, so it terminates instead of dispatching.
        expect(fromStart[1]).toMatchObject({ to: 'failed', terminalReason: 'failed-check', guard: { kind: 'always' } });
    });

    test('R3: publish records the report and its provenance as run artifacts', () => {
        const artifacts = actions(definition, 'publish').filter((action) => action.kind === 'run.artifact');
        expect(artifacts.map((action) => [action.options?.path, action.options?.artifactKind]).sort()).toEqual([
            [`.spur/run/\${vars.__runId}-provenance.json`, 'history-anatomy-provenance'],
            [`.spur/run/\${vars.__runId}-publishable.md`, 'history-anatomy-report'],
        ]);
    });

    test('R1: the native decide makes no maker call on empty evidence and reads the artifact verbatim otherwise', async () => {
        const options = actions(definition, 'validate').find((action) => action.kind === 'decide')
            ?.options as ActionOptions;
        expect(options.decision).toBe('anatomy-validation-verdict');
        expect(options.skipWhenEvidenceEmpty).toBe(true);
        expect(options.resultFile).toBe(`.spur/run/\${vars.__runId}-anatomy-verdict.decision`);

        const tmp = mkdtempSync(join(tmpdir(), 'ha-decide-'));
        try {
            mkdirSync(join(tmp, '.spur', 'run'), { recursive: true });
            // The engine pre-resolves `${vars.*}` before the runner sees the options.
            const resolved = JSON.parse(
                JSON.stringify({ id: options.id, ...options }).replaceAll(`\${vars.__runId}`, 'r1'),
            ) as Record<string, unknown>;
            const evidence = join(tmp, '.spur', 'run', 'r1-validation-ambiguous.txt');
            const row = join(tmp, '.spur', 'run', 'r1-anatomy-verdict.decision');

            let makerCalls = 0;
            let seenInstructions: string | undefined;
            const service = {
                describe: () => ({
                    id: 'anatomy-validation-verdict',
                    type: 'choice',
                    fallback: 'FAIL',
                    parameters: [],
                }),
                decide: async (_id: string, input: { instructions?: string }) => {
                    makerCalls += 1;
                    seenInstructions = input.instructions;
                    return {
                        type: 'choice',
                        value: 'PASS',
                        maker: 'fake-maker',
                        confidence: 0.91,
                        source: 'model',
                        reason: 'accepted',
                        durationMs: 7,
                        invocationId: 'inv-1',
                        evidenceDigest: null,
                    };
                },
            } as unknown as DecisionService;
            const runner = new DecideActionRunner(createNodeFileSystem(tmp), {
                enabled: true,
                decisionService: async () => service,
            });
            const context = { runId: 'run-1', stateOrNodeId: 'validate', workdir: tmp, vars: {}, env: {} };

            // Settled verdict: the writer left 0 bytes — the declared fallback, no invocation.
            writeFileSync(evidence, '');
            const skipped = await runner.execute(resolved, context);
            expect(skipped.ok).toBe(true);
            expect(makerCalls).toBe(0);
            expect(JSON.parse(readFileSync(row, 'utf-8'))).toMatchObject({
                value: 'FAIL',
                degraded: true,
                reason: 'no-evidence',
                invocationId: null,
            });

            // Undecidable verdict: the artifact is the maker's instructions, verbatim.
            writeFileSync(evidence, 'Verdict: PASS\nprose\n');
            const decided = await runner.execute(resolved, context);
            expect(decided.ok).toBe(true);
            expect(makerCalls).toBe(1);
            expect(seenInstructions).toBe('Verdict: PASS\nprose\n');
            expect(JSON.parse(readFileSync(row, 'utf-8'))).toMatchObject({
                value: 'PASS',
                source: 'model',
                degraded: false,
                invocationId: 'inv-1',
            });
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });
});

describe('history-anatomy sidecar guard wiring (1620 R3)', () => {
    const { definition } = load(join(WORKFLOWS_DIR, 'history-anatomy.yaml'));
    const subst = (arg: string): string => arg.replaceAll(`\${vars.__runId}`, 'r1');

    test('the structure gate scopes the guard with the run sidecar and SIM memory, and correct may repair both files', () => {
        const gate = actions(definition, 'structure-gate').find((action) => action.options?.id === 'anatomy-check');
        const args = (gate?.options?.args ?? []).map(subst);
        expect(args).toEqual([
            '--no-logo',
            'history',
            'anatomy-check',
            '.spur/run/r1-candidate.md',
            '--artifact',
            '.spur/run/r1-history-anatomy-current.json',
            '--baseline',
            '.spur/run/r1-history-anatomy-baseline.json',
            '--proposals',
            '.spur/run/r1-anatomy-proposals.json',
            '--sim-memory',
            '.spur/run/r1-sim-memory.json',
        ]);
        const correctGate = actions(definition, 'correct').find((action) => action.options?.id === 'correct-clean');
        const expectArgs = (correctGate?.options?.args ?? [])
            .map(subst)
            .filter((_, i, all) => all[i - 1] === '--expect');
        expect(expectArgs).toEqual(['.spur/run/r1-candidate.md', '.spur/run/r1-anatomy-proposals.json']);
        const correctRun = actions(definition, 'correct').find((action) => action.kind === 'agent.run');
        expect((correctRun?.options?.expectFiles ?? []).map(subst)).toEqual([
            '.spur/run/r1-candidate.md',
            '.spur/run/r1-anatomy-proposals.json',
        ]);
    });

    test('running the YAML anatomy-check argv fails an empty sidecar beside a keyed option and passes after repair', async () => {
        const { runCacheCli } = await import('../../src/services/history-anatomy-cli');
        const gate = actions(definition, 'structure-gate').find((action) => action.options?.id === 'anatomy-check');
        const args = (gate?.options?.args ?? []).map(subst);
        // Drop the CLI prefix the verb wrapper supplies and invoke the same argv through the adapter.
        const checkArgv = ['check', args[3] as string, ...args.slice(4)];
        const tmp = mkdtempSync(join(tmpdir(), 'ha-wiring-'));
        try {
            const key = 'workflow:agents-md:navigation';
            const sections = [
                'Scope and provenance',
                'Executive summary',
                'Baseline comparison',
                'Findings',
                'Recurrence ledger',
                'Telemetry gaps',
                'Remediation options',
                'Performance analysis',
                'Workflow and process improvements',
                'Report-only advisories',
                'Positive patterns',
                'Evidence ledger',
            ];
            const report = sections
                .map((s) => {
                    if (s === 'Findings') {
                        return `## ${s}\n\n### f\n\n- \`key\`: \`${key}\`\n- \`category\`: \`workflow\`\n- \`impact\`: i\n- \`trend\`: \`new\`\n- \`observation\`: o\n- \`inference\`: inf\n- \`contradictions\`: none\n- \`evidenceAnchor\`: \`a.md\`\n- \`severity\`: \`P2\`\n- \`reproCommand\`: \`bun run x\`\n- \`ownerSurface\`: \`AGENTS.md\``;
                    }
                    if (s === 'Remediation options') {
                        // 1663 R2: a missing target declares its existing-vs-new intent at the boundary.
                        return `## ${s}\n\n- **finding key:** \`${key}\`\n  **target path:** \`AGENTS.md\`\n  **target intent:** \`new\`\n  **hypothesis:** Shorter navigation.\n  **owner surface:** \`AGENTS.md\`.\n  **expected impact:** fewer hunts.\n  **verification method:** next report.\n  **reversibility:** revert.`;
                    }
                    return `## ${s}\n\nbody`;
                })
                .join('\n\n');
            mkdirSync(join(tmp, '.spur/run'), { recursive: true });
            writeFileSync(join(tmp, '.spur/run/r1-candidate.md'), report);
            writeFileSync(join(tmp, '.spur/run/r1-anatomy-proposals.json'), '[]\n');
            writeFileSync(
                join(tmp, '.spur/run/r1-sim-memory.json'),
                JSON.stringify({ cooldowns: [], negativeTrials: [] }),
            );
            const argsAbs = checkArgv.map((arg) => (arg.startsWith('.spur/') ? join(tmp, arg) : arg));
            const failed = runCacheCli(argsAbs, { cwd: tmp });
            expect(failed.exitCode).toBe(1);
            expect(failed.stdout).toContain(`remediation-sidecar-empty:${key}`);
            // The correct pass writes the run's own sibling sidecar; the gate then passes.
            writeFileSync(
                join(tmp, '.spur/run/r1-anatomy-proposals.json'),
                JSON.stringify([{ source: 'history-anatomy', findingKey: key }]),
            );
            expect(runCacheCli(argsAbs, { cwd: tmp }).exitCode).toBe(0);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });
});

describe('daily attribution + review SIM wiring (1621 R1/R4)', () => {
    test('history-anatomy publish runs evolution.daily-attribution after the publish gate — advisory, never a gate', () => {
        const { definition } = load(join(WORKFLOWS_DIR, 'history-anatomy.yaml'));
        const publishActions = actions(definition, 'publish');
        const kinds = publishActions.map((action) => action.kind);
        const attribution = publishActions.find((action) => action.kind === 'evolution.daily-attribution');
        expect(attribution).toBeDefined();
        expect(attribution?.options?.reportPath).toBe(`\${vars.targetPath}`);
        expect(kinds.indexOf('evolution.daily-attribution')).toBeGreaterThan(kinds.indexOf('command.gate'));
        // The ingest shell still precedes the attribution step (proposal → observation order).
        expect(kinds.indexOf('evolution.daily-attribution')).toBeGreaterThan(kinds.lastIndexOf('shell'));
    });

    test('improvement-review declares reviewCooldownHours and threads it into the learning operations', () => {
        const { definition } = load(join(WORKFLOWS_DIR, 'improvement-review.yaml'));
        expect(definition.vars?.reviewCooldownHours).toBe('');
        for (const state of ['decide', 'apply', 'file-task', 'done']) {
            const op = actions(definition, state).find((action) => action.kind === 'improvement-review');
            expect(op?.options?.reviewCooldownHours, `${state} reviewCooldownHours`).toBe(
                `\${vars.reviewCooldownHours}`,
            );
        }
    });
});
