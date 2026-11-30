import type { DbAdapter, SystemEventDao } from '@gobing-ai/spur-domain';
import { RunDao, SystemEventDao as SystemEventDaoClass } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { deriveVerifiedOutcome } from '../services/verified-outcome';
import type { CanaryCohort } from './canary-watch';

/**
 * Canary cohort measurement (feature I623 R4).
 *
 * One query set answers "how did the override behave since it was promoted?": terminal non-dry runs
 * started after the promotion, their verified-outcome rate, and how many of them fired the workflow
 * tripwire. A metric that cannot be measured stays `null` — the settlement rules treat null as
 * "no evidence", so a thin or unmigrated plane can never manufacture a rollback.
 *
 * A `.spur/` override is project-wide (every workflow loads it), so the cohort is every workflow's
 * runs in the window rather than one workflow's.
 */

/** The tripwire event recorded by the run log sink when a tripwire fires. */
export const TRIPWIRE_EVENT_NAME = 'workflow.tripwire.fired';

/** Caps the scan so a long window cannot turn one settlement pass into an unbounded read. */
const MAX_COHORT_RUNS = 500;

/** Match the run ledger's dry-run marker without treating malformed metadata as a dry run. */
function isDryRunMetadata(metadataJson: string): boolean {
    try {
        const metadata = JSON.parse(metadataJson) as { dryRun?: unknown };
        return metadata.dryRun === true || metadata.dryRun === 1;
    } catch {
        return false;
    }
}

/** Inputs for {@link measureCanaryCohort}. */
export interface CanaryCohortInput {
    db: DbAdapter;
    projectRoot: string;
    /** ISO timestamp of the promotion; only runs that started after it count. */
    sinceIso: string;
    /** Exclusive end of the measurement window; used to reconstruct a pre-promotion baseline. */
    untilIso?: string;
    /** Injected so tests drive the tripwire read without a seeded event plane. */
    countTripwireRuns?: (runIds: readonly string[]) => Promise<number>;
}

/** Count cohort runs that fired the tripwire, through the event ledger. */
async function countTripwireRunsFromLedger(dao: SystemEventDao, runIds: readonly string[]): Promise<number> {
    if (runIds.length === 0) return 0;
    const fired = new Set<string>();
    const rows = await dao.query({ name: TRIPWIRE_EVENT_NAME, limit: 5000 });
    const wanted = new Set(runIds);
    for (const row of rows) {
        if (row.run_id !== null && wanted.has(row.run_id)) fired.add(row.run_id);
    }
    return fired.size;
}

/**
 * Measure the cohort for one promoted target: runs, verified rate and tripwire rate.
 *
 * `runs` counts terminal non-dry runs started after the promotion. `verifiedRate` reuses the
 * project's verified-outcome fold over the same window (null when it has no linked task), and
 * `tripwireRate` is fired-runs ÷ cohort runs (null when the cohort is empty).
 */
export async function measureCanaryCohort(input: CanaryCohortInput): Promise<CanaryCohort> {
    const runs = await new RunDao(input.db).traceRows({ since: input.sinceIso, limit: MAX_COHORT_RUNS });
    const cohortRuns = runs.filter(
        (run) =>
            run.workflow_name !== '' &&
            !isDryRunMetadata(run.metadata_json) &&
            Date.parse(run.started_at ?? '') >= Date.parse(input.sinceIso) &&
            (input.untilIso === undefined || Date.parse(run.started_at ?? '') < Date.parse(input.untilIso)) &&
            (run.status === 'done' || run.status === 'failed'),
    );
    const runIds = cohortRuns.map((run) => run.id);
    const verified = await deriveVerifiedOutcome(
        { fs: createNodeFileSystem(), db: input.db, cwd: input.projectRoot },
        { since: input.sinceIso, runIds, ...(input.untilIso !== undefined ? { until: input.untilIso } : {}) },
    );
    const fired = await (input.countTripwireRuns !== undefined
        ? input.countTripwireRuns(runIds)
        : countTripwireRunsFromLedger(new SystemEventDaoClass(input.db), runIds));
    return {
        runs: cohortRuns.length,
        verifiedRate: verified?.verifiedRate ?? null,
        tripwireRate: cohortRuns.length === 0 ? null : fired / cohortRuns.length,
    };
}
