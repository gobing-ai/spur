import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SPUR_ENV_REGISTRY } from '../src/env-registry';
import { SPUR_ENV_VARS } from '../src/index';

function findRepoRoot(start: string): string {
    let dir = resolve(start);
    while (!existsSync(join(dir, 'bun.lock'))) {
        const parent = resolve(dir, '..');
        if (parent === dir) return start;
        dir = parent;
    }
    return dir;
}

function walkSource(dir: string, out: string[]): void {
    for (const name of readdirSync(dir)) {
        if (name === 'node_modules') continue;
        const full = join(dir, name);
        const stat = statSync(full);
        if (stat.isDirectory()) walkSource(full, out);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
    }
}

/** Patterns that read an env var value by name — the guard's declared read surface. */
const READ_PATTERNS = [
    /\benv\.(SPUR_[A-Z0-9_]+)/g,
    /\benv\[['"](SPUR_[A-Z0-9_]+)['"]\]/g,
    /\bprocess\.env\.(SPUR_[A-Z0-9_]+)/g,
    /\bBun\.env\.(SPUR_[A-Z0-9_]+)/g,
    /getEnvVar\(\s*['"](SPUR_[A-Z0-9_]+)['"]/g,
];

describe('SPUR_ENV_REGISTRY', () => {
    test('covers every SPUR_ENV_VARS value with unique keys and names', () => {
        const names = new Set(SPUR_ENV_REGISTRY.map((entry) => entry.name));
        for (const value of Object.values(SPUR_ENV_VARS)) {
            expect(names.has(value)).toBe(true);
        }
        expect(names.size).toBe(SPUR_ENV_REGISTRY.length);
        expect(new Set(SPUR_ENV_REGISTRY.map((entry) => entry.key)).size).toBe(SPUR_ENV_REGISTRY.length);
        for (const entry of SPUR_ENV_REGISTRY) {
            expect(entry.purpose.length).toBeGreaterThan(0);
        }
    });

    test('every SPUR_* env read in product code is registered', () => {
        const root = findRepoRoot(process.cwd());
        const registered = new Set(SPUR_ENV_REGISTRY.map((entry) => entry.name));
        const files: string[] = [];
        for (const parent of ['apps', 'packages']) {
            const parentDir = join(root, parent);
            if (!existsSync(parentDir)) continue;
            for (const app of readdirSync(parentDir)) {
                const src = join(parentDir, app, 'src');
                if (existsSync(src) && statSync(src).isDirectory()) walkSource(src, files);
            }
        }
        expect(files.length).toBeGreaterThan(0);
        const violations: string[] = [];
        for (const file of files) {
            const content = readFileSync(file, 'utf8');
            for (const pattern of READ_PATTERNS) {
                for (const match of content.matchAll(pattern)) {
                    const name = match[1] as string;
                    if (name.startsWith('SPUR_TEST_')) continue;
                    if (!registered.has(name)) violations.push(`${file}: ${name}`);
                }
            }
        }
        expect(violations).toEqual([]);
    });
});
