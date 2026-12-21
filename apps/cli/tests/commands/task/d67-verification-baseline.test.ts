/**
 * D67 verification baseline fixtures (task 1633 R1/R2): replays the deterministic CLI fixtures frozen in
 * `d67-verification-fixtures.json` against an isolated throwaway Spur project root and asserts each
 * expected outcome. The receipt-contract fixture (F26) is pinned by the existing
 * `packages/app/tests/workflow/receipt.test.ts` suite.
 *
 * Nothing here touches the real corpus: every task/feature/artifact is created under a mkdtemp root.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../../src/index';
import { createCapturedOutput } from '../../helpers';

const FIXTURES_FILE = join(import.meta.dir, 'd67-verification-fixtures.json');
const REPO_ROOT = join(import.meta.dir, '../../../../..');
const RESULTS_DIR = join(REPO_ROOT, '.spur/run/d67-verification-baseline');

let root: string;

/** Run one git command inside the fixture root, failing loudly on a non-zero exit. */
function git(args: readonly string[]): void {
    const res = spawnSync('git', [...args], { cwd: root, encoding: 'utf8' });
    if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
}

/** Create a fixture task through the CLI and return its WBS. */
async function createTask(name: string): Promise<string> {
    const out = createCapturedOutput();
    const rc = await main(['task', 'create', '--skip-ready', name], { cwd: root, output: out });
    if (rc !== 0) throw new Error(`task create failed: ${out.errors.join(' | ')}`);
    const line = out.messages.find((m) => m.startsWith('Created task')) ?? '';
    const wbs = /Created task (\d{4})/.exec(line)?.[1];
    if (wbs === undefined) throw new Error(`no WBS in: ${line}`);
    return wbs;
}

/** Write one task section body through the CLI from a run-scoped temp file. */
async function writeSection(wbs: string, section: string, body: string): Promise<void> {
    const bodyPath = join(root, `.spur/run/${wbs}-${section.replace(/\W+/g, '-')}.body.md`);
    await Bun.write(bodyPath, body);
    const out = createCapturedOutput();
    const rc = await main(['task', 'update', wbs, '--section', section, '--from-file', bodyPath], {
        cwd: root,
        output: out,
    });
    if (rc !== 0) throw new Error(`section ${section} write failed: ${out.errors.join(' | ')}`);
}

/** Create a task with R1 + a criterion, the shared legacy shape. */
async function seedTask(name: string, criterion = 'Scenario: fixture criterion (req: R1)'): Promise<string> {
    const wbs = await createTask(name);
    await writeSection(wbs, 'Requirements', 'R1. The fixture criterion must hold.\n');
    await writeSection(wbs, 'Acceptance Criteria', `- [ ] ${criterion}\n`);
    return wbs;
}

/** Seed the typed-path shape: declared AC identity AC1 (the typed cert keys on AC ids). */
async function seedTypedTask(name: string): Promise<string> {
    return seedTask(name, 'AC1 — fixture criterion (req: R1)');
}

interface VerdictArtifact {
    verdict: string;
    checks: Array<{ name: string; status: string; severity?: string; evidence: string }>;
}

/** Read the verdict artifact a `task verdict` run wrote for a task. */
function verdictOf(wbs: string): VerdictArtifact {
    const path = join(root, '.spur/run', `${wbs}-verdict.json`);
    if (!existsSync(path)) throw new Error(`no verdict artifact at ${path}`);
    return JSON.parse(readFileSync(path, 'utf8')) as VerdictArtifact;
}

/** The typed-review rejection line, or '' when no rejection check landed. */
function rejection(artifact: VerdictArtifact): string {
    return artifact.checks.find((c) => c.name === 'typed-review-rejected')?.evidence ?? '';
}

/** Run `task verdict --from-answer` and return exit code + artifact. */
async function verdictFrom(wbs: string, answerPath: string): Promise<{ exit: number; artifact: VerdictArtifact }> {
    const out = createCapturedOutput();
    const exit = await main(['task', 'verdict', wbs, '--from-answer', answerPath], { cwd: root, output: out });
    return { exit, artifact: verdictOf(wbs) };
}

/** Capture the attempt-bound review manifest for a run id. */
async function reviewEvidence(wbs: string, runId: string): Promise<void> {
    const out = createCapturedOutput();
    const rc = await main(['task', 'review-evidence', wbs, '--run', runId, '--json'], { cwd: root, output: out });
    if (rc !== 0) throw new Error(`review-evidence failed: ${out.errors.join(' | ')}`);
}

/** Run a callback while keeping direct process stream writes (gate runner contract) out of test output. */
async function silenceStreams<T>(fn: () => Promise<T>): Promise<T> {
    const [out, err] = [process.stdout.write, process.stderr.write];
    process.stdout.write = (() => true) as typeof process.stdout.write;
    process.stderr.write = (() => true) as typeof process.stderr.write;
    try {
        return await fn();
    } finally {
        process.stdout.write = out;
        process.stderr.write = err;
    }
}

/** Run one gate mode through the CLI. */
async function gate(wbs: string, mode: string, cmd: string): Promise<number> {
    const out = createCapturedOutput();
    return silenceStreams(() => main(['task', 'gate', wbs, mode, '--cmd', cmd], { cwd: root, output: out }));
}

/** Read `.spur/run/<wbs>-test-gate.status`. */
function gateStatus(wbs: string): string {
    const path = join(root, '.spur/run', `${wbs}-test-gate.status`);
    return existsSync(path) ? readFileSync(path, 'utf8').trim() : '';
}

/** Write an answer/cert file under `.spur/run/` and return its absolute path (the CLI resolves `--from-*` against process cwd). */
async function writeAnswer(name: string, text: string): Promise<string> {
    const abs = join(root, `.spur/run/${name}`);
    await Bun.write(abs, text);
    return abs;
}

/** Typed cert body citing the named fixture test + the task file anchor. */
function typedCert(wbs: string, runId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        schemaVersion: 1,
        wbs,
        runId,
        requirements: [{ id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: ['docs/tasks/x:1'] }],
        acceptanceCriteria: [
            { id: 'AC1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:fixture test name'] },
        ],
        ...overrides,
    };
}

/** Legitimate in-tree static-ref anchor for the task's own file (line 1 always exists). */
function taskAnchor(wbs: string): string {
    const dir = join(root, 'docs/tasks');
    const name = readdirSync(dir).find((f) => f.startsWith(`${wbs}_`));
    if (name === undefined) throw new Error(`no task file for ${wbs}`);
    return `docs/tasks/${name}:1`;
}

const PASS_GATE_CMD = "printf '(pass) fixture test name\\n'; exit 0";
const observed: Record<string, unknown> = {};

beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'spur-d67-baseline-'));
    writeFileSync(join(root, '.gitignore'), '.spur/\nnode_modules/\n');
    git(['init', '-q']);
    git(['add', '-A']);
    git(['-c', 'user.email=d67@example.test', '-c', 'user.name=D67', 'commit', '-q', '-m', 'init']);
    mkdirSync(join(root, 'docs', 'tasks'), { recursive: true });
    mkdirSync(join(root, '.spur', 'run'), { recursive: true });
});

afterAll(() => {
    rmSync(root, { recursive: true, force: true });
});

describe('D67 verification baseline fixtures (deterministic CLI surfaces)', () => {
    test('fixture definitions cover every deterministic replay implemented here', () => {
        const defs = JSON.parse(readFileSync(FIXTURES_FILE, 'utf8')) as {
            fixtures: Array<{ id: string; measurement: string }>;
        };
        const ids = defs.fixtures.map((f) => f.id);
        expect(new Set(ids).size).toBe(ids.length);
        const deterministic = defs.fixtures.filter((f) => f.measurement === 'deterministic-cli').map((f) => f.id);
        // F26 (interrupted host work-item receipt) is already pinned by
        // packages/app/tests/workflow/receipt.test.ts:186 and is classified `existing-test`.
        expect(deterministic).toEqual(expect.arrayContaining(['F01', 'F02', 'F03', 'F04', 'F05', 'F06']));
        expect(deterministic).toHaveLength(29);
    });

    test('F01 legacy clean PASS', async () => {
        const wbs = await seedTask('F01 legacy pass', 'Scenario: F01 criterion (req: R1)');
        const answer = await writeAnswer(
            'f01.txt',
            `Verdict: PASS\n\n### Per-Requirement Traceability\n| Req | Status | Evidence |\n| --- | --- | --- |\n| R1 | MET | ${taskAnchor(wbs)} |\n\n### Acceptance Criteria Verification\n| AC | Status | Evidence Type | Evidence |\n| --- | --- | --- | --- |\n| Scenario: F01 criterion (req: R1) | MET | test | ${taskAnchor(wbs)} |\n`,
        );
        const { exit, artifact } = await verdictFrom(wbs, answer);
        expect(exit).toBe(0);
        expect(artifact.verdict).toBe('PASS');
        observed.F01 = { exit, verdict: artifact.verdict };
    });

    test('F02 hollow MET row is PARTIAL', async () => {
        const wbs = await seedTask('F02 hollow met');
        const answer = await writeAnswer(
            'f02.txt',
            'Verdict: PASS\n\n### Per-Requirement Traceability\n| Req | Status | Evidence |\n| --- | --- | --- |\n| R1 | MET |  |\n',
        );
        const { exit, artifact } = await verdictFrom(wbs, answer);
        expect(exit).toBe(1);
        expect(artifact.verdict).toBe('PARTIAL');
        observed.F02 = { exit, verdict: artifact.verdict };
    });

    test('F03 UNMET requirement is FAIL', async () => {
        const wbs = await seedTask('F03 unmet');
        const answer = await writeAnswer(
            'f03.txt',
            'Verdict: FAIL\n\n### Per-Requirement Traceability\n| Req | Status | Evidence |\n| --- | --- | --- |\n| R1 | UNMET | none |\n',
        );
        const { exit, artifact } = await verdictFrom(wbs, answer);
        expect(exit).toBe(1);
        expect(artifact.verdict).toBe('FAIL');
        observed.F03 = { exit, verdict: artifact.verdict };
    });

    test('F04 unparseable answer is UNKNOWN', async () => {
        const wbs = await seedTask('F04 unparseable');
        const answer = await writeAnswer('f04.txt', 'All good, verified by reading the code.\n');
        const { exit, artifact } = await verdictFrom(wbs, answer);
        expect(exit).toBe(1);
        expect(artifact.verdict).toBe('UNKNOWN');
        observed.F04 = { exit, verdict: artifact.verdict };
    });

    test('F05/F06 SECUA priority rows project as severity-bearing semantic findings (1634 closed G4)', async () => {
        // F05 (P3 minor) stays nonblocking; F06 (P1 blocker) can no longer publish PASS.
        const cases: Array<[string, string, string, number, string, string]> = [
            ['F05', 'P3', 'F05 minor finding', 0, 'PASS', 'minor'],
            ['F06', 'P1', 'F06 blocker finding', 1, 'FAIL', 'blocker'],
        ];
        for (const [id, priority, name, expectedExit, expectedVerdict, severity] of cases) {
            const wbs = await seedTask(name);
            const answer = await writeAnswer(
                `${id}.txt`,
                `Verdict: PASS\n\n### Per-Requirement Traceability\n| Req | Status | Evidence |\n| --- | --- | --- |\n| R1 | MET | ${taskAnchor(wbs)} |\n\n### SECUA Review\n| Priority | Dimension | Location | Finding |\n| --- | --- | --- | --- |\n| ${priority} | correctness | ${taskAnchor(wbs)} | ${id} ${priority} finding |\n`,
            );
            const { exit, artifact } = await verdictFrom(wbs, answer);
            expect(exit).toBe(expectedExit);
            expect(artifact.verdict).toBe(expectedVerdict);
            const finding = artifact.checks.find((c) => c.name.startsWith('secua-finding:'));
            expect(finding?.severity).toBe(severity);
            observed[id] = { exit, verdict: artifact.verdict, severity: finding?.severity };
        }
    });

    test('F07 typed clean PASS via attempt-bound manifest', async () => {
        const wbs = await seedTypedTask('F07 typed pass');
        const runId = 'f07run';
        expect(await gate(wbs, 'run', PASS_GATE_CMD)).toBe(0);
        await reviewEvidence(wbs, runId);
        const cert = typedCert(wbs, runId, {
            requirements: [{ id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: [taskAnchor(wbs)] }],
        });
        const certPath = await writeAnswer(`${runId}-review-cert.json`, JSON.stringify(cert));
        const { exit, artifact } = await verdictFrom(wbs, certPath);
        expect(exit).toBe(0);
        expect(artifact.verdict).toBe('PASS');
        expect(rejection(artifact)).toBe('');
        observed.F07 = { exit, verdict: artifact.verdict };
    });

    test('F08 malformed typed certificate is rejected as UNKNOWN', async () => {
        const wbs = await seedTypedTask('F08 malformed cert');
        const certPath = await writeAnswer('f08run-review-cert.json', '{not json');
        const { exit, artifact } = await verdictFrom(wbs, certPath);
        expect(exit).toBe(1);
        expect(artifact.verdict).not.toBe('PASS');
        // Malformed JSON fails closed into the rejected-cert projection (schemaVersion 0), never a
        // PASS and never a legacy-Markdown rescue.
        expect(rejection(artifact)).toContain('schema-version:0');
        observed.F08 = { exit, verdict: artifact.verdict, rejection: rejection(artifact) };
    });

    test('F09 missing attempt-bound manifest is rejected', async () => {
        const wbs = await seedTypedTask('F09 missing manifest');
        const runId = 'f09run';
        const cert = typedCert(wbs, runId, {
            requirements: [{ id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: [taskAnchor(wbs)] }],
        });
        const certPath = await writeAnswer(`${runId}-review-cert.json`, JSON.stringify(cert));
        const { exit, artifact } = await verdictFrom(wbs, certPath);
        expect(exit).toBe(1);
        expect(artifact.verdict).not.toBe('PASS');
        expect(rejection(artifact)).toContain('manifest-missing');
        observed.F09 = { exit, verdict: artifact.verdict, rejection: rejection(artifact) };
    });

    test('F10 stale tree is rejected', async () => {
        const wbs = await seedTypedTask('F10 stale tree');
        const runId = 'f10run';
        expect(await gate(wbs, 'run', PASS_GATE_CMD)).toBe(0);
        await reviewEvidence(wbs, runId);
        // A tracked-tree change after the manifest capture moves the git tree digest.
        writeFileSync(join(root, 'f10-marker.txt'), 'tree drift\n');
        const cert = typedCert(wbs, runId, {
            requirements: [{ id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: [taskAnchor(wbs)] }],
        });
        const certPath = await writeAnswer(`${runId}-review-cert.json`, JSON.stringify(cert));
        const { exit, artifact } = await verdictFrom(wbs, certPath);
        expect(exit).toBe(1);
        expect(artifact.verdict).not.toBe('PASS');
        expect(rejection(artifact)).toContain('tree-changed');
        observed.F10 = { exit, verdict: artifact.verdict, rejection: rejection(artifact) };
        rmSync(join(root, 'f10-marker.txt'), { force: true });
    });

    test('F11 cross-run certificate is rejected', async () => {
        const wbs = await seedTypedTask('F11 cross run');
        const runId = 'f11run';
        expect(await gate(wbs, 'run', PASS_GATE_CMD)).toBe(0);
        await reviewEvidence(wbs, runId);
        const other = 'f11other';
        const cert = typedCert(wbs, other, {
            requirements: [{ id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: [taskAnchor(wbs)] }],
        });
        const certPath = await writeAnswer(`${other}-review-cert.json`, JSON.stringify(cert));
        const { exit, artifact } = await verdictFrom(wbs, certPath);
        expect(exit).toBe(1);
        expect(artifact.verdict).not.toBe('PASS');
        expect(rejection(artifact)).toContain('manifest-missing');
        observed.F11 = { exit, verdict: artifact.verdict, rejection: rejection(artifact) };
    });

    test('F12 foreign evidence reference is rejected', async () => {
        const wbs = await seedTypedTask('F12 foreign ref');
        const runId = 'f12run';
        expect(await gate(wbs, 'run', PASS_GATE_CMD)).toBe(0);
        await reviewEvidence(wbs, runId);
        const cert = typedCert(wbs, runId, {
            requirements: [{ id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: [taskAnchor(wbs)] }],
            acceptanceCriteria: [
                { id: 'AC1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:not captured'] },
            ],
        });
        const certPath = await writeAnswer(`${runId}-review-cert.json`, JSON.stringify(cert));
        const { exit, artifact } = await verdictFrom(wbs, certPath);
        expect(exit).toBe(1);
        expect(artifact.verdict).not.toBe('PASS');
        expect(rejection(artifact)).toContain('foreign-ref');
        observed.F12 = { exit, verdict: artifact.verdict, rejection: rejection(artifact) };
    });

    test('F13 valid reference with irrelevant content is accepted (provenance-only rule)', async () => {
        const wbs = await seedTypedTask('F13 irrelevant valid ref');
        const runId = 'f13run';
        expect(await gate(wbs, 'run', PASS_GATE_CMD)).toBe(0);
        await reviewEvidence(wbs, runId);
        const cert = typedCert(wbs, runId, {
            requirements: [{ id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: [taskAnchor(wbs)] }],
        });
        const certPath = await writeAnswer(`${runId}-review-cert.json`, JSON.stringify(cert));
        const { exit, artifact } = await verdictFrom(wbs, certPath);
        expect(exit).toBe(0);
        expect(artifact.verdict).toBe('PASS');
        observed.F13 = { exit, verdict: artifact.verdict };
    });

    test('F14 unknown and missing row identities are rejected', async () => {
        const wbs = await seedTypedTask('F14 unknown id');
        const runId = 'f14run';
        expect(await gate(wbs, 'run', PASS_GATE_CMD)).toBe(0);
        await reviewEvidence(wbs, runId);
        const cert = typedCert(wbs, runId, {
            requirements: [{ id: 'R9', status: 'MET', evidenceType: 'static-ref', evidenceRefs: [taskAnchor(wbs)] }],
            acceptanceCriteria: [
                { id: 'AC9', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:fixture test name'] },
            ],
        });
        const certPath = await writeAnswer(`${runId}-review-cert.json`, JSON.stringify(cert));
        const { exit, artifact } = await verdictFrom(wbs, certPath);
        expect(exit).toBe(1);
        expect(rejection(artifact)).toContain('unknown-id');
        expect(rejection(artifact)).toContain('missing-id');
        observed.F14 = { exit, verdict: artifact.verdict, rejection: rejection(artifact) };
    });

    test('F15 MET test row without evidence references is rejected', async () => {
        const wbs = await seedTypedTask('F15 missing proof');
        const runId = 'f15run';
        expect(await gate(wbs, 'run', PASS_GATE_CMD)).toBe(0);
        await reviewEvidence(wbs, runId);
        const cert = typedCert(wbs, runId, {
            requirements: [{ id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: [taskAnchor(wbs)] }],
            acceptanceCriteria: [{ id: 'AC1', status: 'MET', evidenceType: 'test' }],
        });
        const certPath = await writeAnswer(`${runId}-review-cert.json`, JSON.stringify(cert));
        const { exit, artifact } = await verdictFrom(wbs, certPath);
        expect(exit).toBe(1);
        expect(rejection(artifact)).toContain('missing-proof');
        observed.F15 = { exit, verdict: artifact.verdict, rejection: rejection(artifact) };
    });

    test('F16 red gate writes FAIL + extracted findings', async () => {
        const wbs = await seedTask('F16 red gate');
        const failCmd = "sh -c 'echo packages/foo/src/x.ts:12: boom; exit 1'";
        const exit = await gate(wbs, 'run', failCmd);
        expect(exit).toBe(1);
        expect(gateStatus(wbs)).toBe('FAIL');
        const findings = readFileSync(join(root, '.spur/run', `${wbs}-test-gate.findings`), 'utf8');
        expect(findings).toContain('packages/foo/src/x.ts:12');
        observed.F16 = { exit, status: gateStatus(wbs), findings: findings.trim() };
    });

    test('F17 green gate receipt is reused on an unchanged tree (one gate invocation)', async () => {
        const wbs = await seedTask('F17 gate reuse');
        const counter = join(tmpdir(), `spur-d67-count-${wbs}.log`);
        writeFileSync(counter, '');
        const cmd = `sh -c 'echo run >> ${counter}; exit 0'`;
        expect(await gate(wbs, 'run', cmd)).toBe(0);
        expect(gateStatus(wbs)).toBe('PASS');

        // `gate status` writes its verdict through the process stdout (not the CLI output sink); the
        // observable artifact is the gate log's `check.reused` line.
        const statusOut = createCapturedOutput();
        expect(
            await silenceStreams(() => main(['task', 'gate', wbs, 'status'], { cwd: root, output: statusOut })),
        ).toBe(0);
        const logAfterStatus = readFileSync(join(root, '.spur/run', `${wbs}-test-gate.log`), 'utf8');
        expect(logAfterStatus).toContain('check.reused');

        expect(await gate(wbs, 'run', cmd)).toBe(0);
        const runs = readFileSync(counter, 'utf8').trim().split('\n').filter(Boolean).length;
        expect(runs).toBe(1);
        observed.F17 = { gateCommandInvocations: runs, reuseLogged: logAfterStatus.includes('check.reused') };
    });

    test('F18 deferred tier never writes PASS', async () => {
        const wbs = await seedTask('F18 deferred token');
        const exit = await gate(wbs, 'deferred', "sh -c 'exit 0'");
        const status = gateStatus(wbs);
        expect(status).not.toBe('PASS');
        expect(['DEFERRED', 'FAIL']).toContain(status);
        observed.F18 = { exit, status };
    });

    test('F19 all-MET verdict + red gate: two independent artifacts, no CLI fold', async () => {
        const wbs = await seedTask('F19 verdict and red gate', 'Scenario: F19 criterion (req: R1)');
        const answer = await writeAnswer(
            'f19.txt',
            `Verdict: PASS\n\n### Per-Requirement Traceability\n| Req | Status | Evidence |\n| --- | --- | --- |\n| R1 | MET | ${taskAnchor(wbs)} |\n\n### Acceptance Criteria Verification\n| AC | Status | Evidence Type | Evidence |\n| --- | --- | --- | --- |\n| Scenario: F19 criterion (req: R1) | MET | test | ${taskAnchor(wbs)} |\n`,
        );
        const { exit, artifact } = await verdictFrom(wbs, answer);
        expect(exit).toBe(0);
        expect(artifact.verdict).toBe('PASS');
        const gateExit = await gate(wbs, 'run', "sh -c 'echo red; exit 1'");
        expect(gateExit).toBe(1);
        expect(gateStatus(wbs)).toBe('FAIL');
        // The verdict artifact still reads PASS while the gate token reads FAIL — no single CLI
        // operation folds the two (the YAML shell state does it, out of this surface's reach).
        expect(verdictOf(wbs).verdict).toBe('PASS');
        observed.F19 = { verdict: artifact.verdict, gateStatus: gateStatus(wbs) };
    });

    test('F20/F21/F22 verifyall aggregation with NOT-STARTED', async () => {
        const cases: Array<[string, Array<{ wbs: string; outcome: string }>, string]> = [
            [
                'F20',
                [
                    { wbs: '0001', outcome: 'PASS' },
                    { wbs: '0002', outcome: 'PARTIAL' },
                    { wbs: '0003', outcome: 'NOT-STARTED' },
                ],
                'PARTIAL',
            ],
            [
                'F21',
                [
                    { wbs: '0001', outcome: 'PASS' },
                    { wbs: '0003', outcome: 'NOT-STARTED' },
                ],
                'PASS',
            ],
            ['F22', [{ wbs: '0003', outcome: 'NOT-STARTED' }], 'UNKNOWN'],
        ];
        for (const [id, rows, expected] of cases) {
            const rel = await writeAnswer(`${id}-input.json`, JSON.stringify(rows));
            const out = createCapturedOutput();
            const exit = await main(['task', 'verifyall-aggregate', '--from-file', rel, '--json'], {
                cwd: root,
                output: out,
            });
            const parsed = JSON.parse(out.messages.join('\n')) as {
                verdict: string;
                notStarted: Array<{ wbs: string }>;
                summary: string;
            };
            expect(parsed.verdict).toBe(expected);
            expect(parsed.notStarted.every((r) => r.wbs === '0003')).toBe(true);
            expect(exit).toBe(expected === 'FAIL' ? 1 : 0);
            observed[id] = { exit, verdict: parsed.verdict, summary: parsed.summary };
        }
    });

    test('F23 terminal re-audit skips; force admits', async () => {
        const wbs = await seedTask('F23 terminal force');
        const skipOut = createCapturedOutput();
        await main(['task', 'preflight', wbs, '--operation', 'verify', '--status', 'done', '--json'], {
            cwd: root,
            output: skipOut,
        });
        const skip = JSON.parse(skipOut.messages.join('\n')) as { action: string; code: string };
        expect(skip.action).toBe('skipped');
        expect(skip.code).toBe('DONE');

        const forceOut = createCapturedOutput();
        await main(['task', 'preflight', wbs, '--operation', 'verify', '--status', 'done', '--force', '--json'], {
            cwd: root,
            output: forceOut,
        });
        const force = JSON.parse(forceOut.messages.join('\n')) as { action: string; code: string };
        expect(force.action).toBe('runnable');
        expect(force.code).toBe('FORCE');
        observed.F23 = { done: `${skip.action}/${skip.code}`, force: `${force.action}/${force.code}` };
    });

    test('F29/F30/F31 typed semantic checks carry severity into the aggregate', async () => {
        const cases: Array<[string, string, string, number, string]> = [
            ['F29', 'f29run', 'blocker', 1, 'FAIL'],
            ['F30', 'f30run', 'major', 1, 'PARTIAL'],
            ['F31', 'f31run', 'minor', 0, 'PASS'],
        ];
        for (const [id, runId, severity, expectedExit, expectedVerdict] of cases) {
            const wbs = await seedTypedTask(`${id} typed check`);
            expect(await gate(wbs, 'run', PASS_GATE_CMD)).toBe(0);
            await reviewEvidence(wbs, runId);
            const cert = typedCert(wbs, runId, {
                requirements: [
                    { id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: [taskAnchor(wbs)] },
                ],
                checks: [
                    {
                        id: `review-${severity}`,
                        status: 'fail',
                        severity,
                        evidenceRefs: ['test:fixture test name'],
                    },
                ],
            });
            const certPath = await writeAnswer(`${runId}-review-cert.json`, JSON.stringify(cert));
            const { exit, artifact } = await verdictFrom(wbs, certPath);
            expect(exit).toBe(expectedExit);
            expect(artifact.verdict).toBe(expectedVerdict);
            const projected = artifact.checks.find((c) => c.name === `review-${severity}`);
            expect(projected?.severity).toBe(severity);
            observed[id] = { exit, verdict: artifact.verdict, severity: projected?.severity };
        }
    });

    test('F32 all-MET typed cert on a red gate cannot publish PASS', async () => {
        const wbs = await seedTypedTask('F32 red gate cert');
        const runId = 'f32run';
        expect(await gate(wbs, 'run', "sh -c 'echo red; exit 1'")).toBe(1);
        await reviewEvidence(wbs, runId);
        const cert = typedCert(wbs, runId, {
            requirements: [{ id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: [taskAnchor(wbs)] }],
        });
        const certPath = await writeAnswer(`${runId}-review-cert.json`, JSON.stringify(cert));
        const { exit, artifact } = await verdictFrom(wbs, certPath);
        expect(exit).toBe(1);
        expect(artifact.verdict).not.toBe('PASS');
        expect(rejection(artifact)).toContain('gate-missing');
        observed.F32 = { exit, verdict: artifact.verdict, rejection: rejection(artifact) };
    });

    test('F24 record writes Testing; done refuses a self-inconsistent PASS artifact', async () => {
        const wbs = await createTask('F24 record and done guard');
        await writeSection(wbs, 'Requirements', 'R1. The fixture criterion must hold.\n');
        await writeSection(wbs, 'Acceptance Criteria', '- [x] Scenario: F24 criterion (req: R1)\n');
        await writeSection(wbs, 'Solution', `Applied in \`${taskAnchor(wbs)}\`.\n`);
        const wipOut = createCapturedOutput();
        await main(['task', 'update', wbs, 'wip', '--no-lifecycle'], { cwd: root, output: wipOut });
        const answer = await writeAnswer(
            'f24.txt',
            `Verdict: PASS\n\n### Per-Requirement Traceability\n| Req | Status | Evidence |\n| --- | --- | --- |\n| R1 | MET | ${taskAnchor(wbs)} |\n\n### Acceptance Criteria Verification\n| AC | Status | Evidence Type | Evidence |\n| --- | --- | --- | --- |\n| Scenario: F24 criterion (req: R1) | MET | test | ${taskAnchor(wbs)} |\n`,
        );
        const { exit } = await verdictFrom(wbs, answer);
        expect(exit).toBe(0);
        const linkOut = createCapturedOutput();
        await main(['task', 'run-link', wbs, '--source', 'inline-full', '--run-id', 'f24fix', '--json'], {
            cwd: root,
            output: linkOut,
        });
        const recOut = createCapturedOutput();
        const recExit = await main(['task', 'record', wbs, '--transition', 'testing', '--no-lifecycle'], {
            cwd: root,
            output: recOut,
        });
        expect(recExit).toBe(0);
        expect(recOut.messages.join(' ')).toContain('Testing written');

        // A stored PASS aggregate whose check rows compute FAIL is refused at the done transition.
        await Bun.write(
            join(root, '.spur/run', `${wbs}-verdict.json`),
            `${JSON.stringify({
                wbs,
                verdict: 'PASS',
                requirements: [{ id: 'R1', status: 'MET', evidence: taskAnchor(wbs) }],
                checks: [{ name: 'design-conformance', status: 'fail', evidence: 'claim NOT DONE' }],
            })}\n`,
        );
        // The done close reads the durable evidence mirror `.spur/memory/evidence/<wbs>-verdict.json`,
        // which `task record` refreshes from the run-scoped artifact.
        const mirrorOut = createCapturedOutput();
        expect(await main(['task', 'record', wbs], { cwd: root, output: mirrorOut })).toBe(0);
        const doneOut = createCapturedOutput();
        const doneExit = await main(['task', 'update', wbs, 'done', '--no-lifecycle'], { cwd: root, output: doneOut });
        expect(doneExit).not.toBe(0);
        expect(doneOut.errors.join(' ')).toContain('self-inconsistent');
        observed.F24 = { record: recOut.messages.join(' '), doneExit };
    });

    test('F25 stale feature proof is rejected by strict feature check', async () => {
        const wbs = await seedTask('F25 linked task');
        const fOut = createCapturedOutput();
        await main(['feature', 'create', 'F25 fixture feature', '--json'], { cwd: root, output: fOut });
        const created = JSON.parse(fOut.messages.join('\n')) as { ref: { id: string } };
        const featureId = created.ref.id;
        const linkOut = createCapturedOutput();
        await main(['task', 'update', wbs, '--feature', featureId], { cwd: root, output: linkOut });

        const checkOut = createCapturedOutput();
        const exit = await main(['feature', 'check', featureId, '--as', 'done', '--strict', '--json'], {
            cwd: root,
            output: checkOut,
        });
        expect(exit).toBe(1);
        const findings = JSON.parse(checkOut.messages.join('\n')) as Array<{
            findings: Array<{ code: string }>;
        }>;
        const codes = findings.flatMap((f) => f.findings.map((x) => x.code));
        expect(codes).toContain('L4.feature-receipt-missing');
        observed.F25 = { exit, codes };
    });
});

// Results emission (task 1633 R2): when the baseline run prepared the run-scoped results directory, the
// observed outcomes are written beside the report's machine-readable artifact; a normal test run
// (no directory) writes nothing to the repository.
afterAll(() => {
    if (!existsSync(RESULTS_DIR)) return;
    writeFileSync(join(RESULTS_DIR, 'deterministic-results.json'), `${JSON.stringify(observed, null, 2)}\n`);
});
