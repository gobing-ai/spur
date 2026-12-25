import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    bootstrapMachineLocalToken,
    ensureLocalToken,
    hasExplicitHome,
    localTokenPath,
    readLocalToken,
} from '../../src/services/local-token';

describe('machine-local token (G93 1704 R6 / 1705 R5)', () => {
    test('creates one 0600 token under HOME, reuses it, and refuses reads without a home', () => {
        const home = mkdtempSync(join(tmpdir(), 'spur-local-token-'));
        try {
            const env = { HOME: home };
            expect(hasExplicitHome(env)).toBe(true);
            expect(hasExplicitHome({})).toBe(false);
            expect(hasExplicitHome({ HOME: '   ' })).toBe(false);

            const created = ensureLocalToken(env);
            expect(created.length).toBeGreaterThanOrEqual(16);
            expect(statSync(localTokenPath(env)).mode & 0o777).toBe(0o600);
            expect(ensureLocalToken(env)).toBe(created);
            expect(readLocalToken(env)).toBe(created);
            expect(readLocalToken({})).toBeNull();
            expect(localTokenPath({ HOME: home })).toBe(join(home, '.config', 'spur', 'local-token'));
        } finally {
            rmSync(home, { recursive: true, force: true });
        }
    });

    test('an insecure or invalid token file stays unusable and bootstrap reports without the value', () => {
        const home = mkdtempSync(join(tmpdir(), 'spur-local-token-bad-'));
        try {
            const path = localTokenPath({ HOME: home });
            mkdirSync(join(home, '.config', 'spur'), { recursive: true });
            writeFileSync(path, 'short\n');
            expect(() => ensureLocalToken({ HOME: home })).toThrow(/invalid or insecure/);
            expect(readLocalToken({ HOME: home })).toBeNull();
            const warnings: string[] = [];
            expect(bootstrapMachineLocalToken({ HOME: home }, (message) => warnings.push(message))).toBeNull();
            expect(warnings).toHaveLength(1);
            expect(warnings[0]).not.toContain('short');
            expect(bootstrapMachineLocalToken({})).toBeNull();
        } finally {
            rmSync(home, { recursive: true, force: true });
        }
    });
});
