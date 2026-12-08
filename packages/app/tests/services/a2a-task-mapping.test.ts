import { describe, expect, test } from 'bun:test';
import {
    completedOutcome,
    failedOutcome,
    firstTextPart,
    isTerminalTaskState,
    mayRedispatch,
    notStarted,
    notStartedOutcome,
    outcomeUnknown,
    projectTaskState,
    taskOutcome,
    terminalOutcomeOf,
    unknownOutcome,
} from '../../src/services/a2a-task-mapping';

/**
 * The one A2A task vocabulary (feature G81 R2, task 1510).
 *
 * The failure modes pinned here are the ones a second status union always reintroduces: a cancel
 * read as a failure (a stopped run exits `errored`), an unknown wait read as a definite failure, and
 * a refusal that lets itself be re-sent.
 */
describe('A2A state projection from the durable record', () => {
    test('a cancel outranks the errored exit a stopped run leaves behind', () => {
        expect(projectTaskState({ canceled: true, runStatus: 'errored', messageStatus: 'failed' })).toBe(
            'TASK_STATE_CANCELED',
        );
    });

    test('maps every receipt shape', () => {
        expect(projectTaskState({ canceled: false, runStatus: 'exited', messageStatus: 'claimed' })).toBe(
            'TASK_STATE_COMPLETED',
        );
        expect(projectTaskState({ canceled: false, runStatus: 'errored', messageStatus: 'claimed' })).toBe(
            'TASK_STATE_FAILED',
        );
        expect(projectTaskState({ canceled: false, runStatus: 'running', messageStatus: 'claimed' })).toBe(
            'TASK_STATE_WORKING',
        );
        expect(
            projectTaskState({
                canceled: false,
                runStatus: 'running',
                messageStatus: 'claimed',
                inputRequired: true,
            }),
        ).toBe('TASK_STATE_INPUT_REQUIRED');
    });

    test('with no run row the inbox status decides', () => {
        expect(projectTaskState({ canceled: false, runStatus: null, messageStatus: 'failed' })).toBe(
            'TASK_STATE_FAILED',
        );
        expect(projectTaskState({ canceled: false, runStatus: null, messageStatus: 'claimed' })).toBe(
            'TASK_STATE_WORKING',
        );
        expect(projectTaskState({ canceled: false, runStatus: null, messageStatus: 'queued' })).toBe(
            'TASK_STATE_SUBMITTED',
        );
    });
});

describe('A2A uncertainty markers (ADR-126 A4)', () => {
    test('only a not-started outcome may step to another member', () => {
        expect(mayRedispatch(notStarted('card unreachable'))).toBe(true);
        expect(mayRedispatch(outcomeUnknown())).toBe(false);
        expect(mayRedispatch(taskOutcome('TASK_STATE_FAILED', { reason: 'boom' }))).toBe(false);
    });

    test('a refusal carries no task and names why', () => {
        const refusal = notStarted('card unreachable');
        expect(refusal.state).toBe('TASK_STATE_REJECTED');
        expect(refusal.task).toBeUndefined();
        expect(refusal.metadata).toEqual({ outcome: 'not-started', reason: 'card unreachable' });
    });

    test('an unknown wait keeps the last observed state and never fabricates a terminal one', () => {
        expect(outcomeUnknown()).toMatchObject({ state: 'TASK_STATE_UNSPECIFIED' });
        expect(outcomeUnknown('TASK_STATE_WORKING', { runId: 'run-1' })).toEqual({
            state: 'TASK_STATE_WORKING',
            metadata: { outcome: 'outcome-unknown', runId: 'run-1' },
        });
    });
});

describe('terminality', () => {
    test('only the three terminal states end a wait', () => {
        expect(isTerminalTaskState('TASK_STATE_COMPLETED')).toBe(true);
        expect(isTerminalTaskState('TASK_STATE_FAILED')).toBe(true);
        expect(isTerminalTaskState('TASK_STATE_CANCELED')).toBe(true);
        expect(isTerminalTaskState('TASK_STATE_SUBMITTED')).toBe(false);
        expect(isTerminalTaskState('TASK_STATE_WORKING')).toBe(false);
        expect(isTerminalTaskState('TASK_STATE_UNSPECIFIED')).toBe(false);
    });

    test('a canceled remote task keeps its own state and defaults its reason', () => {
        const outcome = terminalOutcomeOf({ id: 't', contextId: 'c', status: { state: 'TASK_STATE_CANCELED' } });
        expect(outcome).toMatchObject({ state: 'TASK_STATE_CANCELED', metadata: { reason: 'canceled' } });
        expect(outcome?.task?.status.state).toBe('TASK_STATE_CANCELED');
    });
});

describe('outcome readers (G82 1545)', () => {
    test('each reader answers from the one vocabulary, never a parallel status union', () => {
        expect(completedOutcome(taskOutcome('TASK_STATE_COMPLETED', {}))).toBe(true);
        expect(failedOutcome(taskOutcome('TASK_STATE_FAILED', {}))).toBe(true);
        // A canceled task is not a success: a retry rule must never read it as done.
        expect(failedOutcome(taskOutcome('TASK_STATE_CANCELED', {}))).toBe(true);
        expect(completedOutcome(taskOutcome('TASK_STATE_CANCELED', {}))).toBe(false);
        expect(notStartedOutcome(notStarted('nope'))).toBe(true);
        // A provider refusal that reached a durable task is still "not started" for a retry rule.
        expect(notStartedOutcome(taskOutcome('TASK_STATE_REJECTED', {}))).toBe(true);
        expect(notStartedOutcome(taskOutcome('TASK_STATE_COMPLETED', {}))).toBe(false);
        expect(unknownOutcome(outcomeUnknown())).toBe(true);
        // A state no reader describes stays unknown rather than guessing a terminal one.
        expect(unknownOutcome(taskOutcome('TASK_STATE_WORKING', {}))).toBe(true);
        expect(completedOutcome(taskOutcome('TASK_STATE_WORKING', {}))).toBe(false);
        // The uncertainty marker outranks the state on every reader.
        const marked = outcomeUnknown('TASK_STATE_COMPLETED');
        expect(completedOutcome(marked)).toBe(false);
        expect(failedOutcome(marked)).toBe(false);
        expect(unknownOutcome(marked)).toBe(true);
    });
});

describe('a remote task read by the sender', () => {
    const base = { id: 't1', contextId: 'c1' };

    test('a completed task keeps its answer and branch', () => {
        const outcome = terminalOutcomeOf({
            ...base,
            status: { state: 'TASK_STATE_COMPLETED' },
            artifacts: [{ artifactId: 'a1', parts: [{ text: 'done' }] }],
            metadata: { remoteBranch: 'sp/lane-1' },
        });
        expect(outcome).toMatchObject({
            state: 'TASK_STATE_COMPLETED',
            metadata: { remoteBranch: 'sp/lane-1' },
        });
        expect(firstTextPart(outcome?.task?.artifacts?.[0]?.parts)).toBe('done');
    });

    test('a failed task carries its reason; a working one is not terminal yet', () => {
        expect(
            terminalOutcomeOf({
                ...base,
                status: {
                    state: 'TASK_STATE_FAILED',
                    message: { messageId: 't1', role: 'ROLE_AGENT', parts: [{ text: 'boom' }] },
                },
            }),
        ).toMatchObject({ state: 'TASK_STATE_FAILED', metadata: { reason: 'boom' } });
        expect(terminalOutcomeOf({ ...base, status: { state: 'TASK_STATE_WORKING' } })).toBeNull();
    });

    test('the two protocol states that ask for a cancel end failed', () => {
        for (const [state, reason] of [
            ['TASK_STATE_INPUT_REQUIRED', 'needs-input'],
            ['TASK_STATE_AUTH_REQUIRED', 'needs-auth'],
        ] as const) {
            expect(terminalOutcomeOf({ ...base, status: { state } })).toMatchObject({
                state: 'TASK_STATE_FAILED',
                metadata: { reason },
            });
        }
    });
});
