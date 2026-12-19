// Builds docs/prototypes/settings-refactor/index.html: one offline file with Tailwind v4 + daisyUI 5
// compiled from apps/web's global.css, plus real decision catalogs and tracked config YAML read from disk.
// Run from the repo root: bun docs/prototypes/settings-refactor/src/build.ts
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { compile } from '../../../../apps/web/node_modules/tailwindcss/dist/lib.mjs';

const SRC = import.meta.dir;
const REPO = resolve(SRC, '../../../..');
const WEB = join(REPO, 'apps/web');
const OUT = resolve(SRC, '../index.html');

const read = (p: string) => readFile(p, 'utf8');
const [template, data, app, globalCss] = await Promise.all([
    read(join(SRC, 'template.html')),
    read(join(SRC, 'data.js')),
    read(join(SRC, 'app.js')),
    read(join(WEB, 'src/styles/global.css')),
]);

// Decision catalogs: shipped shared layer only (no .spur/decisions override exists in this repo).
const decisionDir = join(REPO, 'config/decisions');
const decisionFiles = [];
for (const file of (await readdir(decisionDir)).filter((f) => f.endsWith('.yaml')).sort()) {
    const raw = await read(join(decisionDir, file));
    const parsed = Bun.YAML.parse(raw) as {
        defaults?: Record<string, unknown>;
        decisions?: Record<string, Record<string, unknown>>;
    };
    const decisions = Object.entries(parsed.decisions ?? {}).map(([id, d]) => ({ id, ...d }));
    decisionFiles.push({
        file,
        path: `config/decisions/${file}`,
        layer: 'shared',
        defaults: parsed.defaults ?? null,
        raw,
        decisions,
    });
}

// Config tab samples: tracked templates only, never the operator's live ~/.config or .spur files.
const configFiles = [];
for (const [id, label, rel] of [
    ['global', 'Global config template', 'config/config.global.yaml'],
    ['project', 'Project config example', 'config/config.example.yaml'],
] as const) {
    configFiles.push({ id, label, path: rel, raw: await read(join(REPO, rel)) });
}

// `<\/` keeps injected YAML from closing the inline <script>.
const injected = `const INJECTED = ${JSON.stringify({ decisionFiles, configFiles, builtAt: new Date().toISOString() }).replaceAll('</', '<\\/')};\n`;
const script = `${injected}${data}\n${app}`;

// Candidate class tokens from markup and JS only; injected YAML would only bloat the CSS.
const candidates = new Set<string>();
for (const m of `${template}\n${data}\n${app}`.matchAll(/[A-Za-z0-9_:\-/[\].!#()%,]+/g)) {
    if (m[0].length >= 2 && m[0].length <= 80) candidates.add(m[0]);
}

const compiler = await compile(globalCss, {
    base: join(WEB, 'src/styles'),
    async loadStylesheet(id: string, base: string) {
        const p = id === 'tailwindcss' ? join(WEB, 'node_modules/tailwindcss/index.css') : resolve(base, id);
        return { path: p, base: resolve(p, '..'), content: await read(p) };
    },
    async loadModule(id: string) {
        if (id !== 'daisyui') throw new Error(`Unknown CSS module: ${id}`);
        const p = join(WEB, 'node_modules/daisyui/index.js');
        const mod = await import(p);
        return { path: p, base: resolve(p, '..'), module: mod.default ?? mod };
    },
});
const css = compiler.build([...candidates]);

const html = template.replace('/*__COMPILED_CSS__*/', () => css).replace('/*__APP_SCRIPT__*/', () => script);
await writeFile(OUT, html);
console.log(
    `Wrote ${OUT} (${html.length} bytes; css ${css.length}; ${decisionFiles.length} catalogs, ${decisionFiles.reduce((n, f) => n + f.decisions.length, 0)} decisions)`,
);
