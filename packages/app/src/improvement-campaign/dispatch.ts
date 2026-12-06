import { basename } from 'node:path';
import type { ImprovementCampaignDefinition } from '@gobing-ai/spur-config';
import {
    type DbAdapter,
    EvolutionProposalDao,
    type EvolutionProposalRow,
    ImprovementCampaignDao,
    type ImprovementCampaignExperimentRow,
    RunDao,
    type RunTraceRow,
} from '@gobing-ai/spur-domain';
import { NodeProcessExecutor, type ProcessExecutor } from '@gobing-ai/ts-runtime';
import { canonicalJson, sha256 } from '../workflow/improvement/contract';
import { splitLaunchCommand } from '../workflow/split-launch-command';
import { type CampaignMonitorRow, ImprovementCampaignMonitor } from './monitor';
import { type CampaignAdmissionInput, ImprovementCampaignError, type ImprovementCampaignService } from './service';

/**
 * Campaign child dispatch and interruption recovery (I67 R2/R3/R4, task 1540; design §5).
 *
 * One tick, in this order (design §5): reconcile every owned admission first, then admit at most
 * one new proposal. Launch happens only through the existing installed CLI
 * (`workflow run measured-improvement.yaml --run-id <reserved> --async --vars <frozen> --json`) as
 * argv — never a shell, never an in-process child state machine.
 *
 * The ownership invariant: a reserved child id is decided BEFORE dispatch, so a crash on either
 * side of the launch resolves to the SAME id. Nothing here invents a replacement id, refills a
 * budget or answers a child gate; uncertainty becomes `blocked` with the claim retained.
 */

/** The child workflow this campaign dispatches. */
export const CAMPAIGN_CHILD_WORKFLOW = 'measured-improvement.yaml';

/** Outcome vocabulary of one reconciliation pass over an owned admission. */
export type CampaignReconciliationKind =
    | 'absent-relaunchable'
    | 'launched'
    | 'monitoring'
    | 'paused'
    | 'interrupted'
    | 'blocked-identity'
    | 'cancel-requested';

/** One owned admission's reconciled disposition. */
export interface CampaignReconciliation {
    admissionId: string;
    childRunId: string;
    state: string;
    kind: CampaignReconciliationKind;
    detail: string;
}

/** Why a tick admitted nothing. `null` means it admitted (or none was eligible at all). */
export type CampaignSkipReason =
    | 'not-active'
    | 'expired'
    | 'stopping'
    | 'child-open'
    | 'no-candidate'
    | 'candidates-skipped';

/** The result of one bounded tick. */
export interface CampaignTickResult {
    operation: 'tick';
    activationId: string;
    status: string;
    expired: boolean;
    reconciliation: CampaignReconciliation[];
    admitted: { admissionId: string; proposalId: string; childRunId: string } | null;
    skipped: CampaignSkipReason | null;
    skippedDetail: string[];
    scanning: { limit: number; scanned: number; truncated: boolean };
    /** Owner-evidence projection of the remaining claims (task 1541); read-only, never spending. */
    monitoring: CampaignMonitorRow[];
}

/** Dispatcher dependencies; the executor is injectable so argv shape is provable without a spawn. */
export interface ImprovementCampaignDispatchOptions {
    cwd: string;
    getDb: () => Promise<DbAdapter>;
    now?: () => number;
    processExecutor?: ProcessExecutor;
    /**
     * Trusted installed CLI launch string (`spur`, or `<bun> apps/cli/src/index.ts` from source).
     * Split into argv here; candidate text is never part of it.
     */
    spurBin?: string;
    /** Deadline for the spawning process itself (the async child outlives it). */
    launchTimeoutMs?: number;
    /**
     * Request native cancellation of one child (the composition root passes
     * `WorkflowAppService.cancel`; the default flips the run row, which is what the CLI's own
     * `workflow cancel` does when it holds no pid).
     */
    cancelChild?: (childRunId: string) => Promise<void>;
}

/** Nested-run marker set by `spur workflow run` (apps/cli/src/commands/workflow/run.ts). */
const WORKFLOW_RUN_ACTIVE_ENV = 'SPUR_WORKFLOW_RUN_ACTIVE';

/** The frozen launch specification persisted with the admission before any spawn. */
interface FrozenLaunchSpec {
    schemaVersion: 1;
    activationId: string;
    admissionId: string;
    campaignKey: string;
    definitionHash: string;
    proposalId: string;
    targetPath: string;
    targetSurface: string;
    profileId?: string;
    contractPath?: string;
    bindings?: Record<string, unknown>;
    defaults?: Record<string, unknown>;
    reserved: { attempts: number; wallMs: number };
    child: { workflow: string; runId: string; executor: string };
}

/** Bounded selection, dispatch and recovery for one campaign activation. */
export class ImprovementCampaignDispatcher {
    private readonly now: () => number;
    private readonly processExecutor: ProcessExecutor;

    constructor(
        private readonly service: ImprovementCampaignService,
        private readonly options: ImprovementCampaignDispatchOptions,
    ) {
        this.now = options.now ?? (() => Date.now());
        this.processExecutor = options.processExecutor ?? new NodeProcessExecutor();
    }

    /**
     * One bounded tick: reconcile owned admissions, then admit at most one new proposal.
     *
     * Pause/stop/expiry never dispatch. `stopping` additionally requests native cancellation of an
     * owned nonterminal child and keeps the ownership row (cleanup-pending) until the native owner
     * reports terminal state — a `killed: false` result is reported, never silently dropped.
     */
    async tick(input: { activationId?: string }): Promise<CampaignTickResult> {
        const result = await this.tickOnce(input);
        // Monitoring is read-only and always runs — including after exhaustion/expiry, where it is
        // the only operation allowed (design §6: monitor-only ticks reconcile, never spend).
        const report = await new ImprovementCampaignMonitor({
            getDb: this.options.getDb,
            ...(this.options.now !== undefined ? { now: this.options.now } : {}),
        }).project({ activationId: result.activationId });
        result.monitoring = report.rows;
        return result;
    }

    private async tickOnce(input: { activationId?: string }): Promise<CampaignTickResult> {
        const activationId = (input.activationId ?? '').trim();
        if (activationId === '') {
            throw new ImprovementCampaignError('unknown-activation', 'an activationId is required');
        }
        const db = await this.options.getDb();
        const dao = new ImprovementCampaignDao(db);
        const campaign = await dao.findActivation(activationId);
        if (campaign === undefined) {
            throw new ImprovementCampaignError('unknown-activation', `no campaign activation ${activationId}`);
        }
        const definition = this.definitionOf(campaign.definition_json);
        const now = this.now();
        const open = await dao.listOpenExperiments(activationId);

        const reconciliation: CampaignReconciliation[] = [];
        const expired = campaign.expires_at <= now;
        const dispatchable = campaign.status === 'active' && !expired;
        for (const experiment of open) {
            const observed = await this.reconcile({ db, dao, experiment, activationStatus: campaign.status, now });
            if (observed.kind === 'absent-relaunchable' && dispatchable) {
                // Only the SAME reserved id may launch: the frozen spec is what makes that true.
                const spec = parseLaunchSpec(experiment.launch_spec_json);
                reconciliation.push(
                    spec === null
                        ? {
                              admissionId: experiment.id,
                              childRunId: experiment.child_run_id,
                              state: 'blocked',
                              kind: 'blocked-identity',
                              detail: 'launch specification is unreadable; no replacement id is created',
                          }
                        : await this.launch({
                              dao,
                              spec,
                              launchSpecJson: experiment.launch_spec_json,
                              now: this.now(),
                          }),
                );
                continue;
            }
            reconciliation.push(observed);
        }

        const result: CampaignTickResult = {
            operation: 'tick',
            activationId,
            status: campaign.status,
            expired,
            reconciliation,
            admitted: null,
            skipped: null,
            skippedDetail: [],
            scanning: { limit: definition.proposalFilter.candidateScanLimit, scanned: 0, truncated: false },
            monitoring: [],
        };

        if (campaign.status === 'stopping') {
            result.skipped = 'stopping';
            return result;
        }
        if (campaign.status !== 'active') {
            result.skipped = 'not-active';
            return result;
        }
        if (expired) {
            result.skipped = 'expired';
            return result;
        }
        // One nonterminal experiment per activation in v1: reconciliation above is the whole tick.
        const stillOpen = await dao.listOpenExperiments(activationId);
        if (stillOpen.length > 0) {
            result.skipped = 'child-open';
            return result;
        }

        // The child's whole declared wall bound must fit before expiry (design §4/§5).
        if (campaign.expires_at - now < definition.child.maxWallClockMs) {
            result.skipped = 'expired';
            result.skippedDetail = [
                `remaining lifetime ${campaign.expires_at - now}ms cannot fit the child's maxWallClockMs ${definition.child.maxWallClockMs}`,
            ];
            return result;
        }

        const selection = await this.select({ db, dao, definition, activationId, now });
        result.scanning = selection.scanning;
        result.skippedDetail = selection.skipped;
        if (selection.candidate === undefined) {
            result.skipped = selection.scanning.scanned > 0 ? 'candidates-skipped' : 'no-candidate';
            return result;
        }

        const ordinal = (await dao.listExperiments(activationId)).length + 1;
        const admissionId = `${activationId}-${ordinal}`;
        const childRunId = childRunIdFor(activationId, ordinal);
        const spec: FrozenLaunchSpec = {
            schemaVersion: 1,
            activationId,
            admissionId,
            campaignKey: definition.campaignKey,
            definitionHash: campaign.definition_hash,
            proposalId: selection.candidate.proposal.id,
            targetPath: selection.candidate.proposal.target_path,
            targetSurface: selection.candidate.proposal.target_surface,
            ...(selection.candidate.binding.profileId !== undefined
                ? { profileId: selection.candidate.binding.profileId }
                : {}),
            ...(selection.candidate.binding.contractPath !== undefined
                ? { contractPath: selection.candidate.binding.contractPath }
                : {}),
            ...(selection.candidate.binding.bindings !== undefined
                ? { bindings: selection.candidate.binding.bindings }
                : {}),
            ...(selection.candidate.binding.defaults !== undefined
                ? { defaults: selection.candidate.binding.defaults as Record<string, unknown> }
                : {}),
            reserved: { attempts: definition.child.maxAttempts, wallMs: definition.child.maxWallClockMs },
            child: { workflow: CAMPAIGN_CHILD_WORKFLOW, runId: childRunId, executor: definition.child.executor },
        };
        const launchSpecJson = canonicalJson(spec);

        const admitted = await this.service.admit({
            activationId,
            proposalId: spec.proposalId,
            targetPath: spec.targetPath,
            childRunId,
            ordinal,
            expectedRevision: campaign.revision,
            reservedAttempts: definition.child.maxAttempts,
            reservedWallMs: definition.child.maxWallClockMs,
            launchSpec: spec,
        } satisfies CampaignAdmissionInput);
        if (admitted.admitted !== true) {
            result.skipped = 'no-candidate';
            result.skippedDetail = [...result.skippedDetail, `admission refused: ${String(admitted.reason)}`];
            return result;
        }
        // A replay means another controller already reserved this deterministic id: it owns the
        // launch, so this tick reconciles instead of spawning a second child.
        if (admitted.replayed === true) {
            const existing = await dao.findExperiment(admissionId);
            if (existing !== undefined) {
                result.reconciliation.push(
                    await this.reconcile({
                        db,
                        dao,
                        experiment: existing,
                        activationStatus: campaign.status,
                        now: this.now(),
                    }),
                );
            }
            result.skipped = 'child-open';
            return result;
        }
        result.admitted = { admissionId, proposalId: spec.proposalId, childRunId };

        // Second guard: the reserved id may already exist natively (a fast peer controller), in
        // which case adopting it as monitoring is correct and a spawn would be a duplicate.
        const existingChild = await new RunDao(db).traceRowById(childRunId);
        if (existingChild !== undefined) {
            result.reconciliation.push(
                await this.reconcile({
                    db,
                    dao,
                    experiment: (await dao.findExperiment(admissionId)) as ImprovementCampaignExperimentRow,
                    activationStatus: campaign.status,
                    now: this.now(),
                }),
            );
            return result;
        }

        result.reconciliation.push(await this.launch({ dao, spec, launchSpecJson, now }));
        return result;
    }

    /**
     * Reconcile one owned admission against the native run record.
     *
     * Absent → only the SAME reserved id may launch. Present with a matching workflow identity →
     * monitoring (daemon/child state is the native owner's). Present with a different identity, a
     * missing receipt or an unreadable row → `blocked` with the claim retained.
     */
    private async reconcile(input: {
        db: DbAdapter;
        dao: ImprovementCampaignDao;
        experiment: ImprovementCampaignExperimentRow;
        activationStatus: string;
        now: number;
    }): Promise<CampaignReconciliation> {
        const { db, dao, experiment } = input;
        const child = await new RunDao(db).traceRowById(experiment.child_run_id);
        const spec = parseLaunchSpec(experiment.launch_spec_json);

        if (child === undefined) {
            if (input.activationStatus === 'stopping') {
                // No child to cancel: a `reserved` admission was never spawned, so absence settles it.
                // A `launching` one may be a peer's spawn still creating its run row — closing it
                // would orphan that child, so the guard refuses and the claim stays cleanup-pending.
                const closed = await dao.setExperimentState({
                    id: experiment.id,
                    state: 'closed',
                    from: ['reserved'],
                    now: input.now,
                });
                if (!closed) {
                    return {
                        admissionId: experiment.id,
                        childRunId: experiment.child_run_id,
                        state: experiment.state,
                        kind: 'cancel-requested',
                        detail: `stop observed while the admission is ${experiment.state} with no native run yet; the claim is retained until a later tick observes the child or its absence`,
                    };
                }
                return {
                    admissionId: experiment.id,
                    childRunId: experiment.child_run_id,
                    state: 'closed',
                    kind: 'cancel-requested',
                    detail: 'stop observed before launch; the reserved id was never created',
                };
            }
            return {
                admissionId: experiment.id,
                childRunId: experiment.child_run_id,
                state: experiment.state,
                kind: 'absent-relaunchable',
                detail: 'reserved child id has no native run; only this id may launch',
            };
        }

        const identity = childIdentity(child, spec);
        if (identity !== 'match') {
            await dao.setExperimentState({
                id: experiment.id,
                state: 'blocked',
                from: ['reserved', 'launching', 'running'],
                reconciliationJson: JSON.stringify({ reason: identity, childRunId: experiment.child_run_id }),
                now: input.now,
            });
            return {
                admissionId: experiment.id,
                childRunId: experiment.child_run_id,
                state: 'blocked',
                kind: 'blocked-identity',
                detail: identity,
            };
        }

        if (input.activationStatus === 'stopping') {
            // R4: request native cancellation, then keep the ownership row until the native owner
            // reports terminal state. Requested != observed, and a failure is reported, not hidden.
            let requested = 'cancellation requested through the native owner';
            try {
                await this.cancelChild(experiment.child_run_id);
            } catch (error) {
                requested = `cancellation request failed: ${error instanceof Error ? error.message : String(error)}`;
            }
            await dao.setExperimentState({
                id: experiment.id,
                state: 'interrupted',
                reconciliationJson: JSON.stringify({
                    cancelRequested: true,
                    childStatus: child.status,
                    detail: requested,
                }),
                now: input.now,
            });
            return {
                admissionId: experiment.id,
                childRunId: experiment.child_run_id,
                state: 'interrupted',
                kind: 'cancel-requested',
                detail: `${requested}; native child was ${child.status} and cleanup stays pending`,
            };
        }

        const native = nativeStateMark(child);
        if (native === 'paused') {
            await dao.setExperimentState({
                id: experiment.id,
                state: 'paused',
                reconciliationJson: JSON.stringify({ childStatus: child.status }),
                now: input.now,
            });
            return {
                admissionId: experiment.id,
                childRunId: experiment.child_run_id,
                state: 'paused',
                kind: 'paused',
                detail: `native child paused (${child.status}); a tick never answers its gate`,
            };
        }

        const state =
            experiment.state === 'reserved' || experiment.state === 'launching' ? 'running' : experiment.state;
        await dao.setExperimentState({
            id: experiment.id,
            state: state as ImprovementCampaignExperimentRow['state'] & ('running' | 'paused' | 'interrupted'),
            reconciliationJson: JSON.stringify({ childStatus: child.status }),
            now: input.now,
        });
        const interrupted = child.status === 'cancelled' || child.status === 'failed' || child.status === 'done';
        if (interrupted && experiment.state === 'running') {
            // Terminal child: outcome interpretation and claim settlement belong to monitoring.
            return {
                admissionId: experiment.id,
                childRunId: experiment.child_run_id,
                state: 'running',
                kind: 'interrupted',
                detail: `native child is ${child.status}; ownership retained for monitoring`,
            };
        }
        return {
            admissionId: experiment.id,
            childRunId: experiment.child_run_id,
            state,
            kind: 'monitoring',
            detail: `native child ${child.status}`,
        };
    }

    /** Dispatch the frozen spec as argv through the trusted CLI, then record the launch attempt. */
    private async launch(input: {
        dao: ImprovementCampaignDao;
        spec: FrozenLaunchSpec;
        launchSpecJson: string;
        now: number;
    }): Promise<CampaignReconciliation> {
        // The child receives the persisted admission's own binding: an I64 preparation request and
        // the I66 lineage binding. Nothing is inferred here, and the campaign adds no authority.
        const lineage = { proposalId: input.spec.proposalId };
        const preparation =
            input.spec.profileId !== undefined
                ? {
                      mode: 'profile' as const,
                      runId: input.spec.child.runId,
                      profileId: input.spec.profileId,
                      targetPaths: [input.spec.targetPath],
                      ...(input.spec.bindings !== undefined ? { bindings: input.spec.bindings } : {}),
                      ...(input.spec.defaults !== undefined ? { overrides: { defaults: input.spec.defaults } } : {}),
                      lineage,
                  }
                : {
                      mode: 'contract' as const,
                      runId: input.spec.child.runId,
                      contractPath: input.spec.contractPath ?? '',
                      lineage,
                  };
        const vars = {
            profileId: input.spec.profileId ?? '',
            contractPath: input.spec.contractPath ?? '',
            preparationRequest: JSON.stringify(preparation),
            executor: input.spec.child.executor,
            // `vars.executor` only picks the dispatch surface (host/fleet/subprocess); the child's
            // agent.run takes its agent from `vars.agent` (default `auto`), so the pinned executor
            // must land there too or auto-routing silently picks whatever agent is installed.
            ...(input.spec.child.executor !== 'fleet' ? { agent: input.spec.child.executor } : {}),
            // Provenance only: the campaign never lets the child widen its own scope.
            campaignAdmission: input.spec.admissionId,
            campaignActivation: input.spec.activationId,
        };
        const launch = splitLaunchCommand(this.options.spurBin ?? 'spur', 'improvement-campaign "spurBin"');
        if ('error' in launch) throw new ImprovementCampaignError('unattended-executor-required', launch.error);
        const argv = [
            ...launch.leadingArgs,
            'workflow',
            'run',
            CAMPAIGN_CHILD_WORKFLOW,
            '--run-id',
            input.spec.child.runId,
            '--async',
            '--vars',
            JSON.stringify(vars),
            '--json',
        ];
        await input.dao.setExperimentState({
            id: input.spec.admissionId,
            state: 'launching',
            launchSpecJson: input.launchSpecJson,
            launchSpecHash: sha256(input.launchSpecJson),
            now: input.now,
        });
        // The tick itself runs inside the improvement-campaign workflow, whose CLI marks the process
        // SPUR_WORKFLOW_RUN_ACTIVE=1 (nested-run refusal, task 0610 R4). The `--async` child is a
        // detached top-level run of a different workflow, so it must not inherit the marker or it
        // refuses to start; the child re-marks its own execution, so the guard still holds below it.
        // Blanked rather than removed: the executor merges the parent env (ts-runtime 0.9.1 `run`
        // does not honor envMode 'replace'), and the guard only refuses on '1'.
        const result = await this.processExecutor.run({
            command: launch.command,
            args: argv,
            cwd: this.options.cwd,
            env: { [WORKFLOW_RUN_ACTIVE_ENV]: '' },
            ...(this.options.launchTimeoutMs !== undefined ? { timeout: this.options.launchTimeoutMs } : {}),
        });
        if (result.exitCode !== 0) {
            // The reservation is never refunded: an unsuccessful spawn keeps the claim so recovery
            // can only re-launch the same id.
            await input.dao.setExperimentState({
                id: input.spec.admissionId,
                state: 'reserved',
                from: ['launching'],
                reconciliationJson: JSON.stringify({
                    launchExitCode: result.exitCode,
                    launchStderr: result.stderr.slice(0, 500),
                    // `--json` failures (e.g. an unconfirmed async registration) report on stdout.
                    launchStdout: result.stdout.slice(0, 500),
                }),
                now: this.now(),
            });
            return {
                admissionId: input.spec.admissionId,
                childRunId: input.spec.child.runId,
                state: 'reserved',
                kind: 'absent-relaunchable',
                detail: `launch exited ${String(result.exitCode)}; the reserved id is retained for a same-id retry`,
            };
        }
        return {
            admissionId: input.spec.admissionId,
            childRunId: input.spec.child.runId,
            state: 'launching',
            kind: 'launched',
            detail: 'async launch accepted; ownership is decided by the native run record, not by the spawn result',
        };
    }

    /**
     * Bounded candidate selection (design §5): queued, in-scope, unclaimed, uncooled proposals
     * inside the declared scan window, sorted `created_at` then `id`, with the truncation disclosed.
     */
    private async select(input: {
        db: DbAdapter;
        dao: ImprovementCampaignDao;
        definition: ImprovementCampaignDefinition;
        activationId: string;
        now: number;
    }): Promise<{
        candidate:
            | { proposal: EvolutionProposalRow; binding: ImprovementCampaignDefinition['bindingsByTarget'][string] }
            | undefined;
        scanning: { limit: number; scanned: number; truncated: boolean };
        skipped: string[];
    }> {
        const limit = input.definition.proposalFilter.candidateScanLimit;
        const allowlist = new Set(input.definition.targetAllowlist);
        const surfaces = new Set(input.definition.proposalFilter.targetSurfaces);
        const ids = input.definition.proposalFilter.proposalIds;
        const rows = await new EvolutionProposalDao(input.db).list({ statuses: ['queued'], limit: limit + 1 });
        const scanned = Math.min(rows.length, limit);
        const skipped: string[] = [];
        if (rows.length > limit) {
            skipped.push(`candidate window truncated at ${limit} of ${String(rows.length)} queued proposals`);
        }
        const ordered = [...rows]
            .sort((a, b) =>
                a.created_at === b.created_at ? a.id.localeCompare(b.id) : a.created_at.localeCompare(b.created_at),
            )
            .slice(0, limit);
        for (const proposal of ordered) {
            if (ids !== undefined && !ids.includes(proposal.id)) {
                skipped.push(`${proposal.id}: outside the proposalIds filter`);
                continue;
            }
            if (!surfaces.has(proposal.target_surface as never)) {
                skipped.push(`${proposal.id}: surface ${proposal.target_surface} not declared`);
                continue;
            }
            if (!allowlist.has(proposal.target_path)) {
                skipped.push(`${proposal.id}: target ${proposal.target_path} outside the allowlist`);
                continue;
            }
            if (proposal.cooldown_until !== null && Date.parse(proposal.cooldown_until) > input.now) {
                skipped.push(`${proposal.id}: cooling down until ${proposal.cooldown_until}`);
                continue;
            }
            if ((await input.dao.findExperimentByProposal(input.activationId, proposal.id)) !== undefined) {
                skipped.push(`${proposal.id}: already admitted in this activation`);
                continue;
            }
            if ((await input.dao.findOpenExperimentByProposal(proposal.id)) !== undefined) {
                skipped.push(`${proposal.id}: claimed by another activation`);
                continue;
            }
            const binding = input.definition.bindingsByTarget[proposal.target_path];
            if (binding === undefined) {
                skipped.push(`${proposal.id}: target ${proposal.target_path} has no preparation binding`);
                continue;
            }
            const qualified = await this.service.qualifyBinding(binding, input.definition, proposal.target_path);
            if (qualified !== null) {
                skipped.push(`${proposal.id}: needs input — ${qualified}`);
                continue;
            }
            return {
                candidate: { proposal, binding },
                scanning: { limit, scanned, truncated: rows.length > limit },
                skipped,
            };
        }
        return { candidate: undefined, scanning: { limit, scanned, truncated: rows.length > limit }, skipped };
    }

    /** Request cancellation through the native owner (never a replacement run or a watchdog). */
    private async cancelChild(childRunId: string): Promise<void> {
        if (this.options.cancelChild !== undefined) {
            await this.options.cancelChild(childRunId);
            return;
        }
        await new RunDao(await this.options.getDb()).cancelRun(childRunId);
    }

    private definitionOf(json: string): ImprovementCampaignDefinition {
        return this.service.parseDefinition(json);
    }
}

/**
 * The reserved child run id: deterministic from activation + ordinal, safe as a path segment and
 * free of any candidate-supplied text.
 */
export function childRunIdFor(activationId: string, ordinal: number): string {
    const safe = activationId.replace(/[^A-Za-z0-9._-]/g, '-').slice(-24);
    return `camp-${safe}-${ordinal}`;
}

/** Compare a native run row against the frozen launch spec's identity. */
function childIdentity(child: RunTraceRow, spec: FrozenLaunchSpec | null): 'match' | string {
    if (spec === null) return 'launch specification is unreadable; ownership cannot be proven';
    if (child.workflow_name !== null && child.workflow_name !== 'measured-improvement') {
        return `reserved id owns workflow ${child.workflow_name}, not measured-improvement`;
    }
    try {
        const metadata = JSON.parse(child.metadata_json) as { definitionSource?: { path?: string } };
        const path = metadata.definitionSource?.path;
        if (typeof path === 'string' && basename(path) !== spec.child.workflow) {
            return `reserved id was launched from ${basename(path)}, not ${spec.child.workflow}`;
        }
    } catch {
        return 'native run metadata is unreadable; ownership cannot be proven';
    }
    return 'match';
}

/** Native paused/terminal reading; a `pending`/`running` child is monitored, never relaunched. */
function nativeStateMark(child: RunTraceRow): 'paused' | 'other' {
    return child.status === 'paused' ? 'paused' : 'other';
}

function parseLaunchSpec(json: string): FrozenLaunchSpec | null {
    try {
        const parsed = JSON.parse(json) as FrozenLaunchSpec;
        return parsed.schemaVersion === 1 ? parsed : null;
    } catch {
        return null;
    }
}
