import { describe, expect, test } from 'bun:test';
import {
    completedOutcome,
    failedOutcome,
    notStartedOutcome,
    unknownOutcome,
} from '../../src/services/a2a-task-mapping';
import { accepted, completed, failed, fakeTasks, refused, taskFor, unknownAfterWait } from './a2a-fakes';

/** G82 1545/1547: the shared dispatch-plane fakes every migrated suite builds on. */

describe('a2a fakes', () => {
    test('the outcome builders project onto the readers they claim', () => {
        expect(completedOutcome(completed('m-1', { runId: 'r-1' }))).toBe(true);
        expect(failedOutcome(failed('m-1', { runId: 'r-1' }))).toBe(true);
        expect(notStartedOutcome(refused('nope'))).toBe(true);
        expect(unknownOutcome(unknownAfterWait())).toBe(true);
        expect(taskFor('m-1', { runId: 'r-1' })).toMatchObject({ id: 'm-1', metadata: { runId: 'r-1' } });
    });

    test('fakeTasks records sends and answers from the scripted outcome', async () => {
        const tasks = fakeTasks({
            onSend: (call) => accepted(`${call.member.instanceId}-task`),
            onGet: () => completed('m-1'),
            onOutcome: (messageId) => completed(messageId, { runId: 'r-9' }),
        });
        const sent = await tasks.send({ instanceId: 'proj-coder' }, { messageId: 'm-1', from: 'spur', body: 'hi' });
        expect(sent.task?.id).toBe('proj-coder-task');
        expect((await tasks.get({ instanceId: 'proj-coder' }, 'm-1'))?.task).toBeDefined();
        expect((await tasks.awaitOutcome({ instanceId: 'proj-coder' }, 'm-1')).metadata.runId).toBe('r-9');
    });

    test('an unscripted fakeTasks answers an accepted send and a completed wait', async () => {
        const tasks = fakeTasks({});
        const sent = await tasks.send({ instanceId: 'm' }, { messageId: 'm-2', from: 'spur', body: 'x' });
        expect(sent.task?.id).toBe('m-2');
        expect(completedOutcome(await tasks.awaitOutcome({ instanceId: 'm' }, 'm-2'))).toBe(true);
        expect(await tasks.get({ instanceId: 'm' }, 'm-2')).toBeNull();
    });
});
