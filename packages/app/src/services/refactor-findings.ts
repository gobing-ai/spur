/**
 * Deterministic refactor finding validation, scope/focus resolution, fix-policy eligibility and
 * sealed plan/approval identity (feature D97, task 1651 R1/R2/R3).
 *
 * This module owns only the deterministic half of a workflow-owned refactor run: it validates the
 * legacy bare-array findings artifact against the real scoped tree, deduplicates compatible
 * findings, ranks them deterministically, resolves the trusted check command and seals an exact
 * finding plan digest for explicit host approval and later revalidation. It never executes the
 * trusted check or applies a patch — workflow orchestration and guarded apply/rollback belong to
 * task 1652.
 *
 * Reused landed primitives: Zod (`parseSchema` precedent in improvement-review.ts), canonical JSON
 * and SHA-256 from `workflow/improvement/contract`, launch-command splitting from
 * `workflow/split-launch-command`, porcelain parsing from `services/git-context`, the
 * @gobing-ai/ts-runtime FileSystem/ProcessExecutor seams and Bun.file stat for the actual file mode.
 * The sealed-plan structure mirrors the single-target improvement-review precedent (frozen
 * preimage/after content, exact hashes, digest-bound explicit approval) without introducing a
 * generic multi-file apply engine.
 */
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createNodeFileSystem, type FileSystem, NodeSyncProcessExecutor } from '@gobing-ai/ts-runtime';
import { z } from 'zod';
import { canonicalJson, sha256 } from '../workflow/improvement/contract';
import { splitLaunchCommand } from '../workflow/split-launch-command';
import { parsePorcelainZRaw } from './git-context';

/** Focus enum order mirrors `refactor-finding.schema.json` prose order. */
export const REFACTOR_FOCUS_VALUES = ['api', 'architect', 'tests', 'ui'] as const;
/** Focus lens enum value from the shared refactor finding schema. */
export type RefactorFocus = (typeof REFACTOR_FOCUS_VALUES)[number];
/** Documented deterministic ranking lens order (tests → ui → api → architect). */
export const REFACTOR_FOCUS_ORDER = ['tests', 'ui', 'api', 'architect'] as const;
/** Severity enum values in P1–P4 order. */
export const REFACTOR_SEVERITY_VALUES = ['P1', 'P2', 'P3', 'P4'] as const;
/** Severity enum value from the shared refactor finding schema. */
export type RefactorSeverity = (typeof REFACTOR_SEVERITY_VALUES)[number];
/** Preservation enum values from the shared refactor finding schema. */
export const REFACTOR_PRESERVATION_VALUES = ['preserving', 'cutting', 'breaking'] as const;
/** Preservation classification enum value. */
export type RefactorPreservation = (typeof REFACTOR_PRESERVATION_VALUES)[number];
/** Fix eligibility enum values from the shared refactor finding schema. */
export const REFACTOR_ELIGIBILITY_VALUES = ['auto', 'confirm', 'suggest'] as const;
/** Fix eligibility enum value. */
export type RefactorEligibility = (typeof REFACTOR_ELIGIBILITY_VALUES)[number];
/** Finding lifecycle status enum values (host-owned after ingest). */
export const REFACTOR_STATUS_VALUES = ['open', 'applied', 'reverted', 'deferred', 'rejected'] as const;
/** Finding lifecycle status enum value. */
export type RefactorStatus = (typeof REFACTOR_STATUS_VALUES)[number];
/** Supported fix policy names. */
export const REFACTOR_FIX_POLICIES = ['none', 'blockers-first', 'all'] as const;
/** Fix policy name (none, blockers-first, all). */
export type RefactorFixPolicy = (typeof REFACTOR_FIX_POLICIES)[number];
/** Required finding fields enforced by the pinned legacy schema. */
export const REFACTOR_FINDING_REQUIRED_FIELDS = [
    'id',
    'focus',
    'severity',
    'rung',
    'title',
    'evidence',
    'preservation',
    'fix_eligibility',
    'proposal',
    'verify',
    'status',
] as const;
/** Canonical RF finding id pattern (RF-focus-nnn). */
export const REFACTOR_ID_PATTERN = /^RF-(api|architect|tests|ui)-[0-9]{3}$/;
/** Statuses after ingestion are run/host-owned; model-proposed findings must arrive open. */
export const REFACTOR_INGEST_STATUS: RefactorStatus = 'open';

/** Canonical severity rank: lower number is more severe. */
export const REFACTOR_SEVERITY_RANK: Record<RefactorSeverity, number> = { P1: 1, P2: 2, P3: 3, P4: 4 };
/** Eligibility strictness: suggest is strictest, auto is least strict. */
export const REFACTOR_ELIGIBILITY_STRICTNESS: Record<RefactorEligibility, number> = {
    auto: 0,
    confirm: 1,
    suggest: 2,
};
/** Deterministic focus ranking order used for tie-breaking. */
export const REFACTOR_FOCUS_RANK: Record<RefactorFocus, number> = {
    tests: 0,
    ui: 1,
    api: 2,
    architect: 3,
};

/** File/line evidence anchor for one finding. */
export interface RefactorEvidence {
    file: string;
    line: number;
}
/** Validated refactor finding row matching the shared schema. */
export interface RefactorFinding {
    id: string;
    focus: RefactorFocus;
    severity: RefactorSeverity;
    rung: string;
    title: string;
    evidence: RefactorEvidence[];
    preservation: RefactorPreservation;
    fix_eligibility: RefactorEligibility;
    proposal: string;
    verify: string;
    status: RefactorStatus;
}
/** Structured validation/policy error reported by the refactor contract. */
export interface RefactorFindingsError {
    code: string;
    message: string;
    findingId?: string;
    index?: number;
}

/** Resolved scope kind (explicit file, explicit directory or recent working tree). */
export type ScopeKind = 'file' | 'directory' | 'working-tree';
/** Concrete repo-contained scope resolved against the actual working tree. */
export interface ResolvedRefactorScope {
    /** Canonical realpath of the repository root. */
    root: string;
    kind: ScopeKind;
    /** Canonical repo-relative scope label (`'.'` for root/working-tree, else normalized path). */
    label: string;
    /** Sorted unique existing repo-relative paths inside the resolved scope. */
    files: string[];
}
/** Result of resolving a refactor scope. */
export type ScopeResolution =
    | { ok: true; scope: ResolvedRefactorScope }
    | { ok: false; errors: RefactorFindingsError[] };

/** Frozen content/mode/line snapshot for one scoped file. */
export interface ScopeFileSnapshot {
    sha256: string;
    mode: string;
    lineCount: number;
}
/** Frozen snapshot of all scoped files used for freshness checks. */
export interface ScopeSnapshot {
    files: Record<string, ScopeFileSnapshot>;
}

/** Resolved focus lens set, per-file counts and report line. */
export interface FocusResolution {
    requested: string;
    auto: boolean;
    lenses: RefactorFocus[];
    counts: Partial<Record<RefactorFocus, number>>;
    reportLine: string;
}
/** Result of resolving the requested focus lenses. */
export type FocusResolveResult = { ok: true; focus: FocusResolution } | { ok: false; errors: RefactorFindingsError[] };

/** Result of validating candidate findings against the current tree. */
export type RefactorValidationResult =
    | { ok: true; findings: RefactorFinding[] }
    | { ok: false; errors: RefactorFindingsError[] };

/** Minimal git command result consumed by the refactor validator. */
export interface GitRunResult {
    status: number;
    stdout: string;
}
/** Injected git runner signature for tests and host dependencies. */
export type RefactorGitRunner = (args: string[]) => GitRunResult;

const BOOKKEEPING_PREFIXES = [
    '.spur/run/',
    '.spur/memory/',
    '.spur/logs/',
    '.spur/context/',
    '.spur/tmp/',
    '.spur/worktrees/',
];
function isBookkeepingPath(path: string): boolean {
    return (
        path === '.spur' ||
        BOOKKEEPING_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
        path === '.spur/spur.db' ||
        path.startsWith('.spur/spur.db-')
    );
}

function defaultGitRunner(cwd: string): RefactorGitRunner {
    const executor = new NodeSyncProcessExecutor();
    return (args: string[]): GitRunResult => {
        const run = executor.runSync({ command: 'git', args, cwd });
        return { status: run.exitCode ?? 1, stdout: run.stdout ?? '' };
    };
}

function within(child: string, ancestor: string): boolean {
    return child === ancestor || child.startsWith(`${ancestor}${sep}`);
}

/** Focus glob table, ordered first match per file; fallback is architect. */
export const REFACTOR_FOCUS_GLOBS: ReadonlyArray<{ focus: RefactorFocus; globs: readonly string[] }> = [
    { focus: 'tests', globs: ['**/tests/**', '**/*.test.*', '**/*.spec.*', '**/__tests__/**'] },
    { focus: 'ui', globs: ['apps/web/**', '**/*.astro', '**/*.tsx', '**/*.jsx', '**/*.css', '**/*.vue'] },
    {
        focus: 'api',
        globs: [
            'packages/contracts/**',
            '**/routes/**',
            '**/openapi*',
            '**/*.proto',
            '**/*.graphql',
            'apps/cli/src/commands/**',
            'apps/server/src/**',
        ],
    },
];

function matchSegment(name: string, pattern: string): boolean {
    const escaped = pattern
        .split('*')
        .map((part) => part.replace(/[.+^${}()|[\]\\?]/g, '\\$&'))
        .join('.*');
    return new RegExp(`^${escaped}$`).test(name);
}
function matchGlobParts(pathParts: string[], pi: number, globParts: string[], gi: number): boolean {
    if (gi === globParts.length) return pi === pathParts.length;
    const segment = globParts[gi];
    if (segment === undefined) return false;
    if (segment === '**') {
        if (gi === globParts.length - 1) return true;
        for (let k = pi; k <= pathParts.length; k++) {
            if (matchGlobParts(pathParts, k, globParts, gi + 1)) return true;
        }
        return false;
    }
    if (pi >= pathParts.length) return false;
    const name = pathParts[pi];
    if (name === undefined || !matchSegment(name, segment)) return false;
    return matchGlobParts(pathParts, pi + 1, globParts, gi + 1);
}
/** Match one ordered focus glob against a repo-relative file path. */
export function matchRefactorFocusGlob(file: string, glob: string): boolean {
    return matchGlobParts(file.split('/'), 0, glob.split('/'), 0);
}
/** Deterministic first-match lens classification for one repo-relative file. */
export function classifyRefactorFocusFile(file: string): RefactorFocus {
    for (const row of REFACTOR_FOCUS_GLOBS) {
        if (row.globs.some((glob) => matchRefactorFocusGlob(file, glob))) return row.focus;
    }
    return 'architect';
}

/** Resolve the ordered focus lens set before any lens runs. */
export function resolveRefactorFocus(input: { focus?: string | null; files: readonly string[] }): FocusResolveResult {
    const raw = input.focus === undefined || input.focus === null ? 'auto' : input.focus;
    if (raw === 'auto') {
        if (input.files.length === 0) {
            return {
                ok: false,
                errors: [{ code: 'scope-empty', message: 'focus resolution requires a non-empty scope' }],
            };
        }
        const counts: Partial<Record<RefactorFocus, number>> = {};
        for (const file of input.files) {
            const lens = classifyRefactorFocusFile(file);
            counts[lens] = (counts[lens] ?? 0) + 1;
        }
        const lenses = REFACTOR_FOCUS_ORDER.filter((lens) => (counts[lens] ?? 0) > 0);
        const reportLine = `focus=auto → lenses: ${lenses.map((lens) => `${lens} (${counts[lens]} files)`).join(', ')}`;
        return { ok: true, focus: { requested: 'auto', auto: true, lenses, counts, reportLine } };
    }
    const requested = raw.trim();
    if (requested === '') {
        return { ok: false, errors: [{ code: 'focus-invalid', message: 'focus must not be empty' }] };
    }
    const tokens = requested.split(',').map((token) => token.trim());
    const lenses: RefactorFocus[] = [];
    for (const token of tokens) {
        if (token === '' || !(REFACTOR_FOCUS_VALUES as readonly string[]).includes(token)) {
            return {
                ok: false,
                errors: [{ code: 'focus-invalid', message: `unknown focus lens: ${JSON.stringify(token)}` }],
            };
        }
        const lens = token as RefactorFocus;
        if (lenses.includes(lens)) {
            return { ok: false, errors: [{ code: 'focus-invalid', message: `duplicate focus lens: ${lens}` }] };
        }
        lenses.push(lens);
    }
    return {
        ok: true,
        focus: {
            requested,
            auto: false,
            lenses,
            counts: {},
            reportLine: `focus=${requested} → lenses: ${lenses.join(', ')}`,
        },
    };
}

function normalizeScopeError(message: string): { ok: false; errors: RefactorFindingsError[] } {
    return { ok: false, errors: [{ code: 'scope-escape', message }] };
}

function canonicalFsPath(fs: FileSystem, abs: string): string | null {
    if (typeof fs.realPath !== 'function') return null;
    try {
        return fs.realPath(abs);
    } catch {
        return null;
    }
}

async function fsEntryExists(fs: FileSystem, abs: string): Promise<boolean> {
    return (await fs.stat(abs)) !== null;
}

async function resolveExplicitScope(
    root: string,
    raw: string,
    git: RefactorGitRunner,
    fs: FileSystem,
): Promise<ScopeResolution> {
    const trimmed = raw.trim();
    if (trimmed === '') return { ok: false, errors: [{ code: 'scope-empty', message: 'scope must not be empty' }] };
    const absolute = isAbsolute(trimmed) ? resolve(trimmed) : resolve(root, trimmed);
    if (!within(absolute, root)) return normalizeScopeError(`scope escapes repository root: ${raw}`);
    const rel = relative(root, absolute).split(sep).join('/') || '.';
    const real = canonicalFsPath(fs, absolute);
    if (real === null) {
        let listed: string[] = [];
        try {
            listed = await fs.readDir(dirname(absolute));
        } catch {
            listed = [];
        }
        if (listed.includes(basename(absolute))) {
            return normalizeScopeError(`scope path is a dangling symlink: ${raw}`);
        }
        return { ok: false, errors: [{ code: 'scope-not-found', message: `scope path does not exist: ${raw}` }] };
    }
    if (real !== absolute) {
        if (!within(real, root)) return normalizeScopeError(`scope resolves outside repository root: ${raw}`);
        return normalizeScopeError(`scope path crosses a symlink: ${raw}`);
    }
    const stat = await fs.stat(absolute);
    if (stat === null) {
        return { ok: false, errors: [{ code: 'scope-not-found', message: `scope path does not exist: ${raw}` }] };
    }
    if (stat.isFile()) {
        return { ok: true, scope: { root, kind: 'file', label: rel, files: [rel] } };
    }
    if (!stat.isDirectory()) {
        return {
            ok: false,
            errors: [{ code: 'scope-not-regular', message: `scope path is not a regular file or directory: ${raw}` }],
        };
    }
    const listed = git(['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', rel]);
    if (listed.status !== 0) {
        return {
            ok: false,
            errors: [{ code: 'scope-git-failed', message: `git ls-files failed (status ${listed.status})` }],
        };
    }
    const candidates = listed.stdout
        .split('\u0000')
        .map((path) => path.trim())
        .filter((path) => path.length > 0 && !isBookkeepingPath(path));
    const files: string[] = [];
    for (const path of candidates) {
        if (await fsEntryExists(fs, join(root, ...path.split('/')))) files.push(path);
    }
    files.sort();
    if (files.length === 0)
        return { ok: false, errors: [{ code: 'scope-empty', message: `scope resolved to no files: ${raw}` }] };
    return { ok: true, scope: { root, kind: 'directory', label: rel, files } };
}

/**
 * Resolve `--scope` to canonical existing in-scope files. Omitted scope = recent staged/unstaged/
 * untracked changed paths relative HEAD (bookkeeping filtered). Empty/escaping/nonexistent scope is
 * a resolve-phase error and never widens to the whole repo.
 */
export async function resolveRefactorScope(input: {
    workdir: string;
    scope?: string | null;
    git?: RefactorGitRunner;
    fs?: FileSystem;
}): Promise<ScopeResolution> {
    const git = input.git ?? defaultGitRunner(input.workdir);
    const fs = input.fs ?? createNodeFileSystem(input.workdir);
    const top = git(['rev-parse', '--show-toplevel']);
    if (top.status !== 0) {
        return { ok: false, errors: [{ code: 'not-a-repo', message: 'workdir is not inside a Git repository' }] };
    }
    const root = canonicalFsPath(fs, top.stdout.trim());
    if (root === null) {
        return { ok: false, errors: [{ code: 'not-a-repo', message: 'repository root could not be canonicalized' }] };
    }
    if (input.scope !== undefined && input.scope !== null) {
        return resolveExplicitScope(root, input.scope, git, fs);
    }
    const status = git(['status', '--porcelain', '-z', '--untracked-files=all']);
    if (status.status !== 0) {
        return {
            ok: false,
            errors: [{ code: 'scope-git-failed', message: `git status failed (status ${status.status})` }],
        };
    }
    const candidates = parsePorcelainZRaw(status.stdout, isBookkeepingPath);
    const files: string[] = [];
    for (const path of candidates) {
        if (await fsEntryExists(fs, join(root, ...path.split('/')))) files.push(path);
    }
    files.sort();
    if (files.length === 0) {
        return {
            ok: false,
            errors: [{ code: 'scope-empty', message: 'working tree has no changed paths relative HEAD' }],
        };
    }
    return { ok: true, scope: { root, kind: 'working-tree', label: '.', files } };
}

function lineCountOf(text: string): number {
    if (text.length === 0) return 0;
    const parts = text.split('\n');
    return text.endsWith('\n') ? parts.length - 1 : parts.length;
}

async function modeOf(abs: string): Promise<string> {
    const stats = await Bun.file(abs).stat();
    return (stats.mode & 0o777).toString(8).padStart(4, '0');
}

interface PhysicalFile {
    content: string;
    sha256: string;
    mode: string;
    lineCount: number;
}
type PhysicalFileResult = { ok: true; file: PhysicalFile } | { ok: false; errors: RefactorFindingsError[] };

/**
 * Inspect an actual current repo-relative file physically: reject traversal, symlink ancestors or
 * symlink targets (with escape distinction), directories/FIFOs, and binary/non-UTF-8 content.
 */
async function inspectRegularTextFile(root: string, relPath: string, fs: FileSystem): Promise<PhysicalFileResult> {
    const segments = relPath.split('/');
    if (
        segments.length === 0 ||
        segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')
    ) {
        return { ok: false, errors: [{ code: 'path-invalid', message: `path is not normalized: ${relPath}` }] };
    }
    const abs = join(root, ...segments);
    if (!within(abs, root)) {
        return { ok: false, errors: [{ code: 'path-escape', message: `path escapes repository root: ${relPath}` }] };
    }
    const real = canonicalFsPath(fs, abs);
    const stat = await fs.stat(abs);
    if (real === null || stat === null) {
        if (real === null) {
            let listed: string[] = [];
            try {
                listed = await fs.readDir(dirname(abs));
            } catch {
                listed = [];
            }
            if (listed.includes(basename(abs))) {
                return {
                    ok: false,
                    errors: [
                        { code: 'symlink-escape', message: `dangling symlink: ${relPath}` },
                        { code: 'non-regular-file', message: `symlink is not a regular file: ${relPath}` },
                    ],
                };
            }
        }
        return { ok: false, errors: [{ code: 'file-missing', message: `file does not exist: ${relPath}` }] };
    }
    if (real !== abs) {
        const errors: RefactorFindingsError[] = [];
        if (!within(real, root)) {
            errors.push({ code: 'symlink-escape', message: `symlink resolves outside repository root: ${relPath}` });
        }
        errors.push({
            code: 'non-regular-file',
            message: `symlink ancestor/target is not a regular file: ${relPath}`,
        });
        return { ok: false, errors };
    }
    if (!stat.isFile()) {
        return { ok: false, errors: [{ code: 'non-regular-file', message: `path is not a regular file: ${relPath}` }] };
    }
    const text = await fs.readFile(abs);
    if (text.includes('\u0000') || text.includes('\uFFFD')) {
        return { ok: false, errors: [{ code: 'binary-file', message: `file is binary/non-UTF-8: ${relPath}` }] };
    }
    return {
        ok: true,
        file: { content: text, sha256: sha256(text), mode: await modeOf(abs), lineCount: lineCountOf(text) },
    };
}

/** Capture the frozen scope snapshot against the current actual files. */
export async function captureScopeSnapshot(
    scope: ResolvedRefactorScope,
    fs: FileSystem = createNodeFileSystem(scope.root),
): Promise<ScopeSnapshot> {
    const files: Record<string, ScopeFileSnapshot> = {};
    for (const path of scope.files) {
        const inspected = await inspectRegularTextFile(scope.root, path, fs);
        if (!inspected.ok) continue;
        files[path] = {
            sha256: inspected.file.sha256,
            mode: inspected.file.mode,
            lineCount: inspected.file.lineCount,
        };
    }
    return { files };
}

const nonEmptyText = z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0, { message: 'must not be blank' });
const evidenceEntrySchema = z
    .object({
        file: nonEmptyText,
        line: z.number().int().min(1),
    })
    .strict();
const refactorFindingSchema = z
    .object({
        id: z.string().regex(REFACTOR_ID_PATTERN),
        focus: z.enum(REFACTOR_FOCUS_VALUES),
        severity: z.enum(REFACTOR_SEVERITY_VALUES),
        rung: nonEmptyText,
        title: nonEmptyText,
        evidence: z.array(evidenceEntrySchema).min(1),
        preservation: z.enum(REFACTOR_PRESERVATION_VALUES),
        fix_eligibility: z.enum(REFACTOR_ELIGIBILITY_VALUES),
        proposal: nonEmptyText,
        verify: nonEmptyText,
        status: z.enum(REFACTOR_STATUS_VALUES),
    })
    .strict();
const refactorFindingsArtifactSchema = z.array(refactorFindingSchema);

const ENUM_FIELDS: Record<string, readonly string[]> = {
    focus: REFACTOR_FOCUS_VALUES,
    severity: REFACTOR_SEVERITY_VALUES,
    preservation: REFACTOR_PRESERVATION_VALUES,
    fix_eligibility: REFACTOR_ELIGIBILITY_VALUES,
    status: REFACTOR_STATUS_VALUES,
};
const TEXT_FIELDS = new Set(['rung', 'title', 'proposal', 'verify']);

interface IssueLike {
    code: string;
    path: ReadonlyArray<PropertyKey>;
    message: string;
    keys?: string[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function mapSchemaIssue(issue: IssueLike, rawArtifact: unknown): RefactorFindingsError {
    const path = issue.path;
    if (path.length === 0 || typeof path[0] !== 'number') {
        if (issue.code === 'invalid_type') return { code: 'not-array', message: issue.message };
        if (issue.code === 'unrecognized_keys') {
            return { code: `unexpected-key:${(issue.keys ?? []).join(',')}`, message: issue.message };
        }
        return { code: `schema:${issue.code}`, message: issue.message };
    }
    const index = path[0];
    const rawRow = Array.isArray(rawArtifact) ? asRecord(rawArtifact[index]) : null;
    const field = typeof path[1] === 'string' ? path[1] : undefined;
    const message = issue.message;
    if (issue.code === 'unrecognized_keys') {
        const keys = (issue.keys ?? []).join(',');
        const scope = typeof path[2] === 'number' ? 'evidence.' : '';
        return { code: `unexpected-key:${scope}${keys}`, message, index };
    }
    if (field !== undefined && rawRow !== null && !(field in rawRow)) {
        return { code: `missing-required-key:${field}`, message, index };
    }
    if (field !== undefined && ENUM_FIELDS[field] !== undefined && issue.code === 'invalid_value') {
        const rawValue = rawRow !== null ? rawRow[field] : undefined;
        return { code: `enum:${field}=${String(rawValue)}`, message, index };
    }
    if (field === 'id' && issue.code === 'invalid_format') {
        return { code: 'id-pattern', message, index };
    }
    if (field !== undefined && TEXT_FIELDS.has(field) && path.length === 2 && issue.code === 'too_small') {
        return { code: `empty-string:${field}`, message, index };
    }
    if (field !== undefined && TEXT_FIELDS.has(field) && path.length === 2 && issue.code === 'custom') {
        return { code: `empty-string:${field}`, message, index };
    }
    if (field === 'evidence' && path.length === 2 && issue.code === 'too_small') {
        return { code: 'evidence-empty', message, index };
    }
    if (field === 'evidence' && typeof path[2] === 'number') {
        const itemField = typeof path[3] === 'string' ? path[3] : undefined;
        if (itemField === 'file') {
            return { code: 'empty-string:evidence.file', message, index };
        }
        if (itemField === 'line') {
            return { code: 'anchor-line-invalid', message, index };
        }
        return { code: `schema:${issue.code}`, message, index };
    }
    if (field === undefined) return { code: 'not-array', message, index };
    return { code: `schema:${issue.code}:${field}`, message, index };
}

function normalizeEvidencePath(raw: string): { ok: true; path: string } | { ok: false; error: RefactorFindingsError } {
    if (raw.includes('\u0000') || raw.includes('\\')) {
        return {
            ok: false,
            error: {
                code: 'anchor-path-escape',
                message: `evidence path is not a normalized repo-relative path: ${raw}`,
            },
        };
    }
    if (raw.startsWith('/') || isAbsolute(raw)) {
        return {
            ok: false,
            error: { code: 'anchor-path-escape', message: `evidence path must be repository-relative: ${raw}` },
        };
    }
    const segments = raw.split('/');
    if (segments.includes('..')) {
        return {
            ok: false,
            error: { code: 'anchor-path-escape', message: `evidence path traverses outside scope: ${raw}` },
        };
    }
    if (segments.some((segment) => segment.length === 0 || segment === '.')) {
        return {
            ok: false,
            error: { code: 'anchor-path-not-normalized', message: `evidence path is not normalized: ${raw}` },
        };
    }
    return { ok: true, path: raw };
}

function mapEvidencePhysicalError(error: RefactorFindingsError, file: string): RefactorFindingsError {
    if (error.code === 'file-missing') {
        return { code: 'anchor-file-missing', message: `evidence file does not exist: ${file}` };
    }
    if (error.code === 'path-escape' || error.code === 'path-invalid') {
        return { code: 'anchor-path-escape', message: `evidence path invalid: ${file}` };
    }
    return { code: error.code, message: `${error.message}` };
}

async function validateFindingEvidence(
    finding: RefactorFinding,
    options: { scope: ResolvedRefactorScope; snapshot: ScopeSnapshot; fs: FileSystem },
): Promise<RefactorFindingsError[]> {
    const errors: RefactorFindingsError[] = [];
    for (const anchor of finding.evidence) {
        const normalized = normalizeEvidencePath(anchor.file);
        if (!normalized.ok) {
            errors.push({ ...normalized.error, findingId: finding.id });
            continue;
        }
        const path = normalized.path;
        const inspected = await inspectRegularTextFile(options.scope.root, path, options.fs);
        if (!inspected.ok) {
            for (const err of inspected.errors) {
                errors.push({ ...mapEvidencePhysicalError(err, path), findingId: finding.id });
            }
            continue;
        }
        if (anchor.line > inspected.file.lineCount) {
            errors.push({
                code: 'anchor-line-out-of-range',
                message: `line ${anchor.line} exceeds ${inspected.file.lineCount} lines of ${path}`,
                findingId: finding.id,
            });
            continue;
        }
        if (!options.scope.files.includes(path)) {
            errors.push({
                code: 'anchor-out-of-scope',
                message: `evidence file is outside resolved scope: ${path}`,
                findingId: finding.id,
            });
            continue;
        }
        const snapshot = options.snapshot.files[path];
        if (snapshot === undefined) {
            errors.push({
                code: 'stale-evidence-snapshot',
                message: `scope snapshot has no entry for ${path}`,
                findingId: finding.id,
            });
            continue;
        }
        if (snapshot.sha256 !== inspected.file.sha256 || snapshot.mode !== inspected.file.mode) {
            errors.push({
                code: 'stale-evidence-snapshot',
                message: `current content/mode of ${path} differs from the frozen scope snapshot`,
                findingId: finding.id,
            });
        }
    }
    return errors;
}

/** Parse raw findings JSON text before validation; malformed JSON is rejected, never coerced. */
export async function parseRefactorFindingsArtifact(
    text: string,
    options: {
        scope: ResolvedRefactorScope;
        snapshot: ScopeSnapshot;
        focusLenses?: readonly RefactorFocus[];
        fs?: FileSystem;
    },
): Promise<RefactorValidationResult> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        return {
            ok: false,
            errors: [
                { code: 'malformed-json', message: `findings artifact is not valid JSON: ${(error as Error).message}` },
            ],
        };
    }
    return validateRefactorFindings(parsed, options);
}

/**
 * Validate the bare findings array against the legacy schema and the actual current scoped tree:
 * strict fields/enums, unique canonical RF ids matching focus, open ingestion status, hard
 * preservation/severity rules, honest evidence anchors, scope containment and snapshot freshness.
 * Reject before any mutation; model-authored `verify` and `status` never authorize anything.
 */
export async function validateRefactorFindings(
    artifact: unknown,
    options: {
        scope: ResolvedRefactorScope;
        snapshot: ScopeSnapshot;
        focusLenses?: readonly RefactorFocus[];
        fs?: FileSystem;
    },
): Promise<RefactorValidationResult> {
    const parsed = refactorFindingsArtifactSchema.safeParse(artifact);
    if (!parsed.success) {
        const errors = parsed.error.issues.map((issue) => mapSchemaIssue(issue as IssueLike, artifact));
        return { ok: false, errors };
    }
    const fs = options.fs ?? createNodeFileSystem(options.scope.root);
    const findings = parsed.data as RefactorFinding[];
    const errors: RefactorFindingsError[] = [];
    const seenIds = new Set<string>();
    for (let index = 0; index < findings.length; index++) {
        const finding = findings[index];
        if (finding === undefined) continue;
        const idFocus = REFACTOR_ID_PATTERN.exec(finding.id)?.[1];
        if (idFocus !== finding.focus) {
            errors.push({
                code: 'id-focus-mismatch',
                message: `id ${finding.id} declares focus ${String(idFocus)} but row focus is ${finding.focus}`,
                findingId: finding.id,
                index,
            });
        }
        if (seenIds.has(finding.id)) {
            errors.push({
                code: `duplicate-id:${finding.id}`,
                message: `duplicate finding id ${finding.id}`,
                findingId: finding.id,
                index,
            });
        }
        seenIds.add(finding.id);
        if (options.focusLenses !== undefined && !options.focusLenses.includes(finding.focus)) {
            errors.push({
                code: 'focus-not-resolved',
                message: `finding focus ${finding.focus} is not in the resolved lens set`,
                findingId: finding.id,
                index,
            });
        }
        if (finding.status !== REFACTOR_INGEST_STATUS) {
            errors.push({
                code: 'status-not-open-on-ingest',
                message: `model-proposed findings must enter with status open (got ${finding.status})`,
                findingId: finding.id,
                index,
            });
        }
        const destructive = finding.preservation === 'cutting' || finding.preservation === 'breaking';
        if (destructive && finding.severity !== 'P1' && finding.severity !== 'P2') {
            errors.push({
                code: 'cutting-breaking-below-P2',
                message: `${finding.preservation} findings can never be below P2 (got ${finding.severity})`,
                findingId: finding.id,
                index,
            });
        }
        if (destructive && finding.fix_eligibility === 'auto') {
            errors.push({
                code: 'cutting-breaking-never-auto',
                message: `${finding.preservation} findings can never be fix_eligibility auto`,
                findingId: finding.id,
                index,
            });
        }
        for (const err of await validateFindingEvidence(finding, { ...options, fs })) {
            errors.push({ ...err, index });
        }
    }
    if (errors.length > 0) return { ok: false, errors };
    return { ok: true, findings };
}

/** Canonical sorted/deduplicated anchor identity (file, line). */
export function canonicalAnchorIdentity(evidence: readonly RefactorEvidence[]): RefactorEvidence[] {
    const seen = new Set<string>();
    const unique: RefactorEvidence[] = [];
    for (const anchor of evidence) {
        const key = `${anchor.file}:${anchor.line}`;
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push({ file: anchor.file, line: anchor.line });
    }
    return unique.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
}

/** Dedupe key: canonical sorted anchor set + rung (legacy prose used an absent line span). */
export function canonicalAnchorKey(finding: Pick<RefactorFinding, 'evidence' | 'rung'>): string {
    return `${canonicalAnchorIdentity(finding.evidence)
        .map((anchor) => `${anchor.file}:${anchor.line}`)
        .join(',')}|${finding.rung}`;
}

function mergeCompatiblePartition(members: readonly RefactorFinding[]): RefactorFinding {
    const first = members[0];
    if (first === undefined) throw new Error('merge partition requires at least one finding');
    if (members.length === 1) return first;
    let severity = first.severity;
    let eligibility = first.fix_eligibility;
    for (const member of members) {
        if (REFACTOR_SEVERITY_RANK[member.severity] < REFACTOR_SEVERITY_RANK[severity]) severity = member.severity;
        if (REFACTOR_ELIGIBILITY_STRICTNESS[member.fix_eligibility] > REFACTOR_ELIGIBILITY_STRICTNESS[eligibility]) {
            eligibility = member.fix_eligibility;
        }
    }
    return {
        id: first.id,
        focus: first.focus,
        severity,
        rung: first.rung,
        title: first.title,
        evidence: canonicalAnchorIdentity(first.evidence),
        preservation: first.preservation,
        fix_eligibility: eligibility,
        proposal: first.proposal,
        verify: first.verify,
        status: first.status,
    };
}

/**
 * Merge duplicates sharing canonical anchor set + rung ONLY when proposal and preservation are
 * compatible: keep the first stable id, higher severity and strictest eligibility. Conflicting
 * proposals/preservation are preserved as distinct findings, never dropped.
 */
export function mergeRefactorFindings(findings: readonly RefactorFinding[]): RefactorFinding[] {
    const buckets = new Map<string, RefactorFinding[]>();
    for (const finding of findings) {
        const key = canonicalAnchorKey(finding);
        const bucket = buckets.get(key);
        if (bucket) bucket.push(finding);
        else buckets.set(key, [finding]);
    }
    const merged: RefactorFinding[] = [];
    for (const bucket of buckets.values()) {
        const partitions = new Map<string, RefactorFinding[]>();
        for (const finding of bucket) {
            const compatibility = `${finding.preservation}\u0000${finding.proposal.trim()}`;
            const partition = partitions.get(compatibility);
            if (partition) partition.push(finding);
            else partitions.set(compatibility, [finding]);
        }
        for (const partition of partitions.values()) {
            merged.push(mergeCompatiblePartition(partition));
        }
    }
    return merged;
}

/** Deterministic ranking: severity P1→P4, then lens order tests→ui→api→architect, then id. */
export function rankRefactorFindings(findings: readonly RefactorFinding[]): RefactorFinding[] {
    return findings
        .map((finding, index) => ({ finding, index }))
        .sort(
            (a, b) =>
                REFACTOR_SEVERITY_RANK[a.finding.severity] - REFACTOR_SEVERITY_RANK[b.finding.severity] ||
                REFACTOR_FOCUS_RANK[a.finding.focus] - REFACTOR_FOCUS_RANK[b.finding.focus] ||
                (a.finding.id < b.finding.id ? -1 : a.finding.id > b.finding.id ? 1 : 0) ||
                a.index - b.index,
        )
        .map((entry) => entry.finding);
}

/** Deterministic apply/defer/queue policy decision for validated findings. */
export interface RefactorFixPolicyDecision {
    policy: RefactorFixPolicy;
    mode: 'interactive' | 'headless';
    auto: boolean;
    objectiveGates: 'skipped' | 'confirm';
    approvalAuthority: 'host-explicit-yes-only';
    applyOrder: string[];
    approveQueue: string[];
    deferred: string[];
    reportOnly: string[];
    held: string[];
    statuses: Record<string, RefactorStatus>;
}
/** Result of deciding the fix policy over ranked findings. */
export type FixPolicyDecisionResult =
    | { ok: true; decision: RefactorFixPolicyDecision }
    | { ok: false; errors: RefactorFindingsError[] };

/**
 * Deterministic fix-policy decision over ranked validated findings. `--auto` and headless skip
 * objective gates only; they never authorize a `confirm`/cutting/breaking finding. Headless runs
 * mark those deferred; suggest findings never apply; interactive decisions leave statuses open
 * until a host receipt/operator decision records the lifecycle transition.
 */
export function decideRefactorFixPolicy(
    findings: readonly RefactorFinding[],
    options: { policy: RefactorFixPolicy; mode?: 'interactive' | 'headless'; auto?: boolean },
): FixPolicyDecisionResult {
    if (!(REFACTOR_FIX_POLICIES as readonly string[]).includes(options.policy)) {
        return {
            ok: false,
            errors: [{ code: 'invalid-fix-policy', message: `unknown fix policy: ${String(options.policy)}` }],
        };
    }
    const mode = options.mode ?? 'interactive';
    if (mode !== 'interactive' && mode !== 'headless') {
        return { ok: false, errors: [{ code: 'invalid-agent-mode', message: `unknown agent mode: ${String(mode)}` }] };
    }
    const auto = options.auto === true;
    const applyOrder: string[] = [];
    const approveQueue: string[] = [];
    const deferred: string[] = [];
    const reportOnly: string[] = [];
    const held: string[] = [];
    const statuses: Record<string, RefactorStatus> = {};
    for (const finding of rankRefactorFindings(findings)) {
        statuses[finding.id] = 'open';
        if (options.policy === 'none') {
            if (finding.fix_eligibility === 'suggest') reportOnly.push(finding.id);
            else held.push(finding.id);
            continue;
        }
        if (finding.fix_eligibility === 'suggest') {
            reportOnly.push(finding.id);
            continue;
        }
        const tasteRequired = finding.preservation === 'cutting' || finding.preservation === 'breaking';
        const autoEligible = finding.fix_eligibility === 'auto' && !tasteRequired;
        if (options.policy === 'blockers-first') {
            if (autoEligible && (finding.severity === 'P1' || finding.severity === 'P2')) applyOrder.push(finding.id);
            else held.push(finding.id);
            continue;
        }
        // policy 'all': every auto finding applies, then every confirm finding queues for taste gate.
        if (autoEligible) {
            applyOrder.push(finding.id);
            continue;
        }
        if (mode === 'headless') {
            deferred.push(finding.id);
            statuses[finding.id] = 'deferred';
        } else {
            approveQueue.push(finding.id);
        }
    }
    return {
        ok: true,
        decision: {
            policy: options.policy,
            mode,
            auto,
            objectiveGates: auto || mode === 'headless' ? 'skipped' : 'confirm',
            approvalAuthority: 'host-explicit-yes-only',
            applyOrder,
            approveQueue,
            deferred,
            reportOnly,
            held,
            statuses,
        },
    };
}

/** Operator/project trusted check identity bound into sealed plans. */
export interface ResolvedTrustedCheck {
    source: 'operator' | 'project';
    executable: string;
    args: string[];
    identity: string;
}
/** Configured trusted check command string. */
export interface TrustedCheckConfig {
    command: string;
}
/** Result of resolving the trusted check identity. */
export type TrustedCheckResolution =
    | { ok: true; check: ResolvedTrustedCheck }
    | { ok: false; errors: RefactorFindingsError[] };

/** Stable identity of the trusted check (source + literal executable/args, no shell string). */
export function trustedCheckIdentity(check: {
    source: 'operator' | 'project';
    executable: string;
    args: readonly string[];
}): string {
    return `sha256:${sha256(canonicalJson({ source: check.source, executable: check.executable, args: [...check.args] }))}`;
}

function commandText(value: string | TrustedCheckConfig | null | undefined): string | null | undefined {
    if (value === undefined || value === null) return value;
    return typeof value === 'string' ? value : value.command;
}

/**
 * Resolve the trusted check command from operator/project configuration only. The model-authored
 * `verify` string is report-only metadata and can never become the trusted check; shell
 * metacharacters are refused because the check runs as literal argv, never through a shell.
 */
export function resolveTrustedCheck(input: {
    operator?: string | TrustedCheckConfig | null;
    project?: string | TrustedCheckConfig | null;
    modelVerify?: string;
}): TrustedCheckResolution {
    const operator = commandText(input.operator);
    const project = commandText(input.project);
    let source: 'operator' | 'project';
    let command: string | null | undefined;
    if (operator !== undefined && operator !== null) {
        source = 'operator';
        command = operator;
    } else if (project !== undefined && project !== null) {
        source = 'project';
        command = project;
    } else {
        if (typeof input.modelVerify === 'string' && input.modelVerify.trim() !== '') {
            return {
                ok: false,
                errors: [
                    {
                        code: 'model-verify-not-trusted',
                        message: 'model verify string cannot authorize a trusted check',
                    },
                ],
            };
        }
        return {
            ok: false,
            errors: [{ code: 'trusted-check-missing', message: 'no operator/project trusted check configured' }],
        };
    }
    if (command.trim() === '') {
        return { ok: false, errors: [{ code: 'trusted-check-missing', message: 'trusted check command is empty' }] };
    }
    const split = splitLaunchCommand(command, 'trusted check "command"');
    if ('error' in split) {
        return { ok: false, errors: [{ code: 'trusted-check-untrusted', message: split.error }] };
    }
    const executable = split.command;
    const args = split.leadingArgs;
    return {
        ok: true,
        check: { source, executable, args, identity: trustedCheckIdentity({ source, executable, args }) },
    };
}

const digestString = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const modeString = z.string().regex(/^[0-7]{4}$/);
const sealedFileContentSchema = z.object({ content: z.string(), sha256: digestString, mode: modeString }).strict();
const sealedTargetSchema = z
    .object({ path: nonEmptyText, preimage: sealedFileContentSchema, after: sealedFileContentSchema })
    .strict();
const sealedFindingIdentitySchema = z
    .object({
        id: z.string().regex(REFACTOR_ID_PATTERN),
        focus: z.enum(REFACTOR_FOCUS_VALUES),
        severity: z.enum(REFACTOR_SEVERITY_VALUES),
        rung: nonEmptyText,
        title: nonEmptyText,
        evidence: z.array(evidenceEntrySchema).min(1),
        preservation: z.enum(REFACTOR_PRESERVATION_VALUES),
        fix_eligibility: z.enum(REFACTOR_ELIGIBILITY_VALUES),
        proposal: nonEmptyText,
    })
    .strict();
const sealedScopeSchema = z
    .object({
        kind: z.enum(['file', 'directory', 'working-tree']),
        label: nonEmptyText,
        files: z.array(z.string().min(1)),
    })
    .strict();
const sealedEvidenceSnapshotSchema = z.record(
    z.string(),
    z.object({ sha256: digestString, mode: modeString }).strict(),
);
const sealedTrustedCheckSchema = z
    .object({
        source: z.enum(['operator', 'project']),
        executable: nonEmptyText,
        args: z.array(z.string()),
        identity: digestString,
    })
    .strict();
const sealedRefactorPlanSchema = z
    .object({
        schema: z.literal('spur.refactor-plan/v1'),
        runId: nonEmptyText,
        attempt: z.number().int().min(1),
        finding: sealedFindingIdentitySchema,
        scope: sealedScopeSchema,
        evidenceSnapshot: sealedEvidenceSnapshotSchema,
        targets: z.array(sealedTargetSchema).min(1),
        trustedCheck: sealedTrustedCheckSchema,
        patchDigest: digestString,
        planDigest: digestString,
    })
    .strict();
/** Sealed exact patch plan bound to finding, scope, tree and trusted check. */
export type SealedRefactorPlan = z.infer<typeof sealedRefactorPlanSchema>;
type SealedFindingIdentity = z.infer<typeof sealedFindingIdentitySchema>;

const approvalSchema = z
    .object({
        schema: z.literal('spur.refactor-approval/v1'),
        planDigest: digestString,
        findingId: nonEmptyText,
        runId: nonEmptyText,
        attempt: z.number().int().min(1),
        decision: z.enum(['approved', 'rejected', 'deferred']),
        authority: z.literal('host-explicit'),
    })
    .strict();
/** Host-recorded explicit approval bound to one sealed plan digest. */
export type RefactorPlanApproval = z.infer<typeof approvalSchema>;

/** Inputs required to seal one exact refactor patch plan. */
export interface SealRefactorPlanInput {
    runId: string;
    attempt: number;
    finding: RefactorFinding;
    scope: ResolvedRefactorScope;
    trustedCheck: ResolvedTrustedCheck;
    edits: Array<{ path: string; afterContent: string; afterMode?: string }>;
}
/** Result of sealing one exact refactor patch plan. */
export type SealPlanResult = { ok: true; plan: SealedRefactorPlan } | { ok: false; errors: RefactorFindingsError[] };
/** Result of validating a raw sealed plan artifact. */
export type PlanCheckResult = { ok: true; plan: SealedRefactorPlan } | { ok: false; errors: RefactorFindingsError[] };

function findingIdentity(finding: RefactorFinding): SealedFindingIdentity {
    return {
        id: finding.id,
        focus: finding.focus,
        severity: finding.severity,
        rung: finding.rung,
        title: finding.title,
        evidence: canonicalAnchorIdentity(finding.evidence),
        preservation: finding.preservation,
        fix_eligibility: finding.fix_eligibility,
        proposal: finding.proposal,
    };
}
function scopeIdentity(scope: ResolvedRefactorScope): { kind: ScopeKind; label: string; files: string[] } {
    return { kind: scope.kind, label: scope.label, files: [...scope.files] };
}
function hashDigest(value: unknown): string {
    return `sha256:${sha256(canonicalJson(value))}`;
}
/** Content digest uses the same prefixed form as every sealed-plan digest. */
function contentDigest(content: string): string {
    return `sha256:${sha256(content)}`;
}
function planDigestOf(plan: Omit<SealedRefactorPlan, 'planDigest'>): string {
    return hashDigest(plan);
}
function patchDigestOf(targets: SealedRefactorPlan['targets']): string {
    return hashDigest(targets);
}

/** True when a finding requires an explicit host yes before any apply. */
export function planRequiresHostApproval(finding: Pick<RefactorFinding, 'preservation' | 'fix_eligibility'>): boolean {
    if (finding.preservation === 'cutting' || finding.preservation === 'breaking') return true;
    return finding.fix_eligibility === 'confirm';
}

/**
 * Seal an exact finding plan: binds run/attempt, immutable finding identity (id/evidence/proposal/
 * severity/rung/preservation/eligibility; verify/status excluded), canonical scope, actual current
 * preimage content/hash/mode for targets and evidence files, exact before/after target bytes, and
 * trusted check identity. Targets are restricted to existing evidence files inside scope; new or
 * rename destinations, symlinks, binary content and mode changes are refused.
 */
export async function sealRefactorPlan(input: SealRefactorPlanInput): Promise<SealPlanResult> {
    const fs = createNodeFileSystem(input.scope.root);
    const errors: RefactorFindingsError[] = [];
    if (typeof input.runId !== 'string' || input.runId.trim() === '') {
        errors.push({ code: 'run-id-invalid', message: 'runId must be a non-empty string' });
    }
    if (!Number.isInteger(input.attempt) || input.attempt < 1) {
        errors.push({ code: 'attempt-invalid', message: 'attempt must be a positive integer' });
    }
    if (input.trustedCheck.identity !== trustedCheckIdentity(input.trustedCheck)) {
        errors.push({
            code: 'trusted-check-identity-mismatch',
            message: 'trusted check identity does not match its command',
        });
    }
    if (input.edits.length === 0) {
        errors.push({ code: 'targets-empty', message: 'sealed plan requires at least one declared target edit' });
    }
    const snapshot = await captureScopeSnapshot(input.scope, fs);
    const validation = await validateRefactorFindings([input.finding], { scope: input.scope, snapshot, fs });
    if (!validation.ok) errors.push(...validation.errors);
    const evidenceFiles = new Set(input.finding.evidence.map((anchor) => anchor.file));
    const seenTargets = new Set<string>();
    const targets: SealedRefactorPlan['targets'] = [];
    for (const edit of input.edits) {
        const normalized = normalizeEvidencePath(edit.path);
        if (!normalized.ok) {
            errors.push({ code: 'target-path-escape', message: normalized.error.message });
            continue;
        }
        const path = normalized.path;
        if (seenTargets.has(path)) {
            errors.push({ code: 'duplicate-target', message: `duplicate target path: ${path}` });
            continue;
        }
        seenTargets.add(path);
        if (!evidenceFiles.has(path)) {
            errors.push({ code: 'target-outside-evidence', message: `target is not an evidence file: ${path}` });
            continue;
        }
        if (!input.scope.files.includes(path)) {
            errors.push({ code: 'target-out-of-scope', message: `target is outside resolved scope: ${path}` });
            continue;
        }
        const inspected = await inspectRegularTextFile(input.scope.root, path, fs);
        if (!inspected.ok) {
            for (const err of inspected.errors) {
                errors.push({ code: `target-${err.code}`, message: err.message });
            }
            continue;
        }
        if (edit.afterContent.includes('\u0000')) {
            errors.push({ code: 'target-binary', message: `after content for ${path} is binary` });
            continue;
        }
        if (edit.afterMode !== undefined && edit.afterMode !== inspected.file.mode) {
            errors.push({ code: 'mode-change-unsupported', message: `mode change on ${path} is not supported` });
            continue;
        }
        targets.push({
            path,
            preimage: {
                content: inspected.file.content,
                sha256: contentDigest(inspected.file.content),
                mode: inspected.file.mode,
            },
            after: {
                content: edit.afterContent,
                sha256: contentDigest(edit.afterContent),
                mode: inspected.file.mode,
            },
        });
    }
    if (targets.length > 0) targets.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const evidenceSnapshot: Record<string, { sha256: string; mode: string }> = {};
    for (const path of [...evidenceFiles].sort()) {
        const normalized = normalizeEvidencePath(path);
        if (!normalized.ok) continue;
        const inspected = await inspectRegularTextFile(input.scope.root, normalized.path, fs);
        if (!inspected.ok) continue;
        evidenceSnapshot[normalized.path] = {
            sha256: contentDigest(inspected.file.content),
            mode: inspected.file.mode,
        };
    }
    if (errors.length > 0) return { ok: false, errors };
    const frozenBase = {
        schema: 'spur.refactor-plan/v1' as const,
        runId: input.runId.trim(),
        attempt: input.attempt,
        finding: findingIdentity(input.finding),
        scope: scopeIdentity(input.scope),
        evidenceSnapshot,
        targets,
        trustedCheck: {
            source: input.trustedCheck.source,
            executable: input.trustedCheck.executable,
            args: [...input.trustedCheck.args],
            identity: input.trustedCheck.identity,
        },
        patchDigest: patchDigestOf(targets),
    };
    const candidate = { ...frozenBase, planDigest: planDigestOf(frozenBase) };
    const parsed = sealedRefactorPlanSchema.safeParse(candidate);
    if (!parsed.success) {
        return {
            ok: false,
            errors: parsed.error.issues.map((issue) => mapSchemaIssue(issue as IssueLike, candidate)),
        };
    }
    return { ok: true, plan: parsed.data as SealedRefactorPlan };
}

/** Re-derive every stored hash and digest of a sealed plan; any tamper is a hard rejection. */
export function validateSealedRefactorPlan(raw: unknown): PlanCheckResult {
    const parsed = sealedRefactorPlanSchema.safeParse(raw);
    if (!parsed.success) {
        const errors = parsed.error.issues.map((issue) => mapSchemaIssue(issue as IssueLike, raw));
        return { ok: false, errors: errors.map((error) => ({ ...error, code: `plan-malformed:${error.code}` })) };
    }
    const plan = parsed.data as SealedRefactorPlan;
    const errors: RefactorFindingsError[] = [];
    for (const target of plan.targets) {
        if (contentDigest(target.preimage.content) !== target.preimage.sha256) {
            errors.push({ code: 'plan-digest-mismatch', message: `preimage hash mismatch for ${target.path}` });
        }
        if (contentDigest(target.after.content) !== target.after.sha256) {
            errors.push({ code: 'plan-digest-mismatch', message: `after hash mismatch for ${target.path}` });
        }
        if (target.preimage.mode !== target.after.mode) {
            errors.push({ code: 'mode-change-unsupported', message: `mode change in plan for ${target.path}` });
        }
    }
    if (patchDigestOf(plan.targets) !== plan.patchDigest) {
        errors.push({ code: 'plan-digest-mismatch', message: 'patch digest does not match declared targets' });
    }
    const { planDigest, ...withoutDigest } = plan;
    if (planDigestOf(withoutDigest) !== planDigest) {
        errors.push({ code: 'plan-digest-mismatch', message: 'plan digest does not match sealed plan contents' });
    }
    if (plan.trustedCheck.identity !== trustedCheckIdentity(plan.trustedCheck)) {
        errors.push({ code: 'plan-digest-mismatch', message: 'trusted check identity does not match plan command' });
    }
    if (errors.length > 0) return { ok: false, errors };
    return { ok: true, plan };
}

/**
 * Record an explicit host answer against a sealed plan digest. Only a host-explicit answer can
 * create a record; model/profile/auto sources are refused. A declined answer becomes `rejected`;
 * an explicit defer becomes `deferred`; only explicit yes is an approval.
 */
export function recordRefactorApproval(
    planRaw: unknown,
    answer: { source: string; value: string },
): { ok: true; approval: RefactorPlanApproval } | { ok: false; errors: RefactorFindingsError[] } {
    const checked = validateSealedRefactorPlan(planRaw);
    if (!checked.ok) return { ok: false, errors: checked.errors };
    if (answer.source !== 'host-explicit') {
        return {
            ok: false,
            errors: [
                {
                    code: 'approval-not-host-explicit',
                    message: `approval requires an explicit host answer (got ${JSON.stringify(answer.source)})`,
                },
            ],
        };
    }
    const decision =
        answer.value === 'yes'
            ? 'approved'
            : answer.value === 'no'
              ? 'rejected'
              : answer.value === 'defer'
                ? 'deferred'
                : null;
    if (decision === null) {
        return {
            ok: false,
            errors: [{ code: 'approval-invalid-answer', message: `unknown approval answer: ${answer.value}` }],
        };
    }
    const plan = checked.plan;
    const candidate = {
        schema: 'spur.refactor-approval/v1',
        planDigest: plan.planDigest,
        findingId: plan.finding.id,
        runId: plan.runId,
        attempt: plan.attempt,
        decision,
        authority: 'host-explicit',
    };
    const parsed = approvalSchema.safeParse(candidate);
    if (!parsed.success) {
        return {
            ok: false,
            errors: parsed.error.issues.map((issue) => mapSchemaIssue(issue as IssueLike, candidate)),
        };
    }
    return { ok: true, approval: parsed.data as RefactorPlanApproval };
}

/** Validate an approval record against the exact sealed plan digest. */
export function validateRefactorApproval(
    planRaw: unknown,
    approvalRaw: unknown,
): { ok: true; approval: RefactorPlanApproval } | { ok: false; errors: RefactorFindingsError[] } {
    const checked = validateSealedRefactorPlan(planRaw);
    if (!checked.ok) return { ok: false, errors: checked.errors };
    const parsed = approvalSchema.safeParse(approvalRaw);
    if (!parsed.success) {
        return {
            ok: false,
            errors: parsed.error.issues.map((issue) => ({
                ...mapSchemaIssue(issue as IssueLike, approvalRaw),
                code: 'approval-malformed',
            })),
        };
    }
    const approval = parsed.data as RefactorPlanApproval;
    const plan = checked.plan;
    if (approval.planDigest !== plan.planDigest) {
        return {
            ok: false,
            errors: [{ code: 'approval-stale', message: 'approval is bound to a different plan digest' }],
        };
    }
    if (approval.findingId !== plan.finding.id || approval.runId !== plan.runId || approval.attempt !== plan.attempt) {
        return {
            ok: false,
            errors: [{ code: 'approval-mismatch', message: 'approval identity does not match sealed plan' }],
        };
    }
    if (approval.decision === 'rejected') {
        return { ok: false, errors: [{ code: 'approval-rejected', message: 'operator declined this finding' }] };
    }
    if (approval.decision === 'deferred') {
        return {
            ok: false,
            errors: [{ code: 'approval-deferred', message: 'finding is deferred pending explicit host yes' }],
        };
    }
    return { ok: true, approval };
}

/** Result of revalidating a sealed plan against the current tree and approval. */
export type RevalidationResult =
    | { ok: true; status: 'fresh'; approvalState: 'approved' | 'not-required'; plan: SealedRefactorPlan }
    | { ok: false; errors: RefactorFindingsError[] };

/**
 * Revalidate a sealed plan against the actual current tree, scope, trusted check and approval:
 * plan integrity, scope drift, trusted-check identity drift, evidence/target preimage content and
 * mode drift, anchor line bounds and (when required) the host-explicit approval bound to the exact
 * plan digest. Any drift or stale/missing/declined approval rejects the plan.
 */
export async function revalidateSealedRefactorPlan(input: {
    workdir: string;
    plan: unknown;
    trustedCheck: ResolvedTrustedCheck;
    approval?: unknown;
    requireApproval?: boolean;
}): Promise<RevalidationResult> {
    const checked = validateSealedRefactorPlan(input.plan);
    if (!checked.ok) return { ok: false, errors: checked.errors };
    const plan = checked.plan;
    const errors: RefactorFindingsError[] = [];
    const fs = createNodeFileSystem(input.workdir);
    const scopeArg = plan.scope.kind === 'working-tree' ? null : plan.scope.label;
    const current = await resolveRefactorScope({ workdir: input.workdir, scope: scopeArg, fs });
    let currentScope: ResolvedRefactorScope | null = null;
    if (!current.ok) {
        errors.push({
            code: 'scope-drift',
            message: `current scope could not be resolved: ${current.errors.map((err) => err.code).join(',')}`,
        });
    } else {
        currentScope = current.scope;
        if (canonicalJson(scopeIdentity(currentScope)) !== canonicalJson(plan.scope)) {
            errors.push({ code: 'scope-drift', message: 'current resolved scope differs from the sealed plan scope' });
        }
    }
    if (input.trustedCheck.identity !== trustedCheckIdentity(input.trustedCheck)) {
        errors.push({
            code: 'trusted-check-identity-mismatch',
            message: 'trusted check identity does not match its command',
        });
    }
    if (
        input.trustedCheck.identity !== plan.trustedCheck.identity ||
        input.trustedCheck.source !== plan.trustedCheck.source ||
        input.trustedCheck.executable !== plan.trustedCheck.executable ||
        canonicalJson(input.trustedCheck.args) !== canonicalJson(plan.trustedCheck.args)
    ) {
        errors.push({
            code: 'trusted-check-mismatch',
            message: 'trusted check differs from the sealed plan check identity',
        });
    }
    if (currentScope !== null) {
        for (const path of Object.keys(plan.evidenceSnapshot).sort()) {
            const expected = plan.evidenceSnapshot[path];
            const inspected = await inspectRegularTextFile(currentScope.root, path, fs);
            if (!inspected.ok) {
                errors.push({
                    code: 'stale-plan-evidence',
                    message: `evidence file changed or unavailable: ${path} (${inspected.errors.map((err) => err.code).join(',')})`,
                });
                continue;
            }
            if (
                expected !== undefined &&
                (contentDigest(inspected.file.content) !== expected.sha256 || inspected.file.mode !== expected.mode)
            ) {
                errors.push({
                    code: 'stale-plan-evidence',
                    message: `current content/mode of ${path} differs from the sealed plan`,
                });
            }
            for (const anchor of plan.finding.evidence.filter((entry) => entry.file === path)) {
                if (anchor.line > inspected.file.lineCount) {
                    errors.push({
                        code: 'anchor-line-out-of-range',
                        message: `line ${anchor.line} exceeds ${inspected.file.lineCount} lines of ${path}`,
                    });
                }
            }
            if (!currentScope.files.includes(path)) {
                errors.push({
                    code: 'anchor-out-of-scope',
                    message: `evidence file is outside current scope: ${path}`,
                });
            }
        }
        for (const target of plan.targets) {
            const inspected = await inspectRegularTextFile(currentScope.root, target.path, fs);
            if (!inspected.ok) {
                errors.push({
                    code: 'stale-plan-preimage',
                    message: `target ${target.path} is unavailable or changed (${inspected.errors.map((err) => err.code).join(',')})`,
                });
                continue;
            }
            if (
                contentDigest(inspected.file.content) !== target.preimage.sha256 ||
                inspected.file.mode !== target.preimage.mode
            ) {
                errors.push({
                    code: 'stale-plan-preimage',
                    message: `current preimage of ${target.path} differs from the sealed plan`,
                });
            }
        }
    }
    const required = input.requireApproval ?? planRequiresHostApproval(plan.finding);
    let approvalState: 'approved' | 'not-required' = required ? 'approved' : 'not-required';
    if (input.approval !== undefined && input.approval !== null) {
        const approval = validateRefactorApproval(plan, input.approval);
        if (!approval.ok) {
            errors.push(...approval.errors);
        } else {
            approvalState = 'approved';
        }
    } else if (required) {
        errors.push({
            code: 'approval-missing',
            message: 'explicit host approval bound to the sealed plan is required',
        });
    }
    if (errors.length > 0) return { ok: false, errors };
    return { ok: true, status: 'fresh', approvalState, plan };
}
