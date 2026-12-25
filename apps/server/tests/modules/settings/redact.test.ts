import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { createApp } from '../../../src/bootstrap';
import type { ServerContext } from '../../../src/context';
import { inlineSecretValues, redactSettingsPayload, settingsSecrets } from '../../../src/modules/settings/redact';
import { withApiAuth } from '../../helpers/api-auth';

describe('settings redaction at the server boundary', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'spur-redact-cwd-'));
    const previousToken = getEnvVar('SPUR_MCP_TOKEN');
    const previousSkipGlobal = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
    const ENV_SECRET = 'secret-token-value-1';
    const INLINE_SECRET = 'abc123xyz';

    mkdirSync(join(cwd, '.spur'), { recursive: true });
    writeFileSync(
        join(cwd, '.spur', 'config.yaml'),
        [
            'name: redact-project',
            'agent:',
            '  executors:',
            '    - name: probe',
            `      api_key: ${INLINE_SECRET}`,
            '',
        ].join('\n'),
    );

    afterAll(() => {
        if (previousToken === undefined) removeEnvVar('SPUR_MCP_TOKEN');
        else setEnvVar('SPUR_MCP_TOKEN', previousToken);
        if (previousSkipGlobal === undefined) removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
        else setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', previousSkipGlobal);
        rmSync(cwd, { recursive: true, force: true });
    });

    test('general, effective config and /project/configs never carry a secret value', async () => {
        setEnvVar('SPUR_MCP_TOKEN', ENV_SECRET);
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
        const app = withApiAuth(createApp(undefined, { ctx: { cwd, fs: createNodeFileSystem(cwd) } as ServerContext }));

        const generalRes = await app.request('/api/project/settings/general');
        expect(generalRes.status).toBe(200);
        const generalBody = await generalRes.text();
        expect(generalBody).not.toContain(ENV_SECRET);
        const general = JSON.parse(generalBody) as {
            envVars: Array<{
                name: string;
                set: boolean;
                secret: boolean;
                value: string | null;
                length: number | null;
            }>;
        };
        const token = general.envVars.find((row) => row.name === 'SPUR_MCP_TOKEN');
        expect(token?.value).toBeNull();
        expect(token?.length).toBe(ENV_SECRET.length);

        const effectiveRes = await app.request('/api/project/settings/config/effective');
        expect(effectiveRes.status).toBe(200);
        const effectiveBody = await effectiveRes.text();
        expect(effectiveBody).not.toContain(INLINE_SECRET);
        const effective = JSON.parse(effectiveBody) as { rows: Array<{ key: string; value: string }> };
        const row = effective.rows.find((entry) => entry.key.endsWith('api_key'));
        expect(row?.value).toBe('[REDACTED]');

        const configsRes = await app.request('/api/project/configs');
        expect(configsRes.status).toBe(200);
        const configsBody = await configsRes.text();
        expect(configsBody).toContain('[REDACTED]');
        expect(configsBody).not.toContain(INLINE_SECRET);
        expect(await (await app.request('/api/configs')).json()).toEqual(JSON.parse(configsBody));
        expect(configsBody).not.toContain(ENV_SECRET);
    });

    test('walks arrays and nested maps, skips short values and unreadable YAML', () => {
        expect(inlineSecretValues(['decisions: [oops'])).toEqual([]);
        expect(
            inlineSecretValues(['agent:\n  executors:\n    - name: probe\n      token: abcd1234\n  small: xy']),
        ).toEqual(['abcd1234']);
        const input: {
            list: string[];
            nested: { value: string };
            secretRow: { secret: boolean; value: string | null };
        } = {
            list: ['abcd1234'],
            nested: { value: 'abcd1234' },
            secretRow: { secret: true, value: 'x' },
        };
        expect(redactSettingsPayload(input, settingsSecrets({}, ['abcd1234']))).toEqual({
            list: ['[REDACTED]'],
            nested: { value: '[REDACTED]' },
            secretRow: { secret: true, value: null },
        });
    });
});
