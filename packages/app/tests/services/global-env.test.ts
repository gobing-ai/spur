import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { globalEnvFilePath, loadGlobalEnvFile, parseEnvFile } from '../../src/services/global-env';

/**
 * Machine-wide `.env` (`~/.config/spur/.env`) — the failure modes that matter: a malformed line
 * taking the rest of the file down, the file silently overriding an explicit export, and a missing
 * file turning into a boot error instead of a no-op.
 */
const roots: string[] = [];
const touched = new Set<string>();

function tempRoot(): string {
    const root = mkdtempSync(join(tmpdir(), 'spur-global-env-'));
    roots.push(root);
    return root;
}

/** Write the env file at the home root's real location and return that path. */
function writeGlobalEnv(home: string, text: string): string {
    const path = globalEnvFilePath({ cwd: '/project', env: { HOME: home } });
    mkdirSync(join(home, '.config', 'spur'), { recursive: true });
    writeFileSync(path, text);
    return path;
}

afterEach(() => {
    for (const name of touched) setEnvVar(name, undefined);
    touched.clear();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('parseEnvFile', () => {
    test('reads plain, exported and quoted assignments; skips comments and noise', () => {
        const vars = parseEnvFile(
            [
                '# a comment',
                '   ',
                'PLAIN=value',
                'export EXPORTED=1',
                'DOUBLE="quoted value"',
                "SINGLE='single quoted'",
                'EQ_IN_VALUE=base64==',
                'EMPTY=',
                'no_equals_sign',
                '1INVALID=x',
                'TRAILING=value # not a comment',
            ].join('\n'),
        );

        expect(vars).toEqual({
            PLAIN: 'value',
            EXPORTED: '1',
            DOUBLE: 'quoted value',
            SINGLE: 'single quoted',
            EQ_IN_VALUE: 'base64==',
            EMPTY: '',
            TRAILING: 'value # not a comment',
        });
    });

    test('handles CRLF files and a final line without a newline', () => {
        expect(parseEnvFile('A=1\r\nB=2')).toEqual({ A: '1', B: '2' });
    });
});

describe('globalEnvFilePath', () => {
    test('defaults to ~/.config/spur/.env', () => {
        expect(globalEnvFilePath({ cwd: '/project', env: { HOME: '/home/op' } })).toBe(
            join('/home/op', '.config', 'spur', '.env'),
        );
    });

    test('follows SPUR_GLOBAL_RULES_DIR, the same relocation the global layer uses', () => {
        expect(globalEnvFilePath({ cwd: '/project', env: { HOME: '/home/op', SPUR_GLOBAL_RULES_DIR: '/tmp/g' } })).toBe(
            join('/tmp/g', '.env'),
        );
    });
});

describe('loadGlobalEnvFile', () => {
    test('a missing file is a no-op, not an error', async () => {
        expect(await loadGlobalEnvFile({ cwd: '/project', env: { HOME: tempRoot() } })).toBeNull();
    });

    test('applies unset keys and never overrides an explicit export', async () => {
        const root = tempRoot();
        const path = writeGlobalEnv(
            root,
            'SPUR_TEST_GLOBAL_ENV_APPLIED=fresh\nSPUR_TEST_GLOBAL_ENV_EXPORTED=from-file\n',
        );

        const result = await loadGlobalEnvFile({
            cwd: '/project',
            env: { HOME: root, SPUR_TEST_GLOBAL_ENV_EXPORTED: 'from-process-env' },
        });

        expect(result?.path).toBe(path);
        expect(result?.applied).toEqual(['SPUR_TEST_GLOBAL_ENV_APPLIED']);
        expect(result?.skipped).toEqual(['SPUR_TEST_GLOBAL_ENV_EXPORTED']);
        expect(getEnvVar('SPUR_TEST_GLOBAL_ENV_APPLIED')).toBe('fresh');
        expect(getEnvVar('SPUR_TEST_GLOBAL_ENV_EXPORTED')).toBeUndefined();
        touched.add('SPUR_TEST_GLOBAL_ENV_APPLIED');
    });

    test('an empty value counts as set, so the file cannot blank an intentional export', async () => {
        const home = tempRoot();
        writeGlobalEnv(home, 'SPUR_TEST_GLOBAL_ENV_BLANK=from-file\n');
        const ctx = { cwd: '/project', env: { HOME: home, SPUR_TEST_GLOBAL_ENV_BLANK: '' } };

        expect((await loadGlobalEnvFile(ctx))?.skipped).toEqual(['SPUR_TEST_GLOBAL_ENV_BLANK']);
        expect(getEnvVar('SPUR_TEST_GLOBAL_ENV_BLANK')).toBeUndefined();
    });
});
