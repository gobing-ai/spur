import type { DesignFileSummary, PlanFileSummary } from '@gobing-ai/spur-contracts';
import { api } from './rpc-client';

/** Metadata summary shared by Plans and Designs document modules. */
export type PlanningDocSummary = PlanFileSummary | DesignFileSummary;

/** Detail payload for a single planning or design document including its markdown content. */
export interface PlanningDocDetail {
    ok: boolean;
    path: string;
    title: string;
    content: string;
}

function rethrow(action: string, error: unknown): never {
    const status = (error as { status?: number })?.status;
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(status === undefined ? `${action}: ${message}` : `${action}: ${status}`);
}

/** Fetch all registered documents of kind `'plan'` or `'design'` over the shared oRPC contract. */
export async function loadPlanningDocFiles<K extends 'plan' | 'design'>(
    kind: K,
    signal?: AbortSignal,
): Promise<Array<K extends 'plan' ? PlanFileSummary : DesignFileSummary>> {
    try {
        const response =
            kind === 'plan'
                ? await api.planningDocuments.planList({ signal })
                : await api.planningDocuments.designList({ signal });
        if (!Array.isArray(response.files)) throw new Error(`${kind} files: invalid response shape`);
        return response.files as Array<K extends 'plan' ? PlanFileSummary : DesignFileSummary>;
    } catch (error) {
        rethrow(`${kind} files fetch failed`, error);
    }
}

/** Fetch the markdown content and title of a specific plan or design document. */
export async function loadPlanningDocContent(
    kind: 'plan' | 'design',
    path: string,
    signal?: AbortSignal,
): Promise<PlanningDocDetail> {
    try {
        const response =
            kind === 'plan'
                ? await api.planningDocuments.planShow({ path }, { signal })
                : await api.planningDocuments.designShow({ path }, { signal });
        if (!response.ok || typeof response.content !== 'string') {
            throw new Error(`${kind} file: invalid response shape`);
        }
        return response;
    } catch (error) {
        rethrow(`${kind} file fetch failed`, error);
    }
}
