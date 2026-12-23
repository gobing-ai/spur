/**
 * `spur task preflight` — planner surface over the pure admission policy (task 0279; task 1176 move).
 *
 * Absorbed from the retired sp plugin script `plugins/sp/scripts/batch-preflight.ts` (script-absorption
 * plan PR-5). The decisions — TABLE A STOP evaluation, quick command-aware readiness and feature-finding
 * classification — stay in `./planning-admission.ts`; this module owns the planner-side pieces the
 * script carried: the one-shot recovery hints the batch driver prints and the render/exit-code
 * contract (0 = run / recovery hint printed / classification non-aborting, 2 = skip, 1 = usage or an
 * aborting classification). Behavior is pinned by `apps/cli/tests/script-absorption-pr5-parity.test.ts`.
 *
 * Recovery hints (one-shot after FAIL) map stuck statuses to a single /sp:dev-* hop per TABLE A; the
 * batch driver prints or dispatches at most once per WBS.
 */

import { createHash } from 'node:crypto';
import { renderOperationCommand } from './operation-catalog';
import {
    classifyFeaturePreflightFindings,
    preflightTask,
    quickReadiness,
    type ReadinessOperation,
    type TaskStatus,
} from './planning-admission';

/**
 * One-shot recovery hint after a non-PASS pipeline or stuck status (TABLE A primary hop).
 * Caller substitutes the real WBS; never loop this — at most one hop per WBS per batch.
 */
export function recoveryHint(status: TaskStatus, wbs: string): { command: string; code: string } | null {
    const st = (status ?? '').toLowerCase();
    switch (st) {
        case 'backlog':
            return { code: 'A1', command: `${renderOperationCommand('task.refine', wbs)} --next` };
        case 'todo':
            return { code: 'A3', command: `${renderOperationCommand('task.run', wbs)} --next` };
        case 'wip':
            return { code: 'A5', command: `${renderOperationCommand('task.run', wbs)} --mode implement --next` };
        case 'testing':
            return { code: 'A6', command: `${renderOperationCommand('task.verify', wbs)} --next` };
        case 'blocked':
            return {
                code: 'A7',
                command: `/sp:dev-handover "blocked task ${wbs} — see Notes/History"`,
            };
        default:
            return null;
    }
}

/** Minimal task row used to resolve the next lifecycle action. */
export interface NextRouteTask {
    wbs: string;
    status: string;
    dependencies: string[];
}

/** Read-only primary task route and frozen feature frontier for dev-next. */
export function nextRoutePlan(
    target: string,
    tasks: readonly NextRouteTask[],
    depStatuses: Record<string, string>,
    feature?: { id: string; status: string },
) {
    const ranked = ['todo', 'backlog', 'wip', 'testing', 'blocked'];
    const ordered = [...tasks].sort((a, b) => Number(a.wbs) - Number(b.wbs));
    const unmet = (task: NextRouteTask) => task.dependencies.filter((dep) => depStatuses[dep] !== 'done');
    const frontier = ordered
        .filter((task) => ranked.includes(task.status) && unmet(task).length === 0)
        .sort((a, b) => ranked.indexOf(a.status) - ranked.indexOf(b.status) || Number(a.wbs) - Number(b.wbs));
    const identity = {
        target,
        feature: feature ?? null,
        tasks: ordered.map((task) => ({
            wbs: task.wbs,
            status: task.status,
            dependencies: [...task.dependencies].sort(),
        })),
        depStatuses: Object.fromEntries(Object.entries(depStatuses).sort(([a], [b]) => a.localeCompare(b))),
    };
    const base = {
        target,
        feature: feature?.id ?? null,
        frontier: frontier.map((task) => task.wbs),
        gated: ordered
            .filter((task) => unmet(task).length > 0)
            .map((task) => ({ wbs: task.wbs, unmetDeps: unmet(task) })),
        selectionDigest: createHash('sha256').update(JSON.stringify(identity)).digest('hex'),
    };
    const stop = (row: string, reason: string, task: string | null = null) => ({
        ...base,
        action: 'stop' as const,
        row,
        reason,
        task,
        command: null,
        probe: false,
        chain: false,
        checkpointProbe: false,
    });
    const dispatch = (
        row: string,
        command: string,
        task: string | null,
        probe = false,
        chain = false,
        checkpointProbe = false,
    ) => ({
        ...base,
        action: 'dispatch' as const,
        row,
        reason: '',
        command,
        task,
        probe,
        chain,
        checkpointProbe,
    });
    if (feature) {
        if (feature.status === 'cancelled') return stop('B1', 'feature cancelled');
        if (feature.status === 'done') return stop('B2', 'feature already done');
        if (feature.status === 'blocked' || feature.status === 'deprecated')
            return stop('B8', `feature ${feature.status}`);
        if (frontier.length === 0) {
            if (ordered.length === 0) return stop('B5', `no tasks — run /sp:dev-plan --feature ${feature.id}`);
            if (ordered.every((task) => task.status === 'done') && ['active', 'verifying'].includes(feature.status)) {
                return dispatch('B6', `/sp:dev-wrap --all --feature ${feature.id}`, null);
            }
            return stop('B7', 'no actionable frontier');
        }
    }
    const task = feature ? frontier[0] : ordered[0];
    if (!task) return stop('U2', 'unknown task');
    if (task.status === 'todo' && unmet(task).length > 0)
        return stop('A2', `unmet dependencies: ${unmet(task).join(', ')}`, task.wbs);
    if (task.status === 'todo')
        return dispatch(
            'A3',
            `${renderOperationCommand('task.run', task.wbs)} --mode implement --next`,
            task.wbs,
            true,
            true,
        );
    if (task.status === 'done') return dispatch('A8', `/sp:dev-wrap ${task.wbs}`, task.wbs);
    const hint = recoveryHint(task.status, task.wbs);
    if (hint) {
        const chain = task.status !== 'blocked';
        return dispatch(hint.code, hint.command, task.wbs, chain, chain, task.status === 'wip');
    }
    return stop(task.status === 'deprecated' ? 'A10' : 'A9', `${task.status} — nothing to advance`, task.wbs);
}

/** Corpus facts the preflight reads when the caller did not pass them as flags. */
export interface CorpusFacts {
    status: string | null;
    deps: string[];
    depStatuses: Record<string, string>;
}

/** The corpus read `readCorpusFacts` needs — `TaskService.show`, structurally. */
export interface CorpusFactsSource {
    show(wbs: string): Promise<{ status: string; frontmatter: Record<string, unknown> }>;
}

/**
 * Read status and dependency facts for one task from the corpus (task 1445 R1: shared by
 * `spur task preflight` and `sp_task_preflight`, so it lives in the app layer).
 *
 * An unresolvable dependency stays unknown, which the admission policy treats as unmet.
 */
export async function readCorpusFacts(
    tasks: CorpusFactsSource,
    wbs: string,
    needDeps: boolean,
    knownDepStatuses: Record<string, string>,
): Promise<CorpusFacts> {
    const shown = await tasks.show(wbs);
    const rawDeps = shown.frontmatter?.dependencies;
    const deps = needDeps && Array.isArray(rawDeps) ? rawDeps.map(String) : [];
    const depStatuses: Record<string, string> = {};
    for (const dep of deps) {
        if (knownDepStatuses[dep] !== undefined) continue;
        try {
            depStatuses[dep] = (await tasks.show(dep)).status;
        } catch {
            // An unresolvable dependency stays unknown, which the admission policy treats as unmet.
        }
    }
    return { status: shown.status, deps, depStatuses };
}

/** Parsed `spur task preflight` request (the CLI adapter maps flags and the task corpus onto it). */
export interface PreflightRequest {
    wbs: string;
    /** Task status; null means "unknown", which is a usage error outside `classifyFeature`. */
    status: string | null;
    deps: string[];
    depStatuses: Record<string, string>;
    recovery: boolean;
    json: boolean;
    /** Quick-readiness operation (run|refine|verify); when set, run quickReadiness. */
    operation: ReadinessOperation | null;
    /** Verify-only re-verification (R2 AC). */
    force: boolean;
    verificationFresh?: boolean;
    /** Status-filtered candidate set size; 0 = empty set. */
    filteredCount: number | null;
    /** Required planning sections (matrix-selected). */
    requiredSections: string[];
    /** Sections actually present in the task. */
    presentSections: string[];
    /** Feature findings JSON to classify (1132 R4). */
    classifyFeature: string | null;
}

/** Outcome of one preflight request: exit code plus the exact stdout/stderr text (newline-terminated). */
export interface PreflightOutcome {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/** Usage line printed when no status is available (exit 1). */
export const PREFLIGHT_USAGE = `Usage:
  spur task preflight <wbs> [--status <status>] [--deps 0275,0276] [--dep-status 0275:done,0276:todo] [--recovery] [--json]
  spur task preflight <wbs> --operation <run|refine|verify> [--status <status>] \\
    [--filtered-count <n>] [--required-sections A,B] [--present-sections A,B] [--force] [--json]
  spur task preflight --classify-feature '<findings json>'

Exit: 0 = run (or recovery hint printed); 2 = skip; 1 = usage.`;

/** Split a comma list into trimmed, non-empty items (`''` → `[]`). */
export function parseCommaList(raw: string | undefined): string[] {
    if (raw === undefined || raw.length === 0) return [];
    return raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

/** Parse `0275:done,0276:todo` into a status map; malformed parts are skipped. */
export function parseDepStatuses(raw: string | undefined): Record<string, string> {
    const depStatuses: Record<string, string> = {};
    for (const part of (raw ?? '').split(',')) {
        const [k, v] = part.split(':');
        if (k && v) depStatuses[k.trim()] = v.trim();
    }
    return depStatuses;
}

/** Evaluate one preflight request exactly as the retired `batch-preflight` script did. */
export function runPreflight(req: PreflightRequest): PreflightOutcome {
    // Feature findings classification (1132 R4)
    if (req.classifyFeature !== null) {
        try {
            const findings = JSON.parse(req.classifyFeature);
            const res = classifyFeaturePreflightFindings(Array.isArray(findings) ? findings : []);
            return {
                exitCode: res.shouldAbort ? 1 : 0,
                stdout: `${JSON.stringify(res, null, 2)}\n`,
                stderr: '',
            };
        } catch (e) {
            return { exitCode: 1, stdout: '', stderr: `Invalid JSON for --classify-feature: ${String(e)}\n` };
        }
    }

    if (!req.status) return { exitCode: 1, stdout: '', stderr: `${PREFLIGHT_USAGE}\n` };

    if (req.recovery) {
        const hint = recoveryHint(req.status, req.wbs);
        const body = req.json
            ? `${JSON.stringify({ recovery: hint }, null, 2)}\n`
            : hint
              ? `${hint.command}\n`
              : 'no recovery hop\n';
        return { exitCode: 0, stdout: body, stderr: '' };
    }

    // Quick command-aware readiness (0814 R2) — read-only admission decision.
    if (req.operation !== null) {
        const result = quickReadiness({
            wbs: req.wbs,
            status: req.status,
            operation: req.operation,
            dependencies: req.deps,
            depStatuses: req.depStatuses,
            ...(req.filteredCount !== null ? { filteredCount: req.filteredCount } : {}),
            ...(req.requiredSections.length > 0 ? { requiredSections: req.requiredSections } : {}),
            ...(req.presentSections.length > 0 ? { presentSections: req.presentSections } : {}),
            ...(req.force ? { force: true } : {}),
            ...(req.verificationFresh === undefined ? {} : { verificationFresh: req.verificationFresh }),
        });
        const runnable = result.action === 'runnable' || result.action === 'needs-refinement';
        const stdout = req.json
            ? `${JSON.stringify(result, null, 2)}\n`
            : `${result.action}${result.code ? ` ${result.code}` : ''}: ${result.reason}\n`;
        return { exitCode: runnable ? 0 : 2, stdout, stderr: '' };
    }

    const result = preflightTask({
        wbs: req.wbs,
        status: req.status,
        dependencies: req.deps,
        depStatuses: req.depStatuses,
    });
    if (req.json) {
        return {
            exitCode: result.action === 'run' ? 0 : 2,
            stdout: `${JSON.stringify(result, null, 2)}\n`,
            stderr: '',
        };
    }
    if (result.action === 'run') {
        return { exitCode: 0, stdout: `run: ${result.reason ?? 'ok'}\n`, stderr: '' };
    }
    return { exitCode: 2, stdout: `skip ${result.code}: ${result.reason}\n`, stderr: '' };
}
