import { resolve } from 'node:path';
import { getEnvVars, SPUR_ENV_VARS } from '@gobing-ai/spur-config';
import type { DbAdapter, RunTraceRow } from '@gobing-ai/spur-domain';
import {
    type ActionCostAttribution,
    ActionRunDao,
    attributeActionCost,
    PhaseRunDao,
    RunDao,
    SystemEventDao,
    TransitionRunDao,
} from '@gobing-ai/spur-domain';
import type { DecisionType } from '@gobing-ai/ts-ai-decision';
import { createDefaultWorkflowEngineHost } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { getDecisionService } from '../decision/decision-service';
import {
    collectAgentRunRoleViolations,
    collectCompositionAdvisory,
    collectDecideViolations,
    collectGuardTemplateViolations,
    collectHitlDecisionViolations,
    collectInlineDecideWarnings,
    collectJobAwaitViolations,
    collectResourcePreflightViolations,
    collectSelfContainedStageViolations,
    collectShellCommands,
    collectTerminalReasonViolations,
    collectUndeclaredShellVarViolations,
    hasCatalogDecideAction,
} from '../workflow/composition-lint';
import { pausedNodeBudgetMs } from '../workflow/host-pause';
import { validatePhaseTable } from '../workflow/plan-projection';
import { projectExternalJobs } from '../workflow/progress-projection';
import { inspectWorkflowRunRecord, type WorkflowRunRecordInspection } from '../workflow/run-record';
import {
    type ResolvedWorkflowDefinition,
    registeredWorkflowPaths,
    resolveWorkflowDefinition,
    resolveWorkflowFile,
    workflowLayers,
} from '../workflow/workflow-resolver';
import { resolveMcpNamespace } from './mcp-namespace';
import { resolveProjectWorkflowTools } from './mcp-workflow-tools';
import { resolveRunRecordDir } from './run-storage';
import type { WorkflowListEntryIdentity } from './workflow-catalog-scan';
import { extractWorkflowMeta, scanWorkflowFiles } from './workflow-catalog-scan';
import type { WorkflowEngineFactory } from './workflow-engine-factory';
import { workflowVersionLiteral } from './workflow-run-recording';
import type {
    TimelineEvent,
    WorkflowAppServiceContext,
    WorkflowListEntry,
    WorkflowListResult,
    WorkflowTraceFilter,
    WorkflowTraceListResult,
    WorkflowTraceTimeline,
    WorkflowValidateResult,
} from './workflow-service';
import {
    actionOutcome,
    outputArtifactForRun,
    partialArtifactForAction,
    persistedTimestamp,
    projectActionTraceResult,
    rowToTraceEntry,
    traceNextAction,
    traceTimestamp,
} from './workflow-trace-projection';

/**
 * Read-side workflow verbs for {@link WorkflowAppService}: `workflow validate`, `workflow list`,
 * the `workflow trace` list/timeline projections and bounded run-record inspection.
 */
export class WorkflowInspectOps {
    constructor(
        private readonly ctx: WorkflowAppServiceContext,
        private readonly engine: WorkflowEngineFactory,
    ) {}

    /** Implementation of {@link WorkflowAppService.validate} (see its doc comment for the contract). */
    async validate(file: string, opts: { validateSchema?: boolean } = {}): Promise<WorkflowValidateResult> {
        let resolved: ResolvedWorkflowDefinition;
        try {
            resolved = await resolveWorkflowDefinition(this.ctx.cwd, file, {
                validateSchema: opts.validateSchema !== false,
                embeddedSchemas: this.ctx.embeddedSchemas?.(),
                registered: registeredWorkflowPaths(this.ctx.spurConfig ?? null),
            });
        } catch (error) {
            const probeMatch = resolveWorkflowFile(this.ctx.cwd, file);
            if (probeMatch.path === null) {
                const [probedProject, probedShared] = probeMatch.probed;
                return {
                    ok: false,
                    valid: false,
                    file,
                    errors: [
                        `File not found: ${probedProject}${probedShared !== null ? ` (shared: ${probedShared})` : ''}`,
                    ],
                };
            }
            return {
                ok: false,
                valid: false,
                file,
                errors: [error instanceof Error ? error.message : String(error)],
            };
        }
        const absolute = resolved.path;
        const workflow = resolved.workflow;

        try {
            // Post-schema shell syntax validation (R3, task 0453): batch valid non-heredoc
            // commands into one `sh -n` pass (~30x faster than N serial spawns), falling
            // back to parallel per-command `sh -n` only if the batch reports an error so
            // per-action error locations and stderr messages remain exact.
            const shellErrors: string[] = [];
            const nonEmptyCommands = collectShellCommands(workflow).filter(
                (entry) => entry.command && entry.command.trim().length > 0,
            );
            if (nonEmptyCommands.length > 0) {
                const executor = new NodeProcessExecutor();
                const batchable = nonEmptyCommands.filter((entry) => !entry.command.includes('<<'));
                const individual: typeof nonEmptyCommands = nonEmptyCommands.filter((entry) =>
                    entry.command.includes('<<'),
                );

                if (batchable.length > 1) {
                    const combined = batchable
                        .map((entry, i) => `__spur_sh_chk_${i}() {\n${entry.command}\n}`)
                        .join('\n');
                    let batchPassed = false;
                    try {
                        const batchResult = await executor.run({
                            command: 'sh',
                            args: ['-n', '-c', combined],
                            rejectOnError: false,
                        });
                        batchPassed = batchResult.exitCode === 0;
                    } catch {
                        batchPassed = false;
                    }
                    if (!batchPassed) {
                        individual.push(...batchable);
                    }
                } else if (batchable.length === 1) {
                    individual.push(...batchable);
                }

                if (individual.length > 0) {
                    const orderMap = new Map(nonEmptyCommands.map((entry, idx) => [entry, idx]));
                    individual.sort((a, b) => (orderMap.get(a) ?? 0) - (orderMap.get(b) ?? 0));
                    const checked = await Promise.all(
                        individual.map(async ({ stateId, kind, index, command }) => {
                            try {
                                const result = await executor.run({
                                    command: 'sh',
                                    args: ['-n', '-c', command],
                                    rejectOnError: false,
                                });
                                if (result.exitCode !== 0) {
                                    const stderr = (result.stderr ?? '').trim();
                                    const location = stateId ? `${stateId}/${kind}[${index}]` : `${kind}[${index}]`;
                                    return `Shell syntax error at ${location}: ${stderr || 'non-zero exit'}`;
                                }
                                return null;
                            } catch {
                                return `Shell syntax check failed at ${stateId}/${kind}[${index}]: process error`;
                            }
                        }),
                    );
                    for (const err of checked) {
                        if (err !== null) shellErrors.push(err);
                    }
                }
            }

            if (shellErrors.length > 0) {
                return { ok: false, valid: false, file, errors: shellErrors };
            }

            // Declared step role (0538 R2): every agent.run step must declare a
            // Layer-1 role beside its agent: pin. The JSON-schema validator is a
            // keyword subset (no if/then — ts-runtime schema-validation), so this
            // post-schema walk is the enforcement surface, same pattern as the
            // shell-syntax check above. Both `validate` and `run` share it.
            const roleErrors = collectAgentRunRoleViolations(workflow);
            if (roleErrors.length > 0) {
                return { ok: false, valid: false, file, errors: roleErrors };
            }

            // Self-contained stage check (D65 1233, design §4.4): every agent.run declares its
            // completion and names only artifacts an earlier state produced or `inputs:`
            // declares. A stage that is not self-contained cannot run under a fresh session.
            const selfContainedErrors = collectSelfContainedStageViolations(workflow);
            if (selfContainedErrors.length > 0) {
                return { ok: false, valid: false, file, errors: selfContainedErrors };
            }

            // Undeclared shell-var check (0674 R5): every `$var` a shell action/guard references
            // must have a declared home in the workflow's vars: block (or be assigned/sourced
            // locally). Same post-schema enforcement surface as the role check above.
            const varErrors = collectUndeclaredShellVarViolations(workflow);
            if (varErrors.length > 0) {
                return { ok: false, valid: false, file, errors: varErrors };
            }

            // Guard template check: the engine validates `${…}` in actions only, so an unresolvable
            // one in a guard would otherwise surface as a failed run.
            const guardTemplateErrors = collectGuardTemplateViolations(workflow);
            if (guardTemplateErrors.length > 0) {
                return { ok: false, valid: false, file, errors: guardTemplateErrors };
            }

            // Decision-policy check (0911 D2/D5): decision: options on hitl.* actions are parsed
            // with the runtime parser and structurally validated (pause conflict, one-per-state,
            // evidence choice invariants, producer-node existence). Same post-schema surface.
            const decisionErrors = collectHitlDecisionViolations(workflow);
            if (decisionErrors.length > 0) {
                return { ok: false, valid: false, file, errors: decisionErrors };
            }

            // Decide-action check (0941 R6 + task 1094 R7): a decide action missing its
            // default, declaring a default outside choices, or omitting resultFile is rejected
            // with the SAME zod schema the runner executes — validation and execution cannot
            // drift. Catalog-reference actions additionally resolve against the loaded catalog
            // (unknown id / non-choice/noul type = error); inline actions are deprecated with
            // the same text the runner warns per run.
            let decideErrors: string[];
            if (hasCatalogDecideAction(workflow)) {
                let catalogTypes: Map<string, DecisionType>;
                try {
                    const service = await getDecisionService(
                        this.ctx.spurConfig ?? null,
                        this.ctx.cwd,
                        undefined,
                        this.ctx.embeddedSchemas?.(),
                    );
                    catalogTypes = new Map(service.list().map((entry) => [entry.id, entry.type]));
                } catch (error) {
                    return {
                        ok: false,
                        valid: false,
                        file,
                        errors: [
                            `decide validation failed: decision catalog unavailable — ${error instanceof Error ? error.message : String(error)}`,
                        ],
                    };
                }
                decideErrors = collectDecideViolations(workflow, catalogTypes);
            } else {
                decideErrors = collectDecideViolations(workflow);
            }
            for (const warning of collectInlineDecideWarnings(workflow)) this.ctx.warn?.(warning);
            if (decideErrors.length > 0) {
                return { ok: false, valid: false, file, errors: decideErrors };
            }

            // Terminal-reason check (0937 R3): every transition into a `failureStates`
            // member must declare a valid `terminalReason` enum value, so a failed run's
            // reason is per-edge, not the ambiguous `terminal:<stateId>` built-in. Same
            // post-schema surface as the checks above.
            const terminalReasonErrors = collectTerminalReasonViolations(workflow);
            if (terminalReasonErrors.length > 0) {
                return { ok: false, valid: false, file, errors: terminalReasonErrors };
            }

            // Durable external-job rule (D93 R4 / ADR-154): a job.await node must declare its
            // submit/status argv, an explicit deadlineMs and a stable id, and must sit on a
            // resumeRerun node so an interrupted run re-enters the wait instead of skipping it.
            const jobAwaitErrors = collectJobAwaitViolations(workflow);
            if (jobAwaitErrors.length > 0) {
                return { ok: false, valid: false, file, errors: jobAwaitErrors };
            }

            // 1765: an opted-in resource preflight must be one resumeRerun local fleet stage with a
            // valid policy; DAG/parallel, mixed states and fallback routes are refused statically.
            const resourcePreflightErrors = collectResourcePreflightViolations(workflow);
            if (resourcePreflightErrors.length > 0) {
                return { ok: false, valid: false, file, errors: resourcePreflightErrors };
            }

            // Phase-table check (1104 R3): once any state declares `display`, every
            // non-terminal state must carry a phase, terminals must stay bare, and the
            // A-Z/1-9 plan caps must hold — `workflow show --format todo` projects the
            // plan from these annotations, so a half-annotated table would render a
            // misleading plan. Opt-in per annotated workflow; unannotated defs are
            // valid by omission. Findings name the offending state or phase.
            const phaseErrors = validatePhaseTable(workflow);
            if (phaseErrors.length > 0) {
                return { ok: false, valid: false, file, errors: phaseErrors };
            }

            // MCP exposure check (1381 R4): an exposed workflow must derive a usable tool name —
            // no project namespace, a built-in collision, or two definitions deriving the same
            // name all fail validate here, so `tools/list` never advertises what validate rejects.
            const exposureErrors = await this.mcpExposureErrors(absolute);
            if (exposureErrors.length > 0) {
                return { ok: false, valid: false, file, errors: exposureErrors };
            }

            // 0614: warn-only composition advisory (shell measure + agent.run
            // prompt size + disposition suppression). Never affects validity.
            const composition = collectCompositionAdvisory(workflow, absolute);

            // 0533 R3: validate fails closed on a bad extension — a missing module,
            // an absolute/`..` path, or a mis-shaped export surfaces as a validation
            // error before any step. Same load path as run/continue (R2); a bare
            // default host is enough for the import + shape check (no builtins/DB).
            await this.engine.loadWorkflowExtensions(createDefaultWorkflowEngineHost(), workflow, absolute);

            return { ok: true, valid: true, workflow, digest: resolved.digest, composition };
        } catch (error) {
            return {
                ok: false,
                valid: false,
                file,
                errors: [error instanceof Error ? error.message : String(error)],
            };
        }
    }

    /** Implementation of {@link WorkflowAppService.list} (see its doc comment for the contract). */
    async list(workflowPaths: string[] = ['.spur/workflows/']): Promise<WorkflowListResult> {
        const layers = workflowLayers({ cwd: this.ctx.cwd, registered: workflowPaths });
        const entries: WorkflowListEntry[] = [];

        for (const layer of layers) {
            try {
                const found = await scanWorkflowFiles(layer.path, layer.id, (filePath) => this.loadListEntry(filePath));
                entries.push(...found);
            } catch {
                // Directory doesn't exist — skip gracefully (the layer stays listed).
            }
        }

        return { layers, entries, totalFiles: entries.length };
    }

    /** Implementation of {@link WorkflowAppService.inspectRunRecord} (see its doc comment for the contract). */
    inspectRunRecord(runId: string): WorkflowRunRecordInspection {
        return inspectWorkflowRunRecord(resolveRunRecordDir(this.ctx.cwd, runId), runId, {
            secretValues: this.ctx.secretValues,
        });
    }

    async traceList(db: DbAdapter, filter: WorkflowTraceFilter): Promise<WorkflowTraceListResult> {
        const dao = new RunDao(db);
        const rows = await dao.traceRows({
            workflow: filter.workflow,
            status: filter.status,
            since: filter.since,
            limit: filter.last ?? 20,
        });
        // Only an open pause can be stalled, so only those rows pay for the action read (1319 R8).
        const actionDao = new ActionRunDao(db);
        const entries = await Promise.all(
            rows.map(async (row) =>
                rowToTraceEntry(
                    row,
                    this.ctx.cwd,
                    Date.now(),
                    row.status === 'paused' || row.status === 'interrupted'
                        ? pausedNodeBudgetMs(await actionDao.actionRowsByRunId(row.id))
                        : undefined,
                ),
            ),
        );
        return { entries, total: rows.length };
    }

    /**
     * 1326 R10: resolve an operator-supplied run id — exact match first, then a UNIQUE prefix.
     * Progress lines print the 8-char id prefix, so a prefix must resolve; an ambiguous prefix
     * fails with its candidates (capped at 20) and an absent one fails distinctly.
     */
    async resolveRunId(db: DbAdapter, input: string): Promise<string> {
        const runDao = new RunDao(db);
        if (await runDao.traceRowById(input)) return input;
        const rows = await runDao.traceRowsByIdPrefix(input);
        if (rows.length === 0) throw new Error(`Run not found: ${input}`);
        if (rows.length === 1) return rows[0]?.id ?? input;
        const candidates = rows.slice(0, 20).map((r) => r.id);
        throw new Error(`Ambiguous run id prefix: ${input}; candidates: ${candidates.join(', ')}`);
    }

    /**
     * Project one run's persisted timeline. `preloadedRow` is the row the caller already read
     * (the worker-liveness probe): passing it keeps a follower's poll at ONE row read (1319 R1).
     */
    async traceRun(db: DbAdapter, runId: string, preloadedRow?: RunTraceRow): Promise<WorkflowTraceTimeline> {
        const runDao = new RunDao(db);
        const row = preloadedRow ?? (await runDao.traceRowById(runId));
        if (!row) throw new Error(`Run not found: ${runId}`);
        const actionRows = await new ActionRunDao(db).actionRowsByRunId(runId);
        const run = rowToTraceEntry(row, this.ctx.cwd, Date.now(), pausedNodeBudgetMs(actionRows));

        const phaseRows = await new PhaseRunDao(db).phaseRowsByRunId(runId);
        const transitionRows = await new TransitionRunDao(db).transitionRowsByRunId(runId);

        // Pre-compute per-step cost for agent.run actions via the run→session mapping
        // (task 0559): `history_run_session` maps the run to (source, session_id) pairs,
        // and `history_message` typed token columns are folded per mapping — exact and
        // estimated figures separately, never summed (R2). No dollar value is computed (R3).
        const costByActionId = new Map<string, ActionCostAttribution>();
        if (actionRows.some((a) => a.kind === 'agent.run')) {
            for (const a of actionRows) {
                if (a.kind !== 'agent.run') continue;
                try {
                    costByActionId.set(a.id, await attributeActionCost(db, runId, a));
                } catch {
                    // Cost lookup is best-effort — don't break the trace.
                }
            }
        }

        const events: TimelineEvent[] = [];
        let pi = 0;
        let ti = 0;
        let ai = 0;
        type PR = (typeof phaseRows)[number];
        type TR = (typeof transitionRows)[number];
        type AR = (typeof actionRows)[number];
        while (pi < phaseRows.length || ti < transitionRows.length || ai < actionRows.length) {
            const pCreated = pi < phaseRows.length ? (phaseRows[pi] as PR).created_at : Number.POSITIVE_INFINITY;
            const tCreated =
                ti < transitionRows.length ? (transitionRows[ti] as TR).created_at : Number.POSITIVE_INFINITY;
            const aCreated = ai < actionRows.length ? (actionRows[ai] as AR).created_at : Number.POSITIVE_INFINITY;
            if (pCreated <= tCreated && pCreated <= aCreated) {
                const p = phaseRows[pi++] as PR;
                events.push({
                    kind: 'phase',
                    phase: p.phase,
                    status: p.status,
                    startedAt: p.started_at,
                    completedAt: p.completed_at,
                });
            } else if (tCreated <= aCreated) {
                const t = transitionRows[ti++] as TR;
                events.push({
                    kind: 'transition',
                    from: t.from_state,
                    to: t.to_state,
                    trigger: t.trigger,
                    at: persistedTimestamp(t.created_at),
                });
            } else {
                const a = actionRows[ai++] as AR;
                const duration = a.duration_ms !== null ? `${a.duration_ms}ms` : '';
                const ok = a.ok === null ? null : a.ok === 1;
                const label = a.status === 'running' ? ' (in-flight)' : ok === true ? ' ✓' : ' ✗';
                const result = projectActionTraceResult(a.result_json, this.ctx.secretValues, a.kind);
                const partialArtifact = await partialArtifactForAction(this.ctx.cwd, runId, a.node, ok);
                const artifacts = partialArtifact === undefined ? [] : [partialArtifact];
                events.push({
                    kind: 'action',
                    actionId: a.id,
                    node: a.node,
                    actionKind: a.kind,
                    status: a.status,
                    duration: duration,
                    durationMs: a.duration_ms,
                    startedAt: a.started_at === null ? null : traceTimestamp(a.started_at),
                    completedAt: a.completed_at === null ? null : traceTimestamp(a.completed_at),
                    ok,
                    outcome: actionOutcome(a.status, ok),
                    result: result.result,
                    invocation: result.invocation,
                    decision: result.decision,
                    error: result.error,
                    artifacts,
                    ...(partialArtifact !== undefined
                        ? { nextAction: { label: 'Inspect partial work', kind: 'path', value: partialArtifact } }
                        : {}),
                    label: label,
                    cost: costByActionId.get(a.id),
                    ...(a.kind === 'agent.run' ? { usageStatus: usageStatusOf(costByActionId.get(a.id)) } : {}),
                } as TimelineEvent);
            }
        }

        const outputArtifact = await outputArtifactForRun(this.ctx.cwd, runId);
        run.nextAction = traceNextAction(run, outputArtifact);
        // D93 R3: the run's recorded external jobs ride along so `trace` can render what a run is
        // waiting on without a second read.
        const externalJobs = projectExternalJobs(JSON.parse(row.metadata_json || '{}') as unknown, Date.now());
        // 1741 R3: the run's repair count (gate-lane + review-lane counters) and the batch's
        // recorded quota climbs, both read-only and best-effort.
        const repairs = await runRepairCount(this.ctx.cwd, runId);
        const metadata = JSON.parse(row.metadata_json || '{}') as Record<string, unknown>;
        const batchId = typeof metadata.batchId === 'string' && metadata.batchId !== '' ? metadata.batchId : runId;
        let climbs: Array<Record<string, string | undefined>> = [];
        try {
            climbs = (await new SystemEventDao(db).listQuotaClimbs(batchId)) as Array<
                Record<string, string | undefined>
            >;
        } catch {
            climbs = [];
        }
        return {
            run,
            events,
            ...(externalJobs.length > 0 ? { externalJobs } : {}),
            ...(outputArtifact !== undefined ? { outputArtifact } : {}),
            repairs,
            ...(climbs.length > 0 ? { climbs } : {}),
        };
    }

    /**
     * Resolve one workflow file for `list` through the SAME shared resolver as
     * show/run/resume (0768 R1), so a valid entry carries the identity a run of
     * it would stamp: version (literal or null) + canonical definition digest.
     * On resolution failure the light-parse name/kind are kept best-effort for
     * the invalid entry, with the resolver's error message — no invented valid
     * identity.
     */
    /** R4 (1381): exposure issues naming this file, phrased with the reason and the remedy. */
    private async mcpExposureErrors(absolute: string): Promise<string[]> {
        const fs = createNodeFileSystem();
        // The namespace is env-scoped (task 1380 R1), so it comes from the same env funnel
        // `buildConfigFromEnv` reads — the app-layer config view has no `server` block.
        const { namespace } = await resolveMcpNamespace({
            configured: getEnvVars()[SPUR_ENV_VARS.mcpNamespace],
            projectRoot: this.ctx.cwd,
            fs,
        });
        const { issues } = await resolveProjectWorkflowTools({
            namespace,
            cwd: this.ctx.cwd,
            config: this.ctx.spurConfig ?? null,
            fs,
        });
        return issues
            .filter((issue) => resolve(issue.file) === resolve(absolute))
            .map((issue) => `MCP tool "${issue.tool}" (${issue.reason}): ${issue.remedy}`);
    }

    private async loadListEntry(filePath: string): Promise<WorkflowListEntryIdentity> {
        try {
            const resolved = await resolveWorkflowDefinition(this.ctx.cwd, filePath, {
                validateSchema: true,
                embeddedSchemas: this.ctx.embeddedSchemas?.(),
            });
            return {
                name: resolved.workflow.name,
                kind: resolved.workflow.kind ?? 'state-machine',
                valid: true,
                version: workflowVersionLiteral(resolved.workflow),
                definitionDigest: resolved.digest,
                description: typeof resolved.workflow.description === 'string' ? resolved.workflow.description : null,
            };
        } catch (error) {
            const meta = await extractWorkflowMeta(filePath);
            return {
                name: meta.name,
                kind: meta.kind,
                valid: false,
                error: error instanceof Error ? error.message : String(error),
                description: null,
            };
        }
    }
}

/** 1741 R2: `measured` when the run→session mapping produced figures (zero included), else `unmeasured`. */
function usageStatusOf(cost: ActionCostAttribution | undefined): 'measured' | 'unmeasured' {
    if (cost === undefined) return 'unmeasured';
    return cost.exact === null && cost.estimated === null ? 'unmeasured' : 'measured';
}

/** 1741 R3: the run's repair count — the gate-lane and review-lane counters summed, absent = 0. */
async function runRepairCount(cwd: string, runId: string): Promise<number> {
    if (!/^[A-Za-z0-9_.-]+$/.test(runId)) return 0;
    const fs = createNodeFileSystem();
    let total = 0;
    for (const lane of ['gate-fix-attempt', 'review-fix-attempt']) {
        try {
            const text = (await fs.readFile(fs.resolve(cwd, '.spur', 'run', `${runId}-${lane}`))).trim();
            if (/^\d+$/.test(text)) total += Number(text);
        } catch {
            // Absent lane counter counts as zero.
        }
    }
    return total;
}
