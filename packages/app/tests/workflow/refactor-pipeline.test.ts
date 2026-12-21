/**
 * D97 task 1652 — workflow-owned preservation-safe refactor pipeline.
 *
 * Real dual-workflow engine runs (WorkflowAppService + migrated in-memory DB + real git
 * fixtures under a temp dir) plus direct host-operation checks for the guarded apply/rollback
 * contract. Fixtures are isolated Git repositories; the trusted check is a real `bun check.mjs`
 * script whose body varies per scenario; the model is a stub AgentService that writes only the
 * declared scratch artifacts (or a deliberate source mutation to prove the untrusted author
 * boundary). No repository file outside the temp fixtures is touched.
 */
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import type { HitlRequest, HitlResponder } from '@gobing-ai/ts-dual-workflow-engine';
import { loadWorkflowDefFromText } from '@gobing-ai/ts-dual-workflow-engine';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import type { AgentService } from '../../src/services/agent-service';
import type { RefactorFinding, RefactorFocus } from '../../src/services/refactor-findings';
import {
    applyRefactorFinding,
    checkRefactorFinding,
    confirmRefactorObjectiveBatch,
    confirmRefactorObjectiveScope,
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
import type { RuleService } from '../../src/services/rule-service';
import { WorkflowAppService } from '../../src/services/workflow-service';
import { extractResolvedWorkflowFacts } from '../../src/workflow/composition-baseline';

const REPO_ROOT = join(import.meta.dir, '../../../..');
const WORKFLOW_FILE = join(REPO_ROOT, 'config', 'workflows', 'refactor-pipeline.yaml');
const WORKFLOW_TEXT = readFileSync(WORKFLOW_FILE, 'utf8');

type RefactorRunResult = Awaited<ReturnType<WorkflowAppService['run']>> & { finalState: string };

const SUM_BASE = [
    '// sum helper',
    'export function sum(a: number, b: number): number {',
    '    const first = a;',
    '    const second = b;',
    '    return first + second;',
    '}',
    '// end',
    '',
].join('\n');
const OTHER_BASE = ['// other helper', 'export const other = 1;', '// other end', ''].join('\n');

const GIT_ENV: NodeJS.ProcessEnv = {
    ...getEnvVars(),
    GIT_AUTHOR_NAME: 'Refactor Test',
    GIT_AUTHOR_EMAIL: 'refactor@example.test',
    GIT_COMMITTER_NAME: 'Refactor Test',
    GIT_COMMITTER_EMAIL: 'refactor@example.test',
};

function git(dir: string, args: string[]): string {
    const res = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: GIT_ENV });
    if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed (${res.status}): ${res.stderr}`);
    return res.stdout;
}

interface Fixture {
    dir: string;
    dispose(): void;
    read(rel: string): string;
    write(rel: string, content: string): void;
    runPath(name: string): string;
    exists(name: string): boolean;
    readRun<T>(name: string): T;
    checkRuns(): number;
    porcelain(): string;
    indexBlob(path: string): string;
}

interface FixtureOptions {
    sum?: string;
    other?: string;
    checkBody?: string;
    prior?: 'staged-unstaged' | 'none';
}

function makeFixture(options: FixtureOptions = {}): Fixture {
    const dir = mkdtempSync(join(tmpdir(), 'spur-refactor-'));
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 'refactor@example.test']);
    git(dir, ['config', 'user.name', 'Refactor Test']);
    writeFileSync(join(dir, '.git', 'info', 'exclude'), '.spur/\n');
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'sum.ts'), options.sum ?? SUM_BASE);
    writeFileSync(join(dir, 'src', 'other.ts'), options.other ?? OTHER_BASE);
    writeFileSync(join(dir, 'check.mjs'), buildCheck(options.checkBody ?? healthyCheckBody()));
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'fixture']);
    if (options.prior === 'staged-unstaged') {
        const staged = SUM_BASE.replace('    const second = b;', '    const second = b; // STAGED_PRIOR');
        writeFileSync(join(dir, 'src', 'sum.ts'), staged);
        git(dir, ['add', 'src/sum.ts']);
        writeFileSync(
            join(dir, 'src', 'sum.ts'),
            staged.replace('    const first = a;', '    const first = a; // UNSTAGED_PRIOR'),
        );
    }
    mkdirSync(join(dir, '.spur', 'run'), { recursive: true });
    return {
        dir,
        dispose: () => rmSync(dir, { recursive: true, force: true }),
        read: (rel) => readFileSync(join(dir, rel), 'utf8'),
        write: (rel, content) => {
            mkdirSync(dirname(join(dir, rel)), { recursive: true });
            writeFileSync(join(dir, rel), content);
        },
        runPath: (name) => join(dir, '.spur', 'run', name),
        exists: (name) => existsSync(join(dir, '.spur', 'run', name)),
        readRun: <T>(name: string) => JSON.parse(readFileSync(join(dir, '.spur', 'run', name), 'utf8')) as T,
        checkRuns: () => {
            const path = join(dir, '.spur', 'run', 'check-runs.log');
            return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).length : 0;
        },
        porcelain: () => git(dir, ['status', '--porcelain']).trim(),
        indexBlob: (path) => git(dir, ['ls-files', '-s', '-z', '--', path]),
    };
}

function buildCheck(body: string): string {
    return [
        "import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';",
        "appendFileSync('.spur/run/check-runs.log', 'run\\n');",
        "const sum = readFileSync('src/sum.ts', 'utf8');",
        body,
        '',
    ].join('\n');
}
function healthyCheckBody(): string {
    return "console.log('trusted-check PASS');\nprocess.exit(0);";
}
function redBaselineCheckBody(): string {
    return "console.error('trusted-check FAIL: red baseline');\nprocess.exit(1);";
}
function failOnOwnHunkBody(): string {
    return "if (sum.includes('REFACTOR_OWN_HUNK')) { console.error('trusted-check FAIL: own hunk'); process.exit(1); }\nconsole.log('trusted-check PASS');\nprocess.exit(0);";
}
function checkMutationBody(): string {
    return "if (sum.includes('REFACTOR_OWN_HUNK')) { writeFileSync('src/other.ts', readFileSync('src/other.ts', 'utf8') + '// CHECK_SIDE_EFFECT\\n'); }\nconsole.log('trusted-check PASS');\nprocess.exit(0);";
}
function failRestoredGateBody(): string {
    return "const runs = readFileSync('.spur/run/check-runs.log', 'utf8').trim().split('\\n').filter(Boolean).length;\nif (sum.includes('REFACTOR_OWN_HUNK')) { console.error('trusted-check FAIL: own hunk'); process.exit(1); }\nif (runs >= 3) { console.error('trusted-check FAIL: restored tree still red'); process.exit(1); }\nconsole.log('trusted-check PASS');\nprocess.exit(0);";
}

function finding(id: string, overrides: Partial<RefactorFinding> = {}): RefactorFinding {
    const focus = (id.split('-')[1] ?? 'architect') as RefactorFocus;
    return {
        id,
        focus,
        severity: 'P1',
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

interface PatchEdit {
    path: string;
    afterContent: string;
    afterMode?: string;
}

interface AgentScript {
    findings: RefactorFinding[];
    patch(findingId: string, dir: string, currentSum: string): PatchEdit[];
    onLens?: (dir: string) => void;
    onPatch?: (dir: string, findingId: string) => void;
}

interface AgentStub extends AgentService {
    readonly calls: Array<{ kind: 'lens' | 'patch'; findingId?: string }>;
    readonly prompts: string[];
}

function makeAgent(dir: string, script: AgentScript): AgentStub {
    const calls: Array<{ kind: 'lens' | 'patch'; findingId?: string }> = [];
    const prompts: string[] = [];
    const service = {
        calls,
        prompts,
        runTraced: async (prompt: string | undefined) => {
            const text = prompt ?? '';
            prompts.push(text);
            const match = /absolute path: (.+)$/m.exec(text);
            const expectPath = match?.[1]?.trim();
            if (expectPath === undefined) throw new Error(`agent stub: no expectFile path in prompt: ${text}`);
            if (text.includes('refactor-lens')) {
                calls.push({ kind: 'lens' });
                script.onLens?.(dir);
                writeFileSync(expectPath, `${JSON.stringify(script.findings, null, 2)}\n`);
            } else if (text.includes('refactor-patch')) {
                const idMatch = /for finding (RF-[a-z]+-\d+)/.exec(text);
                const findingId = idMatch?.[1] ?? '';
                calls.push({ kind: 'patch', findingId });
                script.onPatch?.(dir, findingId);
                const currentSum = readFileSync(join(dir, 'src', 'sum.ts'), 'utf8');
                const edits = script.patch(findingId, dir, currentSum);
                writeFileSync(expectPath, `${JSON.stringify({ findingId, edits }, null, 2)}\n`);
            } else {
                throw new Error(`agent stub: unexpected work item: ${text}`);
            }
            return { exitCode: 0, stdout: '' };
        },
    };
    return service as unknown as AgentStub;
}

function ownHunkPatch(findingId: string, _dir: string, currentSum: string): PatchEdit[] {
    const marker = `    return first + second; // REFACTOR_OWN_HUNK ${findingId}`;
    return [{ path: 'src/sum.ts', afterContent: currentSum.replace('    return first + second;', marker) }];
}

interface EngineOptions {
    vars?: Record<string, string>;
    answers?: string[];
    onAsk?: (request: HitlRequest, dir: string, answer: string) => void;
    defaultAnswer?: string;
}

async function runEngine(
    fixture: Fixture,
    runId: string,
    script: AgentScript,
    options: EngineOptions = {},
): Promise<{ result: RefactorRunResult; asked: HitlRequest[]; calls: AgentStub['calls']; prompts: string[] }> {
    const agent = makeAgent(fixture.dir, script);
    const db = await createMigratedDb({ url: ':memory:' });
    const answers = [...(options.answers ?? [])];
    const asked: HitlRequest[] = [];
    const responder: HitlResponder = {
        respond: async (request) => {
            asked.push(request);
            const answer = answers.shift() ?? options.defaultAnswer ?? 'defer';
            options.onAsk?.(request, fixture.dir, answer);
            return { value: answer };
        },
    };
    const svc = new WorkflowAppService({
        cwd: fixture.dir,
        getDb: async () => db,
        agentService: () => agent,
        ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
        hitlResponder: () => responder,
        processExecutor: () => new NodeProcessExecutor(),
    });
    const result = (await svc.run(WORKFLOW_FILE, {
        runId,
        vars: {
            scope: 'src',
            checkCommand: 'bun check.mjs',
            agent: 'auto',
            ...options.vars,
        },
    })) as RefactorRunResult;
    return { result, asked, calls: agent.calls, prompts: agent.prompts };
}

function readFindings(dir: string, runId: string): RefactorFinding[] {
    return JSON.parse(
        readFileSync(join(dir, '.spur', 'run', `${runId}-refactor-findings.json`), 'utf8'),
    ) as RefactorFinding[];
}
function readReport(dir: string, runId: string): string {
    return readFileSync(join(dir, '.spur', 'run', `${runId}-refactor-report.md`), 'utf8');
}
function readJson<T>(dir: string, name: string): T {
    return JSON.parse(readFileSync(join(dir, '.spur', 'run', name), 'utf8')) as T;
}

describe('refactor-pipeline definition (1652 R1)', () => {
    test('declares the frozen state topology, host actions and finite bound', () => {
        const def = loadWorkflowDefFromText(WORKFLOW_TEXT, WORKFLOW_FILE) as unknown as {
            name: string;
            initialState: string;
            terminalStates: string[];
            failureStates: string[];
            iterationBound?: number;
            states: Array<{ id: string; onEnter?: Array<{ kind: string; options?: Record<string, unknown> }> }>;
            transitions: Array<{ from: string; to: string }>;
        };
        expect(def.name).toBe('refactor-pipeline');
        expect(def.initialState).toBe('resolve');
        expect(def.terminalStates).toEqual(['done', 'failed', 'blocked']);
        expect(def.failureStates).toEqual(['failed', 'blocked']);
        expect(def.iterationBound).toBeGreaterThanOrEqual(48);
        expect(def.states.map((state) => state.id)).toEqual([
            'resolve',
            'baseline',
            'analyze',
            'validate',
            'confirm-scope',
            'confirm-batch',
            'select',
            'prepare-patch',
            'seal',
            'approve',
            'defer',
            'apply',
            'check',
            'rollback',
            'record',
            'next',
            'report',
            'done',
            'failed',
            'blocked',
        ]);
        // No sub-workflow dispatch from shell actions.
        for (const state of def.states) {
            for (const action of state.onEnter ?? []) {
                if (action.kind !== 'shell') continue;
                const command = String(action.options?.command ?? '');
                expect(command).not.toContain('workflow run');
            }
        }
        // Host objective gates (scope/focus + apply-batch) then the single host taste gate; none
        // are auto-resolved by a profile binding.
        const confirms = def.states.flatMap((state) =>
            (state.onEnter ?? []).filter((action) => action.kind === 'hitl.confirm').map(() => state.id),
        );
        expect(confirms).toEqual(['confirm-scope', 'confirm-batch', 'approve']);
        const confirmActions = def.states.flatMap((state) =>
            (state.onEnter ?? [])
                .filter((action) => action.kind === 'hitl.confirm')
                .map((action) => ({ state: state.id, action })),
        );
        for (const { action } of confirmActions) expect(action.options?.decision).toEqual({ mode: 'never' });
        const approveState = def.states.find((state) => state.id === 'approve');
        const confirmAction = approveState?.onEnter?.find((action) => action.kind === 'hitl.confirm');
        expect(confirmAction?.options?.decision).toEqual({ mode: 'never' });
        expect(String(confirmAction?.options?.var)).toBe('approvalAnswer');
        const scopeAction = def.states
            .find((state) => state.id === 'confirm-scope')
            ?.onEnter?.find((action) => action.kind === 'hitl.confirm');
        expect(String(scopeAction?.options?.var)).toBe('objectiveScopeAnswer');
        const batchAction = def.states
            .find((state) => state.id === 'confirm-batch')
            ?.onEnter?.find((action) => action.kind === 'hitl.confirm');
        expect(String(batchAction?.options?.var)).toBe('objectiveBatchAnswer');
        // Guards never route the approve state for headless runs: only the host seal decides
        // `approve`, so headless runs cannot reach the operator taste gate; interactive `--auto`
        // still reaches it because `--auto` skips objective gates only.
    });

    test('live composition facts count the two model work items (busy vs budget)', () => {
        const def = loadWorkflowDefFromText(WORKFLOW_TEXT, WORKFLOW_FILE);
        const facts = extractResolvedWorkflowFacts(def);
        expect(facts.modelQueries).toEqual(['analyze', 'prepare-patch']);
        expect(facts.terminalStates).toEqual(['done', 'failed', 'blocked']);
    });
});

describe('refactor-pipeline engine runs (1652 R1–R3)', () => {
    test('report-only (--fix none) runs one baseline, edits nothing and writes both artifacts', async () => {
        const fixture = makeFixture();
        try {
            const findings = [
                finding('RF-architect-001', { severity: 'P1' }),
                finding('RF-tests-002', {
                    severity: 'P4',
                    fix_eligibility: 'suggest',
                    evidence: [{ file: 'src/sum.ts', line: 5 }],
                }),
            ];
            const before = fixture.read('src/sum.ts');
            const { result, calls, asked } = await runEngine(
                fixture,
                'refactor-report-only',
                { findings, patch: ownHunkPatch },
                { vars: { fixPolicy: 'none', mode: 'headless', focus: 'tests,architect' } },
            );
            expect(result.finalState).toBe('done');
            expect(calls).toEqual([{ kind: 'lens' }]);
            expect(asked).toEqual([]);
            expect(fixture.read('src/sum.ts')).toBe(before);
            expect(fixture.checkRuns()).toBe(1);
            const rows = readFindings(fixture.dir, 'refactor-report-only');
            expect(Array.isArray(rows)).toBe(true);
            expect(rows.map((row) => row.status)).toEqual(['open', 'open']);
            const report = readReport(fixture.dir, 'refactor-report-only');
            expect(report).toContain('- Final state: done');
            expect(report).toContain('- Baseline: PASS (exit 0)');
            expect(report).toContain('- Fix policy: none');
            expect(report).toContain('| RF-architect-001 | P1 | architect |');
            expect(report).toContain('Applied (0)');
            const ledger = readJson<{ stop: unknown; checkpoint?: unknown; frozenInputDigest: string }>(
                fixture.dir,
                'refactor-report-only-refactor-run.json',
            );
            expect(ledger.stop).toBeNull();
            expect(ledger.frozenInputDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
        } finally {
            fixture.dispose();
        }
    });

    test('red baseline is a hard stop: no lens work, no patch, no edits, no repair', async () => {
        const fixture = makeFixture({ checkBody: redBaselineCheckBody() });
        try {
            const before = fixture.read('src/sum.ts');
            const { result, calls, asked } = await runEngine(
                fixture,
                'refactor-red-baseline',
                { findings: [finding('RF-architect-001')], patch: ownHunkPatch },
                { vars: { fixPolicy: 'blockers-first', mode: 'headless' } },
            );
            expect(result.finalState).toBe('failed');
            expect(calls).toEqual([]);
            expect(asked).toEqual([]);
            expect(fixture.read('src/sum.ts')).toBe(before);
            expect(fixture.checkRuns()).toBe(1);
            expect(fixture.exists('refactor-red-baseline-refactor-findings.json')).toBe(false);
            const report = readReport(fixture.dir, 'refactor-red-baseline');
            expect(report).toContain('- Baseline: FAIL (exit 1) — hard stop; no edits applied');
            expect(report).toContain('- Final state: failed');
            expect(report).toContain('Applied (0)');
        } finally {
            fixture.dispose();
        }
    });

    test('default recent-changed scope preserves same-file staged+unstaged prior edits and the index', async () => {
        const fixture = makeFixture({ prior: 'staged-unstaged' });
        try {
            const indexPathBefore = fixture.indexBlob('src/sum.ts');
            const { result, calls } = await runEngine(
                fixture,
                'refactor-prior-edits',
                {
                    findings: [finding('RF-architect-001')],
                    patch: (id, dir, currentSum) => ownHunkPatch(id, dir, currentSum),
                },
                { vars: { fixPolicy: 'blockers-first', mode: 'headless', scope: '' } },
            );
            expect(result.finalState).toBe('done');
            expect(calls.map((call) => call.kind)).toEqual(['lens', 'patch']);
            const content = fixture.read('src/sum.ts');
            expect(content).toContain('STAGED_PRIOR');
            expect(content).toContain('UNSTAGED_PRIOR');
            expect(content).toContain('REFACTOR_OWN_HUNK RF-architect-001');
            // Index byte-unchanged: the pre-staged hunk blob is identical and no staging happened.
            expect(fixture.indexBlob('src/sum.ts')).toBe(indexPathBefore);
            expect(fixture.porcelain()).toBe('MM src/sum.ts');
            expect(fixture.checkRuns()).toBe(2);
            expect(readFindings(fixture.dir, 'refactor-prior-edits')[0]?.status).toBe('applied');
            const outcome = readJson<{
                outcome: string;
                status: string;
                apply?: { applied: boolean };
                gate?: { status: string };
            }>(fixture.dir, 'refactor-prior-edits-refactor-attempt-1-outcome.json');
            expect(outcome.outcome).toBe('applied');
            expect(outcome.status).toBe('applied');
            expect(outcome.apply?.applied).toBe(true);
            expect(outcome.gate?.status).toBe('PASS');
        } finally {
            fixture.dispose();
        }
    });

    test('earlier applied finding is preserved when a second finding lands in the same file', async () => {
        const fixture = makeFixture();
        try {
            const findings = [
                finding('RF-tests-001', { severity: 'P1' }),
                finding('RF-architect-002', {
                    severity: 'P1',
                    rung: 'B2',
                    evidence: [{ file: 'src/sum.ts', line: 3 }],
                }),
            ];
            const { result, calls } = await runEngine(
                fixture,
                'refactor-two-findings',
                {
                    findings,
                    patch: (id, _dir, currentSum) => {
                        if (id === 'RF-tests-001') {
                            return ownHunkPatch(id, _dir, currentSum);
                        }
                        return [{ path: 'src/sum.ts', afterContent: `${currentSum}// SECOND_FINDING ${id}\n` }];
                    },
                },
                { vars: { fixPolicy: 'blockers-first', mode: 'headless', focus: 'tests,architect' } },
            );
            expect(result.finalState).toBe('done');
            expect(calls.filter((call) => call.kind === 'patch').map((call) => call.findingId)).toEqual([
                'RF-tests-001',
                'RF-architect-002',
            ]);
            const content = fixture.read('src/sum.ts');
            expect(content).toContain('REFACTOR_OWN_HUNK RF-tests-001');
            expect(content).toContain('SECOND_FINDING RF-architect-002');
            expect(fixture.checkRuns()).toBe(3);
            expect(readFindings(fixture.dir, 'refactor-two-findings').map((row) => row.status)).toEqual([
                'applied',
                'applied',
            ]);
            expect(readReport(fixture.dir, 'refactor-two-findings')).toContain('Applied (2)');
        } finally {
            fixture.dispose();
        }
    });

    test('headless defers confirm/cutting/breaking without a patch, model call or edit', async () => {
        const fixture = makeFixture();
        try {
            const before = fixture.read('src/sum.ts');
            const findings = [
                finding('RF-architect-001', {
                    severity: 'P2',
                    preservation: 'cutting',
                    fix_eligibility: 'confirm',
                    evidence: [{ file: 'src/sum.ts', line: 2 }],
                }),
                finding('RF-architect-002', {
                    severity: 'P4',
                    rung: 'C1',
                    fix_eligibility: 'suggest',
                    evidence: [{ file: 'src/sum.ts', line: 4 }],
                }),
            ];
            const { result, asked, calls } = await runEngine(
                fixture,
                'refactor-headless-defer',
                { findings, patch: ownHunkPatch },
                { vars: { fixPolicy: 'all', mode: 'headless' } },
            );
            expect(result.finalState).toBe('done');
            expect(asked).toEqual([]);
            expect(calls).toEqual([{ kind: 'lens' }]);
            expect(fixture.read('src/sum.ts')).toBe(before);
            expect(fixture.checkRuns()).toBe(1);
            expect(readFindings(fixture.dir, 'refactor-headless-defer').map((row) => row.status)).toEqual([
                'deferred',
                'open',
            ]);
            const report = readReport(fixture.dir, 'refactor-headless-defer');
            expect(report).toContain('Deferred (1)');
            expect(report).toContain('- `RF-architect-001` — host-approval-required-headless');
            expect(report).toContain('Report-only (suggest): RF-architect-002');
        } finally {
            fixture.dispose();
        }
    });

    test('interactive --auto skips objective gates but still pauses for an explicit host taste yes', async () => {
        const confirm = finding('RF-architect-001', {
            severity: 'P2',
            preservation: 'cutting',
            fix_eligibility: 'confirm',
        });

        // Explicit host yes at the taste gate: objective gates skipped, approval binds the plan.
        const yesFixture = makeFixture();
        try {
            const { result, asked, calls } = await runEngine(
                yesFixture,
                'refactor-auto-confirm-yes',
                { findings: [confirm], patch: ownHunkPatch },
                { vars: { fixPolicy: 'all', mode: 'interactive', auto: 'true' }, answers: ['yes'] },
            );
            expect(result.finalState).toBe('done');
            expect(asked).toHaveLength(1);
            expect(asked[0]?.prompt).toContain('Approve exact refactor finding RF-architect-001');
            expect(calls.map((call) => call.kind)).toEqual(['lens', 'patch']);
            expect(yesFixture.read('src/sum.ts')).toContain('REFACTOR_OWN_HUNK RF-architect-001');
            expect(yesFixture.checkRuns()).toBe(2);
            expect(readFindings(yesFixture.dir, 'refactor-auto-confirm-yes')[0]?.status).toBe('applied');
            const receipt = readJson<{ gates: string; source: string }>(
                yesFixture.dir,
                'refactor-auto-confirm-yes-refactor-objective.json',
            );
            expect(receipt.gates).toBe('skipped');
            expect(receipt.source).toBe('auto');
            const approval = readJson<{ decision: string; authority: string }>(
                yesFixture.dir,
                'refactor-auto-confirm-yes-refactor-attempt-1-approval.json',
            );
            expect(approval.decision).toBe('approved');
            expect(approval.authority).toBe('host-explicit');
        } finally {
            yesFixture.dispose();
        }

        // No explicit yes (operator defers): the taste finding stays deferred without apply.
        const deferFixture = makeFixture();
        try {
            const before = deferFixture.read('src/sum.ts');
            const { result, asked, calls } = await runEngine(
                deferFixture,
                'refactor-auto-confirm-defer',
                { findings: [confirm], patch: ownHunkPatch },
                { vars: { fixPolicy: 'all', mode: 'interactive', auto: 'true' }, answers: [] },
            );
            expect(result.finalState).toBe('done');
            expect(asked).toHaveLength(1);
            expect(asked[0]?.prompt).toContain('Approve exact refactor finding RF-architect-001');
            expect(calls.map((call) => call.kind)).toEqual(['lens', 'patch']);
            expect(deferFixture.read('src/sum.ts')).toBe(before);
            expect(deferFixture.checkRuns()).toBe(1);
            expect(readFindings(deferFixture.dir, 'refactor-auto-confirm-defer')[0]?.status).toBe('deferred');
            const approval = readJson<{ decision: string }>(
                deferFixture.dir,
                'refactor-auto-confirm-defer-refactor-attempt-1-approval.json',
            );
            expect(approval.decision).toBe('deferred');
            expect(deferFixture.exists('refactor-auto-confirm-defer-refactor-attempt-1-apply-intent.json')).toBe(false);
        } finally {
            deferFixture.dispose();
        }
    });

    test('interactive non-auto auto-eligible findings require objective scope/focus and apply-batch confirmation', async () => {
        const autoFinding = finding('RF-architect-001', { severity: 'P1' });

        // yes scope + yes batch → both objective receipts then guarded apply + check.
        const yesFixture = makeFixture();
        try {
            const { result, asked, calls } = await runEngine(
                yesFixture,
                'refactor-objective-yes',
                { findings: [autoFinding], patch: ownHunkPatch },
                { vars: { fixPolicy: 'blockers-first', mode: 'interactive' }, answers: ['yes', 'yes'] },
            );
            expect(result.finalState).toBe('done');
            expect(asked).toHaveLength(2);
            expect(asked[0]?.prompt).toContain('Confirm refactor scope');
            expect(asked[1]?.prompt).toContain('Confirm the refactor apply batch');
            expect(calls.map((call) => call.kind)).toEqual(['lens', 'patch']);
            expect(yesFixture.read('src/sum.ts')).toContain('REFACTOR_OWN_HUNK RF-architect-001');
            expect(yesFixture.checkRuns()).toBe(2);
            expect(readFindings(yesFixture.dir, 'refactor-objective-yes')[0]?.status).toBe('applied');
            const receipt = readJson<{
                gates: string;
                source: string;
                scopeDecision: string;
                batchDecision: string;
                batch: { applyOrder: string[] };
            }>(yesFixture.dir, 'refactor-objective-yes-refactor-objective.json');
            expect(receipt.gates).toBe('confirm');
            expect(receipt.source).toBe('operator-explicit');
            expect(receipt.scopeDecision).toBe('confirmed');
            expect(receipt.batchDecision).toBe('confirmed');
            expect(receipt.batch.applyOrder).toEqual(['RF-architect-001']);
            expect(readReport(yesFixture.dir, 'refactor-objective-yes')).toContain(
                '- Objective gates: confirm (operator-explicit, scope=confirmed, batch=confirmed)',
            );
            expect(yesFixture.exists('refactor-objective-yes-refactor-attempt-1-approval.json')).toBe(false);
        } finally {
            yesFixture.dispose();
        }

        // no scope → hard stop with no patch, no edit, no check beyond baseline.
        const noScopeFixture = makeFixture();
        try {
            const before = noScopeFixture.read('src/sum.ts');
            const { result, asked, calls } = await runEngine(
                noScopeFixture,
                'refactor-objective-scope-no',
                { findings: [autoFinding], patch: ownHunkPatch },
                { vars: { fixPolicy: 'blockers-first', mode: 'interactive' }, answers: ['no'] },
            );
            expect(result.finalState).toBe('failed');
            expect(asked).toHaveLength(1);
            expect(calls).toEqual([{ kind: 'lens' }]);
            expect(noScopeFixture.read('src/sum.ts')).toBe(before);
            expect(noScopeFixture.checkRuns()).toBe(1);
            expect(readFindings(noScopeFixture.dir, 'refactor-objective-scope-no')[0]?.status).toBe('open');
            expect(readReport(noScopeFixture.dir, 'refactor-objective-scope-no')).toContain(
                'Stop: failed (objective:scope-declined)',
            );
        } finally {
            noScopeFixture.dispose();
        }

        // no batch → auto-eligible findings are deferred without patch, edit or extra check.
        const noBatchFixture = makeFixture();
        try {
            const before = noBatchFixture.read('src/sum.ts');
            const { result, asked, calls } = await runEngine(
                noBatchFixture,
                'refactor-objective-batch-no',
                { findings: [autoFinding], patch: ownHunkPatch },
                { vars: { fixPolicy: 'blockers-first', mode: 'interactive' }, answers: ['yes', 'no'] },
            );
            expect(result.finalState).toBe('done');
            expect(asked).toHaveLength(2);
            expect(calls).toEqual([{ kind: 'lens' }]);
            expect(noBatchFixture.read('src/sum.ts')).toBe(before);
            expect(noBatchFixture.checkRuns()).toBe(1);
            expect(readFindings(noBatchFixture.dir, 'refactor-objective-batch-no')[0]?.status).toBe('deferred');
            const report = readReport(noBatchFixture.dir, 'refactor-objective-batch-no');
            expect(report).toContain('- Objective gates: confirm (operator-explicit, scope=confirmed, batch=declined)');
            expect(report).toContain('- `RF-architect-001` — objective-apply-batch-declined');
        } finally {
            noBatchFixture.dispose();
        }
    });

    test('--auto applies auto-eligible findings without objective gates and asks taste for confirm findings', async () => {
        const fixture = makeFixture();
        try {
            const findings = [
                finding('RF-architect-001', { severity: 'P1' }),
                finding('RF-architect-002', {
                    severity: 'P2',
                    preservation: 'cutting',
                    fix_eligibility: 'confirm',
                }),
            ];
            const { result, asked, calls } = await runEngine(
                fixture,
                'refactor-auto-objective-only',
                { findings, patch: ownHunkPatch },
                { vars: { fixPolicy: 'all', mode: 'interactive', auto: 'true' } },
            );
            expect(result.finalState).toBe('done');
            expect(asked).toHaveLength(1);
            expect(asked[0]?.prompt).toContain('Approve exact refactor finding RF-architect-002');
            expect(calls.map((call) => call.kind)).toEqual(['lens', 'patch', 'patch']);
            expect(fixture.read('src/sum.ts')).toContain('REFACTOR_OWN_HUNK RF-architect-001');
            expect(fixture.read('src/sum.ts')).not.toContain('REFACTOR_OWN_HUNK RF-architect-002');
            expect(fixture.checkRuns()).toBe(2);
            expect(readFindings(fixture.dir, 'refactor-auto-objective-only').map((row) => row.status)).toEqual([
                'applied',
                'deferred',
            ]);
            const receipt = readJson<{ gates: string; source: string }>(
                fixture.dir,
                'refactor-auto-objective-only-refactor-objective.json',
            );
            expect(receipt.gates).toBe('skipped');
            expect(receipt.source).toBe('auto');
            expect(fixture.exists('refactor-auto-objective-only-refactor-attempt-1-approval.json')).toBe(false);
            expect(fixture.exists('refactor-auto-objective-only-refactor-attempt-2-approval.json')).toBe(true);
            expect(readReport(fixture.dir, 'refactor-auto-objective-only')).toContain('Applied (1)');
            expect(readReport(fixture.dir, 'refactor-auto-objective-only')).toContain('Deferred (1)');
        } finally {
            fixture.dispose();
        }
    });

    test('interactive confirm: explicit host yes bound to the sealed plan applies, no rejects, defer defers', async () => {
        const confirm = finding('RF-architect-001', {
            severity: 'P2',
            preservation: 'cutting',
            fix_eligibility: 'confirm',
        });

        // yes → approval record bound to plan digest, then guarded apply + trusted check.
        const yesFixture = makeFixture();
        try {
            const { result, asked } = await runEngine(
                yesFixture,
                'refactor-confirm-yes',
                { findings: [confirm], patch: ownHunkPatch },
                { vars: { fixPolicy: 'all', mode: 'interactive' }, answers: ['yes', 'yes'] },
            );
            expect(result.finalState).toBe('done');
            expect(asked).toHaveLength(2);
            expect(asked[0]?.prompt).toContain('Confirm refactor scope');
            expect(asked[1]?.prompt).toContain('Approve exact refactor finding RF-architect-001');
            expect(asked[1]?.prompt).toContain('sealed plan sha256:');
            const plan = readJson<{ planDigest: string }>(
                yesFixture.dir,
                'refactor-confirm-yes-refactor-attempt-1-plan.json',
            );
            const approval = readJson<{ decision: string; authority: string; planDigest: string }>(
                yesFixture.dir,
                'refactor-confirm-yes-refactor-attempt-1-approval.json',
            );
            expect(approval.decision).toBe('approved');
            expect(approval.authority).toBe('host-explicit');
            expect(approval.planDigest).toBe(plan.planDigest);
            expect(yesFixture.read('src/sum.ts')).toContain('REFACTOR_OWN_HUNK RF-architect-001');
            expect(yesFixture.checkRuns()).toBe(2);
            expect(readFindings(yesFixture.dir, 'refactor-confirm-yes')[0]?.status).toBe('applied');
        } finally {
            yesFixture.dispose();
        }

        // no → rejected, no apply, no extra check.
        const noFixture = makeFixture();
        try {
            const before = noFixture.read('src/sum.ts');
            const { result, asked } = await runEngine(
                noFixture,
                'refactor-confirm-no',
                { findings: [confirm], patch: ownHunkPatch },
                { vars: { fixPolicy: 'all', mode: 'interactive' }, answers: ['yes', 'no'] },
            );
            expect(result.finalState).toBe('done');
            expect(asked).toHaveLength(2);
            expect(noFixture.read('src/sum.ts')).toBe(before);
            expect(noFixture.checkRuns()).toBe(1);
            expect(noFixture.exists('refactor-confirm-no-refactor-attempt-1-apply-intent.json')).toBe(false);
            expect(readFindings(noFixture.dir, 'refactor-confirm-no')[0]?.status).toBe('rejected');
            const approval = readJson<{ decision: string }>(
                noFixture.dir,
                'refactor-confirm-no-refactor-attempt-1-approval.json',
            );
            expect(approval.decision).toBe('rejected');
        } finally {
            noFixture.dispose();
        }

        // defer → deferred, no apply.
        const deferFixture = makeFixture();
        try {
            const before = deferFixture.read('src/sum.ts');
            const { result, asked } = await runEngine(
                deferFixture,
                'refactor-confirm-defer',
                { findings: [confirm], patch: ownHunkPatch },
                { vars: { fixPolicy: 'all', mode: 'interactive' }, answers: ['yes', 'defer'] },
            );
            expect(result.finalState).toBe('done');
            expect(asked).toHaveLength(2);
            expect(deferFixture.read('src/sum.ts')).toBe(before);
            expect(deferFixture.checkRuns()).toBe(1);
            expect(readFindings(deferFixture.dir, 'refactor-confirm-defer')[0]?.status).toBe('deferred');
        } finally {
            deferFixture.dispose();
        }
    });

    test('stale patch: a concurrent tree edit after approval stops apply as blocked and is preserved', async () => {
        const fixture = makeFixture();
        try {
            const findings = [
                finding('RF-architect-001', {
                    severity: 'P2',
                    preservation: 'cutting',
                    fix_eligibility: 'confirm',
                }),
            ];
            const { result, asked } = await runEngine(
                fixture,
                'refactor-stale-patch',
                { findings, patch: ownHunkPatch },
                {
                    vars: { fixPolicy: 'all', mode: 'interactive' },
                    answers: ['yes', 'yes'],
                    onAsk: (request, dir) => {
                        if (!request.prompt.includes('Approve exact refactor finding')) return;
                        writeFileSync(
                            join(dir, 'src', 'sum.ts'),
                            `${readFileSync(join(dir, 'src', 'sum.ts'), 'utf8')}// CONCURRENT_EDIT\n`,
                        );
                    },
                },
            );
            expect(result.finalState).toBe('blocked');
            expect(asked).toHaveLength(2);
            const content = fixture.read('src/sum.ts');
            expect(content).toContain('// CONCURRENT_EDIT');
            expect(content).not.toContain('REFACTOR_OWN_HUNK');
            expect(fixture.checkRuns()).toBe(1);
            expect(readFindings(fixture.dir, 'refactor-stale-patch')[0]?.status).toBe('open');
            const outcome = readJson<{ outcome: string; errors?: Array<{ code: string }> }>(
                fixture.dir,
                'refactor-stale-patch-refactor-attempt-1-outcome.json',
            );
            expect(outcome.outcome).toBe('blocked');
            expect(outcome.errors?.some((error) => error.code === 'stale-plan-preimage')).toBe(true);
            const report = readReport(fixture.dir, 'refactor-stale-patch');
            expect(report).toContain('- Final state: blocked');
            expect(report).toContain('Blocked (1)');
        } finally {
            fixture.dispose();
        }
    });

    test('scope escape: a patch targeting a file outside evidence is rejected before approval/apply', async () => {
        const fixture = makeFixture();
        try {
            const before = fixture.read('src/other.ts');
            const findings = [finding('RF-architect-001')];
            const { result, asked } = await runEngine(
                fixture,
                'refactor-scope-escape-patch',
                {
                    findings,
                    patch: () => [{ path: 'src/other.ts', afterContent: '// ESCAPED\n' }],
                },
                { vars: { fixPolicy: 'blockers-first', mode: 'headless' } },
            );
            expect(result.finalState).toBe('blocked');
            expect(asked).toEqual([]);
            expect(fixture.read('src/other.ts')).toBe(before);
            expect(fixture.read('src/sum.ts')).toBe(SUM_BASE);
            expect(fixture.checkRuns()).toBe(1);
            expect(readFindings(fixture.dir, 'refactor-scope-escape-patch')[0]?.status).toBe('open');
            expect(fixture.exists('refactor-scope-escape-patch-refactor-attempt-1-plan.json')).toBe(false);
            const outcome = readJson<{ outcome: string; errors?: Array<{ code: string }> }>(
                fixture.dir,
                'refactor-scope-escape-patch-refactor-attempt-1-outcome.json',
            );
            expect(outcome.outcome).toBe('blocked');
            expect(outcome.errors?.some((error) => error.code === 'target-outside-evidence')).toBe(true);
        } finally {
            fixture.dispose();
        }
    });

    test('scope escape: an evidence anchor outside an explicit file scope rejects validation before any edit', async () => {
        const fixture = makeFixture();
        try {
            const findings = [finding('RF-architect-001', { evidence: [{ file: 'src/other.ts', line: 2 }] })];
            const { result, calls } = await runEngine(
                fixture,
                'refactor-scope-escape-anchor',
                { findings, patch: ownHunkPatch },
                { vars: { fixPolicy: 'blockers-first', mode: 'headless', scope: 'src/sum.ts' } },
            );
            expect(result.finalState).toBe('failed');
            expect(calls).toEqual([{ kind: 'lens' }]);
            expect(fixture.read('src/sum.ts')).toBe(SUM_BASE);
            expect(fixture.read('src/other.ts')).toBe(OTHER_BASE);
            expect(fixture.checkRuns()).toBe(1);
            const report = readReport(fixture.dir, 'refactor-scope-escape-anchor');
            expect(report).toContain('Stop: failed (validate:anchor-out-of-scope)');
        } finally {
            fixture.dispose();
        }
    });

    test('untrusted proposal generation that mutates the scoped tree stops blocked before validation', async () => {
        const fixture = makeFixture();
        try {
            const findings = [finding('RF-architect-001')];
            const { result, calls } = await runEngine(
                fixture,
                'refactor-author-mutates',
                {
                    findings,
                    patch: ownHunkPatch,
                    onLens: (dir) => {
                        writeFileSync(
                            join(dir, 'src', 'sum.ts'),
                            `${readFileSync(join(dir, 'src', 'sum.ts'), 'utf8')}// AUTHOR_WROTE_SOURCE\n`,
                        );
                    },
                },
                { vars: { fixPolicy: 'blockers-first', mode: 'headless' } },
            );
            expect(result.finalState).toBe('failed');
            expect(calls).toEqual([{ kind: 'lens' }]);
            expect(fixture.read('src/sum.ts')).toContain('// AUTHOR_WROTE_SOURCE');
            expect(fixture.read('src/sum.ts')).not.toContain('REFACTOR_OWN_HUNK');
            expect(fixture.checkRuns()).toBe(1);
            const report = readReport(fixture.dir, 'refactor-author-mutates');
            expect(report).toContain('Stop: failed (validate:proposal-generation-mutated-tree)');
        } finally {
            fixture.dispose();
        }
    });

    test('trusted check side-effect (scope mutation after PASS) is scope drift and holds blocked', async () => {
        const fixture = makeFixture({ checkBody: checkMutationBody() });
        try {
            const { result } = await runEngine(
                fixture,
                'refactor-check-mutation',
                { findings: [finding('RF-architect-001')], patch: ownHunkPatch },
                { vars: { fixPolicy: 'blockers-first', mode: 'headless' } },
            );
            expect(result.finalState).toBe('blocked');
            expect(fixture.checkRuns()).toBe(2);
            expect(fixture.read('src/sum.ts')).toContain('REFACTOR_OWN_HUNK RF-architect-001');
            expect(fixture.read('src/other.ts')).toContain('CHECK_SIDE_EFFECT');
            expect(readFindings(fixture.dir, 'refactor-check-mutation')[0]?.status).toBe('open');
            const outcome = readJson<{ outcome: string; errors?: Array<{ code: string }> }>(
                fixture.dir,
                'refactor-check-mutation-refactor-attempt-1-outcome.json',
            );
            expect(outcome.outcome).toBe('blocked');
            expect(outcome.errors?.some((error) => error.code === 'check-scope-drift')).toBe(true);
            const report = readReport(fixture.dir, 'refactor-check-mutation');
            expect(report).toContain('- Final state: blocked');
            expect(report).not.toContain('Applied (1)');
            expect(report).toContain('Blocked (1)');
        } finally {
            fixture.dispose();
        }
    });

    test('red per-finding check reverses the exact owned edit, verifies restored state and rechecks', async () => {
        const fixture = makeFixture({ checkBody: failOnOwnHunkBody() });
        try {
            const { result } = await runEngine(
                fixture,
                'refactor-rollback',
                { findings: [finding('RF-architect-001')], patch: ownHunkPatch },
                { vars: { fixPolicy: 'blockers-first', mode: 'headless' } },
            );
            expect(result.finalState).toBe('done');
            expect(fixture.read('src/sum.ts')).toBe(SUM_BASE);
            expect(fixture.porcelain()).toBe('');
            // baseline + post-apply gate + independent restored-tree gate.
            expect(fixture.checkRuns()).toBe(3);
            expect(readFindings(fixture.dir, 'refactor-rollback')[0]?.status).toBe('reverted');
            const outcome = readJson<{
                outcome: string;
                status: string;
                apply?: { applied: boolean; readback: string; preDigest?: string; postDigest?: string };
                gate?: { status: string; exitCode: number };
                rollback?: { outcome: string; restoredDigest?: string };
                restoredGate?: { status: string; exitCode: number };
            }>(fixture.dir, 'refactor-rollback-refactor-attempt-1-outcome.json');
            expect(outcome.outcome).toBe('reverted');
            expect(outcome.status).toBe('reverted');
            expect(outcome.apply).toEqual({
                applied: true,
                readback: 'fresh',
                preDigest: expect.any(String),
                postDigest: expect.any(String),
            });
            expect(outcome.gate?.status).toBe('FAIL');
            expect(outcome.gate?.exitCode).toBe(1);
            expect(outcome.rollback?.outcome).toBe('restored-verified');
            expect(outcome.rollback?.restoredDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
            expect(outcome.restoredGate?.status).toBe('PASS');
            expect(outcome.restoredGate?.exitCode).toBe(0);
            const receipt = readJson<{ outcome: string; targets: Array<{ path: string }> }>(
                fixture.dir,
                'refactor-rollback-refactor-attempt-1-rollback.json',
            );
            expect(receipt.outcome).toBe('restored-verified');
            expect(receipt.targets.map((target) => target.path)).toEqual(['src/sum.ts']);
            const report = readReport(fixture.dir, 'refactor-rollback');
            expect(report).toContain('Reverted (1)');
            expect(report).toContain('Applied (0)');
        } finally {
            fixture.dispose();
        }
    });

    test('description, skill/schema pointer and validated findings artifact reach both model work items', async () => {
        const fixture = makeFixture();
        try {
            const description = 'pagination consistency';
            const { result, prompts } = await runEngine(
                fixture,
                'refactor-description-brief',
                { findings: [finding('RF-architect-001')], patch: ownHunkPatch },
                { vars: { fixPolicy: 'blockers-first', mode: 'headless', agent: 'auto', description } },
            );
            expect(result.finalState).toBe('done');
            expect(prompts).toHaveLength(2);
            const [analyzePrompt, patchPrompt] = prompts;
            expect(analyzePrompt).toContain('refactor-lens');
            expect(analyzePrompt).toContain(description);
            expect(analyzePrompt).toContain('sp:code-refactoring');
            expect(analyzePrompt).toContain('references/finding-schema.md');
            expect(patchPrompt).toContain('refactor-patch');
            expect(patchPrompt).toContain(description);
            expect(patchPrompt).toContain('sp:code-refactoring');
            expect(patchPrompt).toContain('references/fix-ladder.md');
            expect(patchPrompt).toContain('.spur/run/refactor-description-brief-refactor-findings.json');
            expect(readReport(fixture.dir, 'refactor-description-brief')).toContain(
                '- Description: pagination consistency',
            );
        } finally {
            fixture.dispose();
        }
    });

    test('omitted --check: wrapper-bound gate literal runs; unbound checkCommand fails closed', async () => {
        // Bound project gate: the wrapper passes the configured gate literal as checkCommand.
        const boundFixture = makeFixture();
        try {
            const { result, calls } = await runEngine(
                boundFixture,
                'refactor-check-bound',
                { findings: [], patch: ownHunkPatch },
                { vars: { checkCommand: 'bun check.mjs', fixPolicy: 'none', mode: 'headless' } },
            );
            expect(result.finalState).toBe('done');
            expect(boundFixture.checkRuns()).toBe(1);
            expect(calls).toEqual([{ kind: 'lens' }]);
            expect(readReport(boundFixture.dir, 'refactor-check-bound')).toContain(
                '- Trusted check: operator `bun check.mjs`',
            );
        } finally {
            boundFixture.dispose();
        }

        // Unbound gate: empty checkCommand stops at resolve with trusted-check-missing.
        const unboundFixture = makeFixture();
        try {
            const before = unboundFixture.read('src/sum.ts');
            const { result, calls, asked } = await runEngine(
                unboundFixture,
                'refactor-check-unbound',
                { findings: [finding('RF-architect-001')], patch: ownHunkPatch },
                { vars: { checkCommand: '', fixPolicy: 'blockers-first', mode: 'headless' } },
            );
            expect(result.finalState).toBe('failed');
            expect(calls).toEqual([]);
            expect(asked).toEqual([]);
            expect(unboundFixture.checkRuns()).toBe(0);
            expect(unboundFixture.read('src/sum.ts')).toBe(before);
            expect(unboundFixture.exists('refactor-check-unbound-refactor-findings.json')).toBe(false);
            const report = readReport(unboundFixture.dir, 'refactor-check-unbound');
            expect(report).toContain('Stop: failed (resolve:trusted-check-missing)');
            expect(report).toContain('- Trusted check: unavailable');
        } finally {
            unboundFixture.dispose();
        }
    });
});

// ---------------------------------------------------------------------------
// Direct host guarded-operation checks (real Git fixtures, no engine loop).
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

interface HostPrep {
    vars: Record<string, string>;
    plan: {
        planDigest: string;
        patchDigest: string;
        targets: Array<{
            path: string;
            preimage: { content: string; sha256: string; mode: string };
            after: { content: string; sha256: string; mode: string };
        }>;
    };
}

function firstTarget(plan: HostPrep['plan']): HostPrep['plan']['targets'][number] {
    const [target] = plan.targets;
    if (target === undefined) throw new Error('sealed plan has no targets');
    return target;
}

async function hostPrep(
    fixture: Fixture,
    runId: string,
    options: {
        findings: RefactorFinding[];
        edits: PatchEdit[];
        fixPolicy?: string;
        mode?: string;
        auto?: boolean;
        focus?: string;
        checkBody?: string;
    },
): Promise<HostPrep> {
    let vars: Record<string, string> = {};
    const merge = (result: { vars: Record<string, string> }): void => {
        vars = { ...vars, ...result.vars };
    };
    const resolve = await resolveRefactorRun({
        workdir: fixture.dir,
        runId,
        scope: 'src',
        focus: options.focus ?? 'auto',
        description: '',
        fixPolicy: options.fixPolicy ?? 'blockers-first',
        mode: options.mode ?? 'headless',
        auto: options.auto ?? false,
        checkCommand: 'bun check.mjs',
    });
    expect(resolve.route).toBe('baseline');
    merge(resolve);
    const baseline = await runRefactorBaseline(fixture.dir, runId, vars);
    expect(baseline.route).toBe('analyze');
    merge(baseline);
    writeFileSync(
        join(fixture.dir, '.spur', 'run', `${runId}-refactor-findings.candidate.json`),
        `${JSON.stringify(options.findings, null, 2)}\n`,
    );
    const validate = await validateRefactorRun(fixture.dir, runId);
    expect(validate.route === 'select' || validate.route === 'confirm-scope').toBe(true);
    merge(validate);
    if (validate.route === 'confirm-scope') {
        const scopeConfirm = await confirmRefactorObjectiveScope(fixture.dir, runId, {
            ...vars,
            objectiveScopeAnswer: 'yes',
        });
        expect(scopeConfirm.route === 'select' || scopeConfirm.route === 'confirm-batch').toBe(true);
        merge(scopeConfirm);
        if (scopeConfirm.route === 'confirm-batch') {
            const batchConfirm = await confirmRefactorObjectiveBatch(fixture.dir, runId, {
                ...vars,
                objectiveBatchAnswer: 'yes',
            });
            expect(batchConfirm.route).toBe('select');
            merge(batchConfirm);
        }
    }
    const select = await selectRefactorFinding(fixture.dir, runId);
    expect(select.route).toBe('prepare');
    merge(select);
    const attempt = vars.currentAttempt;
    const findingId = vars.currentFindingId;
    writeFileSync(
        join(fixture.dir, '.spur', 'run', `${runId}-refactor-attempt-${attempt}-patch.candidate.json`),
        JSON.stringify({ findingId, edits: options.edits }, null, 2),
    );
    const seal = await sealRefactorFinding(fixture.dir, runId);
    expect(seal.route === 'apply' || seal.route === 'approve').toBe(true);
    merge(seal);
    const plan = readJson<HostPrep['plan']>(fixture.dir, `${runId}-refactor-attempt-${attempt}-plan.json`);
    return { vars, plan };
}

describe('host guarded apply/rollback operations (1652 R2/R3)', () => {
    test('a stale approval bound to another plan digest is rejected; tampering the plan digest fails apply', async () => {
        const fixture = makeFixture();
        try {
            const taste = finding('RF-architect-001', {
                severity: 'P2',
                preservation: 'cutting',
                fix_eligibility: 'confirm',
            });
            const prep = await hostPrep(fixture, 'ops-stale-approval', {
                findings: [taste],
                edits: ownHunkPatch('RF-architect-001', fixture.dir, SUM_BASE),
                fixPolicy: 'all',
                mode: 'interactive',
            });
            const approval = await recordRefactorFindingApproval(fixture.dir, 'ops-stale-approval', {
                ...prep.vars,
                approvalAnswer: 'yes',
            });
            expect(approval.route).toBe('apply');
            const vars = { ...prep.vars, ...approval.vars };
            // Stale approval: digest no longer matches the sealed plan it purports to approve.
            const approvalPath = join(
                fixture.dir,
                '.spur',
                'run',
                'ops-stale-approval-refactor-attempt-1-approval.json',
            );
            const tampered = readJson<{ planDigest: string }>(
                fixture.dir,
                'ops-stale-approval-refactor-attempt-1-approval.json',
            );
            tampered.planDigest = `sha256:${'0'.repeat(64)}`;
            writeFileSync(approvalPath, JSON.stringify(tampered, null, 2));
            const before = fixture.read('src/sum.ts');
            const apply = await applyRefactorFinding(fixture.dir, 'ops-stale-approval', vars);
            expect(apply.route).toBe('record');
            expect(apply.errors?.some((error) => error.code === 'approval-stale')).toBe(true);
            expect(fixture.read('src/sum.ts')).toBe(before);
            const record = await recordRefactorOutcome(fixture.dir, 'ops-stale-approval', vars);
            expect(record.route).toBe('report');
            const report = await reportRefactorRun(fixture.dir, 'ops-stale-approval');
            expect(report.route).toBe('blocked');
        } finally {
            fixture.dispose();
        }
    });

    test('a tampered sealed plan digest is rejected before any write', async () => {
        const fixture = makeFixture();
        try {
            const prep = await hostPrep(fixture, 'ops-tampered-plan', {
                findings: [finding('RF-architect-001')],
                edits: ownHunkPatch('RF-architect-001', fixture.dir, SUM_BASE),
            });
            const planPath = join(fixture.dir, '.spur', 'run', 'ops-tampered-plan-refactor-attempt-1-plan.json');
            const plan = readJson<{ patchDigest: string }>(
                fixture.dir,
                'ops-tampered-plan-refactor-attempt-1-plan.json',
            );
            plan.patchDigest = `sha256:${'f'.repeat(64)}`;
            writeFileSync(planPath, JSON.stringify(plan, null, 2));
            const before = fixture.read('src/sum.ts');
            const apply = await applyRefactorFinding(fixture.dir, 'ops-tampered-plan', prep.vars);
            expect(apply.route).toBe('record');
            expect(apply.errors?.some((error) => error.code === 'plan-digest-mismatch')).toBe(true);
            expect(fixture.read('src/sum.ts')).toBe(before);
        } finally {
            fixture.dispose();
        }
    });

    test('host seal refuses an interactive non-auto auto-eligible apply without objective confirmation', async () => {
        const fixture = makeFixture();
        try {
            let vars: Record<string, string> = {};
            const merge = (result: { vars: Record<string, string> }): void => {
                vars = { ...vars, ...result.vars };
            };
            const resolve = await resolveRefactorRun({
                workdir: fixture.dir,
                runId: 'ops-objective-missing',
                scope: 'src',
                focus: 'auto',
                description: '',
                fixPolicy: 'blockers-first',
                mode: 'interactive',
                auto: false,
                checkCommand: 'bun check.mjs',
            });
            expect(resolve.route).toBe('baseline');
            merge(resolve);
            const baseline = await runRefactorBaseline(fixture.dir, 'ops-objective-missing', vars);
            expect(baseline.route).toBe('analyze');
            merge(baseline);
            writeFileSync(
                join(fixture.dir, '.spur', 'run', 'ops-objective-missing-refactor-findings.candidate.json'),
                `${JSON.stringify([finding('RF-architect-001')], null, 2)}\n`,
            );
            const validate = await validateRefactorRun(fixture.dir, 'ops-objective-missing');
            expect(validate.route).toBe('confirm-scope');
            merge(validate);
            const select = await selectRefactorFinding(fixture.dir, 'ops-objective-missing');
            expect(select.route).toBe('prepare');
            merge(select);
            const attempt = vars.currentAttempt;
            const findingId = vars.currentFindingId;
            if (findingId === undefined) throw new Error('host seal fixture: select returned no finding id');
            writeFileSync(
                join(
                    fixture.dir,
                    '.spur',
                    'run',
                    `ops-objective-missing-refactor-attempt-${attempt}-patch.candidate.json`,
                ),
                JSON.stringify({ findingId, edits: ownHunkPatch(findingId, fixture.dir, SUM_BASE) }, null, 2),
            );
            const seal = await sealRefactorFinding(fixture.dir, 'ops-objective-missing');
            expect(seal.route).toBe('record');
            expect(seal.errors?.some((error) => error.code === 'objective-confirmation-missing')).toBe(true);
            expect(fixture.read('src/sum.ts')).toBe(SUM_BASE);
            expect(fixture.exists('ops-objective-missing-refactor-attempt-1-plan.json')).toBe(false);
        } finally {
            fixture.dispose();
        }
    });

    test('a malformed sealed plan missing finding routes to structured apply:plan-malformed blocked, never a TypeError', async () => {
        const fixture = makeFixture();
        try {
            const prep = await hostPrep(fixture, 'ops-malformed-plan', {
                findings: [finding('RF-architect-001')],
                edits: ownHunkPatch('RF-architect-001', fixture.dir, SUM_BASE),
            });
            const planPath = join(fixture.dir, '.spur', 'run', 'ops-malformed-plan-refactor-attempt-1-plan.json');
            const plan = readJson<Record<string, unknown>>(
                fixture.dir,
                'ops-malformed-plan-refactor-attempt-1-plan.json',
            );
            delete plan.finding;
            writeFileSync(planPath, JSON.stringify(plan, null, 2));
            const before = fixture.read('src/sum.ts');
            const apply = await applyRefactorFinding(fixture.dir, 'ops-malformed-plan', prep.vars);
            expect(apply.route).toBe('record');
            expect(apply.errors?.some((error) => error.code.startsWith('plan-malformed'))).toBe(true);
            expect(fixture.read('src/sum.ts')).toBe(before);
            const ledger = readJson<{
                attempts: Record<string, { outcome: string; reason?: string }>;
            }>(fixture.dir, 'ops-malformed-plan-refactor-run.json');
            expect(ledger.attempts['RF-architect-001']?.outcome).toBe('blocked');
            expect(ledger.attempts['RF-architect-001']?.reason ?? '').toContain('apply:plan-malformed');
        } finally {
            fixture.dispose();
        }
    });

    test('interrupted apply readback completes without replaying the completed write', async () => {
        const fixture = makeFixture();
        try {
            const prep = await hostPrep(fixture, 'ops-interrupted-apply', {
                findings: [finding('RF-architect-001')],
                edits: ownHunkPatch('RF-architect-001', fixture.dir, SUM_BASE),
            });
            const target = firstTarget(prep.plan);
            // Use the real apply to retain the preimage, then simulate interruption before postimage persistence.
            expect((await applyRefactorFinding(fixture.dir, 'ops-interrupted-apply', prep.vars)).route).toBe('check');
            rmSync(join(fixture.dir, '.spur', 'run', 'ops-interrupted-apply-refactor-attempt-1-post.json'));
            const intentPath = join(
                fixture.dir,
                '.spur',
                'run',
                'ops-interrupted-apply-refactor-attempt-1-apply-intent.json',
            );
            writeFileSync(
                intentPath,
                JSON.stringify(
                    {
                        schema: 'spur.refactor-intent/v1',
                        kind: 'apply',
                        planDigest: prep.plan.planDigest,
                        targets: [
                            {
                                path: target.path,
                                before: target.preimage.sha256,
                                after: target.after.sha256,
                                mode: target.preimage.mode,
                            },
                        ],
                        state: 'pending',
                    },
                    null,
                    2,
                ),
            );
            const mtimeBefore = statSync(join(fixture.dir, 'src', 'sum.ts')).mtimeMs;
            await sleep(25);
            const apply = await applyRefactorFinding(fixture.dir, 'ops-interrupted-apply', prep.vars);
            expect(apply.route).toBe('check');
            const mtimeAfter = statSync(join(fixture.dir, 'src', 'sum.ts')).mtimeMs;
            expect(mtimeAfter).toBe(mtimeBefore);
            const ledger = readJson<{
                attempts: Record<string, { apply?: { applied: boolean; readback: string; postDigest?: string } }>;
            }>(fixture.dir, 'ops-interrupted-apply-refactor-run.json');
            expect(ledger.attempts['RF-architect-001']?.apply).toEqual({
                applied: true,
                readback: 'reconciled',
                postDigest: expect.any(String),
            });
            expect(fixture.read('src/sum.ts').match(/REFACTOR_OWN_HUNK/g)).toHaveLength(1);
            const vars = { ...prep.vars, ...apply.vars };
            const check = await checkRefactorFinding(fixture.dir, 'ops-interrupted-apply', vars);
            expect(check.route).toBe('record');
            expect(fixture.checkRuns()).toBe(2);
            const record = await recordRefactorOutcome(fixture.dir, 'ops-interrupted-apply', {
                ...vars,
                ...check.vars,
            });
            expect(record.route).toBe('next');
            expect(record.vars.attemptOutcome).toBe('applied');
        } finally {
            fixture.dispose();
        }
    });

    test('interrupted apply with a partial or unknown tree is held blocked with residual, never replayed', async () => {
        for (const mode of ['other', 'before'] as const) {
            const fixture = makeFixture();
            try {
                const prep = await hostPrep(fixture, `ops-interrupted-apply-${mode}`, {
                    findings: [finding('RF-architect-001')],
                    edits: ownHunkPatch('RF-architect-001', fixture.dir, SUM_BASE),
                });
                const target = firstTarget(prep.plan);
                const drift = mode === 'other' ? `${SUM_BASE}// PARTIAL_UNKNOWN\n` : SUM_BASE;
                fixture.write('src/sum.ts', drift);
                const intentPath = join(
                    fixture.dir,
                    '.spur',
                    'run',
                    `ops-interrupted-apply-${mode}-refactor-attempt-1-apply-intent.json`,
                );
                writeFileSync(
                    intentPath,
                    JSON.stringify({
                        schema: 'spur.refactor-intent/v1',
                        kind: 'apply',
                        planDigest: prep.plan.planDigest,
                        targets: [
                            {
                                path: target.path,
                                before: target.preimage.sha256,
                                after: target.after.sha256,
                                mode: target.preimage.mode,
                            },
                        ],
                        state: 'pending',
                    }),
                );
                const apply = await applyRefactorFinding(fixture.dir, `ops-interrupted-apply-${mode}`, prep.vars);
                expect(apply.route).toBe('record');
                expect(fixture.read('src/sum.ts')).toBe(drift);
                expect(
                    apply.errors?.some(
                        (error) =>
                            error.code === 'apply-interrupted-partial' || error.code === 'apply-interrupted-unknown',
                    ),
                ).toBe(true);
                expect(fixture.exists(`ops-interrupted-apply-${mode}-refactor-attempt-1-residual.json`)).toBe(true);
            } finally {
                fixture.dispose();
            }
        }
    });

    test('rollback conflict: external drift after a red check refuses to reverse and preserves the residual', async () => {
        const fixture = makeFixture({ checkBody: failOnOwnHunkBody() });
        try {
            const prep = await hostPrep(fixture, 'ops-rollback-drift', {
                findings: [finding('RF-architect-001')],
                edits: ownHunkPatch('RF-architect-001', fixture.dir, SUM_BASE),
            });
            const vars = { ...prep.vars };
            const apply = await applyRefactorFinding(fixture.dir, 'ops-rollback-drift', vars);
            expect(apply.route).toBe('check');
            Object.assign(vars, apply.vars);
            const check = await checkRefactorFinding(fixture.dir, 'ops-rollback-drift', vars);
            expect(check.route).toBe('rollback');
            Object.assign(vars, check.vars);
            // External concurrent edit lands after the red check and before rollback.
            const drifted = `${fixture.read('src/sum.ts')}// EXTERNAL_DRIFT\n`;
            fixture.write('src/sum.ts', drifted);
            const rollback = await rollbackRefactorFinding(fixture.dir, 'ops-rollback-drift', vars);
            expect(rollback.route).toBe('record');
            expect(rollback.errors?.some((error) => error.code === 'rollback-drift')).toBe(true);
            expect(fixture.read('src/sum.ts')).toBe(drifted);
            expect(fixture.read('src/sum.ts')).toContain('REFACTOR_OWN_HUNK');
            expect(fixture.read('src/sum.ts')).toContain('// EXTERNAL_DRIFT');
            const receipt = readJson<{ outcome: string }>(
                fixture.dir,
                'ops-rollback-drift-refactor-attempt-1-rollback.json',
            );
            expect(receipt.outcome).toBe('held-drift');
            expect(fixture.exists('ops-rollback-drift-refactor-attempt-1-residual.json')).toBe(true);
            const record = await recordRefactorOutcome(fixture.dir, 'ops-rollback-drift', vars);
            expect(record.route).toBe('report');
            const report = await reportRefactorRun(fixture.dir, 'ops-rollback-drift');
            expect(report.route).toBe('blocked');
            expect(readFindings(fixture.dir, 'ops-rollback-drift')[0]?.status).toBe('open');
        } finally {
            fixture.dispose();
        }
    });

    test('interrupted rollback readback reconciles the restored tree and rechecks it without replay', async () => {
        const fixture = makeFixture({ checkBody: failOnOwnHunkBody() });
        try {
            const prep = await hostPrep(fixture, 'ops-interrupted-rollback', {
                findings: [finding('RF-architect-001')],
                edits: ownHunkPatch('RF-architect-001', fixture.dir, SUM_BASE),
            });
            const target = firstTarget(prep.plan);
            const vars = { ...prep.vars };
            const apply = await applyRefactorFinding(fixture.dir, 'ops-interrupted-rollback', vars);
            expect(apply.route).toBe('check');
            Object.assign(vars, apply.vars);
            const check = await checkRefactorFinding(fixture.dir, 'ops-interrupted-rollback', vars);
            expect(check.route).toBe('rollback');
            Object.assign(vars, check.vars);
            // Simulate a crash after the exact preimage restore and before the intent flip.
            fixture.write('src/sum.ts', target.preimage.content);
            writeFileSync(
                join(fixture.dir, '.spur', 'run', 'ops-interrupted-rollback-refactor-attempt-1-rollback-intent.json'),
                JSON.stringify({
                    schema: 'spur.refactor-intent/v1',
                    kind: 'rollback',
                    planDigest: prep.plan.planDigest,
                    targets: [
                        {
                            path: target.path,
                            before: target.preimage.sha256,
                            after: target.after.sha256,
                            mode: target.preimage.mode,
                        },
                    ],
                    state: 'pending',
                }),
            );
            const mtimeBefore = statSync(join(fixture.dir, 'src', 'sum.ts')).mtimeMs;
            await sleep(25);
            const rollback = await rollbackRefactorFinding(fixture.dir, 'ops-interrupted-rollback', vars);
            expect(rollback.route).toBe('record');
            expect(statSync(join(fixture.dir, 'src', 'sum.ts')).mtimeMs).toBe(mtimeBefore);
            expect(fixture.read('src/sum.ts')).toBe(target.preimage.content);
            const receipt = readJson<{ outcome: string }>(
                fixture.dir,
                'ops-interrupted-rollback-refactor-attempt-1-rollback.json',
            );
            expect(receipt.outcome).toBe('reconciled');
            const record = await recordRefactorOutcome(fixture.dir, 'ops-interrupted-rollback', {
                ...vars,
                ...rollback.vars,
            });
            expect(record.route).toBe('next');
            expect(record.vars.attemptOutcome).toBe('reverted');
            expect(readFindings(fixture.dir, 'ops-interrupted-rollback')[0]?.status).toBe('reverted');
        } finally {
            fixture.dispose();
        }
    });

    test('interrupted rollback with collateral drift holds blocked instead of recording reverted', async () => {
        const fixture = makeFixture({ checkBody: failOnOwnHunkBody() });
        try {
            const prep = await hostPrep(fixture, 'ops-interrupted-rollback-drift', {
                findings: [finding('RF-architect-001')],
                edits: ownHunkPatch('RF-architect-001', fixture.dir, SUM_BASE),
            });
            const target = firstTarget(prep.plan);
            const vars = { ...prep.vars };
            const apply = await applyRefactorFinding(fixture.dir, 'ops-interrupted-rollback-drift', vars);
            expect(apply.route).toBe('check');
            Object.assign(vars, apply.vars);
            const check = await checkRefactorFinding(fixture.dir, 'ops-interrupted-rollback-drift', vars);
            expect(check.route).toBe('rollback');
            Object.assign(vars, check.vars);
            // The target is restored before the intent flip, but a non-target scope file drifted.
            fixture.write('src/sum.ts', target.preimage.content);
            const driftedOther = `${OTHER_BASE}// COLLATERAL_DRIFT\n`;
            fixture.write('src/other.ts', driftedOther);
            writeFileSync(
                join(
                    fixture.dir,
                    '.spur',
                    'run',
                    'ops-interrupted-rollback-drift-refactor-attempt-1-rollback-intent.json',
                ),
                JSON.stringify({
                    schema: 'spur.refactor-intent/v1',
                    kind: 'rollback',
                    planDigest: prep.plan.planDigest,
                    targets: [
                        {
                            path: target.path,
                            before: target.preimage.sha256,
                            after: target.after.sha256,
                            mode: target.preimage.mode,
                        },
                    ],
                    state: 'pending',
                }),
            );
            const rollback = await rollbackRefactorFinding(fixture.dir, 'ops-interrupted-rollback-drift', vars);
            expect(rollback.route).toBe('record');
            expect(rollback.errors?.some((error) => error.code === 'rollback-interrupted-drift')).toBe(true);
            expect(fixture.read('src/sum.ts')).toBe(target.preimage.content);
            expect(fixture.read('src/other.ts')).toBe(driftedOther);
            const receipt = readJson<{ outcome: string; reason?: string }>(
                fixture.dir,
                'ops-interrupted-rollback-drift-refactor-attempt-1-rollback.json',
            );
            expect(receipt.outcome).toBe('reconciled');
            expect(receipt.reason).toBe('rollback:interrupted-drift');
            expect(fixture.exists('ops-interrupted-rollback-drift-refactor-attempt-1-residual.json')).toBe(true);
            const record = await recordRefactorOutcome(fixture.dir, 'ops-interrupted-rollback-drift', {
                ...vars,
                ...rollback.vars,
            });
            expect(record.route).toBe('report');
            expect(readFindings(fixture.dir, 'ops-interrupted-rollback-drift')[0]?.status).toBe('open');
        } finally {
            fixture.dispose();
        }
    });

    test('interrupted rollback that did not restore the owned preimage holds blocked without writing', async () => {
        const fixture = makeFixture({ checkBody: failOnOwnHunkBody() });
        try {
            const prep = await hostPrep(fixture, 'ops-interrupted-rollback-stale', {
                findings: [finding('RF-architect-001')],
                edits: ownHunkPatch('RF-architect-001', fixture.dir, SUM_BASE),
            });
            const target = firstTarget(prep.plan);
            const vars = { ...prep.vars };
            const apply = await applyRefactorFinding(fixture.dir, 'ops-interrupted-rollback-stale', vars);
            expect(apply.route).toBe('check');
            Object.assign(vars, apply.vars);
            const check = await checkRefactorFinding(fixture.dir, 'ops-interrupted-rollback-stale', vars);
            expect(check.route).toBe('rollback');
            Object.assign(vars, check.vars);
            // Interrupted rollback where the target still carries the owned postimage.
            writeFileSync(
                join(
                    fixture.dir,
                    '.spur',
                    'run',
                    'ops-interrupted-rollback-stale-refactor-attempt-1-rollback-intent.json',
                ),
                JSON.stringify({
                    schema: 'spur.refactor-intent/v1',
                    kind: 'rollback',
                    planDigest: prep.plan.planDigest,
                    targets: [
                        {
                            path: target.path,
                            before: target.preimage.sha256,
                            after: target.after.sha256,
                            mode: target.preimage.mode,
                        },
                    ],
                    state: 'pending',
                }),
            );
            const postImage = fixture.read('src/sum.ts');
            expect(postImage).toContain('REFACTOR_OWN_HUNK');
            const rollback = await rollbackRefactorFinding(fixture.dir, 'ops-interrupted-rollback-stale', vars);
            expect(rollback.route).toBe('record');
            expect(rollback.errors?.some((error) => error.code === 'rollback-interrupted-unknown')).toBe(true);
            expect(fixture.read('src/sum.ts')).toBe(postImage);
            const record = await recordRefactorOutcome(fixture.dir, 'ops-interrupted-rollback-stale', {
                ...vars,
                ...rollback.vars,
            });
            expect(record.route).toBe('report');
            expect(readFindings(fixture.dir, 'ops-interrupted-rollback-stale')[0]?.status).toBe('open');
        } finally {
            fixture.dispose();
        }
    });

    test('unchanged inputs reuse the baseline and validation receipts without extra gate dispatch', async () => {
        const fixture = makeFixture();
        try {
            const prep = await hostPrep(fixture, 'ops-cached-receipts', {
                findings: [finding('RF-architect-001')],
                edits: ownHunkPatch('RF-architect-001', fixture.dir, SUM_BASE),
            });
            expect(fixture.checkRuns()).toBe(1);
            const receipt = readJson<{ inputDigest: string; baseline?: { inputDigest: string; status: string } }>(
                fixture.dir,
                'ops-cached-receipts-refactor-run.json',
            );
            expect(receipt.baseline?.status).toBe('PASS');
            expect(receipt.baseline?.inputDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
            // Re-enter baseline and validate with the same frozen inputs: cached, no extra check.
            const baseline = await runRefactorBaseline(fixture.dir, 'ops-cached-receipts', prep.vars);
            expect(baseline.route).toBe('analyze');
            expect(baseline.vars.validated).toBeUndefined();
            const validate = await validateRefactorRun(fixture.dir, 'ops-cached-receipts');
            expect(validate.route).toBe('select');
            expect(validate.vars.validated).toBe('cached');
            expect(fixture.checkRuns()).toBe(1);
        } finally {
            fixture.dispose();
        }
    });

    test('a restored pre-finding tree that is still red stops the run and never fabricates reverted', async () => {
        const fixture = makeFixture({ checkBody: failRestoredGateBody() });
        try {
            const prep = await hostPrep(fixture, 'ops-restored-still-red', {
                findings: [finding('RF-architect-001')],
                edits: ownHunkPatch('RF-architect-001', fixture.dir, SUM_BASE),
            });
            const target = firstTarget(prep.plan);
            const vars = { ...prep.vars };
            const apply = await applyRefactorFinding(fixture.dir, 'ops-restored-still-red', vars);
            expect(apply.route).toBe('check');
            Object.assign(vars, apply.vars);
            const check = await checkRefactorFinding(fixture.dir, 'ops-restored-still-red', vars);
            expect(check.route).toBe('rollback');
            Object.assign(vars, check.vars);
            const rollback = await rollbackRefactorFinding(fixture.dir, 'ops-restored-still-red', vars);
            expect(rollback.route).toBe('record');
            expect(rollback.errors?.some((error) => error.code === 'restored-gate-failed')).toBe(true);
            // The exact owned edit WAS reversed and verified, but the restored gate stayed red.
            expect(fixture.read('src/sum.ts')).toBe(target.preimage.content);
            expect(fixture.checkRuns()).toBe(3);
            const record = await recordRefactorOutcome(fixture.dir, 'ops-restored-still-red', {
                ...vars,
                ...rollback.vars,
            });
            expect(record.route).toBe('report');
            expect(readFindings(fixture.dir, 'ops-restored-still-red')[0]?.status).toBe('open');
            const report = await reportRefactorRun(fixture.dir, 'ops-restored-still-red');
            expect(report.route).toBe('failed');
            const text = readReport(fixture.dir, 'ops-restored-still-red');
            expect(text).toContain('- Final state: failed');
            expect(text).toContain('Reverted (0)');
            expect(text).toContain('Blocked (1)');
            expect(text).toContain('restored-gate-failed');
        } finally {
            fixture.dispose();
        }
    });
});
