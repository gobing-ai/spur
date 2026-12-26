import type { ImprovementConfig } from '@gobing-ai/spur-config';
import type { ArtifactDao, DbAdapter } from '@gobing-ai/spur-domain';
import { EvolutionProposalDao, EvolutionTrialDao, ResourceLeaseDao } from '@gobing-ai/spur-domain';
import type { DecisionMaker } from '@gobing-ai/ts-ai-decision';
import type { HitlResponder, WorkflowEngineHost } from '@gobing-ai/ts-dual-workflow-engine';
import {
    createNodeFileSystem,
    type FileSystem,
    NodeProcessExecutor,
    type ProcessExecutor,
} from '@gobing-ai/ts-runtime';
import type { DecisionLogSink } from '../decision/decision-log';
import type { DecisionService } from '../decision/decision-service';
import type { AgentService } from '../services/agent-service';
import type { RecordMeasuredOutcomeInput } from '../services/evolution-service';
import { EvolutionService } from '../services/evolution-service';
import type { RuleService } from '../services/rule-service';
import { AgentRunActionRunner, type AgentRunAgentConfig } from './actions/agent-run';
import { CommandGateActionRunner } from './actions/command-gate';
import { type DecideActionDeps, DecideActionRunner } from './actions/decide';
import { DoctorProbeActionRunner } from './actions/doctor-probe';
import {
    type EvolutionActionsDeps,
    EvolutionCanarySettleActionRunner,
    EvolutionCrossProjectIngestActionRunner,
    EvolutionCycleActionRunner,
    EvolutionDailyAttributionActionRunner,
    EvolutionLeaseActionRunner,
    EvolutionReleaseActionRunner,
} from './actions/evolution';
import { FileExistsActionRunner } from './actions/file-exists';
import { FileReadActionRunner } from './actions/file-read';
import { FileReadIntoVarActionRunner } from './actions/file-read-into-var';
import { FixghaPipelineActionRunner } from './actions/fixgha-pipeline';
import { HandoffDispatchActionRunner, type HandoffDispatchDeps } from './actions/handoff-dispatch';
import { HitlConfirmActionRunner } from './actions/hitl-confirm';
import { HitlInputActionRunner } from './actions/hitl-input';
import { HitlSelectActionRunner } from './actions/hitl-select';
import { type HostAllowlist, HttpRequestActionRunner, type HttpRequester } from './actions/http-request';
import { IdeaCheckActionRunner } from './actions/idea-check';
import { ImprovementCampaignActionRunner } from './actions/improvement-campaign';
import { ImprovementReviewActionRunner } from './actions/improvement-review';
import { JobAwaitActionRunner } from './actions/job-await';
import { MeasuredImprovementActionRunner } from './actions/measured-improvement';
import { ProofFingerprintActionRunner } from './actions/proof-fingerprint';
import { RefactorPipelineActionRunner } from './actions/refactor-pipeline';
import { RuleCheckActionRunner } from './actions/rule-check';
import { RunArtifactActionRunner } from './actions/run-artifact';
import { StreamingShellActionRunner } from './actions/shell';
import { StandaloneGateActionRunner } from './actions/standalone-gate';
import { StandaloneReviewActionRunner } from './actions/standalone-review';
import type { DecisionEvaluator } from './decision-hitl-responder';
import { enqueueExternalJobPoll } from './external-job-settle';
import { ExternalJobStore } from './external-job-store';
import type { FleetDispatchDeps } from './fleet-dispatch';
import { ContractViolationGuardRunner } from './guards/contract-violation';
import { EnvShellGuardRunner } from './guards/shell';
import { createEvolutionLineageReader } from './improvement/lineage';
import type { WorkflowObservabilityBus } from './observability';
import type { WorkflowSteeringController } from './steering';
/** Dependencies injected into spur-specific built-in action runners. */
export interface SpurWorkflowBuiltinsOptions {
    agentService: AgentService;
    ruleService: RuleService;
    hitlResponder: HitlResponder;
    fileSystem?: FileSystem;
    httpRequester?: HttpRequester;
    hostAllowlist?: HostAllowlist;
    observabilityBus?: WorkflowObservabilityBus;
    /** Decision-log sink (task 1100): built by the composition root from its own config. */
    decisionLog?: DecisionLogSink;
    steeringController?: WorkflowSteeringController;
    /** Process executor for shell actions (task 0421 R9). Defaults to a fresh NodeProcessExecutor. */
    processExecutor?: ProcessExecutor;
    /** Agent config slice injected at composition root (R1, task 0451). */
    agentConfig?: AgentRunAgentConfig;
    /** Database getter for database-backed builtins (run.artifact). */
    getDb?: () => Promise<DbAdapter>;
    /** Artifact DAO for artifact actions. */
    artifactDao?: ArtifactDao;
    /** Configured secret values redacted from streamed shell output (0901 R5). */
    secretValues?: readonly string[];
    /** Already-merged improvement settings and bundled asset root for goal/profile preparation (I64). */
    improvement?: ImprovementConfig;
    improvementAssetsRoot?: string;
    /** Application-owned decision evaluator for explicit never/evidence HITL modes (0911). */
    decisionEvaluator?: DecisionEvaluator;
    /** `workflows.decideDecisionMaker` switch for the non-pausing decide action (0941 R4). Default false. */
    decideDecisionMaker?: boolean;
    /** `decisions.disabled`: catalog ids that take their fallback without a maker call (1723 R5). */
    disabledDecisions?: readonly string[];
    /** Optional provider factory for the decide action backend (0941 R4); defaults to the shared lazy maker. */
    decideMaker?: () => Promise<DecisionMaker>;
    /** Catalog service factory for the catalog-reference decide path (task 1094). */
    decisionService?: () => Promise<DecisionService>;
    /** Deprecation sink for inline decide options (task 1094 R7). */
    warn?: (message: string) => void;
    /** Fleet executor deps for `agent.run` (0942/ADR-126). Absent = a selected fleet surface fails 'not wired'. */
    fleetDispatchDeps?: FleetDispatchDeps;
    /**
     * D95: configured resource limits (`externalJobs.resources`). A `job.await` naming a resource
     * outside this map is refused before submit; absent map = every resource is undeclared.
     */
    externalJobResources?: Readonly<Record<string, number>>;
    /**
     * Evolution (RSI loop) seams (feature I623 1496): the four `evolution.*` actions are registered
     * only when the composition root supplies this bundle, so a project that never opted in runs a
     * validation or dry run without an evolution stack.
     */
    evolution?: EvolutionActionsDeps;
    /**
     * 1555 R8: the idea handoff's dispatch hop. Absent = the action is registered with no db seam, so
     * it reports `consumer-offline` and tags nothing (a project without the seam must not claim a
     * dispatch it cannot observe).
     */
    handoffDispatch?: HandoffDispatchDeps;
}

/** Register all spur-specific built-in action runners on a workflow host. */
export function registerSpurBuiltins(host: WorkflowEngineHost, options: SpurWorkflowBuiltinsOptions): void {
    const fileSystem = options.fileSystem ?? createNodeFileSystem();
    host.registerAction(
        new AgentRunActionRunner(
            options.agentService,
            options.observabilityBus,
            options.steeringController,
            options.agentConfig,
            options.fleetDispatchDeps,
            options.getDb,
        ),
        'builtin',
    );
    // Streaming shell runner — replaces the engine's buffered shell runner by kind.
    // When `createDefaultWorkflowEngineHost` supplied a processExecutor it is
    // forwarded here; otherwise a fresh default keeps the streaming contract.
    host.registerAction(
        new StreamingShellActionRunner(
            options.processExecutor ?? new NodeProcessExecutor(),
            options.observabilityBus,
            options.secretValues ?? [],
        ),
        'builtin',
    );
    // Env-var shell guard — replaces the engine's `shell` guard by kind, so guard commands
    // reference vars as `$NAME` instead of having values embedded in the command string
    // (task 0435; the guard-side counterpart to the action handoff in task 0432).
    host.registerGuard(new EnvShellGuardRunner(options.processExecutor ?? new NodeProcessExecutor()), 'builtin');
    // Contract-violation guard (ADR-118, task 0871): routes the named third stage
    // outcome to a distinct repair edge. Opt-in per definition — absent an edge
    // the outcome keeps today's behaviour.
    host.registerGuard(new ContractViolationGuardRunner(), 'builtin');
    host.registerAction(
        new HandoffDispatchActionRunner(
            options.handoffDispatch ?? {
                getDb: async () => {
                    throw new Error('handoff.dispatch is not wired: the composition root supplied no db seam');
                },
                ...(options.processExecutor !== undefined ? { processExecutor: options.processExecutor } : {}),
            },
        ),
        'builtin',
    );
    host.registerAction(
        new IdeaCheckActionRunner(options.processExecutor ?? new NodeProcessExecutor(), fileSystem),
        'builtin',
    );
    if (options.evolution !== undefined) {
        host.registerAction(new EvolutionLeaseActionRunner(options.evolution), 'builtin');
        host.registerAction(new EvolutionCanarySettleActionRunner(options.evolution), 'builtin');
        host.registerAction(new EvolutionCrossProjectIngestActionRunner(options.evolution), 'builtin');
        host.registerAction(new EvolutionCycleActionRunner(options.evolution), 'builtin');
        host.registerAction(new EvolutionDailyAttributionActionRunner(options.evolution), 'builtin');
        host.registerAction(new EvolutionReleaseActionRunner(options.evolution), 'builtin');
    }
    // Explicit, run-local measured improvement (I63). The action is always available, but no
    // workflow invokes it unless the operator selects the optional workflow; the retired RSI cycle
    // remains untouched.
    // Proposal/SIM access for lineage binding (I66 task 1537) and outcome recording (task 1538).
    // Lazily built from the evolution seam: when no `getDb` is supplied — or a run carries no
    // lineage/outcome request — no database is opened at all.
    const openEvolutionService = async (): Promise<EvolutionService | null> => {
        const getDb = options.evolution?.getDb;
        if (getDb === undefined) return null;
        const db = await getDb();
        return new EvolutionService({
            proposals: new EvolutionProposalDao(db),
            trials: new EvolutionTrialDao(db),
        });
    };
    host.registerAction(
        new MeasuredImprovementActionRunner(options.processExecutor ?? new NodeProcessExecutor(), fileSystem, {
            ...(options.improvementAssetsRoot !== undefined ? { assetsRoot: options.improvementAssetsRoot } : {}),
            ...(options.improvement !== undefined ? { improvement: options.improvement } : {}),
            ...(options.evolution?.getDb === undefined
                ? {}
                : {
                      lineageReader: async (proposalId: string) => {
                          const service = await openEvolutionService();
                          return service === null ? null : createEvolutionLineageReader(service)(proposalId);
                      },
                      outcomeRecorder: async (input: RecordMeasuredOutcomeInput) => {
                          const service = await openEvolutionService();
                          if (service === null)
                              throw new Error('evolution service is unavailable in this installation');
                          return service.recordMeasuredOutcome(input);
                      },
                  }),
        }),
        'builtin',
    );
    // I627: deterministic report/approval receipt coordination. The action never edits a target;
    // approved direct edits remain an explicit owner-lifecycle agent step in the workflow.
    host.registerAction(
        new ImprovementReviewActionRunner(
            options.evolution?.getDb === undefined
                ? {}
                : { evolution: openEvolutionService, getDb: options.evolution.getDb },
        ),
        'builtin',
    );
    // D97 (1652): host-owned guarded refactor operations (plan seal, exact apply, trusted check,
    // verified own-hunk rollback, interruption readback) driven by the refactor-pipeline workflow.
    host.registerAction(
        new RefactorPipelineActionRunner({
            ...(options.processExecutor !== undefined ? { processExecutor: options.processExecutor } : {}),
            ...(options.fileSystem !== undefined ? { fileSystem: options.fileSystem } : {}),
        }),
        'builtin',
    );
    host.registerAction(new StandaloneReviewActionRunner(fileSystem, options.processExecutor), 'builtin');
    host.registerAction(new FixghaPipelineActionRunner(options.processExecutor), 'builtin');
    host.registerAction(new RuleCheckActionRunner(options.ruleService), 'builtin');
    host.registerAction(new FileExistsActionRunner(fileSystem), 'builtin');
    host.registerAction(new FileReadActionRunner(fileSystem), 'builtin');
    host.registerAction(new FileReadIntoVarActionRunner(fileSystem), 'builtin');
    host.registerAction(new HitlConfirmActionRunner(options.hitlResponder, options.decisionEvaluator), 'builtin');
    host.registerAction(new HitlSelectActionRunner(options.hitlResponder, options.decisionEvaluator), 'builtin');
    host.registerAction(new HitlInputActionRunner(options.hitlResponder), 'builtin');
    // Non-pausing decide action (0941, ADR-125): degrades to the declared default whenever the
    // switch is off, no backend is available, the backend fails, or confidence is low — the run
    // never pauses and the action never fails for model problems.
    host.registerAction(
        new DecideActionRunner(fileSystem, {
            enabled: options.decideDecisionMaker === true,
            ...(options.disabledDecisions !== undefined ? { disabledDecisions: options.disabledDecisions } : {}),
            ...(options.decideMaker !== undefined ? { decisionMaker: options.decideMaker } : {}),
            ...(options.decisionService !== undefined ? { decisionService: options.decisionService } : {}),
            ...(options.warn !== undefined ? { warn: options.warn } : {}),
            ...(options.observabilityBus !== undefined ? { observabilityBus: options.observabilityBus } : {}),
            ...(options.decisionLog !== undefined ? { decisionLog: options.decisionLog } : {}),
        } satisfies DecideActionDeps),
        'builtin',
    );
    host.registerAction(
        new CommandGateActionRunner(options.processExecutor ?? new NodeProcessExecutor(), fileSystem),
        'builtin',
    );
    // D68 1643: standalone (non-task) validation gate for the fixall workflow — the same bounded
    // executor and confinement as command.gate, with raw exit and completed-failure classification.
    host.registerAction(
        new StandaloneGateActionRunner(options.processExecutor ?? new NodeProcessExecutor(), fileSystem),
        'builtin',
    );
    // Pre-launch executor doctor probe (task 0608 / D6 R4–R5). Replaces the task-pipeline
    // precheck shell classifier: soft probe that writes PASS/FAIL to a status file under
    // .spur/run/ and always succeeds so transition guards route on the token.
    host.registerAction(
        new DoctorProbeActionRunner(
            options.processExecutor ?? new NodeProcessExecutor(),
            fileSystem,
            options.observabilityBus,
            options.agentService,
            // D66 1250 R1: a fleet-selected run's entry check reports readiness from the
            // wired fleet dispatch instead of probing a subprocess.
            options.fleetDispatchDeps,
        ),
        'builtin',
    );
    host.registerAction(
        new RunArtifactActionRunner(options.getDb, fileSystem, options.artifactDao, options.processExecutor),
        'builtin',
    );
    host.registerAction(
        new ProofFingerprintActionRunner(fileSystem, options.processExecutor, options.observabilityBus),
        'builtin',
    );
    // Durable external jobs (ADR-154 / task 1478): the run record needs a DB, so the action
    // registers only where the composition root wires `getDb`. The executor defaults exactly like
    // the shell and command.gate runners above — the CLI passes no `processExecutor`, and gating on
    // it would leave `job.await` unregistered (an "unknown action" failure) in the product.
    if (options.getDb !== undefined) {
        // I67 (task 1539): campaign activation/admission needs the project DB, so the action
        // registers only where the composition root wires `getDb`.
        host.registerAction(
            new ImprovementCampaignActionRunner({
                getDb: options.getDb,
                ...(options.improvementAssetsRoot !== undefined ? { assetsRoot: options.improvementAssetsRoot } : {}),
                ...(options.improvement !== undefined ? { improvement: options.improvement } : {}),
                ...(options.processExecutor !== undefined ? { processExecutor: options.processExecutor } : {}),
            }),
            'builtin',
        );
        host.registerAction(
            new JobAwaitActionRunner(
                new ExternalJobStore(options.getDb),
                options.processExecutor ?? new NodeProcessExecutor(),
                undefined,
                options.secretValues ?? [],
                // D94: daemon-wait records enqueue their delayed poll here instead of holding the worker.
                enqueueExternalJobPoll,
                // D95: resource admission over ts-db's lease table, on the same database.
                async () => new ResourceLeaseDao(await (options.getDb as () => Promise<DbAdapter>)()),
                options.externalJobResources ?? {},
                options.warn,
            ),
            'builtin',
        );
    }
    if (options.httpRequester) {
        host.registerAction(
            new HttpRequestActionRunner(options.httpRequester, options.hostAllowlist ?? new Set()),
            'builtin',
        );
    }
}
