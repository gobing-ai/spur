import type { AgentRunCorrelation, TurnCorrelation, TurnOutcome } from '@gobing-ai/ts-ai-runner';
import type { ProcessOutputChunk } from '@gobing-ai/ts-runtime';
import { type NormalizedAgentUsage, unavailableAgentUsage } from '../services/agent-usage';

const MAX_CHUNK_CHARS = 4096;
const MAX_PENDING_CHUNKS = 64;
const SECRET_PATTERN = /(?:\bsk-[a-z0-9_-]{8,}|(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S+|\bbearer\s+\S+)/gi;

/** Versioned identity shared by every event in one agent execution. */
export interface AgentExecutionBase {
    readonly schemaVersion: 1;
    readonly eventId: string;
    readonly sequence: number;
    readonly runId: string;
    readonly executionId: string;
    readonly actionId?: string;
    readonly at: string;
    /** OS subprocess pid when known (may be absent for buffered/pipe runs). */
    readonly pid?: number;
    /** Producer-owned observability severity. */
    readonly severity?: 'info' | 'warning' | 'error';
}

/** Bounded capability attestation evidence entry (task 0706 R7). Mirrors the shared compare module's evaluation entry. */
export interface CapabilityEvidenceEntry {
    axis: string;
    required?: 'available' | 'enforced';
    state: 'enforced' | 'available' | 'unavailable' | 'unknown';
    provenance: 'native-known' | 'operator-configured' | 'unattested';
    satisfied: boolean;
}

/**
 * Routing decision attribution for one agent dispatch (task 0545 R1/R2).
 * Built from the resolution funnel result — role, resolved tier, resolved
 * executor, and selection source are recorded where they are decided, never
 * re-derived downstream. Carries identifiers/tiers only (R4): no prompt text,
 * command line, or configured secret value.
 */
export interface AgentRoutingAttribution {
    /** Role selector that produced this resolution (source `role`). */
    role?: string;
    /** Resolved capability tier. */
    tier: string;
    /** Resolved executor name. */
    executor: string;
    /** How the executor was selected: role resolution, explicit pin, agent.default, stage, phase, or priority. */
    source: 'role' | 'explicit' | 'default' | 'phase' | 'stage' | 'priority';
    /** Resolved model override (0679 R7). Absent when the executor pins no model —
     * recorded absent rather than a placeholder. */
    model?: string;
    /**
     * Capability attestation evidence for this dispatch (task 0706 R7): the
     * stage's declared requirements evaluated against the resolved executor's
     * attestation, closed-axis ordered. Bounded identifiers/states only.
     * Present only when the stage declared `requiresCapabilities`.
     */
    capabilities?: readonly CapabilityEvidenceEntry[];
}

/** Emitted after agent/model/invocation resolution and before process dispatch. */
export interface AgentExecutionStartedEvent extends AgentExecutionBase {
    readonly kind: 'started';
    readonly agent: string;
    readonly model?: string;
    readonly invocation: string;
    readonly timeoutMs?: number;
    /** Routing decision that produced this dispatch (task 0545 R1); absent for resolutions without a tier/executor. */
    readonly routing?: AgentRoutingAttribution;
}

/** One bounded, redacted stdout or stderr chunk observed during execution. */
export interface AgentExecutionOutputEvent extends AgentExecutionBase {
    readonly kind: 'output';
    readonly stream: 'stdout' | 'stderr';
    readonly chunk: string;
}

/** Periodic liveness projection for an active agent execution. */
export interface AgentExecutionHeartbeatEvent extends AgentExecutionBase {
    readonly kind: 'heartbeat';
    readonly elapsedMs: number;
    readonly timeoutMs?: number;
}

/** Backpressure telemetry reporting output chunks discarded by the bounded relay. */
export interface AgentExecutionDroppedEvent extends AgentExecutionBase {
    readonly kind: 'dropped';
    readonly chunks: number;
}

/**
 * Named phase mark inside one dispatch (task 1273). Phases are boundary marks
 * (`process-ready`, `first-output`, `terminal`), not state — the KPI driver
 * joins them by run/execution identity and never infers a state machine.
 */
export interface AgentExecutionPhaseEvent extends AgentExecutionBase {
    readonly kind: 'phase';
    readonly phase: string;
    /** In-process monotonic offset from dispatch start (ms); absent before start. */
    readonly monotonicMs?: number;
}

/** Terminal execution outcome with timing, signal, and explicit usage availability. */
export interface AgentExecutionFinishedEvent extends AgentExecutionBase {
    readonly kind: 'finished';
    readonly outcome: 'done' | 'failed' | 'cancelled';
    readonly exitCode: number | null;
    readonly durationMs: number;
    readonly signal?: string;
    /**
     * Normalized usage (task 0707 R3): `unavailable` stays `unavailable` — the
     * dispatch lifecycle has no structured usage source today, so the producer
     * emits the honest unavailable shape and never a zero.
     */
    readonly usage: NormalizedAgentUsage;
    readonly reason?: string;
}

/** Canonical lifecycle event union shared by direct and workflow agent dispatch. */
export type AgentExecutionEvent =
    | AgentExecutionStartedEvent
    | AgentExecutionOutputEvent
    | AgentExecutionHeartbeatEvent
    | AgentExecutionDroppedEvent
    | AgentExecutionPhaseEvent
    | AgentExecutionFinishedEvent;

function executionSeverity(detail: {
    kind: AgentExecutionEvent['kind'];
    outcome?: string;
}): 'info' | 'warning' | 'error' {
    if (detail.kind === 'dropped') return 'warning';
    if (detail.kind === 'finished') {
        if (detail.outcome === 'failed') return 'error';
        if (detail.outcome === 'cancelled') return 'warning';
    }
    return 'info';
}

/** Best-effort synchronous observer invoked by the asynchronous lifecycle relay. */
export type AgentExecutionObserver = (event: AgentExecutionEvent) => void;

/**
 * The attempt an executor is about to spawn (task 1260 R3): the identity a `beforeDispatch` policy
 * check must inspect. The loop may replace the executor between attempts, so a workflow-level
 * independence policy cannot read a pre-dispatch pin — it reads this.
 */
export interface DispatchAttemptIdentity {
    /** Canonical agent name for this attempt. */
    agent: string;
    /** Executor profile name that won this attempt (absent for a bare-binary pin). */
    executor?: string;
    /** Model this attempt will dispatch with, when one was selected. */
    model?: string;
}

/**
 * What one executor knows about the dispatch it is about to start (task 1275). The warm-turn
 * dispatcher pins the rest (member, owner epoch, occupant generation) when the loop builds it —
 * those are loop-lifetime facts the executor never owns.
 */
export interface WarmTurnContext {
    agent: string;
    prompt: string;
    cwd: string;
    /** The resolved role for THIS attempt; a role in `FRESH_SESSION_ROLES` never reuses a worker. */
    role: string;
    model?: string;
    correlation: TurnCorrelation;
    /** Effective per-attempt budget, shared with the ordinary CLI executor. */
    timeoutMs?: number;
    signal?: AbortSignal;
    onOutput?: (chunk: string) => void;
}

/**
 * Why a keyed request fell back to resume/one-shot BEFORE acceptance (G74 R5). After acceptance
 * there is no fallback: the outcome is either certified or left uncertain.
 */
export type WarmFallbackReason =
    | 'unsupported-agent'
    | 'unqualified-version'
    | 'spawn-failed'
    | 'handshake-failed'
    | 'fresh-role'
    | 'not-started';

/** One turn's result: a warm outcome to map, or a named pre-acceptance fallback. */
export type WarmTurnDispatch =
    | { kind: 'warm'; outcome: TurnOutcome }
    | { kind: 'fallback'; reason: WarmFallbackReason; detail?: string };

/** Optional correlation, cancellation, observation, and heartbeat controls for one dispatch. */
export interface AgentExecutionOptions {
    /** Recheck dispatch authority after resolution/probes and before each subprocess starts. */
    beforeDispatch?: (attempt: DispatchAttemptIdentity) => Promise<void>;
    /**
     * Correlated warm-turn dispatch (task 1275): when present, an eligible keyed request runs its
     * turn on a reused worker instead of spawning a fresh process. Absent → today's path exactly.
     */
    readonly dispatchTurn?: (context: WarmTurnContext) => Promise<WarmTurnDispatch>;
    readonly correlation?: AgentRunCorrelation;
    readonly signal?: AbortSignal;
    readonly observer?: AgentExecutionObserver;
    readonly heartbeatMs?: number;
}

interface LifecycleStart {
    agent: string;
    model?: string;
    invocation: string;
    timeoutMs?: number;
    /** Routing decision attribution for this dispatch (task 0545 R1). */
    routing?: AgentRoutingAttribution;
}

interface LifecycleFinish {
    exitCode: number | null;
    durationMs: number;
    signal?: string;
    reason?: string;
    /** Structured usage when the dispatch layer measured one (0707 R3); else unavailable. */
    usage?: NormalizedAgentUsage;
}

/**
 * Per-dispatch lifecycle with a bounded asynchronous output relay.
 *
 * Child-stream callbacks only sanitize and enqueue. Observer work runs in
 * microtasks, so a terminal/file sink cannot apply backpressure to the child.
 */
export class AgentExecutionLifecycle {
    private sequence = 0;
    private readonly correlation: AgentRunCorrelation;
    private readonly queue: AgentExecutionOutputEvent[] = [];
    private draining = false;
    private dropped = 0;
    private heartbeat: ReturnType<typeof setInterval> | undefined;
    private startedAt = 0;
    private startedMonotonic = 0;
    private firstOutputAt: number | undefined;
    private timeoutMs: number | undefined;
    private pid: number | undefined;
    private readonly outputCarry: Record<ProcessOutputChunk['stream'], string> = { stdout: '', stderr: '' };

    constructor(
        private readonly observer: AgentExecutionObserver | undefined,
        correlation: AgentRunCorrelation | undefined,
        private readonly secrets: readonly string[],
        private readonly heartbeatMs = 30_000,
    ) {
        this.correlation = correlation ?? {
            runId: crypto.randomUUID(),
            executionId: crypto.randomUUID(),
        };
    }

    get identity(): AgentRunCorrelation {
        return this.correlation;
    }

    /**
     * Record the OS pid of the dispatched subprocess. Every event emitted after
     * this call carries it, so progress lines can name the process while it is
     * still running. Called from the executor's spawn observer; ignored for
     * dispatches that never report one, which keeps `pid` genuinely optional.
     */
    setPid(pid: number): void {
        if (Number.isInteger(pid) && pid > 0) {
            if (this.pid === pid) return;
            this.pid = pid;
            // Task 1273: the dispatch is on the wire — first spawn of this execution.
            this.phase('process-ready');
        }
    }

    /**
     * Emit a named phase mark (task 1273). Monotonic offsets are only defined
     * after `start` — durations stay inside one clock domain, never mixed with
     * wall-clock UTC stamps from other processes.
     */
    phase(name: string): void {
        this.emit({
            kind: 'phase',
            phase: name,
            ...(this.startedMonotonic > 0
                ? { monotonicMs: Math.max(0, Math.round(performance.now() - this.startedMonotonic)) }
                : {}),
        });
    }

    start(detail: LifecycleStart): void {
        this.startedAt = Date.now();
        this.startedMonotonic = performance.now();
        this.timeoutMs = detail.timeoutMs;
        this.emit({
            kind: 'started',
            agent: redactAndBound(detail.agent, this.secrets, 256),
            ...(detail.model !== undefined ? { model: redactAndBound(detail.model, this.secrets, 256) } : {}),
            invocation: redactAndBound(detail.invocation, this.secrets, 512),
            ...(detail.timeoutMs !== undefined ? { timeoutMs: detail.timeoutMs } : {}),
            ...(detail.routing !== undefined ? { routing: detail.routing } : {}),
        });
        if (!this.observer || this.heartbeatMs <= 0) return;
        this.heartbeat = setInterval(() => {
            // Output events receive their sequence when the producer enqueues them.
            // Drain them before emitting a later heartbeat so observer delivery
            // order remains consistent with the event sequence.
            this.drain();
            this.emit({
                kind: 'heartbeat',
                elapsedMs: Math.max(0, Date.now() - this.startedAt),
                ...(this.timeoutMs !== undefined ? { timeoutMs: this.timeoutMs } : {}),
            });
        }, this.heartbeatMs);
        this.heartbeat.unref?.();
    }

    observe(output: ProcessOutputChunk): void {
        if (!this.observer) return;
        const combined = this.outputCarry[output.stream] + output.chunk;
        const { ready, carry } = redactStreamingValue(combined, this.secrets);
        this.outputCarry[output.stream] = carry;
        if (ready === '') return;
        this.enqueueOutput(output.stream, ready);
    }

    finish(detail: LifecycleFinish): void {
        if (this.heartbeat !== undefined) clearInterval(this.heartbeat);
        this.heartbeat = undefined;
        for (const stream of ['stdout', 'stderr'] as const) {
            const carry = this.outputCarry[stream];
            this.outputCarry[stream] = '';
            if (carry !== '') this.enqueueOutput(stream, redactAndBound(carry, this.secrets, MAX_CHUNK_CHARS));
        }
        this.drain();
        if (this.dropped > 0) {
            this.emit({ kind: 'dropped', chunks: this.dropped });
            this.dropped = 0;
        }
        // Task 1273: terminal phase precedes the finished outcome event so the
        // KPI driver can close a trial on the phase name alone.
        this.phase('terminal');
        const cancelled = detail.signal !== undefined || detail.reason === 'cancelled';
        this.emit({
            kind: 'finished',
            outcome: cancelled ? 'cancelled' : detail.exitCode === 0 ? 'done' : 'failed',
            exitCode: detail.exitCode,
            durationMs: detail.durationMs,
            ...(detail.signal !== undefined ? { signal: detail.signal } : {}),
            usage: detail.usage ?? unavailableAgentUsage(),
            ...(detail.reason !== undefined ? { reason: redactAndBound(detail.reason, this.secrets, 512) } : {}),
        });
    }

    private enqueueOutput(stream: ProcessOutputChunk['stream'], chunk: string): void {
        if (this.firstOutputAt === undefined) {
            // Task 1273: the first delivered output chunk — model-to-stream latency mark.
            this.firstOutputAt = Date.now();
            this.phase('first-output');
        }
        if (this.queue.length >= MAX_PENDING_CHUNKS) {
            this.dropped += 1;
            return;
        }
        this.queue.push(
            this.makeEvent({
                kind: 'output',
                stream,
                chunk: redactAndBound(chunk, this.secrets, MAX_CHUNK_CHARS),
            }),
        );
        this.scheduleDrain();
    }

    private scheduleDrain(): void {
        if (this.draining) return;
        this.draining = true;
        queueMicrotask(() => this.drain());
    }

    private drain(): void {
        this.draining = false;
        while (this.queue.length > 0) {
            const event = this.queue.shift();
            if (event !== undefined) this.deliver(event);
        }
    }

    private emit(
        detail:
            | Omit<AgentExecutionStartedEvent, keyof AgentExecutionBase>
            | Omit<AgentExecutionOutputEvent, keyof AgentExecutionBase>
            | Omit<AgentExecutionHeartbeatEvent, keyof AgentExecutionBase>
            | Omit<AgentExecutionDroppedEvent, keyof AgentExecutionBase>
            | Omit<AgentExecutionPhaseEvent, keyof AgentExecutionBase>
            | Omit<AgentExecutionFinishedEvent, keyof AgentExecutionBase>,
    ): void {
        this.deliver(this.makeEvent(detail) as AgentExecutionEvent);
    }

    private makeEvent<T extends { kind: AgentExecutionEvent['kind'] }>(detail: T): T & AgentExecutionBase {
        this.sequence += 1;
        return {
            ...detail,
            schemaVersion: 1,
            eventId: crypto.randomUUID(),
            sequence: this.sequence,
            runId: this.correlation.runId,
            executionId: this.correlation.executionId,
            severity: executionSeverity(detail),
            ...(this.correlation.actionId !== undefined ? { actionId: this.correlation.actionId } : {}),
            ...(this.pid !== undefined ? { pid: this.pid } : {}),
            at: new Date().toISOString(),
        };
    }

    private deliver(event: AgentExecutionEvent): void {
        try {
            this.observer?.(event);
        } catch {
            // Lifecycle observation cannot change process semantics.
        }
    }
}

/**
 * Secret values from configured environment entries, excluding trivial values. A plural `*_TOKENS`
 * key holding only digits is a token-count setting (e.g. MAX_THINKING_TOKENS=31999), not a credential;
 * redacting it would rewrite matching digit runs inside numeric output such as timing receipts.
 */
export function configuredSecretValues(env: Record<string, string | undefined>): string[] {
    return Object.entries(env)
        .filter(
            ([key, value]) =>
                /(?:secret|token|password|api[_-]?key|credential)/i.test(key) &&
                (value?.length ?? 0) >= 4 &&
                !(/tokens$/i.test(key) && /^\d+$/.test(value ?? '')),
        )
        .map(([, value]) => value as string);
}

/**
 * Redact known values and common credential forms before applying the size bound.
 * Explicit secrets are applied longest-first via a single combined regex so shorter
 * substring secrets never break longer ones and never corrupt prior `[REDACTED]` markers.
 */
export function redactAndBound(value: string, secrets: readonly string[], maxChars: number): string {
    const orderedSecrets = [...new Set(secrets.filter((s) => s !== ''))].sort((a, b) => b.length - a.length);
    let redacted = value;
    if (orderedSecrets.length > 0) {
        const escaped = orderedSecrets.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const explicitRe = new RegExp(escaped.join('|'), 'g');
        redacted = redacted.replace(explicitRe, '[REDACTED]');
    }
    redacted = redacted.replace(SECRET_PATTERN, '[REDACTED]');
    return redacted.length <= maxChars ? redacted : `${redacted.slice(0, maxChars)}…`;
}

const STREAM_PATTERN_PREFIXES = ['api_key', 'api-key', 'apikey', 'token', 'secret', 'password', 'bearer', 'sk-'];
const STREAM_PATTERN_OPEN_RE =
    /(?:(?:api[_-]?key|token|secret|password)\s*(?:[:=]\s*\S*)?|\bbearer\s+\S*|\bsk-[a-z0-9_-]*)$/i;
const MAX_STREAM_PATTERN_CARRY = 128;

/** Longest suffix of `text` that could still grow into a `SECRET_PATTERN` match in the next chunk. */
function secretPatternCarryLength(text: string): number {
    let carry = 0;
    const openMatch = STREAM_PATTERN_OPEN_RE.exec(text);
    if (openMatch !== null && openMatch[0].length <= MAX_STREAM_PATTERN_CARRY) {
        carry = Math.max(carry, openMatch[0].length);
    }
    const lower = text.toLowerCase();
    for (const prefix of STREAM_PATTERN_PREFIXES) {
        const maxLen = Math.min(prefix.length, lower.length);
        for (let len = 1; len <= maxLen; len += 1) {
            if (!lower.endsWith(prefix.slice(0, len))) continue;
            // Require word boundary (or start of text) before the candidate keyword prefix.
            const prevIdx = lower.length - len - 1;
            if (prevIdx >= 0 && /[a-z0-9_]/i.test(lower[prevIdx] ?? '')) continue;
            carry = Math.max(carry, len);
        }
    }
    return carry;
}

/**
 * Streaming redaction primitive (0901 R5): redacts what is certainly complete and
 * carries back a suffix that could be the prefix of either a configured secret or
 * a pattern-matched credential (`sk-...`, `api_key=...`, `Bearer ...`). The caller
 * holds the carry per stream and flushes it at stream end.
 */
export function redactStreamingValue(value: string, secrets: readonly string[]): { ready: string; carry: string } {
    const orderedSecrets = [...new Set(secrets.filter((s) => s !== ''))].sort((a, b) => b.length - a.length);
    let redacted = value;
    if (orderedSecrets.length > 0) {
        const escaped = orderedSecrets.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        redacted = redacted.replace(new RegExp(escaped.join('|'), 'g'), '[REDACTED]');
    }
    // Hold back any open trailing credential prefix/token BEFORE applying SECRET_PATTERN so a
    // credential split across arbitrary chunk boundaries is redacted as one complete match.
    let carryLength = secretPatternCarryLength(redacted);
    const prefix = carryLength === 0 ? redacted : redacted.slice(0, -carryLength);
    const tail = carryLength === 0 ? '' : redacted.slice(-carryLength);
    const safePrefix = prefix.replace(SECRET_PATTERN, '[REDACTED]');
    const combined = safePrefix + tail;

    for (const secret of orderedSecrets) {
        for (let length = 1; length < secret.length && length <= combined.length; length += 1) {
            if (combined.endsWith(secret.slice(0, length))) carryLength = Math.max(carryLength, length);
        }
    }
    return {
        ready: carryLength === 0 ? combined : combined.slice(0, -carryLength),
        carry: carryLength === 0 ? '' : combined.slice(-carryLength),
    };
}
