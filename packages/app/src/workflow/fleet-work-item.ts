import { dirname, join } from 'node:path';
import type { AgentFleet } from '@gobing-ai/spur-config';
import { CoordinationRunDao, type DbAdapter, RunDao } from '@gobing-ai/spur-domain';
import type { ActionResult } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import type { AgentRunDeps } from '../services/agent-service';
import { InboxService } from '../services/inbox-service';
import { parseStoredSpurOp } from '../services/spur-op';
import type { WarmTurnDispatcher } from '../services/warm-turn-dispatch';
import { isProjectLane } from '../services/worktree-lane-service';
import type { WorkflowAgentService } from './actions/agent-run';

/** One stage work item: the contract the member runs. */
export interface FleetWorkItem {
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

/** Narrow member-side engine port used by the production local receiver. */
export interface FleetMemberWorkflowRunner {
    runStage(input: {
        signal?: AbortSignal;
        runId: string;
        workdir: string;
        state: string;
        messageId: string;
        memberId: string;
        agent: string;
        options: Record<string, unknown>;
        vars: Record<string, string>;
    }): Promise<{
        run: { status: string };
        action?: ActionResult;
        prompt?: string;
        output?: string;
    }>;
    workspacePath?(runId: string): Promise<string | null>;
}

/** The native action/attempt identity that distinguishes same-state retries. */
export interface FleetDeliveryIdentity {
    actionId?: string;
    attempt?: number;
}

/** A path-safe identity token; native action ids are normally UUIDs, but do not trust that at the boundary. */
export function fleetDeliveryToken(identity: FleetDeliveryIdentity | undefined): string | undefined {
    if (identity?.actionId !== undefined && identity.actionId !== '') {
        return identity.actionId.replace(/[^A-Za-z0-9_-]/g, (char) => `_x${char.codePointAt(0)?.toString(16)}_`);
    }
    if (identity?.attempt !== undefined && Number.isInteger(identity.attempt) && identity.attempt > 0) {
        return `attempt-${identity.attempt}`;
    }
    return undefined;
}

function paths(
    cwd: string,
    key: string,
): { input: string; result: string; state: string; identityToken?: string } | null {
    // A member-scoped delivery still executes the original stage contract. A native action
    // identity is an internal key segment only; the logical state remains the second segment.
    const match =
        /^([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)(?:\/attempt\/([A-Za-z0-9_-]+))?(?:\/failover\/[A-Za-z0-9_-]+)?$/.exec(key);
    if (match === null) return null;
    const identityToken = match[3];
    const stem = identityToken === undefined ? (match[2] as string) : `${match[2]}--${identityToken}`;
    const base = join(cwd, '.spur/run', match[1] as string, 'prompts', stem);
    return {
        input: `${base}.execution.json`,
        result: `${base}.result.json`,
        state: match[2] as string,
        ...(identityToken === undefined ? {} : { identityToken }),
    };
}

/** Recover the native delivery identity from a work-item key for the member-side handle. */
function deliveryIdentityFromKey(key: string): FleetDeliveryIdentity | undefined {
    const token = paths('', key)?.identityToken;
    if (token === undefined) return undefined;
    if (token.startsWith('attempt-')) {
        const attempt = Number(token.slice('attempt-'.length));
        return Number.isInteger(attempt) && attempt > 0 ? { attempt } : undefined;
    }
    return { actionId: token };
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

/** Durable member selection for a fleet stage (1555 R15). */
export interface FleetDeliveryRouting {
    schema: 'spur.fleet-routing/v1';
    runId: string;
    state: string;
    memberId: string;
    requestKey: string;
    /** Native action identity; absent on legacy stage routing records. */
    actionId?: string;
    /** Native attempt number; retained for diagnostics and legacy migration. */
    attempt?: number;
}

function keyFor(runId: string, state: string, identity?: FleetDeliveryIdentity): string {
    const token = fleetDeliveryToken(identity);
    return `${runId}/${state}${token === undefined ? '' : `/attempt/${token}`}`;
}

/** The prompt artifact path for one logical stage attempt. */
export function fleetPromptPath(
    cwd: string,
    runId: string,
    state: string,
    identity?: FleetDeliveryIdentity,
): string | null {
    const file = paths(cwd, keyFor(runId, state, identity));
    return file === null ? null : `${file.input.slice(0, -'.execution.json'.length)}.md`;
}

/** The prompt-directory evidence path shared by the dispatch and member surfaces. */
export function fleetRoutingPath(
    cwd: string,
    runId: string,
    state: string,
    identity?: FleetDeliveryIdentity,
): string | null {
    return fleetRoutingPathForIdentity(cwd, runId, state, identity);
}

/** Read the selected member/key without interpreting unrelated reviewer routing evidence. */
export async function readFleetDeliveryRouting(
    cwd: string,
    runId: string,
    state: string,
    identity?: FleetDeliveryIdentity,
): Promise<FleetDeliveryRouting | null> {
    const route = fleetRoutingPathForIdentity(cwd, runId, state, identity);
    if (route === null) return null;
    try {
        const parsed = JSON.parse(await createNodeFileSystem(cwd).readFile(route)) as Partial<FleetDeliveryRouting>;
        if (
            parsed.schema !== 'spur.fleet-routing/v1' ||
            parsed.runId !== runId ||
            parsed.state !== state ||
            typeof parsed.memberId !== 'string' ||
            parsed.memberId === '' ||
            typeof parsed.requestKey !== 'string' ||
            parsed.requestKey === '' ||
            (identity?.actionId !== undefined && parsed.actionId !== identity.actionId) ||
            (identity?.attempt !== undefined && parsed.attempt !== identity.attempt)
        ) {
            return null;
        }
        return parsed as FleetDeliveryRouting;
    } catch {
        return null;
    }
}

/**
 * Classify the routing file without mistaking the older reviewer identity record for a
 * delivery record.  Both records intentionally share `routing.json`; a malformed delivery
 * record must fail closed, while a reviewer-only record is valid legacy evidence and must not
 * block a fresh dispatch.
 */
export async function fleetDeliveryRoutingState(
    cwd: string,
    runId: string,
    state: string,
    identity?: FleetDeliveryIdentity,
): Promise<'absent' | 'unrelated' | 'valid' | 'malformed'> {
    const route = fleetRoutingPathForIdentity(cwd, runId, state, identity);
    if (route === null) return 'absent';
    const fs = createNodeFileSystem(cwd);
    if (!(await fs.exists(route))) return 'absent';
    try {
        const parsed = JSON.parse(await fs.readFile(route)) as Record<string, unknown>;
        // A reviewer routing record has no delivery discriminator.  Keep it intact and let the
        // dispatch create the delivery half when the first request is accepted.
        const looksLikeDelivery =
            parsed !== null &&
            typeof parsed === 'object' &&
            (parsed.schema !== undefined || parsed.memberId !== undefined || parsed.requestKey !== undefined);
        if (!looksLikeDelivery) return 'unrelated';
        return (await readFleetDeliveryRouting(cwd, runId, state, identity)) === null ? 'malformed' : 'valid';
    } catch {
        return 'malformed';
    }
}

/** Merge delivery evidence with any reviewer identity already written for this stage. */
export async function writeFleetDeliveryRouting(cwd: string, routing: FleetDeliveryRouting): Promise<void> {
    const route = fleetRoutingPathForIdentity(cwd, routing.runId, routing.state, routing);
    if (route === null) throw new Error('Invalid fleet routing identity');
    const fs = createNodeFileSystem(cwd);
    let prior: Record<string, unknown> = {};
    try {
        const parsed = JSON.parse(await fs.readFile(route)) as unknown;
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
            prior = parsed as Record<string, unknown>;
        }
    } catch {
        // The delivery record is authoritative for member selection; an absent reviewer record is normal.
    }
    await fs.writeFile(route, `${JSON.stringify({ ...prior, ...routing })}\n`);
}

/** Read/write route paths keep legacy stages at `state.routing.json` and isolate native attempts. */
function fleetRoutingPathForIdentity(
    cwd: string,
    runId: string,
    state: string,
    identity?: FleetDeliveryIdentity,
): string | null {
    const file = paths(cwd, keyFor(runId, state, identity));
    if (file === null) return null;
    return file.identityToken === undefined
        ? join(dirname(file.input), 'routing.json')
        : `${file.input.slice(0, -'.execution.json'.length)}.routing.json`;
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
    /** Native action/attempt identity; omitted for legacy direct work-item callers. */
    identity?: FleetDeliveryIdentity,
): Promise<FleetWorkItem> {
    const file = paths(cwd, keyFor(runId, state, identity));
    if (file === null) throw new Error('Invalid fleet work-item identity');
    const fs = createNodeFileSystem(cwd);
    if (await fs.exists(file.result)) await fs.deleteFile(file.result);
    const envelope: FleetWorkItem = {
        options,
        vars: bindingVars(vars),
        ...(excludeGlobs === undefined ? {} : { excludeGlobs }),
        ...(lanePath !== undefined ? { cwd: lanePath } : {}),
    };
    await fs.writeFile(file.input, JSON.stringify(envelope));
    // 1583 R2: the same envelope rides the dispatch message, so a receiver needs no local file.
    return envelope;
}

/** Read the member's completed contract result; missing or malformed results fail closed. */
export async function readFleetWorkItemResult(
    cwd: string,
    runId: string,
    state: string,
    identity?: FleetDeliveryIdentity,
): Promise<ActionResult | null> {
    const file = paths(cwd, keyFor(runId, state, identity));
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

/** The stage work item a SpurOp carried, or null for a text-only (legacy) dispatch. */
async function workItemFromOp(input: {
    messageId: string;
    getDb(): Promise<DbAdapter>;
}): Promise<FleetWorkItem | null> {
    try {
        const message = await new InboxService({ getDb: input.getDb }).get(input.messageId);
        const carried = parseStoredSpurOp(message?.op ?? null)?.payload?.workItem;
        if (carried === undefined) return null;
        const candidate = carried as unknown as FleetWorkItem;
        return typeof candidate === 'object' && candidate !== null && typeof candidate.options === 'object'
            ? candidate
            : null;
    } catch {
        return null;
    }
}

/** Run the work item's shared action contract and publish the member completion receipt. */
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
    /** Production local member engine; absent for legacy direct subprocess members/tests. */
    memberWorkflow?: FleetMemberWorkflowRunner;
}): Promise<ActionResult | null> {
    const file = paths(input.cwd, input.key);
    const fs = createNodeFileSystem(input.cwd);
    // 1583 R2: the dispatcher carries the envelope in the message, so prefer it over the local
    // sidecar. The file stays the fallback for a text-only (legacy) dispatch; remove the fallback
    // one release after 1583 lands, once no text-only stage message is observed in `inbox_messages`.
    if (file === null) return null;
    const carried = await workItemFromOp(input);
    if (carried === null && !(await fs.exists(file.input))) return null;
    input.emitPhase?.(
        'preflight',
        phasePayload(
            'preflight',
            { runId: stringOrUndefined(input.flags['run-id']) },
            { key: input.key, messageId: input.messageId, member: input.recipient },
        ),
    );
    const work = carried ?? (JSON.parse(await fs.readFile(file.input)) as FleetWorkItem);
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
    const db = await input.getDb();
    const runs = new CoordinationRunDao(db);
    let row = await runs.getByRunId(runId);
    if (row === null) {
        await runs.insertStart({
            specId: input.recipient,
            agentKind: String(flags.agent ?? 'unknown'),
            processId: null,
            runId,
            generation: ((await runs.maxGeneration(input.recipient)) ?? 0) + 1,
            startedAt: new Date().toISOString(),
            // The member run is a child execution, but the request key's first segment is the
            // logical parent workflow. Never synthesize the nested engine run id into this edge.
            parentRunId: input.key.split('/')[0],
            messageIds: [input.messageId],
            ...(work.vars.wbs ? { taskId: work.vars.wbs } : {}),
        });
        row = await runs.getByRunId(runId);
    }
    input.emitPhase?.(
        'accepted',
        phasePayload('accepted', ids, { key: input.key, messageId: input.messageId, member: input.recipient }),
    );
    let memberRun: Awaited<ReturnType<FleetMemberWorkflowRunner['runStage']>> | undefined;
    let result: ActionResult;
    try {
        // Register first. A concurrent parent cancel now either sees this row or has already
        // become durable, including when this request was still waiting in the inbox.
        const parent = row?.parent_run_id;
        const signal = input.runDeps?.signal;
        if (
            signal?.aborted ||
            (parent && (await new RunDao(db).traceRowById(parent))?.terminal_reason === 'cancelled')
        ) {
            result = { ok: false, error: 'Fleet work cancelled before dispatch' };
        } else if (input.memberWorkflow !== undefined) {
            memberRun = await input.memberWorkflow.runStage({
                ...(signal ? { signal } : {}),
                runId,
                workdir: runCwd,
                state: file.state,
                messageId: input.messageId,
                memberId: input.recipient,
                agent: String(flags.agent ?? 'claude'),
                options: work.options,
                vars: bindingVars(work.vars),
            });
            const action = memberRun.action;
            result =
                action === undefined
                    ? {
                          ok: memberRun.run.status !== 'failed',
                          ...(memberRun.run.status === 'failed' ? { error: 'member workflow failed' } : {}),
                          data: {},
                      }
                    : action;
            if (memberRun.run.status === 'paused') {
                result = {
                    ...result,
                    ok: true,
                    data: {
                        ...result.data,
                        escalated: true,
                        ...(memberRun.prompt === undefined ? {} : { prompt: memberRun.prompt }),
                    },
                };
            }
        } else {
            const runner = new AgentRunActionRunner(input.service, undefined, undefined, {
                excludeGlobs: work.excludeGlobs,
            });
            result = await runner.execute(
                { ...work.options, agent: flags.agent, cwd: runCwd },
                {
                    runId,
                    stateOrNodeId: file.state,
                    ...(signal ? { signal } : {}),
                    workdir: input.cwd,
                    vars: bindingVars(work.vars),
                    env: {},
                },
                {
                    flags,
                    deps:
                        input.turn === undefined
                            ? input.runDeps
                            : { ...input.runDeps, dispatchTurn: input.turn.dispatchTurn },
                },
            );
        }
    } catch (error) {
        await runs.updateExit(runId, 'errored', new Date().toISOString(), row?.artifact_refs_json ?? '[]', {
            messageIds: [input.messageId],
            ...(work.vars.wbs ? { taskId: work.vars.wbs } : {}),
            outcome: 'errored',
        });
        throw error;
    }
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
                ['outcome', 'contract', 'observed', 'escalated', 'prompt', 'turn'].includes(key),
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
        let prior: Record<string, unknown> = {};
        try {
            const parsed = JSON.parse(await fs.readFile(join(dirname(file.result), 'routing.json'))) as unknown;
            if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
                prior = parsed as Record<string, unknown>;
            }
        } catch {
            // The reviewer identity is still useful when no dispatch record exists.
        }
        await fs.writeFile(
            join(dirname(file.result), 'routing.json'),
            `${JSON.stringify({ ...prior, ...identity })}\n`,
        );
    }
    await fs.writeFile(file.result, JSON.stringify(projected));
    if (memberRun?.run.status === 'paused') {
        const inboxMessage = await new InboxService({ getDb: input.getDb }).get(input.messageId);
        const contextId = inboxMessage?.contextId ?? inboxMessage?.threadId ?? input.messageId;
        const prompt = memberRun.prompt ?? 'the member needs input';
        const deliveryIdentity = deliveryIdentityFromKey(input.key);
        const workspace = input.memberWorkflow?.workspacePath
            ? await input.memberWorkflow.workspacePath(runId)
            : runCwd;
        const handleRoot = workspace ?? runCwd;
        const handlePath = join(handleRoot, '.spur', 'run', runId, 'input-required.json');
        await fs.ensureDir(dirname(handlePath));
        await fs.writeFile(
            handlePath,
            `${JSON.stringify(
                {
                    prompt,
                    contextId,
                    // A2A protocol task id is always the inbox request message id, never the
                    // planning WBS stored in inboxMessage.taskId (a2a-task-service validates match).
                    taskId: input.messageId,
                    memberId: input.recipient,
                    round: 1,
                    runId,
                    workflowRunId: runId,
                    workflowState: file.state,
                    ...(deliveryIdentity?.actionId === undefined ? {} : { actionId: deliveryIdentity.actionId }),
                    ...(deliveryIdentity?.attempt === undefined ? {} : { attempt: deliveryIdentity.attempt }),
                },
                null,
                2,
            )}\n`,
        );
        await runs.updateInputRequired(runId, row?.artifact_refs_json ?? '[]', {
            messageIds: [input.messageId],
            ...(work.vars.wbs ? { taskId: work.vars.wbs } : {}),
        });
        return projected;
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
