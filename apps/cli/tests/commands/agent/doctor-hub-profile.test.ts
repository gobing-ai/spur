import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { main } from '../../../src';
import { createCapturedOutput } from '../../helpers';

/**
 * `spur agent doctor --hub-profile <path>` (task 1656 R6): opt-in, read-only hub probe through the
 * real CLI entry point — healthy, unauthenticated and malformed-profile paths, text and --json.
 */

let dir: string;
let hub: ReturnType<typeof Bun.serve>;
let hubUrl: string;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'spur-doctor-hub-'));
    // Declare one fleet member so doctor's text surface renders the member-delivery rows too.
    mkdirSync(join(dir, '.spur'), { recursive: true });
    writeFileSync(
        join(dir, '.spur', 'config.yaml'),
        [
            'version: "1.2"',
            'agent:',
            '  fleet:',
            '    members:',
            '      - id: coder',
            '        executor: claude',
            '',
        ].join('\n'),
    );
    hub = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch(req) {
            const url = new URL(req.url);
            if (url.pathname === '/api/health') {
                return Response.json({ ok: true });
            }
            const auth = req.headers.get('authorization') ?? '';
            if (auth !== 'Bearer hub-test-token') {
                return Response.json({ error: { code: 'UNAUTHENTICATED', message: 'no' } }, { status: 401 });
            }
            return Response.json({
                result: { callerId: 'hub-bot', scopes: ['mcp:read'], boundMember: { project: dir, member: 'm1' } },
            });
        },
    });
    hubUrl = `http://127.0.0.1:${hub.port}/mcp`;
});

afterEach(() => {
    hub.stop(true);
    removeEnvVar('SPUR_TEST_HUB_TOKEN');
    rmSync(dir, { recursive: true, force: true });
});

function writeProfile(overrides: Record<string, unknown> = {}): string {
    const path = join(dir, 'hub-profile.json');
    writeFileSync(
        path,
        JSON.stringify({
            schemaVersion: 1,
            hubMcpUrl: hubUrl,
            project: dir,
            credentialEnv: 'SPUR_TEST_HUB_TOKEN',
            ...overrides,
        }),
    );
    return path;
}

async function run(argv: string[]): Promise<{ code: number; messages: string[]; errors: string[] }> {
    const output = createCapturedOutput();
    const code = await main(argv, { cwd: dir, output });
    return { code, messages: output.messages, errors: output.errors };
}

describe('spur agent doctor --hub-profile (1656 R6)', () => {
    test('prints a healthy status line in text and a hubProfile object with --json', async () => {
        setEnvVar('SPUR_TEST_HUB_TOKEN', 'hub-test-token');
        const profile = writeProfile();
        const text = await run(['agent', 'doctor', '--hub-profile', profile]);
        const joined = text.messages.join('\n');
        expect(joined).toContain('hub profile probe (read-only)');
        expect(joined).toContain('status: healthy');
        expect(joined).toContain('fleet members (delivery each takes now):');
        expect(joined).toContain('  scopes: mcp:read');
        expect(joined).toContain('caller: hub-bot');
        expect(joined).not.toContain('hub-test-token');

        const json = await run(['agent', 'doctor', '--hub-profile', profile, '--json']);
        const line =
            json.messages
                .join('\n')
                .split('\n')
                .find((row) => row.startsWith('{"hubProfile"')) ?? '';
        const parsed = JSON.parse(line) as { hubProfile: { status: string; callerId: string } };
        expect(parsed.hubProfile.status).toBe('healthy');
        expect(parsed.hubProfile.callerId).toBe('hub-bot');
        expect(line).not.toContain('hub-test-token');
    });

    test('reports unauthenticated with exit 1 and a malformed profile as an error', async () => {
        removeEnvVar('SPUR_TEST_HUB_TOKEN');
        const profile = writeProfile();
        const unauth = await run(['agent', 'doctor', '--hub-profile', profile, '--json']);
        expect(unauth.code).toBe(1);
        const line =
            unauth.messages
                .join('\n')
                .split('\n')
                .find((row) => row.startsWith('{"hubProfile"')) ?? '';
        expect(JSON.parse(line).hubProfile.status).toBe('unauthenticated');

        const bad = join(dir, 'bad-profile.json');
        writeFileSync(bad, '{not json');
        const malformed = await run(['agent', 'doctor', '--hub-profile', bad]);
        expect(malformed.code).toBe(1);
        expect(malformed.errors.join('')).toContain('hub profile probe failed');
    });
});
