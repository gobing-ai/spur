import { oc } from '@orpc/contract';
import { z } from 'zod';
import { a2aContract } from './a2a';
import { boardContract } from './board';
import { featureContract } from './feature';
import { fleetContract, processesContract } from './fleet';
import { historyContract } from './history';
import { inboxContract } from './inbox';
import { integrationsContract } from './integrations';
import { planningDocumentsContract } from './planning-documents';
import { planningEventContract } from './planning-event';
import { projectFilesContract } from './project-files';
import { runsContract } from './runs';
import { searchContract } from './search';
import { settingsContract } from './settings';
import { taskContract } from './task';

/** Application health payload returned by the public health procedure. */
export const healthResponseSchema = z.object({
    status: z.literal('ok'),
    timestamp: z.string(),
    service: z.literal('spur'),
    version: z.string(),
});

/** Application health response DTO inferred from the public schema. */
export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** Public API contract shared by server handlers and web clients. */
export const contract = {
    health: oc
        .route({
            method: 'GET',
            path: '/health',
            summary: 'Read application health',
            tags: ['system'],
        })
        .output(healthResponseSchema),
    task: { ...taskContract },
    board: { ...boardContract },
    feature: { ...featureContract },
    history: { ...historyContract },
    inbox: { ...inboxContract },

    /** A2A thread surface (G82 1551): the operator conversation, over the same private ledger. */
    a2a: a2aContract,
    integrations: { ...integrationsContract },
    search: { query: searchContract.search, status: searchContract.searchStatus },
    fleet: { ...fleetContract },
    processes: { ...processesContract },
    runs: { ...runsContract },
    planningDocuments: { ...planningDocumentsContract },
    projectFiles: projectFilesContract,
    settings: { ...settingsContract },
    ...planningEventContract,
};

/** Type-level alias for the public Spur oRPC contract. */
export type SpurContract = typeof contract;
export * from './board';
// Projects Database tab wire shapes (G631) — the routes are Hono-served, so these
// DTOs type the client only and are absent from the generated OpenAPI.
export * from './database';
export type { DesktopServerControlMessage, DesktopServerStartupErrorMessage } from './desktop';
// Downstream external-job contract (`spur.job/v1`) and the durable run record it backs
// (ADR-154 / D93). Consumed by the `job.await` action and by later cancel/progress work.
export * from './external-jobs';
export { featureCreateInputSchema, featureListResponseSchema, featureShowResponseSchema } from './feature';
// Fleet snapshot + supervised process wire schemas (0897) — the routes are
// Hono-served; the contracts document them for the generated OpenAPI.
export * from './fleet';
export * from './history';
// The inbox message shape a remote-dialog read returns (1468): the integrations procedure embeds it.
export { type InboxMessage, inboxMessageSchema } from './inbox';
export * from './integrations';
export * from './observability';
export * from './planning-documents';
export type { ProjectFileEntry } from './project-files';
export { agentReaderResponseSchema, featureReaderResponseSchema } from './project-readers';
// Run progress projection wire schema (1069 / E72 R5) — the route is Hono-served;
// the contract documents it for the generated OpenAPI.
export * from './runs';
export * from './search';
export * from './settings';
// Shared transport envelope schemas (apiSuccessSchema / apiErrorSchema / pagination) —
// public so the CLI can adopt them as its `--json-envelope` standard (ADR-091, task 0693).
export * from './shared';
// ─── Re-exported DTO schemas for handler return-type inference ───
export {
    type TaskReadinessResponse,
    taskActionInputSchema,
    taskActionResponseSchema,
    taskBodyUpdateInputSchema,
    taskBodyUpdateResponseSchema,
    taskCreateInputSchema,
    taskFoldersResponseSchema,
    taskListHttpContract,
    taskListInputSchema,
    taskListResponseSchema,
    taskReaderResponseSchema,
    taskReadinessResponseSchema,
    taskShowResponseSchema,
} from './task';
