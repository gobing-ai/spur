/**
 * Proposal binding and qualified SIM recall (feature I66, task 1537; design
 * docs/design/measured-improvement-lineage.md §4).
 *
 * Pure module: proposal row + memory rows + the resolved experiment's measurement context in, a
 * sealed lineage snapshot out. It reads nothing, writes nothing and opens no database — the workflow
 * action owns those effects and passes the already-read rows here. That split is what keeps the pure
 * resolver pure while still letting preparation freeze the recall it consumed.
 *
 * What this module refuses (never silently normalizes):
 * - a proposal that is unknown, terminal, suppressed, cooled down, or about a different surface/path;
 * - a measurement context that is missing labels, conflicts with the resolved contract, or cannot be
 *   compared with a recalled outcome.
 *
 * What it deliberately does NOT do: transition proposal status, write trials, widen the target set,
 * replace the evaluator, or rank incompatible history against current numeric scores.
 */
import {
    canonicalJson,
    IMPROVEMENT_ENGINE_LIMITS,
    type ImprovementMetric,
    type NormalizedMeasuredImprovementContract,
    sha256,
} from './contract';

/** Recalled-history rows arrive in the shapes `EvolutionService.lookupMemory` returns. */
export interface EvolutionMemoryRowShape {
    id: string;
    proposal_id: string;
    finding_key: string;
    target_path: string;
    hypothesis: string;
    measured_delta_json: string;
    outcome: string;
    created_at: string;
}

/** The proposal fields a binding freezes; deliberately a subset of the row (no live status claims). */
export interface ImprovementBoundProposal {
    id: string;
    findingKey: string;
    targetSurface: string;
    targetPath: string;
    hypothesis: string;
    autonomyTier: string;
    status: string;
    updatedAt: string;
}

/** Measurement context v1: everything that must match before two outcomes are comparable. */
export interface ImprovementMeasurementContext {
    schemaVersion: 1;
    metric: string;
    direction: ImprovementMetric;
    unit: string;
    aggregation: string;
    /** Present for a profile experiment; absent for an explicit contract (marker instead). */
    profile?: { id: string; version: number };
    contract?: 'explicit';
    /** Evaluator identity: the adapter asset plus any declared bridge identity. */
    evaluatorIdentity: string;
    /** Tuning/final/settings identities — never candidate or source code hashes. */
    inputs: Array<{ path: string; hash: string }>;
    settings?: Record<string, unknown>;
    runtime?: { runtime: string; identity: string | null };
}

/** One recalled row, classified against the bound experiment. Deltas are never mixed across buckets. */
export interface ImprovementRecalledOutcome {
    category: 'compatible' | 'advisory' | 'invalid-context';
    sign: 'positive' | 'negative';
    proposalId: string;
    outcome: string;
    /** Present only for `compatible` rows: the recalled delta as stored. */
    measuredDelta?: unknown;
    reason?: string;
}

/** Frozen recall snapshot; sealed into the run so resume never re-reads live history. */
export interface ImprovementLineageSnapshot {
    schemaVersion: 1;
    proposal: ImprovementBoundProposal;
    measurementContext: ImprovementMeasurementContext;
    /** Canonical hash of the comparison context (candidate code hashes excluded by construction). */
    comparisonKey: string;
    recall: {
        findingKey: string;
        targetPath: string;
        limit: number;
        /** True when the lookup returned fewer rows than the limit: an empty set is still not proof. */
        bounded: boolean;
        compatible: ImprovementRecalledOutcome[];
        advisory: ImprovementRecalledOutcome[];
        invalidContext: ImprovementRecalledOutcome[];
    };
}

/** Typed binding outcome; callers map `status` to a preparation result, never to a crash. */
export interface ImprovementLineageBinding {
    status: 'ready' | 'needs-input' | 'invalid';
    reasonCode:
        | 'ready'
        | 'missing-proposal'
        | 'missing-measurement-context'
        | 'unknown-proposal'
        | 'proposal-not-bindable'
        | 'proposal-target-mismatch'
        | 'proposal-cooled-down'
        | 'invalid-measurement-context'
        | 'measurement-context-conflict';
    warnings: string[];
    snapshot?: ImprovementLineageSnapshot;
}

/** The declared evidence envelope a compatible trial must carry (I66 envelope v1). */
export interface ImprovementOutcomeEnvelopeV1 {
    schemaVersion: 1;
    comparisonKey: string;
    metric: string;
    unit: string;
    /** Present only when the outcome was verified as adopted (not merely opened as a PR). */
    verifiedAdoption?: boolean;
}

/** Recall limits frozen by the design: 200 rows per sign. */
export const IMPROVEMENT_RECALL_LIMIT = 200;

function failure(code: ImprovementLineageBinding['reasonCode'], message: string): ImprovementLineageBinding {
    const status = code === 'missing-proposal' || code === 'missing-measurement-context' ? 'needs-input' : 'invalid';
    return { status, reasonCode: code, warnings: [message] };
}

/**
 * Canonical comparison key: the measurement context without candidate/source code hashes.
 *
 * Two experiments are comparable only when this key matches, so a recalled delta can never be
 * ranked against a different metric, unit, evaluator or case set.
 */
export function measurementContextKey(context: ImprovementMeasurementContext): string {
    const projected = {
        schemaVersion: context.schemaVersion,
        metric: context.metric,
        direction: context.direction,
        unit: context.unit,
        aggregation: context.aggregation,
        ...(context.profile === undefined ? {} : { profile: context.profile }),
        ...(context.contract === undefined ? {} : { contract: context.contract }),
        evaluatorIdentity: context.evaluatorIdentity,
        inputs: [...context.inputs].sort((left, right) =>
            left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
        ),
        ...(context.settings === undefined ? {} : { settings: context.settings }),
        ...(context.runtime === undefined ? {} : { runtime: context.runtime }),
    };
    return sha256(canonicalJson(projected));
}

/** Validate the operator-declared context and reject conflicts with the resolved experiment. */
export function validateMeasurementContext(
    declared: unknown,
    resolved: {
        metric: ImprovementMetric;
        unit: string;
        aggregation: string;
        contract: NormalizedMeasuredImprovementContract;
    },
): { status: 'ready'; context: ImprovementMeasurementContext } | { status: 'invalid'; warnings: string[] } {
    if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) {
        return { status: 'invalid', warnings: ['measurementContext must be an object with schemaVersion 1'] };
    }
    const record = declared as Record<string, unknown>;
    if (record.schemaVersion !== 1) {
        return { status: 'invalid', warnings: ['measurementContext.schemaVersion must be 1'] };
    }
    const required = ['metric', 'direction', 'unit', 'aggregation', 'evaluatorIdentity'];
    const missing = required.filter((key) => typeof record[key] !== 'string' || (record[key] as string).trim() === '');
    if (missing.length > 0) {
        return {
            status: 'invalid',
            warnings: [`measurementContext is missing labels: ${missing.join(', ')} (declare them, never infer them)`],
        };
    }
    if (record.direction !== 'maximize' && record.direction !== 'minimize') {
        return { status: 'invalid', warnings: ['measurementContext.direction must be maximize or minimize'] };
    }
    const inputs = record.inputs;
    if (
        !Array.isArray(inputs) ||
        inputs.length === 0 ||
        !inputs.every(
            (item) =>
                item !== null &&
                typeof item === 'object' &&
                typeof (item as { path?: unknown }).path === 'string' &&
                typeof (item as { hash?: unknown }).hash === 'string',
        )
    ) {
        return {
            status: 'invalid',
            warnings: ['measurementContext.inputs must list tuning/final identities as {path,hash}'],
        };
    }
    const profile = record.profile;
    const contract = record.contract;
    if (profile === undefined && contract !== 'explicit') {
        return {
            status: 'invalid',
            warnings: ['measurementContext must name the profile{id,version} or mark contract:"explicit"'],
        };
    }
    let normalizedProfile: { id: string; version: number } | undefined;
    if (profile !== undefined) {
        if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) {
            return { status: 'invalid', warnings: ['measurementContext.profile must be an object {id,version}'] };
        }
        const p = profile as { id?: unknown; version?: unknown };
        if (
            typeof p.id !== 'string' ||
            p.id.trim() === '' ||
            typeof p.version !== 'number' ||
            !Number.isFinite(p.version)
        ) {
            return {
                status: 'invalid',
                warnings: ['measurementContext.profile must carry a non-empty string id and finite numeric version'],
            };
        }
        normalizedProfile = { id: p.id, version: p.version };
    }
    let normalizedRuntime: { runtime: string; identity: string | null } | undefined;
    if (record.runtime !== undefined) {
        if (record.runtime === null || typeof record.runtime !== 'object' || Array.isArray(record.runtime)) {
            return { status: 'invalid', warnings: ['measurementContext.runtime must be an object'] };
        }
        const rt = record.runtime as { runtime?: unknown; identity?: unknown };
        normalizedRuntime = {
            runtime: typeof rt.runtime === 'string' ? rt.runtime : '',
            identity: rt.identity === undefined || rt.identity === null ? null : String(rt.identity),
        };
    }
    // The context cannot override the resolved experiment: a conflicting label is invalid, not a merge.
    if (record.unit !== resolved.unit || record.aggregation !== resolved.aggregation) {
        return {
            status: 'invalid',
            warnings: [
                `measurementContext.unit/aggregation (${String(record.unit)}/${String(record.aggregation)}) conflict with the resolved ${resolved.unit}/${resolved.aggregation}`,
            ],
        };
    }
    if (record.direction !== resolved.metric) {
        return {
            status: 'invalid',
            warnings: [
                `measurementContext.direction ${String(record.direction)} conflicts with the resolved ${resolved.metric}`,
            ],
        };
    }
    return {
        status: 'ready',
        context: {
            schemaVersion: 1,
            metric: String(record.metric),
            direction: record.direction,
            unit: String(record.unit),
            aggregation: String(record.aggregation),
            ...(normalizedProfile === undefined ? { contract: 'explicit' as const } : { profile: normalizedProfile }),
            evaluatorIdentity: String(record.evaluatorIdentity),
            inputs: (inputs as Array<{ path: string; hash: string }>).map((item) => ({
                path: item.path,
                hash: item.hash,
            })),
            ...(record.settings === undefined ? {} : { settings: record.settings as Record<string, unknown> }),
            ...(normalizedRuntime === undefined ? {} : { runtime: normalizedRuntime }),
        },
    };
}

/** A proposal's target may be one declared target, or a directory containing the whole set. */
function proposalTargetsExperiment(proposalPath: string, targets: readonly string[]): boolean {
    if (targets.includes(proposalPath)) return true;
    const prefix = proposalPath.endsWith('/') ? proposalPath : `${proposalPath}/`;
    return targets.length > 0 && targets.every((target) => target.startsWith(prefix));
}

/** Filesystem-safe hash of the frozen snapshot, for the resolution identity. */
export function lineageSnapshotHash(snapshot: ImprovementLineageSnapshot): string {
    return sha256(canonicalJson(snapshot));
}

/** Classify one recalled row; compatible requires the full envelope AND an equal comparison key. */
function classifyRecalledRow(
    row: EvolutionMemoryRowShape,
    sign: 'positive' | 'negative',
    comparisonKey: string,
    metric: string,
    unit: string,
): ImprovementRecalledOutcome {
    let envelope: Partial<ImprovementOutcomeEnvelopeV1> | undefined;
    let delta: unknown;
    try {
        const parsed = JSON.parse(row.measured_delta_json) as unknown;
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const record = parsed as Record<string, unknown>;
            delta = record.delta ?? record.measuredDelta ?? parsed;
            if (record.schemaVersion === 1) {
                envelope = {
                    schemaVersion: 1,
                    comparisonKey: String(record.comparisonKey ?? ''),
                    metric: String(record.metric ?? ''),
                    unit: String(record.unit ?? ''),
                    verifiedAdoption: record.verifiedAdoption === true,
                };
            }
        }
    } catch {
        return {
            category: 'advisory',
            sign,
            proposalId: row.proposal_id,
            outcome: row.outcome,
            reason: 'measured delta is not readable JSON: legacy or malformed row, advisory only',
        };
    }
    if (envelope === undefined) {
        return {
            category: 'advisory',
            sign,
            proposalId: row.proposal_id,
            outcome: row.outcome,
            reason: 'no I66 envelope v1: legacy history, visible but never comparable',
        };
    }
    if (envelope.comparisonKey !== comparisonKey || envelope.metric !== metric || envelope.unit !== unit) {
        return {
            category: 'invalid-context',
            sign,
            proposalId: row.proposal_id,
            outcome: row.outcome,
            reason: 'envelope v1 names a different comparison context; not comparable with this experiment',
        };
    }
    if (sign === 'positive' && envelope.verifiedAdoption !== true) {
        return {
            category: 'advisory',
            sign,
            proposalId: row.proposal_id,
            outcome: row.outcome,
            reason: 'prior success without verified-adoption evidence (pr-opened is recall, not adopted proof)',
        };
    }
    return { category: 'compatible', sign, proposalId: row.proposal_id, outcome: row.outcome, measuredDelta: delta };
}

/** Inputs the action reads (proposal + memory) — injected so this module stays effect-free. */
export interface ImprovementLineageInputs {
    proposal: {
        id: string;
        findingKey: string;
        targetSurface: string;
        targetPath: string;
        hypothesis: string;
        autonomyTier: string;
        status: string;
        updatedAt: string;
        cooldownUntil?: string | null;
    } | null;
    positiveTrials: EvolutionMemoryRowShape[];
    negativeTrials: EvolutionMemoryRowShape[];
    cooldownActive: boolean;
    now?: string;
}

/**
 * Bind a validated proposal and freeze the bounded recall it justifies.
 *
 * Refusals are all pre-write: a refused binding leaves the proposal, the trial ledger and the run
 * directory untouched.
 */
export function bindImprovementLineage(input: {
    proposalId: string | undefined;
    measurementContext: unknown;
    targets: readonly string[];
    resolved: {
        metric: ImprovementMetric;
        unit: string;
        aggregation: string;
        contract: NormalizedMeasuredImprovementContract;
    };
    inputs: ImprovementLineageInputs | null;
}): ImprovementLineageBinding {
    if (input.proposalId === undefined || input.proposalId.trim() === '') {
        return failure('missing-proposal', 'lineage.proposalId is required to bind an existing proposal');
    }
    if (input.measurementContext === undefined) {
        return failure(
            'missing-measurement-context',
            'lineage.measurementContext is required: recalled outcomes are comparable only under a declared context',
        );
    }
    const context = validateMeasurementContext(input.measurementContext, input.resolved);
    if (context.status !== 'ready') return failure('invalid-measurement-context', context.warnings.join('; '));
    if (input.inputs === null) {
        return failure('unknown-proposal', `proposal ${input.proposalId} was not found in the proposal queue`);
    }
    const proposal = input.inputs.proposal;
    if (proposal === null) {
        return failure('unknown-proposal', `proposal ${input.proposalId} was not found in the proposal queue`);
    }
    if (proposal.status !== 'queued' && proposal.status !== 'evaluating') {
        return failure(
            'proposal-not-bindable',
            `proposal ${proposal.id} is ${proposal.status}; only queued or evaluating proposals can be bound`,
        );
    }
    if (!proposalTargetsExperiment(proposal.targetPath, input.targets)) {
        return failure(
            'proposal-target-mismatch',
            `proposal target ${proposal.targetPath} is neither a declared target nor a directory containing the whole target set`,
        );
    }
    if (input.inputs.cooldownActive) {
        return failure('proposal-cooled-down', `proposal ${proposal.id} has an active keyed cooldown`);
    }
    const comparisonKey = measurementContextKey(context.context);
    const limit = IMPROVEMENT_RECALL_LIMIT;
    const classify = (rows: EvolutionMemoryRowShape[], sign: 'positive' | 'negative') =>
        rows.map((row) => classifyRecalledRow(row, sign, comparisonKey, context.context.metric, context.context.unit));
    const classified = [
        ...classify(input.inputs.positiveTrials, 'positive'),
        ...classify(input.inputs.negativeTrials, 'negative'),
    ];
    const snapshot: ImprovementLineageSnapshot = {
        schemaVersion: 1,
        proposal: {
            id: proposal.id,
            findingKey: proposal.findingKey,
            targetSurface: proposal.targetSurface,
            targetPath: proposal.targetPath,
            hypothesis: proposal.hypothesis,
            autonomyTier: proposal.autonomyTier,
            status: proposal.status,
            updatedAt: proposal.updatedAt,
        },
        measurementContext: context.context,
        comparisonKey,
        recall: {
            findingKey: proposal.findingKey,
            targetPath: proposal.targetPath,
            limit,
            bounded: input.inputs.positiveTrials.length < limit && input.inputs.negativeTrials.length < limit,
            compatible: classified.filter((row) => row.category === 'compatible'),
            advisory: classified.filter((row) => row.category === 'advisory'),
            invalidContext: classified.filter((row) => row.category === 'invalid-context'),
        },
    };
    return { status: 'ready', reasonCode: 'ready', warnings: [], snapshot };
}

/**
 * Build the injected reader over the existing EvolutionService surface (design §4).
 *
 * This is the only effectful function in the module: it reads one proposal and ONE bounded memory
 * lookup (200 rows per sign) and maps them into the pure binder's inputs. It writes nothing, so a
 * refusal later still leaves the queue and the trial ledger untouched.
 */
export interface EvolutionLineageSource {
    listProposals(query: { limit?: number }): Promise<
        Array<{
            id: string;
            finding_key: string;
            target_surface: string;
            target_path: string;
            autonomy_tier: number;
            hypothesis: string;
            status: string;
            cooldown_until: string | null;
            updated_at: string;
        }>
    >;
    lookupMemory(query: { findingKey?: string; targetPath?: string; limit?: number }): Promise<{
        positiveTrials: EvolutionMemoryRowShape[];
        negativeTrials: EvolutionMemoryRowShape[];
        cooldownActive: boolean;
    }>;
}

/**
 * Adapt the evolution service into the lineage reader `prepare` consumes: one proposal row plus its
 * bounded SIM recall (`IMPROVEMENT_RECALL_LIMIT`) and cooldown state, or `null` for an unknown id.
 * The proposal is looked up among the most recent 1000 rows.
 */
export function createEvolutionLineageReader(
    service: EvolutionLineageSource,
): (proposalId: string) => Promise<ImprovementLineageInputs | null> {
    return async (proposalId: string) => {
        const proposals = await service.listProposals({ limit: 1000 });
        const row = proposals.find((candidate) => String(candidate.id ?? '') === proposalId);
        if (row === undefined) return null;
        const findingKey = String(row.finding_key ?? '');
        const targetPath = String(row.target_path ?? '');
        const memory = await service.lookupMemory({ findingKey, targetPath, limit: IMPROVEMENT_RECALL_LIMIT });
        const cooldownUntil = typeof row.cooldown_until === 'string' ? row.cooldown_until : null;
        return {
            proposal: {
                id: String(row.id ?? ''),
                findingKey,
                targetSurface: String(row.target_surface ?? ''),
                targetPath,
                hypothesis: String(row.hypothesis ?? ''),
                autonomyTier: String(row.autonomy_tier ?? ''),
                status: String(row.status ?? ''),
                updatedAt: String(row.updated_at ?? ''),
                cooldownUntil,
            },
            positiveTrials: memory.positiveTrials,
            negativeTrials: memory.negativeTrials,
            cooldownActive: memory.cooldownActive,
        };
    };
}

/** Engine ceilings exported for callers that validate bound limits against them. */
export { IMPROVEMENT_ENGINE_LIMITS };
