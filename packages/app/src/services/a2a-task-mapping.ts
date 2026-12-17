/**
 * The one A2A task vocabulary (feature G81 R2, task 1510).
 *
 * Before this module each hop of a member dispatch named its own result: the receiver projected a
 * `TaskState`, the sender flattened one into `A2aTurnResult`, the fleet sender into
 * `FleetReceiptStatus`, and the local member path into `MemberDispatchResult`. Four vocabularies for
 * one wire contract meant four places to keep the ADR-126 A4 meanings correct. This module is the
 * single one: an `A2aTaskOutcome` carries the protocol's `TaskState` plus Spur metadata, and every
 * other spelling is a projection of it.
 *
 * Durable truth does not live here. The inbox and `coordination_runs` remain the store (ADR-148);
 * these are wire shapes. `WorkItemReceipt` (`workflow/receipt.ts`) stays the workflow evidence type —
 * a persisted receipt is not a network task and is deliberately not replaced by one.
 */

/** Every `TaskState` this repository speaks, in protocol spelling (v1.0 `a2a.proto`). */
export const A2A_TASK_STATES = [
    'TASK_STATE_UNSPECIFIED',
    'TASK_STATE_SUBMITTED',
    'TASK_STATE_WORKING',
    'TASK_STATE_COMPLETED',
    'TASK_STATE_FAILED',
    'TASK_STATE_CANCELED',
    'TASK_STATE_REJECTED',
    'TASK_STATE_INPUT_REQUIRED',
    'TASK_STATE_AUTH_REQUIRED',
] as const;

/** One `TaskState`. `CANCELED` is the protocol's own spelling (one L), not a typo. */
export type A2ATaskState = (typeof A2A_TASK_STATES)[number];

/**
 * A message part (G82 1547). A2A v1 carries text and typed data: `text` is the human-readable body,
 * `data` is a structured artifact a workflow reads without scraping the reply.
 */
export type A2APart = { text: string } | { data: Record<string, unknown>; mediaType?: string };

/** The first text payload in a parts list; a data part is not a message body. */
export function firstTextPart(parts: A2APart[] | undefined): string | undefined {
    for (const part of parts ?? []) if ('text' in part) return part.text;
    return undefined;
}

/** Every data part's payload, in artifact order (typed artifacts only — text parts are skipped). */
export function dataPartsOf(
    artifacts: A2ATask['artifacts'],
): Array<{ artifactId: string; data: Record<string, unknown> }> {
    return (artifacts ?? []).flatMap((artifact) =>
        artifact.parts.flatMap((part) =>
            'data' in part ? [{ artifactId: artifact.artifactId, data: part.data }] : [],
        ),
    );
}

/** The `Message` object echoed in a task's history and status. */
export interface A2AMessage {
    messageId: string;
    role: 'ROLE_USER' | 'ROLE_AGENT';
    parts: A2APart[];
}

/**
 * The only two uncertainty markers a member outcome may carry (ADR-126 A4). `not-started` means the
 * work provably never began, so another member may be chosen; `outcome-unknown` means a wait ended
 * without terminal evidence, so nothing may be re-sent.
 */
export type A2aOutcomeUncertainty = 'not-started' | 'outcome-unknown';

/** The durable handle projected when a task is waiting for input. */
export interface A2aInputRequiredMetadata {
    prompt: string;
    contextId: string;
    taskId: string;
    memberId: string;
    round: number;
    /** The workflow/engine run to resume; distinct from the coordination row id. */
    workflowRunId?: string;
    workflowState?: string;
}

/** Spur metadata on a task or outcome. Absent information stays absent — never a placeholder. */
export interface A2aTaskMetadata {
    /** The member run behind this task, when one was started. */
    runId?: string;
    /** Only ever `not-started` or `outcome-unknown`; a terminal state needs no marker. */
    outcome?: A2aOutcomeUncertainty;
    /** The branch a write-shaped member landed its answer on (never fetched here). */
    remoteBranch?: string;
    /** Why a task is not terminal-ok: the member's error, `timeout`, `canceled`, … */
    reason?: string;
    /** The member executor's exit code, when a process reported one. */
    exitCode?: number;
    /** Set by the cancel route: intent recorded vs. the child actually stopped. */
    runStopped?: boolean;
    /** The typed operation this task carries (1580 R5), when it was sent as a SpurOp. */
    op?: { type: string; id: string; action: string };
    /**
     * 1582 R2: whether the op's corpus condition holds once the turn is over. `done` is corpus
     * truth; `turn-finished-not-done` means only the member's turn ended.
     */
    opDone?: 'done' | 'turn-finished-not-done';
    /** The corpus fact behind {@link opDone}, e.g. `task 1580 status testing`. */
    opDoneDetail?: string;
    /** The persisted input-required handle, when the task is waiting for an answer. */
    inputRequired?: A2aInputRequiredMetadata;
}

/** The `Task` object `SendMessage`/`GetTask` answer with. */
export interface A2ATask {
    id: string;
    contextId: string;
    status: { state: A2ATaskState; message?: A2AMessage; timestamp?: string };
    artifacts?: { artifactId: string; parts: A2APart[] }[];
    history?: A2AMessage[];
    metadata?: A2aTaskMetadata;
}

/**
 * One member dispatch result — the single shape every sender maps into.
 *
 * `task` is absent when there is no durable task to read: a refusal before enqueue (nothing was
 * written) or an enqueue that never happened. A caller that sees no `task` must not cancel or
 * re-read it.
 */
export interface A2aTaskOutcome {
    state: A2ATaskState;
    metadata: A2aTaskMetadata;
    task?: A2ATask;
}

/** True when the state is terminal (no further wait can change it). */
export function isTerminalTaskState(state: A2ATaskState): boolean {
    return state === 'TASK_STATE_COMPLETED' || state === 'TASK_STATE_FAILED' || state === 'TASK_STATE_CANCELED';
}

/**
 * The outcome readers a sender needs, expressed over the ONE vocabulary instead of a parallel
 * status union (G82 1545). `metadata.outcome` outranks `state`: an uncertainty marker says what
 * the caller may do next, which a protocol state alone cannot (ADR-126 A4).
 */
export function notStartedOutcome(outcome: A2aTaskOutcome): boolean {
    if (outcome.metadata.outcome !== undefined) return outcome.metadata.outcome === 'not-started';
    return outcome.state === 'TASK_STATE_REJECTED';
}

/** A wait that ended without terminal evidence, or a state that is still in flight. */
export function unknownOutcome(outcome: A2aTaskOutcome): boolean {
    if (outcome.metadata.outcome !== undefined) return outcome.metadata.outcome === 'outcome-unknown';
    return !isTerminalTaskState(outcome.state) && outcome.state !== 'TASK_STATE_REJECTED';
}

/** Terminal success. */
export function completedOutcome(outcome: A2aTaskOutcome): boolean {
    return outcome.metadata.outcome === undefined && outcome.state === 'TASK_STATE_COMPLETED';
}

/** Terminal failure — a canceled task is not a success, so a retry rule never reads it as done. */
export function failedOutcome(outcome: A2aTaskOutcome): boolean {
    return (
        outcome.metadata.outcome === undefined &&
        (outcome.state === 'TASK_STATE_FAILED' || outcome.state === 'TASK_STATE_CANCELED')
    );
}

/** True when only this outcome may step to another member (ADR-126 A4). */
export function mayRedispatch(outcome: A2aTaskOutcome): boolean {
    return outcome.metadata.outcome === 'not-started';
}

/**
 * Project one durable record onto its state.
 *
 * A cancel intent outranks the receipt: a stopped run exits `errored`, and the caller must still
 * read `canceled` (1422 R5/AC4).
 */
export function projectTaskState(input: {
    canceled: boolean;
    runStatus: 'running' | 'exited' | 'errored' | null;
    messageStatus: string;
    inputRequired?: boolean;
}): A2ATaskState {
    if (input.canceled) return 'TASK_STATE_CANCELED';
    if (input.runStatus === 'exited') return 'TASK_STATE_COMPLETED';
    if (input.runStatus === 'errored') return 'TASK_STATE_FAILED';
    if (input.inputRequired === true) return 'TASK_STATE_INPUT_REQUIRED';
    if (input.runStatus === 'running') return 'TASK_STATE_WORKING';
    if (input.messageStatus === 'failed') return 'TASK_STATE_FAILED';
    if (input.messageStatus === 'claimed') return 'TASK_STATE_WORKING';
    return 'TASK_STATE_SUBMITTED';
}

/** Build an outcome from a state, keeping absent metadata absent. */
export function taskOutcome(state: A2ATaskState, metadata: A2aTaskMetadata = {}, task?: A2ATask): A2aTaskOutcome {
    return { state, metadata, ...(task === undefined ? {} : { task }) };
}

/**
 * A refusal before enqueue: nothing was written, so this is the only outcome that may pick another
 * member. No `task` is attached — there is nothing durable to read.
 */
export function notStarted(reason: string): A2aTaskOutcome {
    return { state: 'TASK_STATE_REJECTED', metadata: { outcome: 'not-started', reason } };
}

/**
 * A wait that ended after the request may already have been delivered. `state` is the last state
 * observed (never a fabricated terminal failure); `UNSPECIFIED` when nothing was observed at all.
 */
export function outcomeUnknown(state: A2ATaskState = 'TASK_STATE_UNSPECIFIED', metadata: A2aTaskMetadata = {}) {
    return { state, metadata: { ...metadata, outcome: 'outcome-unknown' as const } };
}

/**
 * Map a remote task's terminal state onto the sender's outcome. `null` means "no terminal verdict
 * yet" — the caller keeps waiting (design §4.2).
 */
export function terminalOutcomeOf(task: A2ATask): A2aTaskOutcome | null {
    const state = task.status.state;
    const reason = firstTextPart(task.status.message?.parts);
    const metadata: A2aTaskMetadata = {
        ...(task.metadata?.runId === undefined ? {} : { runId: task.metadata.runId }),
        ...(task.metadata?.remoteBranch === undefined ? {} : { remoteBranch: task.metadata.remoteBranch }),
        ...(task.metadata?.inputRequired === undefined ? {} : { inputRequired: task.metadata.inputRequired }),
    };
    if (state === 'TASK_STATE_COMPLETED') return taskOutcome(state, metadata, task);
    if (state === 'TASK_STATE_FAILED' || state === 'TASK_STATE_REJECTED' || state === 'TASK_STATE_CANCELED') {
        return taskOutcome(
            state,
            { ...metadata, reason: reason ?? (state === 'TASK_STATE_CANCELED' ? 'canceled' : state) },
            task,
        );
    }
    if (state === 'TASK_STATE_INPUT_REQUIRED' || state === 'TASK_STATE_AUTH_REQUIRED') {
        const cause = state === 'TASK_STATE_INPUT_REQUIRED' ? 'needs-input' : 'needs-auth';
        return taskOutcome('TASK_STATE_FAILED', { ...metadata, reason: cause }, task);
    }
    return null;
}
