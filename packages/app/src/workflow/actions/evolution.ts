import {
    type DbAdapter,
    EvolutionDailyObservationDao,
    EvolutionProposalDao,
    EvolutionTrialDao,
    ResourceLeaseDao,
} from '@gobing-ai/spur-domain';
import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import type { CanarySettleOutcome } from '../../evolution/canary-watch';
import { isSpurSourceRepo } from '../../evolution/cross-project-aggregator';
import { EvolutionAttributionService } from '../../services/evolution-attribution';

/** Lease resource name for the loop (one run at a time, project-wide). */
export const RSI_LOOP_RESOURCE = 'rsi-loop';

/** Grace added to the wall-clock cap when sizing the lease TTL. */
export const RSI_LEASE_GRACE_MS = 300_000;

const DEFAULT_MAX_WALL_CLOCK_MS = 1_800_000;

/** Take the loop's single-flight lease, or report who holds it. */
export async function acquireRsiLoopLease(
    db: DbAdapter,
    input: { runId: string; wallClockMs: number },
): Promise<{ admitted: true } | { admitted: false; holders: string[] }> {
    const result = await new ResourceLeaseDao(db).tryAcquire({
        resource: RSI_LOOP_RESOURCE,
        max: 1,
        holder: input.runId,
        ttlMs: input.wallClockMs + RSI_LEASE_GRACE_MS,
    });
    return result.admitted ? { admitted: true } : { admitted: false, holders: result.holders };
}

/** Release the loop's lease (idempotent; called on every terminal path). */
export async function releaseRsiLoopLease(db: DbAdapter, runId: string): Promise<boolean> {
    return new ResourceLeaseDao(db).release(RSI_LOOP_RESOURCE, runId);
}

/**
 * RSI loop builtins (feature I623 R4/R5, AC1/AC3; cycle frozen in I626).
 *
 * Four actions keep `rsi-loop.yaml` thin: the loop's control flow (lease → settle → cycle →
 * release) is orchestration, while settlement lives in `settleCanaries`. None of these is a
 * public verb. `evolution.cycle` degrades to `evolution-not-configured` now that the cycle
 * engine is retired.
 */

/** Shared deps the composition root threads into the evolution actions. */
export interface EvolutionActionsDeps {
    /** Opens the project database for the lease. */
    getDb?: () => Promise<DbAdapter>;
    /** Settles Canary Watch windows (1495); absent → the step is a no-op note. */
    settleCanaries?: () => Promise<CanarySettleOutcome[]>;
    /** Wall-clock cap used for lease TTL sizing (`evolution.rsi.maxWallClockMsPerCycle`). */
    maxWallClockMsPerCycle?: () => number;
    /** Clock seam. */
    now?: () => Date;
    /** Opt-in flag from `evolution.rsi.crossProject` (default false). */
    crossProjectEnabled?: () => boolean;
    /** Repo root for source-repo check and sidecar writes. */
    repoRoot?: string;
    /** Ingest cross-project signals when enabled and in source repo (1499 R6). */
    ingestCrossProject?: () => Promise<{ ingested: number }>;
}

/** `evolution.lease` — take the durable single-flight lease for this run; refusals route start → done. */
export class EvolutionLeaseActionRunner implements ActionRunner {
    readonly kind = 'evolution.lease';

    constructor(private readonly deps: EvolutionActionsDeps) {}

    async execute(_options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        if (this.deps.getDb === undefined) {
            return {
                ok: true,
                data: { admitted: false, skipped: 'evolution-not-configured' },
                setVars: { __evolutionLease: 'unconfigured' },
            };
        }
        const wallClockMs = this.deps.maxWallClockMsPerCycle?.() ?? DEFAULT_MAX_WALL_CLOCK_MS;
        const lease = await acquireRsiLoopLease(await this.deps.getDb(), {
            runId: context.runId,
            wallClockMs,
        });
        if (!lease.admitted) {
            return {
                ok: true,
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

/** `evolution.cycle` — retired in I626; always skips as `evolution-not-configured`. */
export class EvolutionCycleActionRunner implements ActionRunner {
    readonly kind = 'evolution.cycle';

    constructor(_deps: EvolutionActionsDeps = {}) {}

    async execute(_options: Record<string, unknown>, _context: ActionRunContext): Promise<ActionResult> {
        return {
            ok: true,
            data: { skipped: 'evolution-not-configured' },
            setVars: { __rsiStopReason: 'not-configured' },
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

/**
 * `evolution.daily-attribution` — the deterministic daily observation + 7-day recurrence
 * attribution pass (1621 R3/R4). Advisory by construction: a missing table, an unmatched proposal
 * or an incomplete window is a typed diagnostic in `data`, and the report publication that
 * triggered this step is never gated by it. No LLM, no new CLI verb.
 */
export class EvolutionDailyAttributionActionRunner implements ActionRunner {
    readonly kind = 'evolution.daily-attribution';

    constructor(private readonly deps: EvolutionActionsDeps = {}) {}

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const reportPath =
            typeof options.reportPath === 'string' && options.reportPath.trim() !== '' ? options.reportPath.trim() : '';
        if (reportPath === '') {
            return { ok: true, data: { skipped: 'report-path-missing', diagnostics: ['report-path-missing'] } };
        }
        if (this.deps.getDb === undefined) {
            return { ok: true, data: { skipped: 'evolution-not-configured', diagnostics: [] } };
        }
        const workdir = context.workdir ?? process.cwd();
        const fs = createNodeFileSystem(workdir);
        let reportMarkdown: string;
        try {
            reportMarkdown = await fs.readFile(fs.resolve(reportPath));
        } catch (error) {
            return {
                ok: true,
                data: {
                    skipped: 'report-unreadable',
                    diagnostics: [`report-unreadable:${error instanceof Error ? error.message : String(error)}`],
                },
            };
        }
        try {
            const db = await this.deps.getDb();
            const service = new EvolutionAttributionService({
                observations: new EvolutionDailyObservationDao(db),
                proposals: new EvolutionProposalDao(db),
                trials: new EvolutionTrialDao(db),
                ...(this.deps.now !== undefined ? { now: this.deps.now } : {}),
            });
            const result = await service.run({ reportMarkdown });
            return {
                ok: true,
                data: {
                    observation: { ...result.observation },
                    attributions: result.attributions.map((entry) => ({ ...entry })),
                    diagnostics: result.diagnostics,
                },
            };
        } catch (error) {
            return {
                ok: true,
                data: {
                    skipped: 'attribution-failed',
                    diagnostics: [`attribution-failed:${error instanceof Error ? error.message : String(error)}`],
                },
            };
        }
    }
}
