/**
 * Bounded routing identity recorded for one completed `agent.run` (R3): the
 * resolved executor plus any declared model override. Persisted under the
 * workflow var `__agentRouting_<node>` as bounded JSON — no prompts, no output.
 */
export interface AgentRoutingIdentity {
    /** Executor entry name that won resolution (post-resolution, R3). */
    agent: string;
    /** Declared model override, when the step set one. */
    model?: string;
    /** 1738: review vendor inferred or declared for the executor (`unknown` when unidentifiable). */
    vendor?: string;
}

/**
 * Review/verify independence policy (task 0710).
 *
 * R1/R2 enforce fresh context at the dispatch boundary; this module owns the
 * pure decision surfaces the runner and tests share:
 *
 * - R3: {@link parseAgentRoutingIdentity} parses the bounded routing evidence a
 *   completed `agent.run` persists under `__agentRouting_<node>`. Malformed or
 *   missing evidence is "unknown", never permissive.
 * - R4: {@link requiresDistinctExecutor} encodes the risk policy — P0/P1 tasks
 *   demand that review/verify resolve a DIFFERENT executor spec than the
 *   implementation stage; lower priorities (and unknown priorities) require
 *   fresh context only, with executor reuse allowed when no alternative exists.
 * - R5: {@link checkExecutorIndependence} evaluates distinctness AFTER routing
 *   and BEFORE dispatch, failing closed with a remedy that names the missing
 *   role/capability configuration.
 */

/** The priority risk tier that demands a distinct reviewer/verifier executor (R4). */
const DISTINCT_EXECUTOR_PRIORITIES = ['P0', 'P1'] as const;

/** True when the task's priority tier requires review/verify on a different executor spec (R4). */
export function requiresDistinctExecutor(priority: unknown): boolean {
    return typeof priority === 'string' && (DISTINCT_EXECUTOR_PRIORITIES as readonly string[]).includes(priority);
}

/**
 * Parse persisted `__agentRouting_<node>` evidence into its identity shape.
 * Returns undefined for missing or malformed values — callers treat that as
 * "cannot prove distinctness" and fail closed when the policy demands it (R5).
 */
export function parseAgentRoutingIdentity(value: unknown): AgentRoutingIdentity | undefined {
    if (typeof value !== 'string' || value.length === 0) return undefined;
    let parsed: unknown;
    try {
        parsed = JSON.parse(value);
    } catch {
        return undefined;
    }
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const record = parsed as Record<string, unknown>;
    if (typeof record.agent !== 'string' || record.agent.length === 0) return undefined;
    return {
        agent: record.agent,
        ...(typeof record.model === 'string' && record.model.length > 0 ? { model: record.model } : {}),
        ...(typeof record.vendor === 'string' && record.vendor.length > 0 ? { vendor: record.vendor } : {}),
    };
}

/** Verdict shape for the fail-closed distinctness evaluation (R5). */
export type ExecutorIndependenceVerdict = { ok: true } | { ok: false; reason: string };

/**
 * Fail-closed distinctness evaluation (R5). Every violation names the exact
 * configuration remedy so the operator can repair the routing instead of
 * guessing why a review step refused to dispatch.
 */
export function checkExecutorIndependence(input: {
    priority: string;
    requireDistinct: boolean;
    /** Routing evidence recorded by the implementation stage (may be missing). */
    prior?: AgentRoutingIdentity;
    /** Reviewer/verifier routing resolved pre-dispatch. */
    current: AgentRoutingIdentity | undefined;
    /** Workflow var name the prior evidence was read from, for exact remediation messages. */
    priorVar?: string;
}): ExecutorIndependenceVerdict {
    if (!input.requireDistinct) return { ok: true };
    if (input.prior === undefined) {
        return {
            ok: false,
            reason:
                `agent.run: distinct-executor policy (priority ${input.priority}) requires review/verify to resolve ` +
                'an executor different from implementation, but no implementation routing evidence was recorded ' +
                `(missing or malformed ${input.priorVar ?? '__agentRouting_<node>'} var); ` +
                're-run the implement stage so routing evidence is persisted (0710 R5)',
        };
    }
    if (input.current === undefined || input.current.agent.length === 0) {
        return {
            ok: false,
            reason:
                `agent.run: distinct-executor policy (priority ${input.priority}) could not resolve the reviewer/verifier ` +
                'executor routing (fail closed, 0710 R5); verify the executor registry and the reviewer role configuration',
        };
    }
    if (input.current.agent === input.prior.agent) {
        return {
            ok: false,
            reason:
                `agent.run: distinct-executor policy (priority ${input.priority}) requires review/verify to resolve a ` +
                `different executor than implementation ('${input.prior.agent}'), but routing resolved the same executor; ` +
                'configure a distinct reviewer/verifier executor (roles.reviewer tier override or an explicit agent pin) (0710 R4)',
        };
    }
    return { ok: true };
}

/**
 * 1738 verifier independence: P0/P1 requires an executor that wrote none of the
 * run's code (every coder identity, repairs included) and fails closed when the
 * actual identity is missing; lower priorities pass. The vendor preference is
 * ordering, never a relaxation of this rule.
 */
export function checkVerifierIndependence(input: {
    priority: string;
    requireDistinct: boolean;
    /** Actual coder identities recorded across the run's attempts, repairs included. */
    coders: readonly AgentRoutingIdentity[];
    /** Reviewer/verifier routing about to dispatch. */
    current: AgentRoutingIdentity | undefined;
    /** Workflow var name the coder identities were read from, for remediation messages. */
    codersVar?: string;
}): ExecutorIndependenceVerdict {
    if (!input.requireDistinct) return { ok: true };
    if (input.coders.length === 0) {
        return {
            ok: false,
            reason:
                `agent.run: distinct-executor policy (priority ${input.priority}) requires review/verify to resolve ` +
                'an executor different from every coder in the run, but no coder identity was recorded ' +
                `(missing or malformed ${input.codersVar ?? '__coderIdentities'} var); ` +
                're-run the implement stage so coder identities are persisted',
        };
    }
    if (input.current === undefined || input.current.agent.length === 0) {
        return {
            ok: false,
            reason:
                `agent.run: distinct-executor policy (priority ${input.priority}) could not resolve the reviewer/verifier ` +
                'executor routing (fail closed, 0710 R5); verify the executor registry and the reviewer role configuration',
        };
    }
    const conflict = input.coders.find((coder) => coder.agent === input.current?.agent);
    if (conflict !== undefined) {
        const priorNote =
            input.coders.length === 1
                ? `implementation ('${conflict.agent}')`
                : `every coder in the run (including '${conflict.agent}')`;
        return {
            ok: false,
            reason:
                `agent.run: distinct-executor policy (priority ${input.priority}) requires review/verify to resolve a ` +
                `different executor than ${priorNote}, but routing resolved the same executor; ` +
                'configure a distinct reviewer/verifier executor (roles.reviewer tier override or an explicit agent pin) (0710 R4)',
        };
    }
    return { ok: true };
}

/**
 * 1738 R5: why a reviewer fell back to a writer's vendor — returned for the run
 * record when no known different vendor was available. `unknown` never counts as
 * different and is named as unknown.
 */
export function vendorFallbackReason(input: {
    preferOtherVendor: boolean;
    writerVendors: readonly string[];
    chosenVendor: string | undefined;
    alternativeAvailable: boolean;
}): string | undefined {
    if (!input.preferOtherVendor) return undefined;
    if (input.chosenVendor === undefined || input.chosenVendor === 'unknown') {
        return `review uses an unknown vendor (writers: ${input.writerVendors.join(', ') || 'none'}); vendor could not be established`;
    }
    if (input.alternativeAvailable) return undefined;
    if (!input.writerVendors.includes(input.chosenVendor)) return undefined;
    return `review uses vendor '${input.chosenVendor}' — no eligible executor with another known vendor was available (writers: ${input.writerVendors.join(', ')})`;
}
