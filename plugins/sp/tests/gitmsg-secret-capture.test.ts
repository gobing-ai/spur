import { afterAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '../lib/env';

const REPO_ROOT = join(import.meta.dir, '..', '..', '..');
const CLI_ENTRY = join(REPO_ROOT, 'apps', 'cli', 'src', 'index.ts');

const operations = readFileSync(join(import.meta.dir, '../skills/spur-dev/references/dev-operations.md'), 'utf8');
const gitmsg = operations.split('### 9. gitmsg')[1];
const block = gitmsg?.match(/```bash\n([\s\S]*?)\n\s*```/)?.[1]?.replace(/^ {5}/gm, '');

const tempDirs: string[] = [];
afterAll(() => {
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

function requireBlock(): string {
    if (!block) throw new Error('Missing gitmsg gather block');
    return block;
}

function gitResult(cwd: string, ...args: string[]) {
    return Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
}

function gitMust(cwd: string, ...args: string[]): string {
    const result = gitResult(cwd, ...args);
    expect(result.exitCode, `git ${args.join(' ')}: ${result.stderr.toString()}`).toBe(0);
    return result.stdout.toString();
}

function initRepo(prefix: string, initialCommit = true): string {
    const cwd = tempDir(prefix);
    gitMust(cwd, 'init', '-q');
    gitMust(cwd, 'config', 'user.name', 'Spur test');
    gitMust(cwd, 'config', 'user.email', 'test@spur.local');
    if (initialCommit) gitMust(cwd, 'commit', '-qm', 'chore: initialize fixture', '--allow-empty');
    return cwd;
}

function writeShim(dir: string, body: string): void {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'spur'), body, { mode: 0o755 });
}

const shimDir = tempDir('spur-gitmsg-shim-');
writeShim(shimDir, `#!/bin/sh\nexec "${process.execPath}" "${CLI_ENTRY}" "$@"\n`);

const noSpurDir = tempDir('spur-gitmsg-nospur-');
const noJqDir = tempDir('spur-gitmsg-nojq-');
const CAPTURE_TOOLS = [
    'awk',
    'bash',
    'cat',
    'comm',
    'cut',
    'find',
    'git',
    'grep',
    'head',
    'mkdir',
    'mktemp',
    'sed',
    'sort',
    'tr',
    'wc',
] as const;
for (const tool of CAPTURE_TOOLS) {
    const resolved = Bun.which(tool);
    if (!resolved) throw new Error(`missing required test tool: ${tool}`);
    symlinkSync(resolved, join(noSpurDir, tool));
    symlinkSync(resolved, join(noJqDir, tool));
}
const jqResolved = Bun.which('jq');
if (!jqResolved) throw new Error('missing required test tool: jq');
symlinkSync(jqResolved, join(noSpurDir, 'jq'));
writeShim(noJqDir, `#!/bin/sh\nexec "${process.execPath}" "${CLI_ENTRY}" "$@"\n`);

function envWithPath(pathDir: string, replacePath = false): Record<string, string> {
    const env: Record<string, string | undefined> = {
        ...getEnvVars(),
        SPUR_SKIP_GLOBAL_CONFIG: 'true',
    };
    if (replacePath) env.PATH = pathDir;
    else env.PATH = `${pathDir}:${env.PATH ?? ''}`;
    return env as Record<string, string>;
}

function captureEnv(): Record<string, string> {
    return envWithPath(shimDir);
}

function missingSpurEnv(): Record<string, string> {
    return envWithPath(noSpurDir, true);
}

function missingJqEnv(): Record<string, string> {
    return envWithPath(noJqDir, true);
}

function runCapture(
    script: string,
    cwd: string,
    env: Record<string, string> = captureEnv(),
): { exitCode: number; stdout: string; stderr: string } {
    const result = Bun.spawnSync(['bash', '-c', script], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

const tokenPrefix = ['gh', 'p_'].join('');
const providerToken = (): string => `${tokenPrefix}${'a'.repeat(36)}`;
const privateKeyLine = (): string => ['BEGIN', 'RSA', 'PRIVATE', 'KEY'].join(' ');
const assignedCredentialLine = (): string => `${['pass', 'word'].join('')}="${'q'.repeat(12)}"`;
const randomValue = (): string => ['a7', 'c2', 'e9', 'g4', 'i1', 'k5'].join('');
const wordPassphrase = (): string =>
    `${['pass', 'word'].join('')}="${['correct', 'horse', 'battery', 'staple'].join('-')}"`;
const placeholderValue = (): string => `${['API', 'KEY'].join('_')}: "${['test', 'key', 'not', 'real'].join('-')}"`;
const shortValue = (): string => `${['SEC', 'RET'].join('')}="${'short'}"`;

test('the change-set-secrets preset owns the rule and standing presets exclude it', () => {
    const cwd = initRepo('spur-changeset-rule-');
    const runCli = (args: string[]) =>
        Bun.spawnSync([process.execPath, CLI_ENTRY, ...args], {
            cwd,
            env: captureEnv(),
            stdout: 'pipe',
            stderr: 'pipe',
        });
    const validate = runCli(['rule', 'validate', '--preset', 'change-set-secrets', '--json']);
    expect(validate.exitCode, validate.stderr.toString()).toBe(0);
    const validated = JSON.parse(validate.stdout.toString()) as {
        valid: boolean;
        ruleCount: number;
        rules: string[];
    };
    expect(validated.valid).toBe(true);
    expect(validated.ruleCount).toBe(1);
    expect(validated.rules).toContain('change-set-secrets');

    for (const preset of ['recommended-pre-check', 'recommended-post-check', 'strict-check']) {
        const listed = runCli(['rule', 'list', '--preset', preset, '--json']);
        expect(listed.exitCode, `${preset}: ${listed.stderr.toString()}`).toBe(0);
        const parsed = JSON.parse(listed.stdout.toString()) as { rules: Array<{ id: string }> };
        expect(
            parsed.rules.map((rule) => rule.id),
            `${preset} must not resolve the change-set rule`,
        ).not.toContain('change-set-secrets');
    }
});

test('gitmsg withholds the entire diff when the staged or untracked scope contains a secret', () => {
    const cwd = initRepo('spur-gitmsg-');
    const syntheticSecret = providerToken();
    const capture = (all: boolean) => {
        const script = requireBlock().replace('ALL=0 COMMIT=0', `ALL=${Number(all)} COMMIT=0`);
        return runCapture(script, cwd);
    };

    writeFileSync(join(cwd, 'safe.txt'), 'ordinary change\n');
    gitMust(cwd, 'add', 'safe.txt');
    const clean = capture(false);
    expect(clean.exitCode).toBe(0);
    expect(clean.stdout).toContain('ordinary change');

    writeFileSync(join(cwd, 'credential.txt'), `${syntheticSecret}\n`);
    const oid = gitMust(cwd, 'hash-object', 'credential.txt').trim();
    for (const all of [true, false]) {
        if (!all) gitMust(cwd, 'add', 'credential.txt');
        const output = capture(all);
        expect(output.exitCode).not.toBe(0);
        expect(output.stdout).not.toContain(syntheticSecret);
        expect(output.stderr).not.toContain(syntheticSecret);
        expect(output.stdout).toContain('STOP');
        expect(output.stdout).toContain('credential.txt');
        expect(output.stdout).not.toContain('ordinary change');
        if (all) expect(gitResult(cwd, 'cat-file', '-e', oid).exitCode).not.toBe(0);
    }
});

test('gitmsg detects each ported secret pattern in an added line without printing the token', () => {
    const cases = [
        { name: 'provider token', line: providerToken(), secret: providerToken() },
        { name: 'private key', line: privateKeyLine(), secret: privateKeyLine() },
        { name: 'assigned credential', line: assignedCredentialLine(), secret: assignedCredentialLine() },
    ];
    for (const fixture of cases) {
        const cwd = initRepo('spur-gitmsg-pattern-');
        writeFileSync(join(cwd, 'secret.txt'), `${fixture.line}\n`);
        gitMust(cwd, 'add', 'secret.txt');
        const script = requireBlock().replace('ALL=0 COMMIT=0', 'ALL=0 COMMIT=0');
        const output = runCapture(script, cwd);
        expect(output.exitCode, fixture.name).not.toBe(0);
        expect(output.stdout, fixture.name).toContain('STOP');
        expect(output.stdout, fixture.name).toContain('secret.txt: [redacted]');
        expect(output.stdout, fixture.name).not.toContain(fixture.secret);
        expect(output.stderr, fixture.name).not.toContain(fixture.secret);
    }
});

test('gitmsg reports secrets under uppercase and mixed-case credential keys', () => {
    const cases = [
        { name: 'uppercase key', line: `${['PASS', 'WORD'].join('')}="${randomValue()}"` },
        { name: 'mixed-case key', line: `${['api', 'Key'].join('')}: "${randomValue()}"` },
    ];
    for (const fixture of cases) {
        const cwd = initRepo('spur-gitmsg-anycase-');
        writeFileSync(join(cwd, 'secret.txt'), `${fixture.line}\n`);
        gitMust(cwd, 'add', 'secret.txt');
        const output = runCapture(requireBlock(), cwd);
        expect(output.exitCode, fixture.name).not.toBe(0);
        expect(output.stdout, fixture.name).toContain('STOP');
        expect(output.stdout, fixture.name).toContain('secret.txt: [redacted]');
        expect(output.stdout, fixture.name).not.toContain(fixture.line);
        expect(output.stderr, fixture.name).not.toContain(fixture.line);
    }
});

test('gitmsg reports a lowercase-key word-separated passphrase', () => {
    const cwd = initRepo('spur-gitmsg-passphrase-');
    const line = wordPassphrase();
    writeFileSync(join(cwd, 'secret.txt'), `${line}\n`);
    gitMust(cwd, 'add', 'secret.txt');
    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).not.toBe(0);
    expect(output.stdout).toContain('STOP');
    expect(output.stdout).toContain('secret.txt: [redacted]');
    expect(output.stdout).not.toContain(line);
    expect(output.stderr).not.toContain(line);
});

test('gitmsg does not stop on word-only placeholders or short values under uppercase keys', () => {
    const cases = [
        { name: 'word-only placeholder', line: placeholderValue() },
        { name: 'short value', line: shortValue() },
    ];
    for (const fixture of cases) {
        const cwd = initRepo('spur-gitmsg-anycase-clean-');
        writeFileSync(join(cwd, 'safe.txt'), `${fixture.line}\n`);
        gitMust(cwd, 'add', 'safe.txt');
        const output = runCapture(requireBlock(), cwd);
        expect(output.exitCode, fixture.name).toBe(0);
        expect(output.stdout, fixture.name).not.toContain('STOP');
        expect(output.stdout, fixture.name).toContain(fixture.line);
    }
});

test('gitmsg scans a removed line at column 0 that the diff sign used to hide', () => {
    const cwd = initRepo('spur-gitmsg-removed-', false);
    const syntheticSecret = providerToken();
    writeFileSync(join(cwd, 'removed.txt'), `${syntheticSecret}\n`);
    gitMust(cwd, 'add', 'removed.txt');
    gitMust(cwd, 'commit', '-qm', 'chore: seed removed fixture');
    writeFileSync(join(cwd, 'removed.txt'), 'clean replacement\n');
    gitMust(cwd, 'add', 'removed.txt');

    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).not.toBe(0);
    expect(output.stdout).toContain('STOP');
    expect(output.stdout).toContain('removed.txt: [redacted]');
    expect(output.stdout).not.toContain(syntheticSecret);
    expect(output.stderr).not.toContain(syntheticSecret);
});

test('gitmsg scans hunk-header context from the captured diff', () => {
    const cwd = initRepo('spur-gitmsg-hunk-', false);
    const syntheticSecret = providerToken();
    writeFileSync(join(cwd, 'function.c'), `function ${syntheticSecret}() {\n  old();\n}\n`);
    gitMust(cwd, 'add', 'function.c');
    gitMust(cwd, 'commit', '-qm', 'chore: seed hunk fixture');
    writeFileSync(join(cwd, 'function.c'), `function ${syntheticSecret}() {\n  new();\n}\n`);
    gitMust(cwd, 'add', 'function.c');

    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).not.toBe(0);
    expect(output.stdout).toContain('STOP');
    expect(output.stdout).toContain('function.c: [redacted]');
    expect(output.stdout).not.toContain(syntheticSecret);
    expect(output.stderr).not.toContain(syntheticSecret);
});

test('gitmsg scans changed file names including empty files and withholds the matching path', () => {
    const cwd = initRepo('spur-gitmsg-name-');
    const syntheticSecret = providerToken();
    writeFileSync(join(cwd, `${syntheticSecret}.txt`), '');
    gitMust(cwd, 'add', `${syntheticSecret}.txt`);

    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).not.toBe(0);
    expect(output.stdout).toContain('STOP');
    expect(output.stdout).not.toContain(syntheticSecret);
    expect(output.stdout).not.toContain('[redacted]');
    expect(output.stderr).not.toContain(syntheticSecret);
});

test('gitmsg treats an added line starting with "++ " as content, not a file header', () => {
    const cwd = initRepo('spur-gitmsg-plusplus-');
    const syntheticSecret = providerToken();
    writeFileSync(join(cwd, 'content.txt'), `++ ${syntheticSecret}\n`);
    gitMust(cwd, 'add', 'content.txt');

    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).not.toBe(0);
    expect(output.stdout).toContain('STOP');
    expect(output.stdout).toContain('content.txt: [redacted]');
    expect(output.stdout).not.toContain(syntheticSecret);
    expect(output.stderr).not.toContain(syntheticSecret);
});

test('gitmsg reports at most five redacted paths and never prints matched text or report JSON', () => {
    const cwd = initRepo('spur-gitmsg-five-');
    const syntheticSecret = providerToken();
    for (let index = 0; index < 6; index++) {
        writeFileSync(join(cwd, `secret-${index}.txt`), `${syntheticSecret}\n`);
        gitMust(cwd, 'add', `secret-${index}.txt`);
    }

    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).not.toBe(0);
    expect(output.stdout).toContain('STOP');
    expect(output.stdout).not.toContain(syntheticSecret);
    expect(output.stdout).not.toContain('potential secret');
    expect(output.stdout).not.toContain('"findings"');
    expect(output.stderr).not.toContain(syntheticSecret);
    const redacted = output.stdout.split('\n').filter((line) => line.endsWith(': [redacted]'));
    expect(redacted).toHaveLength(5);
});

test('gitmsg scans a capture over 2 MB completely in parts', () => {
    const cwd = initRepo('spur-gitmsg-large-');
    const syntheticSecret = providerToken();
    const filler = 'x'.repeat(1200);
    const lines = Array.from({ length: 2300 }, () => filler);
    lines.push(syntheticSecret);
    writeFileSync(join(cwd, 'big.txt'), `${lines.join('\n')}\n`);
    gitMust(cwd, 'add', 'big.txt');

    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).not.toBe(0);
    expect(output.stdout).toContain('STOP');
    expect(output.stdout).toContain('big.txt: [redacted]');
    expect(output.stdout).not.toContain(syntheticSecret);
    expect(output.stderr).not.toContain(syntheticSecret);
});

test('gitmsg refuses a record over the scan size limit', () => {
    const cwd = initRepo('spur-gitmsg-oversized-');
    writeFileSync(join(cwd, 'huge.txt'), `${'x'.repeat(1_900_000)}\n`);
    gitMust(cwd, 'add', 'huge.txt');

    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).not.toBe(0);
    expect(output.stdout).toContain('STOP captured change-set record too large to scan');
    expect(output.stdout).not.toContain('## context');
    expect(output.stdout).not.toContain('## diff');
});

test('gitmsg scans a recent-subject list over 2 MB in parts and refuses an oversized subject', () => {
    const cwd = initRepo('spur-gitmsg-subject-large-');
    const syntheticSecret = providerToken();
    const filler = 'y'.repeat(700_000);
    writeFileSync(join(cwd, 'message.txt'), `fix: redact ${syntheticSecret} ${filler}\n`);
    gitMust(cwd, 'commit', '-q', '--allow-empty', '-F', 'message.txt', '--cleanup=verbatim');
    for (let index = 0; index < 3; index++) {
        writeFileSync(join(cwd, 'message.txt'), `chore: filler-${index} ${filler}\n`);
        gitMust(cwd, 'commit', '-q', '--allow-empty', '-F', 'message.txt', '--cleanup=verbatim');
    }
    writeFileSync(join(cwd, 'safe.txt'), 'ordinary change\n');
    gitMust(cwd, 'add', 'safe.txt');

    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).toBe(0);
    expect(output.stdout).toContain('## recent subjects');
    expect(output.stdout).toContain('chore: filler-0');
    expect(output.stdout).toContain('ordinary change');
    expect(output.stdout).not.toContain(syntheticSecret);
    expect(output.stdout).not.toContain('fix: redact');
    expect(output.stderr).not.toContain(syntheticSecret);

    gitMust(cwd, 'reset', '-q');
    writeFileSync(join(cwd, 'message.txt'), `fix: ${'z'.repeat(1_900_000)}\n`);
    gitMust(cwd, 'commit', '-q', '--allow-empty', '-F', 'message.txt', '--cleanup=verbatim');
    gitMust(cwd, 'add', 'safe.txt');

    const oversized = runCapture(requireBlock(), cwd);
    expect(oversized.exitCode).not.toBe(0);
    expect(oversized.stdout).toContain('STOP recent commit subject too large to scan');
    expect(oversized.stdout).not.toContain('## context');
    expect(oversized.stdout).not.toContain('ordinary change');
});

test('gitmsg scans a changed-name list over 2 MB in parts', () => {
    const cwd = initRepo('spur-gitmsg-names-large-');
    const syntheticSecret = providerToken();
    const dir = join(cwd, 'd'.repeat(240));
    mkdirSync(dir);
    const filler = 'f'.repeat(245);
    for (let index = 0; index < 4100; index++) {
        writeFileSync(join(dir, `${filler}${String(index).padStart(5, '0')}`), '');
    }
    writeFileSync(join(cwd, `${syntheticSecret}.txt`), '');
    gitMust(cwd, 'add', '.');

    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).not.toBe(0);
    expect(output.stdout).toContain('STOP possible secret in captured changes; diff withheld');
    expect(output.stdout).not.toContain(syntheticSecret);
    expect(output.stdout).not.toContain('[redacted]');
    expect(output.stdout).not.toContain('## stat');
    expect(output.stdout).not.toContain('## diff');
    expect(output.stderr).not.toContain(syntheticSecret);
});

test('gitmsg stops with no verdict when spur is missing', () => {
    const cwd = initRepo('spur-gitmsg-nospur-');
    writeFileSync(join(cwd, 'safe.txt'), 'ordinary change\n');
    gitMust(cwd, 'add', 'safe.txt');
    const output = runCapture(requireBlock(), cwd, missingSpurEnv());
    expect(output.exitCode).not.toBe(0);
    expect(output.stdout).toContain('STOP secret scan gave no verdict');
    expect(output.stdout).not.toContain('ordinary change');
    expect(output.stdout).not.toContain('## context');
});

test('gitmsg stops with no verdict when the preset resolves nothing or the evaluator errors', () => {
    const cases = [
        {
            name: 'empty preset',
            yaml: 'name: change-set-secrets\nextends: []\n',
        },
        {
            name: 'evaluator error',
            yaml: 'rules:\n  - id: change-set-secrets\n    severity: error\n    evaluator:\n      type: does-not-exist\n',
        },
    ];
    for (const fixture of cases) {
        const cwd = initRepo('spur-gitmsg-nopreset-');
        mkdirSync(join(cwd, '.spur', 'rules'), { recursive: true });
        writeFileSync(join(cwd, '.spur', 'rules', 'change-set-secrets.yaml'), fixture.yaml);
        writeFileSync(join(cwd, 'safe.txt'), 'ordinary change\n');
        gitMust(cwd, 'add', 'safe.txt');
        const output = runCapture(requireBlock(), cwd);
        expect(output.exitCode, fixture.name).not.toBe(0);
        expect(output.stdout, fixture.name).toContain('STOP secret scan gave no verdict');
        expect(output.stdout, fixture.name).not.toContain('ordinary change');
    }
});

test('gitmsg stops with no verdict when jq is missing or the scan output is not JSON', () => {
    const jqCwd = initRepo('spur-gitmsg-nojq-');
    writeFileSync(join(jqCwd, 'secret.txt'), `${providerToken()}\n`);
    gitMust(jqCwd, 'add', 'secret.txt');
    const jqOutput = runCapture(requireBlock(), jqCwd, missingJqEnv());
    expect(jqOutput.exitCode).not.toBe(0);
    expect(jqOutput.stdout).toContain('STOP secret scan gave no verdict');
    expect(jqOutput.stdout).not.toContain(providerToken());

    const badShimDir = tempDir('spur-gitmsg-badjson-');
    const badCwd = initRepo('spur-gitmsg-badjson-repo-');
    writeFileSync(join(badCwd, 'safe.txt'), 'ordinary change\n');
    gitMust(badCwd, 'add', 'safe.txt');
    for (const exitCode of [0, 1]) {
        writeShim(badShimDir, `#!/bin/sh\nprintf 'not-json\\n'\nexit ${exitCode}\n`);
        const badOutput = runCapture(requireBlock(), badCwd, envWithPath(badShimDir));
        expect(badOutput.exitCode).not.toBe(0);
        expect(badOutput.stdout).toContain('STOP secret scan gave no verdict');
        expect(badOutput.stdout).not.toContain('ordinary change');
    }
});

test('gitmsg drops a sensitive recent subject and continues', () => {
    const cwd = initRepo('spur-gitmsg-subject-');
    const syntheticSecret = providerToken();
    gitMust(cwd, 'commit', '-qm', 'feat: keep me', '--allow-empty');
    gitMust(cwd, 'commit', '-qm', `fix: redact ${syntheticSecret}`, '--allow-empty');
    writeFileSync(join(cwd, 'safe.txt'), 'ordinary change\n');
    gitMust(cwd, 'add', 'safe.txt');

    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).toBe(0);
    expect(output.stdout).toContain('## recent subjects');
    expect(output.stdout).toContain('feat: keep me');
    expect(output.stdout).toContain('chore: initialize fixture');
    expect(output.stdout).toContain('ordinary change');
    expect(output.stdout).not.toContain(syntheticSecret);
    expect(output.stdout).not.toContain('fix: redact');
    expect(output.stderr).not.toContain(syntheticSecret);
});

test('gitmsg clean capture prints the diff and leaves no new object or .spur in the repository', () => {
    const cwd = initRepo('spur-gitmsg-clean-');
    writeFileSync(join(cwd, 'safe.txt'), 'ordinary change\n');
    const before = gitMust(cwd, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)').trim();

    const output = runCapture(requireBlock(), cwd);
    expect(output.exitCode).toBe(0);
    expect(output.stdout).toContain('NOTE index empty');
    expect(output.stdout).toContain('ordinary change');
    expect(existsSync(join(cwd, '.spur'))).toBe(false);
    const after = gitMust(cwd, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)').trim();
    expect(after).toBe(before);
});

test('gitmsg guards unrelated staged paths and detects scoped drift before committing', () => {
    const cwd = initRepo('spur-gitmsg-scope-');
    const capture = (expected = '') => {
        const script = requireBlock().replace(
            "ALL=0 COMMIT=0 SCOPE=':/'",
            `ALL=0 COMMIT=1 SCOPE='selected.txt' EXPECTED='${expected}'`,
        );
        return runCapture(script, cwd);
    };
    writeFileSync(join(cwd, 'selected.txt'), 'selected\n');
    writeFileSync(join(cwd, 'outside.txt'), 'outside\n');
    gitMust(cwd, 'add', 'selected.txt', 'outside.txt');
    const before = gitMust(cwd, 'diff', '--cached', '--name-only');
    const refused = capture();
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stdout).toContain('STOP staged changes outside scope');
    expect(gitMust(cwd, 'diff', '--cached', '--name-only')).toBe(before);

    gitMust(cwd, 'restore', '--staged', 'outside.txt');
    writeFileSync(join(cwd, 'selected.txt'), 'unstaged value\n');
    const gathered = capture();
    expect(gathered.exitCode).toBe(0);
    expect(gathered.stdout).toContain('## partially staged\nselected.txt');
    expect(gathered.stdout).not.toContain('unstaged value');
    expect(gitMust(cwd, 'show', ':selected.txt')).toBe('selected\n');
    const digest = gathered.stdout.match(/^capture identity: ([0-9a-f]+)$/m)?.[1];
    expect(digest).toBeTruthy();
    expect(capture(digest).exitCode).toBe(0);
    writeFileSync(join(cwd, 'selected.txt'), 'changed after capture\n');
    gitMust(cwd, 'add', 'selected.txt');
    const stale = capture(digest);
    expect(stale.exitCode).not.toBe(0);
    expect(stale.stdout).toContain('STOP change set changed');
    expect(stale.stdout).not.toContain('changed after capture');
});

test('gitmsg all-mode captures an immutable tree without staging ignored or later changes', () => {
    const cwd = tempDir('spur-gitmsg-tree-');
    gitMust(cwd, 'init', '-q');
    gitMust(cwd, 'config', 'user.name', 'Spur test');
    gitMust(cwd, 'config', 'user.email', 'test@spur.local');
    writeFileSync(join(cwd, '.gitignore'), 'ignored.txt\n');
    writeFileSync(join(cwd, 'old.txt'), 'rename content\n');
    gitMust(cwd, 'add', '.gitignore', 'old.txt');
    gitMust(cwd, 'commit', '-qm', 'chore: initialize fixture');
    gitMust(cwd, 'mv', 'old.txt', 'new.txt');
    writeFileSync(join(cwd, 'untracked.txt'), 'captured value\n');
    writeFileSync(join(cwd, 'ignored.txt'), 'ignored value\n');
    const before = gitMust(cwd, 'diff', '--cached', '--name-only');
    const script = requireBlock().replace('ALL=0 COMMIT=0', 'ALL=1 COMMIT=1');
    const result = runCapture(script, cwd);
    expect(result.exitCode).toBe(0);
    const tree = result.stdout.match(/^capture tree: ([0-9a-f]+)$/m)?.[1];
    if (!tree) throw new Error('Missing captured tree');
    expect(gitMust(cwd, 'diff', '--cached', '--name-only')).toBe(before);
    expect(gitMust(cwd, 'ls-tree', '-r', '--name-only', tree).split('\n')).toEqual(
        expect.arrayContaining(['new.txt', 'untracked.txt']),
    );
    expect(gitMust(cwd, 'ls-tree', '-r', '--name-only', tree)).not.toContain('ignored.txt');

    writeFileSync(join(cwd, 'untracked.txt'), 'later value\n');
    gitMust(cwd, 'read-tree', tree);
    expect(gitMust(cwd, 'show', ':untracked.txt')).toBe('captured value\n');
    expect(gitMust(cwd, 'diff', '--cached', '--name-only')).not.toContain('ignored.txt');
    expect(readFileSync(join(cwd, 'untracked.txt'), 'utf8')).toBe('later value\n');
});
