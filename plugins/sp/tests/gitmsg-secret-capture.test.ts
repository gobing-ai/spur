import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const operations = readFileSync(join(import.meta.dir, '../skills/spur-dev/references/dev-operations.md'), 'utf8');
const gitmsg = operations.split('### 9. gitmsg')[1];
const block = gitmsg?.match(/```bash\n([\s\S]*?)\n\s*```/)?.[1];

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
        for (const all of [true, false]) {
            if (!all) git('add', 'credential.txt');
            const output = capture(all);
            expect(output.includes(syntheticSecret)).toBe(false);
            expect(output).toContain('STOP');
            expect(output).toContain('credential.txt');
            expect(output).not.toContain('ordinary change');
        }
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
});
