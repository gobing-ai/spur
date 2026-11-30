import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { main } from '../../src/index';

describe('spur projects signals (1497 R6)', () => {
    let tempDir: string;
    let projectsFile: string;
    let out: string[];

    beforeEach(() => {
        tempDir = mkdtempSync(join(tmpdir(), 'spur-projects-signals-'));
        projectsFile = join(tempDir, 'projects.json');
        setEnvVar('SPUR_PROJECTS_FILE', projectsFile);
        out = [];
    });

    afterEach(() => {
        removeEnvVar('SPUR_PROJECTS_FILE');
        if (existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
    });

    async function runSignals(args: string[] = []): Promise<number> {
        return main(['projects', 'signals', ...args], {
            cwd: tempDir,
            output: {
                write: (chunk: string) => {
                    out.push(chunk);
                },
                error: (chunk: string) => {
                    out.push(chunk);
                },
            },
        });
    }

    it('exits 0 with structured JSON even when registered projects are skipped', async () => {
        const missingDbProj = join(tempDir, 'no-db');
        mkdirSync(missingDbProj, { recursive: true });
        writeFileSync(
            projectsFile,
            JSON.stringify({
                schema_version: 1,
                projects: [
                    { name: 'no-db', path: missingDbProj, host: 'localhost', port: 0 },
                    { name: 'remote-proj', path: '/srv/remote', host: '192.168.1.50', port: 3003 },
                ],
            }),
            'utf8',
        );

        expect(await runSignals(['--json'])).toBe(0);
        const parsed = JSON.parse(out.join('')) as {
            signals: unknown[];
            skippedProjects: Array<{ reason: string }>;
            projects: unknown[];
        };
        expect(parsed.signals).toEqual([]);
        expect(parsed.projects).toEqual([]);
        expect(parsed.skippedProjects.map((s) => s.reason).sort()).toEqual(['missing', 'remote']);
    });

    it('exits nonzero when --window-days is invalid', async () => {
        writeFileSync(projectsFile, JSON.stringify({ schema_version: 1, projects: [] }), 'utf8');
        expect(await runSignals(['--window-days', '0', '--json'])).toBe(1);
    });
});
