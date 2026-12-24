import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem, type ProcessExecutor } from '@gobing-ai/ts-runtime';
import { checkIdeaFollowups, checkIdeaInput } from '../../src/workflow/idea-checks';

// Ways these checks can go wrong: a missing report or inventory reads as "nothing lost"; a malformed
// ledger reads as empty; output that is not the feature proves it exists; a failed feature check
// without findings passes; a feature that predates the run is refused for its old content.

const REPORT = '## Requirement inventory\n\n- I1 — Preview the page\n- I2 — Export to PDF [deferred: follow-up]\n';

let dir: string;
let paths: { input: string; report: string; ledger: string };
const fs = createNodeFileSystem();

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'spur-idea-checks-'));
    paths = { input: join(dir, 'input.md'), report: join(dir, 'report.md'), ledger: join(dir, 'ledger.json') };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A Spur CLI stand-in answering `feature show` and `feature check`. */
function cli(answers: { show?: string; check?: { exitCode: number; stdout: string } }) {
    const calls: string[] = [];
    const executor = {
        run: async ({ args = [] }: { args?: string[] }) => {
            calls.push(args.join(' '));
            return args.includes('show')
                ? { exitCode: 0, stdout: answers.show ?? '{"id":"A2"}' }
                : (answers.check ?? { exitCode: 0, stdout: '[]' });
        },
    } as unknown as ProcessExecutor;
    return { calls, launch: { command: 'spur', leadingArgs: [], cwd: dir, executor } };
}

function ledger(disposition: string): string {
    return JSON.stringify([{ item: 'I2', disposition, featureId: 'A2', title: 'Export' }]);
}

describe('checkIdeaInput', () => {
    test('a missing report loses the whole ask', async () => {
        writeFileSync(paths.input, 'Preview the page. Export to PDF.');
        const problems = await checkIdeaInput(fs, paths);
        expect(problems).toContain('not in the report: Preview the page.');
        expect(problems).toContain('not in the report: Export to PDF.');
    });

    test('a report that quotes every statement has no problems', async () => {
        writeFileSync(paths.input, 'Preview the page. Export to PDF.');
        writeFileSync(paths.report, REPORT);
        expect(await checkIdeaInput(fs, paths)).toEqual([]);
    });
});

describe('checkIdeaFollowups', () => {
    test.each([['not json'], ['{}'], ['[{"item":"I2"}]']])('ledger %s is malformed, not empty', async (raw) => {
        writeFileSync(paths.report, REPORT);
        writeFileSync(paths.ledger, raw);
        const { problems } = await checkIdeaFollowups(fs, paths, cli({}).launch);
        expect(problems).toHaveLength(1);
        expect(problems[0]).toContain('Malformed follow-up ledger');
    });

    test('a missing ledger names the unfiled item', async () => {
        writeFileSync(paths.report, REPORT);
        const { problems } = await checkIdeaFollowups(fs, paths, cli({}).launch);
        expect(problems.join()).toContain('I2 has no ledger row');
    });

    test('output that is not the named feature does not prove it exists', async () => {
        writeFileSync(paths.report, REPORT);
        writeFileSync(paths.ledger, ledger('filed'));
        const { problems } = await checkIdeaFollowups(fs, paths, cli({ show: 'Usage: spur feature' }).launch);
        expect(problems.join()).toContain('does not resolve');
    });

    test('a filed skeleton is reported with its findings, and an unreadable failure still fails', async () => {
        writeFileSync(paths.report, REPORT);
        writeFileSync(paths.ledger, ledger('filed'));
        const findings =
            '[{"findings":[{"severity":"error","message":"Goal is empty"},{"severity":"warning","message":"w"}]}]';
        const skeleton = cli({ check: { exitCode: 1, stdout: findings } });
        expect((await checkIdeaFollowups(fs, paths, skeleton.launch)).problems).toEqual(['A2: Goal is empty']);
        const crashed = cli({ check: { exitCode: 1, stdout: 'boom' } });
        expect((await checkIdeaFollowups(fs, paths, crashed.launch)).problems).toHaveLength(1);
    });

    test('an existing feature is only looked up, never judged', async () => {
        writeFileSync(paths.report, REPORT);
        writeFileSync(paths.ledger, ledger('existing'));
        const { calls, launch } = cli({ check: { exitCode: 1, stdout: '[]' } });
        const result = await checkIdeaFollowups(fs, paths, launch);
        expect(result.problems).toEqual([]);
        expect(result.filed.map((f) => f.featureId)).toEqual(['A2']);
        expect(calls).toEqual(['feature show A2 --json']);
    });

    test('a run without a report records that the check was skipped', async () => {
        const result = await checkIdeaFollowups(fs, paths, cli({}).launch);
        expect(result.problems).toEqual([]);
        expect(result.skipLine).toContain('skipped');
    });
});
