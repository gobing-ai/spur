import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const operations = readFileSync(join(import.meta.dir, '../skills/spur-dev/references/dev-operations.md'), 'utf8');
const section = operations.split('### 8. changelog')[1]?.split('### 9. gitmsg')[0];
const block = section?.match(/```bash\n([\s\S]*?)\n\s*```/)?.[1]?.replace(/^ {5}/gm, '');
const secretRule = operations.match(/^\s*SECRET_RE=.*$/m)?.[0]?.trim();

test('changelog freezes the selected revision, includes untagged root, and redacts sensitive subjects', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'spur-changelog-'));
    const syntheticSecret = `ghp_${'a'.repeat(36)}`;
    const git = (...args: string[]) => {
        const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
        expect(result.exitCode).toBe(0);
        return result.stdout.toString().trim();
    };
    const capture = (until = 'HEAD') => {
        if (!block || !secretRule) throw new Error('Missing changelog capture/shared secret rule');
        const script = block.replace(
            "CHANGELOG_FROM='' UNTIL='HEAD'",
            `${secretRule}\nCHANGELOG_FROM='' UNTIL='${until}'`,
        );
        return Bun.spawnSync(['bash', '-c', script], { cwd, stdout: 'pipe', stderr: 'pipe' });
    };
    try {
        git('init', '-q');
        git('config', 'user.name', 'Spur test');
        git('config', 'user.email', 'test@spur.local');
        git('commit', '-qm', 'Initial project', '--allow-empty');
        const first = git('rev-parse', 'HEAD');
        git('commit', '-qm', `fix: redact ${syntheticSecret}`, '--allow-empty');
        const report = capture();
        expect(report.exitCode).toBe(0);
        expect(report.stdout.toString()).toContain(`${first}\tInitial project`);
        expect(report.stdout.toString().includes(syntheticSecret)).toBe(false);
        expect(report.stdout.toString()).toContain('[redacted sensitive subject]');

        git('tag', 'v2');
        const historical = capture(first);
        expect(historical.exitCode).toBe(0);
        expect(historical.stdout.toString()).toContain('Initial project');
        expect(historical.stdout.toString()).not.toContain('[redacted sensitive subject]');
        expect(capture('unknown-ref').exitCode).not.toBe(0);
    } finally {
        rmSync(cwd, { recursive: true, force: true });
    }
});
