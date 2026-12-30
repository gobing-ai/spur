/**
 * Phased plan projection (task 1104) — derives the letters-first two-layer
 * A-Z/1-9 plan from a workflow definition's `display` annotations instead of a
 * hand-maintained mirror. Pure def→items formatters over the engine's
 * presentation-only `StateDef.display` (phase/phaseTitle/title/show); the
 * engine never reads `display` at run time and this module never executes
 * workflow actions or guards.
 *
 * Lives beside `step-reporter.ts` and reuses `VisibleItem`/`VisibleOutcome`.
 * It is a separate file because it was a standalone bundle entrypoint for the
 * plugin scripts; script-absorption PR-6 retired that bundle, and `spur task
 * batch-plan` (./batch-plan.ts, PR-5) imports these functions directly.
 */
import type { StateDef, StateDisplay, StateMachineWorkflowDef, WorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import type { VisibleItem, VisibleOutcome } from './step-reporter';

// Task 1176: the plugin's pure policy surface rides this same generated bundle entry, so the
// hand-rolled generated `.mjs` twins import one Node-pure artifact instead of gaining a second
// bundle or registry. Both modules below are import-free and side-effect free.
export * from '../services/planning-admission';
// Task 1178 R2: the pure run-summary aggregation rides the same generated entry, so the plugin's
// run-summary/transcript adapters reach it without a second bundle or registry.
export * from './run-summary';
export * from './task-triage';

// ── Label caps ───────────────────────────────────────────────────────────────

/**
 * Letter for a zero-based plan row: 0→A … 25→Z. Throws past Z — the cap is a
 * correctness boundary, not a rendering choice: callers must split (waves) or
 * stop instead of silently emitting two-letter addresses.
 */
export function planLetter(index: number): string {
    if (!Number.isInteger(index) || index < 0 || index > 25) {
        throw new Error(`plan letter out of range: ${index} (expected 0..25)`);
    }
    return String.fromCharCode(65 + index);
}

/**
 * Digit child label under a single-letter parent: ('B', 0)→B1 … ('B', 8)→B9.
 * Throws past 9 (and for multi-letter parents) — same boundary as `planLetter`.
 */
export function planChild(parent: string, index: number): string {
    if (!Number.isInteger(index) || index < 0 || index > 8) {
        throw new Error(`plan child index out of range: ${index} (expected 0..8 under ${parent})`);
    }
    if (parent.length !== 1 || !/[A-Z]/.test(parent)) {
        throw new Error(`plan child parent must be a single letter: ${parent}`);
    }
    return `${parent}${index + 1}`;
}

// ── Plan items ───────────────────────────────────────────────────────────────

/** One row of the phased plan: a `VisibleItem` plus its prepared text and parent address. */
export interface PhasedPlanItem extends VisibleItem {
    /** Prepared display text (e.g. `B Implement`, `B1 Check task readiness · precheck`). */
    text: string;
    /** Parent address for digits under a phase or prepare letter (e.g. `B`, `A`). */
    parent?: string;
    /** Row title (state title or phase title). Absent when the caller did not supply one. */
    title?: string;
}

/** Canonical ids inside a phased plan. */
const PREPARE_ID = 'prepare';
const REPORT_ID = 'report';
const PHASE_ID_PREFIX = 'phase.';
const TASK_ID_PREFIX = 'task.';
/** Batch wave size: B..Y hold 24 task letters; A/Z bookend every wave. */
const WAVE_SIZE = 24;
/** Task titles truncate to this many characters including the ellipsis. */
const TITLE_CAP = 60;

/** Whether the def is a state-machine workflow (the only kind carrying states/display). */
function isStateMachine(def: WorkflowDef): def is StateMachineWorkflowDef {
    return def.kind !== 'transition-flow' && def.kind !== 'dag';
}

/** Type guard for states carrying a `display` annotation (the projection's input set). */
function hasDisplay(s: StateDef): s is StateDef & { display: StateDisplay } {
    return s.display !== undefined;
}

/** Phase title for a phase key: first declared `phaseTitle`, else the key itself. */
function resolvePhaseTitle(
    states: readonly { id: string; display?: { phase: string; phaseTitle?: string } }[],
    phase: string,
): string {
    for (const s of states) {
        if (s.display?.phase === phase && s.display.phaseTitle !== undefined) return s.display.phaseTitle;
    }
    return phase;
}

/** `<label> <title>` digit text; multi-letter ids (neither `prepare.` nor `task.`) append ` · <id>`. */
function childText(label: string, title: string, id: string): string {
    return id.startsWith('prepare.') || id.startsWith('task.') || id === PREPARE_ID || id === REPORT_ID
        ? `${label} ${title}`
        : `${label} ${title} · ${id}`;
}

/**
 * Build the initial phased plan from a definition. Returns null when no state
 * declares `display` — unannotated pipelines keep the existing flat todo
 * projection unchanged (R1: annotation is additive).
 *
 * Rows: `A Prepare` + A1..A3, then one letter row per phase (first-appearance
 * order in state declaration order) with only `show: 'plan'` states as digits
 * (`show: 'on-entry'` and terminal states never appear — AC2).
 */
export function buildPhasedPlan(def: WorkflowDef): PhasedPlanItem[] | null {
    if (!isStateMachine(def)) return null;
    const annotated = def.states.filter(hasDisplay);
    if (annotated.length === 0) return null;

    const items: PhasedPlanItem[] = [
        { label: 'A', id: PREPARE_ID, outcome: 'pending', title: 'Prepare', text: 'A Prepare' },
        {
            label: 'A1',
            id: 'prepare.1',
            outcome: 'pending',
            parent: 'A',
            title: 'Quick readiness',
            text: 'A1 Quick readiness',
        },
        { label: 'A2', id: 'prepare.2', outcome: 'pending', parent: 'A', title: 'Prepare Git', text: 'A2 Prepare Git' },
        {
            label: 'A3',
            id: 'prepare.3',
            outcome: 'pending',
            parent: 'A',
            title: 'Publish plan',
            text: 'A3 Publish plan',
        },
    ];

    const phases: string[] = [];
    for (const s of def.states) {
        if (s.display !== undefined && !phases.includes(s.display.phase)) phases.push(s.display.phase);
    }

    for (const [phaseIndex, phase] of phases.entries()) {
        const letter = planLetter(phaseIndex + 1); // A is the prepare row
        const phaseTitle = resolvePhaseTitle(def.states, phase);
        items.push({
            label: letter,
            id: `${PHASE_ID_PREFIX}${phase}`,
            outcome: 'pending',
            title: phaseTitle,
            text: `${letter} ${phaseTitle}`,
        });
        let childIndex = 0;
        for (const s of def.states) {
            if (s.display?.phase !== phase || s.display.show === 'on-entry') continue;
            const label = planChild(letter, childIndex++);
            const title = s.display.title ?? s.id;
            items.push({
                label,
                id: s.id,
                outcome: 'pending',
                parent: letter,
                title,
                text: childText(label, title, s.id),
            });
        }
    }
    return items;
}

// ── Phase-table validation ───────────────────────────────────────────────────

/**
 * Validate a definition's `display` phase table. Empty findings = valid.
 * Unannotated definitions (and non-state-machine kinds) are valid by omission
 * — validation is opt-in per annotated workflow, never a global requirement
 * (R3). Findings name the offending state or phase.
 */
export function validatePhaseTable(def: WorkflowDef): string[] {
    if (!isStateMachine(def)) return [];
    const annotated = def.states.filter(hasDisplay);
    if (annotated.length === 0) return [];

    const errors: string[] = [];
    const terminals = new Set(def.terminalStates ?? []);

    for (const s of def.states) {
        if (s.display === undefined && !terminals.has(s.id)) {
            errors.push(
                `state "${s.id}" has no display phase — every non-terminal state must declare display when any state does`,
            );
        }
        if (s.display !== undefined && terminals.has(s.id)) {
            errors.push(`terminal state "${s.id}" must not declare display`);
        }
    }

    const phases: string[] = [];
    for (const s of annotated) {
        if (!phases.includes(s.display.phase)) phases.push(s.display.phase);
    }
    if (phases.length > 25) {
        errors.push(`${phases.length} phases exceed the 25 plan letters (B-Z); split the workflow or drop phase rows`);
    }
    for (const phase of phases) {
        const members = annotated.filter((s) => s.display.phase === phase);
        if (members.length > 9) {
            errors.push(
                `phase "${phase}" has ${members.length} states — at most 9 digit children fit under one letter`,
            );
        }
        const titles = [...new Set(members.map((s) => s.display.phaseTitle).filter((t) => t !== undefined))];
        if (titles.length > 1) {
            errors.push(
                `phase "${phase}" has conflicting phaseTitle values: ${titles.map((t) => `"${t}"`).join(', ')}`,
            );
        }
    }
    return errors;
}

// ── On-entry insertion ───────────────────────────────────────────────────────

/**
 * Insert the `show: 'on-entry'` state's digit the moment the host enters it
 * (R2: plan-visible states stay constant on every pass; on-entry states appear
 * only when reached). Pure: returns a new array; existing labels never change
 * so a loop verify→test-fix→verify re-renders identically; re-entering an
 * already-present state is a no-op (label stability). Terminal or unannotated
 * states leave the plan unchanged.
 */
export function insertOnEntry(items: PhasedPlanItem[], stateId: string, def: WorkflowDef): PhasedPlanItem[] {
    if (!isStateMachine(def)) return items;
    if (items.some((i) => i.id === stateId)) return items;
    const display = def.states.find((s) => s.id === stateId)?.display;
    if (display === undefined || (def.terminalStates ?? []).includes(stateId)) return items;

    const phaseRow = items.find((i) => i.id === `${PHASE_ID_PREFIX}${display.phase}`);
    if (phaseRow === undefined) return items;
    const children = items.filter((i) => i.parent === phaseRow.label);
    const label = planChild(phaseRow.label, children.length);
    const title = display.title ?? stateId;
    const item: PhasedPlanItem = {
        label,
        id: stateId,
        outcome: 'pending',
        parent: phaseRow.label,
        title,
        text: childText(label, title, stateId),
    };
    const last = children.at(-1) ?? phaseRow;
    const at = items.indexOf(last) + 1;
    return [...items.slice(0, at), item, ...items.slice(at)];
}

// ── Batch plan (host-driven waves) ───────────────────────────────────────────

/** One task entry the host already froze into the batch. */
export interface BatchTask {
    wbs: string;
    name: string;
}

/** Truncate to `TITLE_CAP` characters, ellipsis included in the count. */
function truncateTitle(name: string): string {
    if (name.length <= TITLE_CAP) return name;
    // Drop a dangling high surrogate so the cut never splits an astral character.
    return `${name.slice(0, TITLE_CAP - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

/**
 * Slice the frozen task list into waves of 24 and render each wave's plan
 * (R5): `A Prepare batch` + A1..A4, one letter B..Y per task with no digit
 * children, then `Z Batch report`. Letters come from `planLetter` so the A-Z
 * cap is enforced, not assumed.
 */
export function buildBatchPlan(tasks: BatchTask[]): PhasedPlanItem[][] {
    const waves: PhasedPlanItem[][] = [];
    for (let offset = 0; offset < tasks.length; offset += WAVE_SIZE) {
        const items: PhasedPlanItem[] = [
            { label: 'A', id: PREPARE_ID, outcome: 'pending', title: 'Prepare batch', text: 'A Prepare batch' },
            {
                label: 'A1',
                id: 'prepare.1',
                outcome: 'pending',
                parent: 'A',
                title: 'Resolve and freeze task set',
                text: 'A1 Resolve and freeze task set',
            },
            {
                label: 'A2',
                id: 'prepare.2',
                outcome: 'pending',
                parent: 'A',
                title: 'Order by dependencies',
                text: 'A2 Order by dependencies',
            },
            {
                label: 'A3',
                id: 'prepare.3',
                outcome: 'pending',
                parent: 'A',
                title: 'Prepare Git',
                text: 'A3 Prepare Git',
            },
            {
                label: 'A4',
                id: 'prepare.4',
                outcome: 'pending',
                parent: 'A',
                title: 'Publish plan',
                text: 'A4 Publish plan',
            },
        ];
        tasks.slice(offset, offset + WAVE_SIZE).forEach((task, i) => {
            const label = planLetter(i + 1);
            const title = `${task.wbs} ${truncateTitle(task.name)}`;
            items.push({
                label,
                id: `${TASK_ID_PREFIX}${task.wbs}`,
                outcome: 'pending',
                title,
                text: `${label} ${title}`,
            });
        });
        items.push({ label: 'Z', id: REPORT_ID, outcome: 'pending', title: 'Batch report', text: 'Z Batch report' });
        waves.push(items);
    }
    return waves;
}

// ── Batch schedule (dev-run --all --schedule auto) ──────────────────────────────────

/** One frozen batch task with its `dependencies[]` and the repo paths its Design/Plan names. */
export interface ScheduleTask {
    wbs: string;
    dependencies?: string[];
    files?: string[];
    /** Task `estimate_hours`; a missing one counts as 1 when ranking chains. */
    estimateHours?: number;
    /** Task `priority` (`P0`..`P3`); breaks ties between equally long chains. */
    priority?: string;
}

/** A serialization edge added because two tasks declare the same file. */
export interface ScheduleOverlap {
    before: string;
    after: string;
    files: string[];
}

/** Deterministic batch schedule: execution-batch.md §2.4 order plus the parallel recommendation. */
export interface BatchSchedule {
    /** §2.4 Kahn order: longest remaining chain first, then priority, then WBS. Empty on a cycle. */
    order: string[];
    /** Dependency levels: every task in wave N depends only on tasks in earlier waves. */
    waves: string[][];
    /** Representative dependency cycle (first node repeated last), else null. */
    cycle: string[] | null;
    overlaps: ScheduleOverlap[];
    /** Estimated batch hours one at a time and with `concurrency` slots; null unless every task has an estimate. */
    hours: { sequential: number; parallel: number } | null;
    mode: 'sequential' | 'parallel';
    reason: string;
}

const byWbs = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

type ByTask = (a: string, b: string) => number;

/** Kahn's algorithm over `preds` (task → tasks it waits for); returns the emitted prefix. */
function kahnOrder(nodes: string[], preds: Map<string, Set<string>>, first: ByTask = byWbs): string[] {
    const indegree = new Map(nodes.map((n) => [n, preds.get(n)?.size ?? 0]));
    const succ = new Map<string, string[]>(nodes.map((n) => [n, []]));
    for (const [n, ps] of preds) for (const p of ps) succ.get(p)?.push(n);
    const ready = nodes.filter((n) => indegree.get(n) === 0).sort(first);
    const order: string[] = [];
    for (let n = ready.shift(); n !== undefined; n = ready.shift()) {
        order.push(n);
        for (const s of succ.get(n) ?? []) {
            const d = (indegree.get(s) ?? 0) - 1;
            indegree.set(s, d);
            if (d === 0) {
                ready.push(s);
                ready.sort(first);
            }
        }
    }
    return order;
}

/** Critical-path comparator: longest estimated chain from the task to the batch end, then priority, then WBS. */
function byCriticalPath(order: string[], preds: Map<string, Set<string>>, byId: Map<string, ScheduleTask>): ByTask {
    const tail = new Map<string, number>();
    const chain = (n: string): number => (byId.get(n)?.estimateHours ?? 1) + (tail.get(n) ?? 0);
    for (const n of [...order].reverse()) {
        for (const p of preds.get(n) ?? []) tail.set(p, Math.max(tail.get(p) ?? 0, chain(n)));
    }
    const priority = (n: string): string => byId.get(n)?.priority ?? 'P9';
    return (a, b) => chain(b) - chain(a) || priority(a).localeCompare(priority(b)) || byWbs(a, b);
}

/** Hours until the last task ends when `slots` workers each take the first ready task in `order`. */
function parallelHours(
    order: string[],
    preds: Map<string, Set<string>>,
    byId: Map<string, ScheduleTask>,
    slots: number,
): number {
    const end = new Map<string, number>();
    const waiting = [...order];
    let now = 0;
    while (waiting.length > 0) {
        const running = [...end.values()].filter((e) => e > now);
        const next = waiting.findIndex((n) => [...(preds.get(n) ?? [])].every((p) => (end.get(p) ?? Infinity) <= now));
        if (running.length < slots && next >= 0) {
            const n = waiting.splice(next, 1)[0] as string;
            end.set(n, now + (byId.get(n)?.estimateHours ?? 1));
        } else {
            now = Math.min(...running);
        }
    }
    return Math.max(0, ...end.values());
}

/** DFS over the nodes Kahn could not emit; returns one cycle path such as `[a, b, a]`. */
function findCycle(remaining: Set<string>, preds: Map<string, Set<string>>): string[] {
    const state = new Map<string, 'visiting' | 'done'>();
    const stack: string[] = [];
    const visit = (n: string): string[] | null => {
        state.set(n, 'visiting');
        stack.push(n);
        for (const p of [...(preds.get(n) ?? [])].sort(byWbs)) {
            if (!remaining.has(p)) continue;
            if (state.get(p) === 'visiting') return [...stack.slice(stack.indexOf(p)), p];
            if (!state.has(p)) {
                const cycle = visit(p);
                if (cycle) return cycle;
            }
        }
        stack.pop();
        state.set(n, 'done');
        return null;
    };
    for (const n of [...remaining].sort(byWbs)) {
        if (state.has(n)) continue;
        const cycle = visit(n);
        if (cycle) return cycle;
    }
    return [];
}

/**
 * Schedule a frozen batch for `/sp:dev-run --all`. In-set `dependencies[]` are edges; out-of-set ones
 * are ignored because Step 2.3 already resolved them by status. Declared file overlap adds a
 * serialization edge (sp:parallel-execution row 3); a task that declares no files has an unknown
 * footprint, so it serializes against every task (recorded as an overlap with empty `files`). Recommends `parallel` only when some wave
 * holds ≥2 tasks and `concurrency` ≥2 — a chain gains nothing from worktree fan-out. Among ready tasks
 * the longest remaining chain goes first, which shortens a parallel batch; it cannot shorten a sequential one.
 */
export function scheduleBatch(tasks: ScheduleTask[], opts: { concurrency?: number } = {}): BatchSchedule {
    const byId = new Map<string, ScheduleTask>();
    for (const t of tasks) if (!byId.has(t.wbs)) byId.set(t.wbs, t);
    const nodes = [...byId.keys()].sort(byWbs);
    const preds = new Map(nodes.map((n) => [n, new Set((byId.get(n)?.dependencies ?? []).filter((d) => byId.has(d)))]));

    const emitted = kahnOrder(nodes, preds);
    if (emitted.length < nodes.length) {
        const cycle = findCycle(new Set(nodes.filter((n) => !emitted.includes(n))), preds);
        return {
            order: [],
            waves: [],
            cycle,
            overlaps: [],
            hours: null,
            mode: 'sequential',
            reason: `dependency cycle ${cycle.join(' → ')}`,
        };
    }

    const depOrder = kahnOrder(nodes, preds, byCriticalPath(emitted, preds, byId));
    // Overlap edges always point forward in the dependency-only order, so they cannot close a cycle.
    const files = new Map(nodes.map((n) => [n, new Set((byId.get(n)?.files ?? []).map(normalizeTaskPath))]));
    const overlaps: ScheduleOverlap[] = [];
    for (let i = 0; i < depOrder.length; i++) {
        const before = depOrder[i] as string;
        const beforeFiles = files.get(before) ?? new Set<string>();
        for (const after of depOrder.slice(i + 1)) {
            const shared = [...beforeFiles].filter((f) => files.get(after)?.has(f)).sort();
            const undeclared = beforeFiles.size === 0 || (files.get(after)?.size ?? 0) === 0;
            if (shared.length === 0 && !undeclared) continue;
            overlaps.push({ before, after, files: shared });
            preds.get(after)?.add(before);
        }
    }

    const order = kahnOrder(nodes, preds, byCriticalPath(depOrder, preds, byId));
    const level = new Map<string, number>();
    for (const n of order) {
        let l = 0;
        for (const p of preds.get(n) ?? []) l = Math.max(l, (level.get(p) ?? 0) + 1);
        level.set(n, l);
    }
    const waves: string[][] = [];
    for (const n of order) {
        const l = level.get(n) ?? 0;
        waves[l] = [...(waves[l] ?? []), n].sort(byWbs);
    }

    const widest = Math.max(0, ...waves.map((w) => w.length));
    const concurrency = opts.concurrency ?? 2;
    let reason = `widest wave holds ${widest} independent tasks`;
    if (nodes.length < 2) reason = 'fewer than two tasks';
    else if (concurrency < 2) reason = 'concurrency is 1';
    else if (widest < 2) reason = 'every wave holds one task (dependency, file-overlap or undeclared-files chain)';
    const mode = nodes.length >= 2 && concurrency >= 2 && widest >= 2 ? 'parallel' : 'sequential';
    const estimates = nodes.map((n) => byId.get(n)?.estimateHours);
    const hours = estimates.every((e) => e !== undefined)
        ? {
              sequential: estimates.reduce((sum, e) => sum + e, 0),
              parallel: parallelHours(order, preds, byId, concurrency),
          }
        : null;
    return { order, waves, cycle: null, overlaps, hours, mode, reason };
}

function normalizeTaskPath(path: string): string {
    return path.trim().replace(/^\.\//, '');
}

/**
 * A task's declared files (G76 1341): backticked repo-relative path tokens in its
 * `### Design` and `### Plan` sections, normalized like {@link scheduleBatch}'s overlap
 * input. Pure — the caller filters to paths that exist on disk. A `:line` suffix is dropped.
 * ponytail: regex extractor; upgrade to a frontmatter `files:` key if receipts show collisions it misses.
 */
export function declaredTaskFiles(content: string): string[] {
    const files = new Set<string>();
    for (const section of content.split(/^(?=### )/m)) {
        if (!/^### (Design|Plan)\b/.test(section)) continue;
        for (const [, token] of section.matchAll(/`([^`\s]+)`/g)) {
            const path = normalizeTaskPath((token ?? '').replace(/:\d+(-\d+)?$/, ''));
            // Repo-relative file paths only: a slash, an extension, no scheme or absolute root.
            if (/^[\w.@-][\w./@-]*\/[\w.@-]+\.\w+$/.test(path) && !path.startsWith('../')) files.add(path);
        }
    }
    return [...files];
}

/**
 * A task row's phase digits (R5): one digit per phase row of the task's
 * workflow plan, addressed under the task's letter. Row ids stay
 * `phase.<key>`; labels are fresh so they never collide with the wave letters.
 */
export function taskPhaseChildren(taskLetter: string, plan: PhasedPlanItem[]): PhasedPlanItem[] {
    if (!Array.isArray(plan)) return [];
    return plan
        .filter((i) => i.id.startsWith(PHASE_ID_PREFIX) && i.label.length === 1)
        .map((row, i) => {
            const label = planChild(taskLetter, i);
            return {
                label,
                id: row.id,
                outcome: row.outcome,
                parent: taskLetter,
                title: row.title,
                text: `${label} ${row.title}`,
            };
        });
}

// ── Host status mapping ──────────────────────────────────────────────────────

/**
 * Map an engine outcome to host-todo status when the HOST performs lifecycle
 * transitions (AC6): only `completed` and `active` are host-observable facts;
 * the engine-decided outcomes (`skipped`/`failed`/`unattempted`/`blocked`) and
 * `pending` all render as pending — the host decides them, never the renderer.
 */
export function hostStatus(outcome: VisibleOutcome): 'completed' | 'in_progress' | 'pending' {
    if (outcome === 'completed') return 'completed';
    if (outcome === 'active') return 'in_progress';
    return 'pending';
}

/** Human text for the host todo list: appends `[outcome]` only for the four host-decided outcomes. */
export function hostText(item: PhasedPlanItem): string {
    const hostDecided =
        item.outcome === 'skipped' ||
        item.outcome === 'failed' ||
        item.outcome === 'unattempted' ||
        item.outcome === 'blocked';
    return hostDecided ? `${item.text} [${item.outcome}]` : item.text;
}
