import { describe, expect, test } from 'bun:test';
import { authorizeManagedAccess } from '../../src/services/managed-access';

const policy = {
    callers: ['caller-1'],
    destinations: ['proj-coder'],
    intents: ['request' as const],
    operations: ['task.review', 'task.verify'],
    approvedOperations: ['task.verify'],
    artifacts: ['read' as const],
    maxDepth: 1,
};

const base = {
    principal: 'caller-1',
    claimedSender: 'caller-1',
    destination: 'proj-coder',
    intent: 'request' as const,
    policyRef: 'p1',
    policy,
};

describe('G95 1750 authorizeManagedAccess', () => {
    test('unmanaged members pass unchanged; managed members deny by default', () => {
        expect(authorizeManagedAccess({ ...base, policyRef: null, policy: null })).toEqual({ allowed: true });
        expect(authorizeManagedAccess({ ...base, policy: null })).toMatchObject({
            allowed: false,
            reason: 'missing-policy',
        });
        expect(authorizeManagedAccess({ ...base, principal: undefined })).toMatchObject({
            allowed: false,
            reason: 'missing-principal',
        });
        expect(authorizeManagedAccess({ ...base, claimedSender: 'caller-2' })).toMatchObject({
            allowed: false,
            reason: 'spoofed-sender',
        });
        expect(authorizeManagedAccess({ ...base, destination: 'proj-secret' })).toMatchObject({
            allowed: false,
            reason: 'destination-denied',
        });
    });

    test('publication needs the exact grant and an approval, managed or not', () => {
        const publish = { ...base, operation: 'task.publish' };
        expect(authorizeManagedAccess({ ...publish, policyRef: null, policy: null })).toMatchObject({
            allowed: false,
            reason: 'approval-required',
        });
        expect(authorizeManagedAccess({ ...publish, policyRef: null, policy: null, approved: true })).toMatchObject({
            allowed: false,
            reason: 'operation-denied',
        });
        const granted = (operations: string[]) => ({ ...publish, policy: { ...policy, operations } });
        expect(authorizeManagedAccess(granted(['task.publish']))).toMatchObject({ reason: 'approval-required' });
        expect(authorizeManagedAccess({ ...granted(['*']), approved: true })).toMatchObject({
            reason: 'operation-denied',
        });
        expect(authorizeManagedAccess({ ...granted(['task.publish']), approved: true })).toEqual({ allowed: true });
    });

    test('typed work needs an operation grant, approval for fenced ops, and artifact rights', () => {
        expect(authorizeManagedAccess({ ...base, operation: 'task.other' })).toMatchObject({
            allowed: false,
            reason: 'operation-denied',
        });
        expect(authorizeManagedAccess({ ...base, operation: 'task.review' })).toEqual({ allowed: true });
        expect(authorizeManagedAccess({ ...base, operation: 'task.verify' })).toMatchObject({
            allowed: false,
            reason: 'approval-required',
        });
        expect(authorizeManagedAccess({ ...base, operation: 'task.verify', approved: true })).toEqual({
            allowed: true,
        });
        expect(authorizeManagedAccess({ ...base, artifact: 'write' })).toMatchObject({
            allowed: false,
            reason: 'artifact-denied',
        });
    });

    test('delegation chains reject missing links, ungranted ancestors, cycles and excess depth', () => {
        expect(
            authorizeManagedAccess({ ...base, parents: [{ assignmentId: null, member: 'proj-coder' }] }),
        ).toMatchObject({ allowed: false, reason: 'delegation-link-missing' });
        expect(
            authorizeManagedAccess({ ...base, parents: [{ assignmentId: 'a1', member: 'x', requester: 'someone' }] }),
        ).toMatchObject({ allowed: false, reason: 'delegation-not-granted' });
        expect(
            authorizeManagedAccess({
                ...base,
                parents: [
                    { assignmentId: 'a1', member: 'proj-coder', requester: 'caller-1' },
                    { assignmentId: 'a2', member: 'proj-coder', requester: 'caller-1' },
                ],
            }),
        ).toMatchObject({ allowed: false, reason: 'delegation-cycle' });
        expect(
            authorizeManagedAccess({
                ...base,
                parents: [
                    { assignmentId: 'a1', member: 'proj-a', requester: 'caller-1' },
                    { assignmentId: 'a2', member: 'proj-b', requester: 'caller-1' },
                ],
            }),
        ).toMatchObject({ allowed: false, reason: 'delegation-depth' });
    });
});
