/**
 * Thin-wrapper tests for `spur task preflight` (apps/cli/src/commands/task/preflight.ts; script-absorption PR-5). Behavior
 * lives in `@gobing-ai/spur-app/pipeline-steps` (packages/app tests); golden parity against the retired
 * plugin script is apps/cli/tests/script-absorption-pr5-parity. These pin the flag → request mapping,
 * the corpus reads and the exit codes through `main()`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { main } from '../../../src/index';
import { createCapturedOutput } from '../../helpers';

let cwd: string;

beforeAll(async () => {
    cwd = join(import.meta.dir, '..', '..', `.tmp-task-preflight-test-${Date.now()}`);
    await mkdir(join(cwd, 'docs', 'tasks'), { recursive: true });
});

afterAll(() => {
    rmSync(cwd, { recursive: true, force: true });
});

async function run(argv: string[], env?: Record<string, string | undefined>) {
    const output = createCapturedOutput();
    const exitCode = await main(argv, { cwd, output, ...(env ? { env } : {}) });
    return { exitCode, output, out: output.messages.join('\n'), err: output.errors.join('\n') };
}

describe('spur task preflight', () => {
    let first = '';
    let second = '';

    beforeAll(async () => {
        const a = await run(['task', 'create', '--skip-ready', 'Preflight dependency']);
        const b = await run(['task', 'create', '--skip-ready', 'Preflight dependent']);
        first = a.out.match(/Created task (\d{4})/)?.[1] ?? '';
        second = b.out.match(/Created task (\d{4})/)?.[1] ?? '';
        expect((await run(['task', 'deps', second, 'add', first])).exitCode).toBe(0);
    });

    test('reads status, dependencies and their statuses from the corpus (A2 skip, exit 2)', async () => {
        const r = await run(['task', 'preflight', second, '--json']);
        expect(r.exitCode).toBe(2);
        expect(JSON.parse(r.out)).toMatchObject({ action: 'skip', code: 'A2', unmetDeps: [first] });
    });

    test('explicit --deps / --dep-status override the corpus reads', async () => {
        expect((await run(['task', 'preflight', second, '--deps', ''])).out).toContain('run: preflight clear');
        const satisfied = await run(['task', 'preflight', second, '--dep-status', `${first}:done`]);
        expect(satisfied.exitCode).toBe(0);
        const blocked = await run(['task', 'preflight', second, '--deps', first, '--dep-status', `${first}:wip`]);
        expect(blocked.exitCode).toBe(2);
    });

    test('next route returns the primary lifecycle command from corpus facts', async () => {
        const r = await run(['task', 'preflight', first, '--next', '--json']);
        expect(r.exitCode).toBe(0);
        expect(JSON.parse(r.out)).toMatchObject({
            row: 'A1',
            task: first,
            command: `/sp:dev-refine ${first} --auto --next`,
            probe: true,
            chain: true,
        });
        expect((await run(['task', 'preflight', first, '--next', '--status', 'done', '--json'])).exitCode).toBe(1);
    });

    test('next task route handles every lifecycle state and unmet dependency through the CLI', async () => {
        const showFirst = await run(['task', 'show', first, '--json']);
        const showSecond = await run(['task', 'show', second, '--json']);
        const firstPath = JSON.parse(showFirst.out).filePath as string;
        const secondPath = JSON.parse(showSecond.out).filePath as string;
        const firstText = readFileSync(firstPath, 'utf8');
        const secondText = readFileSync(secondPath, 'utf8');
        try {
            for (const [status, row, exit] of [
                ['todo', 'A3', 0],
                ['wip', 'A5', 0],
                ['testing', 'A6', 0],
                ['blocked', 'A7', 0],
                ['done', 'A8', 0],
                ['cancelled', 'A9', 2],
                ['deprecated', 'A10', 2],
            ] as const) {
                await writeFile(firstPath, firstText.replace(/^status:.*$/m, `status: ${status}`));
                const r = await run(['task', 'preflight', first, '--next', '--json']);
                expect(r.exitCode).toBe(exit);
                expect(JSON.parse(r.out)).toMatchObject({ row, task: first });
            }
            await writeFile(secondPath, secondText.replace(/^status:.*$/m, 'status: todo'));
            const blocked = await run(['task', 'preflight', second, '--next', '--json']);
            expect(blocked.exitCode).toBe(2);
            expect(JSON.parse(blocked.out)).toMatchObject({ row: 'A2', task: second });
        } finally {
            await writeFile(firstPath, firstText);
            await writeFile(secondPath, secondText);
        }
        expect((await run(['task', 'preflight', '--next', '--json'])).exitCode).toBe(1);
        expect((await run(['task', 'preflight', 'Z99', '--next', '--json'])).exitCode).toBe(1);
    });

    test('next feature route freezes the dependency-filtered sorted frontier', async () => {
        const created = await run(['feature', 'create', 'Next route fixture']);
        const feature = created.out.match(/Created feature ([A-Z][1-9]*):/)?.[1];
        if (!feature) throw new Error(`feature fixture creation failed: ${created.out}`);
        const empty = await run(['task', 'preflight', feature, '--next', '--json']);
        expect(empty.exitCode).toBe(2);
        expect(JSON.parse(empty.out)).toMatchObject({ row: 'B5', frontier: [] });
        const a = await run(['task', 'create', '--skip-ready', '--feature', feature, 'First candidate']);
        const b = await run(['task', 'create', '--skip-ready', '--feature', feature, 'Second candidate']);
        const x = a.out.match(/Created task (\d{4})/)?.[1];
        const y = b.out.match(/Created task (\d{4})/)?.[1];
        if (!x || !y) throw new Error('task fixture creation failed');
        expect((await run(['task', 'deps', x, 'add', first])).exitCode).toBe(0);
        const r = await run(['task', 'preflight', feature, '--next', '--json']);
        expect(r.exitCode).toBe(0);
        const plan = JSON.parse(r.out);
        expect(plan).toMatchObject({ feature, task: y, row: 'A1', frontier: [y] });
        expect(plan.selectionDigest).toMatch(/^[0-9a-f]{64}$/);
        expect((await run(['task', 'preflight', feature, '--next', '--json'])).out).toBe(r.out);

        const featurePath = JSON.parse((await run(['feature', 'show', feature, '--json'])).out).filePath as string;
        const featureText = readFileSync(featurePath, 'utf8');
        const xPath = JSON.parse((await run(['task', 'show', x, '--json'])).out).filePath as string;
        const yPath = JSON.parse((await run(['task', 'show', y, '--json'])).out).filePath as string;
        const xText = readFileSync(xPath, 'utf8');
        const yText = readFileSync(yPath, 'utf8');
        try {
            for (const [status, row] of [
                ['blocked', 'B8'],
                ['cancelled', 'B1'],
                ['done', 'B2'],
            ] as const) {
                await writeFile(featurePath, featureText.replace(/^status:.*$/m, `status: ${status}`));
                const stopped = await run(['task', 'preflight', feature, '--next', '--json']);
                expect(stopped.exitCode).toBe(2);
                expect(JSON.parse(stopped.out)).toMatchObject({ row });
            }
            await writeFile(featurePath, featureText.replace(/^status:.*$/m, 'status: active'));
            await writeFile(xPath, xText.replace(/^status:.*$/m, 'status: done'));
            await writeFile(yPath, yText.replace(/^status:.*$/m, 'status: done'));
            const wrap = await run(['task', 'preflight', feature, '--next', '--json']);
            expect(wrap.exitCode).toBe(0);
            expect(JSON.parse(wrap.out)).toMatchObject({
                row: 'B6',
                command: `/sp:dev-wrap --all --feature ${feature}`,
            });
            await writeFile(yPath, yText.replace(/^status:.*$/m, 'status: cancelled'));
            expect(JSON.parse((await run(['task', 'preflight', feature, '--next', '--json'])).out)).toMatchObject({
                row: 'B7',
            });
        } finally {
            await writeFile(featurePath, featureText);
            await writeFile(xPath, xText);
            await writeFile(yPath, yText);
        }
    });

    test('an unresolvable dependency stays unknown, which the policy treats as unmet', async () => {
        // `task deps add` refuses a missing task, so write the dangling id straight into the file.
        const path = (await run(['task', 'path', second])).out.trim();
        const text = readFileSync(path, 'utf8');
        await writeFile(path, text.replace(`dependencies: ["${first}"]`, `dependencies: ["${first}", "9998"]`));
        try {
            const r = await run(['task', 'preflight', second, '--dep-status', `${first}:done`, '--json']);
            expect(r.exitCode).toBe(2);
            expect(JSON.parse(r.out)).toMatchObject({ unmetDeps: ['9998'] });
        } finally {
            await writeFile(path, text);
        }
    });

    test('--status skips the corpus; --operation runs quick readiness', async () => {
        const r = await run(['task', 'preflight', '0999', '--status', 'todo', '--operation', 'run', '--json']);
        expect(r.exitCode).toBe(0);
        expect(JSON.parse(r.out)).toMatchObject({ action: 'runnable' });
        const unknownOp = await run(['task', 'preflight', '0999', '--status', 'done', '--operation', 'bogus']);
        expect(unknownOp.out).toContain('skip A8');
        const counted = await run([
            'task',
            'preflight',
            '0999',
            '--status',
            'todo',
            '--operation',
            'run',
            '--filtered-count',
            '0',
            '--required-sections',
            'Plan',
            '--present-sections',
            'Plan',
            '--force',
        ]);
        expect(counted.exitCode).toBe(2);
    });

    test('recovery, classification and the usage / missing-task errors', async () => {
        expect((await run(['task', 'preflight', '0042', '--status', 'testing', '--recovery'])).out).toContain(
            '/sp:dev-verify 0042',
        );
        const ok = await run(['task', 'preflight', '--classify-feature', '[]']);
        expect(ok.exitCode).toBe(0);
        expect(JSON.parse(ok.out)).toMatchObject({ shouldAbort: false });
        const usage = await run(['task', 'preflight']);
        expect(usage.exitCode).toBe(1);
        expect(usage.err).toContain('spur task preflight <wbs>');
        const missing = await run(['task', 'preflight', '9999']);
        expect(missing.exitCode).toBe(1);
        expect(missing.err).toContain('task preflight: cannot read task 9999');
    });
});
