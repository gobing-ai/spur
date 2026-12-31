/**
 * FeatureService — core feature verbs over PlanningWriteService and direct corpus reads.
 *
 * Design §2.2/§2.4, delivery §1.1. Features use position-encoding hierarchical IDs
 * (DD-14): single-letter top-level nodes, children append one digit per level.
 * Parent is derived by dropping the last character.
 */

import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { bundledConfigRoot } from '@gobing-ai/spur-config/loader';
import {
    acquireCreateLock,
    atomicWriteAsync,
    MarkdownDocument,
    parseChecklist,
    stripAcFence,
    validateAcceptanceCriteria,
} from '@gobing-ai/spur-domain';
import type { FileSystem } from '@gobing-ai/ts-runtime';
import { PlanningReadError } from '../errors';
import type { FeatureReceiptRunPort } from '../workflow/feature-verification-receipt';
import {
    type CheckFeatureFindings,
    defaultVerdictRunDir,
    FeatureCheckService,
    findOtherP0InStatus,
} from './feature-check';
import {
    blockedStateFile,
    computeSyncFingerprint,
    parseBlockedState,
    readVerdictMtimeVector,
    type SyncFingerprintInput,
    serializeBlockedState,
} from './feature-sync-suppression';
import type { OperationContext, ResolveOperationContextInput } from './operation-context';
import { assertPlanningSnapshotComplete, type PlanningSnapshot, readPlanningSnapshot } from './planning-snapshot';
import { type EntityRef, type PlanningWriteService, setTaskFeature, type WriteResult } from './planning-write-service';
import { TaskLocator } from './task-locator';

/** A task row rendered into a feature's `## Tasks` table. */
interface TaskRow {
    wbs: string;
    name: string;
    status: string;
}

/** Proposal returned by `deriveFeatureStatus`. */
export interface FeatureSyncProposal {
    featureId: string;
    from: string;
    to: string;
    reason: string;
    requiresConfirm?: boolean;
    gateBlocked?: boolean;
    gateFindings?: CheckFeatureFindings[];
    hops?: string[];
    /** 1119: the proposal stops short of `done` only because the feature-verification receipt is missing or invalid. */
    receiptPending?: boolean;
}

/** Options for feature status sync operations. */
export interface FeatureSyncOptions {
    dryRun?: boolean;
    forceConfirm?: boolean;
    /** 1004 R3: bypass repeated-BLOCKED suppression — always run the live derivation. */
    force?: boolean;
    /** One operation's parsed inputs; never retained on this service instance. */
    snapshot?: PlanningSnapshot;
    /** 1119: run-store ports for the completion-boundary receipt probe (CLI wires the project DB). */
    receiptRunPort?: FeatureReceiptRunPort;
    /** Who started this sync; the transition hook mints each hop's operation context from it. */
    source?: FeatureTransitionSource;
}

/** The call fields a sync hop's operation context is minted from. */
export type FeatureTransitionSource = Omit<ResolveOperationContextInput, 'op' | 'target'>;

/** Result of a single feature status sync. */
export interface FeatureSyncResult {
    proposal: FeatureSyncProposal;
    applied: boolean;
    appliedHops: string[];
    /**
     * 0418 R3: set when a proposed hop into `active` was refused because another
     * P0 feature is already `active` (one-active-goal WIP limit). Surfaces the
     * conflict at the moment the lifecycle would have created it silently.
     */
    goalConflict?: { featureId: string; status: string };
    /**
     * 1004 R3: set when this result is the replayed prior BLOCKED outcome — the
     * persisted suppression state matched the current input fingerprint, so the
     * hops were not re-derived.
     */
    suppressed?: true;
}

/** Result of a bulk feature status sync over all features with linked tasks. */
export interface FeatureSyncAllResult {
    totalFeatures: number;
    evaluated: number;
    updatedCount: number;
    results: FeatureSyncResult[];
}

/** Dependencies injected into FeatureService. */
export interface FeatureServiceContext {
    /** Run directory holding receipts and verdicts; must match the one the transition gate reads. Guessed from `tasksDir` when absent. */
    runDir?: string;
    fs: FileSystem;
    writeService: PlanningWriteService;
    featuresDir: string;
    /** Active task folder (default I/O). Always scanned. */
    tasksDir: string;
    /**
     * Optional multi-folder task corpus (phase folders from `.spur/config.yaml`).
     * When set, `collectTasksByFeature` / `move` scan **every** registered folder —
     * not only `tasksDir` — so cascade `feature_id` rewrites cover docs/tasks2, tasks3, …
     * Same shape as TaskService / TaskLocator (`folders` keys are resolved via `fs.resolve`).
     */
    foldersConfig?: { folders: Record<string, unknown> };
    projectName?: string;
    actor?: string;
    /** F98: bundled config root seam for the feature template; defaults to `bundledConfigRoot()`. */
    bundledRoot?: () => string | null;
    /**
     * Guarded transition for sync hops (G86 1691): the host's `feature.transition` handler. It
     * commits through {@link FeatureService.transition}, so that method never calls it. Absent only
     * where no host is composed (service-level tests).
     */
    transitionHook?: (id: string, toStatus: string, source?: FeatureTransitionSource) => Promise<WriteResult>;
}

/** Tokens a feature template may carry (F98). `goal` stays empty: `create()` takes no goal input. */
interface FeatureTemplateVars {
    id: string;
    name: string;
    createdAt: string;
    goal: string;
}

/**
 * Render feature template tokens. A callback replacer keeps `$&`/`$1` in a name literal, and the
 * name is YAML-escaped only in the `name: "{{ NAME }}"` frontmatter line — headings and Gherkin
 * stay raw. An empty goal collapses its placeholder block so no extra blank lines remain.
 */
function renderFeatureTemplate(template: string, vars: FeatureTemplateVars): string {
    let out = template;
    if (vars.goal.trim() === '') {
        out = out.replace(/\n\n[ \t]*\{\{\s*GOAL\s*\}\}[ \t]*\n\n/, '\n\n');
    }
    const frontmatterEnd = out.indexOf('\n---', 3);
    const escapedName = JSON.stringify(vars.name).slice(1, -1);
    return out.replace(
        /(^[ \t]*name: ")\{\{\s*NAME\s*\}\}(?=")|\{\{\s*(ID|NAME|CREATED_AT|GOAL)\s*\}\}/gm,
        (_match, namePrefix: string | undefined, token: string | undefined, offset: number) => {
            if (namePrefix !== undefined) {
                return `${namePrefix}${offset < frontmatterEnd ? escapedName : vars.name}`;
            }
            switch (token) {
                case 'ID':
                    return vars.id;
                case 'NAME':
                    return vars.name;
                case 'CREATED_AT':
                    return vars.createdAt;
                default:
                    return vars.goal;
            }
        },
    );
}

/** Feature summary returned by list/show. */
export interface FeatureSummary {
    id: string;
    name: string;
    status: string;
    priority: string;
    filePath: string;
    frontmatter: Record<string, unknown>;
}

/** Show result: feature summary + full markdown content. */
export interface FeatureShowResult extends FeatureSummary {
    content: string;
}

/** Job enqueued when a feature action is invoked. */
export interface FeatureActionJob {
    featureId: string;
    action: string;
    command: string;
    channel?: string;
    skipDeps?: boolean;
}

/** Supported feature action names array. */
export const FEATURE_ACTION_NAMES = ['brainstorm', 'plan'] as const;

/** Union type of supported feature action names. */
export type FeatureActionName = (typeof FEATURE_ACTION_NAMES)[number];

/** Check if an action name is a supported feature action. */
export function isFeatureActionName(action: string): action is FeatureActionName {
    return (FEATURE_ACTION_NAMES as readonly string[]).includes(action as FeatureActionName);
}

/** Map supported feature action names to their CLI command invocations. */
export const FEATURE_ACTION_COMMANDS: Record<FeatureActionName, (id: string) => string> = {
    brainstorm: (id) => `/sp:dev-brainstorm "Improve existing feature ${id}" --skip-discovery`,
    plan: (id) => `/sp:dev-plan "Plan existing feature ${id}" --feature ${id} --auto`,
};

const FEATURE_FILE_RE = /^([A-Z][1-9]*)_(.+)\.md$/;

/**
 * Strip a redundant leading section header from a feature section body.
 *
 * This mirrors task section updates: callers pass the section name separately,
 * so a body file that starts with `## Acceptance Criteria` would duplicate the
 * heading unless stripped before the shared write path replaces the section.
 */
function stripLeadingSectionHeader(body: string, sectionName: string): string {
    const match = body.match(/^(\s*)#{1,6}\s+(.+?)\s*(?:\n|$)/);
    if (match === null) return body;
    const headingText = (match[2] ?? '').trim();
    if (headingText.toLowerCase() !== sectionName.trim().toLowerCase()) return body;
    return body.slice(match[0].length).replace(/^\n+/, '');
}

/** Core feature verbs over PlanningWriteService and direct corpus reads. */
export class FeatureService {
    readonly ctx: FeatureServiceContext;

    constructor(ctx: FeatureServiceContext) {
        this.ctx = ctx;
    }

    /** Compute parent ID by dropping the last character. "A1" → "A", "A" → null. */
    parentOf(id: string): string | null {
        if (id.length <= 1) return null;
        return id.slice(0, -1);
    }

    /** Compute depth from ID length. "A" = 1, "A1" = 2, "A11" = 3. */
    depthOf(id: string): number {
        return id.length;
    }

    /** Validate a feature ID against the DD-14 pattern. */
    isValidId(id: string): boolean {
        return /^[A-Z][1-9]*$/.test(id);
    }

    /**
     * Create a new feature file via PlanningWriteService.
     *
     * ID allocation runs **inside the create-lock** (R1, DD-14): the directory
     * scan that picks the next child digit / free group letter and the file
     * write are one atomic critical section, so concurrent creates cannot
     * allocate the same ID and clobber each other.
     */
    async create(name: string, parentId?: string): Promise<WriteResult> {
        return this.ctx.writeService.createAllocated(this.ctx.featuresDir, async () => {
            const id = await this.allocateId(parentId ?? null);
            const slug = this.slugify(name);
            const content = await this.featureTemplate(id, name);
            return { ref: this.makeRef(id, slug), content };
        });
    }

    /**
     * Update a feature's scalar frontmatter field (e.g. `priority`) via the
     * shared write path (R2). Status changes go through {@link transition} so
     * the lifecycle guard runs; this is for non-lifecycle fields. Machine-owned
     * keys are rejected so `--field status` cannot bypass the lifecycle FSM,
     * the History append, and the `feature.transitioned` event (mirrors
     * `TaskService.updateField`'s guard).
     *
     * The `tags` field is an array (`z.array(z.string())`) and the scalar
     * `setFrontmatterField` path would write a quoted string that fails the
     * schema on re-parse. Route `tags` through the array write path instead —
     * comma-split the value so `--field tags --value wayfinder-map` and
     * `--field tags --value a,b` both round-trip as a YAML list (task 0473 R6).
     */
    async update(id: string, key: string, value: string): Promise<WriteResult> {
        const protectedKeys = new Set(['status', 'id', 'schema_version', 'created_at', 'updated_at']);
        if (protectedKeys.has(key)) {
            throw new Error(
                `Field "${key}" is not settable via update — status changes go through the lifecycle ` +
                    `transition (spur feature update ${id} <status>); id and timestamps are machine-owned.`,
            );
        }
        const ref = await this.refFor(id);
        if (key === 'tags') {
            const tags = value
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean);
            return this.ctx.writeService.updateFrontmatterArray(ref, key, tags);
        }
        return this.ctx.writeService.updateFrontmatter(ref, key, value);
    }

    /**
     * Transition a feature to a new lifecycle status via the shared write path (R2).
     * The per-call `actor` (e.g. the API caller) takes precedence over the context
     * actor so the History entry attributes the change correctly; mirrors
     * `TaskService.updateStatus`.
     */
    async transition(id: string, toStatus: string, actor?: string, operation?: OperationContext): Promise<WriteResult> {
        const ref = await this.refFor(id);
        return this.ctx.writeService.transition(ref, toStatus, actor ?? this.ctx.actor ?? 'system', operation);
    }

    /** Apply one sync hop through the host's guarded handler when one is wired. */
    private async syncHop(id: string, toStatus: string, source?: FeatureTransitionSource): Promise<void> {
        if (this.ctx.transitionHook !== undefined) await this.ctx.transitionHook(id, toStatus, source);
        else await this.transition(id, toStatus);
    }

    /** Replace an existing feature section body from a source file. */
    async updateSection(id: string, sectionName: string, sourceFile: string): Promise<WriteResult> {
        const ref = await this.refFor(id);
        const current = await this.ctx.fs.readFile(ref.filePath);
        const doc = MarkdownDocument.parse(current, 'feature');
        if (!doc.sectionNames.includes(sectionName)) {
            throw new Error(
                `Feature ${id} does not contain section "${sectionName}". Available sections: ${doc.sectionNames.join(', ')}. ` +
                    'To list valid section names without a failed write: `spur task sections <wbs> list`.',
            );
        }
        const raw = await this.ctx.fs.readFile(sourceFile);
        const body = stripLeadingSectionHeader(raw, sectionName);
        let result = await this.ctx.writeService.updateSection(ref, sectionName, body);
        // 1180 R3: a deprecated feature is frozen but the write still lands (exit code stays
        // 0); the freeze note rides `warnings[]` so CLI and server both surface it.
        if ((doc.frontmatterData?.status as string | undefined) === 'deprecated') {
            result = {
                ...result,
                warnings: [
                    ...(result.warnings ?? []),
                    `Feature ${id} is deprecated (frozen); change it only as part of removal`,
                ],
            };
        }
        // Write-time mirror of `feature check` L3.ac-bdd-error (same validator, same
        // checklist-tier exemption): a Gherkin AC without a `Feature:` line is the
        // recurring authoring slip, so name it at the write instead of the next check.
        if (sectionName === 'Acceptance Criteria' && body.trim().length > 0) {
            const acBody = stripAcFence(body);
            const looksGherkin = /^\s*(Feature:|Scenario:|Scenario Outline:)/m.test(acBody);
            if (looksGherkin || parseChecklist(acBody).length === 0) {
                const errors = validateAcceptanceCriteria(acBody).errors.map(
                    (e) => `L3.ac-bdd-error: BDD: ${e.message}`,
                );
                if (errors.length > 0) result = { ...result, warnings: [...(result.warnings ?? []), ...errors] };
            }
        }
        return result;
    }

    /** Replace the feature's body content (everything after frontmatter). */
    async updateBody(id: string, body: string): Promise<WriteResult> {
        const ref = await this.refFor(id);
        return this.ctx.writeService.updateBody(ref, body);
    }

    /** List features. */
    async list(): Promise<FeatureSummary[]> {
        const results: FeatureSummary[] = [];
        let names: string[];
        try {
            names = await this.ctx.fs.readDir(this.ctx.featuresDir);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
            throw new PlanningReadError(this.ctx.featuresDir, error);
        }
        const featureEntries = names
            .map((name) => {
                const match = name.match(FEATURE_FILE_RE);
                const eid = match?.[1];
                const eslug = match?.[2];
                return eid && eslug ? { name, eid, eslug } : null;
            })
            .filter((entry): entry is { name: string; eid: string; eslug: string } => entry !== null);
        const BATCH = 32;
        for (let i = 0; i < featureEntries.length; i += BATCH) {
            const batch = featureEntries.slice(i, i + BATCH);
            const batchResults = await Promise.all(
                batch.map(async ({ name, eid, eslug }) => {
                    const filePath = `${this.ctx.featuresDir}/${name}`;
                    try {
                        const raw = await this.ctx.fs.readFile(filePath);
                        const fm = MarkdownDocument.parseFrontmatterOnly(raw) ?? {};
                        return {
                            id: eid,
                            name: (fm.name as string) ?? eslug,
                            status: (fm.status as string) ?? 'backlog',
                            priority: (fm.priority as string) ?? 'P2',
                            filePath,
                            frontmatter: fm as Record<string, unknown>,
                        };
                    } catch (error) {
                        throw new PlanningReadError(filePath, error);
                    }
                }),
            );
            results.push(...batchResults);
        }
        return results;
    }

    /** Show a single feature by ID. */
    async show(id: string): Promise<FeatureShowResult | null> {
        try {
            const names = await this.ctx.fs.readDir(this.ctx.featuresDir);
            for (const name of names) {
                const match = name.match(FEATURE_FILE_RE);
                if (!match) continue;
                const eid = match[1];
                const eslug = match[2];
                if (!eid || !eslug) continue;
                if (eid !== id) continue;
                const filePath = `${this.ctx.featuresDir}/${name}`;
                const raw = await this.ctx.fs.readFile(filePath);
                const doc = MarkdownDocument.parse(raw, 'feature');
                return {
                    id: eid,
                    name: (doc.frontmatterData?.name as string) ?? eslug,
                    status: (doc.frontmatterData?.status as string) ?? 'backlog',
                    priority: (doc.frontmatterData?.priority as string) ?? 'P2',
                    filePath,
                    frontmatter: (doc.frontmatterData ?? {}) as Record<string, unknown>,
                    content: raw,
                };
            }
        } catch {
            // dir doesn't exist
        }
        return null;
    }

    /**
     * Regenerate `INDEX.md` (the ID-encoded tree) and repopulate each feature's
     * `## Tasks` auto-gen marker region from task `feature_id` edges (design §4.3).
     *
     * - INDEX.md is fully regenerated, deterministic (sorted by ID).
     * - `## Tasks` is rewritten ONLY between the auto-gen markers via
     *   `replaceMarkerRegion`; everything else in the feature file — and every
     *   task file — is left untouched (R2).
     * - A feature is written only when its rendered table actually differs from
     *   what is on disk, so `tasksUpdated` counts real changes rather than writes
     *   and an unrelated feature never lands in the working tree as a no-op touch.
     *
     * @param options.featureId  Restrict the per-feature `## Tasks` rewrite to a single
     *                           feature. INDEX.md is still regenerated (it is global and
     *                           deterministic — it changes only if the tree changed).
     *                           Use this to keep a refresh from sweeping unrelated
     *                           features into the working tree alongside scoped work.
     * @returns the rendered INDEX content, the count of features whose Tasks
     *          region actually changed, and the features skipped during the
     *          Tasks-region pass as `{id, reason}`, reason one of
     *          `unclosed-code-fence` | `duplicate-sections` |
     *          `missing-tasks-section` | `no-tasks-marker-region`
     *          (R4, task 1008; classified by root cause in 1009).
     */
    async refresh(options?: {
        featureId?: string;
        snapshot?: PlanningSnapshot;
    }): Promise<{ index: string; tasksUpdated: number; skipped: Array<{ id: string; reason: string }> }> {
        const snapshot = options?.snapshot ?? (await this.planningSnapshot());
        const features = [...snapshot.features];
        features.sort((a, b) => a.id.localeCompare(b.id));

        // ── R1: INDEX.md tree ──
        const index = renderIndex(features);
        await atomicWriteAsync(
            `${this.ctx.featuresDir}/INDEX.md`,
            index,
            'INDEX',
            this.ctx.fs,
            this.ctx.projectName ?? 'spur',
        );

        // ── R2: per-feature ## Tasks marker region ──
        const tasksByFeature = snapshot.tasksByFeature;
        const targets = options?.featureId ? features.filter((f) => f.id === options.featureId) : features;
        let tasksUpdated = 0;
        // R4 (task 1008/1009): a feature whose Tasks region can't be updated used
        // to be skipped silently. Classify every skip (checked in precedence order:
        // a fence hides later headings, so it outranks the missing-section look).
        const skipped: Array<{ id: string; reason: string }> = [];
        for (const feature of targets) {
            const rows = tasksByFeature.get(feature.id) ?? [];
            const table = renderTasksTable(rows);
            const raw = feature.raw;
            const doc = MarkdownDocument.parse(raw, 'feature');
            if (doc.unclosedFenceLine() !== null) {
                skipped.push({ id: feature.id, reason: 'unclosed-code-fence' });
                continue;
            }
            if (doc.duplicateSectionNames.length > 0) {
                skipped.push({ id: feature.id, reason: 'duplicate-sections' });
                continue;
            }
            if (!doc.hasSection('Tasks')) {
                skipped.push({ id: feature.id, reason: 'missing-tasks-section' });
                continue;
            }
            try {
                doc.replaceMarkerRegion('Tasks', table);
            } catch (err) {
                // Only the marker-missing guard is a skip; any other domain guard is a new
                // failure mode and must surface, not be mislabeled as a missing region.
                if (!(err instanceof Error && err.message.startsWith('No marker region found'))) throw err;
                skipped.push({ id: feature.id, reason: 'no-tasks-marker-region' });
                continue;
            }
            const next = doc.serialize();
            if (next === raw) continue; // roster already current → no write, no working-tree churn
            await atomicWriteAsync(feature.filePath, next, feature.id, this.ctx.fs, this.ctx.projectName ?? 'spur');
            tasksUpdated += 1;
        }

        return { index, tasksUpdated, skipped };
    }

    /**
     * Derive proposed feature status from its linked tasks state per ADR/0322.
     * Conservative forward-only derivation mapping.
     */
    async deriveFeatureStatus(
        featureId: string,
        options?: { receiptRunPort?: FeatureReceiptRunPort; snapshot?: PlanningSnapshot },
    ): Promise<FeatureSyncProposal> {
        const snapshot = options?.snapshot ?? (await this.planningSnapshot());
        const feature = snapshot.features.find((candidate) => candidate.id === featureId);
        if (!feature) {
            throw new Error(`Feature ${featureId} not found`);
        }

        const linkedTasks = snapshot.tasksByFeature.get(featureId) ?? [];
        const from = feature.status;

        // 1180 R4: `deprecated` is sticky — no task-based rule may pull a frozen feature
        // back into active work. This precedes the no-linked-tasks, reopen and blocked rules,
        // so `sync` (incl. `--all`/`--force`) proposes no change and `check --fix` leaves it alone.
        if (from === 'deprecated') {
            return {
                featureId,
                from,
                to: 'deprecated',
                reason: 'Feature is deprecated (frozen)',
            };
        }

        if (linkedTasks.length === 0) {
            return {
                featureId,
                from,
                to: from,
                reason: 'No linked tasks found',
            };
        }

        // 1191 R1 (ADR-137 S5): `deprecated` reads as terminal-linked here so a frozen task
        // stops holding its feature back — without it a feature whose only remaining work is
        // deprecated can never leave `verifying`. It stays out of `doneTasks`/`activeTasks`
        // below, so the "at least one done" rule keeps its meaning.
        const isTerminal = (st: string) => st === 'done' || st === 'cancelled' || st === 'deprecated';
        const terminalTasks = linkedTasks.filter((t) => isTerminal(t.status));
        const doneTasks = linkedTasks.filter((t) => t.status === 'done');
        const activeTasks = linkedTasks.filter((t) => t.status === 'wip' || t.status === 'testing');
        const nonTerminalTasks = linkedTasks.filter((t) => !isTerminal(t.status));

        // Reopen rule: closed feature with non-terminal tasks
        if (from === 'done' || from === 'cancelled') {
            if (nonTerminalTasks.length > 0) {
                return {
                    featureId,
                    from,
                    to: 'active',
                    reason: 'Linked tasks contain non-terminal work while feature is closed',
                    requiresConfirm: true,
                    hops: ['active'],
                };
            }
            return {
                featureId,
                from,
                to: from,
                reason: 'All linked tasks are terminal and feature is closed',
            };
        }

        // Shared check inputs for both probes: the L4 AC gate and the 1119 receipt probe
        // must see identical dirs so a receipt finding can only come from the receipt itself.
        const checkSvc = new FeatureCheckService(this.ctx.fs, undefined, this.ctx.fs.getProjectRoot());
        // Multi-folder scan (parity with collectTasksByFeature / feature check CLI).
        const tasksDirs = this.ctx.foldersConfig
            ? Object.keys(this.ctx.foldersConfig.folders).map((p) => this.ctx.fs.resolve(p))
            : [this.ctx.tasksDir];
        if (!tasksDirs.includes(this.ctx.tasksDir)) tasksDirs.unshift(this.ctx.tasksDir);
        const checkOptions = {
            featuresDir: this.ctx.featuresDir,
            tasksDir: this.ctx.tasksDir,
            tasksDirs,
            runDir: this.runDir(),
            snapshot,
        };

        // Helper to evaluate L4 AC gate before transitioning into verifying or done
        const checkL4Gate = async (): Promise<{ pass: boolean; findings: CheckFeatureFindings[] }> => {
            const res = await checkSvc.check(feature.filePath, featureId, checkOptions);
            const l4Errors = res.findings.filter((f) => f.layer === 'L4' && f.severity === 'error');
            return { pass: l4Errors.length === 0, findings: res.findings };
        };

        // All tasks terminal (with at least 1 done) -> propose advance to done via legal hops
        if (terminalTasks.length === linkedTasks.length && doneTasks.length > 0) {
            if (from === 'done') {
                return { featureId, from, to: 'done', reason: 'All linked tasks are terminal and feature is done' };
            }

            const gate = await checkL4Gate();
            if (!gate.pass) {
                const targetBeforeVerifying = from === 'backlog' || from === 'blocked' ? 'active' : from;
                return {
                    featureId,
                    from,
                    to: targetBeforeVerifying,
                    reason: 'L4 AC-traceability gate failed; stopped before verifying',
                    gateBlocked: true,
                    gateFindings: gate.findings,
                    ...(from !== targetBeforeVerifying ? { hops: [targetBeforeVerifying] } : {}),
                };
            }

            // 1119: completion must not outrun the feature-verification receipt. A second
            // probe at the completion boundary (`--as done`) is consulted ONLY for
            // `L4.feature-receipt-*` errors, and only after the ordinary L4 AC gate passed —
            // today's stop-before-verifying outcomes keep their exact shape.
            const completion = await checkSvc.check(feature.filePath, featureId, {
                ...checkOptions,
                asStatus: 'done',
                receiptRunPort: options?.receiptRunPort,
            });
            const receiptErrors = completion.findings.filter(
                (f) => f.severity === 'error' && f.code.startsWith('L4.feature-receipt-'),
            );
            if (receiptErrors.length > 0) {
                // 1119: never claim done without the feature-verification receipt; stop at
                // verifying. Not `gateBlocked` on purpose — a receipt-only stop must not
                // persist as a repeated BLOCKED state (the 1004 fingerprint cannot see the
                // receipt file), or the next sync after the receipt lands would replay it.
                const hops =
                    from === 'backlog' || from === 'blocked'
                        ? ['active', 'verifying']
                        : from === 'active'
                          ? ['verifying']
                          : [];
                return {
                    featureId,
                    from,
                    to: 'verifying',
                    reason: 'feature-verification receipt missing or invalid; stopped at verifying',
                    receiptPending: true,
                    gateFindings: receiptErrors,
                    ...(hops.length > 0 ? { hops } : {}),
                };
            }

            // L4 gate passed -> calculate hops to done
            let hops: string[] = [];
            if (from === 'backlog' || from === 'blocked') {
                hops = ['active', 'verifying', 'done'];
            } else if (from === 'active') {
                hops = ['verifying', 'done'];
            } else if (from === 'verifying') {
                hops = ['done'];
            }

            return {
                featureId,
                from,
                to: 'done',
                reason: 'All linked tasks are terminal and L4 AC gate passed',
                ...(hops.length > 0 ? { hops } : {}),
            };
        }

        // Active work present
        if (activeTasks.length > 0) {
            if (from === 'active') {
                return { featureId, from, to: 'active', reason: 'Linked tasks contain active work' };
            }
            return {
                featureId,
                from,
                to: 'active',
                reason: 'Linked tasks contain active work (wip or testing)',
                hops: ['active'],
            };
        }

        // All non-terminal tasks are blocked
        if (nonTerminalTasks.length > 0 && nonTerminalTasks.every((t) => t.status === 'blocked')) {
            if (from === 'blocked') {
                return { featureId, from, to: 'blocked', reason: 'All non-terminal linked tasks are blocked' };
            }
            return {
                featureId,
                from,
                to: 'blocked',
                reason: 'All non-terminal linked tasks are blocked',
                hops: ['blocked'],
            };
        }

        return {
            featureId,
            from,
            to: from,
            reason: 'Linked tasks state does not trigger status transition',
        };
    }

    /**
     * Sync a feature's status with its linked tasks.
     *
     * 1004 R3 (moved from the deleted bounded-sync wrapper script): a BLOCKED outcome is persisted with its
     * input fingerprint; a later call with the identical fingerprint replays the prior result
     * (`suppressed: true`) without re-deriving hops. `--force`/`forceConfirm` bypass the
     * replay; dry-run stays read-only (never replays, never persists); a non-BLOCKED outcome
     * or a one-active-goal conflict clears the state (conflicts are external corpus state the
     * fingerprint cannot invalidate).
     */
    async syncFeature(
        featureId: string,
        options?: FeatureSyncOptions & { verdictMtimeVector?: string[] },
    ): Promise<FeatureSyncResult> {
        const snapshot = options?.snapshot ?? (await this.planningSnapshot());
        // forceConfirm is an explicit re-attempt of a deferred hop — it must bypass the replay
        // exactly like --force, or a confirmed reopen would replay the prior deferral.
        const suppressible = options?.force !== true && options?.dryRun !== true && options?.forceConfirm !== true;
        if (suppressible) {
            const replay = await this.replaySuppressedBlocked(featureId, snapshot, options?.verdictMtimeVector);
            if (replay) return { ...replay, suppressed: true };
        }

        const result = await this.runSyncFeature(featureId, { ...options, snapshot });
        // State management runs on every fresh (non-dry-run) outcome: a forced non-blocked
        // result must still clear a stale blocked state, and a forced blocked result
        // re-persists with the fresh fingerprint (dry-run never touches the state).
        if (options?.dryRun !== true) {
            await this.recordBlockedSyncState(
                featureId,
                result,
                result.applied ? undefined : snapshot,
                options?.verdictMtimeVector,
            );
        }
        return result;
    }

    /** Live derivation + application path (suppression wrapper lives in {@link syncFeature}). */
    private async runSyncFeature(featureId: string, options?: FeatureSyncOptions): Promise<FeatureSyncResult> {
        const proposal = await this.deriveFeatureStatus(featureId, options);

        if (proposal.from === proposal.to) {
            return { proposal, applied: false, appliedHops: [] };
        }

        if (options?.dryRun) {
            return { proposal, applied: false, appliedHops: [] };
        }

        if (proposal.requiresConfirm && !options?.forceConfirm) {
            return { proposal, applied: false, appliedHops: [] };
        }

        const hops = proposal.hops ?? (proposal.from !== proposal.to ? [proposal.to] : []);
        if (hops.length === 0) {
            return { proposal, applied: false, appliedHops: [] };
        }

        const appliedHops: string[] = [];
        let appliedProposal = proposal;
        try {
            for (const hop of hops) {
                // 0418 R3: the lifecycle must not silently create a state its own rules
                // forbid. A P0 feature auto-activating into `active` while another P0 is
                // already active would manufacture the two-active-goal corpus — refuse
                // the hop, surface the conflict, and leave the corpus legal. The
                // operator still has a CLI path (advance the older goal first, or
                // transition manually once a goal slot is free).
                if (hop === 'active') {
                    const conflict = await this.findOneActiveGoalConflict(featureId, options?.snapshot);
                    if (conflict !== null) {
                        return {
                            proposal: {
                                ...proposal,
                                reason: `Activation blocked by one-active-goal: P0 feature "${conflict.featureId}" is already ${conflict.status}`,
                            },
                            applied: false,
                            appliedHops,
                            goalConflict: conflict,
                        };
                    }
                }
                await this.syncHop(featureId, hop, options?.source);
                appliedHops.push(hop);
            }

            // 1247 R1/R3: the `verifying` hop's onEnter runs the feature-verification pass (1246),
            // but the hop list was derived BEFORE that pass recorded its receipt — so a PASS it
            // just wrote is invisible to this call. Re-derive exactly once, and only when the
            // verifying hop actually landed (a denied, goal-conflicted or dry-run path never
            // reaches here). R2: anything short of the receipt-gated `done` hop leaves the feature
            // in `verifying` and names both the receipt finding and the rework edge.
            if (proposal.receiptPending === true && appliedHops.at(-1) === 'verifying') {
                const next = await this.deriveFeatureStatus(featureId, { ...options, snapshot: undefined });
                if (next.to === 'done' && next.hops?.length === 1 && next.hops[0] === 'done') {
                    await this.syncHop(featureId, 'done', options?.source);
                    appliedHops.push('done');
                    appliedProposal = { ...next, from: proposal.from };
                } else {
                    const findings = next.gateFindings ?? proposal.gateFindings ?? [];
                    const codes = findings.map((f) => f.code).join(', ');
                    appliedProposal = {
                        ...proposal,
                        reason:
                            `${proposal.reason}${codes.length > 0 ? ` (${codes})` : ''}; ` +
                            `rework with \`spur feature update ${featureId} active\``,
                        ...(findings.length > 0 ? { gateFindings: findings } : {}),
                    };
                }
            }
        } finally {
            // R2 (0625): a multi-hop sync may land an earlier hop before a later
            // lifecycle guard rejects. Refresh in `finally` whenever any hop landed,
            // so both successful and partial syncs converge the touched roster.
            if (appliedHops.length > 0) {
                await this.refresh({ featureId });
            }
        }

        return { proposal: appliedProposal, applied: true, appliedHops };
    }

    private runDir(): string {
        return this.ctx.runDir ?? defaultVerdictRunDir(this.ctx.tasksDir);
    }

    /**
     * 1004 R3: the prior BLOCKED outcome when its persisted fingerprint still matches the
     * current inputs, else null. Never derives hops — the fingerprint inputs are read directly.
     */
    private async replaySuppressedBlocked(
        featureId: string,
        snapshot: PlanningSnapshot,
        verdictMtimeVector?: string[],
    ): Promise<FeatureSyncResult | null> {
        const statePath = blockedStateFile(featureId, this.runDir());
        let prior: ReturnType<typeof parseBlockedState> = null;
        try {
            if (await this.ctx.fs.exists(statePath)) prior = parseBlockedState(await this.ctx.fs.readFile(statePath));
        } catch {
            return null;
        }
        if (!prior) return null;
        const inputs = await this.syncFingerprintInputs(featureId, snapshot, verdictMtimeVector);
        if (inputs === null) return null;
        return computeSyncFingerprint(inputs) === prior.inputFingerprint ? prior.result : null;
    }

    /**
     * 1004 R3: persist a BLOCKED outcome keyed by its input fingerprint; clear the state on a
     * non-BLOCKED outcome. Persistence is best-effort — a failed write degrades to the
     * pre-1004 invoke-every-time behavior, never to a wrong result.
     */
    private async recordBlockedSyncState(
        featureId: string,
        result: FeatureSyncResult,
        snapshot?: PlanningSnapshot,
        verdictMtimeVector?: string[],
    ): Promise<void> {
        const runDir = this.runDir();
        const statePath = blockedStateFile(featureId, runDir);
        const blocked =
            result.goalConflict === undefined &&
            (result.proposal.gateBlocked === true || (!result.applied && result.proposal.from !== result.proposal.to));
        if (!blocked) {
            try {
                if (await this.ctx.fs.exists(statePath)) await this.ctx.fs.deleteFile(statePath);
            } catch {
                // Best-effort clear.
            }
            return;
        }
        const inputs = await this.syncFingerprintInputs(featureId, snapshot, verdictMtimeVector);
        if (inputs === null) return;
        const state = {
            featureId: result.proposal.featureId,
            inputFingerprint: computeSyncFingerprint(inputs),
            proposal: result.proposal,
            classification: 'blocked' as const,
            result,
            persistedAt: new Date().toISOString(),
        };
        try {
            await this.ctx.fs.ensureDir(runDir);
            await this.ctx.fs.writeFile(statePath, serializeBlockedState(state));
        } catch {
            // Best-effort persist — the live result is still correct.
        }
    }

    /** Fingerprint inputs for the suppression state: feature content, task statuses, verdict mtimes. */
    private async syncFingerprintInputs(
        featureId: string,
        snapshot?: PlanningSnapshot,
        verdictMtimeVector?: string[],
    ): Promise<SyncFingerprintInput | null> {
        const current = snapshot ?? (await this.planningSnapshot());
        const feature = current.features.find((candidate) => candidate.id === featureId);
        if (!feature) return null;
        const tasks = current.tasksByFeature.get(featureId) ?? [];
        return {
            featureContentHash: createHash('sha256').update(feature.raw).digest('hex'),
            taskStatusVector: tasks.map((t) => `${t.wbs}:${t.status}`),
            verdictMtimeVector: verdictMtimeVector ?? (await readVerdictMtimeVector(this.ctx.fs, this.runDir())),
        };
    }

    /**
     * 0418 R3: first other P0 feature currently `active`, or null when activating
     * `featureId` would respect the one-active-goal limit. Same corpus scan the
     * feature-check L3 rule uses — one WIP-limit definition, one enforcement.
     */
    private async findOneActiveGoalConflict(
        featureId: string,
        snapshot?: PlanningSnapshot,
    ): Promise<{ featureId: string; status: string } | null> {
        const feature =
            snapshot?.features.find((candidate) => candidate.id === featureId) ?? (await this.show(featureId));
        if (feature === null || feature.frontmatter.priority !== 'P0') return null;
        if (snapshot !== undefined) {
            const conflict = snapshot.features.find(
                (candidate) =>
                    candidate.id !== featureId && candidate.priority === 'P0' && candidate.status === 'active',
            );
            return conflict === undefined ? null : { featureId: conflict.id, status: conflict.status };
        }
        const conflict = await findOtherP0InStatus(this.ctx.fs, this.ctx.featuresDir, featureId, ['active']);
        return conflict === null ? null : { featureId: conflict.id, status: conflict.status };
    }

    /**
     * Sync all features that have linked tasks.
     */
    async syncAllFeatures(options?: FeatureSyncOptions): Promise<FeatureSyncAllResult> {
        const snapshot = await this.planningSnapshot();
        const verdictMtimeVector = await readVerdictMtimeVector(this.ctx.fs, this.runDir());
        const allFeatures = snapshot.features;
        const tasksByFeature = snapshot.tasksByFeature;
        const evaluated = allFeatures.filter((f) => (tasksByFeature.get(f.id) ?? []).length > 0);

        const results: FeatureSyncResult[] = [];
        let updatedCount = 0;

        for (const f of evaluated) {
            try {
                const res = await this.syncFeature(f.id, { ...options, snapshot, verdictMtimeVector });
                if (res.applied) updatedCount++;
                results.push(res);
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                results.push({
                    proposal: {
                        featureId: f.id,
                        from: f.status,
                        to: f.status,
                        reason: `Transition blocked by guard: ${message}`,
                    },
                    applied: false,
                    appliedHops: [],
                });
            }
        }

        return {
            totalFeatures: allFeatures.length,
            evaluated: evaluated.length,
            updatedCount,
            results,
        };
    }

    /** TaskLocator spanning active + configured phase folders (SSOT multi-folder walk). */
    private taskLocator(): TaskLocator {
        return new TaskLocator({
            fs: this.ctx.fs,
            tasksDir: this.ctx.tasksDir,
            foldersConfig: this.ctx.foldersConfig,
        });
    }

    private async planningSnapshot(): Promise<PlanningSnapshot> {
        const snapshot = await readPlanningSnapshot({
            fs: this.ctx.fs,
            taskDirs: this.taskLocator().folderDirs(),
            featuresDir: this.ctx.featuresDir,
        });
        assertPlanningSnapshotComplete(snapshot);
        return snapshot;
    }

    /** Scan registered task folders for `feature_id` edges, grouped by feature ID. */
    async collectTasksByFeature(): Promise<Map<string, TaskRow[]>> {
        const byFeature = new Map<string, TaskRow[]>();
        for (const dir of this.taskLocator().folderDirs()) {
            let names: string[];
            try {
                names = await this.ctx.fs.readDir(dir);
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
                throw new PlanningReadError(dir, error);
            }
            for (const name of names) {
                if (!/^\d{4}_.+\.md$/.test(name)) continue;
                const wbs = name.match(/^(\d{4})_/)?.[1];
                if (!wbs) continue;
                try {
                    const raw = await this.ctx.fs.readFile(`${dir}/${name}`);
                    const doc = MarkdownDocument.parse(raw, 'task');
                    const fm = doc.frontmatterData ?? {};
                    const fid = (fm.feature_id as string | undefined) ?? (fm['feature-id'] as string | undefined);
                    if (fid === undefined) continue;
                    const row: TaskRow = {
                        wbs,
                        name: (fm.name as string | undefined) ?? wbs,
                        status: (fm.status as string | undefined) ?? 'backlog',
                    };
                    const list = byFeature.get(fid) ?? [];
                    list.push(row);
                    byFeature.set(fid, list);
                } catch (error) {
                    throw new PlanningReadError(`${dir}/${name}`, error);
                }
            }
        }
        // Deterministic order: WBS ascending within each feature.
        for (const list of byFeature.values()) {
            list.sort((a, b) => a.wbs.localeCompare(b.wbs));
        }
        return byFeature;
    }

    /**
     * Move a feature to a new parent — a CASCADE RENAME (design §2.4, DD-14).
     *
     * Because the ID encodes position, a move re-IDs the node AND every descendant,
     * renames their files, rewrites each `id` frontmatter + heading, updates every
     * task `feature_id` edge, and appends a History entry on all touched files.
     *
     * Atomicity (R3): the full old→new plan is validated BEFORE any write (collision
     * / ≤9-children / not-into-own-subtree). The apply phase tracks every created
     * and deleted path and rolls back best-effort on a mid-cascade failure.
     *
     * @param id          The feature to move.
     * @param newParentId New parent ID, or `null`/undefined to move to a top-level group letter.
     * @param opts.dryRun When true, returns the plan + affected tasks with ZERO writes.
     */
    async move(id: string, newParentId?: string | null, opts?: { dryRun?: boolean; expectedDigest?: string }) {
        return this.moveRows([{ id, parent: newParentId ?? null }], opts, false);
    }

    /** Plan and apply a whole wave of independent subtree moves under one allocation lock. */
    async moveBatch(input: unknown, opts?: { dryRun?: boolean; expectedDigest?: string }) {
        if (!Array.isArray(input) || input.length === 0) throw new Error('Feature move plan must be a non-empty array');
        const rows = input.map((row: unknown) => {
            if (
                typeof row !== 'object' ||
                row === null ||
                !('id' in row) ||
                typeof row.id !== 'string' ||
                !('parent' in row) ||
                (row.parent !== null && typeof row.parent !== 'string')
            ) {
                throw new Error('Feature move plan rows require a string id and a string or null parent');
            }
            return { id: row.id, parent: row.parent };
        });
        if (opts?.dryRun !== true && !opts?.expectedDigest)
            throw new Error('Feature batch move requires a reviewed --expected-digest');
        return this.moveRows(rows, opts, true);
    }

    private async moveRows(
        rows: { id: string; parent: string | null }[],
        opts: { dryRun?: boolean; expectedDigest?: string } | undefined,
        batch: boolean,
    ) {
        const roots = rows.map((row) => row.id);
        if (new Set(roots).size !== roots.length) throw new Error('Duplicate feature move source');
        for (const { id, parent } of rows) {
            if (!this.isValidId(id)) throw new Error(`Invalid feature id: ${id}`);
            if (parent !== null && !this.isValidId(parent)) throw new Error(`Invalid parent id: ${parent}`);
            if (parent?.startsWith(id)) {
                throw new Error(`Cannot move feature "${id}" into itself or its own subtree (target "${parent}")`);
            }
            if (roots.some((other) => other !== id && (id.startsWith(other) || parent?.startsWith(other)))) {
                throw new Error(`Overlapping feature move roots or moving parent for "${id}"; split the wave`);
            }
        }

        // ── Lock domain (R3): the create-lock serializes feature-ID allocation,
        // so a concurrent create/move cannot allocate a colliding target id or
        // interleave with this cascade. Allocation + collision-check + apply are
        // one critical section. ──
        const lock = acquireCreateLock(this.ctx.featuresDir, this.ctx.fs);
        try {
            // ── Build the old→new ID map for the node + all descendants ──
            const all = await this.list();
            const byId = new Map(all.map((f) => [f.id, f]));
            const sourceDigest = await this.moveSourceDigest();
            if (!batch && opts?.expectedDigest !== undefined && opts.expectedDigest !== sourceDigest) {
                throw new Error(
                    `Stale feature move plan: expected source digest ${opts.expectedDigest}, current digest ${sourceDigest}`,
                );
            }

            const mapping: Record<string, string> = {};
            const reserved = new Set<string>();
            for (const { id, parent } of rows) {
                if (!byId.has(id)) throw new Error(`Feature ${id} not found`);
                if (parent !== null && !byId.has(parent)) throw new Error(`Parent feature ${parent} not found`);
                const newRootId = await this.allocateId(parent, reserved);
                for (const feature of all.filter((candidate) => candidate.id.startsWith(id))) {
                    const newId = newRootId + feature.id.slice(id.length);
                    if (byId.has(newId) || reserved.has(newId))
                        throw new Error(`Move collision: target id "${newId}" already exists`);
                    mapping[feature.id] = newId;
                    reserved.add(newId);
                }
            }

            // Affected tasks: any task whose feature_id is in the moved subtree.
            const movedSet = new Set(Object.keys(mapping));
            const affectedTasks = await this.tasksWithFeatureIds(movedSet);
            const taskEdges = affectedTasks.map((task) => {
                const to = mapping[task.featureId];
                if (to === undefined) throw new Error(`Unmapped task feature edge: ${task.wbs}`);
                return { wbs: task.wbs, from: task.featureId, to };
            });
            if (batch && (await this.moveSourceDigest()) !== sourceDigest)
                throw new Error('Stale feature move plan: feature/task source changed during planning');
            const planDigest = createHash('sha256')
                .update(JSON.stringify({ sourceDigest, rows, mapping, taskEdges }))
                .digest('hex');
            if (batch && opts?.expectedDigest !== undefined && opts.expectedDigest !== planDigest) {
                throw new Error(
                    `Stale feature move plan: expected plan digest ${opts.expectedDigest}, current plan digest ${planDigest}`,
                );
            }

            if (opts?.dryRun === true) {
                return {
                    movedCount: movedSet.size,
                    mapping,
                    tasksUpdated: affectedTasks.map((t) => t.wbs),
                    taskEdges,
                    dryRun: true,
                    sourceDigest,
                    planDigest,
                    nextSourceDigest: sourceDigest,
                };
            }

            const applied = await this.applyMove(all, movedSet, mapping, affectedTasks, movedSet.size, sourceDigest);
            try {
                return { ...applied, taskEdges, planDigest, nextSourceDigest: await this.moveSourceDigest() };
            } catch (error) {
                throw new Error(`Feature move applied, but post-apply digest is unavailable: ${String(error)}`);
            }
        } finally {
            lock.release();
        }
    }

    /** Execute the validated move plan (best-effort atomic). Called inside the create-lock. */
    private async applyMove(
        all: FeatureSummary[],
        movedSet: Set<string>,
        mapping: Record<string, string>,
        affectedTasks: Array<{ wbs: string; path: string; featureId: string }>,
        movedCount: number,
        sourceDigest: string,
    ): Promise<{
        movedCount: number;
        mapping: Record<string, string>;
        tasksUpdated: string[];
        dryRun: boolean;
        sourceDigest: string;
    }> {
        const now = new Date().toISOString();
        const created: string[] = [];
        const removed: Array<{ path: string; content: string }> = [];
        try {
            // 1) Rename + rewrite each feature file in the subtree.
            for (const f of all.filter((x) => movedSet.has(x.id))) {
                const newId = mapping[f.id];
                if (newId === undefined) continue;
                const raw = await this.ctx.fs.readFile(f.filePath);
                const doc = MarkdownDocument.parse(raw, 'feature');
                doc.setFrontmatterField('id', newId, { quote: true });
                doc.setFrontmatterField('updated_at', now);
                appendFeatureHistory(doc, now, `moved ${f.id} → ${newId}`);
                const slug = basename(f.filePath)
                    .replace(/^[A-Z][1-9]*_/, '')
                    .replace(/\.md$/, '');
                const newPath = `${this.ctx.featuresDir}/${newId}_${slug}.md`;
                removed.push({ path: f.filePath, content: raw });
                const movedContent = doc.serialize().replace(/^#\s+[A-Z][1-9]*:/m, `# ${newId}:`);
                await atomicWriteAsync(newPath, movedContent, newId, this.ctx.fs, this.ctx.projectName ?? 'spur');
                created.push(newPath);
                if (newPath !== f.filePath) await this.ctx.fs.deleteFile(f.filePath);
            }

            // 2) Update every task feature_id edge in the moved subtree.
            for (const task of affectedTasks) {
                const newFid = mapping[task.featureId];
                if (newFid === undefined) continue;
                const raw = await this.ctx.fs.readFile(task.path);
                const doc = MarkdownDocument.parse(raw, 'task');
                setTaskFeature(doc, newFid);
                doc.setFrontmatterField('updated_at', now);
                appendFeatureHistory(doc, now, `feature_id ${task.featureId} → ${newFid}`);
                removed.push({ path: task.path, content: raw });
                await atomicWriteAsync(
                    task.path,
                    doc.serialize(),
                    task.wbs,
                    this.ctx.fs,
                    this.ctx.projectName ?? 'spur',
                );
            }
        } catch (err) {
            // Best-effort rollback: report any failed restoration rather than claiming success.
            const rollbackFailures: string[] = [];
            for (const p of created) {
                try {
                    await this.ctx.fs.deleteFile(p);
                } catch (error) {
                    rollbackFailures.push(`${p}: ${String(error)}`);
                }
            }
            for (const { path, content } of removed) {
                try {
                    await atomicWriteAsync(path, content, 'rollback', this.ctx.fs, this.ctx.projectName ?? 'spur');
                } catch (error) {
                    rollbackFailures.push(`${path}: ${String(error)}`);
                }
            }
            if (rollbackFailures.length > 0) {
                throw new Error(
                    `Feature move failed; rollback incomplete: ${String(err)}; ${rollbackFailures.join('; ')}`,
                );
            }
            throw new Error(
                `Feature move failed and was rolled back: ${err instanceof Error ? err.message : String(err)}`,
            );
        }

        return { movedCount, mapping, tasksUpdated: affectedTasks.map((t) => t.wbs), dryRun: false, sourceDigest };
    }

    /** Digest every feature and task input that can change a move allocation or edge rewrite. */
    private async moveSourceDigest(): Promise<string> {
        const snapshot = await this.planningSnapshot();
        const material = JSON.stringify({
            features: snapshot.features
                .map((feature) => [feature.id, feature.raw] as const)
                .sort((a, b) => a[0].localeCompare(b[0])),
            tasks: snapshot.tasks.map((task) => [task.wbs, task.raw] as const).sort((a, b) => a[0].localeCompare(b[0])),
        });
        return createHash('sha256').update(material, 'utf8').digest('hex');
    }

    /** Find tasks whose `feature_id` is in the given set (all registered task folders). */
    private async tasksWithFeatureIds(
        ids: Set<string>,
    ): Promise<Array<{ wbs: string; path: string; featureId: string }>> {
        const out: Array<{ wbs: string; path: string; featureId: string }> = [];
        for (const dir of this.taskLocator().folderDirs()) {
            let names: string[];
            try {
                names = await this.ctx.fs.readDir(dir);
            } catch {
                continue;
            }
            for (const name of names) {
                if (!/^\d{4}_.+\.md$/.test(name)) continue;
                const wbs = name.match(/^(\d{4})_/)?.[1];
                if (!wbs) continue;
                try {
                    const path = `${dir}/${name}`;
                    const raw = await this.ctx.fs.readFile(path);
                    const fm = MarkdownDocument.parse(raw, 'task').frontmatterData ?? {};
                    const fid = (fm.feature_id as string | undefined) ?? (fm['feature-id'] as string | undefined);
                    if (fid !== undefined && ids.has(fid)) {
                        out.push({ wbs, path, featureId: fid });
                    }
                } catch {
                    // skip unparseable
                }
            }
        }
        out.sort((a, b) => a.wbs.localeCompare(b.wbs));
        return out;
    }

    // ─── Private helpers ────────────────────────────────────────────────

    private resolveFeaturePath(id: string, slug: string): string {
        return `${this.ctx.featuresDir}/${id}_${slug}.md`;
    }

    /** Resolve a feature ID to its `EntityRef` by scanning the corpus. Throws if not found. */
    private async refFor(id: string): Promise<EntityRef> {
        const names = await this.ctx.fs.readDir(this.ctx.featuresDir);
        for (const name of names) {
            const match = name.match(FEATURE_FILE_RE);
            if (match?.[1] === id) {
                return {
                    kind: 'feature',
                    id,
                    filePath: `${this.ctx.featuresDir}/${name}`,
                    folder: this.ctx.featuresDir,
                };
            }
        }
        throw new Error(`Feature ${id} not found in ${this.ctx.featuresDir}`);
    }

    private slugify(name: string): string {
        return name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '');
    }

    private makeRef(id: string, slug: string): EntityRef {
        return {
            kind: 'feature',
            id,
            filePath: this.resolveFeaturePath(id, slug),
            folder: this.ctx.featuresDir,
        };
    }

    private async allocateId(parentId: string | null, reserved: ReadonlySet<string> = new Set()): Promise<string> {
        let existing: string[];
        try {
            const names = await this.ctx.fs.readDir(this.ctx.featuresDir);
            existing = [...reserved];
            for (const name of names) {
                const match = name.match(FEATURE_FILE_RE);
                const captured = match?.[1];
                if (captured) {
                    existing.push(captured);
                }
            }
        } catch {
            // Directory doesn't exist yet — allocate first ID
            return parentId === null ? 'A' : `${parentId}1`;
        }

        if (parentId === null) {
            for (let c = 'A'.charCodeAt(0); c <= 'Z'.charCodeAt(0); c++) {
                const letter = String.fromCharCode(c);
                if (!existing.includes(letter)) return letter;
            }
            throw new Error('No unused top-level feature letters available (A-Z exhausted)');
        }

        const prefix = parentId;
        const childLength = prefix.length + 1;
        const children = new Set<number>();
        for (const eid of existing) {
            if (eid.startsWith(prefix) && eid.length === childLength) {
                const char = eid[childLength - 1];
                if (char) {
                    const digit = parseInt(char, 10);
                    if (digit >= 1 && digit <= 9) {
                        children.add(digit);
                    }
                }
            }
        }
        for (let d = 1; d <= 9; d++) {
            if (!children.has(d)) return `${prefix}${d}`;
        }
        throw new Error(`Parent ${parentId} has reached the 9-child limit`);
    }

    /**
     * Render a new feature file from the feature template: the project override
     * (`.spur/templates/feature/default.md`) wins over the bundled canonical asset, and a
     * missing template fails loudly — there is no inline fallback (F98).
     */
    private async featureTemplate(id: string, name: string): Promise<string> {
        const now = new Date().toISOString();
        const projectPath = this.ctx.fs.resolve('.spur', 'templates', 'feature', 'default.md');
        let template: string | undefined;
        let bundledPath: string | null = null;
        if (await this.ctx.fs.exists(projectPath)) {
            template = await this.ctx.fs.readFile(projectPath);
        } else {
            const root = (this.ctx.bundledRoot ?? bundledConfigRoot)();
            if (root !== null) {
                bundledPath = join(root, 'templates', 'feature', 'default.md');
                if (await this.ctx.fs.exists(bundledPath)) template = await this.ctx.fs.readFile(bundledPath);
            }
        }
        if (template === undefined) {
            throw new Error(
                `no feature template found; tried:\n` +
                    `  - ${projectPath}\n` +
                    (bundledPath !== null ? `  - ${bundledPath}\n` : '') +
                    'create a project override at .spur/templates/feature/default.md or ship templates/feature/default.md in the bundled config tree',
            );
        }
        return renderFeatureTemplate(template, { id, name, createdAt: now, goal: '' });
    }

    /**
     * Fulfill an asynchronous feature action request by enqueuing a job and
     * returning the `runId`. Note: `check` remains the sole synchronous exception
     * and does NOT go through `fulfillAction` (per F81/0352).
     *
     * @throws if the feature file does not exist or action is unsupported.
     */
    async fulfillAction(
        featureId: string,
        action: string,
        enqueue: (job: FeatureActionJob) => Promise<string>,
        options?: { channel?: string; skipDeps?: boolean },
    ): Promise<{ runId: string; action: string; status: 'queued' }> {
        const feature = await this.show(featureId);
        if (!feature) {
            throw new Error(`Feature not found: ${featureId}`);
        }
        if (!isFeatureActionName(action)) {
            throw new Error(`Unsupported feature action: ${action}`);
        }

        const runId = await enqueue({
            featureId,
            action,
            command: FEATURE_ACTION_COMMANDS[action](featureId),
            channel: options?.channel,
            skipDeps: options?.skipDeps,
        });
        return { runId, action, status: 'queued' };
    }
}

// ─── INDEX + Tasks rendering (module-level, pure) ────────────────────────

/** A feature node for the INDEX tree (subset of FeatureSummary). */
interface IndexNode {
    id: string;
    name: string;
    status: string;
    filePath: string;
}

/**
 * Render the `INDEX.md` ID-encoded tree (design §4.3) — deterministic.
 *
 * Features sort by ID; depth = ID length (DD-14). Each node prints a
 * `tree`-style connector based on whether it is the last child of its parent,
 * followed by `[status] [ID: name](relative-link)`.
 */
function renderIndex(features: IndexNode[]): string {
    const sorted = [...features].sort((a, b) => a.id.localeCompare(b.id));
    const ids = new Set(sorted.map((f) => f.id));

    const lines: string[] = ['# Feature Index', '', '<!-- AUTO-GENERATED by spur feature refresh -->'];
    for (const f of sorted) {
        const depth = f.id.length - 1; // top-level (length 1) = depth 0
        const indent = '    '.repeat(depth);
        const connector = depth === 0 ? '' : isLastChild(f.id, sorted, ids) ? '└── ' : '├── ';
        const slug = basename(f.filePath);
        lines.push(`${indent}${connector}[${f.status}] **${f.id}**: ${f.name} ([${slug}](./${slug}))`);
    }
    lines.push('<!-- END AUTO-GENERATED -->', '');
    return lines.join('\n');
}

/** True if `id` is the highest (lexicographically last) child of its parent in the corpus. */
function isLastChild(id: string, sorted: IndexNode[], _ids: Set<string>): boolean {
    const parent = id.length <= 1 ? null : id.slice(0, -1);
    const siblings = sorted.filter((f) => (f.id.length <= 1 ? null : f.id.slice(0, -1)) === parent);
    const last = siblings.at(-1);
    return last?.id === id;
}

/** The file name of a path (no directory). */
function basename(filePath: string): string {
    const parts = filePath.split('/');
    return parts.at(-1) ?? filePath;
}

/**
 * Append a History bullet line to a feature or task doc (DD-14 move audit trail).
 * Mirrors the write-service bullet format: `- {ISO-ts} {note} (system)`. Creates
 * the section body if `## History` exists but is empty.
 */
function appendFeatureHistory(doc: MarkdownDocument, timestamp: string, note: string): void {
    if (!doc.hasSection('History')) return; // no History section → nothing to append to
    const existing = doc.getSection('History') ?? '';
    const line = `- ${timestamp} ${note} (system)`;
    const updated = existing.trim().length > 0 ? `${existing.trimEnd()}\n${line}\n` : `\n${line}\n`;
    doc.replaceSection('History', updated);
}

/** Render the `## Tasks` table content (between the auto-gen markers). */
function renderTasksTable(rows: TaskRow[]): string {
    if (rows.length === 0) {
        return '_No linked tasks._';
    }
    const header = '| WBS | Task | Status |\n| --- | ---- | ------ |';
    const body = rows.map((r) => `| ${r.wbs} | ${escapePipes(r.name)} | ${r.status} |`).join('\n');
    return `${header}\n${body}`;
}

/** Escape pipe characters so a task name can't break the markdown table. */
function escapePipes(text: string): string {
    return text.replace(/\|/g, '\\|');
}
