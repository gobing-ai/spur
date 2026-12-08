import { dirname, join } from 'node:path';
import type { AgentFleet } from '@gobing-ai/spur-config';
import { CoordinationRunDao, type DbAdapter } from '@gobing-ai/spur-domain';
import type { ActionResult } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import type { AgentRunDeps } from '../services/agent-service';
import type { WarmTurnDispatcher } from '../services/warm-turn-dispatch';
import { isProjectLane } from '../services/worktree-lane-service';
import type { WorkflowAgentService } from './actions/agent-run';

interface FleetWorkItem {
    options: Record<string, unknown>;
    vars: Record<string, string>;
    excludeGlobs?: string[];
    /**
     * G76 1344: the lane the turn runs in (ADR-149). Written by the dispatching pipeline,
     * validated by the member against the project's lane root — a member never runs a turn in
     * a tree it cannot prove belongs to this project.
     */
    cwd?: string;
}

function paths(cwd: string, key: string): { input: string; result: string; state: string } | null {
    // A member-scoped delivery still executes the original stage contract.
    const match = /^([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)(?:\/failover\/[A-Za-z0-9_-]+)?$/.exec(key);
    if (match === null) return null;
    const base = join(cwd, '.spur/run', match[1] as string, 'prompts', match[2] as string);
    return { input: `${base}.execution.json`, result: `${base}.result.json`, state: match[2] as string };
}

/** Read a flag value as a string id, or undefined when absent/empty. */
function stringOrUndefined(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function bindingVars(vars: Record<string, unknown>): Record<string, string> {
    return Object.fromEntries(
        Object.entries(vars).filter(
            ([key, value]) =>
                typeof value === 'string' &&
                (['wbs', 'spurBin', 'implementScopeGuard', 'sessionAffinity'].includes(key) ||
                    key.startsWith('__agentSession') ||
                    key.startsWith('__session.') ||
                    key.startsWith('__agentRouting_')),
        ),
    ) as Record<string, string>;
}

/** True when the envelope's cwd is one of this project's lanes (G76 1344). */
function isLaneCwd(
    input: { cwd: string; lane?: { projectPath: string; fleet?: AgentFleet | null } },
    cwd: string,
): boolean {
    // A member may always run in the tree it was handed — the in-tree dispatch this path had.
    if (cwd === input.cwd) return true;
    const lane = input.lane;
    if (lane !== undefined && cwd === lane.projectPath) return true;
    // No declaration means no lanes: an envelope claiming one is refused rather than trusted.
    if (lane === undefined || lane.fleet === undefined || lane.fleet === null) return false;
    return isProjectLane(lane.projectPath, lane.fleet, cwd);
}

/** The routing identities a review turn records beside the pipeline's own routing var (G76 1344). */
export interface ReviewRoutingIdentity {
    coder: string | null;
    reviewer: string;
    session: 'fresh';
}

/** Read the implement stage's recorded executor, so the review receipt names both sides. */
function coderIdentity(vars: Record<string, string>): string | null {
    const raw = vars.__agentRouting_implement;
    if (raw === undefined) return null;
    try {
        const parsed = JSON.parse(raw) as { agent?: unknown; executor?: unknown };
        const name = typeof parsed.agent === 'string' ? parsed.agent : parsed.executor;
        return typeof name === 'string' && name.length > 0 ? name : null;
    } catch {
        return null;
    }
}

/** Persist a stage contract and discard any result from an earlier attempt. */
export async function writeFleetWorkItem(
    cwd: string,
    runId: string,
    state: string,
    options: Record<string, unknown>,
    vars: Record<string, unknown>,
    excludeGlobs?: string[],
    /** Lane the turn must run in (G76 1344); omitted for an in-tree dispatch. */
    lanePath?: string,
): Promise<void> {
    const file = paths(cwd, `${runId}/${state}`);
    if (file === null) throw new Error('Invalid fleet work-item identity');
    const fs = createNodeFileSystem(cwd);
    if (await fs.exists(file.result)) await fs.deleteFile(file.result);
    await fs.writeFile(
        file.input,
        JSON.stringify({
            options,
            vars: bindingVars(vars),
            excludeGlobs,
            ...(lanePath !== undefined ? { cwd: lanePath } : {}),
        }),
    );
}

/** Read the member's completed contract result; missing or malformed results fail closed. */
export async function readFleetWorkItemResult(cwd: string, runId: string, state: string): Promise<ActionResult | null> {
    const file = paths(cwd, `${runId}/${state}`);
    if (file === null) return null;
    try {
        const result = JSON.parse(await createNodeFileSystem(cwd).readFile(file.result)) as ActionResult;
        return typeof result?.ok === 'boolean' ? result : null;
    } catch {
        return null;
    }
}

/** Fleet phase-mark emitter (task 1273): a boundary name plus bounded identity payload. */
export type FleetPhaseEmit = (phase: string, payload: Record<string, unknown>) => void;

/** Build a phase payload with the correlation ids a keyed run owns. */
function phasePayload(
    phase: string,
    ids: { runId?: string; executionId?: string },
    extra: Record<string, unknown> = {},
): Record<string, unknown> {
    return {
        phase,
        ...(ids.runId !== undefined ? { runId: ids.runId } : {}),
        ...(ids.executionId !== undefined ? { executionId: ids.executionId } : {}),
        at: new Date().toISOString(),
        ...extra,
    };
}

/** The member runs the shared action contract before publishing its completion receipt. */
export async function runFleetWorkItem(input: {
    cwd: string;
    recipient: string;
    key: string;
    messageId: string;
    flags: Record<string, string | boolean>;
    service: WorkflowAgentService;
    runDeps?: AgentRunDeps;
    getDb(): Promise<DbAdapter>;
    /** Phase marks (task 1273); absent where no bus is wired. */
    emitPhase?: FleetPhaseEmit;
    /**
     * Correlated warm-turn dispatcher for THIS keyed request (task 1275). Absent → today's
     * fresh-process path. The turn receipt it records is projected onto the completion receipt
     * separately from the action-contract verdict, never merged into it.
     */
    turn?: WarmTurnDispatcher;
    /**
     * G76 1344: the BASE project path and its declared lane root, so a lane cwd in the envelope
     * can be proven to belong to this project before the turn runs there. Absent = this host
     * accepts no lane cwd and refuses one rather than guessing.
     */
    lane?: { projectPath: string; fleet?: AgentFleet | null };
}): Promise<ActionResult | null> {
    const file = paths(input.cwd, input.key);
    const fs = createNodeFileSystem(input.cwd);
    if (file === null || !(await fs.exists(file.input))) return null;
    input.emitPhase?.(
        'preflight',
        phasePayload(
            'preflight',
            { runId: stringOrUndefined(input.flags['run-id']) },
            { key: input.key, messageId: input.messageId, member: input.recipient },
        ),
    );
    const work = JSON.parse(await fs.readFile(file.input)) as FleetWorkItem;
    if (work !== null && typeof work === 'object' && work.cwd !== undefined && !isLaneCwd(input, work.cwd)) {
        // Never invent a tree: an unprovable cwd is a malformed envelope, not a fallback.
        throw new Error(`Invalid fleet work-item envelope: cwd ${work.cwd} is not a lane of this project`);
    }
    // G76 1344: the turn runs in the lane the dispatching pipeline named, which is where its
    // review evidence (and the task file it is judging) live. Absent = the member's own tree.
    const runCwd = work !== null && typeof work === 'object' && work.cwd !== undefined ? work.cwd : input.cwd;
    if (
        work === null ||
        typeof work.options !== 'object' ||
        work.options === null ||
        Array.isArray(work.options) ||
        typeof work.vars !== 'object' ||
        work.vars === null ||
        Array.isArray(work.vars)
    ) {
        throw new Error(`Invalid fleet work-item envelope: ${file.input}`);
    }
    const { AgentRunActionRunner } = await import('./actions/agent-run');
    const flags = { ...input.flags };
    delete flags.requestMessage;
    delete flags['request-message'];
    // Task 1275 R2: the turn correlation's requestId is the inbox message that asked for this
    // run, so the executor can compose it without reaching back into loop state.
    flags['message-id'] = input.messageId;
    const runId = String(flags['run-id'] ?? crypto.randomUUID());
    const ids = { runId, executionId: stringOrUndefined(flags['execution-id']) };
    input.emitPhase?.(
        'accepted',
        phasePayload('accepted', ids, { key: input.key, messageId: input.messageId, member: input.recipient }),
    );
    const runner = new AgentRunActionRunner(input.service, undefined, undefined, { excludeGlobs: work.excludeGlobs });
    const result = await runner.execute(
        { ...work.options, agent: flags.agent, cwd: runCwd },
        {
            runId,
            stateOrNodeId: file.state,
            workdir: input.cwd,
            vars: bindingVars(work.vars),
            env: {},
        },
        {
            flags,
            deps:
                input.turn === undefined ? input.runDeps : { ...input.runDeps, dispatchTurn: input.turn.dispatchTurn },
        },
    );
    input.emitPhase?.('contract-validated', phasePayload('contract-validated', ids, { ok: result.ok }));
    // Task 1275 R2: the turn receipt (acceptance, native terminal, correlation) is recorded
    // SEPARATELY from the action-contract verdict above — a native success that missed its
    // artifact is still a contract violation, and the reader can see both.
    const turn = input.turn?.lastTurn();
    if (turn !== undefined) input.emitPhase?.('turn-settled', phasePayload('turn-settled', ids, { turn }));
    // Answers stay in their declared artifact; the transport receipt carries only contract metadata.
    const projected: ActionResult = {
        ok: result.ok,
        ...(result.ok ? {} : { error: `Fleet work-item contract failed; inspect member run ${runId}` }),
        ...(result.setVars ? { setVars: bindingVars(result.setVars) } : {}),
        data: Object.fromEntries(
            Object.entries({ ...result.data, ...(turn !== undefined ? { turn } : {}) }).filter(([key]) =>
                ['outcome', 'contract', 'observed', 'escalated', 'turn'].includes(key),
            ),
        ),
    };
    // G76 1344 R2: a review turn records BOTH identities next to the pipeline's own routing var,
    // so a reader can prove the reviewer was a distinct member in a fresh session.
    if (work.options.role === 'reviewer') {
        const identity: ReviewRoutingIdentity = {
            coder: coderIdentity(work.vars),
            reviewer: input.recipient,
            session: 'fresh',
        };
        await fs.writeFile(join(dirname(file.result), 'routing.json'), `${JSON.stringify(identity)}\n`);
    }
    await fs.writeFile(file.result, JSON.stringify(projected));
    const runs = new CoordinationRunDao(await input.getDb());
    let row = await runs.getByRunId(runId);
    if (row === null) {
        await runs.insertStart({
            specId: input.recipient,
            agentKind: String(flags.agent ?? 'unknown'),
            processId: null,
            runId,
            generation: ((await runs.maxGeneration(input.recipient)) ?? 0) + 1,
            startedAt: new Date().toISOString(),
            parentRunId: input.key.split('/')[0],
        });
        row = await runs.getByRunId(runId);
    }
    await runs.updateExit(
        runId,
        result.ok ? 'exited' : 'errored',
        new Date().toISOString(),
        row?.artifact_refs_json ?? '[]',
        {
            messageIds: [input.messageId],
            ...(work.vars.wbs ? { taskId: work.vars.wbs } : {}),
            outcome: result.ok ? 'run-exit-only' : 'errored',
        },
    );
    return projected;
}
