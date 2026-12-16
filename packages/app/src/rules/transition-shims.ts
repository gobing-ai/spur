/**
 * Transition-shim ledger check (task 0541, feature B2; absorbed as `spur rule check-shims` by A94 1412).
 *
 * A transition shim is a compatibility path that must survive the agent-role transition. Every shim
 * carries a source marker comment `@transition-shim(<id>)` so it is a grep target and a review
 * signal, and a manifest entry in `config/transition-shims.json` records who owns it and when it can
 * be removed.
 *
 * The gate is deliberately two-sided: a marker with no manifest entry FAILS, and a manifest entry
 * whose marker no longer appears in source FAILS. Without the second half the manifest would rot
 * into a permanent suppression list — the exact invisible-debt pattern this gate exists to end.
 *
 * Marker convention (docs/04_DESIGN.md §2.5):
 *   // @transition-shim(<id>) — <one line on what this keeps working>
 *   <id> matches ^[a-z0-9][a-z0-9-]*$ (lowercase kebab).
 * Markers live in production source roots (apps, packages, plugins, config, scripts, tooling). Docs
 * and test fixtures are not scanned — prose examples and gate-fixture marker text must not trip the
 * gate.
 *
 * The service returns findings; the `spur rule check-shims` transport renders them and owns the exit
 * code (0 pass, 1 findings, 2 usage).
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const MARKER_RE = /@transition-shim\(\s*([a-z0-9][a-z0-9-]*)\s*\)/g;
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

/** Directories never scanned for markers (build output, vendored, VCS internals).
 * `tests`/`test` are excluded too: a test fixture that mentions a marker id is
 * data exercising the gate, not a compatibility path — shims live in production
 * source, and only there do they need tracking. */
const SKIP_DIRS = new Set([
    'node_modules',
    '.git',
    'dist',
    'coverage',
    '.spur',
    'build',
    '.next',
    '.venv',
    '__pycache__',
    'vendors',
    '_legacy_reference',
    'artifacts',
    'tests',
    'test',
]);

const DEFAULT_ROOTS = ['apps', 'packages', 'plugins', 'config', 'scripts', 'tooling'];

/** One manifest record — every field is required (R1). */
interface ManifestEntry {
    id: string;
    wbs: string;
    file: string;
    keepsWorking: string;
    removalCondition: string;
}

interface Violation {
    kind: 'unregistered' | 'stale' | 'incomplete';
    id: string;
    message: string;
}

/** Default manifest, relative to the checked project root. */
export const DEFAULT_SHIM_MANIFEST = 'config/transition-shims.json';

const MARKER_NEEDLE = '@transition-shim(';
const MAX_SHIM_SCAN_BYTES = 2 * 1024 * 1024;

/** Walk a root and return marker id -> repo-relative files. Guards against symlink cycles. */
function scanMarkers(cwd: string, roots: string[]): Map<string, Set<string>> {
    const found = new Map<string, Set<string>>();
    const visitedDirs = new Set<string>();
    const walk = (dir: string): void => {
        let realDir: string;
        try {
            realDir = realpathSync(dir);
        } catch {
            return;
        }
        if (visitedDirs.has(realDir)) return;
        visitedDirs.add(realDir);
        let entries: string[];
        try {
            entries = readdirSync(dir);
        } catch {
            return; // unreadable or missing root — skip
        }
        for (const name of entries) {
            if (SKIP_DIRS.has(name)) continue;
            const abs = join(dir, name);
            let st: ReturnType<typeof statSync>;
            try {
                st = statSync(abs);
            } catch {
                continue;
            }
            if (st.isDirectory()) {
                walk(abs);
                continue;
            }
            if (!st.isFile() || st.size > MAX_SHIM_SCAN_BYTES) continue;
            // Test files legitimately embed shim markers as fixtures; the gate's own
            // test lives beside it since the W1 relocation (1001).
            if (/\.test\.tsx?$/.test(name)) continue;
            let text: string;
            try {
                text = readFileSync(abs, 'utf8');
            } catch {
                continue; // binary or unreadable — markers are text only
            }
            // Fast substring rejection avoids regex allocation on 99.9% of source files.
            if (!text.includes(MARKER_NEEDLE)) continue;
            for (const m of text.matchAll(MARKER_RE)) {
                const id = m[1] as string;
                const file = relative(cwd, abs);
                const set = found.get(id) ?? new Set<string>();
                set.add(file);
                found.set(id, set);
            }
        }
    };
    for (const root of roots) walk(resolve(cwd, root));
    return found;
}

/** Load the manifest; a missing file degrades to no entries (fail-open). */
function loadManifest(path: string): { entries: ManifestEntry[]; raw: string | null } {
    if (!existsSync(path)) return { entries: [], raw: null };
    const raw = readFileSync(path, 'utf8');
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch (error) {
        return { entries: [], raw: `malformed JSON at ${path}: ${String(error)}` };
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { entries: [], raw: `${path}: manifest root must be a JSON object` };
    }
    const entries = (parsed as { entries?: unknown }).entries;
    if (!Array.isArray(entries)) return { entries: [], raw: `${path}: missing "entries" array` };
    return { entries: entries as ManifestEntry[], raw: null };
}

function validateEntry(e: unknown, violations: Violation[]): string | null {
    if (e === null || typeof e !== 'object' || Array.isArray(e)) {
        violations.push({
            kind: 'incomplete',
            id: '<invalid>',
            message: 'manifest entry must be a non-null object',
        });
        return '<invalid>';
    }
    const entry = e as Partial<ManifestEntry>;
    const field = (key: keyof ManifestEntry, value: unknown, why: string): void => {
        if (typeof value !== 'string' || value.trim() === '') {
            violations.push({
                kind: 'incomplete',
                id: typeof entry.id === 'string' ? entry.id : '<missing>',
                message: `manifest entry ${JSON.stringify(entry.id ?? null)} is missing required field "${key}"${why}`,
            });
        }
    };
    field('id', entry.id, '');
    field('wbs', entry.wbs, ` in entry ${JSON.stringify(entry.id ?? null)}`);
    field('file', entry.file, ` in entry ${JSON.stringify(entry.id ?? null)}`);
    field('keepsWorking', entry.keepsWorking, ` in entry ${JSON.stringify(entry.id ?? null)}`);
    field('removalCondition', entry.removalCondition, ` in entry ${JSON.stringify(entry.id ?? null)}`);
    if (typeof entry.id === 'string' && entry.id !== '' && !ID_RE.test(entry.id)) {
        violations.push({
            kind: 'incomplete',
            id: entry.id,
            message: `manifest entry id ${JSON.stringify(entry.id)} is not lowercase-kebab (^[a-z0-9][a-z0-9-]*$)`,
        });
    }
    return typeof entry.id === 'string' ? entry.id : '<missing>';
}

/** One shim-ledger violation, shaped for the `--json` findings envelope and the text renderer. */
export type ShimViolation = Violation;

/** Options for {@link checkShims}. */
export interface CheckShimsOptions {
    /** Project root; every path below resolves against it. */
    cwd: string;
    /** Manifest path relative to `cwd` (default `config/transition-shims.json`). */
    manifest?: string;
    /** Roots scanned for markers, relative to `cwd` (default the six production roots). */
    roots?: readonly string[];
}

/** Result of the two-sided check. */
export interface CheckShimsResult {
    ok: boolean;
    violations: ShimViolation[];
    /** One-line ledger summary, always produced (pass or fail). */
    summary: string;
}

/**
 * Validate the shim ledger in both directions. A missing manifest passes (a project that declares no
 * shims has nothing to track); an unparsable one refuses.
 */
export function checkShims(options: CheckShimsOptions): CheckShimsResult {
    const { cwd } = options;
    const manifest = options.manifest ?? DEFAULT_SHIM_MANIFEST;
    const roots = [...(options.roots ?? DEFAULT_ROOTS)];
    const manifestPath = resolve(cwd, manifest);
    const { entries, raw } = loadManifest(manifestPath);
    const violations: ShimViolation[] = [];
    const incomplete = new Set<string>();

    if (raw !== null) {
        violations.push({ kind: 'incomplete', id: '<manifest>', message: raw });
        return {
            ok: false,
            violations,
            summary: 'transition-shims: manifest unreadable — refusing to pass',
        };
    }

    const seenManifestIds = new Set<string>();
    const validEntries: ManifestEntry[] = [];
    for (const e of entries) {
        const before = violations.length;
        const entryId = validateEntry(e, violations);
        if (violations.length > before) {
            if (entryId !== null) incomplete.add(entryId);
            continue;
        }
        const valid = e as ManifestEntry;
        if (seenManifestIds.has(valid.id)) {
            violations.push({
                kind: 'incomplete',
                id: valid.id,
                message: `duplicate manifest entry id ${JSON.stringify(valid.id)} in ${manifest}`,
            });
            incomplete.add(valid.id);
            continue;
        }
        seenManifestIds.add(valid.id);
        validEntries.push(valid);
    }

    const markers = scanMarkers(cwd, roots);
    const observedIds = new Set(markers.keys());
    const manifestIds = new Set(validEntries.filter((e) => !incomplete.has(e.id)).map((e) => e.id));

    for (const [id, files] of markers) {
        if (manifestIds.has(id)) continue;
        const file = [...files].sort().join(', ');
        violations.push({
            kind: 'unregistered',
            id,
            message: `new unregistered shim @transition-shim(${id}) in ${file} — add an entry to ${manifest} or remove the marker`,
        });
    }
    for (const e of validEntries) {
        if (incomplete.has(e.id)) continue;
        if (!observedIds.has(e.id)) {
            violations.push({
                kind: 'stale',
                id: e.id,
                message: `stale manifest entry ${e.id} (wbs ${e.wbs}) — @transition-shim(${e.id}) no longer appears in source; remove the entry, its removal condition was: ${e.removalCondition}`,
            });
        }
    }

    const unregistered = violations.filter((v) => v.kind === 'unregistered');
    const stale = violations.filter((v) => v.kind === 'stale');
    const incompleteCount = violations.filter((v) => v.kind === 'incomplete').length;
    const noun = entries.length === 1 ? 'entry' : 'entries';
    const ok = violations.length === 0;
    return {
        ok,
        violations,
        summary:
            `transition-shims: ${markers.size} marker(s) observed, ${entries.length} manifest ${noun} baselined, ` +
            `${unregistered.length} new, ${stale.length} stale, ${incompleteCount} incomplete — ${ok ? 'PASS' : 'FAIL'}`,
    };
}
