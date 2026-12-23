/**
 * Switch one configured scheduler job on or off: writes only
 * `bootstrap.scheduler.jobs[<name>].enabled`, through the same safe write core as executor
 * availability. The project file wins when both layers declare the job, matching the loader's
 * by-name merge. An undeclared job is a structured no-op, never a created entry.
 */

import { isMap, isScalar, isSeq } from 'yaml';
import { resolveConfigLayers } from './config-layers';
import { findNamedConfigEntry, updateConfigDocument } from './executor-update';

/** Result of {@link setSchedulerJobEnabled}. */
export type SetSchedulerJobEnabledResult =
    | { status: 'updated' }
    | { status: 'unchanged'; reason: 'already-set' | 'missing-job' };

/** Set the job's `enabled` flag where it is declared; throws `ExecutorUpdateError` on a refused or failed write. */
export async function setSchedulerJobEnabled(
    projectRoot: string,
    jobName: string,
    enabled: boolean,
): Promise<SetSchedulerJobEnabledResult> {
    const layers = resolveConfigLayers(projectRoot);
    for (const configPath of [layers.project, layers.global]) {
        if (configPath === undefined) continue;
        const result = await updateConfigDocument(configPath, (doc) => {
            if (!isMap(doc.contents)) return 'missing-job';
            const jobs = doc.getIn(['bootstrap', 'scheduler', 'jobs']);
            const job = isSeq(jobs) ? findNamedConfigEntry(jobs, jobName, 'scheduler job') : undefined;
            if (job === undefined) return 'missing-job';
            const current = job.get('enabled', true);
            if (isScalar(current) && current.value === enabled) return 'already-set';
            job.set('enabled', enabled);
            return undefined;
        });
        if (result.status === 'updated') return result;
        if (result.reason === 'already-set') return { status: 'unchanged', reason: 'already-set' };
    }
    return { status: 'unchanged', reason: 'missing-job' };
}
