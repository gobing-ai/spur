/**
 * Task 0797: setExecutorAvailability — exact-entry mutation, structured
 * no-ops for missing targets, per-path locking + atomic commit + cache
 * invalidation. Byte-level assertions use temporary files only.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { parse as parseYaml } from 'yaml';
import {
    getDeclaredExecutorNames,
    setExecutorLockRetryForTests,
    transactConfigDocument,
    updateConfigDocument,
} from '../src/executor-update';
import { ExecutorUpdateError, loadSpurConfig, setExecutorAvailability } from '../src/loader';

let root: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'executor-update-'));
    mkdirSync(join(root, '.spur'));
    setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true'); // deterministic layering
});

afterEach(() => {
    removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
    chmodSync(root, 0o700);
});

const PROJECT_YAML = [
    '# project layer',
    'planning:',
    '  tasks_folder: tasks4',
    'agent:',
    '  executors:',
    '    - name: alpha',
    '      agent: omp',
    '      model: gpt-5',
    '    - name: alphabet',
    '      agent: claude',
    '      model: claude-4',
    '      disabled: true',
    '    # trailing comment',
    '    - name: beta',
    '      agent: gemini',
    '      model: gemini-3',
    '',
].join('\n');

function writeProject(yaml: string): string {
    const path = join(root, '.spur', 'config.yaml');
    writeFileSync(path, yaml);
    return path;
}

async function expectInvalidConfig(run: () => Promise<unknown>): Promise<void> {
    try {
        await run();
        expect.unreachable();
    } catch (error) {
        expect(error).toBeInstanceOf(ExecutorUpdateError);
        expect((error as ExecutorUpdateError).code).toBe('INVALID_CONFIG');
    }
}

describe('setExecutorAvailability project writes (0797)', () => {
    test('R1: mutates only the exact entry — alpha does not touch alphabet', async () => {
        const path = writeProject(PROJECT_YAML);
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: false,
        });
        expect(result).toEqual({ status: 'updated' });
        const parsed = parseYaml(readFileSync(path, 'utf8')) as {
            agent: { executors: Array<Record<string, unknown>> };
        };
        expect(parsed.agent.executors.map((e) => e.disabled)).toEqual([false, true, undefined]);
        expect(parsed.agent.executors.map((e) => e.model)).toEqual(['gpt-5', 'claude-4', 'gemini-3']);
    });

    test('R1: matching is case-sensitive and prefix-free', async () => {
        const path = writeProject(PROJECT_YAML);
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'ALPHA',
            disabled: false,
        });
        expect(result).toEqual({ status: 'unchanged', reason: 'missing-executor' });
        expect(readFileSync(path, 'utf8')).toBe(PROJECT_YAML);
    });

    test('R1: an already-matching explicit value is a byte-stable no-op', async () => {
        const path = writeProject(PROJECT_YAML);
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alphabet',
            disabled: true,
        });
        expect(result).toEqual({ status: 'unchanged', reason: 'already-set' });
        expect(readFileSync(path, 'utf8')).toBe(PROJECT_YAML);
        expect(existsSync(`${path}.bak`)).toBe(false); // no write, no backup
    });

    test('R1: a valid name-only project fragment is updated in place', async () => {
        const path = writeProject('agent:\n  executors:\n    - name: alpha\n');
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: false,
        });
        expect(result).toEqual({ status: 'updated' });
        const parsed = parseYaml(readFileSync(path, 'utf8')) as {
            agent: { executors: Array<Record<string, unknown>> };
        };
        expect(parsed.agent.executors).toEqual([{ name: 'alpha', disabled: false }]);
    });

    test('R1: comments, unrelated values and file mode survive', async () => {
        const path = writeProject(PROJECT_YAML);
        chmodSync(path, 0o640);
        const before = readFileSync(path, 'utf8');
        await setExecutorAvailability({ layer: 'project', projectRoot: root, executor: 'alpha', disabled: false });
        const text = readFileSync(path, 'utf8');
        expect(text).toContain('# project layer');
        expect(text).toContain('# trailing comment');
        expect(text).toContain('tasks_folder: tasks4');
        // Unchanged bytes outside the mutated entry: everything up to alpha's body.
        expect(text.startsWith(before.slice(0, before.indexOf('- name: alpha')))).toBe(true);
        expect(statSync(path).mode & 0o777).toBe(0o640);
        // B6 R4: the pre-write bytes are kept in a sibling backup with the same mode.
        expect(readFileSync(`${path}.bak`, 'utf8')).toBe(before);
        expect(statSync(`${path}.bak`).mode & 0o777).toBe(0o640);
    });

    test('only the changed value moves: folded, long and flow-style lines elsewhere keep their bytes', async () => {
        const long = `bun run ${'--flag value '.repeat(12)}--json`;
        const before = [
            'jobs:',
            '  - command: >-',
            `      ${long} &&`,
            '      bun run second --json',
            '  - env: -u A_VERY_LONG_ENVIRONMENT_NAME -u ANOTHER_VERY_LONG_ENVIRONMENT_NAME',
            '      bun run wrapped-plain-scalar',
            'agent:',
            '  executors:',
            '    - { name: flow, agent: pi, disabled: false }   # keep me',
            '    - { name: bare, agent: pi }',
            '    - name: block # name note',
            '      agent: omp',
            `    - { name: wide, agent: pi, model: ${'m'.repeat(90)} }`,
            '',
        ].join('\n');
        const path = writeProject(before);
        const flowValue =
            '{ owner: quota, since: 2026-09-17T22:10:00.000Z, reason: agent.quota.exhausted x, resets_at: 2026-09-18T00:00:00.000Z }';
        const disabled = {
            owner: 'quota' as const,
            since: '2026-09-17T22:10:00.000Z',
            reason: 'agent.quota.exhausted x',
            resets_at: '2026-09-18T00:00:00.000Z',
        };
        for (const executor of ['flow', 'bare', 'block']) {
            await setExecutorAvailability({ layer: 'project', projectRoot: root, executor, disabled });
        }
        expect(readFileSync(path, 'utf8')).toBe(
            before
                .replace('disabled: false }', `disabled: ${flowValue} }`)
                .replace('{ name: bare, agent: pi }', `{ name: bare, agent: pi, disabled: ${flowValue} }`)
                .replace('      agent: omp\n', `      agent: omp\n      disabled: ${flowValue}\n`),
        );
        await setExecutorAvailability({ layer: 'project', projectRoot: root, executor: 'flow', disabled: false });
        expect(readFileSync(path, 'utf8')).toContain('disabled: false }   # keep me');
    });

    test('a block-form or empty disabled value is replaced without touching its neighbours', async () => {
        const path = writeProject(
            [
                'agent:',
                '  executors:',
                '    - name: a',
                '      disabled:',
                '        owner: quota',
                '        since: 2026-09-17T22:10:00.000Z',
                '        reason: r',
                '      # about agent',
                '      agent: omp',
                '    - name: b',
                '      disabled:',
                '      agent: omp',
                '',
            ].join('\n'),
        );
        for (const executor of ['a', 'b']) {
            await setExecutorAvailability({ layer: 'project', projectRoot: root, executor, disabled: false });
        }
        expect(readFileSync(path, 'utf8')).toBe(
            [
                'agent:',
                '  executors:',
                '    - name: a',
                '      disabled: false',
                '      # about agent',
                '      agent: omp',
                '    - name: b',
                '      disabled: false',
                '      agent: omp',
                '',
            ].join('\n'),
        );
    });

    test('R2: missing file is a structured no-op that creates nothing', async () => {
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: false,
        });
        expect(result).toEqual({ status: 'unchanged', reason: 'missing-file' });
        expect(existsSync(join(root, '.spur', 'config.yaml'))).toBe(false);
    });

    test('R2: missing executors section is a no-op', async () => {
        const path = writeProject('planning:\n  tasks_folder: tasks4\n');
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: false,
        });
        expect(result).toEqual({ status: 'unchanged', reason: 'missing-executors' });
        expect(readFileSync(path, 'utf8')).toBe('planning:\n  tasks_folder: tasks4\n');
    });

    test('R2: missing executor leaves the file byte-identical', async () => {
        const path = writeProject(PROJECT_YAML);
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'gamma',
            disabled: false,
        });
        expect(result).toEqual({ status: 'unchanged', reason: 'missing-executor' });
        expect(readFileSync(path, 'utf8')).toBe(PROJECT_YAML);
    });

    test('R2: malformed YAML rejects INVALID_CONFIG and preserves contents', async () => {
        const path = writeProject('agent:\n  executors: [unclosed\n');
        await expectInvalidConfig(() =>
            setExecutorAvailability({ layer: 'project', projectRoot: root, executor: 'alpha', disabled: false }),
        );
        expect(readFileSync(path, 'utf8')).toBe('agent:\n  executors: [unclosed\n');
    });

    test('R2: duplicate executor names reject as ambiguous', async () => {
        const path = writeProject('agent:\n  executors:\n    - name: alpha\n    - name: alpha\n');
        await expectInvalidConfig(() =>
            setExecutorAvailability({ layer: 'project', projectRoot: root, executor: 'alpha', disabled: false }),
        );
        expect(readFileSync(path, 'utf8')).not.toContain('disabled');
        expect(existsSync(`${path}.lock`)).toBe(false);
    });

    test('R2: alias entries reject rather than rewrite speculatively', async () => {
        const path = writeProject('defaults: &d\n  name: alpha\nagent:\n  executors:\n    - *d\n');
        await expectInvalidConfig(() =>
            setExecutorAvailability({ layer: 'project', projectRoot: root, executor: 'alpha', disabled: false }),
        );
        expect(readFileSync(path, 'utf8')).toContain('&d');
    });

    test('R2: symlinked project config rejects INVALID_CONFIG', async () => {
        const outside = join(root, 'outside.yaml');
        writeFileSync(outside, 'agent:\n  executors:\n    - name: alpha\n');
        const linkRoot = mkdtempSync(join(tmpdir(), 'executor-update-link-'));
        mkdirSync(join(linkRoot, '.spur'));
        symlinkSync(outside, join(linkRoot, '.spur', 'config.yaml'));
        try {
            await expectInvalidConfig(() =>
                setExecutorAvailability({
                    layer: 'project',
                    projectRoot: linkRoot,
                    executor: 'alpha',
                    disabled: false,
                }),
            );
            expect(readFileSync(outside, 'utf8')).not.toContain('disabled');
        } finally {
            chmodSync(linkRoot, 0o700);
        }
    });

    test('R2: invalid arguments reject before any filesystem work', async () => {
        await expectInvalidConfig(() =>
            setExecutorAvailability({ layer: 'project', projectRoot: root, executor: '', disabled: false }),
        );
        await expectInvalidConfig(() =>
            setExecutorAvailability({
                layer: 'project',
                projectRoot: root,
                executor: 'alpha',
                disabled: 'false' as unknown as boolean,
            }),
        );
        expect(existsSync(join(root, '.spur', 'config.yaml'))).toBe(false);
    });

    test('R3: concurrent updater calls serialize — both edits survive', async () => {
        const path = writeProject(PROJECT_YAML);
        const results = await Promise.all([
            setExecutorAvailability({ layer: 'project', projectRoot: root, executor: 'alpha', disabled: false }),
            setExecutorAvailability({ layer: 'project', projectRoot: root, executor: 'beta', disabled: true }),
        ]);
        expect(results).toEqual([{ status: 'updated' }, { status: 'updated' }]);
        const parsed = parseYaml(readFileSync(path, 'utf8')) as {
            agent: { executors: Array<Record<string, unknown>> };
        };
        expect(parsed.agent.executors.map((e) => e.disabled)).toEqual([false, true, true]);
        expect(existsSync(`${path}.lock`)).toBe(false);
    });

    test('R3: a live lock owner is never reclaimed — exhaustion rejects', async () => {
        const path = writeProject(PROJECT_YAML);
        writeFileSync(`${path}.lock`, String(process.pid)); // kill(pid, 0) succeeds for our own pid
        setExecutorLockRetryForTests({ delayMs: 1, maxAttempts: 3 });
        try {
            await expect(
                setExecutorAvailability({ layer: 'project', projectRoot: root, executor: 'alpha', disabled: false }),
            ).rejects.toThrow(/held by a live process/);
            expect(readFileSync(path, 'utf8')).toBe(PROJECT_YAML); // untouched while the lock is held
        } finally {
            setExecutorLockRetryForTests(undefined);
            unlinkSync(`${path}.lock`);
        }
    });

    test('R3: a dead lock owner is reclaimed', async () => {
        const path = writeProject(PROJECT_YAML);
        writeFileSync(`${path}.lock`, '999999999'); // pid that cannot exist
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: false,
        });
        expect(result).toEqual({ status: 'updated' });
        expect(readFileSync(path, 'utf8')).toContain('disabled: false');
    });

    test('R3: atomic commit failure preserves the original file', async () => {
        const path = writeProject(PROJECT_YAML);
        const spurDir = join(root, '.spur');
        chmodSync(spurDir, 0o500); // read-only config dir: temp write must fail
        try {
            try {
                await setExecutorAvailability({
                    layer: 'project',
                    projectRoot: root,
                    executor: 'alpha',
                    disabled: false,
                });
                expect.unreachable();
            } catch (error) {
                expect(error).toBeInstanceOf(ExecutorUpdateError);
                expect(['CONFIG_WRITE_FAILED', 'CONFIG_CONFLICT']).toContain((error as ExecutorUpdateError).code);
                // Regression: an unwritable dir is not lock contention — it fails at once with the
                // real cause instead of a 2 s retry loop ending in "held by a live process".
                expect((error as Error).message).not.toContain('held by a live process');
            }
            expect(readFileSync(path, 'utf8')).toBe(PROJECT_YAML);
        } finally {
            chmodSync(spurDir, 0o700);
        }
    });

    test('R3: success invalidates the loader cache — next load sees the new value', async () => {
        const path = writeProject(PROJECT_YAML);
        const before = await loadSpurConfig(root);
        expect(before.agent?.executors?.find((e) => e.name === 'alpha')?.disabled).toBe(false);
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'beta',
            disabled: false,
        });
        expect(result).toEqual({ status: 'updated' });
        const after = await loadSpurConfig(root);
        expect(after.agent?.executors?.find((e) => e.name === 'beta')?.disabled).toBe(false);
        expect(existsSync(`${path}.lock`)).toBe(false);
    });
});

describe('setExecutorAvailability ownership object (0890 R2)', () => {
    const QUOTA_DISABLE = {
        owner: 'quota' as const,
        since: '2026-02-14T09:30:00.000Z',
        reason: 'agent.quota.exhausted alpha',
    };

    test('writes the object form with owner, since and reason', async () => {
        const path = writeProject(PROJECT_YAML);
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: QUOTA_DISABLE,
        });
        expect(result).toEqual({ status: 'updated' });
        const parsed = parseYaml(readFileSync(path, 'utf8')) as {
            agent: { executors: Array<Record<string, unknown>> };
        };
        expect(parsed.agent.executors.find((e) => e.name === 'alpha')?.disabled).toEqual(QUOTA_DISABLE);
        // Unrelated entries untouched.
        expect(parsed.agent.executors.find((e) => e.name === 'alphabet')?.disabled).toBe(true);
    });

    test('an identical object already present is a byte-stable no-op (replay)', async () => {
        const path = writeProject(PROJECT_YAML);
        await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: QUOTA_DISABLE,
        });
        const afterWrite = readFileSync(path, 'utf8');
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: { ...QUOTA_DISABLE },
        });
        expect(result).toEqual({ status: 'unchanged', reason: 'already-set' });
        expect(readFileSync(path, 'utf8')).toBe(afterWrite);
    });

    test('a different owner or since rewrites the object', async () => {
        const path = writeProject(PROJECT_YAML);
        await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: QUOTA_DISABLE,
        });
        const result = await setExecutorAvailability({
            layer: 'project' as const,
            projectRoot: root,
            executor: 'alpha',
            disabled: {
                owner: 'probe',
                since: '2026-02-14T10:00:00.000Z',
                reason: 'health-probe failure',
            },
        });
        expect(result).toEqual({ status: 'updated' });
        const parsed = parseYaml(readFileSync(path, 'utf8')) as {
            agent: { executors: Array<Record<string, unknown>> };
        };
        expect(parsed.agent.executors.find((e) => e.name === 'alpha')?.disabled).toEqual({
            owner: 'probe',
            since: '2026-02-14T10:00:00.000Z',
            reason: 'health-probe failure',
        });
    });

    test('recovery to false overwrites an object-form disable', async () => {
        const path = writeProject(PROJECT_YAML);
        await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: QUOTA_DISABLE,
        });
        const result = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: false,
        });
        expect(result).toEqual({ status: 'updated' });
        const parsed = parseYaml(readFileSync(path, 'utf8')) as {
            agent: { executors: Array<Record<string, unknown>> };
        };
        expect(parsed.agent.executors.find((e) => e.name === 'alpha')?.disabled).toBe(false);
    });

    test('rejects operator ownership, bad timestamps and empty reasons with INVALID_CONFIG', async () => {
        writeProject(PROJECT_YAML);
        await expectInvalidConfig(() =>
            setExecutorAvailability({
                layer: 'project',
                projectRoot: root,
                executor: 'alpha',
                disabled: { ...QUOTA_DISABLE, owner: 'operator' as 'quota' },
            }),
        );
        await expectInvalidConfig(() =>
            setExecutorAvailability({
                layer: 'project',
                projectRoot: root,
                executor: 'alpha',
                disabled: { ...QUOTA_DISABLE, since: 'yesterday' },
            }),
        );
        await expectInvalidConfig(() =>
            setExecutorAvailability({
                layer: 'project',
                projectRoot: root,
                executor: 'alpha',
                disabled: { ...QUOTA_DISABLE, since: '2026-02-14 09:30:00' },
            }),
        );
        await expectInvalidConfig(() =>
            setExecutorAvailability({
                layer: 'project',
                projectRoot: root,
                executor: 'alpha',
                disabled: { ...QUOTA_DISABLE, reason: '' },
            }),
        );
    });
});

// ---- 0891: global-layer availability writer ----

const GLOBAL_YAML = [
    '# global layer',
    'agent:',
    '  executors:',
    '    - name: alpha',
    '      agent: omp',
    '      # global-only executor — no project fragment anywhere',
    '    - name: gem',
    '      agent: gemini',
    '      model: gemini-3',
    '',
].join('\n');

/** In-process: the skip env keeps the global layer absent (loader seams). */
describe('setExecutorAvailability layer selection — global suppressed (0891 R1)', () => {
    test("layer 'global' with a project-declared executor writes the project fragment", async () => {
        const path = writeProject(PROJECT_YAML);
        const result = await setExecutorAvailability({
            layer: 'global',
            projectRoot: root,
            executor: 'alpha',
            disabled: { owner: 'quota', since: '2026-02-01T10:00:00.000Z', reason: 'agent.quota.exhausted alpha' },
        });
        expect(result).toEqual({ status: 'updated' });
        const parsed = parseYaml(readFileSync(path, 'utf8')) as {
            agent: { executors: Array<Record<string, unknown>> };
        };
        expect(parsed.agent.executors.find((entry) => entry.name === 'alpha')?.disabled).toEqual({
            owner: 'quota',
            since: '2026-02-01T10:00:00.000Z',
            reason: 'agent.quota.exhausted alpha',
        });
    });

    test("layer 'global' for an undeclared executor is a structured no-op (nothing created)", async () => {
        writeProject(PROJECT_YAML);
        const result = await setExecutorAvailability({
            layer: 'global',
            projectRoot: root,
            executor: 'ghost',
            disabled: false,
        });
        expect(result).toEqual({ status: 'unchanged', reason: 'missing-executor' });
    });

    test("layer 'project' writes the exact project entry (0797 parity)", async () => {
        const path = writeProject(PROJECT_YAML);
        const viaProjectLayer = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: true,
        });
        const direct = await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: false,
        });
        expect(viaProjectLayer).toEqual({ status: 'updated' });
        expect(direct).toEqual({ status: 'updated' });
        const parsed = parseYaml(readFileSync(path, 'utf8')) as {
            agent: { executors: Array<{ name: string; disabled?: unknown }> };
        };
        expect(parsed.agent.executors.find((entry) => entry.name === 'alpha')?.disabled).toBe(false);
    });
});

/**
 * Real global-layer writes need `homedir()` to resolve to a temp directory, and
 * the loader computes the global path at module load — so these run in a bun
 * subprocess with HOME/USERPROFILE pointed at a fake home (same pattern as
 * loader-layers.test.ts).
 */
describe('setExecutorAvailability global writes (0891 R2/R3, subprocess fake HOME)', () => {
    function runInFakeHome(scriptBody: string, home = root): Promise<string> {
        const loaderPath = join(import.meta.dir, '..', 'src', 'loader.ts');
        const script = `
            import { loadSpurConfig, setExecutorAvailability } from '${loaderPath}';
            ${scriptBody}
        `;
        const proc = Bun.spawn(['bun', '-e', script], {
            env: { ...getEnvVars(), HOME: home, USERPROFILE: home, SPUR_SKIP_GLOBAL_CONFIG: '' },
            cwd: root,
            stdout: 'pipe',
            stderr: 'pipe',
        });
        return (async () => {
            const stdout = await new Response(proc.stdout).text();
            const code = await proc.exited;
            if (code !== 0) throw new Error(`subprocess failed (${code}): ${await new Response(proc.stderr).text()}`);
            return stdout;
        })();
    }

    function fakeHomeTree(): { home: string; globalPath: string; projectDir: string } {
        const home = mkdtempSync(join(tmpdir(), 'executor-update-home-'));
        const globalPath = join(home, '.config', 'spur', 'config.yaml');
        mkdirSync(join(globalPath, '..'), { recursive: true });
        writeFileSync(globalPath, GLOBAL_YAML);
        const projectDir = mkdtempSync(join(tmpdir(), 'executor-update-proj-'));
        mkdirSync(join(projectDir, '.spur'));
        writeFileSync(join(projectDir, '.spur', 'config.yaml'), PROJECT_YAML);
        return { home, globalPath, projectDir };
    }

    test('global-only executor is persisted in the global config; project file byte-identical', async () => {
        const tree = fakeHomeTree();
        try {
            const projectBefore = readFileSync(join(tree.projectDir, '.spur', 'config.yaml'));
            const out = await runInFakeHome(
                `
                const result = await setExecutorAvailability({
                    layer: 'global',
                    projectRoot: '${tree.projectDir}',
                    executor: 'gem',
                    disabled: { owner: 'quota', since: '2026-02-01T10:00:00.000Z', reason: 'agent.quota.exhausted gem' },
                });
                console.log(JSON.stringify(result));
            `,
                tree.home,
            );
            expect(JSON.parse(out.trim())).toEqual({ status: 'updated' });
            // B6 R4: the global rewrite keeps the pre-write bytes in a sibling backup.
            expect(readFileSync(`${tree.globalPath}.bak`, 'utf8')).toBe(GLOBAL_YAML);
            const parsed = parseYaml(readFileSync(tree.globalPath, 'utf8')) as {
                agent: { executors: Array<Record<string, unknown>> };
            };
            expect(parsed.agent.executors.find((entry) => entry.name === 'gem')?.disabled).toEqual({
                owner: 'quota',
                since: '2026-02-01T10:00:00.000Z',
                reason: 'agent.quota.exhausted gem',
            });
            // The global document model survives comments (yaml doc mutation, not reserialization).
            expect(readFileSync(tree.globalPath, 'utf8')).toContain('# global-only executor');
            // R2: the untouched project layer is byte-identical.
            expect(readFileSync(join(tree.projectDir, '.spur', 'config.yaml')).equals(projectBefore)).toBe(true);
            // Atomic commit: no temp leftover beside the global file.
            const tmpLeftovers = readdirSync(join(tree.globalPath, '..')).filter((name) => name.includes('.tmp-'));
            expect(tmpLeftovers).toEqual([]);
        } finally {
            rmSync(tree.home, { recursive: true, force: true });
            rmSync(tree.projectDir, { recursive: true, force: true });
        }
    });

    test('a project fragment wins over a global-only request when both layers declare the name', async () => {
        const tree = fakeHomeTree();
        try {
            const globalBefore = readFileSync(tree.globalPath);
            const out = await runInFakeHome(
                `
                const result = await setExecutorAvailability({
                    layer: 'global',
                    projectRoot: '${tree.projectDir}',
                    executor: 'alpha',
                    disabled: true,
                });
                console.log(JSON.stringify(result));
            `,
                tree.home,
            );
            expect(JSON.parse(out.trim())).toEqual({ status: 'updated' });
            const project = parseYaml(readFileSync(join(tree.projectDir, '.spur', 'config.yaml'), 'utf8')) as {
                agent: { executors: Array<{ name: string; disabled?: unknown }> };
            };
            expect(project.agent.executors.find((entry) => entry.name === 'alpha')?.disabled).toBe(true);
            // Global file untouched — the write landed in the declaring project layer.
            expect(readFileSync(tree.globalPath).equals(globalBefore)).toBe(true);
        } finally {
            rmSync(tree.home, { recursive: true, force: true });
            rmSync(tree.projectDir, { recursive: true, force: true });
        }
    });

    test('global write preserves file mode and the loader sees the change without restart (R3)', async () => {
        const tree = fakeHomeTree();
        try {
            chmodSync(tree.globalPath, 0o600);
            const out = await runInFakeHome(
                `
                // Prime the loader cache with the pre-write effective config.
                await loadSpurConfig('${tree.projectDir}');
                const before = (await loadSpurConfig('${tree.projectDir}')).agent?.executors?.find((e) => e.name === 'gem')?.disabled ?? null;
                const result = await setExecutorAvailability({
                    layer: 'global',
                    projectRoot: '${tree.projectDir}',
                    executor: 'gem',
                    disabled: { owner: 'quota', since: '2026-02-01T12:00:00.000Z', reason: 'agent.quota.exhausted gem' },
                });
                const after = (await loadSpurConfig('${tree.projectDir}')).agent?.executors?.find((e) => e.name === 'gem')?.disabled ?? null;
                console.log(JSON.stringify({ result, before, after, mode: (await import('node:fs')).statSync('${tree.globalPath}').mode & 0o777 }));
            `,
                tree.home,
            );
            const parsed = JSON.parse(out.trim()) as { result: unknown; before: unknown; after: unknown; mode: number };
            expect(parsed.result).toEqual({ status: 'updated' });
            expect(parsed.before).toBe(false); // schema default for the absent flag
            expect(parsed.after).toEqual({
                owner: 'quota',
                since: '2026-02-01T12:00:00.000Z',
                reason: 'agent.quota.exhausted gem',
            }); // cache invalidation fired — no restart
            expect(parsed.mode).toBe(0o600); // mode preserved through the atomic rename
        } finally {
            rmSync(tree.home, { recursive: true, force: true });
            rmSync(tree.projectDir, { recursive: true, force: true });
        }
    });
});

describe('setExecutorAvailability never touches agent.routing (1736 R6)', () => {
    test('a quota disable and its recovery leave the routing policy unchanged', async () => {
        const root = mkdtempSync(join(tmpdir(), 'spur-routing-avail-'));
        try {
            mkdirSync(join(root, '.spur'), { recursive: true });
            const path = join(root, '.spur', 'config.yaml');
            writeFileSync(
                path,
                `agent:
  routing:
    implement: { normal: capable-2 }
    quota: { max_climbs: 7 }
  executors:
    - name: alpha
      agent: omp
`,
            );
            const before = await loadSpurConfig(root);
            expect(before.agent?.routing?.implement.normal).toBe('capable-2');
            expect(before.agent?.routing?.quota.max_climbs).toBe(7);

            expect(
                await setExecutorAvailability({
                    layer: 'project',
                    projectRoot: root,
                    executor: 'alpha',
                    disabled: {
                        owner: 'quota',
                        since: '2026-12-28T00:00:00.000Z',
                        reason: 'agent.quota.exhausted alpha',
                    },
                }),
            ).toEqual({ status: 'updated' });
            const disabled = await loadSpurConfig(root);
            expect(disabled.agent?.routing).toEqual(before.agent?.routing);
            expect(readFileSync(path, 'utf8')).toContain('routing:');

            expect(
                await setExecutorAvailability({
                    layer: 'project',
                    projectRoot: root,
                    executor: 'alpha',
                    disabled: false,
                }),
            ).toEqual({ status: 'updated' });
            const recovered = await loadSpurConfig(root);
            expect(recovered.agent?.routing).toEqual(before.agent?.routing);
            expect(recovered.agent?.executors?.find((e) => e.name === 'alpha')?.disabled).toBe(false);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe('1740 resets_at on quota disables', () => {
    test('a quota disable writes resets_at and a recovery clears it', async () => {
        const path = writeProject(PROJECT_YAML);
        await setExecutorAvailability({
            layer: 'project',
            projectRoot: root,
            executor: 'alpha',
            disabled: {
                owner: 'quota',
                since: '2026-12-28T12:00:00.000Z',
                reason: 'agent.quota.exhausted alpha',
                resets_at: '2026-12-28T12:30:00.000Z',
            },
        });
        const during = await loadSpurConfig(root);
        expect(during.agent?.executors?.find((e) => e.name === 'alpha')?.disabled).toEqual({
            owner: 'quota',
            since: '2026-12-28T12:00:00.000Z',
            reason: 'agent.quota.exhausted alpha',
            resets_at: '2026-12-28T12:30:00.000Z',
        });
        expect(readFileSync(path, 'utf8')).toContain('resets_at:');
        await setExecutorAvailability({ layer: 'project', projectRoot: root, executor: 'alpha', disabled: false });
        const after = await loadSpurConfig(root);
        expect(after.agent?.executors?.find((e) => e.name === 'alpha')?.disabled).toBe(false);

        await expect(
            setExecutorAvailability({
                layer: 'project',
                projectRoot: root,
                executor: 'alpha',
                disabled: {
                    owner: 'quota',
                    since: '2026-12-28T12:00:00.000Z',
                    reason: 'x',
                    resets_at: 'not-a-timestamp',
                },
            }),
        ).rejects.toThrow(/resets_at must be an RFC 3339/);
    });
});

/**
 * Failure list for the shared config writers. Each row must leave the user's file as it was found:
 * the target is absent, is a symlink, is not YAML, is edited by someone else mid-update, or cannot
 * be committed; the lock is unreadable, vanishes, or is reclaimed on the last allowed attempt.
 */
describe('config writers refuse instead of guessing', () => {
    const commitAll = { commit: true, result: 'written' };

    test('transactConfigDocument rejects a missing, symlinked or malformed file', async () => {
        const path = join(root, '.spur', 'config.yaml');
        await expect(transactConfigDocument(path, () => commitAll)).rejects.toMatchObject({ code: 'INVALID_CONFIG' });
        expect(existsSync(path)).toBe(false);

        const real = join(root, 'real.yaml');
        writeFileSync(real, PROJECT_YAML);
        symlinkSync(real, path);
        await expect(transactConfigDocument(path, () => commitAll)).rejects.toThrow(/symlink/);
        unlinkSync(path);

        writeProject('agent: [unclosed');
        await expect(transactConfigDocument(path, () => commitAll)).rejects.toThrow(/not valid YAML/);
        expect(readFileSync(path, 'utf8')).toBe('agent: [unclosed');
    });

    test('an edit made while the update is prepared wins, for both writers', async () => {
        const path = writeProject(PROJECT_YAML);
        const edited = `${PROJECT_YAML}# edited elsewhere\n`;
        await expect(
            transactConfigDocument(path, () => {
                writeFileSync(path, edited);
                return commitAll;
            }),
        ).rejects.toMatchObject({ code: 'CONFIG_CONFLICT' });
        expect(readFileSync(path, 'utf8')).toBe(edited);

        await expect(
            updateConfigDocument(path, (doc) => {
                writeFileSync(path, PROJECT_YAML);
                return { entry: doc.contents as never, key: 'added', value: 1 };
            }),
        ).rejects.toMatchObject({ code: 'CONFIG_CONFLICT' });
        expect(readFileSync(path, 'utf8')).toBe(PROJECT_YAML);
    });

    test('a failed backup aborts the commit and leaves no temp file', async () => {
        const path = writeProject(PROJECT_YAML);
        mkdirSync(`${path}.bak`); // the backup path cannot be written
        await expect(transactConfigDocument(path, () => commitAll)).rejects.toMatchObject({
            code: 'CONFIG_WRITE_FAILED',
        });
        expect(readFileSync(path, 'utf8')).toBe(PROJECT_YAML);
        expect(readdirSync(join(root, '.spur')).sort()).toEqual(['config.yaml', 'config.yaml.bak']);
    });

    test('a lock that vanishes during the update does not fail it', async () => {
        const path = writeProject(PROJECT_YAML);
        const result = await transactConfigDocument(path, () => {
            unlinkSync(`${path}.lock`);
            return { commit: false, result: 'done' };
        });
        expect(result).toBe('done');
    });

    test('an unreadable lock is waited out, and a dead one on the last attempt still rejects', async () => {
        const path = writeProject(PROJECT_YAML);
        try {
            setExecutorLockRetryForTests({ delayMs: 1, maxAttempts: 2 });
            mkdirSync(`${path}.lock`); // exists, but its owner cannot be read
            await expect(transactConfigDocument(path, () => commitAll)).rejects.toThrow(/held by a live process/);
            rmSync(`${path}.lock`, { recursive: true });

            setExecutorLockRetryForTests({ delayMs: 1, maxAttempts: 1 });
            writeFileSync(`${path}.lock`, '999999999');
            await expect(transactConfigDocument(path, () => commitAll)).rejects.toThrow(/could not acquire/);
            expect(readFileSync(path, 'utf8')).toBe(PROJECT_YAML);
        } finally {
            setExecutorLockRetryForTests(undefined);
        }
    });

    test('merge keys in an executor entry are refused', async () => {
        const yaml = [
            'base: &base',
            '  agent: omp',
            'agent:',
            '  executors:',
            '    - <<: *base',
            '      name: alpha',
            '',
        ].join('\n');
        const path = writeProject(yaml);
        await expect(
            setExecutorAvailability({ layer: 'project', projectRoot: root, executor: 'alpha', disabled: true }),
        ).rejects.toThrow(/merge keys/);
        expect(readFileSync(path, 'utf8')).toBe(yaml);
    });

    test('no config layer at all is a no-op, and an absent file declares nothing', async () => {
        expect(
            await setExecutorAvailability({ layer: 'global', projectRoot: root, executor: 'alpha', disabled: true }),
        ).toEqual({ status: 'unchanged', reason: 'missing-file' });
        expect(await getDeclaredExecutorNames(join(root, 'absent.yaml'))).toEqual(new Set());
    });
});
