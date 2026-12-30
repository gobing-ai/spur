/**
 * G95 1748 — source-owned managed fleet reconciliation: revision hashing, decision plans,
 * idempotent applies, drain-on-omission, retirement gating and rejection codes. Temp files only.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    applyManagedFleetTransaction,
    configRevision,
    type ManagedFleetMemberDesired,
    planManagedFleet,
    retireManagedFleetMember,
} from '../src/managed-fleet';

const BASE = `agent:
  executors:
    - name: writer
      agent: claude
  fleet:
    enabled: true
    members:
      # operator-owned reviewer
      - role: reviewer
        executor: writer
`;

const CHIEFS: ManagedFleetMemberDesired[] = [
    { id: 'chief-a', logicalBotId: 'chief', role: 'coder', executor: 'writer' },
    { id: 'chief-b', logicalBotId: 'chief', role: 'coder', executor: 'writer' },
];
const OPS: ManagedFleetMemberDesired = { id: 'ops', logicalBotId: 'ops', remote: 'pull' };

let project: string;
const configPath = () => join(project, '.spur', 'config.yaml');
const read = () => readFileSync(configPath(), 'utf8');

beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), 'spur-managed-fleet-'));
    mkdirSync(join(project, '.spur'), { recursive: true });
    writeFileSync(configPath(), BASE, 'utf8');
});

afterEach(() => {
    rmSync(project, { recursive: true, force: true });
});

describe('managed fleet plan/apply (G95 1748)', () => {
    test('plans creates, writes once, and a repeat reconcile is a byte-identical no-op', async () => {
        const plan = await planManagedFleet({ projectPath: project, sourceOwner: 'src', desired: CHIEFS });
        expect(plan.revision).toBe(configRevision(read()));
        expect(plan.entries.map((entry) => [entry.id, entry.decision])).toEqual([
            ['chief-a', 'create'],
            ['chief-b', 'create'],
        ]);
        const applied = await applyManagedFleetTransaction({
            projectPath: project,
            sourceOwner: 'src',
            expectedRevision: plan.revision,
            desired: CHIEFS,
        });
        expect(applied.written).toBe(true);
        expect(applied.revision).toBe(configRevision(read()));
        const written = read();
        expect(written).toContain('# operator-owned reviewer');
        expect(written).toContain('sourceOwner: src');

        const again = await planManagedFleet({
            projectPath: project,
            sourceOwner: 'src',
            expectedRevision: applied.revision,
            desired: CHIEFS,
        });
        expect(again.hasChanges).toBe(false);
        expect(again.entries.every((entry) => entry.decision === 'unchanged')).toBe(true);
        const repeat = await applyManagedFleetTransaction({
            projectPath: project,
            sourceOwner: 'src',
            expectedRevision: applied.revision,
            desired: CHIEFS,
        });
        expect(repeat.written).toBe(false);
        expect(read()).toBe(written);
    });

    test('omission drains instead of deleting, and retirement requires a drained member', async () => {
        const first = await planManagedFleet({ projectPath: project, sourceOwner: 'src', desired: [...CHIEFS, OPS] });
        const applied = await applyManagedFleetTransaction({
            projectPath: project,
            sourceOwner: 'src',
            expectedRevision: first.revision,
            desired: [...CHIEFS, OPS],
        });
        // Not drained yet → retirement is refused.
        await expect(
            retireManagedFleetMember({
                projectPath: project,
                sourceOwner: 'src',
                expectedRevision: applied.revision,
                id: 'ops',
            }),
        ).rejects.toMatchObject({ code: 'NOT_DRAINED' });

        const drainPlan = await planManagedFleet({ projectPath: project, sourceOwner: 'src', desired: CHIEFS });
        expect(drainPlan.entries.find((entry) => entry.id === 'ops')?.decision).toBe('drain');
        const drained = await applyManagedFleetTransaction({
            projectPath: project,
            sourceOwner: 'src',
            expectedRevision: drainPlan.revision,
            desired: CHIEFS,
        });
        expect(drained.written).toBe(true);
        expect(read()).toContain('id: ops');
        expect(read()).toContain('draining: true');

        const retired = await retireManagedFleetMember({
            projectPath: project,
            sourceOwner: 'src',
            expectedRevision: drained.revision,
            id: 'ops',
        });
        expect(retired.written).toBe(true);
        expect(read()).not.toContain('id: ops');
        expect(read()).toContain('id: chief-a');
    });

    test('rejects stale revisions, duplicate ids, invalid transports and ownership conflicts', async () => {
        const plan = await planManagedFleet({ projectPath: project, sourceOwner: 'src', desired: CHIEFS });
        writeFileSync(configPath(), `${read()}# external edit\n`, 'utf8');
        await expect(
            applyManagedFleetTransaction({
                projectPath: project,
                sourceOwner: 'src',
                expectedRevision: plan.revision,
                desired: CHIEFS,
            }),
        ).rejects.toMatchObject({ code: 'STALE_REVISION' });
        expect(read()).not.toContain('managed:');

        await expect(
            planManagedFleet({ projectPath: project, sourceOwner: 'src', desired: [...CHIEFS, ...CHIEFS] }),
        ).rejects.toMatchObject({ code: 'DUPLICATE_ID' });
        await expect(
            planManagedFleet({
                projectPath: project,
                sourceOwner: 'src',
                desired: [{ id: 'bad', logicalBotId: 'bad', remote: 'pull', executor: 'writer' }],
            }),
        ).rejects.toMatchObject({ code: 'INVALID_TRANSPORT' });

        const conflict = await planManagedFleet({
            projectPath: project,
            sourceOwner: 'src',
            desired: [{ id: 'reviewer-1', logicalBotId: 'reviewer', role: 'coder', executor: 'writer' }],
        });
        expect(conflict.entries[0]).toMatchObject({ id: 'reviewer-1', decision: 'conflict' });
        const current = configRevision(read());
        await expect(
            applyManagedFleetTransaction({
                projectPath: project,
                sourceOwner: 'src',
                expectedRevision: current,
                desired: [{ id: 'reviewer-1', logicalBotId: 'reviewer', role: 'coder', executor: 'writer' }],
            }),
        ).rejects.toMatchObject({ code: 'OWNERSHIP_CONFLICT' });
        expect(read()).toContain('# external edit');
    });
});

/**
 * Failure list for the reconcile: a blank id, a caller with no or an old revision, a missing or
 * broken project config, retiring someone else's member, a second drain of the same member, and an
 * update that keeps fields the source owner dropped.
 */
describe('managed fleet refusals and in-place edits', () => {
    const plan = (desired: ManagedFleetMemberDesired[], expectedRevision?: string) =>
        planManagedFleet({ projectPath: project, sourceOwner: 'src', desired, expectedRevision });
    const apply = (desired: ManagedFleetMemberDesired[], expectedRevision?: string) =>
        applyManagedFleetTransaction({ projectPath: project, sourceOwner: 'src', desired, expectedRevision });
    const retire = (id: string, expectedRevision: string) =>
        retireManagedFleetMember({ projectPath: project, sourceOwner: 'src', id, expectedRevision });

    test('blank ids and absent or stale revisions are rejected without a write', async () => {
        const before = read();
        await expect(plan([{ ...OPS, id: '  ' }])).rejects.toMatchObject({ code: 'INVALID_TRANSPORT' });
        await expect(plan([OPS], 'old')).rejects.toMatchObject({ code: 'STALE_REVISION' });
        await expect(apply([OPS])).rejects.toMatchObject({ code: 'STALE_REVISION' });
        await expect(retire('ops', 'old')).rejects.toMatchObject({ code: 'STALE_REVISION' });
        expect(read()).toBe(before);
    });

    test('a missing or malformed project config is CONFIG_MISSING, and is never created', async () => {
        writeFileSync(configPath(), 'agent: [unclosed', 'utf8');
        await expect(plan([OPS])).rejects.toMatchObject({ code: 'CONFIG_MISSING' });
        rmSync(configPath());
        await expect(plan([OPS])).rejects.toMatchObject({ code: 'CONFIG_MISSING' });
        await expect(apply([OPS], 'any')).rejects.toMatchObject({ code: 'CONFIG_MISSING' });
        await expect(retire('ops', 'any')).rejects.toMatchObject({ code: 'CONFIG_MISSING' });
        expect(() => read()).toThrow();
    });

    test('only the owner can retire a member', async () => {
        const applied = await apply([OPS], configRevision(read()));
        await expect(
            retireManagedFleetMember({
                projectPath: project,
                sourceOwner: 'someone-else',
                id: 'ops',
                expectedRevision: applied.revision,
            }),
        ).rejects.toMatchObject({ code: 'NOT_MANAGED' });
        await expect(retire('absent', applied.revision)).rejects.toMatchObject({ code: 'NOT_MANAGED' });
        expect(read()).toContain('id: ops');
    });

    test('an update drops fields the owner removed and leaves the neighbours alone', async () => {
        const withModel = { ...CHIEFS[0], persona: 'planner', capabilities: ['plan'] } as ManagedFleetMemberDesired;
        const first = await apply([withModel], configRevision(read()));
        expect(read()).toContain('capabilities');
        const second = await apply([CHIEFS[0] as ManagedFleetMemberDesired], first.revision);
        expect(second.plan.entries).toEqual([{ id: 'chief-a', decision: 'update' }]);
        expect(read()).not.toContain('capabilities');
        expect(read()).not.toContain('persona');
        expect(read()).toContain('# operator-owned reviewer');
    });

    test('a member that is already draining is not drained again', async () => {
        const first = await apply([OPS], configRevision(read()));
        const drained = await apply([], first.revision);
        expect(drained.plan.entries).toEqual([{ id: 'ops', decision: 'drain' }]);
        const again = await apply([], drained.revision);
        expect(again.written).toBe(false);
        expect(again.plan.entries).toEqual([{ id: 'ops', decision: 'unchanged' }]);
    });

    test('draining through an aliased managed block keeps the ownership metadata', async () => {
        writeFileSync(
            configPath(),
            [
                'owner: &owner',
                '  sourceOwner: src',
                '  logicalBotId: ops',
                'agent:',
                '  fleet:',
                '    members:',
                '      - id: ops',
                '        remote: pull',
                '        managed: *owner',
                '',
            ].join('\n'),
        );
        const drained = await apply([], configRevision(read()));
        const retired = await retire('ops', drained.revision);
        expect(retired.written).toBe(true);
        expect(read()).not.toContain('id: ops');
    });

    test('a project without a members list gets one', async () => {
        writeFileSync(configPath(), 'agent:\n  fleet:\n    enabled: true\n', 'utf8');
        await apply([OPS], configRevision(read()));
        expect(read()).toContain('id: ops');
    });
});
