import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const operations = readFileSync(join(import.meta.dir, '../skills/spur-dev/references/dev-operations.md'), 'utf8');
const gitmsg = operations.split('### 9. gitmsg')[1];
const block = gitmsg?.match(/```bash\n([\s\S]*?)\n\s*```/)?.[1]?.replace(/^ {5}/gm, '');

test('gitmsg withholds the entire diff when the staged or untracked scope contains a secret', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'spur-gitmsg-'));
    const syntheticSecret = `ghp_${'a'.repeat(36)}`;
    const git = (...args: string[]) => {
        const result = Bun.spawnSync(['git', ...args], { cwd });
        expect(result.exitCode).toBe(0);
    };
    const capture = (all: boolean) => {
        if (!block) throw new Error('Missing gitmsg gather block');
        const script = block.replace('ALL=0 COMMIT=0', `ALL=${Number(all)} COMMIT=0`);
        return Bun.spawnSync(['bash', '-c', script], { cwd, stdout: 'pipe', stderr: 'pipe' }).stdout.toString();
    };
    try {
        git('init', '-q');
        git('config', 'user.name', 'Spur test');
        git('config', 'user.email', 'test@spur.local');
        git('commit', '-qm', 'chore: initialize fixture', '--allow-empty');
        writeFileSync(join(cwd, 'safe.txt'), 'ordinary change\n');
        git('add', 'safe.txt');
        expect(capture(false)).toContain('ordinary change');

        writeFileSync(join(cwd, 'credential.txt'), `${syntheticSecret}\n`);
        const oid = Bun.spawnSync(['git', 'hash-object', 'credential.txt'], { cwd }).stdout.toString().trim();
        for (const all of [true, false]) {
            if (!all) git('add', 'credential.txt');
            const output = capture(all);
            expect(output.includes(syntheticSecret)).toBe(false);
            expect(output).toContain('STOP');
            expect(output).toContain('credential.txt');
            expect(output).not.toContain('ordinary change');
            if (all)
                expect(Bun.spawnSync(['git', 'cat-file', '-e', oid], { cwd, stderr: 'pipe' }).exitCode).not.toBe(0);
        }
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
});

test('gitmsg guards unrelated staged paths and detects scoped drift before committing', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'spur-gitmsg-scope-'));
    const git = (...args: string[]) => {
        const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
        expect(result.exitCode).toBe(0);
        return result.stdout.toString();
    };
    const capture = (expected = '') => {
        if (!block) throw new Error('Missing gitmsg gather block');
        const script = block.replace(
            "ALL=0 COMMIT=0 SCOPE=':/'",
            `ALL=0 COMMIT=1 SCOPE='selected.txt' EXPECTED='${expected}'`,
        );
        return Bun.spawnSync(['bash', '-c', script], { cwd, stdout: 'pipe', stderr: 'pipe' });
    };
    try {
        git('init', '-q');
        git('config', 'user.name', 'Spur test');
        git('config', 'user.email', 'test@spur.local');
        git('commit', '-qm', 'chore: initialize fixture', '--allow-empty');
        writeFileSync(join(cwd, 'selected.txt'), 'selected\n');
        writeFileSync(join(cwd, 'outside.txt'), 'outside\n');
        git('add', 'selected.txt', 'outside.txt');
        const before = git('diff', '--cached', '--name-only');
        const refused = capture();
        expect(refused.exitCode).not.toBe(0);
        expect(refused.stdout.toString()).toContain('STOP staged changes outside scope');
        expect(git('diff', '--cached', '--name-only')).toBe(before);

        git('restore', '--staged', 'outside.txt');
        writeFileSync(join(cwd, 'selected.txt'), 'unstaged value\n');
        const gathered = capture();
        expect(gathered.exitCode).toBe(0);
        expect(gathered.stdout.toString()).toContain('## partially staged\nselected.txt');
        expect(gathered.stdout.toString()).not.toContain('unstaged value');
        expect(git('show', ':selected.txt')).toBe('selected\n');
        const digest = gathered.stdout.toString().match(/^capture identity: ([0-9a-f]+)$/m)?.[1];
        expect(digest).toBeTruthy();
        expect(capture(digest).exitCode).toBe(0);
        writeFileSync(join(cwd, 'selected.txt'), 'changed after capture\n');
        git('add', 'selected.txt');
        const stale = capture(digest);
        expect(stale.exitCode).not.toBe(0);
        expect(stale.stdout.toString()).toContain('STOP change set changed');
        expect(stale.stdout.toString()).not.toContain('changed after capture');
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
});

test('gitmsg all-mode captures an immutable tree without staging ignored or later changes', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'spur-gitmsg-tree-'));
    const git = (...args: string[]) => {
        const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
        expect(result.exitCode).toBe(0);
        return result.stdout.toString();
    };
    try {
        git('init', '-q');
        git('config', 'user.name', 'Spur test');
        git('config', 'user.email', 'test@spur.local');
        writeFileSync(join(cwd, '.gitignore'), 'ignored.txt\n');
        writeFileSync(join(cwd, 'old.txt'), 'rename content\n');
        git('add', '.gitignore', 'old.txt');
        git('commit', '-qm', 'chore: initialize fixture');
        git('mv', 'old.txt', 'new.txt');
        writeFileSync(join(cwd, 'untracked.txt'), 'captured value\n');
        writeFileSync(join(cwd, 'ignored.txt'), 'ignored value\n');
        const before = git('diff', '--cached', '--name-only');
        if (!block) throw new Error('Missing gitmsg gather block');
        const script = block.replace('ALL=0 COMMIT=0', 'ALL=1 COMMIT=1');
        const result = Bun.spawnSync(['bash', '-c', script], { cwd, stdout: 'pipe', stderr: 'pipe' });
        expect(result.exitCode).toBe(0);
        const tree = result.stdout.toString().match(/^capture tree: ([0-9a-f]+)$/m)?.[1];
        if (!tree) throw new Error('Missing captured tree');
        expect(git('diff', '--cached', '--name-only')).toBe(before);
        expect(git('ls-tree', '-r', '--name-only', tree).split('\n')).toEqual(
            expect.arrayContaining(['new.txt', 'untracked.txt']),
        );
        expect(git('ls-tree', '-r', '--name-only', tree)).not.toContain('ignored.txt');

        writeFileSync(join(cwd, 'untracked.txt'), 'later value\n');
        git('read-tree', tree);
        expect(git('show', ':untracked.txt')).toBe('captured value\n');
        expect(git('diff', '--cached', '--name-only')).not.toContain('ignored.txt');
        expect(readFileSync(join(cwd, 'untracked.txt'), 'utf8')).toBe('later value\n');
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
});
