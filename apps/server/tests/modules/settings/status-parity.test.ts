import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { getEnvVar, getEnvVars, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { type NounStatus, nounStatusSchema, PUBLIC_STATUS_NOUNS, type StatusResponse } from '@gobing-ai/spur-contracts';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createApp } from '../../../src/bootstrap';
import { createServerContext } from '../../../src/context';
import { withApiAuth } from '../../helpers/api-auth';
import { mockRuntime } from '../../middleware/helpers';

const REPO_ROOT = resolve(import.meta.dir, '../../../../..');
const CLI_ENTRY = join(REPO_ROOT, 'apps', 'cli', 'src', 'index.ts');

function stripObservation(card: NounStatus): unknown {
    const { durationMs: _durationMs, ...rest } = card;
    return rest;
}

describe('CLI ↔ Board Settings status parity (feature A861 AC2)', () => {
    const previous = new Map<string, string | undefined>();
    const keys = ['HOME', 'SPUR_PROJECTS_FILE', 'SPUR_GLOBAL_RULES_DIR', 'SPUR_RULES_PATH'] as const;
    for (const key of keys) previous.set(key, getEnvVar(key));

    afterAll(() => {
        for (const key of keys) {
            const value = previous.get(key);
            if (value === undefined) removeEnvVar(key);
            else setEnvVar(key, value);
        }
    });

    test('CLI nounStatus equals the matching server card for all ten nouns', async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), 'spur-status-parity-')));
        const cwd = join(root, 'project');
        const home = join(root, 'home');
        mkdirSync(join(cwd, '.spur'), { recursive: true });
        mkdirSync(home, { recursive: true });
        writeFileSync(join(cwd, '.spur', 'config.yaml'), 'name: parity-fixture\n');
        mkdirSync(join(cwd, 'docs', 'features'), { recursive: true });
        writeFileSync(
            join(cwd, 'docs', 'features', 'O_parity.md'),
            '---\nschema_version: 1\nid: "O"\nname: "Parity"\nstatus: active\npriority: P2\n---\n\n# O: Parity\n',
        );
        mkdirSync(join(cwd, 'docs', 'tasks'), { recursive: true });
        writeFileSync(join(cwd, 'docs', 'tasks', '0001_one.md'), '---\nname: One\nstatus: todo\n---\n');
        writeFileSync(join(cwd, 'docs', 'tasks', '0002_two.md'), '---\nname: Two\nstatus: wip\n---\n');
        const registryFile = join(home, 'projects.json');
        setEnvVar('HOME', home);
        setEnvVar('SPUR_PROJECTS_FILE', registryFile);
        setEnvVar('SPUR_GLOBAL_RULES_DIR', join(home, 'rules'));
        setEnvVar('SPUR_RULES_PATH', '');

        const appRt = mockRuntime();
        const ctx = createServerContext(appRt, {
            cwd,
            fs: createNodeFileSystem(cwd),
            dbUrl: ':memory:',
            spurConfig: null,
        });
        const db = await ctx.getDb();
        await db.run(
            "INSERT INTO history_import_checkpoint (source, source_file, updated_at) VALUES ('pi', 'one.jsonl', '2026-12-18T00:00:00.000Z')",
        );
        const app = withApiAuth(createApp(appRt, { fs: createNodeFileSystem(cwd), ctx }));
        const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
        try {
            const port = server.port ?? 0;
            writeFileSync(
                registryFile,
                JSON.stringify({
                    schema_version: 1,
                    projects: [
                        { name: 'parity-fixture', path: cwd, host: 'localhost', port, prefix: '/parity-fixture' },
                    ],
                }),
            );
            const apiResponse = await fetch(`http://127.0.0.1:${port}/api/project/settings/status`);
            expect(apiResponse.status).toBe(200);
            const apiStatus = (await apiResponse.json()) as StatusResponse;
            expect(apiStatus.cards.map((card) => card.noun)).toEqual([...PUBLIC_STATUS_NOUNS]);
            for (const card of apiStatus.cards) {
                expect(() => nounStatusSchema.parse(card)).not.toThrow();
                expect(card.details?.kind as string).toBe(card.noun);
            }
            const byNoun = new Map(apiStatus.cards.map((card) => [card.noun, card]));

            const env = {
                HOME: home,
                PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
                SPUR_PROJECTS_FILE: registryFile,
                SPUR_GLOBAL_RULES_DIR: join(home, 'rules'),
                SPUR_RULES_PATH: '',
            };
            for (const noun of PUBLIC_STATUS_NOUNS) {
                const proc = Bun.spawn({
                    cmd: [process.execPath, 'run', CLI_ENTRY, noun, 'status', '--json', '--no-logo'],
                    cwd,
                    env: { ...getEnvVars(), ...env },
                    stdout: 'pipe',
                    stderr: 'pipe',
                });
                const [stdout, stderr] = await Promise.all([
                    new Response(proc.stdout).text(),
                    new Response(proc.stderr).text(),
                ]);
                await proc.exited;
                let parsed: { nounStatus: NounStatus };
                try {
                    parsed = JSON.parse(stdout) as { nounStatus: NounStatus };
                } catch {
                    throw new Error(`${noun} status did not emit JSON: stdout=${stdout} stderr=${stderr}`);
                }
                const card = nounStatusSchema.parse(parsed.nounStatus);
                const serverCard = byNoun.get(noun);
                expect(serverCard, `${noun} card on server`).toBeDefined();
                expect(stripObservation(card), `${noun} CLI/Board parity`).toEqual(
                    stripObservation(serverCard as NounStatus),
                );
            }
            // State-independent invariants: ten keys, no legacy self.* card, projectId present.
            expect(apiStatus.projectId).toBeDefined();
            expect(apiStatus.cards.some((card) => card.noun.startsWith('self.'))).toBe(false);
        } finally {
            server.stop(true);
            await db.close?.();
            rmSync(root, { recursive: true, force: true });
        }
    }, 60_000);

    test('decision status CLI follows live server env when CLI shell env differs', async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), 'spur-decision-env-parity-')));
        const cwd = join(root, 'project');
        const home = join(root, 'home');
        mkdirSync(join(cwd, '.spur'), { recursive: true });
        mkdirSync(home, { recursive: true });
        writeFileSync(join(cwd, '.spur', 'config.yaml'), 'name: env-parity-fixture\n');
        const registryFile = join(home, 'projects.json');
        const prevCfAccount = getEnvVar('CLOUDFLARE_ACCOUNT_ID');
        const prevCfToken = getEnvVar('CLOUDFLARE_AUTH_TOKEN');
        setEnvVar('HOME', home);
        setEnvVar('SPUR_PROJECTS_FILE', registryFile);
        setEnvVar('SPUR_GLOBAL_RULES_DIR', join(home, 'rules'));
        setEnvVar('SPUR_RULES_PATH', '');
        removeEnvVar('CLOUDFLARE_ACCOUNT_ID');
        removeEnvVar('CLOUDFLARE_AUTH_TOKEN');

        const appRt = mockRuntime();
        const ctx = createServerContext(appRt, {
            cwd,
            fs: createNodeFileSystem(cwd),
            dbUrl: ':memory:',
            spurConfig: null,
        });
        const db = await ctx.getDb();
        const app = withApiAuth(createApp(appRt, { fs: createNodeFileSystem(cwd), ctx }));
        const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
        try {
            const port = server.port ?? 0;
            writeFileSync(
                registryFile,
                JSON.stringify({
                    schema_version: 1,
                    projects: [
                        { name: 'env-parity-fixture', path: cwd, host: 'localhost', port, prefix: '/env-parity' },
                    ],
                }),
            );
            const apiResponse = await fetch(`http://127.0.0.1:${port}/api/project/settings/status`);
            expect(apiResponse.status).toBe(200);
            const apiStatus = (await apiResponse.json()) as StatusResponse;
            const serverDecision = apiStatus.cards.find((card) => card.noun === 'decision');
            expect(serverDecision?.details?.kind).toBe('decision');
            if (serverDecision?.details?.kind !== 'decision') return;
            const serverClef = serverDecision.details.makerRows.find((row) => row.name === 'clef');
            expect(serverClef?.configured).toBe(false);
            const serverConfiguredCount = serverDecision.details.configuredMakers ?? -1;

            // Spawn CLI WITH Cloudflare creds that the live server does NOT have.
            const cliEnv = {
                ...getEnvVars(),
                HOME: home,
                PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
                SPUR_PROJECTS_FILE: registryFile,
                SPUR_GLOBAL_RULES_DIR: join(home, 'rules'),
                SPUR_RULES_PATH: '',
                CLOUDFLARE_ACCOUNT_ID: 'cf-acct-cli-only',
                CLOUDFLARE_AUTH_TOKEN: 'cf-token-cli-only',
            };
            const jsonProc = Bun.spawn({
                cmd: [process.execPath, 'run', CLI_ENTRY, 'decision', 'status', '--json', '--no-logo'],
                cwd,
                env: cliEnv,
                stdout: 'pipe',
                stderr: 'pipe',
            });
            const [jsonOut, jsonErr] = await Promise.all([
                new Response(jsonProc.stdout).text(),
                new Response(jsonProc.stderr).text(),
            ]);
            expect(await jsonProc.exited, jsonErr).toBe(0);
            const payload = JSON.parse(jsonOut) as {
                makerCapabilities: Array<{ name: string; staticConfigured: boolean }>;
                nounStatus: NounStatus;
            };
            expect(payload.makerCapabilities.find((cap) => cap.name === 'clef')?.staticConfigured).toBe(false);
            expect(payload.nounStatus.details?.kind).toBe('decision');
            if (payload.nounStatus.details?.kind !== 'decision') return;
            expect(payload.nounStatus.details.makerRows.find((row) => row.name === 'clef')?.configured).toBe(false);
            expect(stripObservation(payload.nounStatus)).toEqual(stripObservation(serverDecision));

            const humanProc = Bun.spawn({
                cmd: [process.execPath, 'run', CLI_ENTRY, 'decision', 'status', '--no-logo'],
                cwd,
                env: cliEnv,
                stdout: 'pipe',
                stderr: 'pipe',
            });
            const [humanOut, humanErr] = await Promise.all([
                new Response(humanProc.stdout).text(),
                new Response(humanProc.stderr).text(),
            ]);
            expect(await humanProc.exited, humanErr).toBe(0);
            expect(humanOut).toContain('clef is not statically configured');
            expect(humanOut).toContain(
                `${serverConfiguredCount}/${serverDecision.details.makers} built-ins statically configured`,
            );
            expect(humanOut).toContain('selected    1 effective maker ');
        } finally {
            server.stop(true);
            await db.close?.();
            if (prevCfAccount === undefined) removeEnvVar('CLOUDFLARE_ACCOUNT_ID');
            else setEnvVar('CLOUDFLARE_ACCOUNT_ID', prevCfAccount);
            if (prevCfToken === undefined) removeEnvVar('CLOUDFLARE_AUTH_TOKEN');
            else setEnvVar('CLOUDFLARE_AUTH_TOKEN', prevCfToken);
            rmSync(root, { recursive: true, force: true });
        }
    }, 60_000);
});
