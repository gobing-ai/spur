import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '../lib/env';

const REPO_ROOT = join(import.meta.dir, '..', '..', '..');
const CLI_ENTRY = join(REPO_ROOT, 'apps', 'cli', 'src', 'index.ts');

const operations = readFileSync(join(import.meta.dir, '../skills/spur-dev/references/dev-operations.md'), 'utf8');
const section = operations.split('### 8. changelog')[1]?.split('### 9. gitmsg')[0];
const block = section?.match(/```bash\n([\s\S]*?)\n\s*```/)?.[1]?.replace(/^ {5}/gm, '');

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
    if (!block) throw new Error('Missing changelog capture block');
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

function initRepo(prefix: string): string {
    const cwd = tempDir(prefix);
    gitMust(cwd, 'init', '-q');
    gitMust(cwd, 'config', 'user.name', 'Spur test');
    gitMust(cwd, 'config', 'user.email', 'test@spur.local');
    gitMust(cwd, 'commit', '-qm', 'Initial project', '--allow-empty');
    return cwd;
}

function writeShim(dir: string): void {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'spur'), `#!/bin/sh\nexec "${process.execPath}" "${CLI_ENTRY}" "$@"\n`, {
        mode: 0o755,
    });
}

const shimDir = tempDir('spur-changelog-shim-');
writeShim(shimDir);

const noSpurDir = tempDir('spur-changelog-nospur-');
const tools = ['awk', 'bash', 'cut', 'find', 'git', 'jq', 'mktemp', 'mkdir', 'tr'] as const;
for (const tool of tools) {
    const resolved = Bun.which(tool);
    if (!resolved) throw new Error(`missing required test tool: ${tool}`);
    symlinkSync(resolved, join(noSpurDir, tool));
}

function envWithPath(pathDir: string, replacePath = false): Record<string, string> {
    const env: Record<string, string | undefined> = {
        ...getEnvVars(),
        SPUR_SKIP_GLOBAL_CONFIG: 'true',
    };
    if (replacePath) env.PATH = pathDir;
    else env.PATH = `${pathDir}:${env.PATH ?? ''}`;
    return env as Record<string, string>;
}

function runCapture(
    script: string,
    cwd: string,
    env: Record<string, string> = envWithPath(shimDir),
): { exitCode: number; stdout: string; stderr: string } {
    const result = Bun.spawnSync(['bash', '-c', script], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

function changelogScript(until: string): string {
    return requireBlock().replace("CHANGELOG_FROM='' UNTIL='HEAD'", `CHANGELOG_FROM='' UNTIL='${until}'`);
}

const tokenPrefix = ['gh', 'p_'].join('');
const providerToken = (): string => `${tokenPrefix}${'b'.repeat(36)}`;

test('changelog freezes the selected revision, includes untagged root, and redacts sensitive subjects', () => {
    const cwd = initRepo('spur-changelog-');
    const syntheticSecret = providerToken();
    const first = gitMust(cwd, 'rev-parse', 'HEAD').trim();
    gitMust(cwd, 'commit', '-qm', `fix: redact ${syntheticSecret}`, '--allow-empty');

    const report = runCapture(changelogScript('HEAD'), cwd);
    expect(report.exitCode).toBe(0);
    expect(report.stdout).toContain(`${first}\tInitial project`);
    expect(report.stdout.includes(syntheticSecret)).toBe(false);
    expect(report.stdout).toContain('[redacted sensitive subject]');

    gitMust(cwd, 'tag', 'v2');
    const historical = runCapture(changelogScript(first), cwd);
    expect(historical.exitCode).toBe(0);
    expect(historical.stdout).toContain('Initial project');
    expect(historical.stdout).not.toContain('[redacted sensitive subject]');
    expect(runCapture(changelogScript('unknown-ref'), cwd).exitCode).not.toBe(0);
});

test('changelog stops without a verdict when the preset resolves nothing or spur is missing', () => {
    const emptyPresetRepo = initRepo('spur-changelog-nopreset-');
    gitMust(emptyPresetRepo, 'commit', '-qm', 'feat: keep subject', '--allow-empty');
    mkdirSync(join(emptyPresetRepo, '.spur', 'rules'), { recursive: true });
    writeFileSync(
        join(emptyPresetRepo, '.spur', 'rules', 'change-set-secrets.yaml'),
        'name: change-set-secrets\nextends: []\n',
    );
    const noPreset = runCapture(changelogScript('HEAD'), emptyPresetRepo);
    expect(noPreset.exitCode).not.toBe(0);
    expect(noPreset.stdout).toContain('STOP secret scan gave no verdict');
    expect(noPreset.stdout).not.toContain('keep subject');

    const missingSpurRepo = initRepo('spur-changelog-nospur-');
    gitMust(missingSpurRepo, 'commit', '-qm', 'feat: keep subject', '--allow-empty');
    const noSpur = runCapture(changelogScript('HEAD'), missingSpurRepo, envWithPath(noSpurDir, true));
    expect(noSpur.exitCode).not.toBe(0);
    expect(noSpur.stdout).toContain('STOP secret scan gave no verdict');
    expect(noSpur.stdout).not.toContain('keep subject');

    const badShim = tempDir('spur-changelog-badjson-');
    writeFileSync(join(badShim, 'spur'), "#!/bin/sh\nprintf 'not-json\\n'\nexit 0\n", { mode: 0o755 });
    const badReport = runCapture(changelogScript('HEAD'), missingSpurRepo, envWithPath(badShim));
    expect(badReport.exitCode).not.toBe(0);
    expect(badReport.stdout).toContain('STOP secret scan gave no verdict');
    expect(badReport.stdout).not.toContain('keep subject');
});

test('changelog scans a subject list over 2 MB in parts and refuses an oversized subject', () => {
    const cwd = initRepo('spur-changelog-large-');
    const syntheticSecret = providerToken();
    const filler = 'y'.repeat(700_000);
    writeFileSync(join(cwd, 'message.txt'), `fix: redact ${syntheticSecret} ${filler}\n`);
    gitMust(cwd, 'commit', '-q', '--allow-empty', '-F', 'message.txt', '--cleanup=verbatim');
    for (let index = 0; index < 3; index++) {
        writeFileSync(join(cwd, 'message.txt'), `chore: filler-${index} ${filler}\n`);
        gitMust(cwd, 'commit', '-q', '--allow-empty', '-F', 'message.txt', '--cleanup=verbatim');
    }

    const report = runCapture(changelogScript('HEAD'), cwd);
    expect(report.exitCode).toBe(0);
    expect(report.stdout).toContain('[redacted sensitive subject]');
    expect(report.stdout).toContain('Initial project');
    expect(report.stdout).not.toContain(syntheticSecret);
    expect(report.stdout.split('\n').filter((line) => line.length > 0)).toHaveLength(5);

    writeFileSync(join(cwd, 'message.txt'), `fix: ${'z'.repeat(1_900_000)}\n`);
    gitMust(cwd, 'commit', '-q', '--allow-empty', '-F', 'message.txt', '--cleanup=verbatim');
    const oversized = runCapture(changelogScript('HEAD'), cwd);
    expect(oversized.exitCode).not.toBe(0);
    expect(oversized.stdout).toContain('STOP changelog record too large to scan');
    expect(oversized.stdout).not.toContain('[redacted sensitive subject]');
});
