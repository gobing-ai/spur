import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('plugin smoke isolates install targets and reports late dry-run failures', () => {
    const host = mkdtempSync(join(tmpdir(), 'plugin-smoke-host-'));
    try {
        const run = (body: string) => {
            writeFileSync(join(host, 'superskill'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
            return Bun.spawnSync([process.execPath, join(import.meta.dir, 'plugin-install-smoke.ts')], {
                env: { HOME: host, CODEX_HOME: host, XDG_CONFIG_HOME: host, PATH: host },
            });
        };
        const clean = run(`
            [ "$1" = install ] && [ "$2" = sp ] && [ "$5" = --dry-run ] || exit 1
            [ -d "$HOME" ] && [ "$HOME" = "$4/home" ] && [ -z "$CODEX_HOME$XDG_CONFIG_HOME" ] || exit 2
            echo 'install preview'
        `);
        expect(clean.exitCode).toBe(0);
        const failed = run("printf '%3000s' warning; echo 'MCP conflict' >&2; exit 2");
        expect(failed.exitCode).toBe(1);
        expect(failed.stderr.toString()).toContain('MCP conflict');
    } finally {
        rmSync(host, { recursive: true, force: true });
    }
});
