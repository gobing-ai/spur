import { SPUR_ENV_REGISTRY } from '@gobing-ai/spur-config';
import { parseYamlObject } from '@gobing-ai/ts-runtime';
import { configuredSecretValues, redactAndBound } from '../observability/agent-execution';

const SECRET_KEY_RE = /(?:secret|token|password|api[_-]?key|credential)/i;

/** Secret values known to this process: configured env secrets + registry secret vars. */
export function settingsSecrets(env: Record<string, string | undefined>, extra: readonly string[] = []): string[] {
    const registrySecrets = SPUR_ENV_REGISTRY.filter((entry) => entry.secret || SECRET_KEY_RE.test(entry.name))
        .map((entry) => env[entry.name])
        .filter((value): value is string => typeof value === 'string' && value.length >= 4);
    return [...new Set([...configuredSecretValues(env), ...registrySecrets, ...extra.filter((v) => v.length >= 4)])];
}

/** Secret values declared in config YAML (keys matching the secret key pattern). */
export function inlineSecretValues(yamlTexts: readonly string[]): string[] {
    const values: string[] = [];
    const walk = (node: unknown): void => {
        if (Array.isArray(node)) {
            for (const item of node) walk(item);
            return;
        }
        if (typeof node !== 'object' || node === null) return;
        for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
            if (typeof value === 'string' && SECRET_KEY_RE.test(key) && value.length >= 4) values.push(value);
            else walk(value);
        }
    };
    for (const text of yamlTexts) {
        try {
            walk(parseYamlObject(text));
        } catch {
            // Unreadable YAML is reported by the owning surface; it carries no extractable secret.
        }
    }
    return values;
}

/** Secret values declared inside an already-parsed config object (e.g. inline `api_key`). */
export function configSecretValues(config: unknown): string[] {
    const values: string[] = [];
    const walk = (node: unknown): void => {
        if (Array.isArray(node)) {
            for (const item of node) walk(item);
            return;
        }
        if (typeof node !== 'object' || node === null) return;
        for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
            if (typeof value === 'string' && SECRET_KEY_RE.test(key) && value.length >= 4) values.push(value);
            else walk(value);
        }
    };
    walk(config);
    return values;
}

function walkStrings(value: unknown, secrets: readonly string[]): unknown {
    if (typeof value === 'string') return redactAndBound(value, secrets, Number.POSITIVE_INFINITY);
    if (Array.isArray(value)) return value.map((item) => walkStrings(item, secrets));
    if (typeof value === 'object' && value !== null) {
        const out: Record<string, unknown> = {};
        for (const [key, entry] of Object.entries(value)) out[key] = walkStrings(entry, secrets);
        // Defence in depth: a secret env entry never carries a value past the boundary.
        if ((value as { secret?: unknown }).secret === true && 'value' in out) out.value = null;
        return out;
    }
    return value;
}

/** Redact every string in a settings payload before it leaves the server (A86 1625 R7). */
export function redactSettingsPayload<T>(payload: T, secrets: readonly string[]): T {
    return walkStrings(payload, secrets) as T;
}
