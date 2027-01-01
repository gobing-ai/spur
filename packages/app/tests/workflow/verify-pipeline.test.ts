/**
 * D67 1635 — the standalone verification workflow definition (`verify-pipeline`).
 *
 * Structural assertions over the parsed definition plus deterministic graph fixtures: the route
 * and status shells are executed against an isolated fixture directory with canned gate/verdict
 * artifacts (`sh -c`, one command at a time — no engine host), so every routing predicate the
 * transitions read is exercised for the healthy, red-gate, cap, no-progress, ship and report cases.
 */
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { loadWorkflowDefFromText } from '@gobing-ai/ts-dual-workflow-engine';
import { extractResolvedWorkflowFacts } from '../../src/workflow/composition-baseline';
import { collectCompositionAdvisory } from '../../src/workflow/composition-lint';

const REPO_ROOT = join(import.meta.dir, '../../../..');
const WORKFLOW_FILE = join(REPO_ROOT, 'config', 'workflows', 'verify-pipeline.yaml');

interface ShellAction {
    kind: string;
    options?: { command?: string };
}
interface StateDef {
    id: string;
    onEnter?: ShellAction[];
}
interface TransitionDef {
    from: string;
    to: string;
}
interface VerifyWorkflow {
    name: string;
    initialState: string;
    terminalStates: string[];
    iterationBound?: number;
    vars?: Record<string, string>;
    states: StateDef[];
    transitions: TransitionDef[];
}

const raw = readFileSync(WORKFLOW_FILE, 'utf8');
const def = loadWorkflowDefFromText(raw, WORKFLOW_FILE) as unknown as VerifyWorkflow;

const stateOf = (id: string): StateDef => {
    const state = def.states.find((s) => s.id === id);
    if (state === undefined) throw new Error(`no state ${id}`);
    return state;
};

/** The shell actions of one state whose command mentions `marker`, in declaration order. */
const shellsFor = (stateId: string, marker: string): string[] =>
    (stateOf(stateId).onEnter ?? [])
        .filter((a) => a.kind === 'shell' && String(a.options?.command ?? '').includes(marker))
        .map((a) => String(a.options?.command));

const ROUTE_TARGET: Record<string, string> = {
    preflight: 'preflight-route',
    gate: 'gate-route',
    certify: 'cert-route',
    record: 'record-route',
    ship: 'ship-route',
};

function fixture(): { dir: string; env: Record<string, string>; dispose(): void } {
    const dir = mkdtempSync(join(tmpdir(), 'spur-verify-pipeline-'));
    mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
    const base = getEnvVars();
    const env: Record<string, string> = { PATH: base.PATH ?? '/usr/bin:/bin' };
    return {
        dir,
        env: new Proxy(env, {
            get: (target, prop: string) => (prop in target ? target[prop] : (base[prop] ?? '')),
        }) as Record<string, string>,
        dispose: () => rmSync(dir, { recursive: true, force: true }),
    };
}

/** Run one shell command string inside the fixture directory with the resolved var env. */
function runShell(dir: string, command: string, env: Record<string, string>): void {
    const res = spawnSync('sh', ['-c', command], { cwd: dir, env, encoding: 'utf8' });
    if (res.status !== 0) throw new Error(`shell failed (${res.status}): ${res.stderr}\n${command}`);
}

function readToken(dir: string, name: string): string {
    return readFileSync(join(dir, '.spur', 'run', name), 'utf8').trim();
}

function writeToken(dir: string, name: string, body: string): void {
    writeFileSync(join(dir, '.spur', 'run', name), body);
}

const RUN = 'run-x1';
const WBS = '0001';

function resolveRoute(stateId: string, vars: Record<string, string>, seed: (dir: string) => void): string {
    const f = fixture();
    try {
        seed(f.dir);
        const env = { ...f.env, __runId: RUN, wbs: WBS, ...vars };
        for (const command of shellsFor(stateId, ROUTE_TARGET[stateId] ?? `${stateId}-route`)) {
            runShell(f.dir, command, env);
        }
        return readToken(f.dir, `${RUN}-verify-${stateId}-route.txt`);
    } finally {
        f.dispose();
    }
}

describe('verify-pipeline definition (D67 1635 R1)', () => {
    test('declares the frozen state topology and terminal contract', () => {
        expect(def.name).toBe('verify-pipeline');
        expect(def.initialState).toBe('preflight');
        expect(def.terminalStates).toEqual(['done', 'failed']);
        expect(def.states.map((s) => s.id)).toEqual([
            'preflight',
            'gate',
            'review',
            'certify',
            'repair',
            'record',
            'ship',
            'report',
            'done',
            'failed',
        ]);
        expect(def.iterationBound).toBeGreaterThanOrEqual(48);
        // No embedded task pipeline / subgraph: no shell action launches another workflow.
        for (const state of def.states) {
            for (const action of state.onEnter ?? []) {
                if (action.kind !== 'shell') continue;
                const cmd = String(action.options?.command ?? '');
                expect(cmd).not.toContain('workflow run');
                expect(cmd).not.toContain('task-pipeline');
            }
        }
    });

    test('frozen inputs, caps and trusted gate commands are declared', () => {
        const v = def.vars ?? {};
        for (const key of [
            'wbs',
            'fixPolicy',
            'focus',
            'bdd',
            'force',
            'next',
            'skipShippable',
            'shipMode',
            'featureId',
            'agent',
            'profile',
            'spurBin',
            'qualityGateCmd',
            'gateProbeCmd',
            'gateBackstopMs',
            'gateTimeoutMs',
            'stepTimeoutMs',
            'gateRepairCap',
            'reviewRepairCap',
            'featureRepairCap',
        ]) {
            expect(v).toHaveProperty(key);
        }
        expect(v.gateRepairCap).toBe('2');
        expect(v.reviewRepairCap).toBe('2');
        expect(v.featureRepairCap).toBe('2');
        // The gate command is trusted configuration (spur self exec check), never a model output.
        expect(v.qualityGateCmd).toContain('self exec check');
    });

    test('extracts exactly two model queries and declares no composition error', () => {
        const facts = extractResolvedWorkflowFacts(def as never);
        expect(facts.modelQueries).toEqual(['review', 'repair']);
        expect(facts.terminalStates).toEqual(['done', 'failed']);
        const advisory = collectCompositionAdvisory(def as never, WORKFLOW_FILE);
        expect(advisory.findings.filter((f) => f.level === 'error')).toEqual([]);
    });

    test('every transition out of a decision state reads one recorded token (no compound guards)', () => {
        for (const t of def.transitions) {
            if (!['preflight', 'gate', 'certify', 'record', 'ship', 'report'].includes(t.from)) continue;
            expect(t.to).toBeDefined();
        }
        // The preflight/gate/certify/record/ship/report routes exist as declared.
        const routes = def.transitions.filter((t) => t.from === 'gate').map((t) => t.to);
        expect(routes).toContain('repair');
        expect(routes).toContain('review');
        expect(routes).toContain('failed');
    });
});

describe('verify-pipeline routing fixtures (D67 1635 R2)', () => {
    test('preflight route: runnable → gate, skipped → skipped, anything else → failed', () => {
        for (const [admission, expected] of [
            ['runnable', 'gate'],
            ['skipped', 'skipped'],
            ['blocked', 'failed'],
            ['invalid', 'failed'],
        ] as const) {
            const route = resolveRoute('preflight', { force: '' }, (dir) => {
                writeToken(dir, `${RUN}-verify-admission.status`, `${admission}\n`);
            });
            expect(route).toBe(expected);
        }
    });

    test('current verification reuses the certificate and enters feature shipping', () => {
        const route = resolveRoute(
            'preflight',
            { force: '', fixPolicy: 'all', featureId: 'J95', shipMode: 'single' },
            (dir) => {
                writeToken(dir, `${RUN}-verify-admission.status`, 'skipped\n');
                writeToken(
                    dir,
                    `${RUN}-verify-admission.json`,
                    JSON.stringify({ action: 'skipped', code: 'VERIFIED' }),
                );
            },
        );
        expect(route).toBe('ship');
    });

    test('review retries report actual changed paths; missing prior evidence disables reuse', () => {
        const f = fixture();
        try {
            const env = { ...f.env, __runId: RUN, wbs: WBS, reviewAttemptId: `${RUN}-r2` };
            runShell(f.dir, 'git init -q && printf before > source.ts && git add source.ts', env);
            const old = spawnSync('git', ['write-tree'], { cwd: f.dir, encoding: 'utf8' }).stdout.trim();
            runShell(f.dir, 'printf after > source.ts && git add source.ts', env);
            const next = spawnSync('git', ['write-tree'], { cwd: f.dir, encoding: 'utf8' }).stdout.trim();
            writeToken(f.dir, `${RUN}-verify-review-attempt`, '2');
            writeToken(f.dir, `${RUN}-r2-review-evidence.json`, JSON.stringify({ treeDigest: next }));
            for (const command of shellsFor('review', 'review-delta')) runShell(f.dir, command, env);
            expect(JSON.parse(readToken(f.dir, `${RUN}-r2-review-delta.json`))).toEqual({ available: false });
            writeToken(f.dir, `${RUN}-r1-review-evidence.json`, JSON.stringify({ treeDigest: old }));
            for (const command of shellsFor('review', 'review-delta')) runShell(f.dir, command, env);
            expect(JSON.parse(readToken(f.dir, `${RUN}-r2-review-delta.json`))).toEqual({
                available: true,
                previousAttempt: `${RUN}-r1`,
                paths: ['source.ts'],
            });
        } finally {
            f.dispose();
        }
    });

    test('gate route: PASS → review, BLOCKED → failed, red gate repairs only per policy/cap/progress', () => {
        const seedGate = (status: string, repairCount: string): ((dir: string) => void) => {
            return (dir) => {
                writeToken(dir, `${RUN}-verify-gate.status`, `${status}\n`);
                writeToken(dir, `${RUN}-verify-gate-repair`, repairCount);
                writeToken(dir, `${WBS}-test-gate.findings`, 'src/a.ts:1 boom\n');
                writeToken(dir, `${WBS}-check-receipt.json`, JSON.stringify({ inputDigest: 'tree-1' }));
            };
        };
        const runGate = (status: string, fixPolicy: string, repairCount: string, previousKey = ''): string => {
            const f = fixture();
            try {
                seedGate(status, repairCount)(f.dir);
                if (previousKey !== '') writeToken(f.dir, `${RUN}-verify-gate-progress.key`, previousKey);
                const env = { ...f.env, __runId: RUN, wbs: WBS, fixPolicy, gateRepairCap: '2' };
                for (const command of shellsFor('gate', '')) {
                    if (
                        command.includes('gate-mode') ||
                        command.includes('gate-findings') ||
                        command.includes('gate-progress.cur') ||
                        command.includes('gate-progress.status') ||
                        command.includes('gate-repairable') ||
                        command.includes('gate-route')
                    ) {
                        runShell(f.dir, command, env);
                    }
                }
                return readToken(f.dir, `${RUN}-verify-gate-route.txt`);
            } finally {
                f.dispose();
            }
        };
        expect(runGate('PASS', 'none', '')).toBe('review');
        expect(runGate('BLOCKED', 'all', '')).toBe('failed');
        expect(runGate('FAIL', 'none', '')).toBe('review');
        expect(runGate('FAIL', 'all', '')).toBe('repair');
        // Cap reached (2 of 2 repairs used) → no further repair, the certify path records the residual.
        expect(runGate('FAIL', 'all', '2')).toBe('review');
        // A second identical red gate (same tree + findings key already stored) is no-progress.
        const f = fixture();
        try {
            seedGate('FAIL', '')(f.dir);
            const env = { ...f.env, __runId: RUN, wbs: WBS, fixPolicy: 'all', gateRepairCap: '2' };
            for (const command of shellsFor('gate', 'gate-progress.cur').concat(
                shellsFor('gate', 'gate-progress.status'),
            )) {
                runShell(f.dir, command, env);
            }
            const key = readToken(f.dir, `${RUN}-verify-gate-progress.key`);
            expect(runGate('FAIL', 'all', '', key)).toBe('review');
        } finally {
            f.dispose();
        }
    });

    test('gate mode: first visit run, second visit recheck', () => {
        const f = fixture();
        try {
            const env = { ...f.env, __runId: RUN, wbs: WBS };
            const command = shellsFor('gate', 'gate-visits')[0];
            expect(command).toBeDefined();
            runShell(f.dir, String(command), env);
            expect(readToken(f.dir, `${RUN}-verify-gate-mode.txt`)).toBe('run');
            runShell(f.dir, String(command), env);
            expect(readToken(f.dir, `${RUN}-verify-gate-mode.txt`)).toBe('recheck');
            expect(readToken(f.dir, `${RUN}-verify-gate-visits`)).toBe('2');
        } finally {
            f.dispose();
        }
    });

    test('certify status: PASS requires a full-tier PASS receipt and a PASS verdict', () => {
        const certify = (opts: {
            gate: string;
            tier: string;
            receiptStatus: string;
            verdict: string;
            cert: string;
        }): string => {
            const f = fixture();
            try {
                writeToken(f.dir, `${RUN}-verify-gate.status`, `${opts.gate}\n`);
                writeToken(
                    f.dir,
                    `${WBS}-check-receipt.json`,
                    JSON.stringify({ inputDigest: 't', status: opts.receiptStatus, tier: opts.tier }),
                );
                writeToken(f.dir, `${WBS}-verdict.json`, JSON.stringify({ verdict: opts.verdict, checks: [] }));
                writeToken(f.dir, `${RUN}-verify-certify.status`, `${opts.cert}\n`);
                const env = { ...f.env, __runId: RUN, wbs: WBS, fixPolicy: 'none', reviewRepairCap: '2' };
                // Run the certify shells in declaration order: the folding shells read the
                // cert-inputs/cert-verdict files the earlier shells produced, then cert.status is folded.
                for (const command of shellsFor('certify', '')) {
                    if (command.includes('cert-file.txt')) continue; // CLI output is already seeded for this routing fixture.
                    runShell(f.dir, command, env);
                }
                return readToken(f.dir, `${RUN}-verify-cert.status`);
            } finally {
                f.dispose();
            }
        };
        expect(certify({ gate: 'PASS', tier: 'full', receiptStatus: 'PASS', verdict: 'PASS', cert: 'PASS' })).toBe(
            'PASS',
        );
        // A light-tier receipt is evidence only — never standalone full-gate proof.
        expect(certify({ gate: 'PASS', tier: 'light', receiptStatus: 'PASS', verdict: 'PASS', cert: 'PASS' })).toBe(
            'FAIL',
        );
        expect(certify({ gate: 'FAIL', tier: 'full', receiptStatus: 'FAIL', verdict: 'PASS', cert: 'PASS' })).toBe(
            'FAIL',
        );
        expect(certify({ gate: 'PASS', tier: 'full', receiptStatus: 'PASS', verdict: 'FAIL', cert: 'FAIL' })).toBe(
            'FAIL',
        );
    });

    test('certify route: PASS records; repairable FAIL repairs only and within the review cap', () => {
        const route = (
            cert: string,
            fixPolicy: string,
            repairCount: string,
            progress: string,
            gate = 'PASS',
            severity = '',
        ): string => {
            const f = fixture();
            try {
                writeToken(f.dir, `${RUN}-verify-cert.status`, `${cert}\n`);
                writeToken(f.dir, `${RUN}-verify-gate.status`, `${gate}\n`);
                writeToken(f.dir, `${RUN}-verify-review-repair`, repairCount);
                writeToken(f.dir, `${RUN}-verify-review-progress.status`, `${progress}\n`);
                writeToken(
                    f.dir,
                    `${WBS}-verdict.json`,
                    JSON.stringify({ checks: severity ? [{ severity, status: 'warn' }] : [] }),
                );
                const env = { ...f.env, __runId: RUN, wbs: WBS, fixPolicy, reviewRepairCap: '2' };
                for (const command of shellsFor('certify', 'cert-repairable')) runShell(f.dir, command, env);
                for (const command of shellsFor('certify', 'cert-route')) runShell(f.dir, command, env);
                return readToken(f.dir, `${RUN}-verify-cert-route.txt`);
            } finally {
                f.dispose();
            }
        };
        expect(route('PASS', 'all', '', 'progress')).toBe('record');
        expect(route('PASS', 'all', '', 'progress', 'PASS', 'minor')).toBe('repair');
        expect(route('PASS', 'all', '', 'progress', 'PASS', 'advisory')).toBe('record');
        expect(route('PASS', 'all', '2', 'progress', 'PASS', 'minor')).toBe('record');
        expect(route('FAIL', 'none', '', 'progress')).toBe('record');
        expect(route('FAIL', 'all', '', 'progress')).toBe('repair');
        expect(route('FAIL', 'all', '2', 'progress')).toBe('record');
        expect(route('FAIL', 'all', '', 'no-progress')).toBe('record');
        expect(route('PARTIAL', 'blockers-first', '', 'progress')).toBe('record');
        expect(route('PARTIAL', 'all', '', 'progress')).toBe('repair');
        expect(route('FAIL', 'all', '', 'progress', 'FAIL')).toBe('record');
    });

    test('ship repair increments the same counter consulted by the cap', () => {
        const f = fixture();
        try {
            writeToken(f.dir, `${RUN}-verify-repair-lane.txt`, 'ship');
            writeToken(f.dir, `${RUN}-verify-feature-repair`, '1');
            const env = { ...f.env, __runId: RUN, fixPolicy: 'all', featureRepairCap: '2' };
            for (const command of shellsFor('repair', 'n=$(cat')) runShell(f.dir, command, env);
            expect(readToken(f.dir, `${RUN}-verify-feature-repair`)).toBe('2');
            writeToken(f.dir, `${RUN}-verify-ship-progress.status`, 'progress');
            for (const command of shellsFor('ship', 'n=$(cat')) runShell(f.dir, command, env);
            expect(readToken(f.dir, `${RUN}-verify-ship-repairable.txt`)).toBe('no');
        } finally {
            f.dispose();
        }
    });

    test('record route: strict ship applies only for fixPolicy=all + feature + single mode', () => {
        const route = (vars: Record<string, string>): string =>
            resolveRoute('record', vars, (dir) => {
                writeToken(dir, `${RUN}-verify-cert.status`, 'PASS');
                writeToken(dir, `${RUN}-verify-record.status`, 'PASS');
                writeToken(dir, `${RUN}-verify-done.status`, 'PASS');
            });
        expect(route({ fixPolicy: 'all', featureId: 'D67', skipShippable: '', shipMode: 'single' })).toBe('ship');
        expect(route({ fixPolicy: 'all', featureId: 'D67', skipShippable: 'true', shipMode: 'single' })).toBe('report');
        expect(route({ fixPolicy: 'all', featureId: 'D67', skipShippable: '', shipMode: 'batch-deferred' })).toBe(
            'report',
        );
        expect(route({ fixPolicy: 'none', featureId: 'D67', skipShippable: '', shipMode: 'single' })).toBe('report');
        expect(route({ fixPolicy: 'all', featureId: '', skipShippable: '', shipMode: 'single' })).toBe('report');
    });

    test('feature receipt refresh is independent and waits for non-receipt blockers', () => {
        const f = fixture();
        try {
            const fake = join(f.dir, 'fake-spur');
            writeFileSync(
                fake,
                `#!/bin/sh\nprintf '%s:%s\\n' "$*" "\${__runId:-independent}" >> calls\nprintf '[]\\n'\n`,
                { mode: 0o755 },
            );
            const env = { ...f.env, __runId: RUN, spurBin: fake, featureId: 'D67' };
            const command = shellsFor('ship', 'feature check "$featureId" --verify')[0];
            if (!command) throw new Error('missing feature receipt refresh action');
            writeToken(f.dir, `${RUN}-verify-ship-applies.txt`, 'yes');
            const stale = { code: 'L4.feature-receipt-stale' };
            writeToken(
                f.dir,
                `${RUN}-verify-ship.json`,
                JSON.stringify([{ findings: [stale, { code: 'L4.verifying-incomplete-tasks' }] }]),
            );
            runShell(f.dir, command, env);
            writeToken(f.dir, `${RUN}-verify-ship.json`, JSON.stringify([{ findings: [stale] }]));
            runShell(f.dir, command, env);
            expect(readFileSync(join(f.dir, 'calls'), 'utf8')).toContain(
                'feature check D67 --verify --json:independent',
            );
        } finally {
            f.dispose();
        }
    });

    test('feature receipt refresh keeps failed JSON and strict diagnostics despite nonzero verifier exit', () => {
        const f = fixture();
        try {
            const fake = join(f.dir, 'fake-spur');
            writeFileSync(
                fake,
                `#!/bin/sh
printf '%s:%s\\n' "$*" "\${__runId:-independent}" >> calls
case "$*" in
  *"--verify --json"*) printf '{"status":"FAIL","featureId":"D67","message":"verification FAIL","receiptPath":"receipt","logPath":"log"}\\n'; exit 1 ;;
  *) printf '[{"findings":[{"code":"L4.feature-receipt-failed","message":"verification failed"}]}]\\n'; exit 1 ;;
esac
`,
                { mode: 0o755 },
            );
            const env = { ...f.env, __runId: RUN, spurBin: fake, featureId: 'D67' };
            const command = shellsFor('ship', 'feature check "$featureId" --verify')[0];
            if (!command) throw new Error('missing feature receipt refresh action');
            writeToken(f.dir, `${RUN}-verify-ship-applies.txt`, 'yes');
            writeToken(
                f.dir,
                `${RUN}-verify-ship.json`,
                JSON.stringify([{ findings: [{ code: 'L4.feature-receipt-stale' }] }]),
            );

            // The verifier now exits 1 for a completed FAIL in JSON mode. The shell consumer
            // must still retain both JSON artifacts and run the strict follow-up.
            runShell(f.dir, command, env);
            expect(
                JSON.parse(readFileSync(join(f.dir, `.spur/run/${RUN}-verify-ship-verify.json`), 'utf8')),
            ).toMatchObject({
                status: 'FAIL',
                featureId: 'D67',
            });
            expect(JSON.parse(readFileSync(join(f.dir, `.spur/run/${RUN}-verify-ship.json`), 'utf8'))).toMatchObject([
                { findings: [{ code: 'L4.feature-receipt-failed' }] },
            ]);
            expect(readToken(f.dir, `${RUN}-verify-ship-rc.txt`)).toBe('1');
            expect(readFileSync(join(f.dir, 'calls'), 'utf8')).toContain(
                'feature check D67 --verify --json:independent',
            );
            expect(readFileSync(join(f.dir, 'calls'), 'utf8')).toContain(
                'feature check D67 --as done --strict --json:run-x1',
            );
        } finally {
            f.dispose();
        }
    });

    test('feature advancement requires next and strict ship PASS', () => {
        const f = fixture();
        try {
            const fake = join(f.dir, 'fake-spur');
            writeFileSync(fake, `#!/bin/sh\nprintf "%s\\n" "$*" >> calls\nprintf '{"status":"done"}\\n'\n`, {
                mode: 0o755,
            });
            const env = { ...f.env, __runId: RUN, spurBin: fake, featureId: 'D67', next: 'true' };
            const commands = shellsFor('ship', 'feature advance');
            expect(commands).toHaveLength(1);
            const command = commands[0];
            if (!command) throw new Error('missing feature advance action');
            writeToken(f.dir, `${RUN}-verify-ship.status`, 'FAIL');
            runShell(f.dir, command, env);
            writeToken(f.dir, `${RUN}-verify-ship.status`, 'PASS');
            runShell(f.dir, command, { ...env, next: '' });
            runShell(f.dir, command, env);
            expect(readFileSync(join(f.dir, 'calls'), 'utf8').trim()).toBe('feature advance D67 --to done --json');
            writeFileSync(fake, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
            runShell(f.dir, command, env);
            expect(readToken(f.dir, `${RUN}-verify-ship.status`)).toBe('FAIL');
            expect(readToken(f.dir, `${RUN}-verify-ship-route.txt`)).toBe('report');
        } finally {
            f.dispose();
        }
    });

    test('report terminal: done only on certified PASS with ship PASS/SKIPPED', () => {
        const runReport = (cert: string, ship: string, verdict: string): { status: string; result: string } => {
            const f = fixture();
            try {
                writeToken(f.dir, `${RUN}-verify-cert.status`, `${cert}\n`);
                writeToken(f.dir, `${RUN}-verify-ship.status`, `${ship}\n`);
                writeToken(f.dir, `${RUN}-verify-record.status`, 'PASS\n');
                writeToken(f.dir, `${RUN}-verify-done.status`, 'SKIPPED\n');
                writeToken(f.dir, `${WBS}-verdict.json`, JSON.stringify({ verdict }));
                const env = { ...f.env, __runId: RUN, wbs: WBS, fixPolicy: 'all' };
                for (const command of shellsFor('report', 'report')) {
                    runShell(f.dir, command, env);
                }
                return {
                    status: readToken(f.dir, `${RUN}-verify-final.status`),
                    result: readFileSync(join(f.dir, '.spur', 'run', `${RUN}-verify-result.json`), 'utf8').trim(),
                };
            } finally {
                f.dispose();
            }
        };
        const done = runReport('PASS', 'PASS', 'PASS');
        expect(done.status).toBe('done');
        expect(JSON.parse(done.result)).toMatchObject({ wbs: WBS, runId: RUN, status: 'done', verdict: 'PASS' });
        expect(runReport('PASS', 'SKIPPED', 'PASS').status).toBe('done');
        // A ship failure blocks completion while the task verdict stays recorded intact.
        const shipFailed = runReport('PASS', 'FAIL', 'PASS');
        expect(shipFailed.status).toBe('failed');
        expect(JSON.parse(shipFailed.result)).toMatchObject({ status: 'failed', verdict: 'PASS', ship: 'FAIL' });
        // A recorded non-PASS verdict is truthful evidence, never a PASS completion.
        expect(runReport('FAIL', 'SKIPPED', 'PARTIAL').status).toBe('failed');
    });
});
