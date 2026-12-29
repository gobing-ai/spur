/**
 * Executor-tier policy leaf (task 0965, feature B21): pure capability-tier
 * policy extracted from the agent service god-module. This module is a leaf —
 * it must import nothing from that module; consumers (`fleet-service`,
 * `history-service`, and the agent service itself) read policy from here.
 */
import {
    type ExecutionCapabilities,
    type ExecutorDisabledValue,
    normalizeExecutorAvailability,
} from '@gobing-ai/spur-config';
import { type CapabilityTier, isTierEligible, TIER_RANK } from '@gobing-ai/spur-domain';

/**
 * A named executor profile: a canonical coding-agent plus an optional opaque
 * model override. Mirrors the CLI's `AgentExecutorConfig` zod shape structurally
 * (the app layer must not import from `apps/cli`, R3).
 *
 * Vocabulary (task 0405, R1): "executor" is the domain-layer term for the role
 * a stage dispatches (reasoned about by `getExecutorTier`, `isTierEligible`,
 * the eligible-executor list). The operator surface says "agent" (CLI `--agent`,
 * the `agent:` config key, this struct's `agent` field naming the canonical
 * tool). The split is deliberate; the boundary is recorded at
 * `AgentConfigSchema` in `@gobing-ai/spur-config`. No alias, no migration.
 */
export interface AgentExecutorConfig {
    name: string;
    agent: string;
    model?: string;
    /** 1734: opaque quota-account override; trimmed, blank rejected at config load. */
    account?: string;
    /** 1738: review-vendor override (e.g. anthropic, openai, google); inferred when absent. */
    vendor?: string;
    tier?: CapabilityTier;
    /** 111: routing kill-switch; validated/merged at the config boundary. */
    disabled: ExecutorDisabledValue;
    /**
     * 0706/1255: executor-side capability attestation, mirrored from the config zod block so the
     * role walk can filter candidates by the stage's declared requirements without importing CLI
     * types. Absent means every axis is `unknown`, exactly as the pre-spawn guard resolves it.
     */
    executionCapabilities?: ExecutionCapabilities;
}

/**
 * Harness agent names that differ from the codexbar provider slug they draw on
 * (2026-10-16). The executor's `agent` names the spawnable CLI —
 * `antigravity-cli` — while codexbar reports that plan as `antigravity`, so
 * without the alias such an executor maps to no provider and never receives a
 * quota observation. Explicit and one-way on purpose: a heuristic such as
 * stripping a `-cli` suffix would silently re-point unrelated agents.
 */
const PROVIDER_ALIASES: Record<string, string> = {
    'antigravity-cli': 'antigravity',
};

/** Resolve a configured `agent` name to the codexbar provider slug it reports under. */
export function agentProviderSlug(agent: string | undefined): string {
    const lower = (agent ?? '').toLowerCase();
    return PROVIDER_ALIASES[lower] ?? lower;
}

/**
 * The provider slug a `<provider>/<model>` override names (1734). A bare model
 * or an empty prefix before the slash has none, so callers fall back to the agent.
 */
export function modelProviderPrefix(model: string | undefined): string | undefined {
    if (typeof model !== 'string') return undefined;
    const slash = model.indexOf('/');
    if (slash <= 0) return undefined;
    const prefix = model.slice(0, slash).trim().toLowerCase();
    if (prefix.length === 0) return undefined;
    return PROVIDER_ALIASES[prefix] ?? prefix;
}

/**
 * Account identity for quota exclusion (1734): explicit `account`, else the
 * model's provider prefix, else the agent's usage-provider slug. Provider
 * telemetry stays separate ({@link agentProviderSlug} + {@link modelProviderPrefix}).
 */
export function executorAccount(executor: AgentExecutorConfig): string {
    const explicit = executor.account?.trim() ?? '';
    if (explicit.length > 0) return explicit;
    return modelProviderPrefix(executor.model) ?? agentProviderSlug(executor.agent);
}

/**
 * Review vendor identity (1738): the explicit `vendor`, else the model family —
 * Claude → anthropic, GPT/Codex → openai, Gemini → google after stripping any
 * `<provider>/` prefix — else `unknown`. `unknown` never counts as another vendor.
 */
export function executorVendor(executor: AgentExecutorConfig): string {
    const explicit = executor.vendor?.trim().toLowerCase() ?? '';
    if (explicit.length > 0) return explicit;
    const model = executor.model ?? '';
    const slash = model.indexOf('/');
    const bare = (slash >= 0 ? model.slice(slash + 1) : model).toLowerCase();
    const corpus = bare !== '' ? bare : `${executor.agent} ${executor.name}`.toLowerCase();
    if (/claude|opus|sonnet|haiku/.test(corpus)) return 'anthropic';
    if (/gpt|codex|\bo[134]\b/.test(corpus)) return 'openai';
    if (/gemini/.test(corpus)) return 'google';
    return 'unknown';
}

/**
 * Stable vendor-preference ordering (1738 R4/R5): eligible executors whose known
 * vendor differs from every writer vendor come first; same-vendor and `unknown`
 * keep their relative order after them. `unknown` never counts as different.
 */
export function preferOtherVendorExecutors(
    executors: readonly AgentExecutorConfig[],
    writerVendors: ReadonlySet<string>,
): { ordered: AgentExecutorConfig[]; preferred: boolean } {
    const preferred: AgentExecutorConfig[] = [];
    const rest: AgentExecutorConfig[] = [];
    for (const executor of executors) {
        const vendor = executorVendor(executor);
        if (vendor !== 'unknown' && !writerVendors.has(vendor)) preferred.push(executor);
        else rest.push(executor);
    }
    return { ordered: [...preferred, ...rest], preferred: preferred.length > 0 };
}

/**
 * Single classified reader for executor availability (0890 review remediation):
 * every eligibility/probe/inventory site branches on this instead of comparing
 * the raw `disabled` field, so the 0890 object form (`{owner,since,reason}`)
 * and the legacy boolean are classified identically.
 */
export function executorDisabled(executor?: AgentExecutorConfig): boolean {
    return executor !== undefined && normalizeExecutorAvailability(executor.disabled).disabled;
}

/**
 * Resolve an executor's capability tier (0343).
 * Declared `tier` wins. Inference may only yield `cheap`, `standard`, or
 * `capable-1` — never invent `capable-2`/`capable-3` from a regex.
 * Legacy bare `capable` (if still present on a raw config object) maps to
 * `capable-1`.
 */
export function getExecutorTier(executor: AgentExecutorConfig): CapabilityTier {
    if (executor.tier) {
        // Structural compat: configs that skip zod may still carry legacy `capable`.
        const declared = executor.tier as CapabilityTier | 'capable';
        return declared === 'capable' ? 'capable-1' : declared;
    }
    const combined = `${executor.name} ${executor.model ?? ''} ${executor.agent}`.toLowerCase();
    if (/\b(cheap|haiku|flash|lite|mini|fast)\b/.test(combined)) return 'cheap';
    if (/\b(capable|opus|pro|sonnet|r1|o1|o3|expert)\b/.test(combined)) return 'capable-1';
    return 'standard';
}

/**
 * The shared role → executor funnel (0543 R1): eligible executors (tier at or
 * above `minTier`) sorted by tier ascending — cheapest eligible first. One
 * selector, never two: `resolveRole` (`--agent <role>`) and the fleet roster
 * materialization in `FleetService` (role-only members) both route through this, so
 * the two can never disagree. `resolveRole` doctor-walks the result; roster
 * materialization takes the first entry (config-time, no liveness probe).
 */
export function cheapestEligibleExecutors(
    executors: readonly AgentExecutorConfig[],
    minTier: CapabilityTier,
): AgentExecutorConfig[] {
    return executors
        .filter((e) => !executorDisabled(e))
        .filter((e) => isTierEligible(getExecutorTier(e), minTier))
        .sort((a, b) => TIER_RANK[getExecutorTier(a)] - TIER_RANK[getExecutorTier(b)]);
}
