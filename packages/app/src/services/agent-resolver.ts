import {
    type CapabilityTier,
    getCanonicalStage,
    getNextFallback,
    isTierEligible,
    type ObjectiveEscalationSignal,
    type StageRecord,
    type TaskComplexity,
    TIER_RANK,
} from '@gobing-ai/spur-domain';
import {
    type AgentName,
    type DoctorRunner,
    getAgentSessionCapability,
    resolveAgentName,
    TIER1_PRIORITY,
} from '@gobing-ai/ts-ai-runner';
import { ladderScore, loadExecutorLatency } from './adaptive-timeout';
import { stringFlag } from './agent-run-flags';
import type {
    AgentResolveResult,
    AgentResolveSource,
    AgentServiceContext,
    AgentServiceOutput,
    LadderOrderingEntry,
} from './agent-service';
import {
    evaluateCapabilities,
    evaluateSessionCapabilities,
    parseRequiresCapabilities,
    type RequiresCapabilities,
    SESSION_CAPABILITY_AXES,
} from './capability-attestation';
import {
    type AgentExecutorConfig,
    cheapestEligibleExecutors,
    executorAccount,
    executorDisabled,
    executorVendor,
    getExecutorTier,
    preferOtherVendorExecutors,
} from './executor-tier';
import { requiresDistinctExecutor, vendorFallbackReason } from './review-independence';
import { chooseStageTier, isRoutingStage, nextTierAbove, routingActive, type StageRequest } from './stage-routing';

/** `--agent` values already warned as bare binary names (warn once per process — 0536 R3). */
const warnedBareBinary = new Set<string>();

/**
 * One-time transition warning for a bare coding-agent binary name passed to
 * `--agent` (no matching executor entry). Reuses a module-level set so a retry
 * / escalation loop cannot spam the operator. Only the explicit `--agent`
 * surface warns — `agent.default` migration is owned by task 0542.
 */
// @transition-shim(agent-bare-binary-name) — a bare coding-agent binary name (`codex`, `omp`, `claude`
// with no matching executor entry) remains a valid --agent value during the role transition, warned
// once; removal: no bare-binary --agent value remains in docs/, .spur/workflows/, or plugins/sp/
function warnBareBinaryOnce(selector: string, output: AgentServiceOutput): void {
    if (warnedBareBinary.has(selector)) return;
    warnedBareBinary.add(selector);
    output.error(
        `Warning: --agent "${selector}" is a bare coding-agent binary name, not a role or a configured executor. It keeps working during the transition; prefer a role (scribe, coder, reviewer, planner) or an executor name (config/transition-shims.json: agent-bare-binary-name).`,
    );
}

/**
 * Actionable error for an `agent.default` that names a configured executor. The value domain is
 * roles since 0542; the transition fallback that kept executor names working is gone.
 */
function agentDefaultExecutorMessage(selector: string, roles: ReadonlyMap<string, unknown> | undefined): string {
    const roleNames =
        roles !== undefined && roles.size > 0 ? [...roles.keys()].join(', ') : 'scribe, coder, reviewer, planner';
    return (
        `agent.default '${selector}' names a configured executor, but agent.default takes a role (${roleNames}). ` +
        `Fix: set agent.default to a role such as 'coder' in .spur/config.yaml, and pin '${selector}' explicitly ` +
        `with --agent ${selector} where you need that executor.`
    );
}

/**
 * Reset the process-global warn-once markers. Test seam: `bun test` batches
 * several test files per worker process, so a marker consumed by one file is
 * invisible to another on some platforms/schedules — assertions on first-warn
 * behavior must reset first.
 */
export function _resetAgentServiceShimsForTest(): void {
    warnedBareBinary.clear();
}

/**
 * Agent resolution for {@link AgentService}: the `--agent` / stage / phase / role / priority funnel,
 * stage model-policy and executor-selector resolution, and the transient fresh-roster override
 * (B7 R6). Owns the per-service unreachable-tier warn-once set.
 */
export class AgentResolver {
    constructor(private readonly ctx: AgentServiceContext) {}

    private readonly unreachableTierWarnings = new Set<string>();

    /**
     * Transient executors override for a fresh-roster re-resolve (B7 R6 /
     * task 0895). Set only inside {@link withRosterOverride}; never persisted.
     */
    private rosterOverride?: AgentExecutorConfig[];

    /** Authoritative executor roster: honors an active {@link withRosterOverride} across all paths. */
    private effectiveExecutors(): AgentExecutorConfig[] | undefined {
        return this.rosterOverride ?? this.ctx.agentConfig?.executors;
    }

    /**
     * Run `fn` with the executors roster temporarily replaced by `executors`.
     * Scoped + always restored, so no other dispatch on this service instance
     * observes the override.
     */
    async withRosterOverride<T>(executors: AgentExecutorConfig[] | undefined, fn: () => Promise<T>): Promise<T> {
        const prev = this.rosterOverride;
        this.rosterOverride = executors;
        try {
            return await fn();
        } finally {
            this.rosterOverride = prev;
        }
    }

    // -------------------------------------------------------------------------
    // Private: agent resolution
    // -------------------------------------------------------------------------

    async resolveAgent(
        flags: Record<string, string | boolean>,
        doctorRunner: DoctorRunner,
        exclude?: ReadonlySet<string>,
        quotaExhausted?: ReadonlySet<string>,
    ): Promise<AgentResolveResult> {
        // 0687 R1: `inline` is the default selector; omission and explicit
        // `inline` resolve identically.
        const raw = stringFlag(flags, 'agent', 'inline');
        if (raw === 'auto') return this.resolveAgentAuto(flags, doctorRunner, exclude, quotaExhausted);
        // 0687 R3: the retired G5 headless rejection — an `inline` request that
        // reaches AgentService IS on a dispatch surface (a host-session inline
        // never gets here), so resolve through the tier chain and warn once
        // naming the substitution; never fail the dispatch over the selector.
        if (raw === 'inline') {
            const res = await this.resolveAgentAuto(flags, doctorRunner, exclude, quotaExhausted);
            if (res.ok) {
                const target =
                    res.role !== undefined
                        ? `${res.executor ?? res.agent} via role/${res.tier ?? res.role}`
                        : (res.executor ?? res.agent);
                this.ctx.output.error(
                    `--agent inline requested on a headless surface (no host session); resolved ${target} — substituted tier resolution`,
                );
            }
            return res;
        }
        // Executor-aware (0346): explicit `--agent <name>` reuses the same
        // executor-first lookup as `agent.default`; a role (0536 R1) is matched
        // first inside resolveExecutorSelector. No phase map is consulted
        // for the *starting* pick (R8: --agent wins; default-by-phase removed
        // 0452; prompt-regex phase removed 0536 R4). The pin chooses where a run
        // starts; it must not disable the escalation ladder (0482 R1) — see
        // resolvePinned.
        return this.resolvePinned(raw, flags, doctorRunner, exclude, quotaExhausted);
    }

    /**
     * Resolve a pinned executor (0482 R1). The pin decides which executor a run
     * *starts* on; it must not silently opt the run out of the resource-exhaustion
     * escalation ladder (the 0407 mechanism was unreachable because a pinned
     * dispatch resolved with no stage, so `currentStage`/`maxEscalations` were 0).
     * Two cases:
     *  - Escalation hop (`signal` present): the pin already chose the failed
     *    starting executor — route through the phase-resolved stage's model_policy
     *    so the fallback tier chain can move to the next eligible executor.
     *  - Initial pick: resolve the concrete pinned executor, then attach the
     *    phase-resolved stage context (policy only) so executeRun's escalation
     *    loop is reachable with `currentStage` populated.
     */
    private async resolvePinned(
        selector: string,
        flags: Record<string, string | boolean>,
        doctorRunner: DoctorRunner,
        exclude?: ReadonlySet<string>,
        quotaExhausted?: ReadonlySet<string>,
    ): Promise<AgentResolveResult> {
        if (stringFlag(flags, 'signal', '') !== '') {
            const stageRecord = this.resolveCanonicalStage(flags);
            if (stageRecord !== undefined) {
                const stageRes = await this.resolveStageModelPolicy(
                    stageRecord,
                    flags,
                    doctorRunner,
                    exclude,
                    quotaExhausted,
                );
                if (stageRes !== undefined) return stageRes;
            }
        }
        const base = await this.resolveExecutorSelector(selector, doctorRunner, 'explicit', undefined, flags);
        if (!base.ok) return base;
        // Role attribution (0538 R2 / 0551 R2): the pin beats role routing, but a
        // declared role is still recorded on the resolution so the --json envelope
        // carries both values (0536 R2) — the reason survives removing the pin
        // later. With nothing declared, the run inherits the dispatcher's role
        // (0551) — recorded as roleOrigin: 'inherited'; the pin still wins routing.
        // `base.role === undefined` guards the `--agent <role>` selector, which
        // already resolved through the role and carries its own origin.
        const declaredRole = stringFlag(flags, 'role', '');
        let attributed = base;
        if (declaredRole !== '') {
            attributed = { ...base, role: declaredRole, roleOrigin: 'declared' };
        } else if (base.role === undefined) {
            const inherited = this.inheritedRole();
            if (inherited !== undefined && this.ctx.roles?.get(inherited) !== undefined) {
                attributed = { ...base, role: inherited, roleOrigin: 'inherited' };
            } else if (inherited !== undefined) {
                // Mirror the auto path's warning (0551 R3): a stale SPUR_ROLE under
                // a pin must not vanish silently — attribution is dropped but the
                // observation stays visible. Routing is unaffected (the pin wins).
                this.ctx.output.error(
                    `Warning: ignoring inherited role '${inherited}' — not in ${this.roleVocabulary()}`,
                );
            }
        }
        const stageRecord = this.resolveCanonicalStage(flags);
        // Role-resolved selectors carry the winning executor in `base.executor`;
        // the pin-attach below assumes the selector IS the executor name, so it
        // applies only to executor/binary pins (0536 R1).
        if (stageRecord !== undefined && base.source !== 'role') {
            const executors = this.effectiveExecutors();
            const pinned = executors?.find((e) => e.name === selector);
            const tier = pinned !== undefined ? getExecutorTier(pinned) : stageRecord.model_policy.min_tier;
            return {
                ...attributed,
                stage: {
                    stageId: stageRecord.id,
                    policy: stageRecord.model_policy,
                    executorName: selector,
                    executorTier: tier,
                },
            };
        }
        return attributed;
    }

    /**
     * Resolve the canonical stage for this dispatch: an explicit `stage` flag when
     * one is supplied, otherwise the stage folded by the **declared role**.
     *
     * The role fallback is what makes stage routing reachable at all. Prompt-text
     * phase derivation was removed in 0536 R4 and `default-by-phase` in 0452, which
     * left the explicit flag as the only input — and no caller sets it: not the CLI
     * (`spur agent run` has no such option), not the workflow `agent.run` action,
     * not the server. So `model_policy`, the fallback tier chain, and
     * resource-exhaustion failover were unreachable outside tests, including the
     * 0482 R1 repair of exactly that condition. Roles are the input production
     * actually carries: every pipeline `agent.run` step declares one (0538 R2) and
     * the action forwards it as `flags.role`.
     *
     * Picking the role's highest-`min_tier` stage (ties → declaration order) keeps
     * the starting executor identical to plain role routing — roles.md R4 pins the
     * role's tier at that same floor — so this widens what the ladder can do
     * without moving where a run begins.
     */
    private resolveCanonicalStage(flags: Record<string, string | boolean>): StageRecord | undefined {
        const stageFlag = stringFlag(flags, 'stage', '');
        if (stageFlag !== '') return getCanonicalStage(stageFlag);

        const declared = stringFlag(flags, 'role', '') || this.inheritedRole() || '';
        if (declared === '') return undefined;
        return this.stageForRole(declared);
    }

    /**
     * The stage a role routes through: the folded stage with the highest
     * `min_tier`, ties broken by declaration order. Undefined when the role is
     * unknown, folds no stage, or names a stage absent from the registry.
     */
    private stageForRole(role: string): StageRecord | undefined {
        const stages = this.ctx.roles?.get(role)?.stages ?? [];
        let best: StageRecord | undefined;
        for (const id of stages) {
            const record = getCanonicalStage(id);
            if (record === undefined) continue;
            if (best === undefined || TIER_RANK[record.model_policy.min_tier] > TIER_RANK[best.model_policy.min_tier]) {
                best = record;
            }
        }
        return best;
    }

    /**
     * Resolve `--agent auto` using stage-registry model routing (R1/R2/R3):
     *  1. Resolve canonical `stage_id` from the explicit `--stage` flag.
     *  2. If stage found, consume `model_policy` and start on the cheapest eligible executor.
     *     Objective escalation signals (`--signal`) trigger fallback entries.
     *  3. No stage falls through to `agent.default` selector, then Tier-1 priority.
     * (`default-by-phase` removed in task 0452; prompt-regex phase removed in 0536 R4 —
     * stage model_policy is the only adaptive path, gated on the explicit flag.)
     */
    /**
     * 1736: the tier floor a role stage routes to when `agent.routing` is active and the
     * dispatch carries `routeStage`. An absent/disabled policy or no stage flag keeps the
     * legacy role tier unchanged (R4).
     */
    routedRoleTier(flags: Record<string, string | boolean>, roleTier: CapabilityTier): CapabilityTier {
        const policy = this.ctx.agentConfig?.routing;
        const rawStage = stringFlag(flags, 'routeStage', '');
        if (!routingActive(policy) || rawStage === '' || !isRoutingStage(rawStage)) return roleTier;
        const priorityRaw = stringFlag(flags, 'taskPriority', '');
        const complexityRaw = stringFlag(flags, 'taskComplexity', '');
        const request: StageRequest = {
            stage: rawStage,
            ...(rawStage === 'design'
                ? {
                      scope:
                          stringFlag(flags, 'routeScope', '') === 'feature' ? ('feature' as const) : ('task' as const),
                  }
                : {}),
            ...(rawStage === 'repair'
                ? {
                      repairs: Number(stringFlag(flags, 'repairs', '0')) || 0,
                      ...(stringFlag(flags, 'coderTier', '') !== ''
                          ? { coderTier: stringFlag(flags, 'coderTier', '') as CapabilityTier }
                          : {}),
                  }
                : {}),
            ...(complexityRaw !== '' ? { complexity: complexityRaw as TaskComplexity } : {}),
            ...(priorityRaw !== '' ? { priority: priorityRaw } : {}),
        };
        return chooseStageTier({ policy, request, roleTier }) ?? roleTier;
    }

    private async resolveAgentAuto(
        flags: Record<string, string | boolean>,
        doctorRunner: DoctorRunner,
        exclude?: ReadonlySet<string>,
        quotaExhausted?: ReadonlySet<string>,
    ): Promise<AgentResolveResult> {
        const config = this.ctx.agentConfig;

        // Escalation hop (`signal` present): the role already chose the executor that
        // failed, so re-resolving through the role would return it again and the loop
        // would read that as an exhausted chain. Route through the stage's
        // `model_policy` instead so the fallback tier can advance — the same carve-out
        // `resolvePinned` makes for pins (0482 R1). Initial dispatches carry no signal
        // and are unaffected.
        if (stringFlag(flags, 'signal', '') !== '') {
            const hopStage = this.resolveCanonicalStage(flags);
            if (hopStage !== undefined) {
                const hopRes = await this.resolveStageModelPolicy(
                    hopStage,
                    flags,
                    doctorRunner,
                    exclude,
                    quotaExhausted,
                );
                if (hopRes !== undefined) return hopRes;
            }
        }

        // Declared role (0538 R1/R2): `--agent auto` means "use the role the caller
        // declared" (command frontmatter or workflow step). The declared role picks
        // the starting tier; with nothing declared it falls to `agent.default`
        // (0542) then priority. Unknown declared role fails loudly — a stale
        // declaration must not silently route as a bare binary name.
        const declaredRole = stringFlag(flags, 'role', '');
        if (declaredRole !== '') {
            const roleTier = this.ctx.roles?.get(declaredRole)?.tier;
            if (roleTier === undefined) {
                return {
                    ok: false,
                    exitCode: 2,
                    message: `Unknown declared role: '${declaredRole}'. Accepted: ${this.roleVocabulary()}.`,
                };
            }
            return this.resolveRole(
                declaredRole,
                this.routedRoleTier(flags, roleTier),
                doctorRunner,
                'declared',
                'role',
                this.stageCapabilityRequirements(flags),
                undefined,
                flags,
            );
        }

        // Stage-registry adaptive model routing (R1/R2/R3). Explicit flag only:
        // a role-derived stage must not preempt the inherited-role branch below,
        // which owns `roleOrigin: 'inherited'` attribution (0551 R2). Role
        // dispatches still carry stage context — `resolveRole` attaches it.
        const stageRecord = stringFlag(flags, 'stage', '') !== '' ? this.resolveCanonicalStage(flags) : undefined;
        if (stageRecord !== undefined) {
            const stageRes = await this.resolveStageModelPolicy(
                stageRecord,
                flags,
                doctorRunner,
                exclude,
                quotaExhausted,
            );
            if (stageRes !== undefined) {
                return stageRes;
            }
        }

        // Inherited role (0551 R2): nothing declared and no explicit stage — a
        // fan-out subagent inherits the dispatcher's effective role via SPUR_ROLE
        // and resolves through that role's tier. An unknown inherited role (stale
        // env) warns once and falls through to default/priority — inheritance
        // must never hard-fail a dispatch.
        const inherited = this.inheritedRole();
        if (inherited !== undefined) {
            const inheritedTier = this.ctx.roles?.get(inherited)?.tier;
            if (inheritedTier === undefined) {
                this.ctx.output.error(
                    `Warning: ignoring inherited role '${inherited}' — not in ${this.roleVocabulary()}`,
                );
            } else {
                return this.resolveRole(
                    inherited,
                    this.routedRoleTier(flags, inheritedTier),
                    doctorRunner,
                    'inherited',
                    'role',
                    this.stageCapabilityRequirements(flags),
                    undefined,
                    flags,
                );
            }
        }

        // No phase/stage mapping: try the default executor selector, then priority.
        if (config?.default !== undefined) {
            const viaDefault = await this.resolveExecutorSelector(
                config.default,
                doctorRunner,
                'default',
                undefined,
                flags,
            );
            if (viaDefault.ok) return viaDefault;
            // R2 (0542): agent.default's value domain is roles — an unknown value
            // must fail loudly naming both accepted sets, never silently fall to
            // Tier-1 priority (the old legacy-agent fallthrough is retired).
            if (viaDefault.exitCode === 2) return viaDefault;
        }

        return this.resolveAgentPriority(doctorRunner);
    }

    /**
     * Consume `model_policy` for a canonical stage and pick starting/fallback executor.
     */
    private async resolveStageModelPolicy(
        stageRecord: StageRecord,
        flags: Record<string, string | boolean>,
        doctorRunner: DoctorRunner,
        exclude?: ReadonlySet<string>,
        quotaExhausted?: ReadonlySet<string>,
    ): Promise<AgentResolveResult | undefined> {
        const executors = this.effectiveExecutors();
        if (!executors || executors.length === 0) {
            return undefined;
        }

        const policy = stageRecord.model_policy;
        // 1261 (residual from 1255 R3): a declared `requiresCapabilities` filters THIS walk too.
        // Without it the ladder could select a fallback the pre-spawn guard then refuses, which
        // hard-fails a run whose next reachable tier could have served the stage.
        const requires = this.stageCapabilityRequirements(flags);
        const signalRaw = stringFlag(flags, 'signal', '');
        const signal = signalRaw.length > 0 ? (signalRaw as ObjectiveEscalationSignal) : undefined;
        const fromExecutor = stringFlag(flags, 'from-executor', '') || undefined;

        // 1734: the account set a resource-exhaustion signal invalidates — the failed
        // executor's account plus every executor this run actually lost to quota.
        // Attempted-but-not-quota executors (a timeout, say) stay excluded by name
        // only, so one dead account no longer removes another account reached
        // through the same CLI.
        const exhaustedAccounts = new Set<string>();
        if (signal === 'resource-exhaustion') {
            for (const executor of executors) {
                if (executor.name === fromExecutor || (quotaExhausted?.has(executor.name) ?? false)) {
                    exhaustedAccounts.add(executorAccount(executor));
                }
            }
        }
        // R4 — sideways availability failover. A `resource-exhaustion` signal means
        // *this account is dead right now* (a 5-hour usage limit), so the answer is
        // an availability failover onto a same-tier executor on a DIFFERENT account,
        // not a quality escalation up-tier (which would land on another executor
        // sharing the same dead account). Try same-tier, other-account,
        // not-yet-attempted executors in array order first; only when none is usable
        // fall through to the fallback-tier path.
        if (signal === 'resource-exhaustion' && fromExecutor !== undefined) {
            const failed = executors.find((e) => e.name === fromExecutor);
            if (failed !== undefined) {
                const failedTier = getExecutorTier(failed);
                let sideways: AgentExecutorConfig[] = executors.filter((e) => {
                    return (
                        !executorDisabled(e) &&
                        e.name !== fromExecutor &&
                        getExecutorTier(e) === failedTier &&
                        !exhaustedAccounts.has(executorAccount(e)) &&
                        !(exclude?.has(e.name) ?? false)
                    );
                });
                // 1323 R3: availability failover candidates are ordered by measured
                // latency x success too — the walk must not re-learn per failure.
                const sidewaysOrder = await this.orderEligibleByMeasuredLatency(sideways, signal !== undefined);
                sideways = sidewaysOrder.ordered;
                for (const executor of sideways) {
                    const canonical = resolveAgentName(executor.agent);
                    if (canonical === undefined) {
                        return {
                            ok: false,
                            exitCode: 2,
                            message: `Executor '${executor.name}' for stage '${stageRecord.id}' maps to unknown agent '${executor.agent}'`,
                        };
                    }
                    if (requires !== undefined) {
                        const unmet = this.unmetStageCapability(executor, requires);
                        if (unmet !== undefined) {
                            this.noteCapabilitySkip(stageRecord.id, executor.name, unmet);
                            continue;
                        }
                    }
                    const usable = await this.checkUsable(canonical, doctorRunner);
                    if (usable.ok) {
                        this.ctx.output.error(
                            `Failover: ${fromExecutor} (tier ${failedTier}) exhausted; using same-tier ${executor.name} on a different account`,
                        );
                        return {
                            ok: true,
                            agent: canonical,
                            model: executor.model,
                            source: 'stage',
                            executor: executor.name,
                            ...(sidewaysOrder.ordering !== undefined ? { ordering: sidewaysOrder.ordering } : {}),
                            stage: {
                                stageId: stageRecord.id,
                                policy,
                                executorName: executor.name,
                                executorTier: getExecutorTier(executor),
                            },
                        };
                    }
                }
                // Sideways list empty or none usable — fall through to fallback tier.
            }
        }

        let targetTier: CapabilityTier = policy.min_tier;

        if (signal !== undefined) {
            const currentExec = executors.find((e) => e.name === fromExecutor);
            const currentTier = currentExec ? getExecutorTier(currentExec) : undefined;
            // 1736: with routing active the ladder is the executor tier ladder from the
            // failed tier upward (EXECUTOR_CAPABILITY_TIERS), not the registry seed fallback.
            if (routingActive(this.ctx.agentConfig?.routing) && currentExec !== undefined) {
                const climbed = nextTierAbove(currentTier);
                if (climbed !== undefined) {
                    targetTier = climbed;
                    if (fromExecutor) {
                        this.ctx.output.error(
                            `Stage escalation: stage=${stageRecord.id} signal=${signal} from=${fromExecutor} to tier=${targetTier}`,
                        );
                    }
                }
            } else {
                const fallback = getNextFallback(policy, signal, currentTier);
                if (fallback) {
                    targetTier = fallback.tier;
                    if (fromExecutor) {
                        this.ctx.output.error(
                            `Stage escalation: stage=${stageRecord.id} signal=${signal} from=${fromExecutor} to tier=${targetTier}`,
                        );
                    }
                }
            }
        }

        // 0540 R3 — a tier with no configured executor is unreachable, not a
        // failed rung: a gap in the operator's tier ladder (e.g. `capable-2`
        // commented out) must be distinguished from exhaustion. The eligible
        // walk below continues from the next reachable tier (>= targetTier), so
        // the run proceeds instead of terminating as exhausted.
        if (!executors.some((e) => getExecutorTier(e) === targetTier)) {
            // Once per stage+tier per service instance (review 0540 minor:
            // the per-dispatch repetition made every run through a gap noisy
            // without adding information — the first warning carries it all).
            const warnKey = `${stageRecord.id}:${targetTier}`;
            if (!this.unreachableTierWarnings.has(warnKey)) {
                this.unreachableTierWarnings.add(warnKey);
                this.ctx.output.error(
                    `Stage '${stageRecord.id}': tier ${targetTier} is unreachable — no executor configured at this tier; continuing from the next reachable tier`,
                );
            }
        }

        // Filter candidate executors whose capability meets targetTier (R3: never
        // re-select an executor already attempted this run — exclusion empties the
        // list, resolveStageModelPolicy returns undefined, and the caller reports
        // "chain exhausted" instead of re-dispatching the same dead executor).
        // 0982 R2: the shared funnel owns the disable filter and the ascending tier order;
        // the resource-exhaustion account exclusions stay local.
        const eligible = cheapestEligibleExecutors(executors, targetTier).filter((e) => {
            return !(exclude?.has(e.name) ?? false) && !exhaustedAccounts.has(executorAccount(e));
        });
        if (eligible.length === 0) {
            return undefined;
        }

        // 1323 R3: after a timeout or unavailability failure, remaining ladder
        // candidates are ordered by measured latency x success rate (history
        // stats), not declaration order alone. Empty history degrades to the
        // static declaration order unchanged.
        const measuredOrder = await this.orderEligibleByMeasuredLatency(eligible, signal !== undefined);
        const orderedEligible = measuredOrder.ordered;

        for (const executor of orderedEligible) {
            const canonical = resolveAgentName(executor.agent);
            if (canonical === undefined) {
                return {
                    ok: false,
                    exitCode: 2,
                    message: `Executor '${executor.name}' for stage '${stageRecord.id}' maps to unknown agent '${executor.agent}'`,
                };
            }
            if (requires !== undefined) {
                const unmet = this.unmetStageCapability(executor, requires);
                if (unmet !== undefined) {
                    this.noteCapabilitySkip(stageRecord.id, executor.name, unmet);
                    continue;
                }
            }
            const usable = await this.checkUsable(canonical, doctorRunner);
            if (usable.ok) {
                return {
                    ok: true,
                    agent: canonical,
                    model: executor.model,
                    source: 'stage',
                    executor: executor.name,
                    ...(measuredOrder.ordering !== undefined ? { ordering: measuredOrder.ordering } : {}),
                    stage: {
                        stageId: stageRecord.id,
                        policy,
                        executorName: executor.name,
                        executorTier: getExecutorTier(executor),
                    },
                };
            }
        }

        return undefined;
    }

    /**
     * 1323 R3: order ladder candidates by measured latency x success when an
     * escalation signal is in play and history exists. Candidates with samples
     * sort first by {@link ladderScore} ascending; candidates without samples
     * tie at the worst known score (an unmeasured executor is at least as
     * promising as the worst measured one) and keep declaration order among
     * themselves. No history at all → declaration order unchanged.
     */
    private async orderEligibleByMeasuredLatency(
        eligible: readonly AgentExecutorConfig[],
        ordered: boolean,
    ): Promise<{ ordered: AgentExecutorConfig[]; ordering?: LadderOrderingEntry[] }> {
        if (!ordered || eligible.length <= 1) return { ordered: [...eligible] };
        const stats = await loadExecutorLatency(
            this.ctx,
            eligible.map((e) => e.model ?? e.name),
        );
        const scored = eligible.map((executor, index) => {
            const hit = stats.get(executor.model ?? executor.name);
            return {
                executor,
                index,
                ...(hit !== undefined && hit.samples > 0 ? { score: ladderScore(hit), samples: hit.samples } : {}),
            };
        });
        const known = scored.filter((entry) => entry.score !== undefined);
        if (known.length === 0) return { ordered: [...eligible] };
        // Measured candidates outrank unmeasured ones (prefer known-good over a
        // gamble); among measured, lower score (latency x success) wins; among
        // unmeasured, declaration order stands.
        const sorted = [...scored].sort((a, b) => {
            const aKnown = a.score !== undefined ? 1 : 0;
            const bKnown = b.score !== undefined ? 1 : 0;
            if (aKnown !== bKnown) return bKnown - aKnown;
            if (aKnown === 1) return (a.score ?? 0) - (b.score ?? 0) || a.index - b.index;
            return a.index - b.index;
        });
        const ordering: LadderOrderingEntry[] = sorted.map((entry) => ({
            executor: entry.executor.name,
            ...(entry.score !== undefined ? { scoreMs: entry.score, samples: entry.samples } : {}),
        }));
        return { ordered: sorted.map((entry) => entry.executor), ordering };
    }

    /** Legacy static Tier-1 priority resolution (preserved fallback). */
    private async resolveAgentPriority(doctorRunner: DoctorRunner): Promise<AgentResolveResult> {
        const results = await doctorRunner.runAll();
        for (const name of TIER1_PRIORITY) {
            const match = results.find((r) => r.agent === name);
            if (match?.usable) return { ok: true, agent: name, source: 'priority' };
        }
        return { ok: false, exitCode: 1, message: 'No usable Tier-1 agent found' };
    }

    /**
     * Resolve an executor selector to an execution profile. Sources:
     *  - `phase` — legacy source tag (default-by-phase removed 0452).
     *  - `default` — from `agent.default`; falls through to legacy agent name.
     *  - `explicit` — from `--agent <name>` (0346); executor-first then binary (R8).
     *
     * Collision precedence (R3): when an executor and an agent binary share a
     * name, the executor wins. To reach a bare binary whose name is shadowed
     * by an executor entry, the user must remove or rename the executor.
     */
    private async resolveExecutorSelector(
        selector: string,
        doctorRunner: DoctorRunner,
        source: 'phase' | 'default' | 'explicit',
        phase?: string,
        // Dispatch flags ride down so the precheck pin marker (0894 R1) reaches
        // the executor branch and skips the per-stage usability probe.
        flags: Record<string, string | boolean> = {},
    ): Promise<AgentResolveResult> {
        // Role branch (0536 R1): a role selects the *starting* tier and resolution
        // starts from that tier's cheapest eligible executor. Role-first match —
        // 0537's collision guard proves roles and executor names pairwise disjoint.
        const roleTier = this.ctx.roles?.get(selector)?.tier;
        if (roleTier !== undefined) {
            return this.resolveRole(
                selector,
                roleTier,
                doctorRunner,
                // `--agent <role>` (explicit) is a declaration; `agent.default`
                // routing through a role value is config, not a declaration.
                source === 'explicit' ? 'declared' : undefined,
                // 0545 R1: a default-routed role is a *defaulted* selection, not a
                // declared role resolution — the four selection sources (role /
                // pin / default / escalated) must stay distinct in attribution.
                source === 'default' ? 'default' : 'role',
                // 1255 R3: a stage's declared capabilities filter the walk.
                this.stageCapabilityRequirements(flags),
            );
        }

        const executor = this.effectiveExecutors()?.find((e) => e.name === selector);
        const phaseSuffix = phase !== undefined ? ` for phase '${phase}'` : '';

        if (executor !== undefined) {
            // R2 (0542): agent.default takes a role id. The executor-name fallback
            // (shim agent-default-executor) was removed, so an executor name fails loudly.
            if (source === 'default') {
                return {
                    ok: false,
                    exitCode: 2,
                    message: agentDefaultExecutorMessage(selector, this.ctx.roles),
                };
            }
            // 111 R3/R4: a pinned (or default-named, or phase-mapped) disabled
            // profile is never silently substituted — routing fails naming the
            // profile and the fix, before any probe or spawn.
            if (executorDisabled(executor)) {
                return {
                    ok: false,
                    exitCode: 2,
                    message: `Executor '${executor.name}'${phaseSuffix} is disabled (agent.executors.${executor.name}.disabled) — enable it or select another executor`,
                };
            }
            const canonical = resolveAgentName(executor.agent);
            if (canonical === undefined) {
                return {
                    ok: false,
                    exitCode: 2,
                    message: `Executor '${executor.name}'${phaseSuffix} maps to unknown agent '${executor.agent}'`,
                };
            }
            // B7 R1 (task 0894): a run-scoped pin was resolved by the precheck/start
            // doctor walk, which already established usability for this run. The
            // marker skips the per-stage probe — without it the pin would save
            // nothing: every stage would re-run the same doctor call.
            const pinPreresolved = stringFlag(flags, 'pinResolved', '') === 'true';
            if (!pinPreresolved) {
                const usable = await this.checkUsable(canonical, doctorRunner);
                if (!usable.ok) {
                    // A configured phase mapping must fail fast (R7); a default-path miss falls through.
                    if (phase !== undefined) {
                        return {
                            ok: false,
                            exitCode: 1,
                            message: `Executor '${executor.name}'${phaseSuffix} agent '${canonical}' is not usable — ${usable.reason} (spur agent doctor)`,
                        };
                    }
                    return usable.result;
                }
            }
            // R2 (0536): an explicit executor name is a permanent pin, not a shim —
            // no deprecation warning. The name is carried for the --json envelope,
            // and the executor's capability tier rides the result so routing
            // attribution (0545 R1) records the resolved tier for explicit/default
            // selections too (not only role/stage resolutions).
            return {
                ok: true,
                agent: canonical,
                model: executor.model,
                source,
                executor: executor.name,
                tier: getExecutorTier(executor),
            };
        }

        // No configured executor by this name.
        if (phase !== undefined) {
            // R7: an explicitly-mapped phase naming a missing executor exits 2.
            return {
                ok: false,
                exitCode: 2,
                message: `Unknown executor '${selector}'${phaseSuffix} — define it under agent.executors`,
            };
        }

        // R2 (0542): agent.default is a role; any other value fails naming the
        // accepted roles — it must not silently resolve as a legacy direct agent name.
        if (source === 'default') {
            const roleNames = this.ctx.roles !== undefined ? [...this.ctx.roles.keys()].join(', ') : '';
            const roleList = roleNames !== '' ? `a role (${roleNames})` : 'a role';
            return {
                ok: false,
                exitCode: 2,
                message: `Unknown agent.default value: '${selector}'. Accepted: ${roleList}, e.g. agent.default: coder.`,
            };
        }

        // Default/explicit path: treat the selector as a legacy direct agent name.
        const canonical = resolveAgentName(selector);
        if (canonical === undefined) {
            // Task 0413 (R8) / 0536 (R3): surface the accepted sets so a typo does
            // not look like an opaque failure. The agent-name space is open, so
            // name the closed role vocabulary and the configured executors.
            const roleNames = this.ctx.roles !== undefined ? [...this.ctx.roles.keys()].join(', ') : '';
            const names = this.effectiveExecutors()?.map((e) => e.name) ?? [];
            const roleList = roleNames !== '' ? `role (${roleNames})` : 'a role';
            const executorList =
                names.length > 0 ? `configured executor (${names.join(', ')})` : 'a configured executor';
            return {
                ok: false,
                exitCode: 2,
                message: `Unknown agent: '${selector}'. Accepted: ${roleList}, ${executorList}, 'inline', or 'auto'.`,
            };
        }
        // R3 (0536): a bare coding-agent binary name (no matching executor entry)
        // keeps working during the transition, under a registered shim — warn once.
        // Only the explicit `--agent` surface warns: the `agent.default` value
        // domain migration is task 0542's own three-way branch and shim.
        if (source === 'explicit') {
            warnBareBinaryOnce(selector, this.ctx.output);
        }
        const usable = await this.checkUsable(canonical, doctorRunner);
        if (!usable.ok) return usable.result;
        return { ok: true, agent: canonical, source };
    }

    /**
     * Resolve a role selector (0536 R1): role → tier → cheapest eligible executor.
     * Mirrors the stage-policy walk — eligible executors (tier at or above the
     * role's tier) sorted by tier ascending, first usable wins. No stage context
     * is attached: a role picks the *starting* tier; escalation stays
     * stage-policy-driven (0348). `role`/`tier`/`executor` ride the result for
     * the `--json` envelope (R1), along with `roleOrigin` when `origin` is set
     * (0551).
     */
    async resolveRole(
        role: string,
        roleTier: CapabilityTier,
        doctorRunner: DoctorRunner,
        origin?: 'declared' | 'inherited',
        // 0545 R1: 'role' for declared/inherited role resolutions; 'default'
        // when the selector came from `agent.default` so the selection source
        // stays distinguishable in attribution.
        source: AgentResolveSource = 'role',
        // 1255 R3: the dispatching stage's declared capability requirements. When present,
        // a candidate that cannot satisfy them is skipped here instead of being selected and
        // then refused by the pre-spawn guard, which would hard-fail a dispatch a later
        // eligible candidate could have served. Absent (the pre-1255 contract) walks unchanged.
        requires?: Partial<RequiresCapabilities>,
        // 1724 R1: executors doctor already proved unusable; the binary check below cannot see it.
        unusableExecutors?: ReadonlySet<string>,
        /** 1738: dispatch flags — verify stage routing reads writer identities/vendors here. */
        flags?: Record<string, string | boolean>,
    ): Promise<AgentResolveResult> {
        const executors = this.effectiveExecutors();
        if (executors === undefined || executors.length === 0) {
            return {
                ok: false,
                exitCode: 1,
                message: `No executors configured to serve role '${role}' (tier ${roleTier}) — define executors under agent.executors`,
            };
        }
        let eligible = cheapestEligibleExecutors(executors, roleTier);
        // 1738: verification routing — P0/P1 filters every writer out of the candidate
        // list, then `prefer_other_vendor` stably prefers a known other vendor. Ranking
        // never changes the tier floor and `unknown` never counts as another vendor.
        let verifyWriterVendors: Set<string> | undefined;
        const routingPolicy = this.ctx.agentConfig?.routing;
        if (flags !== undefined && routingActive(routingPolicy) && stringFlag(flags, 'routeStage', '') === 'verify') {
            const parseList = (raw: string): string[] => {
                if (raw === '') return [];
                try {
                    const parsed: unknown = JSON.parse(raw);
                    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
                } catch {
                    return [];
                }
            };
            const writerExecutors = new Set(parseList(stringFlag(flags, 'writerExecutors', '')));
            const writerVendors = new Set(parseList(stringFlag(flags, 'writerVendors', '')));
            if (requiresDistinctExecutor(stringFlag(flags, 'taskPriority', ''))) {
                eligible = eligible.filter((executor) => !writerExecutors.has(executor.name));
            }
            if (routingPolicy.verify.prefer_other_vendor) {
                eligible = preferOtherVendorExecutors(eligible, writerVendors).ordered;
            }
            verifyWriterVendors = writerVendors;
        }
        // 1255 R3/R5: capability-rejected candidates are named in the failure diagnostic —
        // executor and unmet axes only, never config or env values. The name list beside the
        // formatted entries lets the failure message split usability rejections from
        // capability skips (the two legs used to render as one undifferentiated `tried` list).
        const capabilitySkipped: string[] = [];
        const capabilitySkippedNames: string[] = [];
        for (const executor of eligible) {
            const canonical = resolveAgentName(executor.agent);
            if (canonical === undefined) {
                return {
                    ok: false,
                    exitCode: 2,
                    message: `Executor '${executor.name}' for role '${role}' maps to unknown agent '${executor.agent}'`,
                };
            }
            if (requires !== undefined) {
                const unmet = this.unmetStageCapability(executor, requires);
                if (unmet !== undefined) {
                    capabilitySkipped.push(`${executor.name} (${unmet})`);
                    capabilitySkippedNames.push(executor.name);
                    continue;
                }
            }
            if (unusableExecutors?.has(executor.name)) continue;
            const usable = await this.checkUsable(canonical, doctorRunner);
            if (usable.ok) {
                // Attach the role's stage context (0482 R1 did the same for pins):
                // without it `executeRun` sees no `currentStage`, `maxEscalations`
                // is 0, and the fallback ladder cannot run. The stage only supplies
                // the policy — the executor and tier above are already chosen, so
                // this widens what a failure can do without moving where the run starts.
                const stageRecord = this.stageForRole(role);
                // Routed runs report the tier really used: quota climbs are measured from it.
                const usedTier = routingActive(routingPolicy) ? getExecutorTier(executor) : roleTier;
                // Preferred vendors are walked first, so any that remain unchosen were unavailable.
                const vendorFallback =
                    verifyWriterVendors !== undefined
                        ? vendorFallbackReason({
                              preferOtherVendor: routingPolicy?.verify.prefer_other_vendor ?? false,
                              writerVendors: [...verifyWriterVendors],
                              chosenVendor: executorVendor(executor),
                              alternativeAvailable: false,
                          })
                        : undefined;
                if (vendorFallback !== undefined) this.ctx.output.error(`Review vendor: ${vendorFallback}`);
                return {
                    ok: true,
                    agent: canonical,
                    model: executor.model,
                    source,
                    role,
                    ...(origin !== undefined ? { roleOrigin: origin } : {}),
                    tier: usedTier,
                    executor: executor.name,
                    ...(vendorFallback !== undefined ? { vendorFallbackReason: vendorFallback } : {}),
                    ...(stageRecord !== undefined
                        ? {
                              stage: {
                                  stageId: stageRecord.id,
                                  policy: stageRecord.model_policy,
                                  executorName: executor.name,
                                  executorTier: usedTier,
                              },
                          }
                        : {}),
                };
            }
        }
        let tried: string;
        if (eligible.length > 0) {
            // Every eligible executor reaching this return was rejected by exactly one leg:
            // capability filtering (named in the skip clause) or the usability probe. Naming
            // only the usability-rejected names here keeps the two legs distinguishable.
            const unusable = eligible.map((e) => e.name).filter((name) => !capabilitySkippedNames.includes(name));
            tried =
                unusable.length > 0 ? `unusable: ${unusable.join(', ')} (spur agent doctor)` : 'no further candidates';
        } else {
            tried = 'none eligible';
            // 111 R6: an all-disabled candidate set names the disabled profiles so
            // the fix (re-enable one) is actionable instead of "none eligible".
            if (executors !== undefined) {
                const disabledEligible = executors
                    .filter((e) => executorDisabled(e) && isTierEligible(getExecutorTier(e), roleTier))
                    .map((e) => e.name);
                if (disabledEligible.length > 0) tried = `disabled: ${disabledEligible.join(', ')}`;
            }
        }
        return {
            ok: false,
            exitCode: 1,
            message:
                `No usable executor for role '${role}' (tier ${roleTier}) — tried: ${tried}` +
                (capabilitySkipped.length > 0
                    ? `; skipped for unmet stage requiresCapabilities: ${capabilitySkipped.join(', ')}`
                    : ''),
        };
    }

    /**
     * 1255 R3/R5: one candidate's unmet stage capabilities, or `undefined` when it satisfies
     * them. Mirrors the pre-spawn guard's two evaluations (executor attestation, then the
     * runner's session-capability record) so role selection and admission answer the same
     * question. Pure and process-free; the returned clause names axes and states only.
     */
    private unmetStageCapability(
        executor: AgentExecutorConfig,
        requires: Partial<RequiresCapabilities>,
    ): string | undefined {
        const evaluation = evaluateCapabilities(requires, executor);
        if (!evaluation.ok) {
            const unmet = evaluation.entries
                .filter((entry) => !entry.satisfied)
                .map((entry) => `${entry.axis}: ${entry.state}`)
                .join(', ');
            return `unmet execution capability (${unmet})`;
        }
        if (!SESSION_CAPABILITY_AXES.some((axis) => requires[axis] !== undefined)) return undefined;
        const canonical = resolveAgentName(executor.agent);
        const record = canonical !== undefined ? getAgentSessionCapability(canonical) : undefined;
        const session = evaluateSessionCapabilities(requires, record, executor.agent);
        return session.ok ? undefined : `unmet session capability (${session.observed})`;
    }

    /** Stage+candidate pairs already reported as capability-skipped (warn once per service). */
    private readonly capabilitySkipWarnings = new Set<string>();

    /**
     * 1261: one bounded, redacted line when a declared capability requirement removes a candidate
     * from the ladder — the executor that was rejected and the axes it could not satisfy, never
     * config values. Warn-once per stage+candidate so a retried ladder stays quiet.
     */
    private noteCapabilitySkip(stageId: string, executor: string, unmet: string): void {
        const key = `${stageId}:${executor}`;
        if (this.capabilitySkipWarnings.has(key)) return;
        this.capabilitySkipWarnings.add(key);
        this.ctx.output.error(
            `Stage '${stageId}': skipping executor '${executor}' — declared requiresCapabilities unmet (${unmet}); continuing the ladder`,
        );
    }

    /**
     * 1255 R3: the capability requirements a dispatch declared, read from the same
     * `requiresCapabilities` flag the pre-spawn guard consumes. Absent or malformed reads as
     * "no requirements" — the pre-spawn guard owns fail-closed validation, so selection never
     * becomes a second, more lenient schema.
     */
    private stageCapabilityRequirements(
        flags: Record<string, string | boolean>,
    ): Partial<RequiresCapabilities> | undefined {
        const raw = stringFlag(flags, 'requiresCapabilities', '');
        if (raw === '') return undefined;
        let value: unknown;
        try {
            value = JSON.parse(raw);
        } catch {
            return undefined;
        }
        const parsed = parseRequiresCapabilities(value);
        if (!parsed.ok) return undefined;
        return Object.keys(parsed.requires).length > 0 ? parsed.requires : undefined;
    }

    /**
     * The dispatcher's effective role, threaded through SPUR_ROLE (0551 R2).
     * Absent/empty → undefined (top-level dispatch, no inheritance).
     */
    private inheritedRole(): string | undefined {
        const raw = this.ctx.env.SPUR_ROLE;
        return raw !== undefined && raw !== '' ? raw : undefined;
    }

    /**
     * Comma-joined Layer-1 role vocabulary for error messages. Falls back to the
     * frozen four ids when no role table was threaded (0536 R3 fallback list).
     */
    private roleVocabulary(): string {
        if (this.ctx.roles !== undefined && this.ctx.roles.size > 0) {
            return [...this.ctx.roles.keys()].join(', ');
        }
        return 'scribe, coder, reviewer, planner';
    }

    /**
     * Liveness-only readiness gate (P0-a): usable = installed && version !== null.
     * Auth is NOT consulted — a logged-out agent is runnable and fails at runtime
     * with its own error. Fails fast before any long-running stage burns the timeout.
     */
    private async checkUsable(
        canonical: AgentName,
        doctorRunner: DoctorRunner,
    ): Promise<{ ok: true } | { ok: false; reason: string; result: AgentResolveResult }> {
        const result = await doctorRunner.runOne(canonical);
        if (!result.installed) {
            const message = `Agent '${canonical}' is not installed or not runnable — install it or select another agent (spur agent doctor)`;
            return { ok: false, reason: 'not installed', result: { ok: false, exitCode: 1, message } };
        }
        if (!result.usable) {
            const message = `Agent '${canonical}' is installed but not runnable (no version detected) — reinstall or select another agent (spur agent doctor)`;
            return { ok: false, reason: 'no version detected', result: { ok: false, exitCode: 1, message } };
        }
        return { ok: true };
    }
}
