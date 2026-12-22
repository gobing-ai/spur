/**
 * A88 R1 / task 1670 — every class a wrapper class map names must exist in the installed CSS.
 *
 * The wrapper maps under `apps/web/src/components/ui/` are the only place component classes are
 * authored; a name daisyUI does not ship (27 in the 5.0.29/5.8.3 stylesheets) teaches callers a
 * variant that silently adds no class. The check reads the maps from source, so a renamed map
 * fails loudly instead of passing with nothing to scan.
 */
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const WEB_ROOT = join(import.meta.dir, '..', '..');
const WRAPPER_DIR = join(WEB_ROOT, 'src/components/ui');
const DAISYUI_CSS = join(WEB_ROOT, 'node_modules/daisyui/daisyui.css');

/** `const VARIANT_CLASSES = { bordered: 'card-bordered', … } as const;` readings. */
function classMaps(source: string): Array<{ map: string; entries: Array<{ key: string; className: string }> }> {
    const maps: Array<{ map: string; entries: Array<{ key: string; className: string }> }> = [];
    const mapRe = /const\s+([A-Z0-9_]*_CLASSES)\s*=\s*\{([\s\S]*?)\}\s*as const;/g;
    for (const match of source.matchAll(mapRe)) {
        const body = match[2] ?? '';
        const entries = [...body.matchAll(/(\w+)\s*:\s*'([^']+)'/g)].map((row) => ({
            key: row[1] as string,
            className: row[2] as string,
        }));
        maps.push({ map: match[1] as string, entries });
    }
    return maps;
}

/** daisyUI emits one `.class` selector per class it ships. */
function ships(css: string, className: string): boolean {
    return new RegExp(`\\.${className.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?![\\w-])`).test(css);
}

test('every wrapper class map names a class daisyUI ships', () => {
    const css = readFileSync(DAISYUI_CSS, 'utf-8');
    const files = [...new Bun.Glob('*.tsx').scanSync({ cwd: WRAPPER_DIR })].sort();
    const missing: string[] = [];
    let maps = 0;
    for (const file of files) {
        for (const map of classMaps(readFileSync(join(WRAPPER_DIR, file), 'utf-8'))) {
            maps += 1;
            for (const entry of map.entries) {
                if (!ships(css, entry.className)) {
                    missing.push(`${basename(file)} ${map.map}.${entry.key} -> ${entry.className}`);
                }
            }
        }
    }
    // A renamed or removed map must not let the scan pass with nothing checked.
    expect(maps).toBeGreaterThan(0);
    expect(missing).toEqual([]);
});
