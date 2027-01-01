import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import {
    ActionRunDao,
    normalizePersistedWorkflowLayer,
    RunDao,
    type RunDefinitionSource,
} from '@gobing-ai/spur-domain';
import { DbWorkflowPersistenceAdapter } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { ValidationError } from '@gobing-ai/ts-utils';
import {
    checkpointStaleness,
    isTerminalCheckpointStatus,
    parseCheckpointMetadata,
} from '../workflow/checkpoint-contract';
import { gateSitesForState, hitlAnswerVar } from '../workflow/composition-lint';
import {
    commitPreparedExternalPause,
    type ExternalPausePreparation,
    externalJobPauseAt,
    prepareExternalPause,
} from '../workflow/external-job-settle';
import { readExternalJob } from '../workflow/external-job-store';
import {
    attachHostPause,
    hostExecutorPersisted,
    operatorPauseAt,
    withHostExecutorPause,
} from '../workflow/host-executor';
import {
    appendHostPause,
    HOST_PAUSES_KEY,
    hostDurationMs,
    isDegenerateReceiptInterval,
    readHostPauses,
} from '../workflow/host-pause';
import { assertMeasurementReceiptReady, readPendingMeasurement } from '../workflow/improvement/workflow-eval/pause';
import { WorkflowEvalRequestRefusal } from '../workflow/improvement/workflow-eval/request';
import { resolveConfinedPath } from '../workflow/physical-path';
import { projectWorkflowProgress } from '../workflow/progress-projection';
import {
    parseReceiptStrict,
    readReceipt,
    readWorkItem,
    validateWorkItemReceipt,
    type WorkItemReceipt,
    writeReceipt,
} from '../workflow/receipt';
import {
    RESOURCE_PREFLIGHT_METADATA_KEY,
    type ResourcePreflightRecord,
    readResourcePreflightRecord,
} from '../workflow/resource-preflight';
import { settleStageHandoff } from '../workflow/stage-handoff';
import {
    type ResolvedWorkflowDefinition,
    registeredWorkflowPaths,
    resolveWorkflowDefinition,
} from '../workflow/workflow-resolver';
import { bridgeEventBus, dropRetiredActionBoundaryAliases, withWorkflowIdentity } from './event-bridge';
import type { WorkflowEngineFactory } from './workflow-engine-factory';
import type { WorkflowRunOps } from './workflow-run-ops';
import { workflowVersionLiteral } from './workflow-run-recording';
import type {
    ContinuePausedOptions,
    GateActionKind,
    PendingGate,
    WorkflowAppService,
    WorkflowAppServiceContext,
    WorkflowRunResult,
} from './workflow-service';
import { withWorktreeRunLease } from './workflow-worktree-lease';

/**
 * 0932 R2: the rejection message for an answer flag that does not match the
 * gate the run is actually paused on — it names the pending gate kind and state.
 */
function pendingGateMismatchMessage(
    runId: string,
    gate: PendingGate | null,
    flag: '--answer' | '--answer-text',
): string {
    const pending =
        gate === null
            ? 'the run has no pending gate action'
            : `the run is paused at state "${gate.stateId}" on a ${gate.kind} gate`;
    const requires =
        flag === '--answer-text'
            ? '--answer-text requires a pending hitl.input gate'
            : '--answer requires a pending hitl.confirm or hitl.select gate';
    return `Cannot resume run "${runId}": ${pending} — ${requires} (0932 R2). Resume refused; nothing was mutated.`;
}

/**
 * `workflow continue` for {@link WorkflowAppService}: resumable-definition resolution, checkpoint
 * freshness validation, pending-gate lookup and answer-var resolution (0901/0932).
 */
export class WorkflowResumeOps {
    constructor(
        private readonly host: WorkflowAppService,
        private readonly ctx: WorkflowAppServiceContext,
        private readonly engine: WorkflowEngineFactory,
        private readonly runOps: WorkflowRunOps,
    ) {}

    /** Implementation of {@link WorkflowAppService.continuePaused} (see its doc comment for the contract). */
    async continuePaused(runId: string, opts?: ContinuePausedOptions): Promise<WorkflowRunResult> {
        // Same dual-bus wiring as run() (task 0370): adapter verb-form events via
        // observabilityBus inside createEngineService, engine-native names via the
        // resume options `events` field. CLI attaches a SystemEventDao tap to both.
        const eventsBus = this.ctx.events?.();
        // Locate the paused run via RunDao (no engine service needed yet) so the
        // workflow def is available for extension loading (0533 R1/R4).
        // 0901 R2: interrupted runs are resumable too (engine 0.5.0 reclaims
        // ownership via CAS; paused defaults to skip-enter, interrupted to
        // rerun-enter) — the engine is the authority on resumability.
        const row = await new RunDao(await this.ctx.getDb()).traceRowById(runId, true);
        if (row?.status !== 'paused' && row?.status !== 'interrupted') {
            throw new Error(
                `Run "${runId}" is not resumable (status: ${row?.status ?? 'missing'}) - only paused or interrupted runs can be continued.`,
            );
        }

        // Capture the owner epoch together with the initial resumability check. Every async
        // receipt/provider/definition validation below may yield to another continuation; using
        // a later read would let a stale A caller adopt B's newer epoch and pass the native CAS.
        const previousOwnerAttempt = row.owner_attempt ?? null;

        // Parse persisted metadata FIRST (0784 R1): the recorded launch source
        // decides how the definition is resolved, before any name-based lookup.
        let rawMeta: Record<string, unknown> = {};
        try {
            rawMeta = JSON.parse(row.metadata_json || '{}');
        } catch {
            rawMeta = {};
        }
        const warnings: string[] = [];
        const emitWarning = (message: string): void => {
            warnings.push(message);
            // Best-effort human visibility; a sink failure must not block resume.
            try {
                this.ctx.warn?.(message);
            } catch {
                // Warning delivery cannot change resume semantics.
            }
        };

        // 0784 R1/R2: honor the recorded launch source (shared with pendingGate,
        // 0932, so gate inspection and resume agree on the launch identity).
        const pinned = this.pinnedLaunchSource(runId, rawMeta);

        // Launch workdir grounds checkpoint artifacts, git freshness, and the
        // engine resume snapshot (0784 R3) — never the ambient process cwd.
        const launchWorkdir = pinned?.workdir ?? this.ctx.cwd;

        // R5: Resume validates checkpoint freshness on the resume side (ADR-099).
        await this.validateResumeCheckpointFreshness(runId, row, launchWorkdir);

        // R1/R4 + 0784 R1/R2: resolve the launched definition. Shared with
        // pendingGate (0932) so the inspected gate is the gate a resume executes.
        const resolved = await this.resolveResumableDefinition(runId, row, pinned, emitWarning);

        // R3: Compare persisted definitionDigest against re-resolved definition.
        const persistedDigest = typeof rawMeta.definitionDigest === 'string' ? rawMeta.definitionDigest : null;
        // 0768 R1: a row's identity era is read from the PRESENCE of the
        // metadata.workflowVersion key — never by re-resolving today's definition.
        // Pre-0768 rows (no key) keep the null-digest skip; a post-0768 row with an
        // absent digest cannot be compared against any baseline, so resume is
        // refused outright — allowing it would silently resume unguarded forever.
        const identityStamped = 'workflowVersion' in rawMeta;
        const persistedVersion =
            identityStamped && (typeof rawMeta.workflowVersion === 'string' || rawMeta.workflowVersion === null)
                ? (rawMeta.workflowVersion as string | null)
                : undefined;
        if (identityStamped && persistedDigest === null) {
            throw new Error(
                `Cannot resume run "${runId}": workflow definition drift detected (identity-stamped run has no recorded definition digest, currently ${resolved.digest}). Resume refused.`,
            );
        }
        // R1 of 0433: inject the operator's HITL answer into resume vars so guard
        // re-evaluation sees the override, not the stale headless default. The
        // engine's resumeRun merges options.vars over the persisted snapshot
        // (caller overrides win - ts-dual-workflow-engine service.ts:127).
        // 0932 R2: the answer is validated against the pending gate HERE — before
        // the drift-consent and stale-consent metadata writes below — so a rejected
        // answer never mutates the run record (R2: no status, var or metadata
        // change). The engine re-checks defensively inside resumeRun's ownership
        // claim window, closing the inspect-vs-resume race.
        // D94/ADR-155 R3: a run paused on a daemon `job.await` must be settled, not skipped. This
        // check runs BEFORE answer resolution, drift consent and every metadata write, so a refusal
        // mutates nothing: `pending` refuses, `--wait` settles here, success arrives as output vars.
        // 1543: a measured-improvement run paused on a workflow-eval request resumes only on its bound
        // receipt, checked before any mutation; the measurement state's onEnter then re-runs and consumes it.
        const measurementPending = await readPendingMeasurement(launchWorkdir, runId);
        if (measurementPending !== null) {
            try {
                await assertMeasurementReceiptReady(launchWorkdir, measurementPending);
            } catch (error) {
                if (error instanceof WorkflowEvalRequestRefusal) {
                    throw new ValidationError(`Cannot resume run "${runId}" (${error.code}): ${error.message}`);
                }
                throw error;
            }
        }
        const hostPause = await this.resolveHostPauseReceipt(runId, launchWorkdir, opts, resolved.workflow);
        const externalPreparation = await this.prepareExternalPauseOnContinue(
            runId,
            resolved.workflow,
            opts,
            launchWorkdir,
        );
        const resumeVars: Record<string, string> = {
            ...(await this.resolveResumeAnswerVars(runId, opts)),
            ...(externalPreparation?.outputs ?? {}),
        };
        // 1765: a capacity pause is resumed by a daemon wake or a manual continue — never by a host
        // receipt. The expected generation and owner are checked BEFORE any metadata write, and the
        // post-CAS claim hook re-checks them so only one consumer re-probes.
        const preflightWait = await this.resolvePreflightPause(runId, rawMeta, opts);
        // D65 1232: a host-executor pause resumes on a work-item receipt, validated HERE —
        // before the drift-consent and stale-consent metadata writes below — so a refused
        // receipt mutates nothing. `hostExecutor` also keeps the pause transform on for the
        // rest of the host chain.
        let resumeIdentityMetadata: Record<string, unknown> | undefined;
        if (persistedDigest !== null && persistedDigest !== resolved.digest) {
            if (opts?.allowDigestMismatch !== true && opts?.force !== true) {
                const prompt = `Workflow definition drift detected for run "${runId}": launched with ${persistedDigest}, currently ${resolved.digest}. Continue with modified definition?`;
                const answer = await this.ctx.hitlResponder().respond({
                    kind: 'confirm',
                    prompt,
                    runId,
                    node: 'continue',
                });
                if (answer.value !== 'yes') {
                    throw new Error(
                        `Cannot resume run "${runId}": workflow definition drift detected (launched with ${persistedDigest}, currently ${resolved.digest}). Resume refused.`,
                    );
                }
            }
            // 0784 R2: consented drift is recorded and made visible — the launch
            // identity stays immutable, the executed identity is stamped alongside
            // it and carried into proof vars so mixed-definition execution cannot
            // masquerade as single-definition evidence.
            resumeIdentityMetadata = {
                resumeDefinitionDigest: resolved.digest,
                resumeWorkflowVersion: workflowVersionLiteral(resolved.workflow),
            };
            emitWarning(
                `Consented definition drift on resume of run "${runId}": launched ${persistedDigest}, executing ${resolved.digest}; launch identity preserved, proof vars carry the executed digest.`,
            );
        } else if (
            ('resumeDefinitionDigest' in rawMeta || 'resumeWorkflowVersion' in rawMeta) &&
            (persistedDigest === null || persistedDigest === resolved.digest)
        ) {
            // 0784 R2: an earlier consented drift no longer applies — clear the
            // stale resume identity so diagnostics stay truthful.
            resumeIdentityMetadata = {
                resumeDefinitionDigest: null,
                resumeWorkflowVersion: null,
            };
        }
        const workflow = hostPause.hostExecutor ? withHostExecutorPause(resolved.workflow) : resolved.workflow;
        // 0784 R2: on consented drift the executed digest overrides the proof
        // binding var (__definitionDigest) for this resume only. (Answer vars were
        // resolved and validated above, before any metadata mutation.)
        if (
            persistedDigest !== null &&
            persistedDigest !== resolved.digest &&
            (resumeIdentityMetadata?.resumeDefinitionDigest !== undefined || 'resumeDefinitionDigest' in rawMeta)
        ) {
            resumeVars.__definitionDigest = resolved.digest;
        }
        // 1555 R11: recheck the pause at the resume claim. A competing continuation may have consumed
        // the work item (or advanced the state) since the receipt was validated above; the engine's
        // ownership CAS decides that race, but a receipt written against a pause that already moved
        // would be evidence of a stage the run no longer waits on.
        if (hostPause.receipt !== undefined) {
            const claimItem = await readWorkItem(createNodeFileSystem(launchWorkdir), launchWorkdir, runId);
            const claimState = await new DbWorkflowPersistenceAdapter(await this.ctx.getDb()).loadCurrentState(runId);
            if (claimItem === null || claimItem.state !== hostPause.receipt.state || claimState !== claimItem.state) {
                throw new ValidationError(
                    `Cannot resume run "${runId}": the host work item at '${hostPause.receipt.state}' is no longer the pending pause (a competing continuation claimed it). Resume refused; nothing was mutated.`,
                );
            }
        }
        const boundaryFs = createNodeFileSystem(launchWorkdir);
        const wbs = typeof rawMeta.wbs === 'string' && rawMeta.wbs !== '' ? rawMeta.wbs : undefined;
        const resumeOwner = opts?.resumeOwner ?? { attemptId: randomUUID() };
        if (opts?.resumeOwner?.attemptId === previousOwnerAttempt && previousOwnerAttempt !== null) {
            throw new ValidationError(
                `Cannot resume run "${runId}": resume owner token "${previousOwnerAttempt}" was already consumed; use a fresh attempt token. Resume refused; nothing was mutated.`,
            );
        }
        const resumeClaimCursor =
            hostPause.receipt === undefined && preflightWait === null
                ? undefined
                : {
                      runId,
                      previousOwnerAttempt,
                  };
        let settledReceipt: WorkItemReceipt | undefined;
        // The task-pipeline worktree lease is activated by the same post-CAS
        // boundary hook as receipt/handoff persistence. A losing continuation
        // therefore cannot heartbeat or replace the project claim.
        let activateWorktreeLease: () => Promise<void> = async () => {};
        const onResumeClaim = async (claim: { owner_attempt?: string | null }): Promise<void> => {
            // This hook runs immediately after the engine's public ownership CAS and before the
            // transition driver. Downstream host/fleet stages therefore read the receipt and its
            // immutable action-correlated handoff, while a losing continuation writes nothing.
            if (externalPreparation?.terminal !== undefined) {
                const ownerAttempt = claim.owner_attempt;
                if (typeof ownerAttempt !== 'string' || ownerAttempt === '') {
                    throw new Error(`Cannot commit external pause for run "${runId}": owner attempt is missing`);
                }
                const external = await commitPreparedExternalPause(
                    {
                        getDb: () => this.ctx.getDb(),
                        processExecutor: this.ctx.processExecutor?.() ?? new NodeProcessExecutor(),
                        cwd: launchWorkdir,
                        ...(this.ctx.secretValues !== undefined ? { secretValues: this.ctx.secretValues } : {}),
                        resume: async () => undefined,
                    },
                    runId,
                    externalPreparation,
                    {
                        ownerAttempt,
                        failRunning: async (id, reason, attempt) =>
                            await new DbWorkflowPersistenceAdapter(await this.ctx.getDb()).finalizeRun(
                                id,
                                'failed',
                                new Date().toISOString(),
                                { ownerAttempt: attempt },
                                reason,
                            ),
                    },
                );
                if (external.outcome === 'failed') {
                    throw new ValidationError(
                        `Cannot resume run "${runId}": external job settle reported failed${external.message === undefined ? '' : ` (${external.message})`}. The run was failed by the settle, not resumed.`,
                    );
                }
            }
            await activateWorktreeLease();
            if (resumeIdentityMetadata !== undefined) {
                await new RunDao(await this.ctx.getDb()).mergeMetadata(runId, resumeIdentityMetadata);
            }
            const stamped = await this.recordHostPause(runId, hostPause.receipt, opts?.now);
            settledReceipt = stamped;
            if (preflightWait !== null) {
                await this.claimPreflightRecord(runId, preflightWait, resumeOwner.attemptId);
            }
            if (stamped === undefined) return;
            await writeReceipt(boundaryFs, launchWorkdir, stamped);
            const handoff = await this.hostHandoffDetails(runId, stamped.state);
            await settleStageHandoff(boundaryFs, join(launchWorkdir, '.spur', 'run'), stamped, {
                ...(handoff.actionId !== undefined ? { actionId: handoff.actionId } : {}),
                ...(handoff.attempt !== undefined ? { attempt: handoff.attempt } : {}),
                ...(wbs !== undefined ? { wbs } : {}),
                summary: `stage ${stamped.state} completed by host receipt`,
                openQuestions: [],
            });
        };
        const svc = await this.engine.createEngineService({
            events: eventsBus,
            extensions: { workflow: resolved.workflow, file: resolved.path },
            ...(opts?.recordSelfPid === true ? { recordSelfPid: true } : {}),
            ...(resumeClaimCursor === undefined ? {} : { resumeClaimCursor }),
            onResumeClaim,
        });
        // The engine's CAS is the sole resume admission fence. Host pause metadata and the
        // canonical receipt are persisted by onResumeClaim before this attempt's driver runs.
        const result = await withWorktreeRunLease(
            await this.ctx.getDb(),
            launchWorkdir,
            workflow.name,
            runId,
            async (signal) =>
                svc.resumeRun(workflow, runId, {
                    ...(signal !== undefined ? { signal } : {}),
                    // 0784 R1/R3: resume inside the recorded launch workdir (legacy: the
                    // ambient service cwd), never the ambient process cwd.
                    workdir: launchWorkdir,
                    ...(measurementPending !== null || preflightWait !== null
                        ? { resumeMode: 'rerun-enter' as const }
                        : {}),
                    ...(Object.keys(resumeVars).length > 0 ? { vars: resumeVars } : {}),
                    ...(opts?.redactor !== undefined ? { redactor: opts.redactor } : {}),
                    resumeOwner,
                    ...(eventsBus !== undefined
                        ? {
                              // R3 (0601): engine-native resume events carry workflow identity;
                              // the retired action-boundary aliases are filtered out first (0869 R2).
                              events: withWorkflowIdentity(
                                  dropRetiredActionBoundaryAliases(bridgeEventBus(eventsBus)),
                                  workflow,
                              ),
                          }
                        : {}),
                }),
            {
                deferUntilClaim: (activate) => {
                    activateWorktreeLease = activate;
                },
            },
        );
        if (!(await this.ownsResume(runId, resumeOwner.attemptId))) {
            throw new ValidationError(
                `Cannot resume run "${runId}": the resume ownership claim was not held by this attempt. Resume refused; no host receipt was persisted.`,
            );
        }
        // D65 1232: the run's durable evidence is the canonical receipt written by the claim hook.
        // Keep the local value only for diagnostics/tests; downstream stages already consumed it.
        void settledReceipt;
        await this.runOps.stampFailureReason(runId, result);
        const runResult = result as WorkflowRunResult;
        // 0768 R1: echo the run's PERSISTED identity (not the re-resolved one) so
        // callers see what the run was launched with; version stays absent for
        // pre-0768 rows (unknown legacy identity).
        runResult.definitionDigest = persistedDigest;
        if (persistedVersion !== undefined) runResult.version = persistedVersion;
        // D65 1232: the next host stage's work item is the resume's pause payload (§4.3).
        await attachHostPause(
            createNodeFileSystem(launchWorkdir),
            launchWorkdir,
            runResult,
            await this.ctx.getDb(),
            resolved.workflow,
        );
        // 0784 R2: surface degraded/consented-drift resume diagnostics.
        if (warnings.length > 0) (runResult as Record<string, unknown>).warnings = warnings;
        return runResult;
    }

    /**
     * D65 1232: validate the receipt a host-executor pause resumes on, and report whether
     * this run is on the host chain (so the definition keeps its pause transform).
     *
     * A run launched with `executor: host` may pause on a definition-declared gate
     * (no work item) — that resume is untouched. A pause on an `agent.run` stage wrote
     * the run's work item; its `--answer-text` is then the executor's receipt path, and
     * the receipt must be a definite `done` for THIS run and THIS state whose expected
     * files and owned sections are written (design §4.3, ADR-126 A4). Refusals throw
     * before any resume claim, so a refused continue changes nothing.
     *
     * 1248: an operator-pause gate is NOT a host work item even on a host run — it answers
     * with an explicit `--answer` / `--answer-text`, so no receipt is demanded. Missing
     * answers are refused before any mutation: resuming skips the paused action. The check is needed
     * because a gate can pause in the same state an earlier `agent.run` stage left its
     * (already-consumed) work item behind.
     */
    /**
     * 1319 R7: measure the host pause this resume ends and stamp a degenerate receipt with it.
     *
     * The paused `agent.run`/`hitl.confirm` row records the action's start; this resume is the other
     * end. Both go into run metadata `hostPauses[]` so `workflow profile`/`cost` can report the wall
     * clock the action row could never hold (it measures 2 ms — the work happened in the host
     * session). A receipt that measured its own interval is persisted verbatim; a degenerate one
     * (`startedAt` missing, equal or inverted) is stamped from the pause.
     */
    private async recordHostPause(
        runId: string,
        receipt: WorkItemReceipt | undefined,
        now: Date | undefined,
    ): Promise<WorkItemReceipt | undefined> {
        const db = await this.ctx.getDb();
        const rows = await new ActionRunDao(db).actionRowsByRunId(runId);
        const paused = [...rows]
            .reverse()
            .find(
                (row) =>
                    row.status === 'paused' || (row.result_json !== null && /"pause"\s*:\s*true/.test(row.result_json)),
            );
        const pausedAt = paused?.started_at ?? null;
        if (pausedAt === null) return receipt;
        const resumedAt = (now ?? new Date()).toISOString();
        const pauseMs = hostDurationMs(pausedAt, resumedAt);
        if (pauseMs === null) return receipt;

        const run = await new RunDao(db).traceRowById(runId);
        let metadata: Record<string, unknown> = {};
        try {
            metadata = JSON.parse(run?.metadata_json ?? '{}') as Record<string, unknown>;
        } catch {
            metadata = {};
        }
        const existingPauses = readHostPauses(metadata);
        const pauses = appendHostPause(metadata, {
            ...(paused?.id === undefined ? {} : { actionId: paused.id }),
            node: paused?.node ?? 'unknown',
            action: paused?.kind ?? 'agent.run',
            pausedAt,
            resumedAt,
            hostDurationMs: pauseMs,
            executor: receipt?.executor ?? 'host',
        });
        if (JSON.stringify(existingPauses) !== JSON.stringify(pauses)) {
            await new RunDao(db).mergeMetadata(runId, { [HOST_PAUSES_KEY]: pauses });
        }

        if (receipt === undefined) return undefined;
        if (!isDegenerateReceiptInterval(receipt.startedAt, receipt.finishedAt ?? undefined)) return receipt;
        return { ...receipt, startedAt: pausedAt, finishedAt: resumedAt };
    }

    /**
     * 1765: recognise a capacity pause and validate the wake that resumes it. A wait whose state no
     * longer matches, or whose generation/owner expectation misses, refuses before any mutation.
     */
    private async resolvePreflightPause(
        runId: string,
        rawMeta: Record<string, unknown>,
        opts: ContinuePausedOptions | undefined,
    ): Promise<ResourcePreflightRecord | null> {
        const record = readResourcePreflightRecord(rawMeta);
        if (record === null || record.status !== 'waiting') {
            if (opts?.expectedPreflight !== undefined)
                throw new ValidationError('Stale resource-preflight wake: no matching wait');
            return null;
        }
        if (record.dueAt === null || !(Date.parse(record.dueAt) <= (opts?.now?.getTime() ?? Date.now()))) {
            throw new ValidationError('Resource-preflight probe is not due yet');
        }
        const currentState = await new DbWorkflowPersistenceAdapter(await this.ctx.getDb()).loadCurrentState(runId);
        if (currentState !== record.state) {
            throw new ValidationError(
                `Cannot resume run "${runId}": the resource-preflight wait belongs to state '${record.state}' but the run is at '${currentState ?? 'unknown'}'. Resume refused; nothing was mutated.`,
            );
        }
        const expected = opts?.expectedPreflight;
        if (expected !== undefined && (expected.generation !== record.generation || expected.owner !== record.owner)) {
            throw new ValidationError(
                `Cannot resume run "${runId}": the resource-preflight wait moved (generation ${record.generation}, expected ${expected.generation}); this wake is stale. Resume refused; nothing was mutated.`,
            );
        }
        return record;
    }

    /**
     * 1765: post-CAS ownership of the preflight wait. Runs only in the engine's resume-claim winner, so
     * a losing continuation cannot record an owner or re-probe.
     */
    private async claimPreflightRecord(
        runId: string,
        record: ResourcePreflightRecord,
        attemptId: string,
    ): Promise<void> {
        const db = await this.ctx.getDb();
        const row = await new RunDao(db).traceRowById(runId, true);
        let metadata: Record<string, unknown> = {};
        try {
            metadata = JSON.parse(row?.metadata_json ?? '{}') as Record<string, unknown>;
        } catch {
            metadata = {};
        }
        const current = readResourcePreflightRecord(metadata);
        if (current === null || current.status !== 'waiting' || current.generation !== record.generation) {
            throw new ValidationError(
                `Cannot resume run "${runId}": the resource-preflight wait is no longer pending (a competing continuation claimed it). Resume refused.`,
            );
        }
        await new RunDao(db).mergeMetadata(runId, {
            [RESOURCE_PREFLIGHT_METADATA_KEY]: { ...current, owner: attemptId } satisfies ResourcePreflightRecord,
        });
    }

    /** Read the engine's durable owner stamp; metadata/receipt writes require this exact winner. */
    private async ownsResume(runId: string, attemptId: string): Promise<boolean> {
        const row = await new RunDao(await this.ctx.getDb()).traceRowById(runId, true);
        return row?.owner_attempt === attemptId;
    }

    /** Correlate an accepted host receipt with the native agent.run row and persisted retry order. */
    private async hostHandoffDetails(
        runId: string,
        state: string,
    ): Promise<{
        actionId?: string;
        attempt?: number;
    }> {
        const rows = await new ActionRunDao(await this.ctx.getDb()).actionRowsByRunId(runId);
        const matching = rows.filter((row) => row.node === state && row.kind === 'agent.run');
        const action = matching.at(-1);
        if (action === undefined) return {};
        return { actionId: action.id, attempt: matching.length };
    }

    /**
     * The D94 external-pause guard (ADR-155 R3).
     *
     * Reads the snapshot cursor for a `job.await` declared `wait: daemon`. No such pause returns `{}`
     * and the resume proceeds normally. Otherwise one settle decides: `pending` refuses with the job's
     * identity (the worker is still waiting, so a skip-enter resume would drop it); `--wait` polls to a
     * terminal state and returns the bound outputs; a failed/stale settle throws or refuses. A refusal
     * writes nothing — the check precedes every metadata mutation in `continuePaused`.
     */
    private async prepareExternalPauseOnContinue(
        runId: string,
        workflow: ResolvedWorkflowDefinition['workflow'],
        opts: ContinuePausedOptions | undefined,
        launchWorkdir: string,
    ): Promise<ExternalPausePreparation | null> {
        const db = await this.ctx.getDb();
        const snapshot = await new DbWorkflowPersistenceAdapter(db).loadLatestStateSnapshot(runId);
        const pause = snapshot === undefined ? null : externalJobPauseAt(workflow, snapshot.state, snapshot.data);
        if (pause === null) return null;

        const prepared = await prepareExternalPause(
            {
                getDb: () => this.ctx.getDb(),
                processExecutor: this.ctx.processExecutor?.() ?? new NodeProcessExecutor(),
                cwd: launchWorkdir,
                ...(this.ctx.secretValues !== undefined ? { secretValues: this.ctx.secretValues } : {}),
                // The in-process resume: the engine claims ownership inside `resumeRun`, so a
                // concurrent daemon settle loses the claim instead of resuming twice.
                resume: async () => undefined,
            },
            runId,
            { mode: opts?.externalWait === true ? 'wait' : 'once', key: pause.key },
        );
        if (prepared.outcome === 'pending') {
            const record = await this.externalJobIdentity(runId, pause.key);
            throw new ValidationError(
                `Cannot resume run "${runId}": it waits on external job ${record ?? pause.key}; the daemon settle owns this pause. Use --wait to poll it here, or let the poller finish. Nothing was mutated.`,
            );
        }
        if (prepared.outcome === 'stale') {
            throw new ValidationError(
                `Cannot resume run "${runId}": external job settle reported stale${prepared.message === undefined ? '' : ` (${prepared.message})`}. Nothing was mutated.`,
            );
        }
        return prepared;
    }

    /** Best-effort job identity for the refusal message (`<jobId> via <provider>`). */
    private async externalJobIdentity(runId: string, key: string): Promise<string | null> {
        const row = await new RunDao(await this.ctx.getDb()).findById(runId);
        if (row === null || row === undefined) return null;
        let metadata: Record<string, unknown> = {};
        try {
            metadata = JSON.parse(row.metadataJson || '{}') as Record<string, unknown>;
        } catch {
            return null;
        }
        const record = readExternalJob(metadata, key);
        if (record === null) return null;
        const provider = record.provider === null ? 'unknown provider' : record.provider;
        const progress = record.progress === null ? '' : ` at ${Math.round(record.progress * 100)}%`;
        return `${record.jobId} via ${provider}${progress}`;
    }

    private async resolveHostPauseReceipt(
        runId: string,
        workdir: string,
        opts: ContinuePausedOptions | undefined,
        workflow: ResolvedWorkflowDefinition['workflow'],
    ): Promise<{ hostExecutor: boolean; receipt?: WorkItemReceipt }> {
        const db = await this.ctx.getDb();
        // 1555 R11: an inline receipt is the same evidence a receipt FILE carries, so the two answer
        // forms are mutually exclusive and validated before any write.
        if (opts?.receipt !== undefined && (opts.answerText !== undefined || opts.hitlAnswer !== undefined)) {
            throw new ValidationError(
                `Cannot resume run "${runId}": pass either a work-item receipt or --answer-text, not both. Resume refused; nothing was mutated.`,
            );
        }
        if (opts?.receipt !== undefined && parseReceiptStrict(opts.receipt) === null) {
            throw new ValidationError(
                `Cannot resume run "${runId}": malformed inline work-item receipt. Resume refused; nothing was mutated.`,
            );
        }
        if (!(await hostExecutorPersisted(db, runId))) {
            if (opts?.receipt !== undefined) {
                throw new ValidationError(
                    `Cannot resume run "${runId}": an inline work-item receipt is only accepted for a run launched with the host executor. Resume refused; nothing was mutated.`,
                );
            }
            return { hostExecutor: false };
        }
        const snapshot = await new DbWorkflowPersistenceAdapter(db).loadLatestStateSnapshot(runId);
        const gate = snapshot !== undefined ? operatorPauseAt(workflow, snapshot.state, snapshot.data) : null;
        if (gate !== null) {
            if (opts?.receipt !== undefined) {
                throw new ValidationError(
                    `Cannot resume run "${runId}": an operator gate does not accept a work-item receipt. Resume refused; nothing was mutated.`,
                );
            }
            const answer = gate.kind === 'hitl.input' ? opts?.answerText : opts?.hitlAnswer;
            if (answer === undefined || answer === '') {
                const flag = gate.kind === 'hitl.input' ? '--answer-text <text>' : '--answer yes|no|cancel';
                throw new ValidationError(
                    `Cannot resume run "${runId}": state '${snapshot?.state}' waits on a ${gate.kind} gate; use ${flag}. Resume refused; nothing was mutated.`,
                );
            }
            return { hostExecutor: true };
        }
        if (workflow.kind === 'state-machine' && snapshot?.data.actionResume === undefined) {
            if (opts?.receipt !== undefined) {
                throw new ValidationError(
                    `Cannot resume run "${runId}": no host action is paused. Resume refused; nothing was mutated.`,
                );
            }
            return { hostExecutor: true };
        }
        const fs = createNodeFileSystem(workdir);
        const workItem = await readWorkItem(fs, workdir, runId);
        if (workItem === null) {
            if (opts?.receipt !== undefined) {
                throw new ValidationError(
                    `Cannot resume run "${runId}": no host work item is paused, so an inline receipt has nothing to complete. Resume refused; nothing was mutated.`,
                );
            }
            return { hostExecutor: true };
        }
        if (workItem.runId !== runId) {
            throw new ValidationError(
                `Cannot resume run "${runId}": the paused work item belongs to run "${workItem.runId}". Resume refused; nothing was mutated.`,
            );
        }
        const currentState = await new DbWorkflowPersistenceAdapter(db).loadCurrentState(runId);
        if (currentState !== workItem.state) {
            if (opts?.receipt !== undefined) {
                throw new ValidationError(
                    `Cannot resume run "${runId}": the host work item is no longer pending. Resume refused; nothing was mutated.`,
                );
            }
            return { hostExecutor: true };
        }
        const inline = opts?.receipt;
        if (inline === undefined && opts?.answerText === undefined) {
            throw new ValidationError(
                `Cannot resume run "${runId}": state '${workItem.state}' paused on a host work item, so --answer-text must name its receipt path.`,
            );
        }
        // 1555 R11: an inline receipt must be a `host` receipt for THIS work item — the pause is a
        // host stage's, so a subprocess/fleet word on it cannot complete the run.
        if (inline !== undefined && inline.executor !== 'host') {
            throw new ValidationError(
                `Cannot resume run "${runId}": receipt executor '${inline.executor}' does not complete a host work item (expected 'host'). Resume refused; nothing was mutated.`,
            );
        }
        if (inline === undefined && opts?.answerText !== undefined) {
            try {
                await resolveConfinedPath(fs, workdir, opts.answerText);
            } catch {
                throw new ValidationError(
                    `Cannot resume run "${runId}": receipt '${opts.answerText}' is outside the pinned launch workspace. Resume refused; nothing was mutated.`,
                );
            }
        }
        const receipt = inline ?? (await readReceipt(fs, workdir, opts?.answerText ?? ''));
        // 1555 R11: a matching receipt that is malformed is refused here, not silently re-read as
        // absent — the two failures need different operator responses.
        if (inline === undefined && opts?.answerText !== undefined && receipt === null) {
            let exists = false;
            try {
                exists = await fs.exists(await resolveConfinedPath(fs, workdir, opts.answerText));
            } catch {
                exists = false;
            }
            if (exists) {
                throw new ValidationError(
                    `Cannot resume run "${runId}": receipt '${opts.answerText}' is malformed. Resume refused; nothing was mutated.`,
                );
            }
            throw new ValidationError(
                `Cannot resume run "${runId}": receipt '${opts.answerText.slice(0, 120)}' could not be read: no such file. --answer-text takes the path of the receipt file, not its contents. Resume refused; nothing was mutated.`,
            );
        }
        const check = await validateWorkItemReceipt(fs, workdir, workItem, receipt);
        if (receipt === null || !check.ok) {
            const reason = check.ok ? 'work-item receipt could not be read' : check.error;
            throw new ValidationError(`Cannot resume run "${runId}": ${reason}. Resume refused.`);
        }
        return { hostExecutor: true, receipt };
    }

    /** Implementation of {@link WorkflowAppService.pendingGate} (see its doc comment for the contract). */
    async pendingGate(runId: string): Promise<PendingGate | null> {
        const db = await this.ctx.getDb();
        const row = await new RunDao(db).traceRowById(runId);
        if (row?.status !== 'paused' && row?.status !== 'interrupted') return null;
        let rawMeta: Record<string, unknown> = {};
        try {
            rawMeta = JSON.parse(row.metadata_json || '{}');
        } catch {
            rawMeta = {};
        }
        const pinned = this.pinnedLaunchSource(runId, rawMeta);
        // Inspection is silent: the legacy name-only warning stays owned by the
        // resume path, which surfaces it when the resume actually proceeds.
        const resolved = await this.resolveResumableDefinition(runId, row, pinned, () => {});
        const projection = await projectWorkflowProgress(runId, {
            db,
            projectRoot: this.ctx.cwd,
            workflowDef: resolved.workflow,
        });
        const snapshot = await new DbWorkflowPersistenceAdapter(db).loadLatestStateSnapshot(runId);
        const stateId = snapshot?.state ?? projection.currentState;
        if (stateId === null) return null;
        // 1248: an operator-pause gate is answered with --answer / --answer-text, never a
        // work-item receipt, so it is classified BEFORE the host-receipt branch — a gate can
        // pause in the same state an earlier `agent.run` stage left its work item behind.
        const operatorGate = operatorPauseAt(resolved.workflow, stateId, snapshot?.data);
        if (operatorGate !== null) {
            return {
                stateId,
                kind: operatorGate.kind,
                answerVar: hitlAnswerVar(operatorGate.kind, operatorGate.options),
            };
        }
        if (snapshot?.data.actionResume !== undefined && (await hostExecutorPersisted(db, runId))) {
            return { stateId, kind: 'hitl.input', answerVar: '__hostReceipt' };
        }
        const site = gateSitesForState(resolved.workflow, stateId)[0];
        if (site === undefined) return null;
        return {
            stateId,
            kind: site.kind as GateActionKind,
            answerVar: hitlAnswerVar(site.kind, site.options),
        };
    }

    /**
     * Parse a run's persisted `definitionSource` metadata into a pinned launch
     * source (0784 R1). A present-but-malformed record throws — resuming (or
     * inspecting, 0932) a run must never silently degrade to legacy name lookup.
     */
    private pinnedLaunchSource(runId: string, rawMeta: Record<string, unknown>): RunDefinitionSource | null {
        const rawSource: unknown = rawMeta.definitionSource;
        if (rawSource === undefined) return null;
        if (rawSource === null || typeof rawSource !== 'object' || Array.isArray(rawSource)) {
            throw new Error(
                `Cannot resume run "${runId}": recorded definitionSource metadata is malformed (expected {path, layer, workdir}). Resume refused.`,
            );
        }
        const candidate = rawSource as Record<string, unknown>;
        const sourcePath = candidate.path;
        const sourceWorkdir = candidate.workdir;
        // 0819 R4: the layer vocabulary is project|registered|shared; a pre-rename row
        // carrying the legacy `bundled` alias still resumes and reads as `shared`.
        const sourceLayer = normalizePersistedWorkflowLayer(candidate.layer);
        if (
            typeof sourcePath !== 'string' ||
            sourcePath === '' ||
            sourceLayer === null ||
            typeof sourceWorkdir !== 'string' ||
            sourceWorkdir === ''
        ) {
            throw new Error(
                `Cannot resume run "${runId}": recorded definitionSource metadata is malformed (expected an absolute path, a project|registered|shared layer — legacy "bundled" accepted — and a workdir). Resume refused.`,
            );
        }
        return { path: sourcePath, layer: sourceLayer, workdir: sourceWorkdir };
    }

    /**
     * Resolve the definition a resume of this run would execute (0784 R1/R2).
     * With a recorded source, verify the file still exists BEFORE invoking the
     * resolver so a deleted source can never silently resolve a same-named
     * replacement; require resolution to land exactly on the recorded path.
     * Without one, retain legacy name-only lookup with an explicit
     * degraded-identity warning. Shared by `continuePaused` (resume) and
     * `pendingGate` (read-only gate inspection, 0932) so both walk the same
     * definition.
     */
    private async resolveResumableDefinition(
        runId: string,
        row: { workflow_name: string },
        pinned: RunDefinitionSource | null,
        emitWarning: (message: string) => void,
    ): Promise<ResolvedWorkflowDefinition> {
        if (pinned !== null) {
            const fs = createNodeFileSystem();
            if (!fs.exists(pinned.path)) {
                throw new Error(
                    `Cannot resume run "${runId}": recorded launch source "${pinned.path}" no longer exists. Repair the source or start a new run; name-based fallback is refused.`,
                );
            }
            const resolved = await resolveWorkflowDefinition(pinned.workdir, pinned.path, {
                validateSchema: true,
                embeddedSchemas: this.ctx.embeddedSchemas?.(),
            });
            if (resolved.path !== pinned.path) {
                throw new Error(
                    `Cannot resume run "${runId}": definition resolved to "${resolved.path}" instead of the recorded launch source "${pinned.path}". Resume refused.`,
                );
            }
            return resolved;
        }
        let resolved: ResolvedWorkflowDefinition;
        try {
            resolved = await resolveWorkflowDefinition(this.ctx.cwd, row.workflow_name, {
                validateSchema: true,
                embeddedSchemas: this.ctx.embeddedSchemas?.(),
                registered: registeredWorkflowPaths(this.ctx.spurConfig ?? null),
            });
        } catch {
            throw new Error(
                `Cannot resume run "${runId}": workflow definition "${row.workflow_name}" not found in the workflow search paths.`,
            );
        }
        emitWarning(
            `Run "${runId}" resumed by workflow name "${row.workflow_name}" (no recorded launch source — pre-source-pin run); identity checks run against the name-resolved definition.`,
        );
        return resolved;
    }

    /**
     * 0932 R1/R2: validate the operator's answer flags against the gate the run
     * is actually paused on, then build the resume vars that inject the answer.
     * Called BEFORE `svc.resumeRun`, so a rejected call never reaches the
     * resume-ownership claim and mutates nothing.
     *
     * - `--answer-text` (free text, R1) requires a pending `hitl.input` gate;
     *   the text is stored verbatim under the gate's answer var (`options.var`,
     *   else `__hitlInput`) and an empty string is rejected.
     * - `--answer` (yes|no|cancel) requires a pending `hitl.confirm` or
     *   `hitl.select` gate and lands in the gate's answer var — no longer the
     *   hard-coded `__hitlAnswer` (R2).
     * - Both flags together are rejected; a kind mismatch throws the typed
     *   `ValidationError` every transport maps to `VALIDATION_FAILED`.
     * - A resumable run with no pending gate action (for example `interrupted`)
     *   has no gate contract to match and resumes exactly as before, with the
     *   legacy var defaults.
     * - `hitlVar` stays an explicit override for tests: it names the var
     *   directly and skips the gate-kind check.
     */
    private async resolveResumeAnswerVars(
        runId: string,
        opts?: ContinuePausedOptions,
    ): Promise<Record<string, string>> {
        const resumeVars: Record<string, string> = {};
        const answerText = opts?.answerText;
        const hitlAnswer = opts?.hitlAnswer;
        if (answerText !== undefined && hitlAnswer !== undefined) {
            throw new ValidationError(
                'Pass either --answer <yes|no|cancel> or --answer-text <text>, not both (0932 R2).',
            );
        }
        if (answerText !== undefined) {
            if (answerText === '') {
                throw new ValidationError('--answer-text must be a non-empty string (0932 R1).');
            }
            const gate = await this.host.pendingGate(runId);
            if (gate !== null && gate.kind !== 'hitl.input') {
                throw new ValidationError(pendingGateMismatchMessage(runId, gate, '--answer-text'));
            }
            resumeVars[opts?.hitlVar ?? gate?.answerVar ?? hitlAnswerVar('hitl.input', undefined)] = answerText;
            return resumeVars;
        }
        if (hitlAnswer !== undefined) {
            const gate = await this.host.pendingGate(runId);
            if (gate !== null && gate.kind !== 'hitl.confirm' && gate.kind !== 'hitl.select') {
                throw new ValidationError(pendingGateMismatchMessage(runId, gate, '--answer'));
            }
            resumeVars[opts?.hitlVar ?? gate?.answerVar ?? hitlAnswerVar('hitl.confirm', undefined)] = hitlAnswer;
        }
        return resumeVars;
    }

    /**
     * Validate checkpoint freshness on resume (task 0752 / R5 / ADR-099; reworked
     * by 0784 R3). For every checkpoint associated with the resumed run: accept
     * pending/running/approved as the nonterminal advisory projections of a paused
     * engine run (consumer-local mapping — no new persisted enum), then validate
     * workflow/WBS ownership, current HEAD (probed in the launch workdir only when
     * the checkpoint participates in commit tracking) and workdir-resolved artifact
     * existence. Missing/unreadable git freshness is a named refusal, never an
     * empty-string fallback. A missing checkpoint is a supported engine-only resume.
     */
    private async validateResumeCheckpointFreshness(
        runId: string,
        row: { id: string; workflow_name: string; status: string; metadata_json?: string },
        workdir: string,
    ): Promise<void> {
        const sessionsDir = join(workdir, '.spur', 'memory', 'sessions');
        const fs = createNodeFileSystem();
        let entries: string[];
        try {
            entries = (await fs.readDir(sessionsDir)).filter((name) => name.endsWith('.md'));
        } catch {
            return;
        }

        let rawMeta: Record<string, unknown> = {};
        try {
            rawMeta = JSON.parse(row.metadata_json || '{}');
        } catch {
            rawMeta = {};
        }
        const wbs = typeof rawMeta.wbs === 'string' ? rawMeta.wbs : undefined;

        // HEAD is probed lazily (first commit-tracking checkpoint) and cached; a
        // probe failure is a refusal, never an empty-string fallback (0784 R3).
        const executor = this.ctx.processExecutor?.() ?? new NodeProcessExecutor();
        let head: string | null = null;
        const resolveHead = async (): Promise<string> => {
            if (head !== null) return head;
            const probe = await executor.run({
                command: 'git',
                args: ['rev-parse', 'HEAD'],
                cwd: workdir,
                forceBuffered: true,
                rejectOnError: false,
            });
            if (probe.exitCode !== 0 || probe.stdout.trim() === '') {
                throw new Error(
                    `Cannot resume run "${runId}": checkpoint freshness requires the launch workdir's git HEAD, but "git rev-parse HEAD" failed in "${workdir}". Refusing rather than skipping the commit-drift check.`,
                );
            }
            head = probe.stdout.trim();
            return head;
        };

        for (const name of entries) {
            const filePath = join(sessionsDir, name);
            let raw: string;
            try {
                raw = await fs.readFile(filePath);
            } catch {
                continue;
            }
            const meta = parseCheckpointMetadata(raw);
            if (meta === null) {
                if (raw.includes(`run_id: "${runId}"`) || raw.includes(`run_id: ${runId}`)) {
                    throw new Error(
                        `Cannot resume run "${runId}": checkpoint is stale (malformed: not canonical checkpoint metadata).`,
                    );
                }
                continue;
            }

            const isForThisRun =
                meta.runId === runId ||
                (wbs !== undefined && meta.taskWbs === wbs && (meta.runId === '' || meta.runId === runId));

            if (isForThisRun) {
                if (meta.workflow !== '' && meta.workflow !== row.workflow_name) {
                    throw new Error(
                        `Cannot resume run "${runId}": checkpoint is stale (workflow-mismatch: checkpoint workflow "${meta.workflow}" != "${row.workflow_name}").`,
                    );
                }
                // 0784 R3: consumer-local status mapping. The persisted run row is
                // authoritative; a checkpoint's status is advisory and must project
                // a nonterminal engine state for the resume to proceed.
                if (meta.status === '') {
                    throw new Error(
                        `Cannot resume run "${runId}": checkpoint is stale (status-missing: checkpoint carries no status).`,
                    );
                }
                if (isTerminalCheckpointStatus(meta.status)) {
                    throw new Error(
                        `Cannot resume run "${runId}": checkpoint is stale (terminal: status=${meta.status}).`,
                    );
                }
                if (meta.status !== 'pending' && meta.status !== 'running' && meta.status !== 'approved') {
                    throw new Error(
                        `Cannot resume run "${runId}": checkpoint is stale (unknown checkpoint status "${meta.status}" — expected pending/running/approved).`,
                    );
                }
                const staleness = checkpointStaleness(meta, {
                    ...(wbs !== undefined ? { taskWbs: wbs } : {}),
                    ...(meta.sourceCommit === '' ? {} : { sourceCommit: await resolveHead() }),
                    artifactExists: (p: string) => fs.exists(isAbsolute(p) ? p : join(workdir, p)) as boolean,
                });
                if (staleness.stale) {
                    throw new Error(`Cannot resume run "${runId}": checkpoint is stale (${staleness.reason}).`);
                }
            }
        }
    }
}
