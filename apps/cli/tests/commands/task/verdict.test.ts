/**
 * Thin-wrapper integration tests for `spur task verdict` (apps/cli/src/commands/task/verdict.ts).
 * Behavioral tests for TaskService live in packages/app/tests/services/task-service.test.ts.
 *
 * These exercise the verb surface through the real `main()` entry point:
 * golden paths, the `--json` envelope shape, and exit codes 0/1/2 (design §10, R5).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { captureGateGitTree, readReceiptStatus } from '@gobing-ai/spur-app';
import { main } from '../../../src/index';
import { type CapturedOutput, createCapturedOutput } from '../../helpers';

let cwd: string;

beforeAll(async () => {
    cwd = join(join(import.meta.dir, '..'), '..', `.tmp-verdict-task-test-${Date.now()}`);
    await mkdir(join(cwd, 'docs', 'tasks'), { recursive: true });
});

afterAll(() => {
    rmSync(cwd, { recursive: true, force: true });
});

/** The file path printed by `task create` ("Created task NNNN: <path>"). */
function createdPath(output: CapturedOutput): string {
    const msg = output.messages.find((m) => m.startsWith('Created task'));
    if (msg === undefined) throw new Error(`no "Created task" line in: ${output.messages.join(' | ')}`);
    const path = msg.split(': ')[1];
    if (path === undefined) throw new Error(`could not parse path from: ${msg}`);
    return path;
}

/** The WBS embedded in the `task create` confirmation line. */
function createdWbs(output: CapturedOutput): string {
    const match = createdPath(output).match(/(\d{4})_/);
    if (match?.[1] === undefined) throw new Error(`no WBS in created path`);
    return match[1];
}

/** The last captured message, or a throwing guard for empty output. */
function lastMessage(output: CapturedOutput): string {
    const msg = output.messages.at(-1);
    if (msg === undefined) throw new Error('no output captured');
    return msg;
}

describe('spur task CLI', () => {
    test('verdict derives PASS from an all-MET answer table and writes the artifact', async () => {
        const answerPath = join(cwd, '8001-verify-answer.txt');
        await Bun.write(answerPath, '| Req | Status | Evidence |\n|-----|--------|----------|\n| R1 | MET | done |\n');
        const output = createCapturedOutput();
        const exitCode = await main(['task', 'verdict', '8001', '--from-answer', answerPath, '--json'], {
            cwd,
            output,
        });
        expect(exitCode).toBe(0);
        const parsed = JSON.parse(lastMessage(output));
        expect(parsed.verdict).toBe('PASS');
        expect(parsed.wbs).toBe('8001');
        expect(parsed.source).toBe('spur-task-verdict');
    });
    test('verdict (human output) prints a verdict summary line', async () => {
        const answerPath = join(cwd, '8002-verify-answer.txt');
        await Bun.write(answerPath, '| Req | Status | Evidence |\n|-----|--------|----------|\n| R1 | MET | done |\n');
        const output = createCapturedOutput();
        const exitCode = await main(['task', 'verdict', '8002', '--from-answer', answerPath], { cwd, output });
        expect(exitCode).toBe(0);
        expect(lastMessage(output)).toContain('Verdict: PASS');
    });
    test('verdict fails closed on a hollow MET row (0721): PARTIAL + exit 1', async () => {
        // An evidence-less requirement table parses but records nothing — the
        // aggregate must be PARTIAL (exit 1), never PASS.
        const answerPath = join(cwd, '8002b-verify-answer.txt');
        await Bun.write(answerPath, '| Req | Status | Evidence |\n|-----|--------|----------|\n| R1 | MET |  |\n');
        const output = createCapturedOutput();
        const exitCode = await main(['task', 'verdict', '8002b', '--from-answer', answerPath], { cwd, output });
        expect(exitCode).toBe(1);
        expect(lastMessage(output)).toContain('Verdict: PARTIAL');
    });
    test('verdict downgrades behavior-bearing AC without executable evidence', async () => {
        const answerPath = join(cwd, '8005-verify-answer.txt');
        await Bun.write(
            answerPath,
            [
                '| Req | Status | Evidence |',
                '|-----|--------|----------|',
                '| R1 | MET | `apps/cli/src/commands/task.ts:1` |',
                '',
                '| AC | Status | Evidence Type | Evidence |',
                '|----|--------|---------------|----------|',
                '| Scenario: CLI emits JSON | MET | static-ref | `apps/cli/src/commands/task.ts:1` |',
            ].join('\n'),
        );
        const output = createCapturedOutput();
        const exitCode = await main(['task', 'verdict', '8005', '--from-answer', answerPath, '--json'], {
            cwd,
            output,
        });
        expect(exitCode).toBe(1);
        const parsed = JSON.parse(lastMessage(output));
        expect(parsed.verdict).toBe('PARTIAL');
        expect(parsed.acceptanceCriteria[0].status).toBe('PARTIAL');
        expect(parsed.checks.some((check: { name: string }) => check.name === 'evidence-rule-failed')).toBe(true);
    });
    test('verdict honors an AC exemption tag only when the task file carries it (P2)', async () => {
        const createOut = createCapturedOutput();
        await main(['task', 'create', '--skip-ready', 'Exemption fixture'], { cwd, output: createOut });
        const wbs = createdWbs(createOut);
        const acFile = join(cwd, `${wbs}-ac.md`);
        const answerPath = join(cwd, `${wbs}-verify-answer.txt`);
        const reqFile = join(cwd, `${wbs}-req.md`);
        await Bun.write(reqFile, 'R1. The help text must name the verb.\n');
        await main(['task', 'update', wbs, '--section', 'Requirements', '--from-file', reqFile], {
            cwd,
            output: createCapturedOutput(),
        });
        const answer = (tag: string) =>
            [
                'Verdict: PASS',
                '',
                '| Req | Status | Evidence |',
                '|-----|--------|----------|',
                '| R1 | MET | `apps/cli/src/commands/task.ts:1` |',
                '',
                '| AC | Status | Evidence Type | Evidence |',
                '|----|--------|---------------|----------|',
                `| ${tag}The help text names the verb | MET | static-ref | \`apps/cli/src/commands/task.ts:1\` |`,
            ].join('\n');
        const runVerdict = async (taskItem: string): Promise<{ verdict: string; checks: { name: string }[] }> => {
            await Bun.write(acFile, `- [x] ${taskItem}\n`);
            await main(['task', 'update', wbs, '--section', 'Acceptance Criteria', '--from-file', acFile], {
                cwd,
                output: createCapturedOutput(),
            });
            await Bun.write(answerPath, answer('[docs-only] '));
            const output = createCapturedOutput();
            await main(['task', 'verdict', wbs, '--from-answer', answerPath, '--json'], { cwd, output });
            return JSON.parse(lastMessage(output));
        };

        const untagged = await runVerdict('The help text names the verb');
        expect(untagged.verdict).toBe('PARTIAL');
        expect(untagged.checks.some((c) => c.name === 'ac-exemption-not-in-task')).toBe(true);

        const tagged = await runVerdict('[docs-only] The help text names the verb');
        expect(tagged.checks.some((c) => c.name === 'ac-exemption-not-in-task')).toBe(false);
        expect(tagged.checks.some((c) => c.name === 'evidence-rule-pass')).toBe(true);
    });
    test('verdict exits 1 on UNKNOWN when the answer has no parseable requirements', async () => {
        const answerPath = join(cwd, '8003-verify-answer.txt');
        await Bun.write(answerPath, 'no requirements table here\n');
        const output = createCapturedOutput();
        const exitCode = await main(['task', 'verdict', '8003', '--from-answer', answerPath, '--json'], {
            cwd,
            output,
        });
        expect(exitCode).toBe(1);
        expect(JSON.parse(lastMessage(output)).verdict).toBe('UNKNOWN');
    });
    test('verdict exits 1 with an error when the answer file is missing', async () => {
        const output = createCapturedOutput();
        const exitCode = await main(['task', 'verdict', '8004', '--from-answer', join(cwd, 'nope.txt')], {
            cwd,
            output,
        });
        expect(exitCode).toBe(1);
        expect(output.errors.some((e) => e.includes('Answer file not found'))).toBe(true);
    });
});

// ── F97 1589: typed review certification ─────────────────────────────────
// The typed path is only as good as its evidence plane: a submission certifies against the
// attempt-bound manifest captured before reviewer dispatch, and a rejected submission is never
// rescued by the Markdown fallback or by an earlier PASS artifact.
describe('spur task verdict — typed review certification', () => {
    let repo: string;
    const git = (...args: string[]) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });

    beforeAll(async () => {
        repo = join(cwd, 'typed-repo');
        await mkdir(join(repo, '.spur', 'run'), { recursive: true });
        await mkdir(join(repo, 'src'), { recursive: true });
        // `.spur/` stays out of the tree hash, so capture and verdict see the same tree.
        await Bun.write(join(repo, '.gitignore'), '.spur/\n');
        await Bun.write(join(repo, 'src', 'mod.ts'), 'export const x = 1;\n');
        await mkdir(join(repo, 'docs', 'tasks'), { recursive: true });
        await mkdir(join(repo, 'docs', 'features'), { recursive: true });
        await Bun.write(
            join(repo, 'docs', 'tasks', '1589_typed-review.md'),
            '---\nfeature_id: F97\n---\n\n## 1589. Typed review\n\n### Requirements\n\n- [ ] **R1.** Compare the rows.\n\n### Acceptance Criteria\n\n- [ ] AC2 — Capture proof (req: R1)\n',
        );
        await Bun.write(
            join(repo, 'docs', 'features', 'F97_typed-review.md'),
            '# F97. Typed review\n\n## Acceptance Criteria\n\nScenario: R7 — Capture proof\n',
        );
        // A failed init would send the add and commit to the enclosing checkout, so stop there.
        const init = git('init', '-q');
        if (init.status !== 0) throw new Error(`fixture git init failed: ${init.stderr}`);
        git('add', '-A');
        git('-c', 'user.email=t@example.com', '-c', 'user.name=tester', 'commit', '-qm', 'base');
    });

    test('captures the gate receipt rows and named test results into the manifest', async () => {
        const tree = captureGateGitTree(repo);
        if (!tree.ok) throw new Error(tree.error);
        const logPath = '.spur/run/1589-test-gate.log';
        await Bun.write(
            join(repo, '.spur', 'run', '1589-check-receipt.json'),
            JSON.stringify({
                schemaVersion: 'check-receipt/v1',
                wbs: '1589',
                runId: 'run-0',
                tier: 'full',
                inputDigest: tree.tree,
                checks: [{ id: 'test', cmd: 'bun run test', status: 'PASS', durationMs: 1, logPath }],
                status: 'PASS',
                completedAt: '2026-12-14T00:00:00.000Z',
            }),
        );
        await Bun.write(join(repo, logPath), `(pass) typed rows resolve [1.10ms]\ngit-tree: ${tree.tree}\n`);

        const output = createCapturedOutput();
        const exitCode = await main(['task', 'review-evidence', '1589', '--run', 'run-1', '--json'], {
            cwd: repo,
            output,
        });

        expect(exitCode).toBe(0);
        const manifest = JSON.parse(lastMessage(output));
        expect(manifest.path).toBe('.spur/run/run-1-review-evidence.json');
        // Project-rooted: the manifest binds to the repo, not to wherever the process started.
        expect(await Bun.file(join(repo, manifest.path)).text()).toContain('review-evidence/v1');
        expect(manifest.treeDigest).not.toBe('');
        const gate = manifest.entries.find((e: { id: string }) => e.id === 'gate:test');
        expect(gate).toMatchObject({ source: 'bun run test', result: 'PASS', originRunId: 'run-0' });
        expect(manifest.entries.map((e: { id: string }) => e.id)).toContain('test:typed rows resolve');
    });

    test('certifies a typed submission whose rows resolve to captured evidence', async () => {
        const certPath = join(repo, '.spur', 'run', 'run-1-review-cert.json');
        await Bun.write(
            certPath,
            JSON.stringify({
                schemaVersion: 1,
                wbs: '1589',
                runId: 'run-1',
                requirements: [
                    { id: 'R1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:typed rows resolve'] },
                ],
                acceptanceCriteria: [
                    { id: 'AC-1', status: 'MET', evidenceType: 'command', evidenceRefs: ['gate:test'] },
                ],
            }),
        );

        const output = createCapturedOutput();
        const exitCode = await main(['task', 'verdict', '1589', '--from-answer', certPath, '--json'], {
            cwd: repo,
            output,
        });

        const verdict = JSON.parse(lastMessage(output));
        expect(verdict).toMatchObject({ verdict: 'PASS', checks: [] });
        const manifest = await Bun.file(join(repo, '.spur', 'run', 'run-1-review-evidence.json')).json();
        expect(verdict.validatedReview).toBe(manifest.capturedAt);
        expect(exitCode).toBe(0);
        expect(verdict.requirements[0].evidence).toBe('typed rows resolve (pass)');
        expect(verdict.acceptanceCriteria[0].id).toBe('AC2');
        expect(verdict.acceptanceCriteria[0].evidence).toBe('bun run test (PASS)');
        // `spur task record` reads the canonical verdict artifact at this relative path.
        const artifact = await Bun.file(join(repo, '.spur', 'run', '1589-verdict.json')).text();
        expect(JSON.parse(artifact).verdict).toBe('PASS');
    });

    test('resolves source anchors cited only by semantic findings', async () => {
        const certPath = join(repo, '.spur', 'run', 'run-1-review-cert.json');
        await Bun.write(
            certPath,
            JSON.stringify({
                schemaVersion: 1,
                wbs: '1589',
                runId: 'run-1',
                requirements: [
                    { id: 'R1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:typed rows resolve'] },
                ],
                acceptanceCriteria: [
                    { id: 'AC2', status: 'MET', evidenceType: 'command', evidenceRefs: ['gate:test'] },
                ],
                checks: [{ id: 'minor-finding', status: 'FAIL', severity: 'minor', evidenceRefs: ['src/mod.ts:1'] }],
            }),
        );
        const output = createCapturedOutput();
        const exitCode = await main(['task', 'verdict', '1589', '--from-answer', certPath, '--json'], {
            cwd: repo,
            output,
        });
        expect(exitCode).toBe(0);
        expect(JSON.parse(lastMessage(output))).toMatchObject({
            verdict: 'PASS',
            checks: [{ name: 'minor-finding', status: 'fail', severity: 'minor', evidence: 'src/mod.ts:1' }],
        });
    });

    test('a non-exempt MET AC with static-ref evidence fails with an ac-evidence-type blocker (1619)', async () => {
        const certPath = join(repo, '.spur', 'run', 'run-1-review-cert.json');
        await Bun.write(
            certPath,
            JSON.stringify({
                schemaVersion: 1,
                wbs: '1589',
                runId: 'run-1',
                requirements: [
                    { id: 'R1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:typed rows resolve'] },
                ],
                acceptanceCriteria: [
                    { id: 'AC-1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: ['src/mod.ts:1'] },
                ],
            }),
        );

        const output = createCapturedOutput();
        const exitCode = await main(['task', 'verdict', '1589', '--from-answer', certPath, '--json'], {
            cwd: repo,
            output,
        });

        expect(exitCode).toBe(1);
        const verdict = JSON.parse(lastMessage(output));
        expect(verdict.verdict).toBe('FAIL');
        expect(verdict.validatedReview).toBeUndefined();
        expect(verdict.checks[0]?.name).toBe('typed-review-rejected');
        expect(verdict.checks[0]?.evidence).toContain('ac-evidence-type:AC2:expected test or command');
    });

    test('a typed submission that fails validation is never rescued by the Markdown fallback', async () => {
        const certPath = join(repo, '.spur', 'run', 'run-2-review-cert.json');
        const fallbackPath = join(repo, '.spur', 'run', 'run-2-review-cert.md');
        await Bun.write(
            certPath,
            JSON.stringify({
                schemaVersion: 1,
                wbs: '1589',
                runId: 'run-2',
                requirements: [{ id: 'R1', status: 'MET', evidenceType: 'test', evidenceRefs: ['gate:test'] }],
                acceptanceCriteria: [],
            }),
        );
        // A perfectly good Markdown cert beside it — it must not be consulted.
        await Bun.write(fallbackPath, '| Req | Status | Evidence |\n|---|---|---|\n| R1 | MET | all good |\n');

        const output = createCapturedOutput();
        const exitCode = await main(
            ['task', 'verdict', '1589', '--from-answer', certPath, '--fallback-answer', fallbackPath, '--json'],
            { cwd: repo, output },
        );

        expect(exitCode).toBe(1);
        const verdict = JSON.parse(lastMessage(output));
        expect(verdict.verdict).toBe('FAIL');
        expect(verdict.validatedReview).toBeUndefined();
        expect(verdict.checks.some((c: { name: string }) => c.name === 'typed-review-rejected')).toBe(true);
    });

    test('uses the Markdown cert only when the typed answer is absent', async () => {
        const fallbackPath = join(repo, '.spur', 'run', 'run-3-review-cert.md');
        await Bun.write(fallbackPath, '| Req | Status | Evidence |\n|---|---|---|\n| R1 | MET | test covers it |\n');

        const output = createCapturedOutput();
        const exitCode = await main(
            [
                'task',
                'verdict',
                '1589',
                '--from-answer',
                join(repo, '.spur', 'run', 'run-3-review-cert.json'),
                '--fallback-answer',
                fallbackPath,
                '--json',
            ],
            { cwd: repo, output },
        );

        expect(exitCode).toBe(0);
        expect(JSON.parse(lastMessage(output)).verdict).toBe('PASS');
    });

    test('standalone rejects incomplete Markdown fallback and persists the failure', async () => {
        const output = createCapturedOutput();
        const answer = join(repo, '.spur', 'run', 'run-3-review-cert.md');
        const rc = await main(['task', 'verdict', '1589', '--standalone', '--from-answer', answer, '--json'], {
            cwd: repo,
            output,
        });
        expect(rc).toBe(1);
        const artifact = await Bun.file(join(repo, '.spur/run/1589-verdict.json')).json();
        expect(artifact.verdict).toBe('FAIL');
        expect(artifact.checks.some((row: { name: string }) => row.name === 'standalone-criteria')).toBe(true);
    });

    test.each(['markdown', 'foreign-task', 'foreign-run'])('rejects %s at the typed cert path', async (variant) => {
        const manifest = await Bun.file(join(repo, '.spur', 'run', 'run-1-review-evidence.json')).json();
        const certPath = join(repo, '.spur', 'run', 'other-review-cert.json');
        const fallbackPath = join(repo, '.spur', 'run', 'other-review-cert.md');
        const markdown = '| Req | Status | Evidence |\n|---|---|---|\n| R1 | MET | test covers it |\n';
        const wbs = variant === 'foreign-task' ? '9999' : '1589';
        const runId = variant === 'foreign-run' ? 'run-1' : 'other';
        if (variant === 'foreign-task') {
            await Bun.write(
                join(repo, '.spur', 'run', 'other-review-evidence.json'),
                JSON.stringify({ ...manifest, wbs, runId }),
            );
        }
        await Bun.write(fallbackPath, markdown);
        await Bun.write(
            certPath,
            variant === 'markdown'
                ? markdown
                : JSON.stringify({
                      schemaVersion: 1,
                      wbs,
                      runId,
                      requirements: [{ id: 'R1', status: 'MET', evidenceType: 'command', evidenceRefs: ['gate:test'] }],
                      acceptanceCriteria: [],
                  }),
        );
        const output = createCapturedOutput();
        const exitCode = await main(
            ['task', 'verdict', '1589', '--from-answer', certPath, '--fallback-answer', fallbackPath, '--json'],
            { cwd: repo, output },
        );
        expect(exitCode).toBe(1);
        expect(JSON.parse(lastMessage(output)).checks[0]?.name).toBe('typed-review-rejected');
    });

    test('a deferred (light-tier) receipt bound to this tree is accepted as review evidence (2026-12-15)', async () => {
        const tree = captureGateGitTree(repo);
        if (!tree.ok) throw new Error(tree.error);
        const logPath = '.spur/run/1589-test-gate.log';
        await Bun.write(
            join(repo, '.spur', 'run', '1589-check-receipt.json'),
            JSON.stringify({
                schemaVersion: 'check-receipt/v1',
                wbs: '1589',
                runId: 'run-light',
                tier: 'light',
                inputDigest: tree.tree,
                checks: [{ id: 'rules:pre', cmd: 'bun run test-pre-check', status: 'PASS', durationMs: 1, logPath }],
                status: 'PASS',
                completedAt: '2026-12-14T00:00:00.000Z',
            }),
        );
        await Bun.write(join(repo, logPath), `All rules passed\ngit-tree: ${tree.tree}\n`);

        const output = createCapturedOutput();
        const exitCode = await main(['task', 'review-evidence', '1589', '--run', 'run-light-evidence', '--json'], {
            cwd: repo,
            output,
        });
        expect(exitCode).toBe(0);
        const manifest = JSON.parse(lastMessage(output));
        // Before the fix this was `gate:missing`: a light receipt was refused as evidence even
        // though its digest is this tree, which left every deferred-lane review without proof.
        expect(manifest.entries.map((e: { id: string }) => e.id)).toContain('gate:rules:pre');

        // The gate's own reuse decision is untouched: the light receipt still never flips reuse.
        expect(readReceiptStatus(join(repo, '.spur', 'run', '1589-check-receipt.json'), tree.tree, '1589')).toEqual({
            reuse: false,
            reason: 'light-only',
        });
    });

    test('ignores results from a gate receipt for a different tree', async () => {
        await Bun.write(join(repo, 'src', 'mod.ts'), 'export const x = 2;\n');
        const output = createCapturedOutput();
        const exitCode = await main(['task', 'review-evidence', '1589', '--run', 'run-after-edit', '--json'], {
            cwd: repo,
            output,
        });
        expect(exitCode).toBe(0);
        expect(JSON.parse(lastMessage(output)).entries.map((e: { id: string }) => e.id)).toEqual(['gate:missing']);
    });
});

describe('standalone verification CLI proof boundary', () => {
    let repo: string;
    const run = 'verification-run';
    const attempt = `${run}-r1`;
    const primary = `.spur/run/${attempt}-review-cert.json`;
    const fallback = `.spur/run/${attempt}-review-cert.md`;
    const manifest = `.spur/run/${attempt}-review-evidence.json`;
    const gateStatus = `.spur/run/${run}-verify-gate.status`;
    const invoke = async (args: string[], env?: Record<string, string | undefined>) => {
        const output = createCapturedOutput();
        const rc = await main(args, { cwd: repo, output, ...(env ? { env } : {}) });
        return { rc, output };
    };
    const write = (path: string, body: string) => Bun.write(join(repo, path), body);
    const certify = async (args: string[] = []) => {
        const { rc } = await invoke([
            'task',
            'verdict',
            '0001',
            '--standalone',
            run,
            '--from-answer',
            primary,
            '--fallback-answer',
            fallback,
            '--json',
            ...args,
        ]);
        const artifact = await Bun.file(join(repo, '.spur/run/0001-verdict.json')).json();
        return { rc, artifact };
    };
    const typed = {
        schemaVersion: 1,
        wbs: '0001',
        runId: attempt,
        requirements: [{ id: 'R1', status: 'MET', evidenceType: 'static-ref', evidenceRefs: ['src/mod.ts:1'] }],
        acceptanceCriteria: [{ id: 'AC1', status: 'MET', evidenceType: 'test', evidenceRefs: ['test:fixture proof'] }],
        checks: [],
    };
    const markdown = (evidence: string) =>
        `Verdict: PASS\n\n### Per-Requirement Traceability\n| Req | Status | Evidence |\n| --- | --- | --- |\n| R1 | MET | src/mod.ts:1 |\n\n### Acceptance Criteria Verification\n| AC | Status | Evidence Type | Evidence |\n| --- | --- | --- | --- |\n| AC1 | MET | test | ${evidence} |\n`;

    beforeAll(async () => {
        repo = join(cwd, 'standalone-repo');
        await mkdir(join(repo, '.spur/run'), { recursive: true });
        await mkdir(join(repo, 'docs/tasks'), { recursive: true });
        await write('.gitignore', '.spur/\n');
        await write('src/mod.ts', 'export const x = 1;\n');
        await write(
            'docs/tasks/0001_fixture.md',
            '---\nschema_version: 1\nname: Fixture\nstatus: wip\ntemplate: standard\ncreated_at: 2026-12-20T00:00:00Z\nupdated_at: 2026-12-20T00:00:00Z\n---\n\n## 0001. Fixture\n\n### Background\n\nFixture proof.\n\n### Requirements\n\n- [ ] R1. Return one.\n\n### Acceptance Criteria\n\n- [ ] AC1 — Return one (req: R1)\n\n### Q&A\n\n### Design\n\nReturn one.\n\n### Plan\n\n1. Run the fixture test.\n\n### Solution\n\nImplemented in `src/mod.ts:1`.\n\n### Testing\n\n### Review\n\n### References\n',
        );
        const task = await Bun.file(join(repo, 'docs/tasks/0001_fixture.md')).text();
        await write(
            'docs/tasks/0002_prerequisite.md',
            task.replace('0001. Fixture', '0002. Prerequisite').replace('status: wip', 'status: done'),
        );
        await write('docs/tasks/0001_fixture.md', task.replace('status: wip', 'status: wip\ndependencies: ["0002"]'));
        for (const args of [
            ['init', '-q'],
            ['add', '-A'],
            ['-c', 'user.email=t@example.com', '-c', 'user.name=tester', 'commit', '-qm', 'fixture'],
        ]) {
            expect(spawnSync('git', args, { cwd: repo }).status).toBe(0);
        }
        expect((await invoke(['task', 'check', '0001', '--strict-core', '--json'])).rc).toBe(0);
        // The gate writes its progress lines straight to process streams; keep them out of suite output.
        const [outWrite, errWrite] = [process.stdout.write, process.stderr.write];
        process.stdout.write = (() => true) as typeof process.stdout.write;
        process.stderr.write = (() => true) as typeof process.stderr.write;
        try {
            expect(
                (await invoke(['task', 'gate', '0001', 'run', '--cmd', "printf '(pass) fixture proof\\n'"])).rc,
            ).toBe(0);
        } finally {
            process.stdout.write = outWrite;
            process.stderr.write = errWrite;
        }
        expect((await invoke(['task', 'review-evidence', '0001', '--run', attempt, '--json'])).rc).toBe(0);
        await write(gateStatus, 'PASS\n');
    });

    test('certifies current typed evidence, rejects foreign runs and a red workflow gate', async () => {
        await write(primary, JSON.stringify(typed));
        expect((await certify()).artifact.verdict).toBe('PASS');
        await write(gateStatus, 'FAIL\n');
        await write(primary, JSON.stringify({ ...typed, runId: 'foreign-r1', checks: undefined }));
        const { rc, artifact } = await certify();
        expect(rc).toBe(1);
        expect(artifact.verdict).toBe('FAIL');
        expect(artifact.checks.map((row: { name: string }) => row.name)).toContain('standalone-gate-run');
        expect(artifact.checks.map((row: { name: string }) => row.name)).toContain('standalone-attempt');
        expect(artifact.checks.map((row: { name: string }) => row.name)).toContain('standalone-findings');
        await write(gateStatus, 'PASS\n');
    });

    test('only a current full semantic certification skips a completed task, and code drift readmits it', async () => {
        await write(primary, JSON.stringify(typed));
        expect(
            (
                await invoke(['task', 'verdict', '0001', '--standalone', run, '--from-answer', primary, '--json'], {
                    focus: 'all',
                })
            ).rc,
        ).toBe(0);
        const path = 'docs/tasks/0001_fixture.md';
        const original = await Bun.file(join(repo, path)).text();
        try {
            expect(
                (await invoke(['task', 'record', '0001', '--verdict-file', join(repo, '.spur/run/0001-verdict.json')]))
                    .rc,
            ).toBe(0);
            const recorded = await Bun.file(join(repo, path)).text();
            expect(recorded).toContain('- [x] R1. Return one.');
            expect(recorded).toContain('- [x] AC1');
            await write(path, recorded.replace('status: wip', 'status: done'));
            const current = await invoke(['task', 'preflight', '0001', '--operation', 'verify', '--json']);
            expect(current.rc).toBe(2);
            expect(JSON.parse(current.output.messages.join(''))).toMatchObject({ action: 'skipped', code: 'VERIFIED' });
            const prerequisite = 'docs/tasks/0002_prerequisite.md';
            const prior = await Bun.file(join(repo, prerequisite)).text();
            try {
                await write(prerequisite, prior.replace('R1. Return one.', 'R1. Return two.'));
                const changed = await invoke(['task', 'preflight', '0001', '--operation', 'verify', '--json']);
                expect(JSON.parse(changed.output.messages.join(''))).toMatchObject({
                    action: 'runnable',
                    code: 'STALE',
                });
            } finally {
                await write(prerequisite, prior);
            }
            await write('src/mod.ts', 'export const x = 2;\n');
            const stale = await invoke(['task', 'preflight', '0001', '--operation', 'verify', '--json']);
            expect(stale.rc).toBe(0);
            expect(JSON.parse(stale.output.messages.join(''))).toMatchObject({ action: 'runnable', code: 'STALE' });
        } finally {
            await write(path, original);
            await write('src/mod.ts', 'export const x = 1;\n');
        }
    });

    test('allows absent-only Markdown fallback with matching proof and rejects unbound or malformed evidence', async () => {
        rmSync(join(repo, primary));
        await write(fallback, markdown('test:fixture proof (pass)'));
        expect((await certify()).artifact.verdict).toBe('PASS');
        await write(fallback, markdown('test:invented proof (pass)'));
        expect((await certify()).artifact.checks).toContainEqual(
            expect.objectContaining({ name: 'standalone-legacy-proof', evidence: 'Unbound Markdown evidence for AC1' }),
        );
        await write(fallback, markdown('test:fixture proof (pass)'));
        await write(manifest, '{invalid');
        expect((await certify()).artifact.checks).toContainEqual(
            expect.objectContaining({ name: 'standalone-legacy-proof' }),
        );
        await write(primary, '');
        expect((await certify()).artifact.verdict).toBe('FAIL');
    });

    test('records missing criteria as UNMET when neither certificate exists', async () => {
        rmSync(join(repo, primary));
        rmSync(join(repo, fallback));
        const { artifact } = await certify();
        expect(artifact.verdict).toBe('FAIL');
        expect(artifact.requirements).toEqual([expect.objectContaining({ id: 'R1', status: 'UNMET' })]);
        expect(artifact.acceptanceCriteria).toEqual([expect.objectContaining({ id: 'AC1', status: 'UNMET' })]);
    });
});

describe('spur task planning-digest (1741)', () => {
    test('prints the planning digest as JSON and as plain text', async () => {
        const created = createCapturedOutput();
        await main(['task', 'create', '--skip-ready', 'Digest task'], { cwd, output: created });
        const wbs = createdWbs(created);

        const jsonOut = createCapturedOutput();
        const code = await main(['task', 'planning-digest', wbs, '--json'], { cwd, output: jsonOut });
        expect(code).toBe(0);
        const parsed = JSON.parse(lastMessage(jsonOut)) as { wbs: string; digest: string };
        expect(parsed.wbs).toBe(wbs);
        expect(parsed.digest).toMatch(/^[0-9a-f]{64}$/);

        const textOut = createCapturedOutput();
        expect(await main(['task', 'planning-digest', wbs], { cwd, output: textOut })).toBe(0);
        expect(lastMessage(textOut).trim()).toBe(parsed.digest);
    });
});
