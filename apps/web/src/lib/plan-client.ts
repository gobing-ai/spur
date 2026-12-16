import type { PlanFileSummary } from '@gobing-ai/spur-contracts';
import { loadPlanningDocContent, loadPlanningDocFiles, type PlanningDocDetail } from './planning-doc-client';

/** Metadata summary for a plan or roadmap file displayed in the Plans module. */
export type { PlanFileSummary };

/** Detail payload for a single plan document including its markdown content. */
export type PlanFileDetail = PlanningDocDetail;

/** Fetch all registered plan documents (docs/02_ROADMAP.md, docs/plans/*.md). */
export function loadPlanFiles(signal?: AbortSignal): Promise<PlanFileSummary[]> {
    return loadPlanningDocFiles('plan', signal);
}

/** Fetch the markdown content and title of a specific plan document. */
export function loadPlanContent(path: string, signal?: AbortSignal): Promise<PlanFileDetail> {
    return loadPlanningDocContent('plan', path, signal);
}
