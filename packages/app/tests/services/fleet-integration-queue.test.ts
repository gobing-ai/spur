/**
 * G76 task 1342 — fleet integration queue and integrated-dependency admission, end to end over a
 * REAL git repository, the REAL `WorktreeLaneService` and a migrated db. The gate and the feature
 * sync are injected: they are the two seams the runtime owns (a project gate and a feature
 * service), never reimplemented here.
 *
 * Failure cases written first (Plan step 1):
 * - F6 gate on tree change: a rebased tree is gated before the base moves (R1)
 * - F7 ff-only: the base ref advances with no merge commit (R2)
 * - F8 conflict retained: a rebase conflict aborts, retains lane and branch (R3)
 * - F4/F5 dependent waits for landing, not completion (R4)
 * - F12 feature syncs once, after its last landing (R2)
 */
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar } from '@gobing-ai/spur-config';
import { type DbAdapter, ProjectClaimDao, SystemEventDao } from '@gobing-ai/spur-domain';
import {
    FLEET_AUTO_TAG,
    FleetIntegrationQueue,
    type FleetIntegrationQueueDeps,
    gtdStrategy,
    type IntegrationCandidate,
    type IntegrationGateVerdict,
    normalizeProjectPath,
    type StrategyContext,
    type TaskSummary,
    WorktreeLaneService,
} from '../../src/index';
import { lanePath } from '../../src/services/worktree-lane-service';
import { createMigratedDb } from '../helpers';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
    for (const fn of cleanups.splice(0)) await fn();
});

async function git(cwd: string, ...args: string[]): Promise<string> {
    const proc = Bun.spawn(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
    const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ]);
    if (code !== 0) throw new Error(`git ${args.join(' ')}: ${err}`);
    return out.trim();
}

interface Rig {
    project: string;
    db: DbAdapter;
    laneRoot: string;
    lanes: WorktreeLaneService;
    candidates: IntegrationCandidate[];
    gate: { verdict: IntegrationGateVerdict; calls: Array<{ wbs: string; cwd: string }> };
    synced: string[];
    /** Feature ids whose lifecycle completion hook ran (1555 R4). */
    completed: string[];
    drain: (ownerEpoch?: number) => Promise<Awaited<ReturnType<FleetIntegrationQueue['drainOne']>>>;
    /** A second queue over the same project/db/lanes, for crash-recovery scenarios. */
    buildQueue: (extra?: {
        completeFeature?: (featureId: string) => Promise<boolean | undefined>;
        featureGenerationOf?: (featureId: string) => Promise<string | null>;
        reviewRemote?: FleetIntegrationQueueDeps['reviewRemote'];
        taskFileOf?: FleetIntegrationQueueDeps['taskFileOf'];
        runGate?: FleetIntegrationQueueDeps['runGate'];
    }) => FleetIntegrationQueue;
    cleanup: () => Promise<void>;
}

/** A repo with one commit on `main`, a lane service, and a queue wired to recording seams. */
async function makeRig(): Promise<Rig> {
    const base = await mkdtemp(join(tmpdir(), 'spur-integration-'));
    const repo = join(base, 'repo');
    await mkdir(join(repo, 'src'), { recursive: true });
    await writeFile(join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
    await writeFile(join(repo, '.gitignore'), '.spur/\nnode_modules\n');
    await git(repo, 'init', '-q', '-b', 'main');
    // Repo-local identity: `git rebase` rewrites commits and needs a committer identity, which a
    // bare CI runner has no global config for (1342 rebase path). `-c` flags cover one command only.
    await git(repo, 'config', 'user.email', 't@t');
    await git(repo, 'config', 'user.name', 't');
    await git(repo, 'add', '-A');
    await git(repo, 'commit', '-qm', 'init');
    const project = normalizeProjectPath(repo);
    const laneRoot = join(base, 'lanes');
    const db = await createMigratedDb();
    // Acquire the live orchestrator claim (epoch 1) that fences `FleetIntegrationQueue.drainOne`.
    await new ProjectClaimDao(db).claim(project, 'orchestrator', 'test-orchestrator', 600_000);
    const lanes = new WorktreeLaneService({ projectPath: project, laneRoot, getDb: async () => db });
    const gate: Rig['gate'] = { verdict: 'PASS', calls: [] };
    const synced: string[] = [];
    const completed: string[] = [];
    const candidates: IntegrationCandidate[] = [];
    const buildQueue = (
        extra: {
            completeFeature?: (featureId: string) => Promise<boolean | undefined>;
            featureGenerationOf?: (featureId: string) => Promise<string | null>;
            reviewRemote?: FleetIntegrationQueueDeps['reviewRemote'];
            taskFileOf?: FleetIntegrationQueueDeps['taskFileOf'];
            runGate?: FleetIntegrationQueueDeps['runGate'];
        } = {},
    ) =>
        new FleetIntegrationQueue({
            baseBranch: 'main',
            lanes,
            getDb: async () => db,
            candidates: async () => candidates,
            runGate: async (wbs, cwd) => {
                gate.calls.push({ wbs, cwd });
                return gate.verdict;
            },
            featureOf: async (wbs) => (wbs === '0601' || wbs === '0602' ? 'G76' : null),
            syncFeature: async (featureId) => {
                synced.push(featureId);
            },
            ...extra,
        });
    const queue = buildQueue();
    const cleanup = async () => {
        await rm(base, { recursive: true, force: true });
    };
    cleanups.push(cleanup);
    return {
        project,
        db,
        laneRoot,
        lanes,
        candidates,
        gate,
        synced,
        completed,
        buildQueue,
        drain: (ownerEpoch = 1) => queue.drainOne(project, { ownerEpoch }),
        cleanup,
    };
}

/** Commit a change inside a lane, as a member's finished run would leave it. */
async function commitInLane(rig: Rig, wbs: string, attempt: number, file: string, body: string): Promise<string> {
    const lane = await rig.lanes.open(wbs, attempt);
    const target = join(lane.path, file);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, body);
    await git(lane.path, 'add', '-A');
    await git(lane.path, 'commit', '-qm', `${wbs} work`);
    rig.candidates.push({ wbs, attempt });
    return lane.path;
}

describe('fleet integration queue (G76 1342)', () => {
    test('F7/F6 — a finished lane lands by fast-forward only, gated on its rebased tree (R1, R2)', async () => {
        const rig = await makeRig();
        const baseBefore = await git(rig.project, 'rev-parse', 'HEAD');
        const lane = await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        // Read the lane's tip BEFORE the landing: a successful landing disposes the worktree.
        const laneTip = await git(lane, 'rev-parse', 'HEAD');

        const outcome = await rig.drain();
        expect(outcome?.kind).toBe('landed');
        if (outcome?.kind !== 'landed') throw new Error('expected a landing');
        expect(outcome.baseBefore).toBe(baseBefore);
        expect(outcome.baseAfter).not.toBe(baseBefore);
        // The gate ran in the LANE, not in the base tree.
        expect(rig.gate.calls).toHaveLength(1);
        expect(rig.gate.calls[0]?.cwd).toBe(lanePath(rig.project, rig.laneRoot, '0601', 1));
        // ff-only: one parent, no merge commit, and the base is the lane's own commit.
        expect(await git(rig.project, 'rev-list', '--count', '--merges', 'HEAD')).toBe('0');
        expect(await git(rig.project, 'rev-parse', 'HEAD')).toBe(laneTip);
        // Landed attempt is marked, the lane is disposed, and the feature synced once.
        expect(await rig.lanes.list()).toHaveLength(0);
        expect(rig.synced).toEqual(['G76']);
        const events = await new SystemEventDao(rig.db).query({ name: 'fleet.task.integrated', limit: 10 });
        expect(events).toHaveLength(1);
        expect(JSON.parse(events[0]?.payload_json ?? '{}')).toMatchObject({ wbs: '0601', attempt: 1 });
        expect(await rig.drain()).toBeNull();
    });

    test('a gate failure retains the lane and leaves the base alone (R1)', async () => {
        const rig = await makeRig();
        const baseBefore = await git(rig.project, 'rev-parse', 'HEAD');
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        rig.gate.verdict = 'FAIL';

        const outcome = await rig.drain();
        expect(outcome?.kind).toBe('gate-failed');
        expect(await git(rig.project, 'rev-parse', 'HEAD')).toBe(baseBefore);
        expect((await rig.lanes.list()).map((lane) => lane.wbs)).toEqual(['0601']);
        expect(rig.synced).toEqual([]);
    });

    test('F8 — a rebase conflict aborts, retains lane and branch, and never resolves itself (R3)', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0601', 1, 'src/a.ts', 'export const a = 2;\n');
        await commitInLane(rig, '0602', 1, 'src/a.ts', 'export const a = 3;\n');
        // Land the first, so the second rebases onto a tree that moved the same line.
        expect((await rig.drain())?.kind).toBe('landed');

        const conflict = await rig.drain();
        expect(conflict?.kind).toBe('conflict');
        const lane = lanePath(rig.project, rig.laneRoot, '0602', 1);
        // Retained: the worktree and branch are still there for the operator.
        expect((await rig.lanes.list()).map((l) => l.wbs)).toEqual(['0602']);
        expect(await git(rig.project, 'branch', '--list', 'sp/run-0602-1')).toContain('sp/run-0602-1');
        // The lane is left clean — no rebase in progress — so the next attempt starts fresh.
        expect(await git(lane, 'status', '--porcelain=v1', '-b')).toContain('sp/run-0602-1');
        expect(rig.gate.calls.filter((call) => call.wbs === '0602')).toHaveLength(0);
    });

    test('F12 — a feature syncs once, after its last landing (R2)', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        await commitInLane(rig, '0602', 1, 'src/c.ts', 'export const c = 3;\n');
        expect((await rig.drain())?.kind).toBe('landed');
        // A sibling of the same feature is still queued: no sync yet.
        expect(rig.synced).toEqual([]);
        expect((await rig.drain())?.kind).toBe('landed');
        expect(rig.synced).toEqual(['G76']);
    });

    test('receipt: landing order, linear history, retained conflict, no orphans', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        await commitInLane(rig, '0602', 1, 'src/c.ts', 'export const c = 3;\n');
        await commitInLane(rig, '0603', 1, 'src/d.ts', 'export const d = 4;\n');
        const landed: string[] = [];
        for (let turn = 0; turn < 4; turn++) {
            const outcome = await rig.drain();
            if (outcome === null) break;
            if (outcome.kind === 'landed') landed.push(outcome.wbs);
        }
        const receipt = {
            task: '1342',
            landed,
            merges: Number(await git(rig.project, 'rev-list', '--count', '--merges', 'HEAD')),
            lanesAfterDrain: (await rig.lanes.list()).length,
            orphansAfterDrain: (await rig.lanes.list()).filter((lane) => !landed.includes(lane.wbs)).length,
            featureSyncs: rig.synced.length,
        };
        expect(receipt.merges).toBe(0);
        expect(receipt.orphansAfterDrain).toBe(0);
        expect(receipt.featureSyncs).toBe(1);
        if (getEnvVar('SPUR_WRITE_INTEGRATION_RECEIPT') === '1') {
            await writeFile(
                join(import.meta.dir, '../../../../docs/reports/fleet-integration-p2.json'),
                `${JSON.stringify(receipt, null, 4)}\n`,
            );
        }
    });
});

describe('integrated-dependency admission (G76 1342 R4)', () => {
    function candidate(wbs: string, dependencies: string[]): TaskSummary {
        return {
            wbs,
            name: `task ${wbs}`,
            status: 'todo',
            filePath: `/tmp/${wbs}.md`,
            dependencies,
            feature_id: 'G76',
            frontmatter: { tags: [FLEET_AUTO_TAG], priority: 'P1' },
        } as unknown as TaskSummary;
    }

    function select(lanes: NonNullable<StrategyContext['lanes']>, candidates: TaskSummary[]) {
        return gtdStrategy.select({
            projectPath: '/tmp/project',
            strategyVersion: 1,
            ownerEpoch: 1,
            candidates,
            idleInstances: [
                {
                    instanceId: 'coder1',
                    role: 'coder',
                    executor: 'writer',
                    enabled: true,
                    writeCapable: true,
                    capabilityState: 'available',
                },
                {
                    instanceId: 'reviewer1',
                    role: 'reviewer',
                    executor: 'review-profile',
                    enabled: true,
                    writeCapable: false,
                    capabilityState: 'unavailable',
                },
            ],
            memberLifecycle: new Map(),
            dependencyBlocked: () => null,
            dispatchAttempts: new Map(),
            lanes,
        });
    }

    test('F4/F5 — a finished but unlanded prerequisite holds its dependent with awaiting-integration', () => {
        const result = select(
            {
                maxWriters: 2,
                inUse: [],
                filesOf: () => [],
                awaitingIntegration: (wbs) => (wbs === '0602' ? '0601' : null),
                conflictOf: () => null,
            },
            [candidate('0601', []), candidate('0602', ['0601'])],
        );
        expect(result.holds).toContainEqual({ wbs: '0602', reason: 'awaiting-integration', detail: '0601' });
        // The prerequisite itself is dispatchable: a landed or in-flight task is not held.
        expect(result.decisions.map((decision) => decision.taskId)).toEqual(['0601']);
    });

    test('a retained conflict holds its task with integration-conflict until the operator acts', () => {
        const result = select(
            {
                maxWriters: 2,
                inUse: [],
                filesOf: () => [],
                awaitingIntegration: () => null,
                conflictOf: (wbs) =>
                    wbs === '0602' ? { path: '/tmp/lanes/repo-0602-1', branch: 'sp/run-0602-1' } : null,
            },
            [candidate('0602', [])],
        );
        expect(result.holds).toContainEqual({
            wbs: '0602',
            reason: 'integration-conflict',
            detail: '/tmp/lanes/repo-0602-1 sp/run-0602-1',
        });
        expect(result.decisions).toHaveLength(0);
    });
});

describe('remote writer branches (G76 1345)', () => {
    /** A second repo standing in for the remote: it holds the branch a remote member pushed. */
    async function remoteWithBranch(base: string, repo: string, file: string, body: string): Promise<string> {
        const remote = join(base, 'remote.git');
        await git(base, 'init', '-q', '--bare', remote);
        await git(repo, 'remote', 'add', 'origin', remote);
        // The remote member's work: a commit on a branch that exists only on the remote.
        await git(repo, 'checkout', '-q', '-b', 'writer-0601');
        await writeFile(join(repo, file), body);
        await git(repo, 'add', '-A');
        await git(repo, 'commit', '-qm', 'remote work');
        await git(repo, 'push', '-q', 'origin', 'writer-0601');
        await git(repo, 'checkout', '-q', 'main');
        await git(repo, 'branch', '-q', '-D', 'writer-0601');
        return remote;
    }

    test('AC1 — a remote branch is fetched into the queue namespace and lands through the same gate (R1, R2)', async () => {
        const rig = await makeRig();
        await remoteWithBranch(join(rig.project, '..'), rig.project, 'src/remote.ts', 'export const r = 9;\n');
        const baseBefore = await git(rig.project, 'rev-parse', 'HEAD');
        rig.candidates.push({ wbs: '0601', attempt: 1, remoteBranch: 'origin/writer-0601' });

        const outcome = await rig.drain();
        expect(outcome?.kind).toBe('landed');
        // Spur gated the rebased tree itself; the remote's own report was never trusted.
        expect(rig.gate.calls).toHaveLength(1);
        expect(await git(rig.project, 'rev-parse', 'HEAD')).not.toBe(baseBefore);
        expect(await git(rig.project, 'rev-list', '--count', '--merges', 'HEAD')).toBe('0');
        // The fetched branch landed and the lane is gone; the remote branch is untouched.
        expect(await git(rig.project, 'show', 'HEAD:src/remote.ts')).toContain('r = 9');
        expect(await rig.lanes.list()).toHaveLength(0);
        expect(await git(rig.project, 'branch', '--list', 'sp/remote-0601-1')).toBe('');
    });

    test('R3 — a missing branch is not-started for integration and is never replayed', async () => {
        const rig = await makeRig();
        const baseBefore = await git(rig.project, 'rev-parse', 'HEAD');
        rig.candidates.push({ wbs: '0601', attempt: 1, remoteBranch: 'origin/does-not-exist' });

        const outcome = await rig.drain();
        expect(outcome).toMatchObject({ kind: 'not-started', wbs: '0601' });
        expect(await git(rig.project, 'rev-parse', 'HEAD')).toBe(baseBefore);
        expect(rig.gate.calls).toHaveLength(0);
        // No worktree was created for an attempt that never produced a landable branch.
        expect(await rig.lanes.list()).toHaveLength(0);
    });

    test('1579 — a pinned import goes through review and lands the same commit once', async () => {
        const rig = await makeRig();
        const remote = await remoteWithBranch(join(rig.project, '..'), rig.project, 'src/remote.ts', 'export {};\n');
        const commit = await git(remote, 'rev-parse', 'refs/heads/writer-0601');
        const base = await git(rig.project, 'rev-parse', 'HEAD');
        rig.candidates.push({ wbs: '0601', attempt: 1, remoteBranch: 'origin/writer-0601', pinned: { commit, base } });
        const reviewed: string[] = [];
        const queue = rig.buildQueue({
            reviewRemote: async (_candidate, cwd) => {
                reviewed.push(await git(cwd, 'rev-parse', 'HEAD'));
                expect(await git(rig.project, 'rev-parse', 'HEAD')).toBe(base);
                return 'PASS';
            },
        });
        expect(await queue.drainOne(rig.project, { ownerEpoch: 1 })).toMatchObject({
            kind: 'landed',
            baseAfter: commit,
        });
        expect(await queue.drainOne(rig.project, { ownerEpoch: 1 })).toBeNull();
        expect(reviewed).toEqual([commit]);
        expect(rig.gate.calls).toHaveLength(1);
    });

    test('1579 — changed remote ref or base never reaches review or the gate', async () => {
        const rig = await makeRig();
        const remote = await remoteWithBranch(join(rig.project, '..'), rig.project, 'src/remote.ts', 'export {};\n');
        const commit = await git(remote, 'rev-parse', 'refs/heads/writer-0601');
        const base = await git(rig.project, 'rev-parse', 'HEAD');
        const queue = rig.buildQueue({
            reviewRemote: async () => {
                throw new Error('unexpected review');
            },
        });
        const tree = await git(remote, 'rev-parse', `${commit}^{tree}`);
        const moved = await git(
            remote,
            '-c',
            'user.email=t@t',
            '-c',
            'user.name=t',
            'commit-tree',
            tree,
            '-p',
            commit,
            '-m',
            'moved ref',
        );
        await git(remote, 'update-ref', 'refs/heads/writer-0601', moved, commit);
        rig.candidates.push({
            wbs: '0601',
            attempt: 1,
            remoteBranch: 'origin/writer-0601',
            pinned: { commit, base },
        });
        expect(await queue.drainOne(rig.project, { ownerEpoch: 1 })).toMatchObject({
            kind: 'not-started',
            reason: 'fetched ref does not match the pinned commit',
        });
        await git(remote, 'update-ref', 'refs/heads/writer-0601', commit, moved);
        await git(rig.project, 'commit', '--allow-empty', '-qm', 'base advanced');
        expect(await queue.drainOne(rig.project, { ownerEpoch: 1 })).toMatchObject({ kind: 'not-started' });
        expect(rig.gate.calls).toHaveLength(0);
    });

    test('1579 — a dirty landing checkout leaves no prepared recovery record', async () => {
        const rig = await makeRig();
        const remote = await remoteWithBranch(join(rig.project, '..'), rig.project, 'src/remote.ts', 'export {};\n');
        const commit = await git(remote, 'rev-parse', 'refs/heads/writer-0601');
        const base = await git(rig.project, 'rev-parse', 'HEAD');
        rig.candidates.push({ wbs: '0601', attempt: 1, remoteBranch: 'origin/writer-0601', pinned: { commit, base } });
        const queue = rig.buildQueue({
            reviewRemote: async () => {
                await writeFile(join(rig.project, 'src', 'a.ts'), '// concurrent local edit\n');
                return 'PASS';
            },
        });
        expect(await queue.drainOne(rig.project, { ownerEpoch: 1 })).toMatchObject({ kind: 'not-started' });
        expect(await git(rig.project, 'rev-parse', 'HEAD')).toBe(base);
        expect(await new SystemEventDao(rig.db).query({ name: 'fleet.remote-landing.prepared' })).toEqual([]);
    });

    test('1579 — restart after fast-forward records the landing without reviewing or gating again', async () => {
        const rig = await makeRig();
        const remote = await remoteWithBranch(join(rig.project, '..'), rig.project, 'src/remote.ts', 'export {};\n');
        const commit = await git(remote, 'rev-parse', 'refs/heads/writer-0601');
        const base = await git(rig.project, 'rev-parse', 'HEAD');
        rig.candidates.push({ wbs: '0601', attempt: 1, remoteBranch: 'origin/writer-0601', pinned: { commit, base } });
        const queue = rig.buildQueue({
            reviewRemote: async () => 'PASS',
            taskFileOf: async () => {
                throw new Error('interrupted after fast-forward');
            },
        });
        await expect(queue.drainOne(rig.project, { ownerEpoch: 1 })).rejects.toThrow('interrupted after fast-forward');
        expect(await git(rig.project, 'rev-parse', 'HEAD')).toBe(commit);
        const restarted = rig.buildQueue({
            reviewRemote: async () => {
                throw new Error('unexpected second review');
            },
        });
        expect(await restarted.drainOne(rig.project, { ownerEpoch: 1 })).toMatchObject({
            kind: 'landed',
            baseBefore: base,
            baseAfter: commit,
        });
        expect(await restarted.drainOne(rig.project, { ownerEpoch: 1 })).toBeNull();
        expect(rig.gate.calls).toHaveLength(1);
    });

    test('1579 — a pinned commit not descended from its recorded base is refused before review or gate', async () => {
        const rig = await makeRig();
        const base = await git(rig.project, 'rev-parse', 'HEAD');
        const remote = join(rig.project, '..', 'remote.git');
        await git(rig.project, 'init', '-q', '--bare', remote);
        await git(rig.project, 'remote', 'add', 'origin', remote);
        // An orphan root shares no ancestor with the base it claims to be built on.
        await git(rig.project, 'checkout', '-q', '--orphan', 'writer-0601');
        await git(rig.project, 'commit', '--allow-empty', '-qm', 'orphan work');
        await git(rig.project, 'push', '-q', 'origin', 'writer-0601');
        const commit = await git(rig.project, 'rev-parse', 'HEAD');
        await git(rig.project, 'checkout', '-q', 'main');
        await git(rig.project, 'branch', '-q', '-D', 'writer-0601');

        const queue = rig.buildQueue({ reviewRemote: async () => 'PASS' });
        rig.candidates.push({ wbs: '0601', attempt: 1, remoteBranch: 'origin/writer-0601', pinned: { commit, base } });
        const outcome = await queue.drainOne(rig.project, { ownerEpoch: 1 });
        expect(outcome).toMatchObject({ kind: 'not-started' });
        if (outcome?.kind !== 'not-started') throw new Error('expected not-started');
        expect(outcome.reason).toContain('not descended from its recorded base');
        expect(await git(rig.project, 'rev-parse', 'HEAD')).toBe(base);
        expect(rig.gate.calls).toHaveLength(0);
    });

    test('1579 — a pinned landing refuses when the base is detached from its branch', async () => {
        const rig = await makeRig();
        const remote = await remoteWithBranch(join(rig.project, '..'), rig.project, 'src/remote.ts', 'export {};\n');
        const commit = await git(remote, 'rev-parse', 'refs/heads/writer-0601');
        const base = await git(rig.project, 'rev-parse', 'HEAD');
        await git(rig.project, 'checkout', '-q', '--detach');
        const queue = rig.buildQueue({ reviewRemote: async () => 'PASS' });
        rig.candidates.push({ wbs: '0601', attempt: 1, remoteBranch: 'origin/writer-0601', pinned: { commit, base } });
        const outcome = await queue.drainOne(rig.project, { ownerEpoch: 1 });
        expect(outcome).toMatchObject({ kind: 'not-started' });
        if (outcome?.kind !== 'not-started') throw new Error('expected not-started');
        expect(outcome.reason).toContain('base moved during integration');
        expect(await git(rig.project, 'rev-parse', 'HEAD')).toBe(base);
    });

    test('R3/R4 — an unknown remote is refused by name, with no credentials involved', async () => {
        const rig = await makeRig();
        rig.candidates.push({ wbs: '0602', attempt: 1, remoteBranch: 'upstream/some-branch' });
        const outcome = await rig.drain();
        expect(outcome).toMatchObject({ kind: 'not-started' });
        if (outcome?.kind !== 'not-started') throw new Error('expected not-started');
        expect(outcome.reason).toContain("remote 'upstream' is not configured");
    });
});

// 1555 R4 (F4): landing and feature completion are two durable steps. Before the completion marker, a
// crash between them left the feature permanently un-completed — the integration marker already said
// "landed", so the queue would never look at that task again.
describe('1555 R4: feature completion survives a crash after the landing marker', () => {
    test('a completion guard that declines leaves the recovery trigger available', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        let ready = false;
        const completing = rig.buildQueue({
            completeFeature: async (featureId) => {
                if (!ready) return false;
                rig.completed.push(featureId);
                return true;
            },
        });
        expect((await completing.drainOne(rig.project, { ownerEpoch: 1 }))?.kind).toBe('landed');
        expect(rig.completed).toEqual([]);
        ready = true;
        expect(await completing.drainOne(rig.project, { ownerEpoch: 1 })).toBeNull();
        expect(rig.completed).toEqual(['G76']);
        expect(await completing.drainOne(rig.project, { ownerEpoch: 1 })).toBeNull();
        expect(rig.completed).toEqual(['G76']);
    });

    test('the completing tick marks the feature, and a second tick does not repeat it', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        const completing = rig.buildQueue({
            completeFeature: async (featureId) => {
                rig.completed.push(featureId);
            },
        });
        expect((await completing.drainOne(rig.project, { ownerEpoch: 1 }))?.kind).toBe('landed');
        expect(rig.completed).toEqual(['G76']);
        // Nothing to land now, but the completion marker exists — so the recovery pass is a no-op.
        expect(await completing.drainOne(rig.project, { ownerEpoch: 1 })).toBeNull();
        expect(rig.completed).toEqual(['G76']);
        expect(rig.synced).toEqual(['G76']);
    });

    test('a landing written before the hook was wired is completed by the next tick', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        // No completion hook on this queue: the landing succeeds and the lifecycle step is lost.
        expect((await rig.drain())?.kind).toBe('landed');
        expect(rig.completed).toEqual([]);

        const completing = rig.buildQueue({
            completeFeature: async (featureId) => {
                rig.completed.push(featureId);
            },
        });
        // The tick has nothing to land, and still heals the feature it owed.
        expect(await completing.drainOne(rig.project, { ownerEpoch: 1 })).toBeNull();
        expect(rig.completed).toEqual(['G76']);
        // Idempotent: the marker stops a second completion pass.
        expect(await completing.drainOne(rig.project, { ownerEpoch: 1 })).toBeNull();
        expect(rig.completed).toEqual(['G76']);
    });

    test('a sibling still waiting to land keeps the completion trigger', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        await commitInLane(rig, '0602', 1, 'src/c.ts', 'export const c = 3;\n');
        const completing = rig.buildQueue({
            completeFeature: async (featureId) => {
                rig.completed.push(featureId);
            },
        });
        expect((await completing.drainOne(rig.project, { ownerEpoch: 1 }))?.kind).toBe('landed');
        // A sibling of the same feature is still queued: nothing completes yet.
        expect(rig.completed).toEqual([]);
        expect(await completing.drainOne(rig.project, { ownerEpoch: 1 })).not.toBeNull();
        expect(rig.completed).toEqual(['G76']);
    });

    test('a reopened feature generation is not suppressed by the prior completion marker', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        let generation = 'active:landing-1';
        const completing = rig.buildQueue({
            featureGenerationOf: async () => generation,
            completeFeature: async (featureId) => {
                rig.completed.push(featureId);
                return true;
            },
        });
        expect((await completing.drainOne(rig.project, { ownerEpoch: 1 }))?.kind).toBe('landed');
        expect(rig.completed).toEqual(['G76']);
        const first = await new SystemEventDao(rig.db).query({ name: 'fleet.feature.completed', limit: 10 });
        expect(JSON.parse(first[0]?.payload_json ?? '{}')).toMatchObject({ generation: 'active:landing-1' });

        // Reopening creates a new lifecycle generation; the same landed task must be reconciled once
        // for that generation, without replaying the landing itself.
        generation = 'active:reopen-2';
        expect(await completing.drainOne(rig.project, { ownerEpoch: 1 })).toBeNull();
        expect(rig.completed).toEqual(['G76', 'G76']);
    });
});

describe('a landing that cannot finish keeps its evidence and its claim', () => {
    test('a base that moves while the gate runs is a conflict, not a merge commit', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        const queue = rig.buildQueue({
            runGate: async () => {
                await git(rig.project, 'commit', '--allow-empty', '-qm', 'operator commit during the gate');
                return 'PASS';
            },
        });
        expect(await queue.drainOne(rig.project, { ownerEpoch: 1 })).toMatchObject({ kind: 'conflict', wbs: '0601' });
        expect(await git(rig.project, 'log', '-1', '--format=%s')).toBe('operator commit during the gate');
        expect((await rig.lanes.list()).map((lane) => lane.wbs)).toEqual(['0601']);
    });

    test('evidence that cannot be persisted keeps the lane and writes no integrated marker', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        const queue = rig.buildQueue({ taskFileOf: async () => 'docs/tasks/0601_gone.md' });
        await expect(queue.drainOne(rig.project, { ownerEpoch: 1 })).rejects.toThrow('0601_gone.md is unreadable');
        expect((await rig.lanes.list()).map((lane) => lane.wbs)).toEqual(['0601']);
        expect(await new SystemEventDao(rig.db).query({ name: 'fleet.task.integrated' })).toEqual([]);
        // The claim was released, so the next tick can retry instead of waiting out the TTL.
        expect(await new ProjectClaimDao(rig.db).get(rig.project, 'integrate')).toBeNull();
    });

    test('a remote source without a branch, or without a free lane path, is refused before the gate', async () => {
        const rig = await makeRig();
        rig.candidates.push({ wbs: '0601', attempt: 1, remoteBranch: 'nobranch' });
        expect(await rig.drain()).toMatchObject({
            kind: 'not-started',
            reason: "remoteBranch 'nobranch' is not '<remote>/<branch>'",
        });

        await git(rig.project, 'remote', 'add', 'origin', rig.project);
        await git(rig.project, 'branch', 'writer-0602');
        const occupied = lanePath(rig.project, rig.laneRoot, '0602', 1);
        await mkdir(occupied, { recursive: true });
        await writeFile(join(occupied, 'notes.txt'), 'not a worktree');
        rig.candidates.splice(0, 1, { wbs: '0602', attempt: 1, remoteBranch: 'origin/writer-0602' });
        const outcome = await rig.drain();
        expect(outcome).toMatchObject({ kind: 'not-started', reason: expect.stringContaining('lane open failed') });
        expect(await Bun.file(join(occupied, 'notes.txt')).text()).toBe('not a worktree');
        expect(rig.gate.calls).toEqual([]);
    });

    test('recovered completion survives a lane that will not dispose, and skips featureless landings', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0603', 1, 'src/d.ts', 'export const d = 4;\n');
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        expect((await rig.drain())?.kind).toBe('landed');
        expect((await rig.drain())?.kind).toBe('landed');
        const dispose = spyOn(rig.lanes, 'dispose').mockRejectedValue(new Error('worktree busy'));
        try {
            const completing = rig.buildQueue({
                completeFeature: async (featureId) => {
                    rig.completed.push(featureId);
                    return true;
                },
            });
            expect(await completing.drainOne(rig.project, { ownerEpoch: 1 })).toBeNull();
            expect(dispose).toHaveBeenCalledWith('0601', 1);
            expect(rig.completed).toEqual(['G76']);
        } finally {
            dispose.mockRestore();
        }
    });

    test('a gate that outlasts the heartbeat keeps the integrate claim alive', async () => {
        const rig = await makeRig();
        await commitInLane(rig, '0601', 1, 'src/b.ts', 'export const b = 2;\n');
        const claims = new ProjectClaimDao(rig.db);
        const expiry = async () => (await claims.get(rig.project, 'integrate'))?.expiresAt ?? 0;
        // The heartbeat fires every 100 s in production; fire it by hand while the gate is running.
        const beats: Array<() => void> = [];
        const real = globalThis.setInterval;
        const timer = spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
            if (ms === 100_000) beats.push(fn);
            return real(fn, ms);
        }) as typeof setInterval);
        try {
            const queue = rig.buildQueue({
                runGate: async () => {
                    const before = await expiry();
                    await Bun.sleep(5);
                    expect(beats).toHaveLength(1);
                    beats[0]?.();
                    await Bun.sleep(20);
                    expect(await expiry()).toBeGreaterThan(before);
                    return 'PASS';
                },
            });
            expect((await queue.drainOne(rig.project, { ownerEpoch: 1 }))?.kind).toBe('landed');
        } finally {
            timer.mockRestore();
        }
    });
});
