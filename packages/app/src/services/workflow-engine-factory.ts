import { dirname, relative } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { bundledConfigRoot, resolvePlanningFolders } from '@gobing-ai/spur-config/loader';
import { ActionRunDao, ArtifactDao, type RunDefinitionSource } from '@gobing-ai/spur-domain';
import {
    collectWorkflowExtensions,
    createDefaultWorkflowEngineHost,
    DbWorkflowPersistenceAdapter,
    WorkflowService as EngineWorkflowService,
    loadWorkflowExtensionsIntoHost,
    type WorkflowDef,
    type WorkflowEngineHost,
    type WorkflowPersistenceAdapter,
    type WorkflowRunRecord,
} from '@gobing-ai/ts-dual-workflow-engine';
import type { EventBus } from '@gobing-ai/ts-infra';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { decisionLogSink } from '../decision/decision-log';
import { getDecisionService } from '../decision/decision-service';
import { createEvolutionActionsDeps } from '../evolution/production-deps';
import type { SystemEventBus } from '../services/system-event-tap';
import { createRunLogTraceFailureRecorder, withActionTrace } from '../workflow/action-trace';
import { resolveDurableArtifactPath, resolveRunArtifactPath } from '../workflow/actions/run-path';
import { registerSpurBuiltins } from '../workflow/builtins';
import { computeDefinitionDigest } from '../workflow/composition-baseline';
import type { SummaryResolver } from '../workflow/decision-evidence';
import { type DecisionEvaluator, evaluateDecision } from '../workflow/decision-hitl-responder';
import type { FleetDispatchDeps } from '../workflow/fleet-dispatch';
import { ObservableWorkflowAdapter, type WorkflowObservabilityBus } from '../workflow/observability';
import { loadRunCorrelation } from '../workflow/run-correlation';
import type { WorkflowSteeringController } from '../workflow/steering';
import { envProjectCardRefResolver } from './a2a-member-address';
import {
    type A2aContinuationRequest,
    type A2aEventSink,
    A2aMemberTransport,
    createA2aContinuationReceiver,
} from './a2a-member-transport';
import { A2aTaskService } from './a2a-task-service';
import { withWorkflowIdentity } from './event-bridge';
import { type CoordinationEventBus, FleetService } from './fleet-service';
import { createWorkflowHandoffDispatchDeps } from './workflow-handoff-dispatch';
import {
    type ResumeClaimCursor,
    withResumeClaimCursor,
    withResumeClaimHook,
    withRunIdentityRecording,
    withSelfPidRecording,
    workflowVersionLiteral,
} from './workflow-run-recording';
import type { WorkflowAppServiceContext } from './workflow-service';

/**
 * Builds the engine-side {@link EngineWorkflowService} for {@link WorkflowAppService}: persistence
 * adapters, decision evaluator + decision-log sink, and workflow extension loading. Shared by
 * `workflow run`, `workflow continue`, `workflow validate` and the paused-run lookup.
 */
export class WorkflowEngineFactory {
    constructor(
        private readonly ctx: WorkflowAppServiceContext,
        private readonly localContinuation?: (request: A2aContinuationRequest) => Promise<void>,
    ) {}

    async createEngineService(
        opts: {
            recordSelfPid?: boolean;
            events?: EventBus<Record<string, (event: unknown) => void>>;
            steeringController?: WorkflowSteeringController;
            /** Workflow def + source file to load YAML extensions from (0533 R1). */
            extensions?: { workflow: WorkflowDef; file: string };
            /** Resolved launch source recorded with the run identity (0784 R1). */
            definitionSource?: RunDefinitionSource;
            /** Stamp `dryRun: true` into metadata_json at run creation so probes are recognizable immediately. */
            dryRun?: boolean;
            /** The operation call context (G85 1685) stamped as `$.operation` on the run row. */
            operation?: Record<string, unknown>;
            /** Persist resume-boundary evidence after ownership CAS and before the engine driver. */
            onResumeClaim?: (claim: WorkflowRunRecord) => Promise<void>;
            /** Atomically require the host receipt's observed owner epoch before the native CAS. */
            resumeClaimCursor?: ResumeClaimCursor;
        } = {},
    ): Promise<EngineWorkflowService> {
        const processExec = this.ctx.processExecutor?.();
        const host = createDefaultWorkflowEngineHost(processExec !== undefined ? { processExecutor: processExec } : {});
        const bus = this.ctx.observabilityBus?.();
        const canonicalEvents = this.ctx.events?.();
        // R1 (0451): load agent config slice at composition root so AgentRunActionRunner
        // receives real config values instead of reading a fake context.config cast.
        // R4 (0451): also inject requireDiff excludeGlobs from all registered task folders
        // + features dir so multi-folder corpus edits never pass the empty-implement gate.
        let agentSlice: {
            default?: string;
            sessionAffinity?: boolean;
            excludeGlobs?: string[];
            secretValues?: readonly string[];
        } = {
            ...(this.ctx.secretValues !== undefined ? { secretValues: this.ctx.secretValues } : {}),
        };
        // A5/ADR-082: the merged config is threaded on the context — no per-slice load.
        // 0799 R3: the launch boundary prefers a fresh merged config so a quota
        // event applied by the updater gates this workflow run immediately.
        const agent =
            this.ctx.reloadAgentConfig !== undefined
                ? (await this.ctx.reloadAgentConfig())?.agent
                : this.ctx.spurConfig?.agent;
        agentSlice = {
            ...agentSlice,
            ...(agent?.default !== undefined ? { default: agent.default } : {}),
            ...(agent?.sessionAffinity !== undefined ? { sessionAffinity: agent.sessionAffinity } : {}),
        };
        try {
            const fs = createNodeFileSystem(this.ctx.cwd);
            const { foldersConfig, featuresDir } = await resolvePlanningFolders(fs);
            const folderGlobs = Object.keys(foldersConfig.folders).map((k) => `${k}/*`);
            agentSlice = {
                ...agentSlice,
                excludeGlobs: [...folderGlobs, `${featuresDir}/*`],
            };
        } catch {
            // keep agent-run defaults (docs/tasks3 + docs/features) when folder resolve fails
        }
        const fleetDispatchDeps = this.buildFleetDispatchDeps(bus);
        registerSpurBuiltins(host, {
            agentService: this.ctx.agentService(),
            ruleService: this.ctx.ruleService(),
            hitlResponder: this.ctx.hitlResponder(),
            decisionEvaluator: this.buildDecisionEvaluator(bus),
            httpRequester: this.ctx.httpRequester?.(),
            hostAllowlist: this.ctx.hostAllowlist?.(),
            ...(bus !== undefined ? { observabilityBus: bus } : {}),
            ...(processExec !== undefined ? { processExecutor: processExec } : {}),
            ...(opts.steeringController !== undefined ? { steeringController: opts.steeringController } : {}),
            agentConfig: agentSlice,
            getDb: () => this.ctx.getDb(),
            // 1555 R8: use the production TaskService/readiness/consumer ports so a handoff only
            // claims dispatch after fresh task checks and an exact authorized Inbox acceptance.
            handoffDispatch: createWorkflowHandoffDispatchDeps(this.ctx),
            // D95: resource limits come from the merged config, so a workflow cannot disagree with
            // the project; absent config means every resource is undeclared and refused.
            externalJobResources: this.ctx.spurConfig?.externalJobs?.resources ?? {},
            // I64: preparation consumes this caller's already-merged config and installed assets;
            // the action never performs a second global/project config load.
            ...(this.ctx.spurConfig?.improvement !== undefined ? { improvement: this.ctx.spurConfig.improvement } : {}),
            improvementAssetsRoot: bundledConfigRoot() ?? '',
            // 0941 R4: decide degrades to its declared default unless the config switch is on.
            decideDecisionMaker: this.ctx.spurConfig?.workflows?.decideDecisionMaker === true,
            disabledDecisions: this.ctx.spurConfig?.decisions?.disabled ?? [],
            // 1100: the workflow caller's decision-log sink — mode/secrets from this
            // caller's own config + env, never the cached DecisionService's state.
            decisionLog: await this.buildDecisionLogSink(),
            // 0941 R4: the backend comes from existing DecisionMaker config when the composition root supplies one.
            ...(this.ctx.decisionMaker !== undefined ? { decideMaker: this.ctx.decisionMaker } : {}),
            // Task 1094: the catalog-reference decide path resolves through the shared service;
            // inline decide options are deprecated through ctx.warn.
            decisionService: () =>
                getDecisionService(this.ctx.spurConfig ?? null, this.ctx.cwd, undefined, this.ctx.embeddedSchemas?.()),
            warn: (message: string) => this.ctx.warn?.(message),
            // 0942/ADR-126: the fleet executor surface for `agent.run`.
            fleetDispatchDeps,
            // I623: real production composition for the four evolution.* builtins. Construction is
            // lazy; DAO/model/eval work happens only when the RSI workflow invokes a step.
            evolution: createEvolutionActionsDeps({
                projectRoot: this.ctx.cwd,
                getDb: () => this.ctx.getDb(),
                spurConfig: this.ctx.spurConfig,
                ...(canonicalEvents !== undefined
                    ? {
                          emit: async (
                              event: 'evolution.promoted' | 'evolution.rollback',
                              payload: Record<string, unknown>,
                          ) => {
                              await canonicalEvents.emit(event, payload);
                          },
                      }
                    : {}),
            }),
            // 0901 R5: configured secrets redact streamed shell output at the
            // emission boundary (bus → CLI logs + system-event ledger).
            ...(this.ctx.secretValues !== undefined ? { secretValues: this.ctx.secretValues } : {}),
        });
        // 0533 R1/R4: register YAML-declared extensions (actions/guards) on the
        // same host run/continue use, before the service is constructed. The
        // shared loader validates relative paths (abs/`..` rejected) and fails
        // closed on a missing or mis-shaped module — before any workflow step.
        if (opts.extensions !== undefined) {
            await this.loadWorkflowExtensions(host, opts.extensions.workflow, opts.extensions.file);
        }
        const db = await this.ctx.getDb();
        // ADR-117 / task 0868: the action-boundary emission is best-effort through the
        // SAME writer the inline driver calls — a persistence failure is recorded to the
        // run log and never wedges the run. The run-row closure (`finalizeRun`) is NOT
        // best-effort: it propagates, so the engine's terminal closure fails loudly as it
        // did before the writer. Pure pass-through otherwise, so engine behavior is
        // unchanged on success.
        let persistence: WorkflowPersistenceAdapter = withActionTrace(
            new DbWorkflowPersistenceAdapter(db),
            createRunLogTraceFailureRecorder(this.ctx.cwd),
        );
        if (opts.resumeClaimCursor !== undefined) {
            // Keep the cursor guard below the post-CAS hook so a losing claim cannot run any
            // receipt, lease, host-pause, or stage-handoff side effect. It is installed before
            // self-pid recording so the worker stamp still observes the winning claim.
            persistence = withResumeClaimCursor(persistence, db, opts.resumeClaimCursor);
        }
        // Async worker: stamp this process's pid onto the run row at creation so
        // `spur workflow cancel` can SIGTERM the live process group.
        if (opts.recordSelfPid === true) {
            persistence = withSelfPidRecording(persistence, db);
        }
        if (opts.extensions !== undefined) {
            // 0768 R1: one identity merge (digest + version literal) at run creation;
            // a merge failure propagates and aborts the run before any action runs.
            // 0784 R1: launch sites additionally pin path/layer/workdir in the same
            // statement so resume can replay the launched definition exactly.
            persistence = withRunIdentityRecording(persistence, db, {
                definitionDigest: computeDefinitionDigest(opts.extensions.workflow),
                workflowVersion: workflowVersionLiteral(opts.extensions.workflow),
                ...(opts.definitionSource !== undefined ? { source: opts.definitionSource } : {}),
                ...(opts.dryRun === true ? { dryRun: true } : {}),
                ...(opts.operation !== undefined ? { operation: opts.operation } : {}),
            });
        }
        if (opts.onResumeClaim !== undefined) {
            persistence = withResumeClaimHook(persistence, opts.onResumeClaim);
        }
        const adapter = bus
            ? new ObservableWorkflowAdapter(
                  persistence,
                  // R3 (0601): decorate the observability bus with workflow identity so
                  // every adapter event carries workflowName + nodeLabel. The def is
                  // available here via the extension registration seam (0533).
                  opts.extensions !== undefined ? withWorkflowIdentity(bus, opts.extensions.workflow) : bus,
              )
            : persistence;
        return new EngineWorkflowService(host, adapter);
    }

    /**
     * The fleet executor surface deps for `agent.run` (0942/ADR-126), composed from the same
     * ctx slice the CLI threads (A5/ADR-082).
     */
    private buildFleetDispatchDeps(bus?: WorkflowObservabilityBus): FleetDispatchDeps {
        // 0942/ADR-126: the fleet executor surface deps — composed from the same ctx
        // slice the CLI threads (A5/ADR-082). Both services are cheap and lazy (the DB
        // opens on first use); selecting the surface still requires the run var, so an
        // engine host that never opts in keeps today's dispatch behavior byte-for-byte.
        const fleetFs = createNodeFileSystem(this.ctx.cwd);
        void (bus as unknown as CoordinationEventBus | undefined);
        const a2aTransport = new A2aMemberTransport({
            cwd: this.ctx.cwd,
            getDb: () => this.ctx.getDb(),
            env: getEnvVars(),
            // 1395 R2: a project-addressed member resolves through the gateway on every dispatch.
            cardRefs: envProjectCardRefResolver({ env: getEnvVars() }),
            // 1667 R2: the workflow run's observability bus is already tapped to the ledger.
            ...(bus !== undefined ? { events: bus as unknown as A2aEventSink } : {}),
        });
        const fleet = new FleetService({
            output: {
                write: (message) => this.ctx.warn?.(message),
                error: (message) => this.ctx.warn?.(message),
            },
            fs: fleetFs,
            ...(this.ctx.spurConfig !== undefined ? { spurConfig: this.ctx.spurConfig } : {}),
            ...(this.ctx.reloadAgentConfig !== undefined ? { reloadAgentConfig: this.ctx.reloadAgentConfig } : {}),
            openDb: () => this.ctx.getDb(),
        });
        const continueTask = createA2aContinuationReceiver({
            getDb: () => this.ctx.getDb(),
            members: () => fleet.listFleetMembers(this.ctx.cwd),
            transport: a2aTransport,
            ...(this.localContinuation === undefined ? {} : { local: this.localContinuation }),
        });
        return {
            fleet,
            // G71 R1/R5 + G82 1545: the one dispatch plane — the stage adapter resolves
            // the role + prompt and hands the send and the outcome wait to this.
            tasks: new A2aTaskService({
                getDb: () => this.ctx.getDb(),
                fs: fleetFs,
                runDir: fleetFs.resolve('.spur', 'run'),
                cwd: this.ctx.cwd,
                continueTask,
            }),
            // G82 1547 R3: card-advertised skills can stand in for a declared role.
            skills: async (member) => await a2aTransport.cardSkills(member),
            a2a: a2aTransport,
            now: () => Date.now(),
        };
    }

    /**
     * Task 1100: the workflow caller's decision-log sink, built from this caller's
     * own config + env (never the cached DecisionService's withConfig state).
     * `decisions.log = 'off'` ⇒ undefined and no rows are written.
     */
    private async buildDecisionLogSink() {
        return decisionLogSink(await this.ctx.getDb(), this.ctx.spurConfig ?? null, getEnvVars());
    }

    /**
     * Application decision evaluator for explicit never/evidence HITL modes (0911). Composes the
     * merged-config activation switch, action-evidence DAO, optional provider factory, configured
     * secrets and the registered-summary artifact resolver. `bus` is the run's observability bus:
     * evidence-mode operator gates decide through the catalog service (1099) and its lifecycle
     * events flow on the same bus with caller `gate`.
     */
    private buildDecisionEvaluator(bus?: WorkflowObservabilityBus): DecisionEvaluator {
        const summary: SummaryResolver = {
            resolve: async (runId, path) => {
                const fs = createNodeFileSystem(this.ctx.cwd);
                let canonicalPath: string | undefined;
                for (const root of ['scratch', 'runs', 'evidence'] as const) {
                    try {
                        canonicalPath =
                            root === 'scratch'
                                ? await resolveRunArtifactPath(fs, this.ctx.cwd, path)
                                : await resolveDurableArtifactPath(fs, this.ctx.cwd, path, root);
                        break;
                    } catch {
                        /* Try the other owned plane; each enforces physical confinement. */
                    }
                }
                if (canonicalPath === undefined) return { ok: false, reason: 'invalid-evidence' };
                const dao = new ArtifactDao(await this.ctx.getDb());
                const registered = await dao.artifactsWithIdByRunId(runId);
                let match = registered.find((row) => row.path === canonicalPath);
                if (match === undefined) {
                    const source = relative(fs.realPath?.(this.ctx.cwd) ?? this.ctx.cwd, canonicalPath);
                    for (const row of registered) {
                        try {
                            const retained = await resolveDurableArtifactPath(fs, this.ctx.cwd, row.path, 'runs');
                            const identity = await resolveDurableArtifactPath(
                                fs,
                                this.ctx.cwd,
                                `${row.path}.source`,
                                'runs',
                            );
                            if ((await fs.readFile(identity)) !== source) continue;
                            canonicalPath = retained;
                            match = row;
                            break;
                        } catch {
                            /* An unproven source cannot satisfy registered-summary evidence. */
                        }
                    }
                }
                if (match === undefined) return { ok: false, reason: 'invalid-evidence' };
                let raw: string;
                try {
                    raw = await fs.readFile(canonicalPath);
                } catch {
                    return { ok: false, reason: 'invalid-evidence' };
                }
                return { ok: true, artifactId: match.id, raw };
            },
        };
        return {
            evaluate: (request, config) =>
                evaluateDecision(request, config, {
                    enabled: this.ctx.spurConfig?.workflows?.hitlDecisionMaker === true,
                    evidence: async (request) =>
                        new ActionRunDao(await this.ctx.getDb()).actionRowsByRunId(request.runId),
                    decisionMaker: this.ctx.decisionMaker,
                    secrets: this.ctx.secretValues,
                    warn: this.ctx.warn,
                    summary,
                    // 1099: evidence-mode confirm gates decide through the catalog decision
                    // `gate-evidence` (same construction the `decision` CLI serves).
                    decisionService: () =>
                        getDecisionService(
                            this.ctx.spurConfig ?? null,
                            this.ctx.cwd,
                            undefined,
                            this.ctx.embeddedSchemas?.(),
                        ),
                    // 1100: the gate's decision rows use the workflow service DB — same
                    // caller-config sink as the decide action, resolved lazily per call.
                    decisionLog: async () => await this.buildDecisionLogSink(),
                    // Task 1113 R3: gate events join the run — workflowName from the run
                    // row, wbs from the snapshot's effective vars (never throws).
                    runCorrelation: async (runId) =>
                        loadRunCorrelation(new DbWorkflowPersistenceAdapter(await this.ctx.getDb()), runId),
                    // SAFETY: WorkflowObservabilityBus and SystemEventBus are nominal names over
                    // one structural ts-infra EventBus instance (ADR-044 event bridge), decide.ts.
                    ...(bus !== undefined ? { bus: bus as unknown as SystemEventBus } : {}),
                }),
        };
    }

    /**
     * Load YAML-declared `extensions.actions` / `extensions.guards` modules onto a
     * workflow host (0533 R1). Paths are resolved against the workflow file's own
     * directory; the shared loader rejects absolute paths and `..` traversal and
     * fails closed when a module is missing or lacks the declared capability.
     * The YAML declaration itself is the allowExtensions signal (R3) — a listed
     * extension is always loaded, never silently dropped.
     */
    async loadWorkflowExtensions(host: WorkflowEngineHost, workflow: WorkflowDef, file: string): Promise<void> {
        const refs = collectWorkflowExtensions(workflow.name, dirname(file), workflow.extensions);
        if (refs.length === 0) return;
        const nodeFs = createNodeFileSystem();
        await loadWorkflowExtensionsIntoHost(host, refs, {
            allowExtensions: true,
            moduleLoader: async (absPath) => (await import(absPath)) as Record<string, unknown>,
            realPath: (absPath) => (nodeFs.realPath ? nodeFs.realPath(absPath) : absPath),
        });
    }
}
