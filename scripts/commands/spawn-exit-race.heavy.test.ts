import { afterAll, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';

// Proof for the `Bun.spawn` wrapper in tests/setup.ts. The race needs a child that exits before Bun
// registers its exit watcher, so an interposed `posix_spawn` that sleeps after spawning forces it.
// macOS only: it relies on dyld interposing and the system `cc`.
const ROOT = join(import.meta.dir, '..', '..');
const HAS_CC = process.platform === 'darwin' && spawnSync('cc', ['--version']).status === 0;
const dir = mkdtempSync(join(tmpdir(), 'spur-spawn-race-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const INTERPOSE = `#include <spawn.h>
#include <unistd.h>
static int slow(pid_t *p, const char *f, const posix_spawn_file_actions_t *a, const posix_spawnattr_t *t,
                char *const v[], char *const e[]) {
  int r = posix_spawn(p, f, a, t, v, e);
  usleep(100000);
  return r;
}
__attribute__((used, section("__DATA,__interpose"))) static struct { const void *n, *o; } pair = {
  (const void *)slow, (const void *)posix_spawn};
`;

// Covers a test body and a file's own beforeAll. The second file matters: in a serial run the
// preload's hooks do not run again before it.
const FIXTURE = `import { beforeAll, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
const exitCode = () => new Promise((resolve) => {
    spawn('/usr/bin/false', [], { stdio: ['ignore', 'pipe', 'pipe'] }).on('exit', resolve);
});
let fromHook;
beforeAll(async () => { fromHook = await exitCode(); }, 5_000);
test('hook and body see their child exit', async () => {
    expect(fromHook).toBe(1);
    expect(await exitCode()).toBe(1);
}, 5_000);
`;

test.skipIf(!HAS_CC)(
    'the shared preload keeps a fast child exit from being lost',
    () => {
        const source = join(dir, 'slow-spawn.c');
        const library = join(dir, 'slow-spawn.dylib');
        const fixtures = ['a.test.ts', 'b.test.ts'].map((name) => join(dir, name));
        const noPreload = join(dir, 'empty.toml');
        writeFileSync(source, INTERPOSE);
        for (const fixture of fixtures) writeFileSync(fixture, FIXTURE);
        writeFileSync(noPreload, '');
        expect(spawnSync('cc', ['-dynamiclib', '-o', library, source]).status).toBe(0);

        const run = (config: string) => {
            const result = spawnSync(process.execPath, ['test', `--config=${config}`, ...fixtures], {
                cwd: ROOT,
                env: { ...getEnvVars(), DYLD_INSERT_LIBRARIES: library },
                encoding: 'utf-8',
            });
            return { status: result.status, output: `${result.stdout}${result.stderr}` };
        };

        // Control: without the preload the exit is lost. When a Bun upgrade makes this line fail,
        // the upstream bug is fixed and the `Bun.spawn` wrapper can be removed.
        expect(run(noPreload).output).toContain('timed out');
        const guarded = run(join(ROOT, 'bunfig.heavy.toml'));
        expect(guarded.output).toContain('2 pass');
        expect(guarded.status).toBe(0);
    },
    60_000,
);
