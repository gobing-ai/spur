import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { createPrivateRegularFileExclusive, readPrivateRegularFile } from '@gobing-ai/spur-domain';

/**
 * The machine-local operator token (G93 1704 R6): random, created on first use in
 * `~/.config/spur/local-token` (0600; `HOME`/`USERPROFILE` override). Shared by the server
 * guard and the app-owned loopback HTTP client (G93 1705 R5) so both read one credential.
 */

/** True when the supplied environment map explicitly names a home directory. */
export function hasExplicitHome(env: Record<string, string | undefined>): boolean {
    return (
        (env.HOME !== undefined && env.HOME.trim() !== '') ||
        (env.USERPROFILE !== undefined && env.USERPROFILE.trim() !== '')
    );
}

/** The machine-local operator token path: `~/.config/spur/local-token`. */
export function localTokenPath(env: Record<string, string | undefined> = getEnvVars()): string {
    const home = env.HOME?.trim() || env.USERPROFILE?.trim() || homedir();
    return join(home, '.config', 'spur', 'local-token');
}

const LOCAL_TOKEN_PATTERN = /^[\x21-\x7e]{16,}$/;

function validateLocalTokenText(text: string): string | null {
    const trimmed = text.trim();
    return LOCAL_TOKEN_PATTERN.test(trimmed) ? trimmed : null;
}

/** Validate an existing local-token file; reports presence separately so creation can fail closed. */
function inspectLocalToken(path: string): { token: string | null; exists: boolean } {
    const read = readPrivateRegularFile(path);
    if (read.kind === 'ok') return { token: validateLocalTokenText(read.text), exists: true };
    return { token: null, exists: read.kind !== 'absent' };
}

/**
 * Ensure the machine-local operator token exists once with mode 0600 (exclusive creation) and
 * return it. An existing readable token is reused; an invalid or insecure file fails closed.
 */
export function ensureLocalToken(env: Record<string, string | undefined> = getEnvVars()): string {
    const path = localTokenPath(env);
    const existing = inspectLocalToken(path);
    if (existing.token !== null) return existing.token;
    if (existing.exists) {
        throw new Error(
            `machine-local token at ${path} is invalid or insecure (expected a readable 0600 regular file)`,
        );
    }
    const token = randomBytes(32).toString('hex');
    createPrivateRegularFileExclusive(path, `${token}\n`);
    const result = inspectLocalToken(path).token;
    if (result === null) {
        throw new Error(
            `machine-local token at ${path} is invalid or insecure (expected a readable 0600 regular file)`,
        );
    }
    return result;
}

/** Read the machine-local token for authentication; invalid/insecure files fail closed (null). */
export function readLocalToken(env: Record<string, string | undefined> = getEnvVars()): string | null {
    if (!hasExplicitHome(env)) return null;
    return inspectLocalToken(localTokenPath(env)).token;
}

/**
 * Bootstrap the machine-local token at process startup when the environment names a home
 * directory. Hermetic test slices pass synthetic env maps without HOME and create no file; an
 * invalid or insecure existing file is logged (no value) and remains unusable (fail closed).
 */
export function bootstrapMachineLocalToken(
    env: Record<string, string | undefined>,
    warn?: (message: string, detail?: Record<string, unknown>) => void,
): string | null {
    if (!hasExplicitHome(env)) return null;
    try {
        return ensureLocalToken(env);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        warn?.('machine-local token unavailable; local calls cannot use it', { error: message });
        return null;
    }
}
