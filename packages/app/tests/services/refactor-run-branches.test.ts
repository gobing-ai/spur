/**
 * D97 1654 — focused host-service branch coverage for `refactor-run.ts`.
 *
 * Exercises the real fail-closed / hold / reconciliation branches of the host-owned guarded
 * refactor operations through direct service calls on isolated temp Git repositories and
 * persisted artifacts: missing ledger, missing current attempt, malformed/tampered plans and
 * approvals, scope/proof drift, interrupted apply/rollback readback, cached gate receipts and
 * report/record routing. No mocks replace a guard; every assertion checks actual returned route,
 * error code or persisted state.
 */
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import type { RefactorFinding } from '../../src/services/refactor-findings';
import {
    advanceRefactorCursor,
    applyRefactorFinding,
    checkRefactorFinding,
    confirmRefactorObjectiveBatch,
    confirmRefactorObjectiveScope,
    deferRefactorFinding,
    recordRefactorFindingApproval,
    recordRefactorOutcome,
    reportRefactorRun,
    resolveRefactorRun,
    rollbackRefactorFinding,
    runRefactorBaseline,
    sealRefactorFinding,
    selectRefactorFinding,
    validateRefactorRun,
} from '../../src/services/refactor-run';

const GIT_ENV: NodeJS.ProcessEnv = {
    ...getEnvVars(),
    GIT_AUTHOR_NAME: 'Refactor Branch Test',
    GIT_AUTHOR_EMAIL: 'branches@example.test',
    GIT_COMMITTER_NAME: 'Refactor Branch Test',
    GIT_COMMITTER_EMAIL: 'branches@example.test',
};

const SUM = [
    '// sum',
    'export function sum(a: number, b: number): number {',
    '    return a + b;',
    '}',
    '// end',
    '',
].join('\n');
const OTHER = ['// other', 'export const other = 1;', '// other end', ''].join('\n');

function git(dir: string, args: string[]): string {
    const res = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: GIT_ENV });
    if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
    return res.stdout;
}

function checkScript(body: string): string {
    return [
        "import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';",
        "appendFileSync('.spur/run/check-runs.log', 'run\\n');",
        "const sum = readFileSync('src/sum.ts', 'utf8');",
        body,
        '',
    ].join('\n');
}
const HEALTHY = "console.log('trusted-check PASS');\nprocess.exit(0);";
const FAIL_ON_HUNK =
    "if (sum.includes('OWN_HUNK')) { console.error('fail'); process.exit(1); }\nconsole.log('PASS');\nprocess.exit(0);";
const BLOCKED_ALWAYS = "console.error('blocked');\nprocess.exit(2);";
const MUTATE_OTHER =
    "if (sum.includes('OWN_HUNK')) { writeFileSync('src/other.ts', readFileSync('src/other.ts', 'utf8') + '// SIDE\\n'); }\nconsole.log('PASS');\nprocess.exit(0);";
const FAIL_ON_HUNK_BLOCKED_RESTORED =
    "if (sum.includes('OWN_HUNK')) { process.exit(1); }\nconst runs = readFileSync('.spur/run/check-runs.log', 'utf8').trim().split('\\n').filter(Boolean).length;\nif (runs >= 2) { process.exit(2); }\nprocess.exit(0);";

interface Repo {
    dir: string;
    dispose(): void;
    read(rel: string): string;
    write(rel: string, content: string): void;
    run(name: string): string;
    runJson<T>(name: string): T;
    exists(name: string): boolean;
    ledger<T = Record<string, unknown>>(runId: string): T;
    mutateLedger(runId: string, fn: (ledger: Record<string, unknown>) => void): void;
    writeRunJson(name: string, value: unknown): void;
}

function makeRepo(body: string = HEALTHY): Repo {
    const dir = mkdtempSync(join(tmpdir(), 'spur-refactor-branches-'));
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 'branches@example.test']);
    git(dir, ['config', 'user.name', 'Refactor Branch Test']);
    writeFileSync(join(dir, '.git', 'info', 'exclude'), '.spur/\n');
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'sum.ts'), SUM);
    writeFileSync(join(dir, 'src', 'other.ts'), OTHER);
    writeFileSync(join(dir, 'check.mjs'), checkScript(body));
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'fixture']);
    mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
    const runPath = (name: string): string => join(dir, '.spur', 'run', name);
    return {
        dir,
        dispose: () => rmSync(dir, { recursive: true, force: true }),
        read: (rel) => readFileSync(join(dir, rel), 'utf8'),
        write: (rel, content) => writeFileSync(join(dir, rel), content),
        run: (name) => readFileSync(runPath(name), 'utf8'),
        runJson: <T>(name: string) => JSON.parse(readFileSync(runPath(name), 'utf8')) as T,
        exists: (name) => existsSync(runPath(name)),
        ledger: <T>(runId: string) => JSON.parse(readFileSync(runPath(`${runId}-refactor-run.json`), 'utf8')) as T,
        mutateLedger: (runId: string, fn) => {
            const p = runPath(`${runId}-refactor-run.json`);
            const ledger = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
            fn(ledger);
            writeFileSync(p, `${JSON.stringify(ledger, null, 2)}\n`);
        },
        writeRunJson: (name, value) => writeFileSync(runPath(name), `${JSON.stringify(value, null, 2)}\n`),
    };
}

function autoFinding(id = 'RF-architect-001', overrides: Partial<RefactorFinding> = {}): RefactorFinding {
    return {
        id,
        focus: 'architect',
        severity: 'P2',
        rung: 'A2',
        title: `title ${id}`,
        evidence: [{ file: 'src/sum.ts', line: 2 }],
        preservation: 'preserving',
        fix_eligibility: 'auto',
        proposal: `proposal ${id}`,
        verify: 'bun check.mjs',
        status: 'open',
        ...overrides,
    };
}

interface RunOptions {
    scope?: string;
    focus?: string;
    fixPolicy?: string;
    mode?: string;
    auto?: boolean;
    checkCommand?: string;
    findings?: RefactorFinding[];
    answers?: boolean;
    candidates?: boolean;
}

async function startRun(repo: Repo, runId: string, options: RunOptions = {}): Promise<Record<string, string>> {
    let vars: Record<string, string> = {};
    const merge = (result: { vars: Record<string, string> }): void => {
        vars = { ...vars, ...result.vars };
    };
    const resolve = await resolveRefactorRun({
        workdir: repo.dir,
        runId,
        scope: options.scope ?? 'src',
        focus: options.focus ?? 'auto',
        description: '',
        fixPolicy: options.fixPolicy ?? 'blockers-first',
        mode: options.mode ?? 'headless',
        auto: options.auto ?? true,
        checkCommand: options.checkCommand ?? 'bun check.mjs',
    });
    merge(resolve);
    if (resolve.route !== 'baseline') return vars;
    const baseline = await runRefactorBaseline(repo.dir, runId, vars);
    merge(baseline);
    if (baseline.route !== 'analyze') return vars;
    writeFileSync(
        join(repo.dir, '.spur', 'run', `${runId}-refactor-findings.candidate.json`),
        `${JSON.stringify(options.findings ?? [autoFinding()], null, 2)}\n`,
    );
    const validate = await validateRefactorRun(repo.dir, runId);
    merge(validate);
    return vars;
}

async function prepareSealed(
    repo: Repo,
    runId: string,
    options: RunOptions & { edits?: Array<{ path: string; afterContent: string }> } = {},
): Promise<Record<string, string>> {
    let vars = await startRun(repo, runId, options);
    if (vars.refactorRoute === 'confirm-scope') {
        const scope = await confirmRefactorObjectiveScope(repo.dir, runId, { ...vars, objectiveScopeAnswer: 'yes' });
        vars = { ...vars, ...scope.vars };
        if (scope.route === 'confirm-batch') {
            const batch = await confirmRefactorObjectiveBatch(repo.dir, runId, {
                ...vars,
                objectiveBatchAnswer: 'yes',
            });
            vars = { ...vars, ...batch.vars };
        }
    }
    const select = await selectRefactorFinding(repo.dir, runId);
    vars = { ...vars, ...select.vars };
    if (select.route !== 'prepare') return vars;
    const attempt = vars.currentAttempt ?? '1';
    const findingId = vars.currentFindingId ?? 'RF-architect-001';
    const current = repo.read('src/sum.ts');
    const edits = options.edits ?? [
        { path: 'src/sum.ts', afterContent: current.replace('    return a + b;', '    return a + b; // OWN_HUNK') },
    ];
    writeFileSync(
        join(repo.dir, '.spur', 'run', `${runId}-refactor-attempt-${attempt}-patch.candidate.json`),
        `${JSON.stringify({ findingId, edits }, null, 2)}\n`,
    );
    const seal = await sealRefactorFinding(repo.dir, runId);
    return { ...vars, ...seal.vars };
}

describe('refactor-run branch coverage (1654)', () => {
    test('every host operation fails closed with ledger-missing on a fresh workdir', async () => {
        const repo = makeRepo();
        try {
            const ops = [
                () => confirmRefactorObjectiveScope(repo.dir, 'missing', {}),
                () => confirmRefactorObjectiveBatch(repo.dir, 'missing', {}),
                () => selectRefactorFinding(repo.dir, 'missing'),
                () => sealRefactorFinding(repo.dir, 'missing'),
                () => recordRefactorFindingApproval(repo.dir, 'missing', {}),
                () => deferRefactorFinding(repo.dir, 'missing', {}),
                () => applyRefactorFinding(repo.dir, 'missing', {}),
                () => checkRefactorFinding(repo.dir, 'missing', {}),
                () => rollbackRefactorFinding(repo.dir, 'missing', {}),
                () => recordRefactorOutcome(repo.dir, 'missing', {}),
                () => advanceRefactorCursor(repo.dir, 'missing'),
                () => runRefactorBaseline(repo.dir, 'missing'),
                () => validateRefactorRun(repo.dir, 'missing'),
            ];
            for (const op of ops) {
                const result = await op();
                expect(result.route).toBe('report');
                expect(result.errors?.[0]?.code).toBe('ledger-missing');
            }
            const report = await reportRefactorRun(repo.dir, 'missing');
            expect(report.route).toBe('failed');
            expect(repo.run('missing-refactor-report.md')).toContain('run ledger missing');
        } finally {
            repo.dispose();
        }
    });

    test('persisted ledger operations reject missing attempt/finding/gate state', async () => {
        const repo = makeRepo();
        try {
            const vars = await startRun(repo, 'no-attempt', { fixPolicy: 'none' });
            expect(vars.refactorRoute).toBe('select');
            const report = await reportRefactorRun(repo.dir, 'no-attempt');
            expect(report.route).toBe('done');
            expect((await selectRefactorFinding(repo.dir, 'no-attempt')).route).toBe('report');
            const confirmScope = await confirmRefactorObjectiveScope(repo.dir, 'no-attempt', {});
            expect(confirmScope.errors?.[0]?.code).toBe('objective-gate-missing');
            const confirmBatch = await confirmRefactorObjectiveBatch(repo.dir, 'no-attempt', {});
            expect(confirmBatch.errors?.[0]?.code).toBe('objective-gate-missing');
            const seal = await sealRefactorFinding(repo.dir, 'no-attempt');
            expect(seal.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('no-attempt').stop.reason).toBe('seal:no-attempt-base');
            const approve = await recordRefactorFindingApproval(repo.dir, 'no-attempt', {});
            expect(approve.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('no-attempt').stop.reason).toBe(
                'approval:no-current-attempt',
            );
            const defer = await deferRefactorFinding(repo.dir, 'no-attempt', {});
            expect(defer.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('no-attempt').stop.reason).toBe(
                'defer:no-current-attempt',
            );
            const apply = await applyRefactorFinding(repo.dir, 'no-attempt', {});
            expect(apply.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('no-attempt').stop.reason).toBe(
                'apply:no-current-attempt',
            );
            const check = await checkRefactorFinding(repo.dir, 'no-attempt', {});
            expect(check.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('no-attempt').stop.reason).toBe(
                'check:no-current-attempt',
            );
            const rollback = await rollbackRefactorFinding(repo.dir, 'no-attempt', {});
            expect(rollback.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('no-attempt').stop.reason).toBe(
                'rollback:no-current-attempt',
            );
            const recordMissingFinding = await recordRefactorOutcome(repo.dir, 'no-attempt', {});
            expect(recordMissingFinding.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('no-attempt').stop.reason).toBe(
                'record:no-current-finding',
            );
            const recordMissingAttempt = await recordRefactorOutcome(repo.dir, 'no-attempt', {
                currentFindingId: 'RF-architect-001',
            });
            expect(recordMissingAttempt.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('no-attempt').stop.reason).toBe('record:no-attempt');
            expect((await advanceRefactorCursor(repo.dir, 'no-attempt')).route).toBe('report');
        } finally {
            repo.dispose();
        }
    });

    test('resolve rejects invalid policy, focus, check command and scope inputs', async () => {
        const repo = makeRepo();
        try {
            const run = (runId: string, over: Record<string, unknown>) =>
                resolveRefactorRun({
                    workdir: repo.dir,
                    runId,
                    scope: 'src',
                    focus: 'auto',
                    description: '',
                    fixPolicy: 'none',
                    mode: 'headless',
                    auto: true,
                    checkCommand: 'bun check.mjs',
                    ...over,
                });
            expect((await run('r-policy', { fixPolicy: 'bogus' })).errors?.[0]?.code).toBe('invalid-fix-policy');
            expect((await run('r-focus', { focus: 'bogus' })).errors?.[0]?.code).toBe('focus-invalid');
            expect((await run('r-check', { checkCommand: '' })).errors?.[0]?.code).toBe('trusted-check-missing');
            expect((await run('r-escape', { scope: '../escape' })).errors?.[0]?.code).toBe('scope-escape');
            expect((await run('r-none', { scope: 'does/not/exist' })).errors?.[0]?.code).toBe('scope-not-found');
            const empty = await run('r-empty', { scope: '' });
            expect(empty.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('r-empty').stop.reason).toBe('resolve:scope-empty');
            const missingFocusLenses = await run('r-nofocus', { focus: 'api,tests' });
            expect(missingFocusLenses.route).toBe('baseline');
        } finally {
            repo.dispose();
        }
    });

    test('baseline fails closed on unresolved ledger, scope drift, index unavailable and blocked check', async () => {
        const repo = makeRepo(BLOCKED_ALWAYS);
        try {
            // Unresolved ledger: trusted check missing from a hand-written ledger.
            writeFileSync(
                join(repo.dir, '.spur', 'run', 'b-unresolved-refactor-run.json'),
                JSON.stringify({
                    runId: 'b-unresolved',
                    scope: { kind: 'file', label: 'src/sum.ts', files: ['src/sum.ts'] },
                    focus: { requested: 'auto', auto: true, lenses: ['architect'], counts: {}, reportLine: 'focus' },
                    fixPolicy: 'none',
                    mode: 'headless',
                    auto: true,
                    description: '',
                    trustedCheck: null,
                    frozenSnapshot: null,
                    frozenInputDigest: '',
                    attemptBase: null,
                    objective: null,
                    cursor: 0,
                    statuses: {},
                    outcomes: {},
                    attempts: {},
                    currentProof: null,
                    stop: null,
                }),
            );
            const unresolved = await runRefactorBaseline(repo.dir, 'b-unresolved');
            expect(unresolved.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('b-unresolved').stop.reason).toBe('run-unresolved');

            // Blocked check (exit 2) -> failed baseline-blocked.
            await startRun(repo, 'b-blocked', { fixPolicy: 'none' });
            const blocked = await runRefactorBaseline(repo.dir, 'b-blocked');
            expect(blocked.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('b-blocked').stop.reason).toBe('baseline-blocked');

            // Index unavailable via failing git dependency.
            await resolveRefactorRun({
                workdir: repo.dir,
                runId: 'b-index',
                scope: 'src',
                focus: 'auto',
                description: '',
                fixPolicy: 'none',
                mode: 'headless',
                auto: true,
                checkCommand: 'bun check.mjs',
            });
            const indexFail = await runRefactorBaseline(
                repo.dir,
                'b-index',
                {},
                { git: () => ({ status: 1, stdout: '' }) },
            );
            expect(indexFail.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('b-index').stop.reason).toBe('baseline:index-unavailable');

            // Scope drift after resolve.
            const healthy = makeRepo();
            try {
                await resolveRefactorRun({
                    workdir: healthy.dir,
                    runId: 'b-drift',
                    scope: 'src',
                    focus: 'auto',
                    description: '',
                    fixPolicy: 'none',
                    mode: 'headless',
                    auto: true,
                    checkCommand: 'bun check.mjs',
                });
                healthy.write('src/sum.ts', `${SUM}// DRIFT\n`);
                const drift = await runRefactorBaseline(healthy.dir, 'b-drift');
                expect(drift.route).toBe('report');
                expect(healthy.ledger<{ stop: { reason: string } }>('b-drift').stop.reason).toBe(
                    'baseline:scope-drift',
                );
            } finally {
                healthy.dispose();
            }
        } finally {
            repo.dispose();
        }
    });

    test('validate rejects baseline-not-green, trust drift, scope/proof drift, missing and malformed candidates, cache and policy branches', async () => {
        const repo = makeRepo();
        try {
            // Baseline not green: fresh ledger before baseline.
            await resolveRefactorRun({
                workdir: repo.dir,
                runId: 'v-unbaselined',
                scope: 'src',
                focus: 'auto',
                description: '',
                fixPolicy: 'none',
                mode: 'headless',
                auto: true,
                checkCommand: 'bun check.mjs',
            });
            const notGreen = await validateRefactorRun(repo.dir, 'v-unbaselined');
            expect(notGreen.errors?.[0]?.code).toBe('baseline-not-green');

            // Index unavailable during validate.
            const vars = await startRun(repo, 'v-base', { fixPolicy: 'none' });
            expect(vars.refactorRoute).toBe('select');
            const indexFail = await validateRefactorRun(repo.dir, 'v-base', { git: () => ({ status: 1, stdout: '' }) });
            expect(indexFail.errors?.[0]?.code).toBe('index-unavailable');

            // Repeated validate hits the cached validated artifact branch.
            const cached = await validateRefactorRun(repo.dir, 'v-base');
            expect(cached.vars.validated).toBe('cached');

            // Trusted-check identity tamper.
            const repoTrust = makeRepo();
            try {
                await startRun(repoTrust, 'v-trust', { fixPolicy: 'none' });
                repoTrust.mutateLedger('v-trust', (ledger) => {
                    (ledger.trustedCheck as Record<string, unknown>).identity = 'sha256:bad';
                });
                const trust = await validateRefactorRun(repoTrust.dir, 'v-trust');
                expect(trust.errors?.[0]?.code).toBe('trusted-check-invalid');
            } finally {
                repoTrust.dispose();
            }

            // Proof drift.
            const repoProof = makeRepo();
            try {
                await startRun(repoProof, 'v-proof', { fixPolicy: 'none' });
                repoProof.mutateLedger('v-proof', (ledger) => {
                    (ledger.currentProof as Record<string, unknown>).inputDigest = 'sha256:0';
                });
                const proof = await validateRefactorRun(repoProof.dir, 'v-proof');
                expect(proof.errors?.[0]?.code).toBe('proof-drift');
            } finally {
                repoProof.dispose();
            }

            // Missing candidate and malformed JSON candidate.
            const repoCand = makeRepo();
            try {
                await resolveRefactorRun({
                    workdir: repoCand.dir,
                    runId: 'v-cand',
                    scope: 'src',
                    focus: 'auto',
                    description: '',
                    fixPolicy: 'none',
                    mode: 'headless',
                    auto: true,
                    checkCommand: 'bun check.mjs',
                });
                const missingCandidate = await validateRefactorRun(repoCand.dir, 'v-cand');
                expect(missingCandidate.errors?.[0]?.code).toBe('baseline-not-green');
                const varsCand = await startRun(repoCand, 'v-cand2', { fixPolicy: 'none' });
                expect(varsCand.refactorRoute).toBe('select');
                writeFileSync(
                    join(repoCand.dir, '.spur', 'run', 'v-cand2-refactor-findings.candidate.json'),
                    '{not json',
                );
                repoCand.mutateLedger('v-cand2', (ledger) => {
                    ledger.validated = null;
                });
                const malformed = await validateRefactorRun(repoCand.dir, 'v-cand2');
                expect(malformed.errors?.[0]?.code).toBe('malformed-json');
                writeFileSync(join(repoCand.dir, '.spur', 'run', 'v-cand2-refactor-findings.candidate.json'), '[]');
                const emptyOk = await validateRefactorRun(repoCand.dir, 'v-cand2');
                expect(emptyOk.route === 'select' || emptyOk.route === 'confirm-scope').toBe(true);

                // Invalid policy / mode tampering on ledger drives decide policy failure branches.
                repoCand.mutateLedger('v-cand2', (ledger) => {
                    ledger.validated = null;
                    ledger.fixPolicy = 'bogus';
                });
                const badPolicy = await validateRefactorRun(repoCand.dir, 'v-cand2');
                expect(badPolicy.errors?.[0]?.code).toBe('invalid-fix-policy');
                repoCand.mutateLedger('v-cand2', (ledger) => {
                    ledger.validated = null;
                    ledger.fixPolicy = 'none';
                    ledger.mode = 'weird';
                });
                const badMode = await validateRefactorRun(repoCand.dir, 'v-cand2');
                expect(badMode.errors?.[0]?.code).toBe('invalid-agent-mode');
            } finally {
                repoCand.dispose();
            }
            // Missing candidate after a valid baseline/proof.
            const repoMissing = makeRepo();
            try {
                await resolveRefactorRun({
                    workdir: repoMissing.dir,
                    runId: 'v-missing',
                    scope: 'src',
                    focus: 'auto',
                    description: '',
                    fixPolicy: 'none',
                    mode: 'headless',
                    auto: true,
                    checkCommand: 'bun check.mjs',
                });
                await runRefactorBaseline(repoMissing.dir, 'v-missing');
                const noCand = await validateRefactorRun(repoMissing.dir, 'v-missing');
                expect(noCand.errors?.[0]?.code).toBe('findings-missing');
            } finally {
                repoMissing.dispose();
            }

            // Cached validation with missing findings artifact falls through to fresh parse.
            const repoCache = makeRepo();
            try {
                await startRun(repoCache, 'v-cache', { fixPolicy: 'none' });
                rmSync(join(repoCache.dir, '.spur', 'run', 'v-cache-refactor-findings.json'));
                const recache = await validateRefactorRun(repoCache.dir, 'v-cache');
                expect(recache.vars.validated).toBe('fresh');
            } finally {
                repoCache.dispose();
            }
        } finally {
            repo.dispose();
        }
    });

    test('seal blocks missing/tampered/drifted/malformed/mismatched plans and headless approval', async () => {
        // Trusted check tamper after select.
        const trustRepo = makeRepo();
        try {
            await startRun(trustRepo, 's-trust', { fixPolicy: 'blockers-first' });
            await selectRefactorFinding(trustRepo.dir, 's-trust');
            trustRepo.mutateLedger('s-trust', (ledger) => {
                (ledger.trustedCheck as Record<string, unknown>).identity = 'sha256:bad';
            });
            const seal = await sealRefactorFinding(trustRepo.dir, 's-trust');
            expect(seal.errors?.[0]?.code).toBe('trusted-check-invalid');
        } finally {
            trustRepo.dispose();
        }

        // Scope drift by proposal, proof drift, finding missing, finding not open.
        for (const variant of ['scope-drift', 'proof-drift', 'finding-missing', 'finding-not-open'] as const) {
            const repo = makeRepo();
            try {
                await startRun(repo, `s-${variant}`, { fixPolicy: 'blockers-first' });
                await selectRefactorFinding(repo.dir, `s-${variant}`);
                if (variant === 'scope-drift') repo.write('src/sum.ts', `${SUM}// DRIFT\n`);
                if (variant === 'proof-drift') {
                    repo.mutateLedger(`s-${variant}`, (ledger) => {
                        (ledger.attemptBase as Record<string, unknown>).inputDigest = 'sha256:0';
                    });
                }
                if (variant === 'finding-missing') {
                    repo.writeRunJson(`${'s'}-${variant}-refactor-findings.json`, []);
                }
                if (variant === 'finding-not-open') {
                    repo.writeRunJson(`s-${variant}-refactor-findings.json`, [
                        autoFinding('RF-architect-001', { status: 'applied' }),
                    ]);
                }
                const seal = await sealRefactorFinding(repo.dir, `s-${variant}`);
                expect(seal.route).toBe('record');
                expect(seal.errors?.length ?? 0).toBeGreaterThan(0);
            } finally {
                repo.dispose();
            }
        }

        // Patch candidate missing, malformed JSON, wrong shape, wrong finding, outside evidence.
        for (const variant of ['missing', 'not-json', 'shape', 'mismatch', 'outside'] as const) {
            const repo = makeRepo();
            try {
                let vars = await startRun(repo, `p-${variant}`, { fixPolicy: 'blockers-first' });
                vars = { ...vars, ...(await selectRefactorFinding(repo.dir, `p-${variant}`)).vars };
                const attempt = vars.currentAttempt ?? '1';
                const candPath = join(
                    repo.dir,
                    '.spur',
                    'run',
                    `p-${variant}-refactor-attempt-${attempt}-patch.candidate.json`,
                );
                if (variant === 'not-json') writeFileSync(candPath, '{oops');
                if (variant === 'shape') writeFileSync(candPath, JSON.stringify({ findingId: 'x' }));
                if (variant === 'mismatch') {
                    writeFileSync(
                        candPath,
                        JSON.stringify({
                            findingId: 'RF-architect-999',
                            edits: [{ path: 'src/sum.ts', afterContent: `${SUM}// x` }],
                        }),
                    );
                }
                if (variant === 'outside') {
                    writeFileSync(
                        candPath,
                        JSON.stringify({
                            findingId: 'RF-architect-001',
                            edits: [{ path: 'src/other.ts', afterContent: `${OTHER}// x` }],
                        }),
                    );
                }
                const seal = await sealRefactorFinding(repo.dir, `p-${variant}`);
                expect(seal.route).toBe('record');
                expect(seal.errors?.length ?? 0).toBeGreaterThan(0);
            } finally {
                repo.dispose();
            }
        }

        // Headless run with a taste finding never authorizes approval even if a sealed plan appears.
        const headless = makeRepo();
        try {
            const cutting = autoFinding('RF-architect-001', {
                severity: 'P2',
                preservation: 'cutting',
                fix_eligibility: 'confirm',
            });
            await startRun(headless, 's-headless', { fixPolicy: 'all', mode: 'headless', findings: [cutting] });
            const headlessLedger = headless.ledger<{
                statuses: Record<string, string>;
                validated: { deferred: string[] };
            }>('s-headless');
            expect(headlessLedger.statuses['RF-architect-001']).toBe('deferred');
            expect(headlessLedger.validated.deferred).toEqual(['RF-architect-001']);
            // Simulate a resume that already selected this finding before mode drifted headless.
            headless.mutateLedger('s-headless', (ledger) => {
                ledger.attemptBase = {
                    attempt: 1,
                    findingId: 'RF-architect-001',
                    snapshot: ledger.frozenSnapshot,
                    inputDigest: (ledger.currentProof as Record<string, unknown>).inputDigest,
                };
                const attempts = ledger.attempts as Record<string, unknown>;
                attempts['RF-architect-001'] = { attempt: 1, findingId: 'RF-architect-001', outcome: 'open' };
            });
            headless.writeRunJson('s-headless-refactor-findings.json', [cutting]);
            writeFileSync(
                join(headless.dir, '.spur', 'run', 's-headless-refactor-attempt-1-patch.candidate.json'),
                JSON.stringify({
                    findingId: 'RF-architect-001',
                    edits: [{ path: 'src/sum.ts', afterContent: `${SUM}// OWN_HUNK` }],
                }),
            );
            const seal = await sealRefactorFinding(headless.dir, 's-headless');
            expect(seal.errors?.[0]?.code).toBe('approval-not-authorized');
        } finally {
            headless.dispose();
        }
    });

    test('approval and defer branches: headless defer, plan missing/tampered, invalid answer, cancel, no/yes', async () => {
        // Headless approval is deferred (never authorized) on a persisted ledger.
        const repoHeadless = makeRepo();
        try {
            await startRun(repoHeadless, 'a-headless', { fixPolicy: 'none' });
            const deferred = await recordRefactorFindingApproval(repoHeadless.dir, 'a-headless', {
                currentFindingId: 'RF-architect-001',
                currentAttempt: '1',
            });
            expect(deferred.route).toBe('record');
            expect(
                repoHeadless.ledger<{ attempts: Record<string, { outcome: string }> }>('a-headless').attempts[
                    'RF-architect-001'
                ]?.outcome,
            ).toBe('deferred');
        } finally {
            repoHeadless.dispose();
        }

        // Plan missing, malformed, invalid answer, cancel, yes, no on interactive confirm findings.
        for (const variant of ['plan-missing', 'plan-tampered', 'bad-answer', 'cancel', 'yes', 'no'] as const) {
            const repo = makeRepo();
            try {
                const cutting = autoFinding('RF-architect-001', {
                    severity: 'P2',
                    preservation: 'cutting',
                    fix_eligibility: 'confirm',
                });
                const vars = await prepareSealed(repo, `a-${variant}`, {
                    fixPolicy: 'all',
                    mode: 'interactive',
                    auto: true,
                    findings: [cutting],
                });
                expect(vars.refactorRoute).toBe('approve');
                const planPath = join(repo.dir, '.spur', 'run', `a-${variant}-refactor-attempt-1-plan.json`);
                if (variant === 'plan-missing') rmSync(planPath);
                if (variant === 'plan-tampered') {
                    const plan = JSON.parse(readFileSync(planPath, 'utf8')) as Record<string, unknown>;
                    plan.patchDigest = 'sha256:bad';
                    writeFileSync(planPath, JSON.stringify(plan));
                }
                const answer =
                    variant === 'bad-answer'
                        ? 'maybe'
                        : variant === 'cancel'
                          ? 'cancel'
                          : variant === 'no'
                            ? 'no'
                            : 'yes';
                const approval = await recordRefactorFindingApproval(repo.dir, `a-${variant}`, {
                    currentFindingId: 'RF-architect-001',
                    currentAttempt: '1',
                    approvalAnswer: answer,
                });
                if (variant === 'yes') {
                    expect(approval.route).toBe('apply');
                } else if (variant === 'cancel' || variant === 'no') {
                    expect(approval.route).toBe('record');
                    const record = await recordRefactorOutcome(repo.dir, `a-${variant}`, {
                        ...vars,
                        ...approval.vars,
                    });
                    expect(record.route).toBe(variant === 'cancel' ? 'next' : 'next');
                } else {
                    expect(approval.route).toBe('record');
                    expect(approval.errors?.length ?? 0).toBeGreaterThan(0);
                }
            } finally {
                repo.dispose();
            }
        }

        // deferRefactorFinding records a host deferral.
        const repoDefer = makeRepo();
        try {
            await startRun(repoDefer, 'd-defer', { fixPolicy: 'none' });
            const result = await deferRefactorFinding(repoDefer.dir, 'd-defer', {
                currentFindingId: 'RF-architect-001',
                currentAttempt: '1',
            });
            expect(result.route).toBe('record');
            const record = await recordRefactorOutcome(repoDefer.dir, 'd-defer', result.vars);
            expect(record.vars.attemptOutcome).toBe('deferred');
        } finally {
            repoDefer.dispose();
        }
    });

    test('apply blocks on tampered/missing plan, approval, objective, proof drift; caches and reconciled readbacks', async () => {
        for (const variant of [
            'plan-missing',
            'plan-tampered',
            'trust-tampered',
            'objective-missing',
            'proof-drift',
        ] as const) {
            const repo = makeRepo();
            try {
                const vars = await prepareSealed(repo, `ap-${variant}`, {
                    fixPolicy: 'blockers-first',
                    mode: 'interactive',
                    auto: variant !== 'objective-missing',
                });
                expect(vars.refactorRoute).toBe('apply');
                if (variant === 'plan-missing') {
                    rmSync(join(repo.dir, '.spur', 'run', `ap-${variant}-refactor-attempt-1-plan.json`));
                }
                if (variant === 'plan-tampered') {
                    const p = join(repo.dir, '.spur', 'run', `ap-${variant}-refactor-attempt-1-plan.json`);
                    const plan = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
                    plan.patchDigest = 'sha256:bad';
                    writeFileSync(p, JSON.stringify(plan));
                }
                if (variant === 'trust-tampered') {
                    repo.mutateLedger(`ap-${variant}`, (ledger) => {
                        (ledger.trustedCheck as Record<string, unknown>).identity = 'sha256:bad';
                    });
                }
                if (variant === 'objective-missing') {
                    repo.mutateLedger(`ap-${variant}`, (ledger) => {
                        ledger.objective = null;
                    });
                }
                if (variant === 'proof-drift') {
                    repo.mutateLedger(`ap-${variant}`, (ledger) => {
                        (ledger.currentProof as Record<string, unknown>).inputDigest = 'sha256:0';
                    });
                }
                const apply = await applyRefactorFinding(repo.dir, `ap-${variant}`, vars);
                expect(apply.route).toBe('record');
                expect(apply.errors?.length ?? 0).toBeGreaterThan(0);
            } finally {
                repo.dispose();
            }
        }

        // Approval missing / tampered / identity mismatch on a confirm finding.
        const repoApproval = makeRepo();
        try {
            const cutting = autoFinding('RF-architect-001', {
                severity: 'P2',
                preservation: 'cutting',
                fix_eligibility: 'confirm',
            });
            const vars = await prepareSealed(repoApproval, 'ap-approval', {
                fixPolicy: 'all',
                mode: 'interactive',
                auto: true,
                findings: [cutting],
            });
            const missing = await applyRefactorFinding(repoApproval.dir, 'ap-approval', vars);
            expect(missing.errors?.some((e) => e.code === 'approval-missing')).toBe(true);
            const approvalVars = {
                ...vars,
                ...(
                    await recordRefactorFindingApproval(repoApproval.dir, 'ap-approval', {
                        currentFindingId: 'RF-architect-001',
                        currentAttempt: '1',
                        approvalAnswer: 'yes',
                    })
                ).vars,
            };
            const identity = await applyRefactorFinding(repoApproval.dir, 'ap-approval', {
                ...approvalVars,
                currentFindingId: 'RF-architect-999',
            });
            expect(identity.errors?.some((e) => e.code === 'plan-identity-mismatch')).toBe(true);
            const approvalPath = join(repoApproval.dir, '.spur', 'run', 'ap-approval-refactor-attempt-1-approval.json');
            const approval = JSON.parse(readFileSync(approvalPath, 'utf8')) as Record<string, unknown>;
            approval.planDigest = 'sha256:bad';
            writeFileSync(approvalPath, JSON.stringify(approval));
            const tampered = await applyRefactorFinding(repoApproval.dir, 'ap-approval', approvalVars);
            expect(tampered.route).toBe('record');
            expect(tampered.errors?.length ?? 0).toBeGreaterThan(0);
        } finally {
            repoApproval.dispose();
        }

        // Successful apply, then repeated applies exercise cached PASS and inconsistent status readback,
        // collateral drift and missing pre-snapshot branches.
        const repo = makeRepo();
        try {
            const vars = await prepareSealed(repo, 'ap-cached', {
                fixPolicy: 'blockers-first',
                mode: 'headless',
                auto: true,
            });
            const first = await applyRefactorFinding(repo.dir, 'ap-cached', vars);
            expect(first.route).toBe('check');
            const check = await checkRefactorFinding(repo.dir, 'ap-cached', { ...vars, ...first.vars });
            expect(check.route).toBe('record');
            // Reconciled readback with cached PASS gate.
            const pending = (state: string) =>
                repo.writeRunJson('ap-cached-refactor-attempt-1-apply-intent.json', {
                    schema: 'spur.refactor-intent/v1',
                    kind: 'apply',
                    planDigest: repo.runJson<{ planDigest: string }>('ap-cached-refactor-attempt-1-plan.json')
                        .planDigest,
                    targets: repo
                        .runJson<{
                            targets: Array<{
                                path: string;
                                preimage: { sha256: string };
                                after: { sha256: string; mode: string };
                            }>;
                        }>('ap-cached-refactor-attempt-1-plan.json')
                        .targets.map((t) => ({
                            path: t.path,
                            before: t.preimage.sha256,
                            after: t.after.sha256,
                            mode: t.after.mode,
                        })),
                    state,
                });
            pending('pending');
            const cachedPass = await applyRefactorFinding(repo.dir, 'ap-cached', {
                ...vars,
                ...first.vars,
            });
            expect(cachedPass.route).toBe('record');
            expect(cachedPass.vars.refactorRoute).toBe('record');
            const gateStatus = join(repo.dir, '.spur', 'run', 'ap-cached-refactor-attempt-1-gate.status');
            writeFileSync(gateStatus, 'FAIL\n');
            const cachedFail = await applyRefactorFinding(repo.dir, 'ap-cached', { ...vars, ...first.vars });
            expect(cachedFail.route).toBe('record');
            expect(cachedFail.errors?.some((error) => error.code === 'check-blocked')).toBe(true);
            writeFileSync(gateStatus, 'BLOCKED\n');
            const cachedBlocked = await applyRefactorFinding(repo.dir, 'ap-cached', { ...vars, ...first.vars });
            expect(cachedBlocked.route).toBe('record');
            expect(cachedBlocked.errors?.some((e) => e.code === 'check-blocked')).toBe(true);
            // Collateral change after the pending apply is held with residual.
            repo.write('src/other.ts', `${OTHER}// COLLATERAL\n`);
            writeFileSync(gateStatus, 'PASS\n');
            const collateral = await applyRefactorFinding(repo.dir, 'ap-cached', { ...vars, ...first.vars });
            expect(collateral.route).toBe('record');
            expect(collateral.errors?.some((e) => e.code === 'postimage-collateral')).toBe(true);
        } finally {
            repo.dispose();
        }
    });

    test('a valid sealed plan from a different run cannot authorize apply', async () => {
        const repo = makeRepo();
        try {
            const vars = await prepareSealed(repo, 'plan-owner');
            await prepareSealed(repo, 'other-owner');
            repo.writeRunJson(
                'plan-owner-refactor-attempt-1-plan.json',
                repo.runJson('other-owner-refactor-attempt-1-plan.json'),
            );
            const result = await applyRefactorFinding(repo.dir, 'plan-owner', vars);
            expect(result.errors?.some((error) => error.code === 'plan-identity-mismatch')).toBe(true);
            expect(repo.read('src/sum.ts')).toBe(SUM);
        } finally {
            repo.dispose();
        }
    });

    test('post-apply external edits cannot be certified as an applied finding', async () => {
        const repo = makeRepo();
        try {
            const id = 'external-before-check';
            const vars = await prepareSealed(repo, id);
            const applied = await applyRefactorFinding(repo.dir, id, vars);
            expect(applied.route).toBe('check');
            const external = `${repo.read('src/sum.ts')}// external edit\n`;
            repo.write('src/sum.ts', external);
            const checked = await checkRefactorFinding(repo.dir, id, { ...vars, ...applied.vars });
            expect(checked.errors?.some((error) => error.code === 'check-postimage-drift')).toBe(true);
            expect(repo.read('src/sum.ts')).toBe(external);
            expect(repo.run('check-runs.log').trim().split('\n')).toHaveLength(1);
        } finally {
            repo.dispose();
        }
    });

    test('a trusted check cannot certify an out-of-scope mutation', async () => {
        const repo = makeRepo(
            "if (sum.includes('OWN_HUNK')) writeFileSync('outside.txt', 'changed'); process.exit(0);",
        );
        try {
            const id = 'outside-check';
            const vars = await prepareSealed(repo, id);
            const applied = await applyRefactorFinding(repo.dir, id, vars);
            expect(applied.route).toBe('check');
            const checked = await checkRefactorFinding(repo.dir, id, { ...vars, ...applied.vars });
            expect(checked.errors?.some((error) => error.code === 'check-scope-drift')).toBe(true);
            expect(repo.read('outside.txt')).toBe('changed');
            expect(repo.exists(`${id}-refactor-attempt-1-gate.meta.json`)).toBe(false);
        } finally {
            repo.dispose();
        }
    });

    test('a mutating baseline cannot publish reusable green proof', async () => {
        const repo = makeRepo("writeFileSync('outside.txt', 'changed'); process.exit(0);");
        try {
            const id = 'outside-baseline';
            const vars = await startRun(repo, id);
            expect(vars.baselineStatus).toBe('BLOCKED');
            expect(repo.ledger<{ baseline: { status: string } }>(id).baseline.status).toBe('BLOCKED');
            expect(repo.read('outside.txt')).toBe('changed');
            expect(repo.exists(`${id}-refactor-findings.candidate.json`)).toBe(false);
        } finally {
            repo.dispose();
        }
    });

    test('check routes and blocks: not-applied, postimage missing, cached gate, FAIL and BLOCKED', async () => {
        // Not applied yet.
        const repoPrep = makeRepo();
        try {
            const vars = await prepareSealed(repoPrep, 'c-not-applied', {
                fixPolicy: 'blockers-first',
                mode: 'headless',
                auto: true,
            });
            const check = await checkRefactorFinding(repoPrep.dir, 'c-not-applied', vars);
            expect(check.route).toBe('report');
            expect(repoPrep.ledger<{ stop: { reason: string } }>('c-not-applied').stop.reason).toBe(
                'check:not-applied',
            );
            const report = await reportRefactorRun(repoPrep.dir, 'c-not-applied');
            expect(report.route).toBe('blocked');
        } finally {
            repoPrep.dispose();
        }

        // Postimage missing after apply.
        const repoMissing = makeRepo();
        try {
            const vars = await prepareSealed(repoMissing, 'c-missing', {
                fixPolicy: 'blockers-first',
                mode: 'headless',
                auto: true,
            });
            const apply = await applyRefactorFinding(repoMissing.dir, 'c-missing', vars);
            rmSync(join(repoMissing.dir, '.spur', 'run', 'c-missing-refactor-attempt-1-post.json'));
            const check = await checkRefactorFinding(repoMissing.dir, 'c-missing', { ...vars, ...apply.vars });
            expect(check.route).toBe('report');
            expect(repoMissing.ledger<{ stop: { reason: string } }>('c-missing').stop.reason).toBe(
                'check:postimage-missing',
            );
        } finally {
            repoMissing.dispose();
        }

        // Check FAIL -> rollback route, cached second call -> record still created.
        const repoFail = makeRepo(FAIL_ON_HUNK);
        try {
            const vars = await prepareSealed(repoFail, 'c-fail', {
                fixPolicy: 'blockers-first',
                mode: 'headless',
                auto: true,
            });
            const apply = await applyRefactorFinding(repoFail.dir, 'c-fail', vars);
            const check = await checkRefactorFinding(repoFail.dir, 'c-fail', { ...vars, ...apply.vars });
            expect(check.route).toBe('rollback');
            expect(repoFail.runJson<{ status: string }>('c-fail-refactor-attempt-1-gate.meta.json')).toHaveProperty(
                'inputDigest',
            );
            const cached = await checkRefactorFinding(repoFail.dir, 'c-fail', { ...vars, ...apply.vars });
            expect(cached.route).toBe('rollback');
            writeFileSync(join(repoFail.dir, '.spur', 'run', 'c-fail-refactor-attempt-1-gate.status'), 'PASS\n');
            const forged = await checkRefactorFinding(repoFail.dir, 'c-fail', { ...vars, ...apply.vars });
            expect(forged.errors?.some((error) => error.code === 'check-blocked')).toBe(true);
        } finally {
            repoFail.dispose();
        }

        // Check BLOCKED -> check-blocked fail.
        const repoBlocked = makeRepo("if (sum.includes('OWN_HUNK')) { process.exit(2); }\nprocess.exit(0);");
        try {
            const vars = await prepareSealed(repoBlocked, 'c-blocked', {
                fixPolicy: 'blockers-first',
                mode: 'headless',
                auto: true,
            });
            const apply = await applyRefactorFinding(repoBlocked.dir, 'c-blocked', vars);
            const check = await checkRefactorFinding(repoBlocked.dir, 'c-blocked', { ...vars, ...apply.vars });
            expect(check.route).toBe('record');
            expect(check.errors?.some((e) => e.code === 'check-blocked')).toBe(true);
        } finally {
            repoBlocked.dispose();
        }

        // Check scope drift side effect.
        const repoDrift = makeRepo(MUTATE_OTHER);
        try {
            const vars = await prepareSealed(repoDrift, 'c-drift', {
                fixPolicy: 'blockers-first',
                mode: 'headless',
                auto: true,
            });
            const apply = await applyRefactorFinding(repoDrift.dir, 'c-drift', vars);
            const check = await checkRefactorFinding(repoDrift.dir, 'c-drift', { ...vars, ...apply.vars });
            expect(check.errors?.some((e) => e.code === 'check-scope-drift')).toBe(true);
        } finally {
            repoDrift.dispose();
        }
    });

    test('rollback branches: evidence missing, gate not failed, not applied, drift, verified restore and restored block', async () => {
        // Evidence missing / gate not failed / not applied on a sealed-but-not-applied ledger.
        const repo = makeRepo();
        try {
            const vars = await prepareSealed(repo, 'rb-early', {
                fixPolicy: 'blockers-first',
                mode: 'headless',
                auto: true,
            });
            // No pre/post snapshots yet: evidence missing.
            const missing = await rollbackRefactorFinding(repo.dir, 'rb-early', vars);
            expect(missing.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('rb-early').stop.reason).toBe('rollback:evidence-missing');
            // Gate-not-failed: apply + check PASS, then attempt rollback.
            const passRepo = makeRepo();
            try {
                const passVars = await prepareSealed(passRepo, 'rb-gate-not-failed', {
                    fixPolicy: 'blockers-first',
                    mode: 'headless',
                    auto: true,
                });
                const passApply = await applyRefactorFinding(passRepo.dir, 'rb-gate-not-failed', passVars);
                await checkRefactorFinding(passRepo.dir, 'rb-gate-not-failed', { ...passVars, ...passApply.vars });
                const hold = await rollbackRefactorFinding(passRepo.dir, 'rb-gate-not-failed', {
                    ...passVars,
                    ...passApply.vars,
                });
                expect(hold.route).toBe('record');
                expect(hold.errors?.some((e) => e.code === 'gate-not-failed')).toBe(true);
            } finally {
                passRepo.dispose();
            }
        } finally {
            repo.dispose();
        }

        // Not applied with a FAIL gate record; index unavailable; drift detected.
        const repoFail = makeRepo(FAIL_ON_HUNK);
        try {
            const vars = await prepareSealed(repoFail, 'rb-fail', {
                fixPolicy: 'blockers-first',
                mode: 'headless',
                auto: true,
            });
            const apply = await applyRefactorFinding(repoFail.dir, 'rb-fail', vars);
            const check = await checkRefactorFinding(repoFail.dir, 'rb-fail', { ...vars, ...apply.vars });
            expect(check.route).toBe('rollback');
            const rollVars = { ...vars, ...apply.vars, ...check.vars };
            // Index unavailable via failing git.
            const indexFail = await rollbackRefactorFinding(repoFail.dir, 'rb-fail', rollVars, {
                git: () => ({ status: 1, stdout: '' }),
            });
            expect(indexFail.route).toBe('report');
            expect(repoFail.ledger<{ stop: { reason: string } }>('rb-fail').stop.reason).toBe(
                'rollback:index-unavailable',
            );
            // Clear the stop and drive the real verified rollback + restored check.
            repoFail.mutateLedger('rb-fail', (ledger) => {
                ledger.stop = null;
            });
            const restored = await rollbackRefactorFinding(repoFail.dir, 'rb-fail', rollVars);
            expect(restored.route).toBe('record');
            expect(restored.vars.restoredGateStatus).toBe('PASS');
            const record = await recordRefactorOutcome(repoFail.dir, 'rb-fail', { ...restored.vars });
            expect(record.vars.attemptOutcome).toBe('reverted');
            const report = await reportRefactorRun(repoFail.dir, 'rb-fail');
            expect(report.route).toBe('done');
        } finally {
            repoFail.dispose();
        }

        // Rollback with a red restored tree stops blocked; not-applied branch; drift branch.
        const repoRestoredBlocked = makeRepo(FAIL_ON_HUNK_BLOCKED_RESTORED);
        try {
            const vars = await prepareSealed(repoRestoredBlocked, 'rb-restored-blocked', {
                fixPolicy: 'blockers-first',
                mode: 'headless',
                auto: true,
            });
            const apply = await applyRefactorFinding(repoRestoredBlocked.dir, 'rb-restored-blocked', vars);
            const check = await checkRefactorFinding(repoRestoredBlocked.dir, 'rb-restored-blocked', {
                ...vars,
                ...apply.vars,
            });
            expect(check.route).toBe('rollback');
            const restored = await rollbackRefactorFinding(repoRestoredBlocked.dir, 'rb-restored-blocked', {
                ...vars,
                ...apply.vars,
                ...check.vars,
            });
            expect(restored.route).toBe('record');
            expect(restored.vars.restoredGateStatus).toBe('BLOCKED');
            expect(restored.errors?.some((e) => e.code === 'restored-gate-blocked')).toBe(true);
            const record = await recordRefactorOutcome(repoRestoredBlocked.dir, 'rb-restored-blocked', restored.vars);
            expect(record.route).toBe('report');
            expect(repoRestoredBlocked.ledger<{ stop: { outcome: string } }>('rb-restored-blocked').stop.outcome).toBe(
                'blocked',
            );
        } finally {
            repoRestoredBlocked.dispose();
        }

        // Drift after apply before rollback holds the residual instead of reversing.
        const repoDrift = makeRepo(FAIL_ON_HUNK);
        try {
            const vars = await prepareSealed(repoDrift, 'rb-drift', {
                fixPolicy: 'blockers-first',
                mode: 'headless',
                auto: true,
            });
            const apply = await applyRefactorFinding(repoDrift.dir, 'rb-drift', vars);
            const check = await checkRefactorFinding(repoDrift.dir, 'rb-drift', { ...vars, ...apply.vars });
            const rollVars = { ...vars, ...apply.vars, ...check.vars };
            repoDrift.write('src/sum.ts', `${repoDrift.read('src/sum.ts')}// EXTERNAL\n`);
            const drift = await rollbackRefactorFinding(repoDrift.dir, 'rb-drift', rollVars);
            expect(drift.errors?.some((e) => e.code === 'rollback-drift')).toBe(true);
        } finally {
            repoDrift.dispose();
        }

        // Not-applied branch with a FAIL gate recorded.
        const repoNotApplied = makeRepo();
        try {
            const vars = await prepareSealed(repoNotApplied, 'rb-not-applied', {
                fixPolicy: 'blockers-first',
                mode: 'headless',
                auto: true,
            });
            const apply = await applyRefactorFinding(repoNotApplied.dir, 'rb-not-applied', vars);
            const check = await checkRefactorFinding(repoNotApplied.dir, 'rb-not-applied', { ...vars, ...apply.vars });
            repoNotApplied.mutateLedger('rb-not-applied', (ledger) => {
                const attempts = ledger.attempts as Record<string, Record<string, unknown>>;
                attempts['RF-architect-001'] = {
                    ...(attempts['RF-architect-001'] ?? {}),
                    gate: { status: 'FAIL', exitCode: 1, inputDigest: 'sha256:0' },
                    apply: undefined,
                };
            });
            const rollback = await rollbackRefactorFinding(repoNotApplied.dir, 'rb-not-applied', check.vars);
            expect(rollback.route).toBe('report');
            expect(repoNotApplied.ledger<{ stop: { reason: string } }>('rb-not-applied').stop.reason).toBe(
                'rollback:not-applied',
            );
        } finally {
            repoNotApplied.dispose();
        }
    });

    test('record/report/next cover outcome mapping, blocked stop routing and final-tree drift', async () => {
        const repo = makeRepo();
        try {
            // startRun writes a clean report-only ledger; exercise outcome mapping variants directly.
            await startRun(repo, 'rec', { fixPolicy: 'none' });
            const base = repo.ledger<Record<string, unknown>>('rec');
            const attempts = base.attempts as Record<string, unknown>;
            attempts['RF-architect-001'] = { attempt: 1, findingId: 'RF-architect-001', outcome: 'open' };
            base.outcomes = { 'RF-architect-001': 'open' };
            base.statuses = { 'RF-architect-001': 'open' };
            writeFileSync(
                join(repo.dir, '.spur', 'run', 'rec-refactor-run.json'),
                `${JSON.stringify(base, null, 2)}\n`,
            );
            // Record with a missing findings artifact still records the outcome and next route.
            const record = await recordRefactorOutcome(repo.dir, 'rec', {
                currentFindingId: 'RF-architect-001',
                currentAttempt: '1',
            });
            expect(record.route).toBe('report');
            expect(repo.ledger<{ stop: { outcome: string; reason: string } }>('rec').stop).toEqual({
                outcome: 'blocked',
                reason: 'record:missing-outcome',
            });
            const reportBlocked = await reportRefactorRun(repo.dir, 'rec');
            expect(reportBlocked.route).toBe('blocked');
            // Final-tree drift: currentProof with mismatched digest marks report blocked.
            const drift = makeRepo();
            try {
                await startRun(drift, 'drift-final', { fixPolicy: 'none' });
                drift.mutateLedger('drift-final', (ledger) => {
                    ledger.stop = null;
                    ledger.currentProof = { status: 'PASS', inputDigest: 'sha256:0', source: 'baseline' };
                });
                const drifted = await reportRefactorRun(drift.dir, 'drift-final');
                expect(drifted.route).toBe('blocked');
                expect(drift.ledger<{ stop: { reason: string } }>('drift-final').stop.reason).toBe(
                    'report:final-tree-drift',
                );
            } finally {
                drift.dispose();
            }
        } finally {
            repo.dispose();
        }
    });
});

/** Git runner that calls `interfere` just before the nth full index read, as a concurrent process could. */
function interferingGit(nth: number, interfere: () => 'unreadable' | undefined) {
    let reads = 0;
    return (workdir: string, args: string[]): { status: number; stdout: string } => {
        if (args.join(' ') === 'ls-files -s -z') {
            reads += 1;
            if (reads === nth && interfere() === 'unreadable') return { status: 1, stdout: '' };
        }
        const run = spawnSync('git', args, { cwd: workdir, encoding: 'utf8', env: GIT_ENV });
        return { status: run.status ?? 1, stdout: run.stdout };
    };
}

/** Drive a run to a red per-finding check, the only state a rollback may start from. */
async function redCheck(repo: Repo, runId: string): Promise<Record<string, string>> {
    const vars = await prepareSealed(repo, runId);
    const apply = await applyRefactorFinding(repo.dir, runId, vars);
    const check = await checkRefactorFinding(repo.dir, runId, { ...vars, ...apply.vars });
    expect(check.route).toBe('rollback');
    return { ...vars, ...apply.vars, ...check.vars };
}

/** A concurrent session edits a sibling, overwrites the target and stages it. */
function trample(repo: Repo): undefined {
    repo.write('src/other.ts', `${OTHER}// concurrent edit\n`);
    repo.write('src/sum.ts', '// concurrent overwrite\n');
    git(repo.dir, ['add', 'src/sum.ts']);
    return undefined;
}

describe('refactor-run concurrent interference', () => {
    const codes = (result: { errors?: Array<{ code: string }> }): string[] =>
        [...new Set((result.errors ?? []).map((error) => error.code))].sort();

    test('apply refuses to certify a write whose surroundings changed underneath it', async () => {
        const repo = makeRepo();
        try {
            const vars = await prepareSealed(repo, 'apply-race');
            const result = await applyRefactorFinding(repo.dir, 'apply-race', vars, {
                git: interferingGit(2, () => trample(repo)),
            });
            expect(codes(result)).toEqual(['index-changed', 'postimage-collateral', 'postimage-mismatch']);
            // The concurrent work survives, and the residual evidence records what was found.
            expect(repo.read('src/other.ts')).toContain('// concurrent edit');
            expect(repo.exists('apply-race-refactor-attempt-1-residual.json')).toBe(true);
        } finally {
            repo.dispose();
        }
    });

    test('apply blocks when the index cannot be read after the write', async () => {
        const repo = makeRepo();
        try {
            const vars = await prepareSealed(repo, 'apply-blind');
            const result = await applyRefactorFinding(repo.dir, 'apply-blind', vars, {
                git: interferingGit(2, () => 'unreadable'),
            });
            expect(codes(result)).toEqual(['postimage-unverifiable']);
        } finally {
            repo.dispose();
        }
    });

    test('rollback does not claim a verified restore when the tree or index moved during it', async () => {
        const repo = makeRepo(FAIL_ON_HUNK);
        try {
            const vars = await redCheck(repo, 'rb-race');
            const result = await rollbackRefactorFinding(repo.dir, 'rb-race', vars, {
                git: interferingGit(2, () => trample(repo)),
            });
            expect(result.route).toBe('record');
            expect(codes(result)).toEqual(['index-changed', 'rollback-verify-failed']);
            // No restored-tree check ran, so nothing can report the finding as reverted.
            expect(repo.exists('rb-race-refactor-attempt-1-restored-gate.status')).toBe(false);
        } finally {
            repo.dispose();
        }
    });

    test('rollback blocks when the index is unreadable after the restore', async () => {
        const repo = makeRepo(FAIL_ON_HUNK);
        try {
            const vars = await redCheck(repo, 'rb-blind');
            const result = await rollbackRefactorFinding(repo.dir, 'rb-blind', vars, {
                git: interferingGit(2, () => 'unreadable'),
            });
            expect(result.route).toBe('report');
            expect(repo.ledger<{ stop: { reason: string } }>('rb-blind').stop.reason).toBe(
                'rollback:index-unavailable',
            );
            expect(repo.read('src/sum.ts')).toBe(SUM);
        } finally {
            repo.dispose();
        }
    });

    test('a restored-tree check that sees a concurrent edit cannot mark the finding reverted', async () => {
        const repo = makeRepo(FAIL_ON_HUNK);
        try {
            const vars = await redCheck(repo, 'rb-check-race');
            const result = await rollbackRefactorFinding(repo.dir, 'rb-check-race', vars, {
                git: interferingGit(3, () => trample(repo)),
            });
            expect(codes(result)).toEqual(['restored-check-scope-drift']);
            const record = await recordRefactorOutcome(repo.dir, 'rb-check-race', { ...vars, ...result.vars });
            expect(record.route).toBe('report');
            expect(repo.ledger<{ stop: { outcome: string } }>('rb-check-race').stop.outcome).toBe('blocked');
        } finally {
            repo.dispose();
        }
    });
});
