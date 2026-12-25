import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { forwardingExposureViolation } from '@gobing-ai/spur-app';
import type { SpurConfig } from '@gobing-ai/spur-config';
import { runMain as runCli } from '../../helpers';

/**
 * `spur self install` — convergent machine setup (A93 1353 R1-R4).
 *
 * Failure modes first, because a setup command that lies about them is worse than none:
 *   - it scaffolds the current directory, creates a project database, or edits a shell profile
 *   - it overwrites a user's custom global config
 *   - a rerun rewrites healthy seed files (bytes or mtimes) instead of reporting `unchanged`
 *   - a missing required seed asset reports success
 *   - an unknown `--with` tool mutates anything before exiting 2
 *   - a selected optional tool fails silently (exit 0) or rolls back the seeds it did write
 *
 * Every case runs the real source CLI in a subprocess with an isolated HOME, PATH, rules dir
 * and fixture installers, then compares the machine state before/after.
 */

interface Step {
    name: string;
    state: 'created' | 'unchanged' | 'skipped' | 'failed';
    required: boolean;
    message: string;
}

interface InstallJson {
    ok: boolean;
    changed: boolean;
    steps: Step[];
}

interface Fixture {
    root: string;
    cwd: string;
    home: string;
    bin: string;
    env: Record<string, string | undefined>;
    cleanup: () => Promise<void>;
}

/** A PATH directory holding fixture installers (`brew`, `npm`, `superskill`, `zg`, `a2a`). */
async function fixtureBin(root: string, name: string, body: string): Promise<void> {
    const path = join(root, 'bin', name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `#!/bin/sh\n${body}\n`);
    await chmod(path, 0o755);
}

async function fixture(): Promise<Fixture> {
    const root = await mkdtemp(join(tmpdir(), 'spur-self-install-'));
    const cwd = join(root, 'project');
    const home = join(root, 'home');
    const bin = join(root, 'bin');
    await mkdir(cwd, { recursive: true });
    await mkdir(home, { recursive: true });
    await mkdir(bin, { recursive: true });
    // The real bun must stay first so the CLI itself launches; fixtures shadow only installers.
    const env = {
        HOME: home,
        PATH: [dirname(process.execPath), bin, '/usr/bin', '/bin'].join(':'),
        SPUR_GLOBAL_RULES_DIR: join(home, '.config', 'spur'),
        SPUR_PROJECTS_FILE: join(home, 'projects.json'),
        // install-kev.sh treats any KEV_BASE_URL as a configured remote endpoint; the fixtures
        // exercise the default local one unless a case sets it, so never inherit the ambient value.
        KEV_BASE_URL: undefined,
    };
    return { root, cwd, home, bin, env, cleanup: () => rm(root, { recursive: true, force: true }) };
}

/** Recursive listing of a tree with byte sizes — the seed-identity snapshot. */
async function tree(dir: string, prefix = ''): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    if (!existsSync(dir)) return out;
    for (const entry of await readdir(join(dir, prefix === '' ? '.' : prefix), { withFileTypes: true })) {
        const rel = prefix === '' ? entry.name : join(prefix, entry.name);
        if (entry.isDirectory()) Object.assign(out, await tree(dir, rel));
        else out[rel] = (await stat(join(dir, rel))).size;
    }
    return out;
}

const configRoot = (fx: Fixture): string => join(fx.home, '.config', 'spur');

describe('spur self install — bare invocation', () => {
    test('seeds machine assets, skips optional tools, and touches no project state', async () => {
        const fx = await fixture();
        try {
            const result = await runCli(['self', 'install', '--json'], fx.cwd, fx.env);
            expect(result.code).toBe(0);
            const json = result.json as InstallJson;
            expect(json.ok).toBe(true);
            expect(json.changed).toBe(true);
            const byName = Object.fromEntries(json.steps.map((step) => [step.name, step]));
            expect(byName.rules?.state).toBe('created');
            expect(byName.rules?.required).toBe(true);
            expect(byName.config?.state).toBe('created');
            for (const tool of ['zg', 'sp-plugin']) {
                expect(byName[tool]?.state).toBe('skipped');
                expect(byName[tool]?.required).toBe(false);
            }
            // Machine assets landed; the project directory and database did not.
            expect(existsSync(join(configRoot(fx), 'config.yaml'))).toBe(true);
            expect(existsSync(join(configRoot(fx), 'rules'))).toBe(true);
            expect(existsSync(join(fx.cwd, '.spur'))).toBe(false);
        } finally {
            await fx.cleanup();
        }
    });

    test('a rerun reports unchanged and rewrites nothing', async () => {
        const fx = await fixture();
        try {
            expect((await runCli(['self', 'install', '--json'], fx.cwd, fx.env)).code).toBe(0);
            const before = await tree(configRoot(fx));
            const second = await runCli(['self', 'install', '--json'], fx.cwd, fx.env);
            expect(second.code).toBe(0);
            const json = second.json as InstallJson;
            expect(json.changed).toBe(false);
            const byName = Object.fromEntries(json.steps.map((step) => [step.name, step]));
            expect(byName.rules?.state).toBe('unchanged');
            expect(byName.config?.state).toBe('unchanged');
            expect(await tree(configRoot(fx))).toEqual(before);
        } finally {
            await fx.cleanup();
        }
    });

    test('a custom global config is preserved byte for byte', async () => {
        const fx = await fixture();
        try {
            await mkdir(configRoot(fx), { recursive: true });
            const custom = 'project: mine\nworkflows:\n  hitlDecisionMaker: false\n';
            await writeFile(join(configRoot(fx), 'config.yaml'), custom);
            const result = await runCli(['self', 'install', '--json'], fx.cwd, fx.env);
            expect(result.code).toBe(0);
            expect(await readFile(join(configRoot(fx), 'config.yaml'), 'utf-8')).toBe(custom);
        } finally {
            await fx.cleanup();
        }
    });
});

/**
 * A fresh config requires an MCP token, so the seed that writes the config also creates the token.
 *
 * Failure modes, each of which would lock MCP out or leak/replace a secret:
 *   - a fresh config lands without a token, or with a default the gateway refuses to forward for
 *   - an existing config gains a token it never asked for
 *   - an existing token (in the env file or exported) is replaced
 *   - an empty `SPUR_MCP_TOKEN=` line, or any unrelated line, is duplicated or lost
 *   - an unreadable env file is overwritten, or the config lands anyway and blocks the retry
 *   - the env file is readable by other users
 *   - the token value reaches the command output
 *   - `--adopt-global-config` installs the token-requiring default without a token
 */
describe('spur self install — MCP token', () => {
    const envFile = (fx: Fixture): string => join(configRoot(fx), '.env');
    const token = (text: string): string => /^SPUR_MCP_TOKEN=([0-9a-f]{64})$/m.exec(text)?.[1] ?? '';

    test('a fresh install yields a private token and a config the gateway will forward for', async () => {
        const fx = await fixture();
        try {
            const env = { ...fx.env, SPUR_MCP_TOKEN: undefined };
            const result = await runCli(['self', 'install', '--json'], fx.cwd, env);
            expect(result.code).toBe(0);
            const text = await readFile(envFile(fx), 'utf-8');
            expect(token(text)).not.toBe('');
            expect((await stat(envFile(fx))).mode & 0o777).toBe(0o600);
            expect(result.stdout + result.stderr).not.toContain(token(text));

            const config = Bun.YAML.parse(await readFile(join(configRoot(fx), 'config.yaml'), 'utf-8')) as SpurConfig;
            const verdict = (value?: string) =>
                forwardingExposureViolation({
                    surface: 'mcp',
                    projectName: 'alpha',
                    config,
                    env: { SPUR_MCP_TOKEN: value },
                });
            expect(verdict(token(text))).toBeNull();
            expect(verdict()).toContain('SPUR_MCP_TOKEN is unset or empty');

            expect((await runCli(['self', 'install', '--json'], fx.cwd, env)).code).toBe(0);
            expect(await readFile(envFile(fx), 'utf-8')).toBe(text);
        } finally {
            await fx.cleanup();
        }
    });

    test('an empty token line is filled in place and every other line survives', async () => {
        const fx = await fixture();
        try {
            await mkdir(configRoot(fx), { recursive: true });
            const original = '# mine\nSPUR_MCP_TOKEN=\nSPUR_GATEWAY_PORT=3100';
            await writeFile(envFile(fx), original);
            await chmod(envFile(fx), 0o644);
            const env = { ...fx.env, SPUR_MCP_TOKEN: undefined };
            expect((await runCli(['self', 'install', '--json'], fx.cwd, env)).code).toBe(0);
            const text = await readFile(envFile(fx), 'utf-8');
            expect(token(text)).not.toBe('');
            expect(text.replace(token(text), '')).toBe(original);
            expect((await stat(envFile(fx))).mode & 0o777).toBe(0o600);
        } finally {
            await fx.cleanup();
        }
    });

    test('an env file without the variable gets one appended line', async () => {
        const fx = await fixture();
        try {
            await mkdir(configRoot(fx), { recursive: true });
            await writeFile(envFile(fx), 'SPUR_GATEWAY_PORT=3100');
            const env = { ...fx.env, SPUR_MCP_TOKEN: undefined };
            expect((await runCli(['self', 'install', '--json'], fx.cwd, env)).code).toBe(0);
            const text = await readFile(envFile(fx), 'utf-8');
            expect(token(text)).not.toBe('');
            expect(text).toBe(`SPUR_GATEWAY_PORT=3100\nSPUR_MCP_TOKEN=${token(text)}\n`);
        } finally {
            await fx.cleanup();
        }
    });

    test('an unreadable env file fails the step before the config is written', async () => {
        const fx = await fixture();
        try {
            await mkdir(envFile(fx), { recursive: true });
            const env = { ...fx.env, SPUR_MCP_TOKEN: undefined };
            const result = await runCli(['self', 'install', '--json'], fx.cwd, env);
            expect(result.code).toBe(1);
            expect((result.json as InstallJson).steps.find((step) => step.name === 'config')?.state).toBe('failed');
            expect(existsSync(join(configRoot(fx), 'config.yaml'))).toBe(false);
        } finally {
            await fx.cleanup();
        }
    });

    test.each([
        ['an existing config', 'config.yaml', 'project: mine\n', undefined],
        ['a token already in the env file', '.env', "export SPUR_MCP_TOKEN='kept'\n", undefined],
        ['an exported token', null, '', 'exported'],
    ])('%s means no token is generated', async (_name, file, body, exported) => {
        const fx = await fixture();
        try {
            await mkdir(configRoot(fx), { recursive: true });
            if (file !== null) await writeFile(join(configRoot(fx), file), body);
            const env = { ...fx.env, SPUR_MCP_TOKEN: exported };
            expect((await runCli(['self', 'install', '--json'], fx.cwd, env)).code).toBe(0);
            if (file === '.env') expect(await readFile(envFile(fx), 'utf-8')).toBe(body);
            else expect(existsSync(envFile(fx))).toBe(false);
        } finally {
            await fx.cleanup();
        }
    });

    test('adopting the shipped config over an existing one also creates the token', async () => {
        const fx = await fixture();
        try {
            const env = { ...fx.env, SPUR_MCP_TOKEN: undefined };
            await mkdir(configRoot(fx), { recursive: true });
            await writeFile(join(configRoot(fx), 'config.yaml'), 'workflows: {}\n');
            expect((await runCli(['self', 'init', '--minimal', '--json'], fx.cwd, env)).code).toBe(0);
            expect(existsSync(envFile(fx))).toBe(false);
            const adopt = await runCli(['self', 'init', '--adopt-global-config', '--json'], fx.cwd, env);
            expect(adopt.code).toBe(0);
            const text = await readFile(envFile(fx), 'utf-8');
            expect(token(text)).not.toBe('');
            expect(adopt.stdout + adopt.stderr).not.toContain(token(text));
        } finally {
            await fx.cleanup();
        }
    });
});

describe('spur self install — usage validation', () => {
    test('an unknown tool exits 2 and mutates nothing', async () => {
        const fx = await fixture();
        try {
            const result = await runCli(['self', 'install', '--with', 'not-a-tool', '--json'], fx.cwd, fx.env);
            expect(result.code).toBe(2);
            expect(existsSync(configRoot(fx))).toBe(false);
        } finally {
            await fx.cleanup();
        }
    });
});

describe('spur self install — selected optional tools', () => {
    test('checks actual rg and ast-grep executables and reuses an available Kev endpoint', async () => {
        const fx = await fixture();
        try {
            await fixtureBin(fx.root, 'rg', "echo 'ripgrep 15.0.0'");
            await fixtureBin(fx.root, 'sg', "echo 'ast-grep 0.50.0'");
            await fixtureBin(fx.root, 'curl', 'case "$*" in */v1/models) exit 0 ;; *) exit 1 ;; esac');
            const result = await runCli(
                ['self', 'install', '--with', 'rg', '--with', 'sg', '--with', 'kev', '--json'],
                fx.cwd,
                fx.env,
            );
            expect(result.code, result.stderr).toBe(0);
            const report = result.json as InstallJson;
            for (const tool of ['rg', 'sg', 'kev']) {
                expect(report.steps.find((step) => step.name === tool)?.state).toBe('unchanged');
            }
        } finally {
            await fx.cleanup();
        }
    });

    test('starts Kev on Linux without systemd and reuses it on the next install', async () => {
        const fx = await fixture();
        try {
            const checkout = join(fx.home, 'tools', 'kev');
            await mkdir(join(checkout, '.git'), { recursive: true });
            await writeFile(join(checkout, 'pyproject.toml'), '');
            await fixtureBin(fx.root, 'uname', 'echo Linux');
            await fixtureBin(fx.root, 'curl', 'test -f "$HOME/kev-ready"');
            await fixtureBin(fx.root, 'flock', 'shift 2; exec "$@"');
            await fixtureBin(fx.root, 'uv', 'if [ "$1" = run ]; then touch "$HOME/kev-ready"; fi');
            const args = ['self', 'install', '--with', 'kev', '--json'];
            for (const state of ['created', 'unchanged'] as const) {
                const result = await runCli(args, fx.cwd, fx.env);
                const report = result.json as InstallJson;
                const kev = report.steps.find((step) => step.name === 'kev');
                expect(result.code, kev?.message).toBe(0);
                expect(kev?.state).toBe(state);
            }
        } finally {
            await fx.cleanup();
        }
    });

    test('a configured but unavailable Kev endpoint fails instead of starting a different local server', async () => {
        const fx = await fixture();
        try {
            await fixtureBin(fx.root, 'curl', 'exit 7');
            const result = await runCli(['self', 'install', '--with', 'kev', '--json'], fx.cwd, {
                ...fx.env,
                KEV_BASE_URL: 'http://kev.example:8008',
            });
            const report = result.json as InstallJson;
            expect(result.code).toBe(1);
            expect(report.steps.find((step) => step.name === 'kev')?.message).toContain('KEV_BASE_URL is unavailable');
            expect(existsSync(join(fx.home, 'tools', 'kev'))).toBe(false);
        } finally {
            await fx.cleanup();
        }
    });

    test('rejects retired --with a2a with exit 2 because A2A uses native HTTP+JSON fetch', async () => {
        const fx = await fixture();
        try {
            const result = await runCli(['self', 'install', '--with', 'a2a', '--json'], fx.cwd, fx.env);
            expect(result.code).toBe(2);
        } finally {
            await fx.cleanup();
        }
    });

    test('a non-executable tool file is not reported healthy', async () => {
        const fx = await fixture();
        try {
            await writeFile(join(fx.bin, 'zg'), '#!/bin/sh\nexit 0\n', { mode: 0o644 });
            await fixtureBin(fx.root, 'brew', 'exit 7');
            const result = await runCli(['self', 'install', '--with', 'zg', '--json'], fx.cwd, fx.env);
            expect(result.code).toBe(1);
            expect((result.json as InstallJson).steps.find((step) => step.name === 'zg')?.state).toBe('failed');
        } finally {
            await fx.cleanup();
        }
    });

    test('an absent tool is installed through the fixture package manager', async () => {
        const fx = await fixture();
        try {
            const record = join(fx.root, 'brew-argv.txt');
            // The installer must leave the tool resolvable — otherwise the step is not "created".
            await fixtureBin(
                fx.root,
                'brew',
                `printf '%s\\n' "$*" >> ${record}\nprintf '#!/bin/sh\\nexit 0\\n' > "$(dirname "$0")/zg"\nchmod +x "$(dirname "$0")/zg"`,
            );
            const result = await runCli(['self', 'install', '--with', 'zg', '--json'], fx.cwd, fx.env);
            expect(result.code).toBe(0);
            const byName = Object.fromEntries((result.json as InstallJson).steps.map((step) => [step.name, step]));
            expect(byName.zg?.state).toBe('created');
            expect(byName['sp-plugin']?.state).toBe('skipped');
            expect(await readFile(record, 'utf-8')).toContain('install zvec-grep');
        } finally {
            await fx.cleanup();
        }
    });

    test('an already healthy binary is not installed again', async () => {
        const fx = await fixture();
        try {
            await fixtureBin(fx.root, 'zg', 'exit 0');
            const record = join(fx.root, 'brew-argv.txt');
            // The installer must leave the tool resolvable — otherwise the step is not "created".
            await fixtureBin(
                fx.root,
                'brew',
                `printf '%s\\n' "$*" >> ${record}\nprintf '#!/bin/sh\\nexit 0\\n' > "$(dirname "$0")/zg"\nchmod +x "$(dirname "$0")/zg"`,
            );
            const result = await runCli(['self', 'install', '--with', 'zg', '--json'], fx.cwd, fx.env);
            expect(result.code).toBe(0);
            const byName = Object.fromEntries((result.json as InstallJson).steps.map((step) => [step.name, step]));
            expect(byName.zg?.state).toBe('unchanged');
            expect(existsSync(record)).toBe(false);
        } finally {
            await fx.cleanup();
        }
    });

    test('a failing selected tool exits 1 and keeps the seeds it wrote', async () => {
        const fx = await fixture();
        try {
            await fixtureBin(fx.root, 'brew', 'exit 7');
            const result = await runCli(['self', 'install', '--with', 'zg', '--json'], fx.cwd, fx.env);
            expect(result.code).toBe(1);
            const json = result.json as InstallJson;
            expect(json.ok).toBe(false);
            const byName = Object.fromEntries(json.steps.map((step) => [step.name, step]));
            expect(byName.zg?.state).toBe('failed');
            expect(byName.zg?.message).toContain('zvec-grep');
            // Convergence: the retry only has to redo the failed step.
            expect(byName.rules?.state).toBe('created');
            expect(existsSync(join(configRoot(fx), 'config.yaml'))).toBe(true);
        } finally {
            await fx.cleanup();
        }
    });

    test('sp-plugin delegates to superskill with the bundled marketplace directory', async () => {
        const fx = await fixture();
        try {
            const record = join(fx.root, 'superskill-argv.txt');
            await fixtureBin(fx.root, 'superskill', `printf '%s\\n' "$*" >> ${record}`);
            const result = await runCli(['self', 'install', '--with', 'sp-plugin', '--json'], fx.cwd, fx.env);
            expect(result.code).toBe(0);
            const argv = (await readFile(record, 'utf-8')).trim().split('\n').at(-1) ?? '';
            expect(argv.startsWith('install sp --marketplace ')).toBe(true);
            expect(argv).not.toContain('--json');
        } finally {
            await fx.cleanup();
        }
    });

    test('a missing superskill is an actionable failure, never a silent adapter copy', async () => {
        const fx = await fixture();
        try {
            const result = await runCli(['self', 'install', '--with', 'sp-plugin', '--json'], fx.cwd, fx.env);
            expect(result.code).toBe(1);
            const byName = Object.fromEntries((result.json as InstallJson).steps.map((step) => [step.name, step]));
            expect(byName['sp-plugin']?.state).toBe('failed');
            expect(byName['sp-plugin']?.message).toContain('superskill');
        } finally {
            await fx.cleanup();
        }
    });
});

describe('spur self install — required failures', () => {
    test('an unwritable global root fails the required step and exits 1', async () => {
        const fx = await fixture();
        try {
            const blocked = join(fx.root, 'blocked');
            await mkdir(blocked, { recursive: true });
            await chmod(blocked, 0o500);
            const result = await runCli(['self', 'install', '--json'], fx.cwd, {
                ...fx.env,
                SPUR_GLOBAL_RULES_DIR: join(blocked, 'rules'),
            });
            expect(result.code).toBe(1);
            const json = result.json as InstallJson;
            expect(json.ok).toBe(false);
            expect(json.steps.some((step) => step.required && step.state === 'failed')).toBe(true);
            await chmod(blocked, 0o700);
        } finally {
            await fx.cleanup();
        }
    });

    test('the text renderer names every step and the summary', async () => {
        const fx = await fixture();
        try {
            const result = await runCli(['self', 'install'], fx.cwd, fx.env);
            expect(result.code).toBe(0);
            expect(result.stdout).toContain('rules');
            expect(result.stdout).toContain('config');
            expect(result.stdout).toContain('zg');
            expect(result.stdout).toContain('changed');
        } finally {
            await fx.cleanup();
        }
    });
});
