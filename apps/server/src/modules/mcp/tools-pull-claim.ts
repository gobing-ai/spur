import {
    createWorkerPullService,
    FleetService,
    GuardDeniedError,
    normalizeProjectPath,
    WorkerPullError,
} from '@gobing-ai/spur-app';
import type { ServerContext } from '../../context';
import { managedWorkerAuthorize } from '../managed-access';
import {
    forbiddenScopeError,
    InvalidArgumentsError,
    type McpRequestPrincipal,
    type McpToolDescriptor,
} from './protocol';
import {
    optionalString,
    READ_TOOL,
    requiredString,
    stringArray,
    type ToolHandler,
    WRITE_TOOL,
    withServiceCode,
} from './tools-shared';

/**
 * 1656 R3/R4 pull-lane + corpus-claim tools, plus `sp_hub_status`.
 *
 * The dispatcher's scope gate already restricts the worker tools to a `worker`-scoped caller bound
 * to a member (and refuses anonymous/loopback callers there); the handlers additionally require the
 * bound project to be this project and derive the worker identity from the verified bearer — never
 * from the request body.
 */

export const descriptors: McpToolDescriptor[] = [
    {
        name: 'sp_task_claim',
        annotations: WRITE_TOOL,
        description:
            'Claim one eligible task (todo, or an expired/released managed wip task). Exactly one concurrent claim wins.',
        inputSchema: {
            type: 'object',
            properties: { wbs: { type: 'string', description: 'Task WBS' } },
            required: ['wbs'],
            additionalProperties: false,
        },
    },
    {
        name: 'sp_task_heartbeat',
        annotations: WRITE_TOOL,
        description: 'Renew the exact current owner+attempt of a task claim while unexpired.',
        inputSchema: {
            type: 'object',
            properties: {
                wbs: { type: 'string', description: 'Task WBS' },
                attemptToken: { type: 'string', description: 'Attempt token issued by sp_task_claim' },
            },
            required: ['wbs', 'attemptToken'],
            additionalProperties: false,
        },
    },
    {
        name: 'sp_task_release',
        annotations: WRITE_TOOL,
        description: 'Release a task claim without demoting the task; a released wip task is claimable again.',
        inputSchema: {
            type: 'object',
            properties: {
                wbs: { type: 'string', description: 'Task WBS' },
                attemptToken: { type: 'string', description: 'Attempt token issued by sp_task_claim' },
            },
            required: ['wbs', 'attemptToken'],
            additionalProperties: false,
        },
    },
    {
        name: 'sp_worker_claim',
        annotations: WRITE_TOOL,
        description:
            'Claim the head keyed inbox request for the caller-bound pull member (null when nothing is eligible).',
        inputSchema: {
            type: 'object',
            properties: { member: { type: 'string', description: 'Member the caller is bound to' } },
            required: ['member'],
            additionalProperties: false,
        },
    },
    {
        name: 'sp_worker_heartbeat',
        annotations: WRITE_TOOL,
        description: 'Renew a pull-lane worker claim by its task id and attempt token.',
        inputSchema: {
            type: 'object',
            properties: {
                taskId: { type: 'string', description: 'Keyed inbox task id the worker claimed' },
                attemptToken: { type: 'string', description: 'Attempt token issued by sp_worker_claim' },
            },
            required: ['taskId', 'attemptToken'],
            additionalProperties: false,
        },
    },
    {
        name: 'sp_worker_complete',
        annotations: WRITE_TOOL,
        description:
            'Complete a claimed pull-lane task with its outcome and artifacts (duplicate identical completion is idempotent).',
        inputSchema: {
            type: 'object',
            properties: {
                taskId: { type: 'string', description: 'Keyed inbox task id the worker claimed' },
                attemptToken: { type: 'string', description: 'Attempt token issued by sp_worker_claim' },
                outcome: { type: 'string', enum: ['completed', 'failed'], description: 'Terminal worker outcome' },
                artifacts: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Artifact paths the worker produced',
                },
            },
            required: ['taskId', 'attemptToken', 'outcome'],
            additionalProperties: false,
        },
    },
    {
        name: 'sp_hub_status',
        annotations: READ_TOOL,
        description: 'Return the calling principal’s own authorized scopes and member binding (no token or hash).',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
];

function workerFor(ctx: Parameters<ToolHandler>[0]) {
    const serverCtx = ctx as unknown as ServerContext;
    const reload =
        typeof serverCtx.reloadAgentConfig === 'function' ? serverCtx.reloadAgentConfig.bind(serverCtx) : undefined;
    const fleet = new FleetService({
        fs: serverCtx.fs,
        ...(reload === undefined ? {} : { reloadAgentConfig: reload }),
    });
    return createWorkerPullService({
        getDb: () => ctx.getDb(),
        projectPath: ctx.cwd,
        inbox: ctx.inbox(),
        // G95 1750: a managed worker lane action is authorized against the bound member's policy.
        authorize: managedWorkerAuthorize(serverCtx),
        // G95 1752: managed cancellation needs explicit provider confirmation.
        isManaged: async (instanceId) => {
            try {
                const members = await fleet.memberAddresses(serverCtx.cwd);
                return members.find((member) => member.instanceId === instanceId)?.policyRef !== undefined;
            } catch {
                return false;
            }
        },
    });
}

/** Resolve the verified member binding for a worker call and require it to name this project. */
function boundMemberFor(
    ctx: Parameters<ToolHandler>[0],
    principal: McpRequestPrincipal | null | undefined,
    requestedMember: string | undefined,
): { project: string; member: string } {
    const bound = principal?.boundMember;
    if (bound === undefined) {
        throw forbiddenScopeError('a worker call requires a caller credential bound to a member');
    }
    if (normalizeProjectPath(bound.project) !== normalizeProjectPath(ctx.cwd)) {
        throw forbiddenScopeError(`caller credential is bound to project "${bound.project}", not this hub project`);
    }
    if (requestedMember !== undefined && requestedMember !== bound.member) {
        throw forbiddenScopeError(`worker caller is bound to member "${bound.member}", not "${requestedMember}"`);
    }
    return bound;
}

/** One handler per descriptor name; the module entry's dispatcher delegates here. */
export const dispatch: Record<string, ToolHandler> = {
    sp_task_claim: async (ctx, args, principal) => {
        if (principal?.anonymous === true) {
            throw forbiddenScopeError('anonymous loopback callers cannot claim tasks');
        }
        const wbs = requiredString(args, 'wbs');
        try {
            return await ctx.claimService().claim(wbs, principal?.callerId ?? 'operator');
        } catch (error) {
            // Only the readiness refusal gains a code here; claim errors keep the shape clients know.
            throw error instanceof GuardDeniedError ? withServiceCode(error) : error;
        }
    },
    sp_task_heartbeat: async (ctx, args, principal) => {
        if (principal?.anonymous === true) {
            throw forbiddenScopeError('anonymous loopback callers cannot heartbeat a claim');
        }
        const wbs = requiredString(args, 'wbs');
        const attemptToken = requiredString(args, 'attemptToken');
        return ctx.claimService().heartbeat(wbs, attemptToken, principal?.callerId ?? 'operator');
    },
    sp_task_release: async (ctx, args, principal) => {
        if (principal?.anonymous === true) {
            throw forbiddenScopeError('anonymous loopback callers cannot release a claim');
        }
        const wbs = requiredString(args, 'wbs');
        await ctx.claimService().release(wbs, requiredString(args, 'attemptToken'), principal?.callerId ?? 'operator');
        return { wbs, released: true };
    },
    sp_worker_claim: async (ctx, args, principal) => {
        if (principal?.anonymous === true) {
            throw forbiddenScopeError('anonymous loopback callers cannot claim worker work');
        }
        const requested = optionalString(args, 'member');
        const bound = boundMemberFor(ctx, principal, requested);
        const lease = await workerFor(ctx).claim(bound.member, principal?.callerId ?? 'operator');
        return { lease };
    },
    sp_worker_heartbeat: async (ctx, args, principal) => {
        if (principal?.anonymous === true) {
            throw forbiddenScopeError('anonymous loopback callers cannot heartbeat worker work');
        }
        const bound = boundMemberFor(ctx, principal, undefined);
        const taskId = requiredString(args, 'taskId');
        const result = await workerFor(ctx).heartbeat(
            taskId,
            requiredString(args, 'attemptToken'),
            principal?.callerId ?? 'operator',
            bound.member,
        );
        return { taskId, ...result };
    },
    sp_worker_complete: async (ctx, args, principal) => {
        if (principal?.anonymous === true) {
            throw forbiddenScopeError('anonymous loopback callers cannot complete worker work');
        }
        const bound = boundMemberFor(ctx, principal, undefined);
        const outcome = requiredString(args, 'outcome');
        if (outcome !== 'completed' && outcome !== 'failed') {
            throw new InvalidArgumentsError('sp_worker_complete outcome must be "completed" or "failed"');
        }
        try {
            return await workerFor(ctx).complete({
                taskId: requiredString(args, 'taskId'),
                attemptToken: requiredString(args, 'attemptToken'),
                outcome,
                artifacts: stringArray(args, 'artifacts') ?? [],
                ownerCallerId: principal?.callerId ?? 'operator',
                memberId: bound.member,
            });
        } catch (error) {
            if (error instanceof WorkerPullError) throw new Error(`[${error.code}] ${error.message}`);
            throw error;
        }
    },
    sp_hub_status: async (_ctx, _args, principal) => ({
        callerId: principal?.callerId ?? 'anonymous',
        scopes: principal?.scopes ?? [],
        ...(principal?.boundMember !== undefined ? { boundMember: principal.boundMember } : {}),
    }),
};
