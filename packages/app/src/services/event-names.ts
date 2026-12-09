/** Event payload retention policy before persistence or streaming. */
import type {
    SystemEventCorrelationContext,
    SystemEventProducerPackage,
    SystemEventRemediationKind,
    SystemEventSeverity,
} from './system-event-envelope';

/** Persistence/streaming policy applied to one cataloged system-event payload. */
export type SystemEventPayloadPolicy = 'metadata-only' | 'redacted' | 'raw-safe';

/** Registered source family for a board-observable system event. */
export type SystemEventSource =
    | 'planning'
    | 'queue'
    | 'scheduler'
    | 'message'
    | 'process'
    | 'workflow'
    | 'rule'
    | 'agent'
    | 'history'
    | 'bus'
    | 'api'
    | 'mcp'
    | 'a2a'
    | 'decision'
    | 'evolution';
/** Visibility tier for board consumers. Diagnostic entries only persist/stream when the runtime toggle is on. */
export type SystemEventTier = 'default' | 'diagnostic';

/** One catalog-owned scalar field retained for metadata-only payloads and presentation. */
export interface SystemEventMetadataField {
    path: string;
    label: string;
}

/** Public catalog entry consumed by the tap, SSE stream, and Board filters. */
export interface SystemEventCatalogEntry {
    /** Full event name emitted on the canonical server SystemEventBus. */
    name: string;
    /** Namespace used for filters; normally the segment before the first dot. */
    prefix: string;
    /** Producer family, used for audit/readability. */
    source: SystemEventSource;
    /** Visibility tier. Diagnostic entries only persist/stream when the runtime toggle is on. */
    tier: SystemEventTier;
    /** Whether the event is written to `system_events`. */
    persisted: boolean;
    /** Whether the event is pushed over `/api/events/planning`. */
    streamed: boolean;
    /** Payload safety policy applied before persistence/streaming. */
    payloadPolicy: SystemEventPayloadPolicy;
    /** UI renderer key for the System Events detail registry. */
    renderer: string;
    /** Concrete package that owns the emitted event contract. */
    producerPackage: SystemEventProducerPackage;
    /** Producer-local subsystem that emits the event. */
    subsystem: string;
    /** Default presentation severity; a valid payload severity may override it. */
    severity: SystemEventSeverity;
    /** Human-readable catalog explanation for Board/tooltips. */
    description: string;
    /** Bounded allow-list and high-value presentation fields. */
    metadataFields: readonly SystemEventMetadataField[];
    /** Deterministic safe action policy for the envelope presenter. */
    remediationKind: SystemEventRemediationKind;
}

/** Source-family defaults for producer attribution and remediation. */
interface SourceProfile {
    producerPackage: SystemEventProducerPackage;
    subsystem: string;
    remediationKind: SystemEventRemediationKind;
}

const field = (path: string, label: string): SystemEventMetadataField => ({ path, label });

const SOURCE_PROFILES: Record<SystemEventSource, SourceProfile> = {
    planning: { producerPackage: 'spur', subsystem: 'planning', remediationKind: 'prefix-filter' },
    queue: { producerPackage: '@gobing-ai/ts-infra', subsystem: 'job-queue', remediationKind: 'prefix-filter' },
    scheduler: { producerPackage: '@gobing-ai/ts-infra', subsystem: 'scheduler', remediationKind: 'prefix-filter' },
    message: { producerPackage: 'spur', subsystem: 'coordination-messaging', remediationKind: 'prefix-filter' },
    process: {
        producerPackage: '@gobing-ai/ts-runtime',
        subsystem: 'process-executor',
        remediationKind: 'prefix-filter',
    },
    workflow: {
        producerPackage: '@gobing-ai/ts-dual-workflow-engine',
        subsystem: 'workflow',
        remediationKind: 'workflow-trace',
    },
    rule: { producerPackage: '@gobing-ai/ts-rule-engine', subsystem: 'rule-engine', remediationKind: 'rule-trace' },
    agent: { producerPackage: '@gobing-ai/ts-ai-runner', subsystem: 'agent-runner', remediationKind: 'prefix-filter' },
    history: { producerPackage: 'spur', subsystem: 'history', remediationKind: 'prefix-filter' },
    bus: { producerPackage: '@gobing-ai/ts-infra', subsystem: 'event-bus', remediationKind: 'prefix-filter' },
    api: { producerPackage: 'spur', subsystem: 'http-api', remediationKind: 'prefix-filter' },
    mcp: { producerPackage: 'spur', subsystem: 'embedded-mcp', remediationKind: 'prefix-filter' },
    a2a: { producerPackage: 'spur', subsystem: 'a2a-listener', remediationKind: 'prefix-filter' },
    decision: { producerPackage: 'spur', subsystem: 'decision', remediationKind: 'prefix-filter' },
    evolution: { producerPackage: 'spur', subsystem: 'evolution', remediationKind: 'prefix-filter' },
};

// ─── Presenter contract (R1) ────────────────────────────────────────────

/** Bounded facts a presenter may derive from: projected `data` plus normalized correlation. */
export interface SystemEventPresentationInput {
    data: Readonly<Record<string, unknown>> | null;
    correlation: Readonly<SystemEventCorrelationContext>;
}

/** Exactly one of these branches per event: a derived Outcome or an explicit unsupported. */
export type SystemEventOutcomeSpec =
    | { support: 'derived'; derive(input: SystemEventPresentationInput): string | undefined }
    | { support: 'unsupported' };

/** One authored, event-specific presenter bound to a catalog name. */
export interface SystemEventPresenterSpec {
    description: string;
    fields: readonly SystemEventMetadataField[];
    /** Additional metadata paths to retain in the projection without promoting to tooltip fields. */
    retain?: readonly SystemEventMetadataField[];
    summary(input: SystemEventPresentationInput): string;
    outcome: SystemEventOutcomeSpec;
}

// ─── Presenter helpers (shared; never source-inherited presentation) ────

/** Read the raw projected value at a dot-separated path, or `undefined`. */
function at(data: Readonly<Record<string, unknown>> | null, path: string): unknown {
    if (data === null) return undefined;
    let current: unknown = data;
    for (const segment of path.split('.')) {
        if (current === null || typeof current !== 'object' || Array.isArray(current)) return undefined;
        current = (current as Record<string, unknown>)[segment];
    }
    return current;
}

/** First non-empty string value among the given paths. */
function s(data: Readonly<Record<string, unknown>> | null, ...paths: string[]): string | undefined {
    for (const path of paths) {
        const value = at(data, path);
        if (typeof value === 'string' && value.length > 0) return value;
    }
    return undefined;
}

/** First number or boolean rendered as a string among the given paths. */
function n(data: Readonly<Record<string, unknown>> | null, ...paths: string[]): string | undefined {
    for (const path of paths) {
        const value = at(data, path);
        if (typeof value === 'number' && Number.isFinite(value)) return String(value);
        if (typeof value === 'boolean') return String(value);
    }
    return undefined;
}

/** The entity id from the bounded payload, falling back to correlation. */
function entityId(input: SystemEventPresentationInput): string {
    return s(input.data, 'entity.id') ?? input.correlation.entityId ?? '';
}

/**
 * Detects whether a string is an opaque machine identifier (UUID, live- token, or exact id name)
 * rather than human-meaningful text.
 */
export function looksLikeOpaqueId(value: string): boolean {
    if (typeof value !== 'string') return false;
    const v = value.trim();
    if (v === '') return false;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) return true;
    if (/^live[-_][a-z0-9._-]+$/i.test(v)) return true;
    if (/^(?:eventId|rowId|runId|executionId|actionId)$/i.test(v)) return true;
    return false;
}

/**
 * Workflow human identity: workflowName when present and not opaque; never correlation.runId.
 */
export function humanWorkflowTitle(input: SystemEventPresentationInput): string {
    const raw = s(input.data, 'workflowName') ?? s(input.data, 'workflow');
    if (raw !== undefined && !looksLikeOpaqueId(raw)) {
        const basename =
            raw
                .split('/')
                .pop()
                ?.replace(/\.(?:ya?ml|json)$/i, '') ?? raw;
        return basename.replace(/[._-]+$/, '');
    }
    return '';
}

/**
 * Step identity for workflow payloads: nodeLabel when present and not opaque; never kind or UUID node.
 */
export function humanStepLabel(data: Readonly<Record<string, unknown>> | null): string | undefined {
    const label = s(data, 'nodeLabel') ?? s(data, 'stepName') ?? s(data, 'step');
    if (label !== undefined && !looksLikeOpaqueId(label)) return label;
    const node = s(data, 'node');
    if (node !== undefined && !looksLikeOpaqueId(node)) return node;
    return undefined;
}

/** A derived outcome reading the first present string fact. */
function derivedFrom(...paths: string[]): SystemEventOutcomeSpec {
    return { support: 'derived', derive: ({ data }) => s(data, ...paths) };
}

/** A derived outcome reading the first present string/number/boolean fact. */
function derivedFromValue(...paths: string[]): SystemEventOutcomeSpec {
    return { support: 'derived', derive: ({ data }) => n(data, ...paths) ?? s(data, ...paths) };
}

/** Outcome support explicitly unavailable for this event. */
const unsupported: SystemEventOutcomeSpec = { support: 'unsupported' };

// ─── Base catalog policy (name/source/tier/policy/renderer/producer) ────

interface BaseCatalogEntry {
    name: string;
    source: SystemEventSource;
    tier: SystemEventTier;
    payloadPolicy: SystemEventPayloadPolicy;
    renderer: string;
    producer?: { package: SystemEventProducerPackage; subsystem: string };
}

function baseEvent<N extends string>(
    name: N,
    source: SystemEventSource,
    renderer: string,
    payloadPolicy: SystemEventPayloadPolicy = 'metadata-only',
    tier: SystemEventTier = 'default',
    producer?: { package: SystemEventProducerPackage; subsystem: string },
): BaseCatalogEntry & { name: N } {
    return {
        name,
        source,
        tier,
        payloadPolicy,
        renderer,
        ...(producer !== undefined ? { producer } : {}),
    };
}

/**
 * Board-observable system-event catalog policy — name, source, tier, payload
 * policy, renderer, and producer attribution only. Presentation (description,
 * fields, summary, outcome) is owned per-event by {@link SYSTEM_EVENT_PRESENTERS};
 * this list never supplies presentation defaults.
 */
const BASE_CATALOG = [
    baseEvent('task.created', 'planning', 'planning'),
    baseEvent('task.updated', 'planning', 'planning'),
    baseEvent('task.transitioned', 'planning', 'planning'),
    baseEvent('feature.created', 'planning', 'planning'),
    baseEvent('feature.updated', 'planning', 'planning'),
    baseEvent('feature.transitioned', 'planning', 'planning'),

    baseEvent('queue.consumer.started', 'queue', 'queue'),
    baseEvent('queue.consumer.stopped', 'queue', 'queue'),
    // Queue/scheduler job lifecycle persists by default (bounded by the
    // per-prefix retention quota) — diagnostic gating left the System Events
    // tab blind to completions/enqueues that the ts-infra file log captures.
    baseEvent('queue.job.enqueued', 'queue', 'queue'),
    // Task 0806 R5: terminal events alone leave a gap between enqueue and exit;
    // the started event anchors the handler phase so queued→started→terminal
    // correlate in the normal observability ledger.
    baseEvent('queue.job.started', 'queue', 'queue'),
    baseEvent('queue.job.completed', 'queue', 'queue'),
    baseEvent('queue.job.failed', 'queue', 'queue'),
    baseEvent('queue.job.retrying', 'queue', 'queue'),
    baseEvent('queue.stats', 'queue', 'queue'),
    baseEvent('scheduler.job.executed', 'scheduler', 'scheduler'),

    // Message events are metadata-only. Message bodies stay in inbox storage.
    baseEvent('message.sent', 'message', 'message'),
    baseEvent('message.replied', 'message', 'message'),
    baseEvent('message.read', 'message', 'message'),
    baseEvent('message.claimed', 'message', 'message'),
    baseEvent('message.delivered', 'message', 'message'),
    baseEvent('message.failed', 'message', 'message'),
    baseEvent('message.requeued', 'message', 'message'),

    baseEvent('process.spawned', 'process', 'process'),
    baseEvent('process.exited', 'process', 'process'),
    baseEvent('process.stopped', 'process', 'process'),
    baseEvent('process.started', 'process', 'process'),

    // ── agent.* (task 0221 R2/R3) ─────────────────────────────────────────
    baseEvent('agent.invoke.start', 'agent', 'agent'),
    baseEvent('agent.invoke.exit', 'agent', 'agent'),
    // Escalation record (task 0545 R2): its own row, emitted by the Spur
    // agent-service bridge at the escalation point — originating tier,
    // resulting tier, and the objective trigger. Absence of this row means
    // "did not escalate"; never a null-valued field on the starting decision.
    // Attributed to spur (the emitter), not ts-ai-runner (the invoke family).
    baseEvent('agent.invoke.escalated', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'agent-runner',
    }),
    // Exhaustion record (0540 review follow-up): structured twin of the
    // `Escalation chain exhausted` stderr diagnostic so --json runs are not
    // silent — stage, tiers attempted, executors tried, attempt count.
    baseEvent('agent.invoke.exhausted', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'agent-runner',
    }),
    baseEvent('agent.started', 'agent', 'agent'),
    baseEvent('agent.stopped', 'agent', 'agent'),
    baseEvent('agent.message.sent', 'agent', 'agent'),
    // 1505 R3: the dispatch lifecycle relay (`AgentExecutionObserver`) emits one
    // `agent.execution` per chunk/heartbeat/finish, so the family is diagnostic tier —
    // cataloged to stop the uncataloged-drift warning and the generic catch-all rows,
    // never persisted or streamed unless the diagnostic toggle is on. Chunks are
    // already secret-scrubbed by the producer, hence `redacted`.
    baseEvent('agent.execution', 'agent', 'agent', 'redacted', 'diagnostic', {
        package: 'spur',
        subsystem: 'agent-execution',
    }),
    // G73 R2 (task 1080): a fleet member's host hooks report working/idle/blocked.
    // The newest accepted row for the actor IS the member's state (no state table),
    // so this name is also the state store the strategy and the Board read.
    baseEvent('agent.lifecycle.changed', 'agent', 'agent'),

    // ── fleet.* / strategy (G62 task 0839 R1) ─────────────────────────────
    // Wake sources for the orchestrator loop (0839): a persisted strategy
    // change (0838) and a write-slot claim/release (0837) each land one
    // metadata-only row, so an idle loop wakes on the fact instead of ticking.
    baseEvent('strategy.changed', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'fleet-strategy',
    }),
    baseEvent('fleet.capacity.changed', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'write-slot',
    }),
    // Task 1273: fleet execution phase marks (task 1273). One boundary mark per name so the
    // KPI driver joins dispatch→claim→turn→terminal by (run, execution) identity; the
    // metadata-only policy retains the phase's own bounded fields (key/taskId/monotonicMs…).
    baseEvent('fleet.phase.enqueue', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'fleet-strategy',
    }),
    baseEvent('fleet.phase.claim', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'fleet-member',
    }),
    baseEvent('fleet.phase.preflight', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'fleet-work-item',
    }),
    baseEvent('fleet.phase.accepted', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'fleet-work-item',
    }),
    baseEvent('fleet.phase.contract-validated', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'fleet-work-item',
    }),
    baseEvent('fleet.phase.turn-settled', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'fleet-work-item',
    }),
    baseEvent('fleet.turn.stale', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'fleet-member',
    }),
    baseEvent('fleet.phase.process-ready', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'agent-execution',
    }),
    baseEvent('fleet.phase.first-output', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'agent-execution',
    }),
    baseEvent('fleet.phase.terminal', 'agent', 'agent', 'metadata-only', 'default', {
        package: 'spur',
        subsystem: 'agent-execution',
    }),

    // 0860 R2: assignment is a task fact, so it lives under the task noun. The
    // retired member-scoped started/stopped pair duplicated agent.started|stopped
    // and was deleted rather than renamed.
    baseEvent('task.assigned', 'planning', 'planning'),

    // ── history.* (task 0471 R1) ─────────────────────────────────────────
    baseEvent('history.import.completed', 'history', 'history-import'),
    baseEvent('history.analyze.completed', 'history', 'history-analyze'),
    baseEvent('history.daily.failed', 'history', 'history-daily'),
    baseEvent('history.refresh.enqueued', 'history', 'history-refresh'),

    // ── rule.* (task 0221 R2/R3) ──────────────────────────────────────────
    baseEvent('rule.run.start', 'rule', 'rule'),
    baseEvent('rule.eval.start', 'rule', 'rule'),
    baseEvent('rule.eval.done', 'rule', 'rule'),
    baseEvent('rule.eval.error', 'rule', 'rule'),
    baseEvent('rule.run.done', 'rule', 'rule'),

    // ── workflow.* (task 0221 R2/R3/R4) ───────────────────────────────────
    baseEvent('workflow.run.started', 'workflow', 'workflow-run'),
    baseEvent('workflow.run.done', 'workflow', 'workflow-run'),
    baseEvent('workflow.run.failed', 'workflow', 'workflow-run'),
    baseEvent('workflow.run.finalized', 'workflow', 'workflow-run'),
    baseEvent('workflow.escalation.created', 'workflow', 'workflow-run', 'redacted'),
    baseEvent('workflow.escalation.projection_failed', 'workflow', 'workflow-run', 'metadata-only'),
    baseEvent('workflow.run.paused', 'workflow', 'workflow-run'),
    baseEvent('workflow.run.resumed', 'workflow', 'workflow-run'),
    baseEvent('workflow.run.reseeded', 'workflow', 'workflow-run'),
    baseEvent('workflow.node.enter', 'workflow', 'workflow-phase'),
    baseEvent('workflow.phase', 'workflow', 'workflow-phase'),
    baseEvent('workflow.node.transition', 'workflow', 'workflow-transition'),
    baseEvent('workflow.transition', 'workflow', 'workflow-transition'),
    baseEvent('workflow.transition.requested', 'workflow', 'workflow-transition', 'metadata-only', 'diagnostic'),
    baseEvent('workflow.transition.denied', 'workflow', 'workflow-transition', 'metadata-only', 'diagnostic'),
    baseEvent('workflow.action.started', 'workflow', 'workflow-action'),
    baseEvent('workflow.action.finished', 'workflow', 'workflow-action'),
    baseEvent('workflow.action.failed_continue', 'workflow', 'workflow-action'),
    baseEvent('workflow.action.output', 'workflow', 'workflow-action', 'metadata-only', 'diagnostic'),
    baseEvent('workflow.guard.evaluated', 'workflow', 'workflow-guard', 'metadata-only', 'diagnostic'),
    baseEvent('workflow.hitl.ask', 'workflow', 'workflow-hitl', 'redacted'),
    baseEvent('workflow.hitl.response', 'workflow', 'workflow-hitl', 'redacted'),
    baseEvent('workflow.hitl.note', 'workflow', 'workflow-hitl', 'redacted'),
    baseEvent('workflow.custom', 'workflow', 'workflow-custom'),
    baseEvent('workflow.agent', 'workflow', 'workflow-agent', 'redacted', 'diagnostic'),
    baseEvent('workflow.steering', 'workflow', 'workflow-steering', 'redacted'),
    baseEvent('api.request.error', 'api', 'api'),
    // ── mcp.* / auth.* (task 1376 — embedded MCP protocol surfaces) ──────
    // Tool failures keep the `redacted` policy: their `error` quotes the
    // dispatcher message and must pass the secret scan; calls/reads are
    // metadata-only (names, timings, ids — never an argument value).
    baseEvent('mcp.tool.called', 'mcp', 'mcp'),
    baseEvent('mcp.tool.failed', 'mcp', 'mcp', 'redacted'),
    baseEvent('mcp.resource.read', 'mcp', 'mcp'),
    // 1446 R2: discovery/catalog lifecycle, metadata only — counts, namespace and transport
    // identity, never a catalogue body or a header value other than the sanitized actor.
    baseEvent('mcp.server.discovered', 'mcp', 'mcp', 'metadata-only', 'diagnostic'),
    baseEvent('mcp.tools.listed', 'mcp', 'mcp', 'metadata-only', 'diagnostic'),
    baseEvent('mcp.resources.listed', 'mcp', 'mcp', 'metadata-only', 'diagnostic'),
    // Transport refusal shared by the a2a/mcp mounts; 1377 adds a2a's own
    // message/cancel names under the same file.
    baseEvent('auth.denied', 'api', 'api'),
    // ── a2a.* (task 1377 — A2A listener intake and cancellation) ─────────
    // Metadata-only: the message body is the payload risk, so only ids, keys and
    // the inbox's own dedup outcome are recorded.
    baseEvent('a2a.message.received', 'a2a', 'a2a'),
    baseEvent('a2a.task.cancelled', 'a2a', 'a2a'),
    baseEvent('bus.emit.done', 'bus', 'bus', 'metadata-only', 'diagnostic'),
    baseEvent('bus.emit.noop', 'bus', 'bus', 'metadata-only', 'diagnostic'),
    baseEvent('bus.handler.error', 'bus', 'bus', 'metadata-only', 'diagnostic'),
    baseEvent('bus.handler.async.enqueued', 'bus', 'bus', 'metadata-only', 'diagnostic'),

    // Decision lifecycle — design/decision-observability-and-adoption.md §3.2 (task 1095).
    baseEvent('decision.start', 'decision', 'decision'),
    baseEvent('decision.success', 'decision', 'decision'),
    baseEvent('decision.failure', 'decision', 'decision'),
    baseEvent('decision.end', 'decision', 'decision'),
    baseEvent('decision.rejected', 'decision', 'decision'),
    // Outcome recorded after the fact — acceptance is not accuracy (task 1263 R2).
    baseEvent('decision.outcome', 'decision', 'decision'),

    // Evolution lifecycle — the ratchet's Canary Watch (feature I623, task 1495). A promotion that
    // survives its window and one that is rolled back are both first-class events so the Board can
    // show what autonomy changed without reading the ledger.
    baseEvent('evolution.promoted', 'evolution', 'evolution'),
    baseEvent('evolution.rollback', 'evolution', 'evolution'),
] satisfies readonly BaseCatalogEntry[];

/** Union of all system event names registered in the base catalog policy. */
export type SystemEventName = (typeof BASE_CATALOG)[number]['name'];

/**
 * One exhaustive, event-specific presenter per catalog name (R1/R8). The
 * source-family profiles never supply description, fields, summary, or outcome;
 * presentation lives here and here only. Presenters read only bounded projected
 * `data` plus normalized correlation (no history lookups, no emitter access).
 * Outcome derivation returns `undefined` for legacy rows lacking the source fact.
 */
export const SYSTEM_EVENT_PRESENTERS: Record<SystemEventName, SystemEventPresenterSpec> = {
    ...(Object.fromEntries(
        (
            [
                'enqueue',
                'claim',
                'preflight',
                'accepted',
                'contract-validated',
                'turn-settled',
                'process-ready',
                'first-output',
                'terminal',
            ] as const
        ).map((phase): [SystemEventName, SystemEventPresenterSpec] => [
            `fleet.phase.${phase}` as SystemEventName,
            {
                description: `Fleet execution phase mark (task 1273): ${phase} — lets the KPI driver join dispatch→claim→turn→terminal by (run, execution) identity.`,
                fields: [
                    field('phase', 'Phase'),
                    field('key', 'Key'),
                    field('taskId', 'Task'),
                    field('member', 'Member'),
                    field('monotonicMs', 'Monotonic (ms)'),
                ],
                summary: ({ data }) => {
                    const key = s(data, 'data.key');
                    return `[fleet] phase ${phase}${key !== undefined ? ` ${key}` : ''}`;
                },
                outcome: unsupported,
            },
        ]),
    ) as Record<SystemEventName, SystemEventPresenterSpec>),
    // ── planning ──────────────────────────────────────────────────────────
    'task.created': {
        description: 'A task file was created with a new WBS id.',
        fields: [field('entity.kind', 'Entity kind'), field('entity.id', 'Entity')],
        summary: ({ data, correlation }) => `[task] ${entityId({ data, correlation })} created`,
        outcome: unsupported,
    },
    'task.updated': {
        description: 'An existing task file was updated in place, naming the section that changed.',
        fields: [
            field('entity.kind', 'Entity kind'),
            field('entity.id', 'Entity'),
            field('field', 'Field'),
            field('data.mutation.name', 'Section'),
            field('data.after', 'After'),
            field('data.diff', 'Diff'),
        ],
        summary: ({ data, correlation }) => {
            const section = s(data, 'data.mutation.name');
            const id = entityId({ data, correlation });
            return section !== undefined ? `[task] ${section}` : `[task] ${id || 'updated'}`;
        },
        outcome: unsupported,
    },
    'task.transitioned': {
        description: 'A task moved between lifecycle states, naming both the previous and new status.',
        fields: [
            field('entity.kind', 'Entity kind'),
            field('entity.id', 'Entity'),
            field('from', 'From'),
            field('to', 'To'),
        ],
        summary: ({ data, correlation }) => {
            const id = entityId({ data, correlation });
            const from = s(data, 'from');
            const to = s(data, 'to');
            return from !== undefined && to !== undefined
                ? `[task] ${id} : ${from} -> ${to}`
                : `[task] ${id} transitioned`;
        },
        outcome: { support: 'derived', derive: ({ data }) => s(data, 'to') },
    },
    'feature.created': {
        description: 'A feature file was created with a new feature id.',
        fields: [field('entity.kind', 'Entity kind'), field('entity.id', 'Entity')],
        summary: ({ data, correlation }) => `[feature] ${entityId({ data, correlation })} created`,
        outcome: unsupported,
    },
    'feature.updated': {
        description: 'An existing feature file was updated in place, naming the section that changed.',
        fields: [
            field('entity.kind', 'Entity kind'),
            field('entity.id', 'Entity'),
            field('field', 'Field'),
            field('data.mutation.name', 'Section'),
            field('data.after', 'After'),
            field('data.diff', 'Diff'),
        ],
        summary: ({ data, correlation }) => {
            const section = s(data, 'data.mutation.name');
            const id = entityId({ data, correlation });
            return section !== undefined ? `[feature] ${section}` : `[feature] ${id || 'updated'}`;
        },
        outcome: unsupported,
    },
    'feature.transitioned': {
        description: 'A feature moved between lifecycle states, naming both the previous and new status.',
        fields: [
            field('entity.kind', 'Entity kind'),
            field('entity.id', 'Entity'),
            field('from', 'From'),
            field('to', 'To'),
        ],
        summary: ({ data, correlation }) => {
            const id = entityId({ data, correlation });
            const from = s(data, 'from');
            const to = s(data, 'to');
            return from !== undefined && to !== undefined
                ? `[feature] ${id} : ${from} -> ${to}`
                : `[feature] ${id} transitioned`;
        },
        outcome: { support: 'derived', derive: ({ data }) => s(data, 'to') },
    },

    // ── queue + scheduler ─────────────────────────────────────────────────
    'queue.consumer.started': {
        description: 'The configured queue consumer began polling its named queue.',
        fields: [
            field('queueName', 'Queue'),
            field('startedAt', 'Started'),
            field('pollInterval', 'Poll interval'),
            field('batchSize', 'Batch size'),
            field('maxConcurrency', 'Max concurrency'),
            field('visibilityTimeout', 'Visibility timeout'),
        ],
        summary: ({ data }) => {
            const name = s(data, 'queueName');
            return name !== undefined ? `[queue] ${name} : consumer started` : '[queue] consumer started';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => (at(data, 'startedAt') !== undefined ? 'running' : undefined),
        },
    },
    'queue.consumer.stopped': {
        description: 'The queue consumer stopped, reporting whether it drained in-flight work.',
        fields: [
            field('queueName', 'Queue'),
            field('stoppedAt', 'Stopped'),
            field('drainTimeoutMs', 'Drain timeout'),
            field('inFlightAtStop', 'In flight'),
            field('drained', 'Drained'),
        ],
        summary: ({ data }) => {
            const name = s(data, 'queueName');
            return name !== undefined ? `[queue] ${name} : consumer stopped` : '[queue] consumer stopped';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => {
                const drained = at(data, 'drained');
                if (drained === true) return 'drained';
                if (drained === false) return 'timeout';
                return undefined;
            },
        },
    },
    'queue.job.enqueued': {
        description: 'A job was enqueued onto the job queue for later processing.',
        fields: [field('jobId', 'Job'), field('type', 'Type'), field('nextRetryAt', 'Next retry')],
        summary: ({ data }) => {
            const type = s(data, 'type');
            const jobId = s(data, 'jobId');
            return type !== undefined && jobId !== undefined
                ? `[queue] ${type} · job ${jobId} enqueued`
                : '[queue] job enqueued';
        },
        outcome: unsupported,
    },
    'queue.job.started': {
        description: 'A queued job handler began executing (job identity and phase anchor).',
        fields: [field('jobId', 'Job'), field('type', 'Type'), field('name', 'Name')],
        summary: ({ data }) => {
            const type = s(data, 'type');
            const jobId = s(data, 'jobId');
            return type !== undefined && jobId !== undefined
                ? `[queue] ${type} · job ${jobId} started`
                : '[queue] job started';
        },
        outcome: unsupported,
    },
    'queue.job.completed': {
        description: 'A queued job finished successfully with its attempt and duration.',
        fields: [
            field('jobId', 'Job'),
            field('type', 'Type'),
            field('attempt', 'Attempt'),
            field('durationMs', 'Duration (ms)'),
        ],
        summary: ({ data }) => {
            const type = s(data, 'type');
            const jobId = s(data, 'jobId');
            return type !== undefined && jobId !== undefined
                ? `[queue] ${type} · job ${jobId} completed`
                : '[queue] job completed';
        },
        outcome: unsupported,
    },
    'queue.job.failed': {
        description: 'A queued job exhausted its attempts and failed with an error.',
        fields: [
            field('jobId', 'Job'),
            field('type', 'Type'),
            field('attempt', 'Attempt'),
            field('maxRetries', 'Max retries'),
            field('durationMs', 'Duration (ms)'),
            field('error', 'Error'),
        ],
        summary: ({ data }) => {
            const type = s(data, 'type');
            const jobId = s(data, 'jobId');
            return type !== undefined && jobId !== undefined
                ? `[queue] ${type} · job ${jobId} failed`
                : '[queue] job failed';
        },
        outcome: derivedFrom('error'),
    },
    'queue.job.retrying': {
        description: 'A queued job failed once and is scheduled for another attempt.',
        fields: [
            field('jobId', 'Job'),
            field('type', 'Type'),
            field('attempt', 'Attempt'),
            field('maxRetries', 'Max retries'),
            field('nextRetryAt', 'Next retry'),
            field('error', 'Error'),
        ],
        summary: ({ data }) => {
            const type = s(data, 'type');
            const jobId = s(data, 'jobId');
            return type !== undefined && jobId !== undefined
                ? `[queue] ${type} · job ${jobId} retrying`
                : '[queue] job retrying';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => {
                const attempt = at(data, 'attempt');
                const max = at(data, 'maxRetries');
                if (
                    typeof attempt === 'number' &&
                    typeof max === 'number' &&
                    Number.isFinite(attempt) &&
                    Number.isFinite(max)
                ) {
                    return `retrying ${attempt}/${max}`;
                }
                return s(data, 'error');
            },
        },
    },
    'queue.stats': {
        description: 'Periodic job-queue statistics across ready, running, completed, and failed counts.',
        fields: [
            field('ready', 'Ready'),
            field('running', 'Running'),
            field('completed', 'Completed'),
            field('failed', 'Failed'),
        ],
        summary: () => '[queue] stats',
        outcome: unsupported,
    },
    'scheduler.job.executed': {
        description: 'A scheduler job ran to completion or failed, with its duration.',
        fields: [
            field('name', 'Job'),
            field('action', 'Action'),
            field('durationMs', 'Duration (ms)'),
            field('error', 'Error'),
        ],
        summary: ({ data }) => {
            const name = s(data, 'name');
            return name !== undefined ? `[scheduler] ${name}` : '[scheduler] job executed';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => s(data, 'error') ?? (at(data, 'error') === null ? 'completed' : undefined),
        },
    },

    // ── message ───────────────────────────────────────────────────────────
    'message.sent': {
        description: 'A team message was sent from one member to another.',
        fields: [field('msgId', 'Message'), field('fromId', 'From'), field('toId', 'To'), field('threadId', 'Thread')],
        summary: ({ data }) => {
            const from = s(data, 'fromId');
            const to = s(data, 'toId');
            return from !== undefined && to !== undefined ? `[message] ${from} -> ${to}` : '[message] sent';
        },
        outcome: unsupported,
    },
    'message.replied': {
        description: 'A member replied to an existing message thread.',
        fields: [field('msgId', 'Message'), field('fromId', 'From'), field('toId', 'To'), field('threadId', 'Thread')],
        summary: ({ data }) => {
            const from = s(data, 'fromId');
            const thread = s(data, 'threadId');
            return from !== undefined && thread !== undefined
                ? `[message] ${from} replied in ${thread}`
                : '[message] replied';
        },
        outcome: unsupported,
    },
    'message.read': {
        description: 'The recipient marked a message read (first read only).',
        fields: [
            field('msgId', 'Message'),
            field('fromId', 'From'),
            field('toId', 'Reader'),
            field('threadId', 'Thread'),
        ],
        summary: ({ data }) => {
            const reader = s(data, 'toId');
            const msg = s(data, 'msgId');
            return reader !== undefined && msg !== undefined ? `[message] ${reader} read ${msg}` : '[message] read';
        },
        outcome: unsupported,
    },
    'message.claimed': {
        description: 'A member claimed a queued inbox message; the delivery budget was charged.',
        fields: [
            field('msgId', 'Message'),
            field('fromId', 'From'),
            field('toId', 'Member'),
            field('threadId', 'Thread'),
            field('status', 'Status'),
        ],
        summary: ({ data }) => {
            const to = s(data, 'toId');
            return to !== undefined ? `[message] ${to} claimed` : '[message] claimed';
        },
        outcome: unsupported,
    },
    'message.delivered': {
        description: 'A claimed message was delivered to its member.',
        fields: [
            field('msgId', 'Message'),
            field('fromId', 'From'),
            field('toId', 'Member'),
            field('threadId', 'Thread'),
            field('status', 'Status'),
        ],
        summary: ({ data }) => {
            const to = s(data, 'toId');
            return to !== undefined ? `[message] ${to} delivered` : '[message] delivered';
        },
        outcome: unsupported,
    },
    'message.failed': {
        description: 'A message could not be delivered — the attempt budget was spent or the run errored.',
        fields: [
            field('msgId', 'Message'),
            field('fromId', 'From'),
            field('toId', 'Member'),
            field('threadId', 'Thread'),
            field('status', 'Status'),
        ],
        summary: ({ data }) => {
            const to = s(data, 'toId');
            return to !== undefined ? `[message] ${to} delivery failed` : '[message] failed';
        },
        outcome: unsupported,
    },
    'message.requeued': {
        description: 'A claim expired or was released, returning the message to the member queue.',
        fields: [
            field('msgId', 'Message'),
            field('fromId', 'From'),
            field('toId', 'Member'),
            field('threadId', 'Thread'),
            field('status', 'Status'),
        ],
        summary: ({ data }) => {
            const to = s(data, 'toId');
            return to !== undefined ? `[message] ${to} requeued` : '[message] requeued';
        },
        outcome: unsupported,
    },

    // ── process ───────────────────────────────────────────────────────────
    'process.spawned': {
        description: 'A supervised process was spawned with a new pid.',
        fields: [field('label', 'Label'), field('pid', 'PID'), field('agentId', 'Agent')],
        summary: ({ data }) => {
            const label = s(data, 'label') ?? n(data, 'pid');
            return label !== undefined ? `[process] ${label} spawned` : '[process] spawned';
        },
        outcome: unsupported,
    },
    'process.exited': {
        description: 'A supervised process exited, carrying its exit code, signal, or failure reason.',
        fields: [
            field('label', 'Label'),
            field('pid', 'PID'),
            field('exitCode', 'Exit code'),
            field('signal', 'Signal'),
            field('durationMs', 'Duration (ms)'),
            field('reason', 'Reason'),
        ],
        summary: ({ data }) => {
            const label = s(data, 'label') ?? n(data, 'pid');
            return label !== undefined ? `[process] ${label} exited` : '[process] exited';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => {
                const reason = s(data, 'reason');
                if (reason !== undefined) return reason;
                const signal = s(data, 'signal');
                if (signal !== undefined) return `signal ${signal}`;
                const code = at(data, 'exitCode');
                if (typeof code === 'number' && Number.isFinite(code)) return code === 0 ? 'ok' : `exit ${code}`;
                return undefined;
            },
        },
    },
    'process.stopped': {
        description: 'A supervised process was stopped, naming the stopping reason.',
        fields: [field('label', 'Label'), field('pid', 'PID'), field('signal', 'Signal'), field('reason', 'Reason')],
        summary: ({ data }) => {
            const label = s(data, 'label') ?? n(data, 'pid');
            return label !== undefined ? `[process] ${label} stopped` : '[process] stopped';
        },
        outcome: derivedFrom('reason'),
    },
    'process.started': {
        description: 'A process executor started a process with a new pid.',
        fields: [field('label', 'Label'), field('pid', 'PID')],
        summary: ({ data }) => {
            const label = s(data, 'label') ?? n(data, 'pid');
            return label !== undefined ? `[process] ${label} started` : '[process] started';
        },
        outcome: unsupported,
    },

    // ── agent ─────────────────────────────────────────────────────────────
    'agent.invoke.start': {
        description: 'An agent invocation began, naming the agent and its operation.',
        fields: [
            field('agent', 'Agent'),
            field('operation', 'Operation'),
            field('routing.role', 'Role'),
            field('routing.tier', 'Tier'),
            field('routing.executor', 'Executor'),
            field('routing.source', 'Selection source'),
        ],
        summary: ({ data }) => {
            const agent = s(data, 'agent');
            const operation = s(data, 'operation');
            return agent !== undefined && operation !== undefined
                ? `[agent] ${agent} · ${operation}`
                : '[agent] invocation started';
        },
        outcome: unsupported,
    },
    'agent.invoke.exit': {
        description: 'An agent invocation exited, reporting its exit code or signal.',
        fields: [
            field('agent', 'Agent'),
            field('operation', 'Operation'),
            field('exitCode', 'Exit code'),
            field('signal', 'Signal'),
            field('routing.role', 'Role'),
            field('routing.tier', 'Tier'),
            field('routing.executor', 'Executor'),
            field('routing.source', 'Selection source'),
        ],
        summary: ({ data }) => {
            const agent = s(data, 'agent');
            const operation = s(data, 'operation');
            return agent !== undefined && operation !== undefined
                ? `[agent] ${agent} · ${operation} exited`
                : '[agent] invocation exited';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => {
                const signal = s(data, 'signal');
                if (signal !== undefined) return `signal ${signal}`;
                const code = at(data, 'exitCode');
                if (typeof code === 'number' && Number.isFinite(code)) return code === 0 ? 'ok' : `exit ${code}`;
                return undefined;
            },
        },
    },
    'agent.invoke.escalated': {
        description: 'An agent invocation escalated from one executor tier to another.',
        fields: [
            field('fromExecutor', 'From executor'),
            field('fromTier', 'From tier'),
            field('toExecutor', 'To executor'),
            field('toTier', 'To tier'),
            field('trigger', 'Trigger'),
        ],
        summary: ({ data }) => {
            const from = s(data, 'fromExecutor');
            const to = s(data, 'toExecutor');
            return from !== undefined && to !== undefined ? `[agent] ${from} -> ${to}` : '[agent] escalation';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => s(data, 'toTier') ?? s(data, 'trigger'),
        },
    },
    'agent.invoke.exhausted': {
        description: 'An agent invocation exhausted every eligible executor tier without success.',
        fields: [
            field('stage', 'Stage'),
            field('attempts', 'Attempts'),
            field('fromTier', 'From tier'),
            field('toTier', 'To tier'),
            field('fromExecutor', 'From executor'),
            field('toExecutor', 'To executor'),
        ],
        summary: ({ data }) => {
            const stage = s(data, 'stage');
            return stage !== undefined ? `[agent] ${stage} escalation exhausted` : '[agent] escalation exhausted';
        },
        outcome: derivedFromValue('attempts'),
    },
    'agent.started': {
        description: 'An agent started, carrying its id and type.',
        fields: [field('agentId', 'Agent'), field('agentType', 'Agent type'), field('pid', 'PID')],
        summary: ({ data }) => {
            const id = s(data, 'agentId');
            return id !== undefined ? `[agent] ${id} started` : '[agent] started';
        },
        outcome: unsupported,
    },
    'agent.execution': {
        description:
            'One bounded, redacted dispatch-lifecycle mark from an agent execution (started, output chunk, heartbeat, dropped, phase, finished).',
        fields: [
            field('kind', 'Kind'),
            field('agent', 'Agent'),
            field('model', 'Model'),
            field('runId', 'Run'),
            field('executionId', 'Execution'),
            field('stream', 'Stream'),
            field('outcome', 'Outcome'),
            field('durationMs', 'Duration'),
        ],
        summary: ({ data }) => {
            const kind = s(data, 'kind') ?? 'event';
            const agent = s(data, 'agent');
            return agent !== undefined ? `[agent] ${agent} · ${kind}` : `[agent] execution ${kind}`;
        },
        outcome: derivedFromValue('outcome'),
    },
    'agent.stopped': {
        description: 'An agent stopped, reporting its exit code.',
        fields: [field('agentId', 'Agent'), field('exitCode', 'Exit code')],
        summary: ({ data }) => {
            const id = s(data, 'agentId');
            return id !== undefined ? `[agent] ${id} stopped` : '[agent] stopped';
        },
        outcome: derivedFromValue('exitCode'),
    },
    'strategy.changed': {
        description: 'A project strategy changed (0838), minting a new strategy version for dispatch fencing.',
        fields: [
            field('data.projectPath', 'Project'),
            field('data.strategy', 'Strategy'),
            field('data.version', 'Version'),
        ],
        summary: ({ data }) => {
            const strategy = s(data, 'data.strategy');
            const version = s(data, 'data.version');
            return strategy !== undefined
                ? `[strategy] ${strategy}${version !== undefined ? ` (v${version})` : ''}`
                : '[strategy] changed';
        },
        outcome: unsupported,
    },
    'fleet.capacity.changed': {
        description: 'The project write slot was claimed or released (0837), changing dispatch capacity.',
        fields: [
            field('data.projectPath', 'Project'),
            field('data.change', 'Change'),
            field('data.holderId', 'Holder'),
        ],
        summary: ({ data }) => {
            const change = s(data, 'data.change');
            const holder = s(data, 'data.holderId');
            return `[fleet] write slot ${change ?? 'changed'}${holder !== undefined ? ` — ${holder}` : ''}`;
        },
        outcome: unsupported,
    },
    'fleet.phase.turn-settled': {
        description:
            "A keyed run's warm turn settled (task 1275; plain task drains since 1283): the turn receipt (acceptance, native terminal, correlation) is recorded separately from the action-contract verdict.",
        fields: [
            field('turn.mode', 'Mode'),
            field('turn.fallbackReason', 'Fallback reason'),
            field('turn.nativeOutcome', 'Native outcome'),
            field('turn.requestId', 'Request'),
            field('turn.attempt', 'Attempt'),
        ],
        retain: [
            field('turn.acceptedAt', 'Accepted at'),
            field('turn.terminalAt', 'Native terminal at'),
            field('turn.nativeSessionId', 'Native session'),
            field('turn.nativeTurnId', 'Native turn'),
            field('turn.policyDigest', 'Policy digest'),
            field('turn.memberId', 'Member'),
            field('turn.ownerEpoch', 'Owner epoch'),
            field('turn.occupantGeneration', 'Occupant generation'),
        ],
        summary: ({ data }) => {
            const mode = s(data, 'turn.mode');
            const outcome = s(data, 'turn.nativeOutcome');
            return `[fleet] turn settled (${mode ?? 'unknown'}${outcome !== undefined ? `, ${outcome}` : ''})`;
        },
        outcome: unsupported,
    },
    'fleet.turn.stale': {
        description:
            'Stale or foreign warm-turn evidence (task 1275): a terminal tagged with another request, attempt or occupant identity is diagnostic only and never certifies a turn.',
        fields: [
            field('reason', 'Reason'),
            field('turn.requestId', 'Request'),
            field('turn.attempt', 'Attempt'),
            field('turn.memberId', 'Member'),
        ],
        summary: ({ data }) => `[fleet] stale turn evidence: ${s(data, 'reason') ?? 'unattributable'}`,
        outcome: unsupported,
    },
    'agent.lifecycle.changed': {
        description:
            'A fleet member reported its lifecycle state through a host hook (G73): working, idle, or blocked on a human (a permission prompt).',
        fields: [field('member', 'Member'), field('state', 'State'), field('seq', 'Sequence')],
        summary: ({ data }) => {
            const member = s(data, 'member');
            const state = s(data, 'state');
            return member !== undefined ? `[agent] ${member} \u00b7 ${state ?? 'state'}` : '[agent] lifecycle changed';
        },
        outcome: { support: 'derived', derive: ({ data }) => s(data, 'state') },
    },
    'agent.message.sent': {
        description: 'A message was sent to an agent, reporting delivery success.',
        fields: [field('agentId', 'Agent'), field('ok', 'Delivered')],
        summary: ({ data }) => {
            const id = s(data, 'agentId');
            return id !== undefined ? `[agent] message -> ${id}` : '[agent] message sent';
        },
        outcome: derivedFromValue('ok'),
    },

    // ── task.assigned (0860 R2; renamed from the member-scoped assignment event) ──
    'task.assigned': {
        description: 'A task was assigned to an agent, naming the agent when resolved.',
        fields: [
            field('memberId', 'Member'),
            field('agentType', 'Agent type'),
            field('taskId', 'Task'),
            field('outcome', 'Outcome'),
        ],
        summary: ({ data }) => {
            const member = s(data, 'memberId');
            const task = s(data, 'taskId');
            return task !== undefined && member !== undefined
                ? `[task] ${task} assigned to ${member}`
                : '[task] assignment recorded';
        },
        outcome: derivedFrom('outcome'),
    },

    // ── history ───────────────────────────────────────────────────────────
    'history.import.completed': {
        description: 'A history import finished, reporting files, messages, and exit code.',
        fields: [
            field('source', 'Source'),
            field('sources', 'Sources'),
            field('files', 'Files'),
            field('messages', 'Messages'),
            field('durationMs', 'Duration (ms)'),
            field('exitCode', 'Exit code'),
            field('artifactPath', 'Artifact'),
            field('cwd', 'Project root'),
        ],
        retain: [
            field('trigger', 'Refresh trigger'),
            field('windowStart', 'Refresh window start'),
            field('windowEnd', 'Refresh window end'),
            field('importMode', 'Import mode'),
            field('coverage', 'Refresh coverage'),
        ],
        summary: ({ data }) => {
            const source = s(data, 'source') ?? s(data, 'sources');
            return source !== undefined ? `[history] import · ${source}` : '[history] import completed';
        },
        outcome: derivedFromValue('exitCode'),
    },
    'history.analyze.completed': {
        description: 'A history analyze pass finished, reporting sources, duration, and exit code.',
        fields: [
            field('source', 'Source'),
            field('sources', 'Sources'),
            field('durationMs', 'Duration (ms)'),
            field('exitCode', 'Exit code'),
            field('artifactPath', 'Artifact'),
        ],
        retain: [
            field('trigger', 'Refresh trigger'),
            field('windowStart', 'Refresh window start'),
            field('windowEnd', 'Refresh window end'),
            field('importMode', 'Import mode'),
        ],
        summary: ({ data }) => {
            const source = s(data, 'source') ?? s(data, 'sources');
            return source !== undefined ? `[history] analyze · ${source}` : '[history] analyze completed';
        },
        outcome: derivedFromValue('exitCode'),
    },
    'history.daily.failed': {
        description: 'The daily history refresh failed, carrying the detail, reason, and exit code.',
        fields: [
            field('source', 'Source'),
            field('sources', 'Sources'),
            field('detail', 'Detail'),
            field('reason', 'Reason'),
            field('exitCode', 'Exit code'),
        ],
        retain: [
            field('trigger', 'Refresh trigger'),
            field('windowStart', 'Refresh window start'),
            field('windowEnd', 'Refresh window end'),
            field('importMode', 'Import mode'),
        ],
        summary: () => '[history] daily failed',
        outcome: {
            support: 'derived',
            derive: ({ data }) => s(data, 'reason') ?? s(data, 'detail') ?? n(data, 'exitCode'),
        },
    },
    'history.refresh.enqueued': {
        description: 'A completion-triggered history refresh was enqueued, naming its window.',
        fields: [
            field('trigger', 'Trigger'),
            field('triggerId', 'Trigger id'),
            field('jobId', 'Queue job'),
            field('windowStart', 'Window start'),
            field('windowEnd', 'Window end'),
            field('coalesced', 'Coalesced'),
            field('outcome', 'Outcome'),
        ],
        summary: ({ data }) => {
            const start = s(data, 'windowStart');
            const end = s(data, 'windowEnd');
            return start !== undefined && end !== undefined
                ? `[history] refresh · ${start} -> ${end}`
                : '[history] refresh enqueued';
        },
        outcome: {
            support: 'derived',
            // Single outcome: joining a pending or in-flight job is the notable
            // result; a plain fresh enqueue is the uninteresting default.
            derive: ({ data }) => {
                const status = s(data, 'outcome');
                return status !== undefined && status !== 'enqueued' ? status : undefined;
            },
        },
    },

    // ── rule ──────────────────────────────────────────────────────────────
    'rule.run.start': {
        description: 'A rule run began with the rule count it will evaluate.',
        fields: [field('runId', 'Run'), field('ruleCount', 'Rules'), field('evaluator', 'Evaluator')],
        summary: ({ data, correlation }) => {
            const run = s(data, 'runId') ?? correlation.runId;
            return run !== undefined ? `[rule] run ${run} started` : '[rule] run started';
        },
        outcome: unsupported,
    },
    'rule.eval.start': {
        description: 'A single rule began evaluating.',
        fields: [
            field('runId', 'Run'),
            field('ruleId', 'Rule'),
            field('evaluator', 'Evaluator'),
            field('index', 'Index'),
            field('total', 'Total'),
        ],
        summary: ({ data }) => {
            const id = s(data, 'ruleId');
            return id !== undefined ? `[rule] ${id} evaluating` : '[rule] evaluating';
        },
        outcome: unsupported,
    },
    'rule.eval.done': {
        description: 'A rule finished evaluating, reporting its findings count and severity.',
        fields: [
            field('runId', 'Run'),
            field('ruleId', 'Rule'),
            field('evaluator', 'Evaluator'),
            field('findings', 'Findings'),
            field('durationMs', 'Duration (ms)'),
            field('severity', 'Severity'),
        ],
        summary: ({ data }) => {
            const id = s(data, 'ruleId');
            return id !== undefined ? `[rule] ${id} evaluated` : '[rule] evaluated';
        },
        outcome: derivedFromValue('findings'),
    },
    'rule.eval.error': {
        description: 'A rule evaluation failed with an error.',
        fields: [
            field('runId', 'Run'),
            field('ruleId', 'Rule'),
            field('evaluator', 'Evaluator'),
            field('error', 'Error'),
        ],
        summary: ({ data }) => {
            const id = s(data, 'ruleId');
            return id !== undefined ? `[rule] ${id} error` : '[rule] error';
        },
        outcome: derivedFrom('error'),
    },
    'rule.run.done': {
        description: 'A rule run finished, reporting findings and whether it stopped early.',
        fields: [
            field('runId', 'Run'),
            field('findings', 'Findings'),
            field('durationMs', 'Duration (ms)'),
            field('stoppedEarly', 'Stopped early'),
            field('severity', 'Severity'),
        ],
        summary: ({ data, correlation }) => {
            const run = s(data, 'runId') ?? correlation.runId;
            return run !== undefined ? `[rule] run ${run} done` : '[rule] run done';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => n(data, 'findings') ?? s(data, 'stoppedEarly'),
        },
    },

    // ── workflow ──────────────────────────────────────────────────────────
    'workflow.run.started': {
        description: 'A workflow run started, naming the workflow definition.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('mode', 'Mode'),
            field('dryRun', 'Dry run'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            return name !== '' ? `[workflow] ${name} started` : '[workflow] started';
        },
        outcome: unsupported,
    },
    'workflow.run.done': {
        description: 'A workflow run reached a done terminal state.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('finalState', 'Final state'),
            field('transitionsTaken', 'Transitions'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            return name !== '' ? `[workflow] ${name} done` : '[workflow] done';
        },
        outcome: derivedFrom('finalState'),
    },
    'workflow.run.failed': {
        description: 'A workflow run failed with a terminal failure reason.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('finalState', 'Final state'),
            field('reason', 'Reason'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            return name !== '' ? `[workflow] ${name} failed` : '[workflow] failed';
        },
        outcome: derivedFrom('reason'),
    },
    'workflow.run.finalized': {
        description: 'A workflow run settled on a terminal status.',
        fields: [field('runId', 'Run'), field('workflowName', 'Workflow'), field('status', 'Status')],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            return name !== '' ? `[workflow] ${name} finalized` : '[workflow] finalized';
        },
        outcome: derivedFrom('status'),
    },
    'workflow.escalation.created': {
        description: 'A canonical escalation packet was projected from existing run evidence.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('fingerprint', 'Fingerprint'),
            field('artifactPath', 'Artifact'),
            field('decision', 'Decision'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const decision =
                typeof at(input.data, 'decision') === 'string' ? ` — ${String(at(input.data, 'decision'))}` : '';
            return name !== ''
                ? `[workflow] escalation packet created (${name}${decision})`
                : `[workflow] escalation packet created${decision}`;
        },
        outcome: derivedFrom('decision'),
    },
    'workflow.escalation.projection_failed': {
        description: 'Escalation packet projection failed; the original failure is preserved untouched.',
        fields: [field('runId', 'Run'), field('workflowName', 'Workflow'), field('error', 'Error')],
        summary: () => '[workflow] escalation packet projection failed',
        outcome: derivedFrom('error'),
    },
    'workflow.run.paused': {
        description: 'A workflow run paused at a step, naming the step when available.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('nodeLabel', 'Step'),
            field('node', 'Node'),
            field('transitionsTaken', 'Transitions'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const step = humanStepLabel(input.data);
            const parts = [name, step].filter((part): part is string => typeof part === 'string' && part !== '');
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')} paused` : '[workflow] paused';
        },
        outcome: unsupported,
    },
    'workflow.run.resumed': {
        description: 'A paused workflow run resumed at a step, naming the step when available.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('nodeLabel', 'Step'),
            field('node', 'Node'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const step = humanStepLabel(input.data);
            const parts = [name, step].filter((part): part is string => typeof part === 'string' && part !== '');
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')} resumed` : '[workflow] resumed';
        },
        outcome: unsupported,
    },
    'workflow.run.reseeded': {
        description: 'A workflow run was reseeded to a new state, naming the transition.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('fromState', 'From'),
            field('toState', 'To'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const from = s(input.data, 'fromState');
            const to = s(input.data, 'toState');
            if (from !== undefined && to !== undefined) {
                return name !== '' ? `[workflow] ${name} : ${from} -> ${to}` : `[workflow] : ${from} -> ${to}`;
            }
            return name !== '' ? `[workflow] ${name} reseeded` : '[workflow] reseeded';
        },
        outcome: derivedFrom('toState'),
    },
    'workflow.node.enter': {
        description: 'The engine entered a workflow node, naming the step when available.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('nodeLabel', 'Step'),
            field('node', 'Node'),
            field('transitionsTaken', 'Transitions'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const step = humanStepLabel(input.data);
            const parts = [name, step].filter((part): part is string => typeof part === 'string' && part !== '');
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')}` : '[workflow] node entered';
        },
        outcome: unsupported,
    },
    'workflow.phase': {
        description: 'A workflow phase changed status, naming the phase.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('phase', 'Phase'),
            field('status', 'Status'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const phase = s(input.data, 'phase');
            const parts = [name, phase].filter((part): part is string => typeof part === 'string' && part !== '');
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')}` : '[workflow] phase';
        },
        outcome: derivedFrom('status'),
    },
    'workflow.node.transition': {
        description: 'A workflow transitioned between nodes, naming the from and to states.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('from', 'From'),
            field('to', 'To'),
            field('trigger', 'Trigger'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const from = s(input.data, 'from');
            const to = s(input.data, 'to');
            if (from !== undefined && to !== undefined) {
                return name !== '' ? `[workflow] ${name} : ${from} -> ${to}` : `[workflow] : ${from} -> ${to}`;
            }
            return name !== '' ? `[workflow] ${name} transitioned` : '[workflow] transitioned';
        },
        outcome: derivedFrom('to'),
    },
    'workflow.transition': {
        description: 'A workflow state transition was committed.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('from', 'From'),
            field('to', 'To'),
            field('trigger', 'Trigger'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const from = s(input.data, 'from');
            const to = s(input.data, 'to');
            if (from !== undefined && to !== undefined) {
                return name !== '' ? `[workflow] ${name} : ${from} -> ${to}` : `[workflow] : ${from} -> ${to}`;
            }
            return name !== '' ? `[workflow] ${name} transitioned` : '[workflow] transitioned';
        },
        outcome: derivedFrom('to'),
    },
    'workflow.transition.requested': {
        description: 'A workflow transition was requested and accepted for evaluation.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('from', 'From'),
            field('to', 'To'),
            field('trigger', 'Trigger'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const from = s(input.data, 'from');
            const to = s(input.data, 'to');
            if (from !== undefined && to !== undefined) {
                return name !== ''
                    ? `[workflow] ${name} requested ${from} -> ${to}`
                    : `[workflow] requested ${from} -> ${to}`;
            }
            return name !== '' ? `[workflow] ${name} transition requested` : '[workflow] transition requested';
        },
        outcome: unsupported,
    },
    'workflow.transition.denied': {
        description: 'A workflow transition was denied with a reason.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('from', 'From'),
            field('to', 'To'),
            field('reason', 'Reason'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const from = s(input.data, 'from');
            const to = s(input.data, 'to');
            if (from !== undefined && to !== undefined) {
                return name !== ''
                    ? `[workflow] ${name} denied ${from} -> ${to}`
                    : `[workflow] denied ${from} -> ${to}`;
            }
            return name !== '' ? `[workflow] ${name} transition denied` : '[workflow] transition denied';
        },
        outcome: derivedFrom('reason'),
    },
    'workflow.action.started': {
        description: 'A workflow action began executing, naming the step and kind.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('nodeLabel', 'Step'),
            field('node', 'Node'),
            field('actionId', 'Action'),
            field('kind', 'Kind'),
        ],
        retain: [
            field('metadata.agent', 'Agent'),
            field('metadata.role', 'Role'),
            field('routing.executor', 'Executor'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const step = humanStepLabel(input.data);
            const parts = [name, step].filter((part): part is string => typeof part === 'string' && part !== '');
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')} started` : '[workflow] action started';
        },
        outcome: unsupported,
    },
    'workflow.action.finished': {
        description: 'A workflow action finished, reporting its status and success.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('nodeLabel', 'Step'),
            field('node', 'Node'),
            field('actionId', 'Action'),
            field('kind', 'Kind'),
            field('durationMs', 'Duration (ms)'),
            field('status', 'Status'),
        ],
        retain: [
            field('metadata.agent', 'Agent'),
            field('metadata.role', 'Role'),
            field('routing.executor', 'Executor'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const step = humanStepLabel(input.data);
            const parts = [name, step].filter((part): part is string => typeof part === 'string' && part !== '');
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')} finished` : '[workflow] action finished';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => s(data, 'status') ?? n(data, 'ok'),
        },
    },
    'workflow.action.output': {
        description: 'A running workflow action streamed one bounded, redacted stdout/stderr chunk.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('node', 'Node'),
            field('actionId', 'Action'),
            field('kind', 'Kind'),
            field('stream', 'Stream'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const stream = s(input.data, 'stream') ?? 'output';
            return name !== '' ? `[workflow] ${name} · ${stream}` : `[workflow] action ${stream}`;
        },
        outcome: unsupported,
    },
    'workflow.action.failed_continue': {
        description: 'A workflow action failed but the workflow continued, carrying the error.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('nodeLabel', 'Step'),
            field('node', 'Node'),
            field('transitionsTaken', 'Transitions'),
            field('error', 'Error'),
        ],
        retain: [
            field('metadata.agent', 'Agent'),
            field('metadata.role', 'Role'),
            field('routing.executor', 'Executor'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const step = humanStepLabel(input.data);
            const parts = [name, step].filter((part): part is string => typeof part === 'string' && part !== '');
            return parts.length > 0
                ? `[workflow] ${parts.join(' · ')} failed; continuing`
                : '[workflow] action failed; continuing';
        },
        outcome: derivedFrom('error'),
    },
    'workflow.guard.evaluated': {
        description: 'A workflow guard was evaluated for a transition, reporting whether it passed.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('from', 'From'),
            field('to', 'To'),
            field('kind', 'Kind'),
            field('passed', 'Passed'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const from = s(input.data, 'from');
            const to = s(input.data, 'to');
            if (from !== undefined && to !== undefined) {
                return name !== '' ? `[workflow] ${name} guard ${from} -> ${to}` : `[workflow] guard ${from} -> ${to}`;
            }
            return name !== '' ? `[workflow] ${name} guard evaluated` : '[workflow] guard evaluated';
        },
        outcome: derivedFromValue('passed'),
    },
    'workflow.hitl.ask': {
        description: 'A workflow paused for human input, naming the step and kind.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('nodeLabel', 'Step'),
            field('node', 'Node'),
            field('kind', 'Kind'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const step = humanStepLabel(input.data);
            const parts = [name, step].filter((part): part is string => typeof part === 'string' && part !== '');
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')} awaiting input` : '[workflow] awaiting input';
        },
        outcome: unsupported,
    },
    'workflow.hitl.response': {
        description: 'Human input was received for a paused workflow step.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('nodeLabel', 'Step'),
            field('node', 'Node'),
            field('ok', 'Accepted'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const step = humanStepLabel(input.data);
            const parts = [name, step].filter((part): part is string => typeof part === 'string' && part !== '');
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')} input received` : '[workflow] input received';
        },
        outcome: derivedFromValue('ok'),
    },
    'workflow.hitl.note': {
        description: 'A note was recorded on a paused workflow step.',
        fields: [
            field('runId', 'Run'),
            field('workflowName', 'Workflow'),
            field('nodeLabel', 'Step'),
            field('node', 'Node'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const step = humanStepLabel(input.data);
            const parts = [name, step].filter((part): part is string => typeof part === 'string' && part !== '');
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')} note` : '[workflow] note';
        },
        outcome: unsupported,
    },
    'workflow.custom': {
        description: 'A custom workflow event was emitted, naming the custom event.',
        fields: [field('runId', 'Run'), field('workflowName', 'Workflow'), field('name', 'Event')],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const custom = s(input.data, 'name');
            const parts = [name, custom].filter((part): part is string => typeof part === 'string' && part !== '');
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')}` : '[workflow] custom';
        },
        outcome: unsupported,
    },
    'workflow.agent': {
        description: 'A workflow-dispatched agent execution lifecycle event, discriminated by kind.',
        fields: [
            field('runId', 'Run'),
            field('executionId', 'Execution'),
            field('actionId', 'Action'),
            field('kind', 'Kind'),
            field('agent', 'Agent'),
            field('model', 'Model'),
        ],
        retain: [
            field('metadata.agent', 'Agent'),
            field('metadata.role', 'Role'),
            field('routing.executor', 'Executor'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const kind = s(input.data, 'kind');
            const parts = [name, kind !== undefined ? `agent ${kind}` : 'agent'].filter(
                (part): part is string => typeof part === 'string' && part !== '',
            );
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')}` : '[workflow] agent';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => (s(data, 'kind') === 'finished' ? s(data, 'outcome') : undefined),
        },
    },
    'workflow.steering': {
        description: 'A steering command was acknowledged for a workflow action boundary.',
        fields: [
            field('runId', 'Run'),
            field('actionId', 'Action'),
            field('operation', 'Operation'),
            field('actor', 'Actor'),
            field('accepted', 'Accepted'),
            field('state', 'State'),
            field('reason', 'Reason'),
        ],
        summary: (input) => {
            const name = humanWorkflowTitle(input);
            const operation = s(input.data, 'operation');
            const parts = [name, operation !== undefined ? `steering ${operation}` : 'steering'].filter(
                (part): part is string => typeof part === 'string' && part !== '',
            );
            return parts.length > 0 ? `[workflow] ${parts.join(' · ')}` : '[workflow] steering';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => {
                const reason = s(data, 'reason');
                if (reason !== undefined) return reason;
                const accepted = at(data, 'accepted');
                if (accepted === true) return 'accepted';
                if (accepted === false) return 'rejected';
                return s(data, 'state');
            },
        },
    },

    // ── api ───────────────────────────────────────────────────────────────
    'api.request.error': {
        description: 'An API request failed, naming the method, path, and status or error code.',
        fields: [
            field('method', 'Method'),
            field('path', 'Path'),
            field('status', 'Status'),
            field('code', 'Code'),
            field('requestId', 'Request'),
            field('error', 'Error'),
        ],
        summary: ({ data }) => {
            const method = s(data, 'method');
            const path = s(data, 'path');
            return method !== undefined && path !== undefined ? `[api] ${method} ${path}` : '[api] request error';
        },
        outcome: {
            support: 'derived',
            derive: ({ data }) => s(data, 'error') ?? s(data, 'code') ?? n(data, 'status'),
        },
    },

    // ── bus ───────────────────────────────────────────────────────────────
    'bus.emit.done': {
        description: 'An event was emitted to its handlers on the event bus.',
        fields: [field('event', 'Event'), field('handlers', 'Handlers'), field('durationMs', 'Duration (ms)')],
        summary: ({ data }) => {
            const event = s(data, 'event');
            return event !== undefined ? `[bus] ${event} emitted` : '[bus] event emitted';
        },
        outcome: derivedFromValue('handlers'),
    },
    'bus.emit.noop': {
        description: 'An event was emitted but had no registered handlers.',
        fields: [field('event', 'Event'), field('handlers', 'Handlers'), field('durationMs', 'Duration (ms)')],
        summary: ({ data }) => {
            const event = s(data, 'event');
            return event !== undefined ? `[bus] ${event} had no handlers` : '[bus] event had no handlers';
        },
        outcome: derivedFromValue('handlers'),
    },
    'bus.handler.error': {
        description: 'An event-bus handler threw an error while processing an event.',
        fields: [
            field('event', 'Event'),
            field('handlers', 'Handlers'),
            field('durationMs', 'Duration (ms)'),
            field('error', 'Error'),
        ],
        summary: ({ data }) => {
            const event = s(data, 'event');
            return event !== undefined ? `[bus] ${event} handler error` : '[bus] handler error';
        },
        outcome: derivedFrom('error'),
    },
    'bus.handler.async.enqueued': {
        description: 'An event-bus handler was enqueued for asynchronous processing.',
        fields: [field('event', 'Event'), field('handlers', 'Handlers')],
        summary: ({ data }) => {
            const event = s(data, 'event');
            return event !== undefined ? `[bus] ${event} handlers enqueued` : '[bus] handlers enqueued';
        },
        outcome: derivedFromValue('handlers'),
    },

    // ── decision ────────────────────────────────────────────────────────────
    // Fixed order: start → (success | failure) → end, or rejected alone.
    // Payloads are metadata-only; retained fields survive projection as bounded scalars.
    'decision.start': {
        description: 'A decision invocation began — a maker is about to be asked.',
        fields: [
            field('decisionId', 'Decision'),
            field('type', 'Type'),
            field('maker', 'Maker'),
            field('makerSource', 'Maker source'),
            field('catalogLayer', 'Catalog layer'),
            field('minConfidence', 'Min confidence'),
        ],
        retain: [
            field('invocationId', 'Invocation'),
            field('caller', 'Caller'),
            field('inputKeys', 'Input keys'),
            field('evidenceDigest', 'Evidence digest'),
            field('correlation.runId', 'Run'),
            field('correlation.workflowName', 'Workflow'),
            field('correlation.nodeId', 'Node'),
            field('correlation.wbs', 'WBS'),
        ],
        summary: ({ data }) => {
            const id = s(data, 'decisionId');
            const maker = s(data, 'maker');
            return maker !== undefined
                ? `[decision] ${id ?? 'decision'} asking ${maker}`
                : `[decision] ${id ?? 'decision'} asking maker`;
        },
        outcome: unsupported,
    },
    'decision.success': {
        description: 'A decision invocation returned an accepted model answer (no fallback).',
        fields: [
            field('decisionId', 'Decision'),
            field('value', 'Answer'),
            field('confidence', 'Confidence'),
            field('maker', 'Maker'),
        ],
        retain: [
            field('invocationId', 'Invocation'),
            field('caller', 'Caller'),
            field('correlation.runId', 'Run'),
            field('correlation.workflowName', 'Workflow'),
            field('correlation.nodeId', 'Node'),
            field('correlation.wbs', 'WBS'),
        ],
        summary: ({ data }) => {
            const id = s(data, 'decisionId');
            const value = s(data, 'value');
            return value !== undefined
                ? `[decision] ${id ?? 'decision'} answered ${value}`
                : `[decision] ${id ?? 'decision'} answered`;
        },
        outcome: derivedFromValue('value'),
    },
    'decision.failure': {
        description: 'A decision invocation served the declared fallback instead of a model answer.',
        fields: [
            field('decisionId', 'Decision'),
            field('reason', 'Reason'),
            field('fallbackValue', 'Fallback'),
            field('confidence', 'Confidence'),
            field('maker', 'Maker'),
            field('error', 'Error'),
        ],
        retain: [
            field('invocationId', 'Invocation'),
            field('caller', 'Caller'),
            field('correlation.runId', 'Run'),
            field('correlation.workflowName', 'Workflow'),
            field('correlation.nodeId', 'Node'),
            field('correlation.wbs', 'WBS'),
        ],
        summary: ({ data }) => {
            const id = s(data, 'decisionId');
            const reason = s(data, 'reason');
            return reason !== undefined
                ? `[decision] ${id ?? 'decision'} fell back (${reason})`
                : `[decision] ${id ?? 'decision'} fell back`;
        },
        outcome: derivedFromValue('reason'),
    },
    'decision.end': {
        description: 'A decision invocation finished, with the outcome source and wall-clock duration.',
        fields: [
            field('decisionId', 'Decision'),
            field('durationMs', 'Duration ms'),
            field('value', 'Answer'),
            field('source', 'Source'),
            field('reason', 'Reason'),
            field('maker', 'Maker'),
            field('confidence', 'Confidence'),
        ],
        retain: [
            field('invocationId', 'Invocation'),
            field('caller', 'Caller'),
            field('correlation.runId', 'Run'),
            field('correlation.workflowName', 'Workflow'),
            field('correlation.nodeId', 'Node'),
            field('correlation.wbs', 'WBS'),
        ],
        summary: ({ data }) => {
            const id = s(data, 'decisionId');
            const source = s(data, 'source');
            return source !== undefined
                ? `[decision] ${id ?? 'decision'} finished via ${source}`
                : `[decision] ${id ?? 'decision'} finished`;
        },
        outcome: derivedFromValue('reason'),
    },
    // 1263 R2: what actually happened after the decision, recorded by the caller that observed it.
    'evolution.promoted': {
        description: 'A Canary Watch window completed without regression and the promotion was locked.',
        fields: [field('proposalId', 'Proposal'), field('trialId', 'Trial'), field('targetPath', 'Target')],
        retain: [field('targetPath', 'Target')],
        summary: ({ data }) =>
            `[evolution] promoted ${s(data, 'targetPath') ?? 'target'} (${s(data, 'proposalId') ?? '?'})`,
        outcome: { support: 'unsupported' },
    },
    'evolution.rollback': {
        description: 'A promoted candidate regressed inside its Canary Watch window and was rolled back.',
        fields: [field('proposalId', 'Proposal'), field('trialId', 'Trial'), field('targetPath', 'Target')],
        retain: [field('targetPath', 'Target')],
        summary: ({ data }) =>
            `[evolution] rolled back ${s(data, 'targetPath') ?? 'target'} (${s(data, 'proposalId') ?? '?'})`,
        outcome: { support: 'unsupported' },
    },

    'decision.outcome': {
        description: 'A recorded outcome for a served decision invocation (fixed, not-fixed, a review severity, …).',
        fields: [
            field('decisionId', 'Decision'),
            field('invocationId', 'Invocation'),
            field('outcome', 'Outcome'),
            field('source', 'Source'),
        ],
        retain: [field('source', 'Source')],
        summary: ({ data }) => {
            const id = s(data, 'decisionId');
            const outcome = s(data, 'outcome');
            return outcome !== undefined
                ? `[decision] ${id ?? 'decision'} outcome ${outcome}`
                : `[decision] ${id ?? 'decision'} outcome recorded`;
        },
        outcome: derivedFromValue('outcome'),
    },
    'decision.rejected': {
        description: 'A caller mistake refused a decision before any maker call (unknown id, maker, or parse).',
        fields: [
            field('decisionId', 'Decision'),
            field('errorKind', 'Error kind'),
            field('message', 'Message'),
            field('maker', 'Maker'),
        ],
        retain: [
            field('invocationId', 'Invocation'),
            field('caller', 'Caller'),
            field('correlation.runId', 'Run'),
            field('correlation.workflowName', 'Workflow'),
            field('correlation.nodeId', 'Node'),
            field('correlation.wbs', 'WBS'),
        ],
        summary: ({ data }) => {
            const id = s(data, 'decisionId');
            const kind = s(data, 'errorKind');
            return kind !== undefined
                ? `[decision] ${id ?? 'decision'} rejected (${kind})`
                : `[decision] ${id ?? 'decision'} rejected`;
        },
        outcome: derivedFromValue('errorKind'),
    },

    // ── mcp / auth (task 1376 — embedded MCP protocol surfaces) ──────────
    'mcp.tool.called': {
        description:
            'An embedded MCP tool call completed, naming the tool, its argument keys (never values) and duration.',
        fields: [
            field('tool', 'Tool'),
            field('argKeys', 'Argument keys'),
            field('durationMs', 'Duration (ms)'),
            field('origin', 'Origin'),
            field('access', 'Access'),
            field('via', 'Delivered via'),
            field('actor', 'Actor'),
        ],
        retain: [field('wbs', 'WBS'), field('runId', 'Run')],
        summary: ({ data }) => {
            const tool = s(data, 'tool');
            const duration = n(data, 'durationMs');
            return tool !== undefined
                ? `[mcp] ${tool} ok${duration !== undefined ? ` ${duration}ms` : ''}`
                : '[mcp] tool call';
        },
        outcome: derivedFrom('outcome'),
    },
    'mcp.tool.failed': {
        description:
            'An embedded MCP tool call threw: the derived error code and the redacted message, never argument values.',
        fields: [
            field('tool', 'Tool'),
            field('argKeys', 'Argument keys'),
            field('durationMs', 'Duration (ms)'),
            field('errorCode', 'Error code'),
            field('error', 'Error'),
            field('origin', 'Origin'),
            field('access', 'Access'),
            field('via', 'Delivered via'),
        ],
        retain: [field('actor', 'Actor'), field('wbs', 'WBS'), field('runId', 'Run')],
        summary: ({ data }) => {
            const tool = s(data, 'tool');
            const duration = n(data, 'durationMs');
            return tool !== undefined
                ? `[mcp] ${tool} failed${duration !== undefined ? ` ${duration}ms` : ''}`
                : '[mcp] tool failure';
        },
        outcome: derivedFrom('errorCode'),
    },
    'mcp.resource.read': {
        description:
            'An embedded MCP spur:// resource read finished, naming the uri, duration and the error code on failure.',
        fields: [field('uri', 'URI'), field('durationMs', 'Duration (ms)'), field('errorCode', 'Error code')],
        summary: ({ data }) => {
            const uri = s(data, 'uri');
            const duration = n(data, 'durationMs');
            return uri !== undefined
                ? `[mcp] read ${uri}${duration !== undefined ? ` ${duration}ms` : ''}`
                : '[mcp] resource read';
        },
        outcome: derivedFrom('outcome'),
    },
    // 1446 R2: one lifecycle row per discovery/catalog request. Metadata only — counts, the
    // resolved namespace and transport identity; the catalog body never enters a payload.
    'mcp.server.discovered': {
        description:
            'An MCP client completed discovery of this server, naming the namespace, the delivering hop and the caller.',
        fields: [
            field('namespace', 'Namespace'),
            field('via', 'Delivered via'),
            field('actor', 'Actor'),
            field('durationMs', 'Duration (ms)'),
        ],
        summary: ({ data }) => {
            const via = s(data, 'via');
            const duration = n(data, 'durationMs');
            return `[mcp] discovered${via !== undefined ? ` via ${via}` : ''}${duration !== undefined ? ` ${duration}ms` : ''}`;
        },
        outcome: unsupported,
    },
    'mcp.tools.listed': {
        description: 'An MCP client listed the tool catalog, naming the built-in and workflow tool counts it received.',
        fields: [
            field('toolCount', 'Tools'),
            field('builtinCount', 'Built-in tools'),
            field('workflowCount', 'Workflow tools'),
            field('namespace', 'Namespace'),
            field('via', 'Delivered via'),
            field('actor', 'Actor'),
            field('durationMs', 'Duration (ms)'),
        ],
        summary: ({ data }) => {
            const count = n(data, 'toolCount');
            const duration = n(data, 'durationMs');
            return `[mcp] listed ${count ?? 0} tools${duration !== undefined ? ` ${duration}ms` : ''}`;
        },
        outcome: unsupported,
    },
    'mcp.resources.listed': {
        description: 'An MCP client listed the resource catalog, naming how many `spur://` resources it received.',
        fields: [
            field('resourceCount', 'Resources'),
            field('via', 'Delivered via'),
            field('actor', 'Actor'),
            field('durationMs', 'Duration (ms)'),
        ],
        summary: ({ data }) => {
            const count = n(data, 'resourceCount');
            return `[mcp] listed ${count ?? 0} resources`;
        },
        outcome: unsupported,
    },
    'auth.denied': {
        description:
            'A bearer-authenticated protocol surface refused a request; the reason is structural (missing/mismatch/unset), never token material.',
        fields: [field('surface', 'Surface'), field('reason', 'Reason'), field('path', 'Path')],
        summary: ({ data }) => {
            const surface = s(data, 'surface');
            const reason = s(data, 'reason');
            if (surface !== undefined && reason !== undefined) return `[auth] ${surface} denied (${reason})`;
            return '[auth] request denied';
        },
        outcome: derivedFrom('reason'),
    },

    // ── a2a (task 1377 — A2A listener intake and cancellation) ───────────
    'a2a.message.received': {
        description:
            'An authenticated A2A SendMessage resolved into one inbox request, naming the member, message id and the inbox dedup outcome.',
        fields: [
            field('member', 'Member'),
            field('messageId', 'Message id'),
            field('requestKey', 'Request key'),
            field('outcome', 'Outcome'),
            field('inboxMessageId', 'Inbox message'),
        ],
        summary: ({ data }) => {
            const member = s(data, 'member');
            const messageId = s(data, 'messageId');
            const outcome = s(data, 'outcome');
            const detail = outcome !== undefined ? ` (${outcome})` : '';
            return member !== undefined && messageId !== undefined
                ? `[a2a] ${member} received ${messageId}${detail}`
                : '[a2a] message received';
        },
        outcome: derivedFrom('outcome'),
    },
    'a2a.task.cancelled': {
        description:
            'An accepted A2A CancelTask recorded its cancel intent, naming the run it targeted and whether that run actually stopped.',
        fields: [
            field('member', 'Member'),
            field('taskId', 'Task id'),
            field('runId', 'Run id'),
            field('runStopped', 'Run stopped'),
        ],
        summary: ({ data }) => {
            const member = s(data, 'member');
            const taskId = s(data, 'taskId');
            const stopped = data?.runStopped === true ? 'run stopped' : 'no run stopped';
            return member !== undefined && taskId !== undefined
                ? `[a2a] ${member} cancelled ${taskId} (${stopped})`
                : `[a2a] task cancelled (${stopped})`;
        },
        outcome: derivedFrom('taskId'),
    },
} satisfies Record<SystemEventName, SystemEventPresenterSpec>;

/**
 * Last-resort catalog default when the producer payload has no `severity`.
 * Producers in ts-libs stamp severity at emit time; do not grow this heuristic.
 */
function inferSeverity(name: string): SystemEventSeverity {
    if (/(?:failed|error|denied)$/.test(name)) return 'error';
    if (/(?:retrying|paused|dropped)$/.test(name)) return 'warning';
    return 'info';
}

/** Resolve a base policy entry into a full catalog entry whose presentation
 * (description + retained fields) comes from its matching presenter. */
function resolveCatalogEntry(base: BaseCatalogEntry): SystemEventCatalogEntry {
    const profile = SOURCE_PROFILES[base.source];
    const presenter = SYSTEM_EVENT_PRESENTERS[base.name as SystemEventName];
    return {
        name: base.name,
        prefix: base.name.split('.')[0] ?? base.name,
        source: base.source,
        // The catalog flags describe *capability*. The runtime consults
        // `tier` to decide whether to actually persist/stream — the tap
        // and SSE module don't rely on these flags, only on `tier` and
        // the runtime configuration (SPUR_DIAGNOSTIC_EVENTS).
        tier: base.tier,
        persisted: true,
        streamed: true,
        payloadPolicy: base.payloadPolicy,
        renderer: base.renderer,
        ...profile,
        // Producer attribution override: entries emitted by a Spur-owned
        // bridge (e.g. agent.invoke.escalated) attribute the spur package
        // rather than the ts-lib that owns the family (0545 R2).
        ...(base.producer !== undefined
            ? { producerPackage: base.producer.package, subsystem: base.producer.subsystem }
            : {}),
        severity: inferSeverity(base.name),
        description: presenter.description,
        metadataFields: presenter.retain
            ? [...presenter.fields, ...presenter.retain.filter((r) => !presenter.fields.some((f) => f.path === r.path))]
            : presenter.fields,
        remediationKind: profile.remediationKind,
    };
}

/**
 * Board-observable system-event catalog.
 *
 * This is the single source for events persisted by the `system_events` tap and
 * streamed over `/api/events/planning`. Generic EventBus instances remain local
 * primitives; only events registered here are part of the Board contract.
 *
 * Tier rules:
 *
 * - `default`: shown in `System Events` without extra runtime config.
 * - `diagnostic`: only persisted/streamed when the server's diagnostic
 *   system-events toggle (`SPUR_DIAGNOSTIC_EVENTS` / `--diagnostic-events`) is on.
 *   Diagnostic entries still appear in metadata so the UI can render them
 *   when permitted.
 *
 * Presentation (description, retained fields, summary, outcome) is per-event in
 * {@link SYSTEM_EVENT_PRESENTERS}; this resolved array only mirrors it onto the
 * catalog shape the tap/SSE/Board consume.
 */
export const SYSTEM_EVENT_CATALOG: readonly SystemEventCatalogEntry[] = BASE_CATALOG.map(resolveCatalogEntry);

/** Flat list of every event name in {@link SYSTEM_EVENT_CATALOG}, in declaration order. */
export const SYSTEM_EVENT_NAMES: string[] = SYSTEM_EVENT_CATALOG.map((entry) => entry.name);
/** Subset of {@link SYSTEM_EVENT_NAMES} persisted/streamed by default — i.e.,
 * the `default` tier only. Diagnostic entries opt in via the runtime toggle. */
export const SYSTEM_EVENT_PERSISTED_NAMES: string[] = SYSTEM_EVENT_CATALOG.filter(
    (entry) => entry.tier === 'default',
).map((entry) => entry.name);
/** Subset of {@link SYSTEM_EVENT_NAMES} streamed by default — same as
 * {@link SYSTEM_EVENT_PERSISTED_NAMES}; tap and SSE filter re-derive when the
 * diagnostic toggle is on. */
export const SYSTEM_EVENT_STREAMED_NAMES: string[] = SYSTEM_EVENT_CATALOG.filter(
    (entry) => entry.tier === 'default',
).map((entry) => entry.name);
/** Unique event-name prefixes used to bucket events in {@link SYSTEM_EVENT_CATALOG}. */
export const SYSTEM_EVENT_PREFIXES: string[] = Array.from(new Set(SYSTEM_EVENT_CATALOG.map((entry) => entry.prefix)));
/** Subset of {@link SYSTEM_EVENT_NAMES} visible without diagnostic toggle enabled. */
export const SYSTEM_EVENT_DEFAULT_NAMES: string[] = SYSTEM_EVENT_CATALOG.filter(
    (entry) => entry.tier === 'default',
).map((entry) => entry.name);
/** Subset of {@link SYSTEM_EVENT_NAMES} visible only when diagnostic toggle is on. */
export const SYSTEM_EVENT_DIAGNOSTIC_NAMES: string[] = SYSTEM_EVENT_CATALOG.filter(
    (entry) => entry.tier === 'diagnostic',
).map((entry) => entry.name);

/** Compatibility alias while older imports migrate to SYSTEM_EVENT_NAMES. */
export const PLANNING_EVENT_NAMES = SYSTEM_EVENT_NAMES;

/** Public metadata safe to return from API responses. */
export interface SystemEventCatalogMetadata {
    name: string;
    prefix: string;
    source: SystemEventSource;
    tier: SystemEventTier;
    renderer: string;
    producerPackage: SystemEventProducerPackage;
    subsystem: string;
    severity: SystemEventSeverity;
    description: string;
    metadataFields: readonly SystemEventMetadataField[];
    remediationKind: SystemEventRemediationKind;
}

/** Public-facing projection of {@link SYSTEM_EVENT_CATALOG} with payload fields stripped for API responses. */
export const SYSTEM_EVENT_CATALOG_METADATA: SystemEventCatalogMetadata[] = SYSTEM_EVENT_CATALOG.map(
    ({
        name,
        prefix,
        source,
        tier,
        renderer,
        producerPackage,
        subsystem,
        severity,
        description,
        metadataFields,
        remediationKind,
    }) => ({
        name,
        prefix,
        source,
        tier,
        renderer,
        producerPackage,
        subsystem,
        severity,
        description,
        metadataFields,
        remediationKind,
    }),
);

/** Look up the catalog entry for a given event name; returns `undefined` when the name is unregistered. */
export function systemEventCatalogEntry(name: string): SystemEventCatalogEntry | undefined {
    return SYSTEM_EVENT_CATALOG.find((entry) => entry.name === name);
}
