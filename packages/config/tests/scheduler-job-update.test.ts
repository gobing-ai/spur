/**
 * `setSchedulerJobEnabled` — failure modes covered: a neighbouring job or a comment is
 * changed; an undeclared job (or a missing file) is created; a repeated write churns the
 * file; the loader keeps serving the old value; ambiguous entries are guessed at.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeEnvVar, setEnvVar } from '../src/index';
import { ExecutorUpdateError, resolveSchedulerJobEnabled, setSchedulerJobEnabled } from '../src/loader';

const YAML = [
    'bootstrap:',
    '  scheduler:',
    '    enabled: true',
    '    jobs:',
    '      # hourly import',
    '      - name: import',
    '        cron: "0 * * * *"',
    '        command: exit 0',
    '      - name: import-daily # neighbour',
    '        intervalMinutes: 5',
    '        command: exit 0',
    '',
].join('\n');

let root: string;
let path: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'scheduler-job-update-'));
    mkdirSync(join(root, '.spur'));
    path = join(root, '.spur', 'config.yaml');
    setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
});

afterEach(() => {
    removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
    rmSync(root, { recursive: true, force: true });
});

describe('setSchedulerJobEnabled', () => {
    test('writes only the named job, keeps comments, and the loader sees it at once', async () => {
        writeFileSync(path, YAML);
        expect(await resolveSchedulerJobEnabled(root, 'import', true)).toBe(true);
        expect(await setSchedulerJobEnabled(root, 'import', false)).toEqual({ status: 'updated' });
        expect(readFileSync(path, 'utf8')).toBe(
            YAML.replace('        command: exit 0\n', '        command: exit 0\n        enabled: false\n'),
        );
        expect(await resolveSchedulerJobEnabled(root, 'import', true)).toBe(false);
        expect(await resolveSchedulerJobEnabled(root, 'import-daily', true)).toBe(true);

        expect(await setSchedulerJobEnabled(root, 'import', true)).toEqual({ status: 'updated' });
        expect(await resolveSchedulerJobEnabled(root, 'import', false)).toBe(true);
    });

    test('an equal explicit value leaves the file byte-identical', async () => {
        const yaml = YAML.replace('intervalMinutes: 5', 'intervalMinutes:   5\n        enabled: false');
        writeFileSync(path, yaml);
        expect(await setSchedulerJobEnabled(root, 'import-daily', false)).toEqual({
            status: 'unchanged',
            reason: 'already-set',
        });
        expect(readFileSync(path, 'utf8')).toBe(yaml);
    });

    test('an undeclared job or a missing file is reported and never created', async () => {
        const missing = { status: 'unchanged', reason: 'missing-job' } as const;
        expect(await setSchedulerJobEnabled(root, 'import', false)).toEqual(missing);
        expect(existsSync(path)).toBe(false);
        writeFileSync(path, YAML);
        expect(await setSchedulerJobEnabled(root, 'imp', false)).toEqual(missing);
        expect(readFileSync(path, 'utf8')).toBe(YAML);
    });

    test('duplicate names and malformed YAML are refused, file untouched', async () => {
        for (const yaml of [YAML.replace('import-daily', 'import'), 'bootstrap: [\n']) {
            writeFileSync(path, yaml);
            await expect(setSchedulerJobEnabled(root, 'import', false)).rejects.toBeInstanceOf(ExecutorUpdateError);
            expect(readFileSync(path, 'utf8')).toBe(yaml);
        }
    });

    test('an unreadable config or undeclared name falls back to the caller value', async () => {
        writeFileSync(path, 'bootstrap: [\n');
        expect(await resolveSchedulerJobEnabled(root, 'import', false)).toBe(false);
        expect(await resolveSchedulerJobEnabled(root, 'import', true)).toBe(true);
    });
});
