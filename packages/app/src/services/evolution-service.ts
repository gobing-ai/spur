/**
 * EvolutionService — RSI proposal ingestion, Self-Improvement Memory (SIM) and trial recording
 * (feature I622, task 1491).
 *
 * All business logic for the typed proposal queue lives here; the four `spur workflow` verbs are
 * thin Commander wrappers (ADR-021). Persistence is the 1490 DAOs over `.spur/spur.db`.
 *
 * Invariants:
 *  - a malformed payload writes zero rows (validate every item before any write);
 *  - the writes of one ingest are one all-or-nothing batch, so the partial unique index rejecting
 *    a concurrent duplicate leaves no partial ingest behind;
 *  - SIM suppression (`sim-cooldown` / `sim-repeat-negative`) is bypassed only by
 *    `overrideHypothesis: true` together with a hypothesis that differs from every prior negative
 *    one for that target.
 */

import { createHash } from 'node:crypto';
import {
    createId,
    type EvolutionNegativeTrial,
    type EvolutionPositiveTrial,
    type EvolutionProposalDao,
    type EvolutionProposalRow,
    type EvolutionProposalStatus,
    type EvolutionProposalTouch,
    type EvolutionTrialDao,
    type EvolutionTrialOutcome,
    type EvolutionTrialRow,
    NEGATIVE_TRIAL_OUTCOMES,
    type NewEvolutionProposal,
} from '@gobing-ai/spur-domain';
import { z } from 'zod';

/** Payload/schema rejection — the caller maps this to exit 1 with `VALIDATION_FAILED`. */
export class EvolutionValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'EvolutionValidationError';
    }
}

/** Unknown proposal id — the caller maps this to exit 1 with `NOT_FOUND`. */
export class EvolutionNotFoundError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'EvolutionNotFoundError';
    }
}

const SOURCES = [
    'history-anatomy',
    'workflow-profile',
    'rule-trace',
    'decision-reliability',
    'spur-doctor',
    'canary-rollback',
    // I624's cross-project aggregator (1491 R8).
    'cross-project-aggregator',
] as const;

const TARGET_SURFACES = ['rule', 'workflow', 'decision', 'skill', 'budget', 'code'] as const;

const STATUSES = ['queued', 'evaluating', 'promoted', 'pr-opened', 'rejected', 'reverted', 'suppressed'] as const;

/** One proposal as emitted by `history-anatomy` or `spur-doctor` (design §2.1). */
export const evolutionProposalInputSchema = z.object({
    source: z.enum(SOURCES),
    findingKey: z.string().trim().min(1),
    targetSurface: z.enum(TARGET_SURFACES),
    targetPath: z.string().trim().min(1),
    autonomyTier: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
    hypothesis: z.string().trim().min(1),
    /** Expected metric deltas — values stay loose so a future metric needs no schema change. */
    expectedDelta: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()])),
    evidenceRef: z.string().trim().min(1).nullish(),
    /** Opt out of SIM suppression, but only with a hypothesis the ledger has not failed already. */
    overrideHypothesis: z.boolean().optional(),
});

/** Validated proposal input. */
export type EvolutionProposalInput = z.infer<typeof evolutionProposalInputSchema>;

/** Why an item was not persisted. */
export type EvolutionSuppressionReason = 'sim-cooldown' | 'sim-repeat-negative';

/** Terminal review dispositions that may write a SIM trial (1621 R1/R2). */
export type ReviewTrialDisposition = 'rejected' | 'applied' | 'tasked' | 'linked';

/** One improvement-review writeback candidate (1621 R1/R2). */
export interface ReviewTrialInput {
    reviewId: string;
    actionKey: string;
    disposition: ReviewTrialDisposition;
    findingKey: string;
    targetPath: string;
    hypothesis: string;
    /** Effect evidence merged into the trial's `measured_delta_json` envelope. */
    effect?: Record<string, unknown>;
    runId?: string;
    /** Rejection cooldown hours; defaults to 336 (14 days). */
    cooldownHours?: number;
    now?: Date;
}

/** Result of {@link EvolutionService.recordReviewTrialOnce}. */
export interface ReviewTrialResult {
    /** `recorded` wrote a trial, `replayed` found the deterministic row, `skipped` learned nothing. */
    status: 'recorded' | 'replayed' | 'skipped';
    reason?: string;
    trial?: EvolutionTrialRow;
    proposal?: EvolutionProposalRow;
}

/** Deterministic trial id for one terminal review disposition — the replay key (1621 R1). */
export function reviewTrialId(reviewId: string, actionKey: string, disposition: string): string {
    const digest = createHash('sha256').update(`review|${reviewId}|${actionKey}|${disposition}`).digest('hex');
    return `evt_${digest.slice(0, 32)}`;
}

/** Result of {@link EvolutionService.ingestProposals}. */
export interface EvolutionIngestResult {
    inserted: EvolutionProposalRow[];
    updated: EvolutionProposalRow[];
    suppressed: { findingKey: string; targetPath: string; reason: EvolutionSuppressionReason }[];
}

/** One evidence-qualified measured outcome to record (I66 task 1538). */
export interface RecordMeasuredOutcomeInput {
    proposalId: string;
    experimentRunId: string;
    /** Deterministic trial id derived from the decision fingerprint — the idempotency key. */
    trialId: string;
    decision: 'promoted' | 'rejected';
    /** Canonical JSON stored on the trial; carries the I66 outcome envelope for recall. */
    measuredDeltaJson: string;
    /** Proposal state the evidence was produced against; a moved row is stale. */
    expectedStatus: string;
    expectedUpdatedAt: string;
    rootCause?: string;
    cooldownHours?: number;
    now?: Date;
}

/** What the atomic write did: a fresh record, or a replay of the original decision. */
export interface RecordMeasuredOutcomeResult {
    recorded: boolean;
    replayed: boolean;
    trial: EvolutionTrialRow;
    proposal: EvolutionProposalRow;
}

/** One active cooldown window, as the SIM read exposes it. */
export interface EvolutionCooldown {
    findingKey: string;
    targetPath: string;
    cooldownUntil: string;
}

/** Result of {@link EvolutionService.lookupMemory} (1491 R4, positive recall in task 1509). */
export interface EvolutionMemoryResult {
    /** Prior promoted / PR-opened trials — what already worked for this target. */
    positiveTrials: EvolutionPositiveTrial[];
    negativeTrials: EvolutionNegativeTrial[];
    cooldowns: EvolutionCooldown[];
    /** Meaningful only when both `findingKey` and `targetPath` were supplied. */
    cooldownActive: boolean;
    cooldownUntil: string | null;
}

/** Input for {@link EvolutionService.recordTrial} (1491 R6). */
export interface RecordEvolutionTrialInput {
    proposalId: string;
    outcome: EvolutionTrialOutcome;
    /** Optional lifecycle override for probation: a Tier-1 trial stays evaluating until settlement. */
    proposalStatus?: EvolutionProposalStatus;
    measuredDelta: Record<string, unknown>;
    rootCause?: string;
    cooldownHours?: number;
    runId?: string;
    now?: Date;
}

/** Persisted trial plus the proposal state the same write produced. */
export interface RecordEvolutionTrialResult {
    trial: EvolutionTrialRow;
    proposal: EvolutionProposalRow;
}

/** Persistence seams the service needs — the two 1490 DAOs, injected so tests own the DB. */
export interface EvolutionServiceDeps {
    proposals: EvolutionProposalDao;
    trials: EvolutionTrialDao;
}

/** Hypothesis identity for SIM: trimmed, whitespace-collapsed, case-folded (design §2.1 amendment). */
export function normalizeHypothesis(hypothesis: string): string {
    return hypothesis.trim().replace(/\s+/g, ' ').toLowerCase();
}

function iso(now: Date): string {
    return now.toISOString();
}

function toRow(input: NewEvolutionProposal): EvolutionProposalRow {
    return {
        id: input.id,
        source: input.source,
        finding_key: input.finding_key,
        target_surface: input.target_surface,
        target_path: input.target_path,
        autonomy_tier: input.autonomy_tier,
        hypothesis: input.hypothesis,
        expected_delta_json: input.expected_delta_json,
        status: input.status,
        cooldown_until: input.cooldown_until ?? null,
        evidence_ref: input.evidence_ref ?? null,
        created_at: input.created_at,
        updated_at: input.updated_at,
    };
}

/**
 * The RSI proposal-queue service: fail-closed ingestion, SIM suppression and lookup, and atomic
 * trial recording over the 1490 DAOs. The four `spur workflow` verbs are thin wrappers over this.
 */
export class EvolutionService {
    constructor(private readonly deps: EvolutionServiceDeps) {}

    /** List the queue, newest `updatedAt` first. */
    async listProposals(query: {
        statuses?: readonly EvolutionProposalStatus[];
        targetPath?: string;
        limit?: number;
    }): Promise<EvolutionProposalRow[]> {
        return this.deps.proposals.list(query);
    }

    /**
     * SIM read (1491 R4, positive recall in task 1509). With no keys it lists every active cooldown
     * and the newest positive and negative trials; `cooldownActive` / `cooldownUntil` are only
     * meaningful for a keyed lookup. Positive trials are recall only — they never suppress.
     */
    async lookupMemory(query: {
        findingKey?: string;
        targetPath?: string;
        now?: Date;
        limit?: number;
    }): Promise<EvolutionMemoryResult> {
        const nowIso = iso(query.now ?? new Date());
        const limit = query.limit ?? 200;
        const filters = {
            ...(query.findingKey !== undefined ? { findingKey: query.findingKey } : {}),
            ...(query.targetPath !== undefined ? { targetPath: query.targetPath } : {}),
            limit,
        };
        const [positiveTrials, negativeTrials] = await Promise.all([
            this.deps.trials.listPositive(filters),
            this.deps.trials.listNegative(filters),
        ]);
        const proposals = await this.deps.proposals.list({
            ...(query.targetPath !== undefined ? { targetPath: query.targetPath } : {}),
            limit: 1000,
        });
        const cooldowns: EvolutionCooldown[] = proposals
            .filter((row) => row.cooldown_until !== null && row.cooldown_until > nowIso)
            .map((row) => ({
                findingKey: row.finding_key,
                targetPath: row.target_path,
                cooldownUntil: row.cooldown_until as string,
            }))
            .slice(0, limit);

        const keyed = query.findingKey !== undefined && query.targetPath !== undefined;
        const match = keyed
            ? cooldowns.find((entry) => entry.findingKey === query.findingKey && entry.targetPath === query.targetPath)
            : undefined;
        return {
            positiveTrials,
            negativeTrials,
            cooldowns,
            cooldownActive: match !== undefined,
            cooldownUntil: match?.cooldownUntil ?? null,
        };
    }

    /**
     * Record ONE evidence-qualified measured outcome atomically and idempotently (I66 task 1538).
     *
     * The caller validates the evidence (`workflow/improvement/outcome.ts`); this method owns the
     * database invariants only:
     * - the trial id is deterministic, so a retry with the same decision replays the original row
     *   without touching proposal status or cooldown;
     * - a different measured decision already recorded for this proposal is a conflict, not a
     *   newer truth, and writes nothing;
     * - a proposal whose status/updatedAt moved since the evidence was produced is stale, and writes
     *   nothing;
     * - the trial insert and the proposal status/cooldown move in ONE batch (`recordWithStatus`).
     */
    async recordMeasuredOutcome(input: RecordMeasuredOutcomeInput): Promise<RecordMeasuredOutcomeResult> {
        const proposal = await this.deps.proposals.findById(input.proposalId);
        if (proposal === null) throw new EvolutionNotFoundError(`proposal ${input.proposalId} not found`);

        const existing = await this.deps.trials.findById(input.trialId);
        if (existing !== null) {
            // Replay: one original decision, never a cooldown extension or a status overwrite.
            return { recorded: false, replayed: true, trial: existing, proposal };
        }

        const prior = await this.deps.trials.listForProposal(proposal.id);
        const priorDecision = prior.find((row) => row.measured_delta_json.includes('"i66Outcome"'));
        if (priorDecision !== undefined) {
            throw new EvolutionValidationError(
                `proposal ${proposal.id} already has a recorded measured outcome (${priorDecision.id}); conflicting decision refused`,
            );
        }
        if (proposal.status !== input.expectedStatus || proposal.updated_at !== input.expectedUpdatedAt) {
            throw new EvolutionValidationError(
                `proposal ${proposal.id} moved since the evidence was produced (${input.expectedStatus}@${input.expectedUpdatedAt} -> ${proposal.status}@${proposal.updated_at}); stale evidence refused`,
            );
        }

        const now = input.now ?? new Date();
        const nowIso = iso(now);
        const status: EvolutionProposalStatus = input.decision === 'promoted' ? 'promoted' : 'rejected';
        const cooldownUntil =
            input.cooldownHours === undefined
                ? null
                : new Date(now.getTime() + input.cooldownHours * 3_600_000).toISOString();
        // The reads above are advisory; the guarded batch is the authority. A concurrent recorder of
        // the same decision loses on the primary key (or on the moved snapshot) and replays the winner.
        const replayWinner = async (): Promise<RecordMeasuredOutcomeResult | null> => {
            const winner = await this.deps.trials.findById(input.trialId);
            if (winner === null) return null;
            const current = (await this.deps.proposals.findById(proposal.id)) ?? proposal;
            return { recorded: false, replayed: true, trial: winner, proposal: current };
        };
        let trial: EvolutionTrialRow;
        try {
            trial = await this.deps.trials.recordOnceWithStatus(
                {
                    trial: {
                        id: input.trialId,
                        proposal_id: proposal.id,
                        run_id: input.experimentRunId,
                        measured_delta_json: input.measuredDeltaJson,
                        outcome: input.decision === 'promoted' ? 'promoted' : 'rejected',
                        negative_root_cause: input.decision === 'promoted' ? null : (input.rootCause ?? null),
                        created_at: nowIso,
                    },
                    proposalId: proposal.id,
                    status,
                    cooldown_until: cooldownUntil,
                    updated_at: nowIso,
                },
                { status: input.expectedStatus, updated_at: input.expectedUpdatedAt },
            );
        } catch (error) {
            const replay = await replayWinner();
            if (replay !== null) return replay;
            const live = await this.deps.proposals.findById(proposal.id);
            if (live === null || live.status !== input.expectedStatus || live.updated_at !== input.expectedUpdatedAt) {
                throw new EvolutionValidationError(
                    `proposal ${proposal.id} moved before the outcome write landed; stale evidence refused`,
                );
            }
            throw error;
        }
        return {
            recorded: true,
            replayed: false,
            trial,
            proposal: { ...proposal, status, cooldown_until: cooldownUntil, updated_at: nowIso },
        };
    }

    /**
     * Validate, SIM-check, dedupe and persist a batch of proposals (1491 R5/R6).
     *
     * Every item is validated first, so one bad item writes nothing. Valid items are decided from
     * reads and then applied as one batch: a concurrent duplicate trips the partial unique index and
     * fails the whole ingest instead of half-writing it.
     */
    async ingestProposals(items: readonly unknown[], options: { now?: Date } = {}): Promise<EvolutionIngestResult> {
        const parsed = items.map((item, index) => {
            const result = evolutionProposalInputSchema.safeParse(item);
            if (!result.success) {
                const issue = result.error.issues[0];
                const field = issue?.path.join('.') ?? '(root)';
                throw new EvolutionValidationError(
                    `proposal ${index}: ${field} — ${issue?.message ?? 'invalid proposal'}`,
                );
            }
            return result.data;
        });

        const now = options.now ?? new Date();
        const nowIso = iso(now);
        const result: EvolutionIngestResult = { inserted: [], updated: [], suppressed: [] };
        const inserts: NewEvolutionProposal[] = [];
        const touches: EvolutionProposalTouch[] = [];

        for (const input of parsed) {
            const suppressed = await this.suppressionReason(input, now);
            if (suppressed !== null) {
                result.suppressed.push({
                    findingKey: input.findingKey,
                    targetPath: input.targetPath,
                    reason: suppressed,
                });
                continue;
            }

            const evidenceRef = input.evidenceRef ?? null;
            const active = await this.deps.proposals.findActive(input.findingKey, input.targetPath);
            if (active !== null) {
                touches.push({ id: active.id, evidence_ref: evidenceRef, updated_at: nowIso });
                result.updated.push({ ...active, evidence_ref: evidenceRef, updated_at: nowIso });
                continue;
            }

            const row: NewEvolutionProposal = {
                id: createId('evp'),
                source: input.source,
                finding_key: input.findingKey,
                target_surface: input.targetSurface,
                target_path: input.targetPath,
                autonomy_tier: input.autonomyTier,
                hypothesis: input.hypothesis,
                expected_delta_json: JSON.stringify(input.expectedDelta),
                status: 'queued',
                evidence_ref: evidenceRef,
                created_at: nowIso,
                updated_at: nowIso,
            };
            inserts.push(row);
            result.inserted.push(toRow(row));
        }

        await this.deps.proposals.applyIngest({ inserts, touches });
        return result;
    }

    /**
     * SIM suppression for one item: an active cooldown, or a hypothesis this target already failed.
     * `overrideHypothesis: true` clears either, but only for a hypothesis no negative trial carries.
     */
    private async suppressionReason(
        input: EvolutionProposalInput,
        now: Date,
    ): Promise<EvolutionSuppressionReason | null> {
        const negative = await this.deps.trials.listNegative({
            findingKey: input.findingKey,
            targetPath: input.targetPath,
        });
        const priorHypotheses = new Set(negative.map((trial) => normalizeHypothesis(trial.hypothesis)));
        const overrides =
            input.overrideHypothesis === true && !priorHypotheses.has(normalizeHypothesis(input.hypothesis));

        const memory = await this.lookupMemory({
            findingKey: input.findingKey,
            targetPath: input.targetPath,
            now,
        });
        if (memory.cooldownActive && !overrides) return 'sim-cooldown';
        if (priorHypotheses.has(normalizeHypothesis(input.hypothesis)) && !overrides) return 'sim-repeat-negative';
        return null;
    }

    /**
     * Receipt-first review writeback (1621 R1/R2): exactly one trial per review action + terminal
     * disposition, learning only against the exact active proposal (same key, target path and
     * normalized hypothesis). The deterministic trial id is the replay guard, so a repeated stage
     * or a finalize replay never duplicates a trial or extends a cooldown.
     */
    async recordReviewTrialOnce(input: ReviewTrialInput): Promise<ReviewTrialResult> {
        const trialId = reviewTrialId(input.reviewId, input.actionKey, input.disposition);
        const existing = await this.deps.trials.findById(trialId);
        if (existing !== null) return { status: 'replayed', trial: existing };

        const now = input.now ?? new Date();
        const nowIso = iso(now);
        const outcome: EvolutionTrialOutcome =
            input.disposition === 'rejected' ? 'rejected' : input.disposition === 'applied' ? 'promoted' : 'evaluating';
        const status: EvolutionProposalStatus =
            outcome === 'evaluating' ? 'evaluating' : outcome === 'promoted' ? 'promoted' : 'rejected';
        const rootCause =
            input.disposition === 'rejected'
                ? String(input.effect?.reason ?? '').trim() || `operator rejected review action ${input.actionKey}`
                : null;
        const measuredDeltaJson = JSON.stringify({
            kind: 'review-effect-v1',
            reviewId: input.reviewId,
            actionKey: input.actionKey,
            disposition: input.disposition,
            effectiveAt: nowIso,
            ...(input.effect ?? {}),
        });

        // A harmless concurrent evidence touch moves only `updated_at`; retry once against the
        // fresh row instead of refusing a matching active proposal.
        for (let attempt = 0; attempt < 2; attempt += 1) {
            const proposal = await this.deps.proposals.findActive(input.findingKey, input.targetPath);
            if (proposal === null) return { status: 'skipped', reason: 'no-active-proposal' };
            if (normalizeHypothesis(proposal.hypothesis) !== normalizeHypothesis(input.hypothesis)) {
                return { status: 'skipped', reason: 'hypothesis-mismatch' };
            }
            const cooldownUntil =
                input.disposition === 'rejected'
                    ? new Date(now.getTime() + (input.cooldownHours ?? 336) * 3_600_000).toISOString()
                    : proposal.cooldown_until;
            try {
                const trial = await this.deps.trials.recordOnceWithStatus(
                    {
                        trial: {
                            id: trialId,
                            proposal_id: proposal.id,
                            run_id: input.runId ?? null,
                            measured_delta_json: measuredDeltaJson,
                            outcome,
                            negative_root_cause: rootCause,
                            created_at: nowIso,
                        },
                        proposalId: proposal.id,
                        status,
                        cooldown_until: cooldownUntil,
                        updated_at: nowIso,
                    },
                    { status: proposal.status, updated_at: proposal.updated_at },
                );
                return {
                    status: 'recorded',
                    trial,
                    proposal: { ...proposal, status, cooldown_until: cooldownUntil, updated_at: nowIso },
                };
            } catch {
                const winner = await this.deps.trials.findById(trialId);
                if (winner !== null) return { status: 'replayed', trial: winner };
                const live = await this.deps.proposals.findById(proposal.id);
                if (live === null) return { status: 'skipped', reason: 'proposal-missing' };
                const touched =
                    live.updated_at !== proposal.updated_at &&
                    live.status === proposal.status &&
                    normalizeHypothesis(live.hypothesis) === normalizeHypothesis(input.hypothesis);
                if (touched && attempt === 0) continue;
                return {
                    status: 'skipped',
                    reason: live.status !== proposal.status ? 'proposal-moved' : 'write-failed',
                };
            }
        }
        return { status: 'skipped', reason: 'write-failed' };
    }

    /** Record one trial and move its proposal's status/cooldown in the same write (1491 R6). */
    async recordTrial(input: RecordEvolutionTrialInput): Promise<RecordEvolutionTrialResult> {
        const proposal = await this.deps.proposals.findById(input.proposalId);
        if (proposal === null) {
            throw new EvolutionNotFoundError(`proposal ${input.proposalId} not found`);
        }
        const rootCause = input.rootCause?.trim() ?? '';
        if (NEGATIVE_TRIAL_OUTCOMES.includes(input.outcome) && rootCause === '') {
            throw new EvolutionValidationError(`outcome ${input.outcome} requires --root-cause`);
        }
        if (input.cooldownHours !== undefined && !(input.cooldownHours >= 0)) {
            throw new EvolutionValidationError('--cooldown-hours must be a non-negative number');
        }

        const now = input.now ?? new Date();
        const nowIso = iso(now);
        // `error` sends the proposal back to the queue: nothing was learned about the mutation.
        const status: EvolutionProposalStatus =
            input.proposalStatus ?? (input.outcome === 'error' ? 'queued' : input.outcome);
        const cooldownUntil =
            input.cooldownHours === undefined
                ? null
                : new Date(now.getTime() + input.cooldownHours * 3_600_000).toISOString();

        const trial = await this.deps.trials.recordWithStatus({
            trial: {
                id: createId('evt'),
                proposal_id: proposal.id,
                run_id: input.runId ?? null,
                measured_delta_json: JSON.stringify(input.measuredDelta),
                outcome: input.outcome,
                negative_root_cause: rootCause === '' ? null : rootCause,
                created_at: nowIso,
            },
            proposalId: proposal.id,
            status,
            cooldown_until: cooldownUntil,
            updated_at: nowIso,
        });
        return {
            trial,
            proposal: { ...proposal, status, cooldown_until: cooldownUntil, updated_at: nowIso },
        };
    }
}

/** The status vocabulary, re-exported so the CLI validates `--status` without a second list. */
export const EVOLUTION_PROPOSAL_STATUSES = STATUSES;
/** The outcome vocabulary, for `trial-record --outcome`. */
export const EVOLUTION_TRIAL_OUTCOMES = ['promoted', 'pr-opened', 'rejected', 'reverted', 'error'] as const;
