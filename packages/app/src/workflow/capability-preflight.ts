import type { CapabilityTier } from '@gobing-ai/spur-domain';
import type { ActionDef, WorkflowDef } from '@gobing-ai/ts-dual-workflow-engine';
import {
    evaluateCapabilities,
    parseRequiresCapabilities,
    type RequiresCapabilities,
} from '../services/capability-attestation';
import { type AgentExecutorConfig, cheapestEligibleExecutors, executorDisabled } from '../services/executor-tier';

/**
 * Run-start capability preflight (task 1505 R1/R2, superseding the inline 0777 R4
 * loop in `workflow run`): collect the `agent.run` stages that declare
 * `requiresCapabilities` and answer, before any dispatch or fixture, whether the
 * resolved executor (or the whole role ladder) can satisfy them under 0706
 * attestation. Pure and process-free — no doctor probe, no spawn: the fail-closed
 * pre-spawn guard (0706 R5) still owns admission.
 */

/** One `agent.run` stage whose declared requirements must be satisfiable at run start. */
export interface AgentStageRequirement {
    /** State (state machine) or node (transition-flow/DAG) id carrying the action. */
    stage: string;
    /** Selector after `${vars.*}` resolution — a role, `auto`, an executor name, or a binary. */
    selector: string;
    /** Closed-vocabulary requirements; never empty (a stage with none is not collected). */
    requires: Partial<RequiresCapabilities>;
}

/** Resolved inputs the preflight compares against — the project's configured agents. */
export interface CapabilityPreflightOptions {
    executors?: readonly AgentExecutorConfig[];
    /** Layer-1 role table (`resolveAgentRoles`); provides the ladder's tier floor per role. */
    roles?: ReadonlyMap<string, { tier: CapabilityTier }>;
    /** Role `auto` resolves through (`agent.default`); absent leaves the whole executor set. */
    defaultRole?: string;
}

/** One unsatisfiable stage, stated in terms an operator can act on. */
export interface CapabilityPreflightFailure {
    stage: string;
    selector: string;
    /** Elected executor when a single name pinned it; null for an exhausted ladder. */
    resolvedExecutor: string | null;
    /** One-line diagnostic naming the stage, selector, executor(s) and unmet axes. */
    diagnostic: string;
}

/** `${vars.name}` — the only template form a selector may carry at this layer. */
const VARS_TEMPLATE = /^\$\{vars\.([A-Za-z0-9_]+)\}$/;

/** Resolve one action's `agent` option against the merged definition + runtime vars. */
function resolveSelector(raw: unknown, vars: Record<string, string | undefined>): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const match = VARS_TEMPLATE.exec(raw);
    const value = match !== null ? vars[match[1] ?? ''] : raw;
    if (typeof value !== 'string' || value.length === 0 || value.includes('${')) return undefined;
    return value;
}

/** Every `agent.run` action of a workflow definition with the state/node id that owns it. */
function agentRunActions(workflow: WorkflowDef): Array<{ stage: string; action: ActionDef }> {
    // `kind` is optional on the state-machine shape, so a discriminant test cannot narrow the
    // union; membership does (`nodes` exists on transition-flow and dag).
    if ('nodes' in workflow) {
        return workflow.nodes.flatMap((node) =>
            node.action?.kind === 'agent.run' ? [{ stage: node.id, action: node.action }] : [],
        );
    }
    return workflow.states.flatMap((state) =>
        (state.onEnter ?? [])
            .filter((action) => action.kind === 'agent.run')
            .map((action) => ({ stage: state.id, action })),
    );
}

/**
 * Collect the stages that declare capability requirements (R2). Definition-default `vars` are
 * merged first so a stage pinning `${vars.implementAgent}` is resolved even when the caller passed
 * no `--vars` — the gap the inline 0777 R4 loop left open.
 */
export function collectAgentStageRequirements(
    workflow: WorkflowDef,
    vars: Record<string, string | undefined> = {},
): AgentStageRequirement[] {
    const merged: Record<string, string | undefined> = { ...(workflow.vars ?? {}), ...vars };
    // 1607 R2: the host session and fleet members are not local executor profiles, so local
    // attesting cannot speak for them — a fleet member id resolves to no configured executor
    // and would fail closed here. The member-side pre-spawn guard still enforces the
    // requirement (agent-run.ts requiresCapabilities).
    if (merged.executor === 'host' || merged.executor === 'fleet') return [];
    const collected: AgentStageRequirement[] = [];
    for (const { stage, action } of agentRunActions(workflow)) {
        const parsed = parseRequiresCapabilities(action.options?.requiresCapabilities);
        if (!parsed.ok || Object.keys(parsed.requires).length === 0) continue;
        const selector = resolveSelector(action.options?.agent, merged);
        if (selector === undefined) continue;
        collected.push({ stage, selector, requires: parsed.requires });
    }
    return collected;
}

/** `axis: required=<level> actual=<state> provenance=<origin>` for each unmet axis. */
function unmetAxes(requires: Partial<RequiresCapabilities>, executor?: AgentExecutorConfig): string {
    const evaluation = evaluateCapabilities(requires, executor);
    return evaluation.entries
        .filter((entry) => !entry.satisfied)
        .map(
            (entry) => `${entry.axis}: required=${entry.required} actual=${entry.state} provenance=${entry.provenance}`,
        )
        .join('; ');
}

/**
 * The ladder a selector resolves through: an explicit role (or `auto` through `agent.default`)
 * floors the tier; an unresolvable role leaves every enabled executor in play. Config-time only —
 * no liveness probe, exactly like `cheapestEligibleExecutors`' roster walk.
 */
function ladderFor(
    selector: string,
    executors: readonly AgentExecutorConfig[],
    options: CapabilityPreflightOptions,
): AgentExecutorConfig[] {
    const roleName = selector === 'auto' ? options.defaultRole : selector;
    const roleTier = roleName !== undefined ? options.roles?.get(roleName)?.tier : undefined;
    if (roleTier !== undefined) return cheapestEligibleExecutors(executors, roleTier);
    if (selector === 'auto' || options.roles?.has(selector) === true) {
        return executors.filter((executor) => !executorDisabled(executor));
    }
    return [];
}

/**
 * Compare every collected stage against the configured agents (R1/R2). A pinned name is judged
 * alone; a role or `auto` walks the ladder cheapest-eligible-first and the stage passes on the
 * first candidate that satisfies it. Unknown never satisfies (0706 R2), so an unattested executor
 * fails — the same answer the pre-spawn guard would give, moved before the spend.
 */
export function preflightAgentCapabilities(
    requirements: readonly AgentStageRequirement[],
    options: CapabilityPreflightOptions = {},
): CapabilityPreflightFailure[] {
    const executors = options.executors ?? [];
    const failures: CapabilityPreflightFailure[] = [];
    for (const requirement of requirements) {
        const { stage, selector, requires } = requirement;
        const named = executors.find((executor) => executor.name === selector);
        if (named !== undefined) {
            if (evaluateCapabilities(requires, named).ok) continue;
            failures.push({
                stage,
                selector,
                resolvedExecutor: named.name,
                diagnostic:
                    `capability preflight (0706 R5): stage '${stage}' — selector '${selector}' elected executor ` +
                    `'${named.name}', which cannot satisfy required capabilities (${unmetAxes(requires, named)}); attest the ` +
                    "executor's executionCapabilities in agent config, or lower the stage's requiresCapabilities.",
            });
            continue;
        }
        const isLadderSelector = selector === 'auto' || options.roles?.has(selector) === true;
        const ladder = ladderFor(selector, executors, options);
        if (ladder.length === 0) {
            // No executor entry and no role: every axis resolves unattested, so nothing satisfies.
            if (evaluateCapabilities(requires, undefined).ok) continue;
            failures.push({
                stage,
                selector,
                resolvedExecutor: null,
                diagnostic: isLadderSelector
                    ? `capability preflight (0706 R5): stage '${stage}' — selector '${selector}' has no eligible executor ` +
                      `configured, and unknown never satisfies a requirement (${unmetAxes(requires)}).`
                    : `capability preflight (0706 R5): stage '${stage}' — selector '${selector}' matches no configured ` +
                      `executor and no role, so it attests nothing (${unmetAxes(requires)}); unknown never satisfies a requirement.`,
            });
            continue;
        }
        if (ladder.some((executor) => evaluateCapabilities(requires, executor).ok)) continue;
        const tried = ladder.map((executor) => `${executor.name}[${unmetAxes(requires, executor)}]`).join(', ');
        failures.push({
            stage,
            selector,
            resolvedExecutor: null,
            diagnostic:
                `capability preflight (0706 R5): stage '${stage}' — selector '${selector}' exhausted the executor ladder ` +
                `(${tried}); attest the executor's executionCapabilities in agent config, or lower the stage's requiresCapabilities.`,
        });
    }
    return failures;
}
