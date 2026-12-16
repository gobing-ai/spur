import type { DesignFileSummary } from '@gobing-ai/spur-contracts';
import { loadPlanningDocContent, loadPlanningDocFiles, type PlanningDocDetail } from './planning-doc-client';

/** Metadata summary for a design specification file displayed in the Designs module. */
export type { DesignFileSummary };

/** Detail payload for a single design specification document including its markdown content. */
export type DesignFileDetail = PlanningDocDetail;

/** Fetch all registered design documents (DESIGN.md, docs/04_DESIGN.md, docs/design/*.md). */
export function loadDesignFiles(signal?: AbortSignal): Promise<DesignFileSummary[]> {
    return loadPlanningDocFiles('design', signal);
}

/** Fetch the markdown content and title of a specific design document. */
export function loadDesignContent(path: string, signal?: AbortSignal): Promise<DesignFileDetail> {
    return loadPlanningDocContent('design', path, signal);
}
