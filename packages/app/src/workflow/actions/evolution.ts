import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import type { CanarySettleOutcome } from '../../evolution/canary-watch';
import {
    acquireRsiLoopLease,
    type RsiCycleSummary,
    type RsiLoopService,
    releaseRsiLoopLease,
} from '../../evolution/rsi-loop-service';
import { isSpurSourceRepo } from '../../evolution/tier-promotion';

/**
 * RSI loop builtins (feature I623 R4/R5, AC1/AC3).
 *
 * Four actions keep `rsi-loop.yaml` thin: the loop's control flow (lease → settle → cycle →
 * release) is orchestration, while selection, caps and accounting live in `RsiLoopService` and
 * settlement in `settleCanaries`. None of these is a public verb.
 *
 * Every collaborator is optional: a host with no evolution stack registered by the composition root
 * reports `skipped` with a reason instead of failing the run, so a project that has not opted in
 * still validates and can dry-run the workflow.
 */

/** Shared deps the composition root threads into all four actions. */
export interface EvolutionActionsDeps {
    /** Opens the project database for the lease. */
    getDb?: () => Promise<import('@gobing-ai/spur-domain').DbAdapter>;
    /** Runs one cycle; absent → `skipped: evolution-not-configured`. */
    loopService?: () => RsiLoopService;
    /** Settles Canary Watch windows (1495); absent → the step is a no-op note. */
    settleCanaries?: () => Promise<CanarySettleOutcome[]>;
    /** Caps resolved from `evolution.rsi`. */
    caps?: () => import('../../evolution/ratchet-runner').RatchetCaps;
    /** Clock seam. */
    now?: () => Date;
    /** Opt-in flag from `evolution.rsi.crossProject` (default false). */
    crossProjectEnabled?: () => boolean;
    /** Repo root for source-repo check and sidecar writes. */
    repoRoot?: string;
    /** Ingest cross-project signals when enabled and in source repo (1499 R6). */
    ingestCrossProject?: () => Promise<{ ingested: number }>;
}

/** `evolution.lease` — take the durable single-flight lease for this run. */
export class EvolutionLeaseActionRunner implements ActionRunner {
    readonly kind = 'evolution.lease';

    constructor(private readonly deps: EvolutionActionsDeps) {}

    async execute(_options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        if (this.deps.getDb === undefined || this.deps.caps === undefined) {
            return {
                ok: true,
                data: { admitted: false, skipped: 'evolution-not-configured' },
                setVars: { __evolutionLease: 'unconfigured' },
            };
        }
        const caps = this.deps.caps();
        const lease = await acquireRsiLoopLease(await this.deps.getDb(), {
            runId: context.runId,
            wallClockMs: caps.maxWallClockMsPerCycle,
        });
        if (!lease.admitted) {
            return {
                ok: true,
                terminal: true,
                data: {
                    admitted: false,
                    reason: 'already-running',
                    holders: lease.holders,
                    stopReason: 'already-running',
                },
                setVars: { __evolutionLease: 'already-running' },
            };
        }
        return { ok: true, data: { admitted: true }, setVars: { __evolutionLease: 'admitted' } };
    }
}

/** `evolution.canary-settle` — settle every open Canary Watch (1495). */
export class EvolutionCanarySettleActionRunner implements ActionRunner {
    readonly kind = 'evolution.canary-settle';

    constructor(private readonly deps: EvolutionActionsDeps) {}

    async execute(): Promise<ActionResult> {
        if (this.deps.settleCanaries === undefined) {
            return { ok: true, data: { settled: 0, skipped: 'evolution-not-configured' } };
        }
        const outcomes = await this.deps.settleCanaries();
        return {
            ok: true,
            data: {
                settled: outcomes.length,
                reverted: outcomes.filter((outcome) => outcome.record.settlement === 'reverted').length,
                promoted: outcomes.filter((outcome) => outcome.record.settlement === 'promoted').length,
            },
        };
    }
}

/** `evolution.cross-project-ingest` — optional cross-project signal ingestion (1499 R6). */
export class EvolutionCrossProjectIngestActionRunner implements ActionRunner {
    readonly kind = 'evolution.cross-project-ingest';

    constructor(private readonly deps: EvolutionActionsDeps) {}

    async execute(): Promise<ActionResult> {
        if (this.deps.crossProjectEnabled?.() !== true) {
            return { ok: true, data: { ingested: 0, skipped: 'cross-project-disabled' } };
        }
        const root = this.deps.repoRoot ?? process.cwd();
        if (!(await isSpurSourceRepo(root))) {
            return { ok: true, data: { ingested: 0, skipped: 'not-source-repo' } };
        }
        if (this.deps.ingestCrossProject === undefined) {
            return { ok: true, data: { ingested: 0, skipped: 'evolution-not-configured' } };
        }
        const res = await this.deps.ingestCrossProject();
        return { ok: true, data: { ingested: res.ingested } };
    }
}

/** `evolution.cycle` — run one bounded cycle and record its summary. */
export class EvolutionCycleActionRunner implements ActionRunner {
    readonly kind = 'evolution.cycle';

    constructor(private readonly deps: EvolutionActionsDeps) {}

    async execute(_options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        if (this.deps.loopService === undefined || this.deps.caps === undefined) {
            return {
                ok: true,
                data: { skipped: 'evolution-not-configured' },
                setVars: { __rsiStopReason: 'not-configured' },
            };
        }
        const summary: RsiCycleSummary = await this.deps.loopService().runCycle({
            runId: context.runId,
            caps: this.deps.caps(),
        });
        return {
            ok: true,
            data: {
                trials: summary.trials.length,
                spentUsd: summary.spentUsd,
                elapsedMs: summary.elapsedMs,
                stopReason: summary.stopReason,
                remaining: summary.remaining.length,
            },
            setVars: {
                __rsiStopReason: summary.stopReason,
                __rsiTrials: String(summary.trials.length),
                __rsiSpentUsd: String(summary.spentUsd),
            },
        };
    }
}

/** `evolution.release` — drop the lease; runs on every terminal path. */
export class EvolutionReleaseActionRunner implements ActionRunner {
    readonly kind = 'evolution.release';

    constructor(private readonly deps: EvolutionActionsDeps) {}

    async execute(_options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        if (this.deps.getDb === undefined)
            return { ok: true, data: { released: false, skipped: 'evolution-not-configured' } };
        try {
            const released = await releaseRsiLoopLease(await this.deps.getDb(), context.runId);
            return { ok: true, data: { released } };
        } catch (error) {
            // A lease TTL reclaims a crashed holder; failing the closing step would hide the cycle.
            return {
                ok: true,
                data: { released: false, error: error instanceof Error ? error.message : String(error) },
            };
        }
    }
}
