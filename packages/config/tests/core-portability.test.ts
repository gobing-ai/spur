/**
 * Guard: the `@gobing-ai/spur-config` core entry (`.` → `src/index.ts`) stays Cloudflare
 * Workers-safe (ADR-027). The last violation was a re-export of the Node-only
 * `./projects` / `./slash-commands` modules from the core (F-0017, task 1506); those
 * live on the `./loader` subpath instead.
 *
 * The check walks the STATIC local import graph from `src/index.ts`, so a new
 * `export * from './node-only-thing'` fails here instead of at miniflare runtime.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const SRC_DIR = resolve(import.meta.dir, '..', 'src');
const CORE_ENTRY = join(SRC_DIR, 'index.ts');

/** Every specifier a module statically imports or re-exports. */
function staticSpecifiers(file: string): string[] {
    const text = readFileSync(file, 'utf8');
    const specifiers: string[] = [];
    // `from '<spec>'` covers import/export ... from and `import type`; the bare form covers `import '<spec>'`;
    // `import('<spec>')` covers dynamic imports, which miniflare also has to resolve.
    for (const match of text.matchAll(/(?:from\s+|import\s*\(?\s*)['"]([^'"]+)['"]/g)) {
        const specifier = match[1];
        if (specifier === undefined) continue;
        specifiers.push(specifier);
    }
    return specifiers;
}

/** Resolve a local specifier (`./x`, `./x.ts`) against the importing file's directory. */
function resolveLocal(from: string, specifier: string): string {
    const base = join(dirname(from), specifier);
    return base.endsWith('.ts') ? base : `${base}.ts`;
}

/** Transitive set of local files reachable from the core entry. */
function localGraph(entry: string): { files: string[]; offenders: string[] } {
    const files: string[] = [];
    const offenders: string[] = [];
    const seen = new Set<string>();
    const queue = [entry];
    while (queue.length > 0) {
        const file = queue.pop() as string;
        if (seen.has(file)) continue;
        seen.add(file);
        files.push(file);
        for (const specifier of staticSpecifiers(file)) {
            if (specifier.startsWith('./') || specifier.startsWith('../')) {
                queue.push(resolveLocal(file, specifier));
                continue;
            }
            if (specifier.startsWith('node:') || specifier.startsWith('bun:') || specifier === 'yaml') {
                offenders.push(`${file.slice(SRC_DIR.length + 1)} → ${specifier}`);
            }
        }
    }
    return { files, offenders };
}

describe('@gobing-ai/spur-config core portability (ADR-027)', () => {
    test('core graph imports no node:*, bun:* or yaml', () => {
        const { files, offenders } = localGraph(CORE_ENTRY);
        expect(files.length).toBeGreaterThan(1);
        expect(offenders).toEqual([]);
    });

    test('./projects and ./slash-commands are not re-exported from the core', () => {
        const coreSpecifiers = staticSpecifiers(CORE_ENTRY);
        expect(coreSpecifiers).not.toContain('./projects');
        expect(coreSpecifiers).not.toContain('./slash-commands');
    });
});
