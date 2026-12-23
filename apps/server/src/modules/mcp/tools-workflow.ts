/**
 * Workflow tools: status/run/continue plus list, show, validate and cancel.
 *
 * Task 1445 R7 split: the descriptors and handlers that used to sit in `index.ts`, moved here
 * verbatim so each domain owns one file.
 */
import {
    parseReceiptStrict,
    registeredWorkflowPaths,
    resolveOperationContext,
    resolveWorkflowDefinition,
    TASK_PIPELINE_WORKFLOW,
    type WorkItemReceipt,
} from '@gobing-ai/spur-app';
import { InvalidArgumentsError, type McpToolDescriptor } from './protocol';
import { optionalString, READ_TOOL, requiredString, stringRecord, type ToolHandler, WRITE_TOOL } from './tools-shared';

/** Descriptor rows the module entry composes into `TOOL_DESCRIPTORS`. */
export const descriptors: McpToolDescriptor[] = [
    {
        name: 'sp_workflow_status',
        annotations: READ_TOOL,
        description: 'Inspect a workflow run (per-run timeline), or list recent runs without a runId.',
        inputSchema: {
            type: 'object',
            properties: { runId: { type: 'string' } },
        },
    },
    {
        name: 'sp_workflow_run',
        annotations: WRITE_TOOL,
        description: 'Run a workflow YAML file. Set background to return a durable run ID before completion.',
        inputSchema: {
            type: 'object',
            properties: {
                file: { type: 'string', description: 'Workflow file or bare name' },
                vars: { type: 'object', additionalProperties: { type: 'string' } },
                dryRun: { type: 'boolean' },
                background: { type: 'boolean' },
            },
            required: ['file'],
        },
    },
    {
        name: 'sp_workflow_list',
        annotations: READ_TOOL,
        description: 'List workflow YAML files across the project, registered and shared layers. Read-only.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
        name: 'sp_workflow_show',
        annotations: READ_TOOL,
        description:
            'Resolve one workflow definition: states, transitions, vars, mcp exposure, plus the resolved layer, path and definition digest. Read-only.',
        inputSchema: {
            type: 'object',
            properties: { file: { type: 'string', description: 'Workflow file or bare name' } },
            required: ['file'],
            additionalProperties: false,
        },
    },
    {
        name: 'sp_workflow_validate',
        annotations: READ_TOOL,
        description:
            'Validate one workflow definition (schema, guards, composition) as `spur workflow validate` does. Read-only.',
        inputSchema: {
            type: 'object',
            properties: { file: { type: 'string', description: 'Workflow file or bare name' } },
            required: ['file'],
            additionalProperties: false,
        },
    },
    {
        name: 'sp_workflow_cancel',
        annotations: WRITE_TOOL,
        description:
            'Cancel one non-terminal run by id (mark it failed). A terminal run is left untouched; the bulk variant is `spur workflow clean`.',
        inputSchema: {
            type: 'object',
            properties: { runId: { type: 'string', description: 'Run id to cancel' } },
            required: ['runId'],
            additionalProperties: false,
        },
    },
    {
        name: 'sp_workflow_continue',
        annotations: WRITE_TOOL,
        description: 'Resume a paused workflow run (HITL); runId defaults to the most recent paused run.',
        inputSchema: {
            type: 'object',
            properties: {
                runId: { type: 'string' },
                answerText: { type: 'string', description: 'Free-text answer for a pending input gate' },
                receipt: {
                    type: 'object',
                    description:
                        'Inline work-item receipt (G82 1549 R2): {runId, state, executor, outcome, startedAt, finishedAt, files, reason?}. Persisted under .spur/run/<runId>/ and validated exactly like a receipt file, so no temp path is needed.',
                    properties: {
                        runId: { type: 'string' },
                        state: { type: 'string' },
                        executor: { type: 'string', enum: ['host', 'subprocess', 'fleet'] },
                        outcome: {
                            type: 'string',
                            enum: ['done', 'failed', 'not-started', 'outcome-unknown', 'contract-violation'],
                        },
                        startedAt: { type: 'string' },
                        finishedAt: { type: ['string', 'null'] },
                        files: { type: 'array', items: { type: 'string' } },
                        reason: { type: ['string', 'null'] },
                        contract: { type: 'string' },
                    },
                    required: ['runId', 'state', 'executor', 'outcome', 'startedAt', 'finishedAt', 'files'],
                    additionalProperties: false,
                },
            },
            additionalProperties: false,
        },
    },
];

/** Whether `file` resolves to the task pipeline. An unresolvable file is the runner's error to report. */
async function isTaskPipeline(ctx: Parameters<ToolHandler>[0], file: string): Promise<boolean> {
    try {
        const registered = registeredWorkflowPaths(ctx.spurConfig ?? null);
        return (
            (await resolveWorkflowDefinition(ctx.cwd, file, { registered })).workflow.name === TASK_PIPELINE_WORKFLOW
        );
    } catch {
        return false;
    }
}

/** One handler per descriptor name; the module entry's dispatcher delegates here. */
export const dispatch: Record<string, ToolHandler> = {
    sp_workflow_status: async (ctx, args) => {
        const runId = optionalString(args, 'runId');
        return runId === undefined ? ctx.workflowService().trace() : ctx.workflowService().trace(runId);
    },
    sp_workflow_run: async (ctx, args, principal) => {
        const file = requiredString(args, 'file');
        const vars = stringRecord(args, 'vars');
        if (args.background !== undefined && typeof args.background !== 'boolean') {
            throw new InvalidArgumentsError('background must be a boolean');
        }
        // G85 1685: one operation context per MCP start. Foreground passes it as a run option;
        // background hands it to the child CLI through SPUR_OPERATION. Any other workflow, or no
        // claimed wbs, gets none: every nested transition would name a task.run that never ran.
        const wbs = vars?.wbs;
        const operation =
            wbs === undefined || wbs === '' || !(await isTaskPipeline(ctx, file))
                ? undefined
                : resolveOperationContext({
                      op: 'task.run',
                      target: wbs,
                      origin: 'mcp',
                      caller: principal?.callerId ?? 'mcp',
                  });
        if (args.background === true) {
            if (args.dryRun === true) throw new InvalidArgumentsError('background and dryRun cannot be combined');
            if (!ctx.launchWorkflow)
                throw new InvalidArgumentsError('background requires a local Spur server with a workflow launcher');
            return ctx.launchWorkflow(file, {
                ...(vars === undefined ? {} : { vars }),
                ...(operation === undefined ? {} : { operation: { ...operation } }),
            });
        }
        return ctx.workflowService().run(file, {
            vars,
            ...(args.dryRun === true ? { dryRun: true } : {}),
            ...(operation === undefined ? {} : { operation }),
        });
    },
    sp_workflow_list: async (ctx, _args) => ctx.workflowService().list(registeredWorkflowPaths(ctx.spurConfig ?? null)),
    sp_workflow_show: async (ctx, args) => {
        // The same resolver `spur workflow show` renders from: one identity, one digest.
        const resolved = await resolveWorkflowDefinition(ctx.cwd, requiredString(args, 'file'), {
            registered: registeredWorkflowPaths(ctx.spurConfig ?? null),
        });
        const def = resolved.workflow;
        return {
            name: def.name,
            kind: def.kind ?? 'state-machine',
            version: def.version ?? null,
            description: def.description ?? null,
            definitionDigest: resolved.digest,
            source: { layer: resolved.layer, path: resolved.path },
            states: 'states' in def ? def.states : [],
            transitions: 'transitions' in def ? def.transitions : [],
            vars: def.vars ?? {},
            mcp: ('metadata' in def ? def.metadata?.mcp : undefined) ?? null,
        };
    },
    sp_workflow_validate: async (ctx, args) => ctx.workflowService().validate(requiredString(args, 'file')),
    sp_workflow_cancel: async (ctx, args) => {
        const runId = requiredString(args, 'runId');
        const result = await ctx.workflowService().cancel(runId);
        // The CLI reports an unknown run as NOT_FOUND; over MCP it is a tool error, not a value.
        if (result.status === 'not_found') throw new Error(`Run ${runId} not found`);
        return result;
    },
    sp_workflow_continue: async (ctx, args) => {
        const runId = optionalString(args, 'runId') ?? (await ctx.workflowService().latestPausedRun())?.runId;
        if (runId === undefined) {
            throw new Error('no paused workflow run to continue; pass a runId');
        }
        // G82 1549 R2, strict since 1555 R12: an inline receipt is validated as an OBJECT and handed
        // to the resume, which persists it under the run's own directory after the checks pass. No
        // intermediate file is written, so a refused submission leaves the tree untouched.
        const receipt = inlineReceipt(args.receipt);
        const answerText = optionalString(args, 'answerText');
        if (receipt !== undefined && answerText !== undefined) {
            throw new InvalidArgumentsError('sp_workflow_continue takes either receipt or answerText, not both');
        }
        return ctx.workflowService().continuePaused(runId, {
            ...(receipt !== undefined ? { receipt } : {}),
            ...(answerText !== undefined ? { answerText } : {}),
        });
    },
};

/**
 * Validate an inline work-item receipt (1555 R12) and return it for the resume to persist.
 *
 * `parseReceiptStrict` is the canonical validator: unknown keys, missing required fields, malformed
 * timestamps, non-`host`-shaped ids and contradictory answer forms are all refusals. Coercing a
 * malformed object into a plausible one would persist fabricated completion evidence.
 */
function inlineReceipt(receipt: unknown): WorkItemReceipt | undefined {
    if (receipt === undefined) return undefined;
    const parsed = parseReceiptStrict(receipt);
    if (parsed === null) {
        throw new InvalidArgumentsError(
            'sp_workflow_continue receipt must be a canonical work-item receipt: runId, state (single path segments), executor, outcome, ISO startedAt, finishedAt (null only for a non-done outcome, >= startedAt when done), files[] of non-empty paths, and optional reason/contract strings — with no unknown keys',
        );
    }
    return parsed;
}
