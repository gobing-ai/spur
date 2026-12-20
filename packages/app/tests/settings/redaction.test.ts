import { describe, expect, test } from 'bun:test';
import { configSecretValues, redactSettingsPayload, settingsSecrets } from '../../src/settings/redaction';

describe('settings redaction helpers', () => {
    test('redacts registry secret values and extra configured credential values', () => {
        const secrets = settingsSecrets({ SPUR_MCP_TOKEN: 'token-value-123456' }, ['custom-secret-value']);
        const payload: {
            value: string | null;
            other: string;
            plain: string;
            secretRow: { secret: boolean; value: string | null };
        } = {
            value: 'token-value-123456',
            other: 'custom-secret-value',
            plain: 'safe',
            secretRow: { secret: true, value: 'token-value-123456' },
        };
        expect(redactSettingsPayload(payload, secrets)).toEqual({
            value: '[REDACTED]',
            other: '[REDACTED]',
            plain: 'safe',
            secretRow: { secret: true, value: null },
        });
    });

    test('collects declared secret values from a parsed config object', () => {
        const values = configSecretValues({
            agent: { executors: [{ name: 'probe', apiKey: 'inline-secret-value' }] },
        });
        expect(values).toContain('inline-secret-value');
    });
});
