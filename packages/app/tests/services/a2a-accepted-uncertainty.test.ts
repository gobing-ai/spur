import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentFleet } from '@gobing-ai/spur-config';
import { createMigratedDb, type DbAdapter, InboxDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { type A2aMember, A2aTaskService } from '../../src/services/a2a-task-service';
import type { FleetService, ResolvedFleet, ResolvedFleetMember } from '../../src/services/fleet-service';
import { dispatchToFleet } from '../../src/workflow/fleet-dispatch';

/**
 * Failure-first proof for the commit/observation boundary (1555 R15).
 *
 * `A2aTaskService.send` commits the inbox row before notifying its observer. If the observer
 * throws, the caller must retain the accepted task id and report `outcome-unknown`; treating that
 * exception as `not-started` authorizes a duplicate send. These tests use the real migrated SQLite
 * adapter, InboxService path and dispatch adapter. Only fleet resolution is a narrow test seam.
 */

const FIRST: A2aMember = { instanceId: 'proj-first', executor: 'claude', role: 'coder' };
const SECOND: A2aMember = { instanceId: 'proj-second', executor: 'claude', role: 'coder' };

const roots: string[] = [];

function tempProject(): string {
    const root = mkdtempSync(join(tmpdir(), 'spur-a2a-accepted-'));
    mkdirSync(join(root, '.spur', 'run'), { recursive: true });
    roots.push(root);
    return root;
}

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function serviceHarness(
    root: string,
    db: DbAdapter,
    onRequest: NonNullable<ConstructorParameters<typeof A2aTaskService>[0]['onRequest']>,
): Promise<A2aTaskService> {
    const fs = createNodeFileSystem(root);
    return new A2aTaskService({
        getDb: async () => db,
        fs,
        runDir: join(root, '.spur', 'run'),
        cwd: root,
        members: async () => [FIRST, SECOND],
        onRequest,
    });
}

function resolvedMember(instanceId: string): ResolvedFleetMember {
    return {
        instanceId,
        localId: instanceId.slice(instanceId.indexOf('-') + 1),
        role: 'coder',
        executor: 'claude',
        enabled: true,
        writeCapable: true,
        capabilityState: 'enforced',
    };
}

function fleetFor(root: string, members: ResolvedFleetMember[]): FleetService {
    const declaration = { enabled: true, strategy: 'rest', members: [] } as unknown as AgentFleet;
    const resolved: ResolvedFleet = {
        projectPath: root,
        enabled: true,
        members,
        missing: [],
    };
    return {
        load: async () => declaration,
        resolve: async () => resolved,
    } as unknown as FleetService;
}

describe('A2aTaskService accepted-send uncertainty (1555 R15)', () => {
    test('retains the committed task id and reattaches one row after observer failure and restart', async () => {
        const root = tempProject();
        const db = await createMigratedDb({ url: ':memory:' });
        const requestKey = 'r15/accepted-observer-failure';
        const onRequest = () => {
            throw new Error('fixture postcommit failure');
        };
        const firstService = await serviceHarness(root, db, onRequest);
        const first = await firstService.send(
            FIRST,
            { messageId: 'r15-first', from: 'spur', body: 'durable request' },
            { requestKey },
        );

        expect(first.metadata.outcome).toBe('outcome-unknown');
        expect(first.task?.id).toBeTruthy();
        const taskId = first.task?.id;
        if (taskId === undefined) throw new Error('accepted send lost its task id');

        const inbox = new InboxDao(db);
        expect(await inbox.findByRequestKey(requestKey)).toMatchObject({ id: taskId, requestKey });
        expect(await inbox.list(FIRST.instanceId, 'in', 10)).toHaveLength(1);

        // Rebuild the service over the same database/run directory: a retry after process restart
        // must replay/reattach the committed row, never create another request.
        const restarted = await serviceHarness(root, db, onRequest);
        const retry = await restarted.send(
            FIRST,
            { messageId: 'r15-first', from: 'spur', body: 'durable request' },
            { requestKey },
        );
        expect(retry.metadata.outcome).toBe('outcome-unknown');
        expect(retry.task?.id).toBe(taskId);
        expect(await inbox.list(FIRST.instanceId, 'in', 10)).toHaveLength(1);
    });
});

describe('dispatchToFleet accepted-send uncertainty (1555 R15)', () => {
    test('does not fail over after a post-commit observer/projection failure', async () => {
        const root = tempProject();
        const db = await createMigratedDb({ url: ':memory:' });
        const observed: string[] = [];
        const service = await serviceHarness(root, db, (event) => {
            observed.push(event.member);
            throw new Error('fixture postcommit failure');
        });
        let waits = 0;
        const result = await dispatchToFleet(
            {
                role: 'coder',
                prompt: 'read-only postcommit proof',
                projectPath: root,
                runId: 'r15-run',
                state: 'implement',
            },
            {
                fleet: fleetFor(root, [resolvedMember(FIRST.instanceId), resolvedMember(SECOND.instanceId)]),
                tasks: {
                    send: service.send.bind(service),
                    awaitOutcome: async () => {
                        waits += 1;
                        throw new Error('wait must not authorize a backup');
                    },
                },
                now: () => Date.now(),
            },
        );

        expect(result).toMatchObject({ status: 'outcome-unknown', memberId: FIRST.instanceId });
        if (result.status !== 'outcome-unknown') return;
        expect(result.messageId).toBeTruthy();
        expect(observed).toEqual([FIRST.instanceId]);
        expect(waits).toBeLessThanOrEqual(1);

        const inbox = new InboxDao(db);
        expect(await inbox.list(FIRST.instanceId, 'in', 10)).toHaveLength(1);
        expect(await inbox.list(SECOND.instanceId, 'in', 10)).toHaveLength(0);
        expect(await inbox.findByRequestKey('r15-run/implement')).toMatchObject({ id: result.messageId });
    });
});
