import { randomUUID } from 'node:crypto';
import { relative, resolve } from 'node:path';
import { ActionRunDao, RunDao, type RunDefinitionSource } from '@gobing-ai/spur-domain';
import type {
    ActionResult,
    WorkflowRunResult as EngineWorkflowRunResult,
    WorkflowDef,
} from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, type FileSystem } from '@gobing-ai/ts-runtime';
import { resolveConfinedPath } from '../workflow/physical-path';
import { StageHandoffSchema, settledStageHandoffPath } from '../workflow/stage-handoff';
import { shQuoteStrict as shellQuote } from './shell-quote';
import { WorkflowEngineFactory } from './workflow-engine-factory';
import type { WorkflowAppServiceContext } from './workflow-service';

/** Input for one durable member-side workflow execution. */
export interface WorkflowMemberStageInput {
    signal?: AbortSignal;
    runId: string;
    workdir: string;
    state: string;
    messageId: string;
    memberId: string;
    agent: string;
    options: Record<string, unknown>;
    vars: Record<string, string>;
}

/** Engine result returned to the member loop; the loop owns the coordination receipt. */
export interface WorkflowMemberStageResult {
    run: EngineWorkflowRunResult;
    action?: ActionResult;
    prompt?: string;
    output?: string;
}

/** The production local-member port shared by fleet work items and A2A continuation. */
export interface WorkflowMemberContinuationPort {
    runStage(input: WorkflowMemberStageInput): Promise<WorkflowMemberStageResult>;
    continuePaused(
        runId: string,
        options: { answerText: string; hitlVar?: string },
    ): Promise<EngineWorkflowRunResult & { output?: string }>;
    pendingGate(runId: string): Promise<{ kind: string; prompt?: string } | null>;
    workspacePath(runId: string): Promise<string | null>;
}

interface PersistedMemberDefinition {
    workflow: WorkflowDef;
    source: RunDefinitionSource;
    workdir: string;
}

function pathSegment(value: string, name: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error(`member workflow ${name} must be a safe path segment`);
    return value;
}

async function confinedPath(fs: FileSystem, root: string, candidate: string, label: string): Promise<string> {
    try {
        return await resolveConfinedPath(fs, root, candidate);
    } catch {
        throw new Error(`member workflow ${label} escapes its lane workspace`);
    }
}

// The parent already resolved the action options. The child engine interpolates
// option values once more, so bind only the dollar sign of each literal opener.
// This keeps prompt text out of the child variable map and survives a reload.
function memberLiteral(value: unknown): unknown {
    if (typeof value === 'string') return value.replaceAll('${', `\${vars.__memberDollar}{`);
    if (Array.isArray(value)) return value.map(memberLiteral);
    if (value !== null && typeof value === 'object') return memberOptions(value);
    return value;
}

function memberOptions(value: object): Record<string, unknown> {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, memberLiteral(item)]));
}

function asActionResult(value: string | null): ActionResult | undefined {
    if (value === null) return undefined;
    try {
        const parsed = JSON.parse(value) as ActionResult;
        return typeof parsed?.ok === 'boolean' ? parsed : undefined;
    } catch {
        return undefined;
    }
}

async function memberQuestionPath(
    fs: FileSystem,
    workdir: string,
    runId: string,
    options: Record<string, unknown>,
): Promise<string> {
    const configured =
        typeof options.escalationFile === 'string' && options.escalationFile !== ''
            ? options.escalationFile
            : `.spur/run/${runId}/member-question.md`;
    return await confinedPath(fs, workdir, configured, 'question file');
}

/**
 * Runs a fleet member inside a real persisted workflow engine run. This is deliberately separate
 * from WorkflowAppService.run/continuePaused: the outer workflow owns the project worktree lease,
 * while this nested member run only owns its engine CAS and its lane-local workflow definition.
 */
export class WorkflowMemberRunner implements WorkflowMemberContinuationPort {
    private readonly factory: WorkflowEngineFactory;

    constructor(private readonly ctx: WorkflowAppServiceContext) {
        this.factory = new WorkflowEngineFactory(ctx);
    }

    async runStage(input: WorkflowMemberStageInput): Promise<WorkflowMemberStageResult> {
        const runId = pathSegment(input.runId, 'run id');
        const workdir = resolve(input.workdir);
        pathSegment(input.state, 'state');
        const fs = createNodeFileSystem(workdir);
        const questionFile = await memberQuestionPath(fs, workdir, runId, input.options);
        const definitionPath = await confinedPath(fs, workdir, `.spur/run/${runId}/member-workflow.json`, 'definition');
        const definition = this.definition(input, workdir, runId, questionFile);
        await fs.ensureDir(resolve(workdir, '.spur/run', runId));
        await fs.writeFile(definitionPath, `${JSON.stringify(definition, null, 2)}\n`);
        const source: RunDefinitionSource = { path: definitionPath, layer: 'project', workdir };
        const engine = await this.factory.createEngineService({
            extensions: { workflow: definition, file: definitionPath },
            definitionSource: source,
        });
        const run = await engine.run(definition, {
            ...(input.signal ? { signal: input.signal } : {}),
            runId,
            workdir,
            vars: definition.vars,
        });
        return await this.resultWithEvidence(run, workdir, questionFile);
    }

    async continuePaused(
        runId: string,
        options: { answerText: string; hitlVar?: string },
    ): Promise<EngineWorkflowRunResult & { output?: string }> {
        const persisted = await this.loadDefinition(runId);
        await this.promotePendingHandoff(persisted.workdir, runId);
        const engine = await this.factory.createEngineService({
            extensions: { workflow: persisted.workflow, file: persisted.source.path },
            definitionSource: persisted.source,
        });
        const run = await engine.resumeRun(persisted.workflow, runId, {
            workdir: persisted.workdir,
            vars: { [options.hitlVar ?? '__hitlInput']: options.answerText },
            resumeOwner: { attemptId: randomUUID() },
        });
        const evidence = await this.resultWithEvidence(
            run,
            persisted.workdir,
            await this.questionPathFromDefinition(persisted.workflow, persisted.workdir, runId),
        );
        return { ...run, ...(evidence.output === undefined ? {} : { output: evidence.output }) };
    }

    async pendingGate(runId: string): Promise<{ kind: string; prompt?: string } | null> {
        const persisted = await this.loadDefinition(runId);
        const row = await new RunDao(await this.ctx.getDb()).traceRowById(runId);
        if (row?.status !== 'paused' && row?.status !== 'interrupted') return null;
        const questionFile = await this.questionPathFromDefinition(persisted.workflow, persisted.workdir, runId);
        const fs = createNodeFileSystem(persisted.workdir);
        if (!(await fs.exists(questionFile))) return { kind: 'hitl.input' };
        return { kind: 'hitl.input', prompt: (await fs.readFile(questionFile)).trim() };
    }

    async workspacePath(runId: string): Promise<string | null> {
        try {
            return (await this.loadDefinition(runId)).workdir;
        } catch {
            return null;
        }
    }

    private definition(
        input: WorkflowMemberStageInput,
        workdir: string,
        runId: string,
        questionFile: string,
    ): WorkflowDef {
        const actionOptions: Record<string, unknown> = {
            ...memberOptions(input.options),
            agent: input.agent,
            cwd: workdir,
            escalationFile: relative(workdir, questionFile),
        };
        const escapedQuestionFile = shellQuote(questionFile);
        return {
            kind: 'state-machine',
            name: `spur-member-${runId}`,
            version: '1',
            initialState: 'execute',
            iterationBound: 32,
            vars: {
                ...input.vars,
                __memberDollar: '$',
                executor: 'subprocess',
                __memberQuestionFile: questionFile,
                __memberPrompt: '',
                __hitlInput: '',
            },
            states: [
                {
                    id: 'execute',
                    onEnter: [{ kind: 'agent.run', options: actionOptions }],
                },
                {
                    id: 'ask',
                    pause: true,
                    onEnter: [
                        {
                            kind: 'file.read.into-var',
                            options: { path: questionFile, var: '__memberPrompt' },
                        },
                        {
                            kind: 'hitl.input',
                            options: { prompt: `\${vars.__memberPrompt}`, var: '__hitlInput' },
                        },
                    ],
                },
                { id: 'done' },
                { id: 'failed' },
            ],
            transitions: [
                {
                    from: 'execute',
                    to: 'ask',
                    guard: { kind: 'shell', options: { command: `test -s ${escapedQuestionFile}` } },
                },
                {
                    from: 'execute',
                    to: 'done',
                    guard: { kind: 'shell', options: { command: `test ! -s ${escapedQuestionFile}` } },
                },
                {
                    from: 'ask',
                    to: 'execute',
                    guard: { kind: 'shell', options: { command: 'test -n "$__hitlInput"' } },
                },
                {
                    from: 'ask',
                    to: 'failed',
                    terminalReason: 'cancelled',
                    guard: { kind: 'always' },
                },
            ],
            terminalStates: ['done', 'failed'],
            failureStates: ['failed'],
        };
    }

    private async questionPathFromDefinition(workflow: WorkflowDef, workdir: string, runId: string): Promise<string> {
        const fs = createNodeFileSystem(workdir);
        if (workflow.kind === 'state-machine' || workflow.kind === undefined) {
            const execute = workflow.states.find((state) => state.id === 'execute');
            const action = execute?.onEnter?.find((entry) => entry.kind === 'agent.run');
            return await memberQuestionPath(fs, workdir, runId, action?.options ?? {});
        }
        return await memberQuestionPath(fs, workdir, runId, {});
    }

    private async resultWithEvidence(
        run: EngineWorkflowRunResult,
        workdir: string,
        questionFile: string,
    ): Promise<WorkflowMemberStageResult> {
        const rows = await new ActionRunDao(await this.ctx.getDb()).actionRowsByRunId(run.runId);
        const action = [...rows].reverse().find((row) => row.kind === 'agent.run');
        const prompt = (await createNodeFileSystem(workdir).exists(questionFile))
            ? (await createNodeFileSystem(workdir).readFile(questionFile)).trim()
            : undefined;
        const result = asActionResult(action?.result_json ?? null);
        const output =
            result?.data !== undefined && typeof result.data.answer === 'string'
                ? result.data.answer
                : result?.data !== undefined && typeof result.data.stdout === 'string'
                  ? result.data.stdout
                  : undefined;
        return {
            run,
            ...(result === undefined ? {} : { action: result }),
            ...(prompt === undefined || prompt === '' ? {} : { prompt }),
            ...(output === undefined ? {} : { output }),
        };
    }

    private async loadDefinition(runId: string): Promise<PersistedMemberDefinition> {
        const row = await new RunDao(await this.ctx.getDb()).traceRowById(pathSegment(runId, 'run id'));
        if (row === undefined) throw new Error(`member workflow run "${runId}" was not found`);
        let metadata: Record<string, unknown>;
        try {
            const parsed = JSON.parse(row.metadata_json) as unknown;
            metadata =
                parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
                    ? (parsed as Record<string, unknown>)
                    : {};
        } catch {
            metadata = {};
        }
        const rawSource = metadata.definitionSource;
        if (rawSource === null || typeof rawSource !== 'object' || Array.isArray(rawSource)) {
            throw new Error(`member workflow run "${runId}" has no persisted definition source`);
        }
        const source = rawSource as { path?: unknown; layer?: unknown; workdir?: unknown };
        if (
            typeof source.path !== 'string' ||
            typeof source.workdir !== 'string' ||
            (source.layer !== 'project' &&
                source.layer !== 'registered' &&
                source.layer !== 'shared' &&
                source.layer !== 'bundled')
        ) {
            throw new Error(`member workflow run "${runId}" has an invalid definition source`);
        }
        const workdir = resolve(source.workdir);
        const fs = createNodeFileSystem(workdir);
        const path = await confinedPath(fs, workdir, source.path, 'persisted definition');
        const raw = await fs.readFile(path);
        const workflow = JSON.parse(raw) as WorkflowDef;
        const layer = source.layer === 'bundled' ? 'shared' : source.layer;
        return { workflow, source: { path, layer, workdir }, workdir };
    }

    /** Preserve each answered pause as immutable action evidence before the next same-state action runs. */
    private async promotePendingHandoff(workdir: string, runId: string): Promise<void> {
        const fs = createNodeFileSystem(workdir);
        const handoffDir = fs.resolve('.spur', 'run', runId, 'handoffs');
        if (!(await fs.exists(handoffDir))) return;
        for (const name of await fs.readDir(handoffDir)) {
            if (!name.endsWith('.pending.json')) continue;
            const handoff = StageHandoffSchema.parse(JSON.parse(await fs.readFile(fs.resolve(handoffDir, name))));
            if (handoff.runId !== runId || handoff.actionId === undefined) continue;
            // This immutable promotion is part of resume durability. A write failure must abort
            // the continuation before the engine starts the next action; silently falling back to
            // an older settlement would let a downstream stage consume stale predecessor inputs.
            await fs.writeFile(
                fs.resolve(settledStageHandoffPath('.spur/run', handoff)),
                `${JSON.stringify(handoff, null, 2)}\n`,
            );
        }
    }
}
