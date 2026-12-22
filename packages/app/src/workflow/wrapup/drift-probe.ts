/**
 * `spur task wrapup drift-probe` — deterministic doc-ownership drift probe behind the
 * wrapup-pipeline task-resolve onEnter (task 0944, feature D64, ADR-115 composition budgets).
 *
 * Absorbed from the retired sp plugin script `plugins/sp/scripts/wrapup-drift-probe.ts`
 * (script-absorption plan PR-5); behavior pinned by
 * `apps/cli/tests/script-absorption-pr5-parity.test.ts` against its captured golden output.
 *
 * Reads the validated wrapup capture `.spur/run/<runId>-wrapup-tasks.json` (never raw
 * vars.tasks — 0783 contract), runs `spur task show <wbs> --json` per member, collects the
 * changed paths from each task's `### Solution` file:line map, and writes:
 *   - `<runId>-drift-probe.json`  `{ clean: boolean, reasons: string[], paths: string[] }`
 *   - `<runId>-mode.txt`          projected wrapup mode: `fast` when clean, empty otherwise
 *
 * The probe runs ONLY when the caller left `mode` empty; a caller-set mode is projected
 * verbatim by the workflow wrapper and this step is never invoked (0944 R3).
 *
 * Dirty (clean=false, mode stays empty → the safety route) whenever ANY changed path
 * matches a doc-owned surface (AGENTS.md doc map + docs/99_PROJECT_CONSTITUTION.md
 * ownership table), or a task's Solution section is empty or unparseable (fail safe —
 * a wrapup without a readable change map must still reach doc-sync). Paths under the
 * task/feature corpus are never treated as drift.
 *
 * The spur lookup is a spawnable `SpurRunner` so tests can fake it. Always exits 0 after
 * probing; only an empty `__runId` (mis-invocation) exits 1.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWriteFileSync } from '@gobing-ai/spur-domain';
import { echoError } from '@gobing-ai/ts-utils';
import { captureGateGitTree } from '../../services/quality-gate';
import { childEnv, spurCommand } from './spur-command';

/** Env the wrapup workflow passes to the drift probe (`__runId` is required; `spurBin` overrides the spur resolution). */
export interface DriftProbeEnv {
    __runId?: string;
    spurBin?: string;
    [key: string]: string | undefined;
}

/** Injectable seams for the drift probe. */
export interface DriftProbeOptions {
    /** Base directory for `.spur/run`; defaults to the process cwd. */
    cwd?: string;
    /** Lossless CLI default launch. */
    spurArgv?: readonly string[];
}

/** Minimal spawnable spur surface — tests fake this to return canned `task show` output. */
export interface SpurShowResult {
    status: number;
    stdout: string;
}
/** Runs one spur invocation synchronously; the probe uses it for `spur task show`. */
export type SpurRunner = (args: string[]) => SpurShowResult;

/** Outcome of one drift probe: the verdict, its reasons and paths, the two files written and the exit code. */
export interface DriftProbeResult {
    clean: boolean;
    reasons: string[];
    paths: string[];
    probeFile: string;
    modeFile: string;
    /** Exit code the workflow wrapper observes (only an empty __runId is a hard failure). */
    exitCode: number;
}

const WORKFLOWS_GLOB = ['config', 'workflows', '**'].join('/');
/**
 * Doc-owned surfaces (0944 R2): a changed path under any of these means doc-sync must
 * still run. Mirrors the AGENTS.md documentation map and the
 * docs/99_PROJECT_CONSTITUTION.md ownership table: contracts / cli commands / config /
 * migrations / workflow YAML / plugin commands, skills and hooks / root manifest / the
 * authoritative docs (00_ADR, 03_ARCHITECTURE, 04_DESIGN, docs/design). docs/tasks* and
 * docs/features/* (the corpus) are intentionally absent — they are never drift.
 *
 * WHY ['config', 'workflows'].join('/'): rule sp-runtime-path forbids the literal
 * config/<dir> in runtime source; this constant is a drift TARGET (Solution
 * change-map paths against the build-time SSOT), not a runtime config read.
 */
export const DOC_OWNED_SURFACES = [
    'packages/contracts/**',
    'apps/cli/src/commands/**',
    'packages/config/src/**',
    'drizzle/*.sql',
    WORKFLOWS_GLOB,
    'plugins/sp/commands/**',
    'plugins/sp/skills/**',
    'plugins/sp/hooks/**',
    'package.json',
    'docs/00_ADR.md',
    'docs/03_ARCHITECTURE.md',
    'docs/04_DESIGN.md',
    'docs/design/**',
] as const;

/**
 * Top-level workspace entries from the AGENTS.md stack layout. A changed path whose first
 * segment is none of these is a new top-level workspace directory — doc-owned by default.
 * Single-segment paths (root files) are not directories and are exempt.
 */
const KNOWN_TOP_LEVEL = new Set([
    'apps',
    'packages',
    'plugins',
    'config',
    'docs',
    'drizzle',
    'scripts',
    'vendors',
    'package.json',
    'bun.lock',
    'bunfig.toml',
]);

/** Corpus paths (task/feature records) are never drift — excluded before surface matching. */
const CORPUS_PREFIXES = ['docs/tasks', 'docs/features/'];

/** `### Solution` section of a task record (tolerates `##`–`####` heading depth). */
export function solutionSectionOf(content: string): string | null {
    const heading = /^#{2,4}\s+Solution\s*$/m.exec(content);
    if (!heading) return null;
    const rest = content.slice(heading.index + heading[0].length);
    const next = /^#{2,4}\s+\S/m.exec(rest);
    return next ? rest.slice(0, next.index) : rest;
}

const CHANGE_ENTRY = /`([^`\r\n]+):(\d+)(?:-\d+)?`/g;

/** Backticked `path:line` (or `path:line-range`) tokens from a Solution section. */
export function changedPathsOf(section: string | null): string[] {
    if (section === null) return [];
    const paths: string[] = [];
    for (const match of section.matchAll(CHANGE_ENTRY)) {
        const path = match[1];
        if (path === undefined) continue;
        // Path-like: no whitespace and at least one separator or dotted suffix, so prose
        // backticks never masquerade as change-map entries.
        if (/\s/.test(path)) continue;
        if (!path.includes('/') && !path.includes('.')) continue;
        paths.push(path);
    }
    return paths;
}

function surfaceRegex(glob: string): RegExp {
    const escaped = glob
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replaceAll('**', '\u0000')
        .replaceAll('*', '[^/]*')
        .replaceAll('\u0000', '.*');
    return new RegExp(`^${escaped}$`);
}

const SURFACE_MATCHERS = DOC_OWNED_SURFACES.map((glob) => ({ glob, regex: surfaceRegex(glob) }));

/** 0944 R2 surface match: doc-owned glob, corpus exclusion, new top-level directory. */
export function driftReasonForPath(path: string): string | null {
    if (CORPUS_PREFIXES.some((prefix) => path.startsWith(prefix))) return null;
    const top = path.split('/')[0];
    if (path.includes('/') && top !== undefined && !KNOWN_TOP_LEVEL.has(top)) {
        return 'new top-level workspace directory';
    }
    const match = SURFACE_MATCHERS.find((entry) => entry.regex.test(path));
    return match ? `matches doc-owned surface ${match.glob}` : null;
}

function defaultSpurRunner(env: DriftProbeEnv, options: DriftProbeOptions): SpurRunner {
    const cwd = options.cwd;
    const { cmd, prefix } = spurCommand(env.spurBin, options.spurArgv);
    return (args: string[]): SpurShowResult => {
        const run = spawnSync(cmd, [...prefix, ...args], {
            cwd,
            encoding: 'utf8',
            env: childEnv(env),
        });
        return { status: run.status ?? 1, stdout: run.stdout ?? '' };
    };
}

/**
 * `probe` — classify the wrapup as clean (pure application-code change, no doc-owned
 * surface touched) or dirty, and project the wrapup mode. Fail safe: every lookup or
 * parse problem is a dirty probe, never a silent clean.
 */
export function runDriftProbe(
    env: DriftProbeEnv,
    options: DriftProbeOptions = {},
    spur = defaultSpurRunner(env, options),
): DriftProbeResult {
    const cwd = options.cwd;
    const runId = env.__runId ?? '';
    if (runId.length === 0) {
        echoError('wrapup-drift-probe: __runId is empty — refusing the legacy fixed-path fallback');
        return { clean: false, reasons: [], paths: [], probeFile: '', modeFile: '', exitCode: 1 };
    }
    const relProbeFile = join('.spur', 'run', `${runId}-drift-probe.json`);
    const relModeFile = join('.spur', 'run', `${runId}-mode.txt`);
    const relTasksFile = join('.spur', 'run', `${runId}-wrapup-tasks.json`);
    const abs = (p: string): string => (cwd ? join(cwd, p) : p);
    mkdirSync(abs(join('.spur', 'run')), { recursive: true });
    // Write the dirty projection first so a crash mid-probe fails safe (mode stays empty).
    writeFileSync(abs(relModeFile), '\n');

    const finish = (clean: boolean, reasons: string[], paths: string[]): DriftProbeResult => {
        writeFileSync(abs(relProbeFile), `${JSON.stringify({ clean, reasons, paths })}\n`);
        writeFileSync(abs(relModeFile), clean ? 'fast\n' : '\n');
        return { clean, reasons, paths, probeFile: relProbeFile, modeFile: relModeFile, exitCode: 0 };
    };

    let tasks: unknown;
    try {
        tasks = JSON.parse(readFileSync(abs(relTasksFile), 'utf8'));
    } catch {
        tasks = undefined;
    }
    if (!Array.isArray(tasks) || !tasks.every((wbs) => typeof wbs === 'string')) {
        echoError('wrapup-drift-probe: normalized task capture is missing or corrupted — failing safe (dirty)');
        return finish(false, ['normalized task capture missing or corrupted'], []);
    }

    const reasons: string[] = [];
    const allPaths = new Set<string>();
    const taskRecords = new Map<string, string>();
    for (const wbs of tasks as string[]) {
        const shown = spur(['task', 'show', wbs, '--json']);
        if (shown.status !== 0) {
            reasons.push(`${wbs}: task show failed (status=${shown.status})`);
            continue;
        }
        let content: unknown;
        try {
            content = JSON.parse(shown.stdout).content;
        } catch {
            content = undefined;
        }
        if (typeof content !== 'string') {
            reasons.push(`${wbs}: task show output unparseable`);
            continue;
        }
        taskRecords.set(wbs, shown.stdout);
        const changedPaths = changedPathsOf(solutionSectionOf(content));
        if (changedPaths.length === 0) {
            reasons.push(`${wbs}: Solution empty or unparseable`);
        }
        const paths = new Set(changedPaths);
        // The gate's captured diff is task-attributed; a committed range also catches omitted paths.
        try {
            const captured = JSON.parse(readFileSync(abs(join('.spur/run', `${wbs}-diffstat.json`)), 'utf8'));
            if (!Array.isArray(captured.paths) || !captured.paths.every((path: unknown) => typeof path === 'string')) {
                reasons.push(`${wbs}: malformed captured diff`);
            } else {
                for (const path of captured.paths) paths.add(path);
            }
        } catch {
            // Older task records may predate the diffstat artifact.
        }
        try {
            const base = readFileSync(abs(join('.spur/run', `${wbs}-base.sha`)), 'utf8').trim();
            if (
                !/^[0-9a-f]{7,64}$/i.test(base) ||
                spawnSync('git', ['merge-base', '--is-ancestor', base, 'HEAD'], { cwd }).status !== 0
            ) {
                reasons.push(`${wbs}: committed diff base is invalid or not an ancestor`);
            } else {
                const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--'], {
                    cwd,
                    encoding: 'utf8',
                });
                if (diff.status !== 0) reasons.push(`${wbs}: committed diff unavailable`);
                else for (const path of diff.stdout.split('\0').filter(Boolean)) paths.add(path);
            }
        } catch {
            // A legacy task with no base still uses the Solution and captured diff.
        }
        for (const path of paths) {
            if (CORPUS_PREFIXES.some((prefix) => path.startsWith(prefix))) continue;
            allPaths.add(path);
            const drift = driftReasonForPath(path);
            if (drift) reasons.push(`${wbs}: ${path} ${drift}`);
        }
    }
    if (env.merge !== 'true' && taskRecords.size === tasks.length) {
        const reusedFrom = reusableWrapReceipt(wrapReceiptInput(cwd ?? process.cwd(), taskRecords, env.docTripwireCmd));
        if (reusedFrom !== undefined) {
            const result = finish(true, [], [...allPaths].sort());
            writeFileSync(
                abs(relProbeFile),
                `${JSON.stringify({ clean: true, reasons: [], paths: result.paths, reusedFrom })}\n`,
            );
            return result;
        }
    }
    return finish(reasons.length === 0, reasons, [...allPaths].sort());
}

const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function text(path: string): string | null {
    try {
        return readFileSync(path, 'utf8');
    } catch {
        return null;
    }
}

/** Current wrap proof includes the exact task records, verdict artifacts, docs/code tree and learnings. */
export function wrapReceiptInput(
    cwd: string,
    tasks: Map<string, string>,
    tripwire: string | undefined,
): { path: string; key: string } | null {
    if (tasks.size === 0) return null;
    try {
        const tree = captureGateGitTree(cwd);
        if (!tree.ok) return null;
        const rows = [...tasks.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([wbs, task]) => {
                const parsed = JSON.parse(task);
                const verdict = text(join(cwd, '.spur/run', `${wbs}-verdict.json`));
                const durable = text(join(cwd, '.spur/memory/evidence', `${wbs}-verdict.json`));
                const proof = JSON.parse(durable ?? verdict ?? 'null');
                if (
                    (parsed.frontmatter?.status ?? parsed.status) !== 'done' ||
                    proof?.wbs !== wbs ||
                    proof?.verdict !== 'PASS'
                )
                    throw new Error('uncertified');
                return { wbs, task, verdict, durable };
            });
        const key = hash({
            schema: 1,
            tree: tree.tree,
            rows,
            tripwire,
            config: text(join(cwd, '.spur/config.yaml')),
            learnings: text(join(cwd, '.spur/memory/learnings.md')),
        });
        return { key, path: join(cwd, '.spur/memory', `wrapup-receipt-${hash(rows.map((row) => row.wbs))}.json`) };
    } catch {
        return null;
    }
}

/** Return the producing wrap run only when the complete receipt binds to the current inputs. */
export function reusableWrapReceipt(input: ReturnType<typeof wrapReceiptInput>): string | undefined {
    if (input === null) return;
    try {
        const receipt = JSON.parse(text(input.path) ?? 'null');
        if (
            receipt?.schemaVersion === 1 &&
            receipt.key === input.key &&
            receipt.status === 'PASS' &&
            typeof receipt.runId === 'string' &&
            receipt.runId
        )
            return receipt.runId;
    } catch {
        /* Missing or invalid proof requires normal wrap. */
    }
}

/** Persist a completed deterministic closeout; callers establish the final gate/metrics result. */
export function writeWrapReceipt(cwd: string, input: ReturnType<typeof wrapReceiptInput>, runId: string): void {
    if (input === null) return;
    mkdirSync(join(cwd, '.spur/memory'), { recursive: true });
    atomicWriteFileSync(
        input.path,
        `${JSON.stringify({ schemaVersion: 1, status: 'PASS', key: input.key, runId, completedAt: new Date().toISOString() }, null, 2)}\n`,
    );
}
