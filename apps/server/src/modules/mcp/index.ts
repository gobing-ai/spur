import { join } from 'node:path';
import {
    authorizeManifestTool,
    buildManifestArgv,
    type CallerPrincipal,
    childProcessEnv,
    type ExposedWorkflowTool,
    type FeatureShowResult,
    hasCallerScope,
    MANIFEST_MAX_STDOUT_BYTES,
    type ManifestAuthorizationDecision,
    type ManifestTool,
    type McpExposureIssue,
    type McpNamespaceSource,
    manifestToolDescriptor,
    normalizeProjectPath,
    type ResolvedProjectMcpTools,
    resolveCallerToken,
    resolveMcpNamespace,
    resolveProjectMcpTools,
    type WorkflowRunResult,
    workflowToolDescriptor,
} from '@gobing-ai/spur-app';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import type { Hono } from 'hono';
import type { ServerContext } from '../../context';
import {
    bearerEnv,
    bearerGuard,
    bootstrapMachineLocalToken,
    listenerAuthSettings,
} from '../../middleware/bearer-guard';
import type { ServerModule } from '../types';
import {
    forbiddenScopeError,
    handleMcpHttpRequest,
    InvalidArgumentsError,
    type McpHandlerOptions,
    type McpHandlerRegistry,
    McpProtocolError,
    type McpRequestMeta,
    type McpRequestPrincipal,
    type McpResourceDescriptor,
    type McpToolDescriptor,
} from './protocol';
import { dispatch as botDispatch, descriptors as botTools } from './tools-bot';
import { dispatch as builderDispatch, descriptors as builderTools } from './tools-builder';
import { dispatch as coordinationDispatch, descriptors as coordinationTools } from './tools-coordination';
import { dispatch as decisionDispatch, descriptors as decisionTools } from './tools-decision';
import { dispatch as featureDispatch, descriptors as featureTools } from './tools-feature';
import { dispatch as pullClaimDispatch, descriptors as pullClaimTools } from './tools-pull-claim';
import { dispatch as ruleDispatch, descriptors as ruleTools } from './tools-rule';
import { dispatch as selfDispatch, descriptors as selfTools } from './tools-self';
import { correlation, type ToolHandler, toolErrorCode, validateToolArguments } from './tools-shared';
import { dispatch as taskDispatch, descriptors as taskTools } from './tools-task';
import { dispatch as workflowDispatch, descriptors as workflowTools } from './tools-workflow';

/**
 * Embedded MCP 2.0+ server (feature B9, task 1372): `mcpModule` mounts the stateless protocol
 * adapter (task 1371) on `POST /mcp` and delegates every tool and `spur://` resource to the
 * in-process `@gobing-ai/spur-app` services — no CLI spawn, no second workflow state machine
 * (anti-pattern). Off by default: the module mounts nothing unless
 * `ctx.bootConfig()?.mcp?.enabled === true`, and the endpoint is bearer-only when on
 * (`server.auth.tokenEnv` names the token variable; the value never rests in configuration).
 */

/** The harness tools the embedded server advertises (built-ins live in the `sp` namespace, task 1379 R1). */
export const TOOL_DESCRIPTORS: McpToolDescriptor[] = [
    ...taskTools,
    ...featureTools,
    ...workflowTools,
    ...ruleTools,
    ...decisionTools,
    ...coordinationTools,
    ...builderTools,
    ...selfTools,
    ...pullClaimTools,
    ...botTools,
];

/** One handler per descriptor name, composed from the same domain modules as `TOOL_DESCRIPTORS`. */
const TOOL_HANDLERS: Readonly<Record<string, ToolHandler>> = {
    ...taskDispatch,
    ...featureDispatch,
    ...workflowDispatch,
    ...ruleDispatch,
    ...decisionDispatch,
    ...coordinationDispatch,
    ...builderDispatch,
    ...selfDispatch,
    ...pullClaimDispatch,
    ...botDispatch,
};

/** Old unprefixed names are refused with a rename hint — no alias period (task 1379 R2, breaking rename). */
const RENAMED_TOOLS: Readonly<Record<string, string>> = {
    task_show: 'sp_task_show',
    task_list: 'sp_task_list',
    workflow_status: 'sp_workflow_status',
    workflow_run: 'sp_workflow_run',
    workflow_continue: 'sp_workflow_continue',
};

/** The built-in tool names in their final `sp` form (handoff: 1381 collision checks). */
export const BUILTIN_TOOL_NAMES: readonly string[] = TOOL_DESCRIPTORS.map((tool) => tool.name);

/** The `spur://` resources the embedded server advertises (frozen URIs, task 1372 R3). */
export const RESOURCE_DESCRIPTORS: McpResourceDescriptor[] = [
    { uri: 'spur://tasks/{wbs}', name: 'Task by WBS', mimeType: 'text/markdown' },
    { uri: 'spur://features/{id}', name: 'Feature by id', mimeType: 'text/markdown' },
    { uri: 'spur://context/{name}', name: 'Indexed context file', mimeType: 'text/markdown' },
];

/** One service result the dispatcher serializes verbatim as the tool-call value. */
/**
 * What one tool call resolves to. The read tools have precise types; the write tools (1392) return
 * small result objects, and the protocol serializes any of them verbatim, so the dispatcher's
 * contract is "a JSON-serializable value", not a closed union.
 */
type McpToolResult = unknown;

/** One resolved call target; a manifest entry is resolved once and reused for authorization and dispatch. */
interface ResolvedToolTarget {
    origin: 'built-in' | 'workflow' | 'manifest' | 'unknown';
    access?: 'read' | 'write';
    workflow?: ExposedWorkflowTool;
    manifest?: ManifestTool;
}

/** Fixed protocol failure for a manifest subprocess outcome: no child output and no caller arguments. */
function manifestFailure(toolName: string, kind: string): McpProtocolError {
    return new McpProtocolError(
        500,
        'INTERNAL_ERROR',
        -32603,
        `manifest tool "${toolName}" failed: ${kind}`,
        'tool_error',
    );
}

/** Stable refusal text for one manifest authorization decision; never carries caller arguments. */
function manifestDenialMessage(
    name: string,
    decision: Extract<ManifestAuthorizationDecision, { allowed: false }>,
): string {
    if (decision.reason === 'project_forbidden') {
        return 'caller credential is not permitted for the requested project';
    }
    if (decision.reason === 'missing_effect') {
        return `tool "${name}" has no delegated manifest effect`;
    }
    return `tool "${name}" requires the ${decision.requiredScope} scope`;
}

/**
 * 1656 R2: worker-only pull/claim tools require the `worker` scope and an exact member binding.
 * Names are owned by WorkerPullService / TaskClaimService (added with R3/R4).
 */
const WORKER_ONLY_TOOLS: ReadonlySet<string> = new Set([
    'sp_worker_claim',
    'sp_worker_heartbeat',
    'sp_worker_complete',
    // G95 1751: scoped worker actions on the bot surface need the worker scope + exact binding.
    'bot_task_checkpoint',
    'bot_artifact_consume',
    'bot_task_claim',
    'bot_task_progress',
    'bot_task_complete',
    'bot_task_fail',
]);

/** G95 1751: the `bot` namespace is reserved — no manifest/workflow tool may claim it. */
function isReservedBotName(name: string): boolean {
    return name === 'bot' || name.startsWith('bot_');
}

/** True when the principal is a scoped caller credential (not the legacy operator, not anonymous). */
function isScopedCaller(principal: McpRequestPrincipal | null | undefined): principal is McpRequestPrincipal {
    return principal != null && principal.anonymous !== true && principal.legacyOperator !== true;
}

/** The narrow context slice the dispatcher reads; tests stub these accessors. */
class McpDispatcher implements McpHandlerRegistry {
    private resolvedNamespace: string | null = null;
    private resolvedNamespaceSource: McpNamespaceSource = 'none';
    private readonly namespaceReady: Promise<void>;

    constructor(private readonly ctx: ServerContext) {
        const configured = mcpSettings(ctx).namespace;
        this.namespaceReady = resolveMcpNamespace({
            configured,
            projectRoot: ctx.cwd,
            fs: ctx.fs,
        })
            .then((resolved) => {
                this.resolvedNamespace = resolved.namespace;
                this.resolvedNamespaceSource = resolved.source;
            })
            .catch(() => {
                this.resolvedNamespace = null;
                this.resolvedNamespaceSource = 'none';
            });
    }

    namespace(): string | null {
        return this.resolvedNamespace;
    }

    async listTools(meta?: McpRequestMeta): Promise<McpToolDescriptor[]> {
        if (isScopedCaller(meta?.principal) && !hasCallerScope(meta.principal as CallerPrincipal, 'mcp:read')) {
            throw forbiddenScopeError('caller has no mcp:read scope for tools/list');
        }
        const startedAt = performance.now();
        await this.namespaceReady;
        const { workflowTools, manifestTools } = await this.exposedTools();
        const visibleManifests = this.visibleManifestTools(manifestTools, meta?.principal).filter(
            (tool) => !isReservedBotName(tool.tool),
        );
        const visibleWorkflowTools = workflowTools.filter((tool) => !isReservedBotName(tool.tool));
        const catalog = [
            ...TOOL_DESCRIPTORS,
            ...visibleWorkflowTools.map(workflowToolDescriptor),
            ...visibleManifests.map(manifestToolDescriptor),
        ];
        // R2: keyed on the method the client sent. `server/discover` lists tools AND resources, so
        // emitting from the list methods alone would record two events for one request.
        if (meta?.method === 'server/discover') {
            await this.emitEvent('mcp.server.discovered', {
                ...this.transport(meta),
                durationMs: Math.round(performance.now() - startedAt),
            });
        } else if (meta?.method === 'tools/list') {
            await this.emitEvent('mcp.tools.listed', {
                toolCount: catalog.length,
                builtinCount: TOOL_DESCRIPTORS.length,
                workflowCount: visibleWorkflowTools.length,
                manifestCount: visibleManifests.length,
                ...this.transport(meta),
                durationMs: Math.round(performance.now() - startedAt),
            });
        }
        return catalog;
    }

    /** B94 1715 R2: filter manifest discovery with the same policy the dispatcher enforces. */
    private visibleManifestTools(
        manifestTools: ManifestTool[],
        principal: McpRequestPrincipal | null | undefined,
    ): ManifestTool[] {
        if (!isScopedCaller(principal)) return manifestTools;
        const targetProject = normalizeProjectPath(this.ctx.cwd);
        return manifestTools.filter(
            (tool) => authorizeManifestTool({ effect: tool.effect, principal, targetProject }).allowed,
        );
    }

    /**
     * The catalog `tools/list` serves, plus the namespace provenance and the exposures the resolver
     * refused (1438 R1; manifest tools 1447 R5). One resolver walk answers both, so the status read
     * can never disagree with the protocol — and the issue list reaches a reader.
     */
    async catalog(): Promise<{
        tools: McpToolDescriptor[];
        manifestToolNames: string[];
        resources: McpResourceDescriptor[];
        namespace: string | null;
        namespaceSource: McpNamespaceSource;
        exposureIssues: McpExposureIssue[];
    }> {
        await this.namespaceReady;
        const { workflowTools, manifestTools, issues } = await this.exposedTools();
        return {
            tools: [
                ...TOOL_DESCRIPTORS,
                ...workflowTools.map(workflowToolDescriptor),
                ...manifestTools.map(manifestToolDescriptor),
            ],
            manifestToolNames: manifestTools.map((tool) => tool.tool),
            resources: await this.listResources(),
            namespace: this.resolvedNamespace,
            namespaceSource: this.resolvedNamespaceSource,
            exposureIssues: issues,
        };
    }

    /**
     * Workflows and manifest CLI tools this project exposes (task 1381 R2, task 1447 R5).
     * Recomputed per call: the server is stateless and no cache can go stale.
     */
    private async exposedTools(): Promise<ResolvedProjectMcpTools> {
        // The namespace resolves asynchronously; a `tools/call` can be the very first request,
        // so awaiting here is what stops it reading a not-yet-resolved `null` (task 1381 R3).
        await this.namespaceReady;
        return resolveProjectMcpTools({
            namespace: this.resolvedNamespace,
            cwd: this.ctx.cwd,
            config: this.ctx.spurConfig ?? null,
            fs: this.ctx.fs,
        });
    }

    /** R3 (1381) + R4 (1447): run an exposed workflow through the same service path as `sp_workflow_run`. */
    private async callWorkflowTool(
        tool: ExposedWorkflowTool,
        args: Record<string, unknown>,
    ): Promise<WorkflowRunResult> {
        const vars: Record<string, string> = {};
        if (tool.params !== undefined) {
            const accepted = Object.keys(tool.params);
            for (const [key, value] of Object.entries(args)) {
                if (value === undefined) continue;
                if (!Object.hasOwn(tool.params, key)) {
                    throw new InvalidArgumentsError(
                        `invalid_arguments: tool "${tool.tool}" accepts only ${accepted.length === 0 ? 'no arguments' : accepted.join(', ')}; got "${key}"`,
                    );
                }
            }
            for (const [key, spec] of Object.entries(tool.params)) {
                const value = Object.hasOwn(args, key) ? args[key] : undefined;
                if (value === undefined) {
                    if (spec.required === true) {
                        throw new InvalidArgumentsError(
                            `invalid_arguments: tool "${tool.tool}" requires argument "${key}"`,
                        );
                    }
                    continue;
                }
                if (spec.type === 'string' && typeof value !== 'string') {
                    throw new InvalidArgumentsError(
                        `invalid_arguments: tool "${tool.tool}" argument "${key}" must be a string`,
                    );
                }
                if (spec.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) {
                    throw new InvalidArgumentsError(
                        `invalid_arguments: tool "${tool.tool}" argument "${key}" must be a finite number`,
                    );
                }
                if (spec.type === 'boolean' && typeof value !== 'boolean') {
                    throw new InvalidArgumentsError(
                        `invalid_arguments: tool "${tool.tool}" argument "${key}" must be a boolean`,
                    );
                }
                if (spec.enum !== undefined && !spec.enum.includes(value as string | number | boolean)) {
                    throw new InvalidArgumentsError(
                        `invalid_arguments: tool "${tool.tool}" argument "${key}" must be one of ${spec.enum.join(', ')}`,
                    );
                }
                vars[key] = String(value);
            }
            return this.ctx.workflowService().run(tool.file, { vars });
        }

        const accepted = Object.keys(tool.vars);
        for (const [key, value] of Object.entries(args)) {
            if (!Object.hasOwn(tool.vars, key)) {
                throw new InvalidArgumentsError(
                    `invalid_arguments: tool "${tool.tool}" accepts only ${accepted.length === 0 ? 'no arguments' : accepted.join(', ')}; got "${key}"`,
                );
            }
            if (typeof value !== 'string') {
                throw new InvalidArgumentsError(
                    `invalid_arguments: tool "${tool.tool}" argument "${key}" must be a string`,
                );
            }
            vars[key] = value;
        }
        return this.ctx.workflowService().run(tool.file, { vars });
    }

    /** R3/R4 (1715): validate arguments, blank the operator token variable, and execute one manifest CLI tool without a shell. */
    private async callManifestTool(tool: ManifestTool, args: Record<string, unknown>): Promise<unknown> {
        let argv: string[];
        try {
            argv = buildManifestArgv(tool, args);
        } catch {
            throw new InvalidArgumentsError(`invalid_arguments: manifest tool "${tool.tool}" arguments were refused`);
        }

        const env = childProcessEnv();
        // Blank (never delete) the configured operator token variable so executor env merging cannot restore it.
        const tokenEnv = listenerAuthSettings(this.ctx, bearerEnv(this.ctx)).tokenEnv ?? mcpSettings(this.ctx).tokenEnv;
        if (tokenEnv !== null && tokenEnv !== '') {
            env[tokenEnv] = '';
        }

        const [command, ...commandArgs] = argv;
        if (command === undefined) {
            throw new InvalidArgumentsError(`invalid_arguments: manifest tool "${tool.tool}" has an empty command`);
        }
        const executor = this.ctx.processExecutor?.() ?? new NodeProcessExecutor();
        const result = await executor
            .run({
                command,
                args: commandArgs,
                cwd: this.ctx.cwd,
                env,
                timeout: tool.timeoutMs,
            })
            .catch(() => {
                throw manifestFailure(tool.tool, 'execution error');
            });

        if (result.outcome === 'timeout') throw manifestFailure(tool.tool, 'timeout');
        if (result.exitCode !== 0) throw manifestFailure(tool.tool, 'non-zero exit');
        if (Buffer.byteLength(result.stdout, 'utf8') > MANIFEST_MAX_STDOUT_BYTES) {
            throw manifestFailure(tool.tool, 'output limit exceeded');
        }
        if (tool.output === 'json') {
            try {
                return JSON.parse(result.stdout);
            } catch {
                throw manifestFailure(tool.tool, 'invalid json output');
            }
        }
        return { stdout: result.stdout };
    }

    async listResources(meta?: McpRequestMeta): Promise<McpResourceDescriptor[]> {
        if (isScopedCaller(meta?.principal) && !hasCallerScope(meta.principal as CallerPrincipal, 'mcp:read')) {
            throw forbiddenScopeError('caller has no mcp:read scope for resources/list');
        }
        const startedAt = performance.now();
        await this.namespaceReady;
        if (meta?.method === 'resources/list') {
            await this.emitEvent('mcp.resources.listed', {
                resourceCount: RESOURCE_DESCRIPTORS.length,
                ...this.transport(meta),
                durationMs: Math.round(performance.now() - startedAt),
            });
        }
        return RESOURCE_DESCRIPTORS;
    }

    /** Resolved namespace plus the request's transport facts; a status read (no meta) is `direct`. */
    private transport(meta: McpRequestMeta | undefined): Record<string, unknown> {
        return {
            ...(this.resolvedNamespace !== null ? { namespace: this.resolvedNamespace } : {}),
            via: meta?.via ?? 'direct',
            ...(meta?.actor != null ? { actor: meta.actor } : {}),
        };
    }

    /**
     * R1 (1446) + R5 (1447) + R3 (1715): resolve what one tool name IS once per call. A manifest
     * entry is carried on the returned target so authorization and dispatch see the same object.
     */
    private async resolveTool(name: string): Promise<ResolvedToolTarget> {
        const descriptor = TOOL_DESCRIPTORS.find((tool) => tool.name === name);
        if (descriptor !== undefined) {
            if (descriptor.annotations === undefined) return { origin: 'built-in' };
            return { origin: 'built-in', access: descriptor.annotations.readOnlyHint ? 'read' : 'write' };
        }
        const { workflowTools, manifestTools } = await this.exposedTools();
        // G95 1751: the reserved `bot` namespace never resolves to a manifest or workflow entry.
        if (!isReservedBotName(name)) {
            const workflow = workflowTools.find((tool) => tool.tool === name);
            if (workflow !== undefined) {
                return { origin: 'workflow', access: 'write', workflow };
            }
            const manifest = manifestTools.find((tool) => tool.tool === name);
            if (manifest !== undefined) {
                return {
                    origin: 'manifest',
                    ...(manifest.effect !== undefined ? { access: manifest.effect } : {}),
                    manifest,
                };
            }
        }
        return { origin: 'unknown' };
    }

    /** Route one harness tool to its `@gobing-ai/spur-app` service; unknown names are refused. */
    async callTool(name: string, args: Record<string, unknown>, meta?: McpRequestMeta): Promise<McpToolResult> {
        const startedAt = performance.now();
        const argKeys = Object.keys(args).sort();
        // `origin`/`access`/`via` describe the call itself; the actor is the only header value kept,
        // and it stays omitted while unknown so the ledger's own actor column stays null (R1).
        const target = await this.resolveTool(name);
        const identity = {
            origin: target.origin,
            ...(target.access !== undefined ? { access: target.access } : {}),
            via: meta?.via ?? 'direct',
            ...(meta?.actor != null ? { actor: meta.actor } : {}),
        };
        const manifestCall = target.origin === 'manifest';
        try {
            // 1666 R1: authorization sits inside the measured attempt so a scope refusal is counted
            // once like any other completed attempt, while still preceding any dispatch or mutation.
            this.authorizeCall(name, target, meta?.principal);
            const result = await this.dispatchTool(name, args, meta?.principal, target);
            await this.emitEvent('mcp.tool.called', {
                tool: name,
                argKeys,
                durationMs: Math.round(performance.now() - startedAt),
                outcome: 'ok',
                ...identity,
                // Manifest audit rows omit request/result-derived correlation values (B94 1715 R4).
                ...(manifestCall ? {} : correlation(args, result)),
            });
            return result;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const refused = error instanceof McpProtocolError && error.code === 'FORBIDDEN';
            const manifestExecutionFailure = manifestCall && !refused && !(error instanceof InvalidArgumentsError);
            await this.emitEvent('mcp.tool.failed', {
                tool: name,
                argKeys,
                durationMs: Math.round(performance.now() - startedAt),
                outcome: refused ? 'refused' : 'error',
                errorCode: refused ? 'forbidden_scope' : manifestExecutionFailure ? 'tool_error' : toolErrorCode(error),
                // Manifest subprocess diagnostics may contain arbitrary argument values.
                error: manifestExecutionFailure ? 'Manifest tool execution failed' : message,
                ...identity,
                ...(manifestCall ? {} : correlation(args, undefined)),
            });
            throw error;
        }
    }

    /**
     * 1656 R2 scope gate: runs before any dispatch, so a refusal never reaches a mutation.
     * Legacy operator and loopback anonymous keep their existing surface; a scoped caller
     * credential must hold the exact scope — `worker` for worker tools, `mcp:read` for read tools,
     * `mcp:write` for write tools. A manifest tool needs its declared effect and the caller's
     * exact scope plus project restriction (B94 1715 R2).
     */
    private authorizeCall(
        name: string,
        target: ResolvedToolTarget,
        principal: McpRequestPrincipal | null | undefined,
    ): void {
        if (!isScopedCaller(principal)) return;
        if (name === 'sp_hub_status') return; // any authenticated principal may read its own status
        if (WORKER_ONLY_TOOLS.has(name)) {
            if (!hasCallerScope(principal as CallerPrincipal, 'worker')) {
                throw forbiddenScopeError(`tool "${name}" requires the worker scope`);
            }
            if (principal.boundMember === undefined) {
                throw forbiddenScopeError(`tool "${name}" requires a caller credential bound to a member`);
            }
            return;
        }
        if (target.origin === 'manifest') {
            const decision = authorizeManifestTool({
                effect: target.manifest?.effect,
                principal,
                targetProject: normalizeProjectPath(this.ctx.cwd),
            });
            if (!decision.allowed) {
                throw forbiddenScopeError(manifestDenialMessage(name, decision));
            }
            return;
        }
        const required = target.access === 'read' ? 'mcp:read' : 'mcp:write';
        if (!hasCallerScope(principal as CallerPrincipal, required)) {
            throw forbiddenScopeError(`tool "${name}" requires the ${required} scope`);
        }
    }

    /**
     * Observability must never fail the call it describes: a bus handler that throws is logged,
     * not surfaced as a tool error (1376). Awaited so the ledger row exists before the response.
     * A partial context (test slice, older embedding) may carry no bus at all.
     */
    private async emitEvent(name: string, payload: Record<string, unknown>): Promise<void> {
        try {
            await this.ctx.eventBus?.()?.emit(name, payload);
        } catch (error) {
            this.ctx.logger.warn('mcp event emit failed', {
                name,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }

    /** The tool dispatch itself; the wrapper above owns timing and the event (task 1376). */
    private async dispatchTool(
        name: string,
        args: Record<string, unknown>,
        principal: McpRequestPrincipal | null | undefined,
        target: ResolvedToolTarget,
    ): Promise<McpToolResult> {
        // 1392 R2/R5: the advertised schema IS the contract, so an undeclared argument never
        // reaches a service (no status write, no rule file, no fix-applying mode). The throw
        // travels through the caller's catch, which records it as `invalid_arguments` (1376 R2).
        const descriptor = TOOL_DESCRIPTORS.find((tool) => tool.name === name);
        const violation = descriptor === undefined ? null : validateToolArguments(descriptor, args);
        if (violation !== null) throw new InvalidArgumentsError(violation);
        const handler = TOOL_HANDLERS[name];
        if (handler !== undefined) return handler(this.ctx, args, principal);
        const renamed = RENAMED_TOOLS[name];
        if (renamed !== undefined) {
            throw new Error(`tool "${name}" was renamed to "${renamed}"`);
        }
        if (target.workflow !== undefined) return this.callWorkflowTool(target.workflow, args);
        if (target.manifest !== undefined) return this.callManifestTool(target.manifest, args);
        throw new Error(`unknown tool "${name}"; supported: ${TOOL_DESCRIPTORS.map((tool) => tool.name).join(', ')}`);
    }

    /** Read one `spur://` resource through its owning service; unknown schemes are refused. */
    async readResource(uri: string, _meta?: McpRequestMeta): Promise<unknown> {
        if (isScopedCaller(_meta?.principal) && !hasCallerScope(_meta.principal as CallerPrincipal, 'mcp:read')) {
            throw forbiddenScopeError('caller has no mcp:read scope for resources/read');
        }
        const startedAt = performance.now();
        try {
            const result = await this.dispatchResource(uri);
            await this.emitEvent('mcp.resource.read', {
                uri,
                durationMs: Math.round(performance.now() - startedAt),
                outcome: 'ok',
            });
            return result;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            await this.emitEvent('mcp.resource.read', {
                uri,
                durationMs: Math.round(performance.now() - startedAt),
                outcome: 'error',
                errorCode: message.startsWith('unknown ') ? 'unknown_resource' : 'resource_error',
            });
            throw error;
        }
    }

    /** The resource resolver itself; the wrapper above owns timing and the event (task 1376). */
    private async dispatchResource(uri: string): Promise<unknown> {
        const match = /^spur:\/\/(tasks|features|context)\/([^/]+)$/.exec(uri);
        if (match === null) {
            throw new Error(
                `unknown resource "${uri}"; supported: ${RESOURCE_DESCRIPTORS.map((res) => res.uri).join(', ')}`,
            );
        }
        const [, kind, id] = match;
        // `.`/`..` are single segments too — refuse them so the read never resolves outside the leaf dir.
        if (kind === undefined || id === undefined || id === '.' || id === '..') {
            throw new Error(`unknown resource "${uri}"`);
        }
        if (kind === 'tasks') return this.ctx.taskService().show(id);
        if (kind === 'features') {
            const feature: FeatureShowResult | null = await this.ctx.featureService().show(id);
            if (feature === null) throw new Error(`unknown feature ${id}`);
            return feature;
        }
        // Trust boundary: `id` is a single path segment, so the read is confined to the
        // gitignored indexed-context directory — no traversal out of `.spur/context/`.
        return {
            uri,
            name: id,
            mimeType: 'text/markdown',
            text: await this.ctx.fs.readFile(join(this.ctx.cwd, '.spur', 'context', id)),
        };
    }
}

/**
 * The catalog `tools/list` and `resources/list` serve, for readers that report it rather than
 * serve it (the Integrations status contract, 1423 R3). One dispatcher, one resolver: the Board can
 * never advertise a tool the protocol refuses.
 */
export async function readMcpCatalog(ctx: ServerContext): Promise<{
    tools: McpToolDescriptor[];
    manifestToolNames: string[];
    resources: McpResourceDescriptor[];
    namespace: string | null;
    namespaceSource: McpNamespaceSource;
    exposureIssues: McpExposureIssue[];
}> {
    return new McpDispatcher(ctx).catalog();
}

/** Serve an embedded MCP handler over the injected dispatcher (`createMcpDispatcher`). */
export function createMcpHandler(ctx: ServerContext): (req: Request, options?: McpHandlerOptions) => Promise<Response> {
    const dispatcher = new McpDispatcher(ctx);
    return (req: Request, options?: McpHandlerOptions) => handleMcpHttpRequest(req, dispatcher, options);
}

/** The listener switch, the unified token variable name (never the value), and optional namespace. */
function mcpSettings(ctx: ServerContext): {
    enabled: boolean;
    tokenEnv: string | null;
    namespace: string | undefined;
} {
    const boot = typeof ctx.bootConfig === 'function' ? ctx.bootConfig() : undefined;
    const mcp = boot?.mcp;
    return {
        enabled: mcp?.enabled === true,
        tokenEnv: boot?.auth?.tokenEnv ?? null,
        namespace: mcp?.namespace ?? undefined,
    };
}

/** The embedded MCP endpoint module: mounts nothing unless `server.mcp.enabled` is on (R1/AC1). */
export const mcpModule: ServerModule = {
    name: 'mcp',

    mount(app: Hono, ctx: ServerContext | undefined): void {
        if (!ctx) return;
        const settings = mcpSettings(ctx);
        // Off by default. No route, no handler, no path — the surface does not exist, and a
        // boot config without the mcp key (tests / CF Workers default) is the same default-off.
        if (!settings.enabled) return;
        const env = bearerEnv(ctx);
        const authSettings = listenerAuthSettings(ctx, env);
        const warn = (message: string, detail?: Record<string, unknown>): void => {
            if (typeof ctx.logger?.warn === 'function') ctx.logger.warn(message, detail);
        };
        bootstrapMachineLocalToken(env, warn);
        // Bearer-only: missing/invalid tokens are 401 with the challenge header (AC1) — the
        // shared guard (task 1375) carries the mcp realm and envelope; this module keeps the
        // mount-time warning and the per-route call.
        const guard = bearerGuard({
            realm: 'spur-mcp',
            tokenEnv: authSettings.tokenEnv,
            env,
            targetProject: normalizeProjectPath(ctx.cwd),
            listenerLoopback: authSettings.listenerLoopback,
            unauthenticated: () => ({ error: { code: 'UNAUTHENTICATED', message: 'a bearer token is required' } }),
            unconfigured: () => ({
                error: {
                    code: 'INTERNAL_ERROR',
                    message: 'the mcp endpoint has no token configured; set the variable named by server.auth.tokenEnv',
                },
            }),
            forbidden: (message) =>
                Response.json(
                    { error: { code: 'FORBIDDEN', message } },
                    { status: 403, headers: { 'X-Spur-Mcp-Error': 'forbidden' } },
                ),
            // 1376 R4: the refusal is observable without the token — surface, structural reason, path only.
            onDenied: ({ reason, path }) => {
                // A partial context (test slice, older embedding) may carry no bus; observability
                // must never turn a 401 into a 500.
                ctx.eventBus?.()?.emit('auth.denied', { surface: 'mcp', reason, path });
            },
            // 1656 R2: machine-local per-caller credentials resolve on every request.
            resolveCaller: (token) => resolveCallerToken(token),
        });
        // Enabled with an unreadable token variable is a misconfiguration; mounting a surface
        // that refuses everyone is still better than a 404 the operator cannot tell from "off".
        if (guard.configured === false) {
            ctx.logger.warn('mcp endpoint enabled but its token variable is unset; every request will be refused', {
                variable: authSettings.tokenEnv ?? '(server.auth.tokenEnv is not configured)',
            });
        }
        const handleMcp = createMcpHandler(ctx);
        app.post('/mcp', async (c) => {
            const auth = guard.authenticate(c);
            if (auth.denied !== null) return auth.denied;
            if (auth.principal !== null && isScopedCaller(auth.principal)) {
                await ctx.eventBus?.()?.emit('auth.granted', {
                    surface: 'mcp',
                    callerId: auth.principal.callerId,
                    path: c.req.path,
                });
            }
            return handleMcp(c.req.raw, { principal: auth.principal });
        });
    },
};
