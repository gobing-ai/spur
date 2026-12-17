import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { type DbAdapter, ProjectClaimDao, SystemEventDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { normalizeProjectPath } from './project-registry';
import { GIT_OBJECT_ID } from './remote-writer-receipt';
import { laneBranch, type WorktreeLaneService } from './worktree-lane-service';
import { persistWorktreeRuns } from './worktree-persist';

/**
 * The fleet integration queue (G76 task 1342, ADR-149): the serialized, engine-owned landing
 * path for finished write lanes. A lane's commits and status edits are invisible to the base
 * until they land here, which is why admission waits for `fleet.task.integrated` rather than
 * for corpus status (design `fleet-orchestration-lanes.md` §4.4/§4.6).
 */

/** Parse a persisted system-event payload safely: malformed or non-object JSON degrades to `{}`. */
function parseEventPayload(raw: string | null | undefined): Record<string, unknown> {
    if (!raw) return {};
    try {
        const parsed: unknown = JSON.parse(raw);
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
    } catch {
        return {};
    }
}

/** One lane waiting to land: a successful attempt with no `fleet.task.integrated` event yet. */
export interface IntegrationCandidate {
    wbs: string;
    attempt: number;
    /**
     * G76 1345: `<remote>/<branch>` a remote writer reported. It is fetched into
     * `sp/remote-<wbs>-<attempt>` and lands through the identical path; absent = a local lane.
     */
    remoteBranch?: string;
    pinned?: { commit: string; base: string };
}

/** What one drain did: a landing, a retained rebase conflict, or a retained gate failure. */
export type IntegrationOutcome =
    | {
          kind: 'landed';
          wbs: string;
          attempt: number;
          baseBefore: string;
          baseAfter: string;
          treeHash: string;
          gateReceiptId: string;
      }
    | { kind: 'conflict'; wbs: string; attempt: number; path: string; branch: string }
    | { kind: 'gate-failed'; wbs: string; attempt: number; gateReceiptId: string }
    | { kind: 'not-started'; wbs: string; attempt: number; reason: string };

/** The gate verdict for one tree. `PASS` also covers a receipt reused at the same tree hash. */
export type IntegrationGateVerdict = 'PASS' | 'FAIL';

/** Injected seams: candidate selection, gating, feature sync and lane lifecycle stay outside. */
export interface FleetIntegrationQueueDeps {
    /** The base branch landings fast-forward — whatever the base tree has checked out. */
    baseBranch: string;
    /** Lane lifecycle: listing, retention on a non-landing outcome, disposal after a landing. */
    lanes: Pick<WorktreeLaneService, 'list' | 'retain' | 'dispose' | 'open'>;
    /** The BASE project's db: claims, events and lane rows live beside the base tree. */
    getDb: () => Promise<DbAdapter>;
    /** Successful attempts, oldest receipt first — the receipt is the completion evidence. */
    candidates: () => Promise<IntegrationCandidate[]>;
    /** Runs the project gate for one wbs in one tree; its receipt is keyed by that tree's hash. */
    runGate: (wbs: string, cwd: string) => Promise<IntegrationGateVerdict>;
    reviewRemote?: (candidate: IntegrationCandidate, cwd: string) => Promise<IntegrationGateVerdict>;
    /** The task's linked feature, so a feature syncs once after its last landing. */
    featureOf: (wbs: string) => Promise<string | null>;
    syncFeature: (featureId: string, landedWbs?: string) => Promise<void>;
    /**
     * Optional feature-lifecycle completion trigger (G83 1553 F3 / G82 1548 R4): invoked after
     * `syncFeature` when the last queued task for `featureId` lands, allowing the host to advance
     * `feature-lifecycle` (`active -> verifying -> done`) once all non-cancelled tasks are done.
     */
    completeFeature?: (featureId: string, landedWbs?: string) => Promise<boolean | undefined>;
    /** Stable lifecycle/landing generation; a reopened feature must not inherit an old completion marker. */
    featureGenerationOf?: (featureId: string) => Promise<string | null>;
    /** The merged task file whose `.spur/run` citations the evidence copy must keep resolvable. */
    taskFileOf?: (wbs: string) => Promise<string | null>;
}

/** `integrate` claim identity + lease: one landing at a time across every host of the project. */
const INTEGRATE_HOLDER = 'integration-queue';
const INTEGRATE_TTL_MS = 5 * 60_000;

/** The integrated marker: a landed attempt is never re-queued. */
const INTEGRATED_EVENT = 'fleet.task.integrated';
const REMOTE_LANDING_PREPARED = 'fleet.remote-landing.prepared';

/**
 * The feature-completion marker (1555 R4). Landing and feature completion are two durable steps;
 * the marker records the second, so a crash between them is recovered by a later tick instead of
 * leaving the feature permanently un-completed (the integration marker already says "landed", so
 * the queue would never retry that task).
 */
const FEATURE_COMPLETED_EVENT = 'fleet.feature.completed';

/**
 * The serialized landing consumer (G76 1342). One `drainOne` call lands at most one finished
 * lane, under the `integrate` claim, so landings never overlap — and the queue itself is derived
 * from receipts plus events, so a crash costs no bookkeeping.
 */
export class FleetIntegrationQueue {
    constructor(private readonly deps: FleetIntegrationQueueDeps) {}

    /**
     * Land at most one lane (design §4.4). Null when nothing is queued or another host holds the
     * `integrate` claim — the tick drives the queue, never a daemon.
     */
    async drainOne(projectPath: string, opts: { ownerEpoch: number }): Promise<IntegrationOutcome | null> {
        const base = normalizeProjectPath(projectPath);
        const db = await this.deps.getDb();
        const claims = new ProjectClaimDao(db);
        if (((await claims.get(base, 'integrate'))?.expiresAt ?? 0) > Date.now()) return null;
        const claim = await claims.claim(base, 'integrate', INTEGRATE_HOLDER, INTEGRATE_TTL_MS, undefined, {
            ownerEpoch: opts.ownerEpoch,
        });
        if (claim === null) return null;
        const renew = () => claims.heartbeat(base, 'integrate', INTEGRATE_HOLDER, INTEGRATE_TTL_MS, claim.ownerEpoch);
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        try {
            await this.reconcileFeatureCompletion(db);
            const queued = await this.pending(db);
            const candidate = queued[0];
            if (candidate === undefined) return null;
            heartbeat = setInterval(() => void renew().catch(() => false), INTEGRATE_TTL_MS / 3);
            heartbeat.unref();
            return await this.land(base, candidate, queued, renew);
        } finally {
            clearInterval(heartbeat);
            await claims.release(base, 'integrate', INTEGRATE_HOLDER, claim.ownerEpoch);
        }
    }

    /**
     * Finish the feature lifecycle for a landing whose completion step never ran (1555 R4).
     *
     * Both inputs are read fresh: the marker set says which tasks landed, and `candidates()` plus the
     * task's feature still open says whether a sibling is waiting to land. Nothing is replayed — a
     * landing is never re-run, only the completion it owed is written, and the completion marker makes
     * a second tick a no-op.
     */
    private async reconcileFeatureCompletion(db: DbAdapter): Promise<void> {
        if (this.deps.completeFeature === undefined) return;
        const landed = await this.markerTasks(db, INTEGRATED_EVENT);
        if (landed.length === 0) return;
        const completed = new Map<string, string>(
            (await new SystemEventDao(db).query({ name: FEATURE_COMPLETED_EVENT, limit: 500 })).flatMap((row) => {
                const payload = parseEventPayload(row.payload_json);
                return typeof payload.featureId === 'string'
                    ? [
                          [
                              payload.featureId,
                              typeof payload.generation === 'string' ? payload.generation : 'legacy',
                          ] as const,
                      ]
                    : [];
            }),
        );
        const pendingWbs = new Set((await this.deps.candidates()).map((candidate) => candidate.wbs));
        const featureCache = new Map<string, string | null>();
        const featureFor = async (wbs: string): Promise<string | null> => {
            if (!featureCache.has(wbs)) featureCache.set(wbs, await this.deps.featureOf(wbs));
            return featureCache.get(wbs) ?? null;
        };
        for (const wbs of landed) {
            const feature = await featureFor(wbs);
            if (feature === null) continue;
            const generation = await this.featureGeneration(feature);
            if (completed.get(feature) === generation) continue;
            // Fresh state: a sibling of this feature that has not landed yet still owns the trigger.
            let siblingWaiting = false;
            for (const other of pendingWbs) {
                if (other === wbs) continue;
                if ((await featureFor(other)) === feature) {
                    siblingWaiting = true;
                    break;
                }
            }
            if (siblingWaiting) continue;
            // A crash may leave the just-landed lane mounted after its integration marker. Pass
            // its WBS so recovery can dispose that expected lane while still blocking on live
            // sibling lanes for the same feature.
            await this.deps.syncFeature(feature, wbs);
            if ((await this.deps.completeFeature(feature, wbs)) === false) continue;
            const completedGeneration = await this.featureGeneration(feature);
            await this.emit(FEATURE_COMPLETED_EVENT, {
                featureId: feature,
                wbs,
                generation: completedGeneration,
                recovered: true,
            });
            completed.set(feature, completedGeneration);
            // The landing already disposed this lane; a second dispose is a harmless no-op (the
            // service prunes by path) and keeps a crash mid-dispose recoverable.
            await this.deps.lanes.dispose(wbs, await this.markerAttempt(db, wbs)).catch(() => undefined);
        }
    }

    /** The wbs list carried by one marker event, deduplicated. */
    private async markerTasks(db: DbAdapter, name: string): Promise<string[]> {
        const seen = new Set<string>();
        for (const row of await new SystemEventDao(db).query({ name, limit: 500 })) {
            const payload = parseEventPayload(row.payload_json);
            if (typeof payload.wbs === 'string') seen.add(payload.wbs);
        }
        return [...seen];
    }

    /** The attempt a wbs's integrated marker recorded, so a recovered completion can dispose its lane. */
    private async markerAttempt(db: DbAdapter, wbs: string): Promise<number> {
        for (const row of await new SystemEventDao(db).query({ name: INTEGRATED_EVENT, limit: 500 })) {
            const payload = parseEventPayload(row.payload_json);
            if (payload.wbs === wbs && typeof payload.attempt === 'number') return payload.attempt;
        }
        return 1;
    }

    /** Candidates minus the attempts already marked integrated (derived each tick, no queue table). */
    private async pending(db: DbAdapter): Promise<Array<IntegrationCandidate & { branch?: string; path?: string }>> {
        const integrated = new Set<string>();
        for (const row of await new SystemEventDao(db).query({ name: INTEGRATED_EVENT, limit: 500 })) {
            const payload = parseEventPayload(row.payload_json);
            if (typeof payload.wbs === 'string' && typeof payload.attempt === 'number') {
                integrated.add(`${payload.wbs}:${payload.attempt}`);
            }
        }
        const lanes = new Map((await this.deps.lanes.list()).map((lane) => [`${lane.wbs}:${lane.attempt}`, lane]));
        const pending: Array<IntegrationCandidate & { branch?: string; path?: string }> = [];
        for (const candidate of await this.deps.candidates()) {
            const key = `${candidate.wbs}:${candidate.attempt}`;
            if (integrated.has(key)) continue;
            const lane = lanes.get(key);
            // A remote writer's lane does not exist yet: it is fetched and opened at drain time.
            // A local candidate with no worktree (disposed, or never opened) cannot be rebased.
            if (lane !== undefined) pending.push({ ...candidate, branch: lane.branch, path: lane.path });
            else if (candidate.remoteBranch !== undefined) pending.push(candidate);
        }
        return pending;
    }

    /** rebase → gate (receipt-keyed) → `--ff-only` → persist evidence → marker → sync → dispose. */
    private async land(
        base: string,
        candidate: IntegrationCandidate & { branch?: string; path?: string },
        queued: IntegrationCandidate[],
        renew: () => Promise<boolean>,
    ): Promise<IntegrationOutcome> {
        const { wbs, attempt } = candidate;
        const { pinned } = candidate;
        const refuse = (reason: string): IntegrationOutcome => ({ kind: 'not-started', wbs, attempt, reason });
        const baseBefore = await this.git(['rev-parse', 'HEAD'], base);
        let recovering = false;
        if (pinned !== undefined) {
            if (
                !GIT_OBJECT_ID.test(pinned.base) ||
                !GIT_OBJECT_ID.test(pinned.commit) ||
                pinned.base.length !== pinned.commit.length ||
                pinned.commit === pinned.base
            ) {
                return refuse('remote receipt must pin distinct, full Git object IDs');
            }
            if (baseBefore === pinned.commit) {
                const prepared = await new SystemEventDao(await this.deps.getDb()).query({
                    name: REMOTE_LANDING_PREPARED,
                    entity_kind: 'task',
                    entity_id: wbs,
                    limit: 100,
                });
                recovering = prepared.some((row) => {
                    const payload = parseEventPayload(row.payload_json);
                    return (
                        payload.attempt === attempt && payload.commit === pinned.commit && payload.base === pinned.base
                    );
                });
            }
            if (!recovering && baseBefore !== pinned.base) return refuse('remote receipt base no longer matches HEAD');
            if (candidate.remoteBranch === undefined || this.deps.reviewRemote === undefined) {
                return refuse('pinned remote landing requires a Git source and independent review');
            }
        }
        // G76 1345: a remote writer's branch is fetched into the queue's own namespace and opened
        // as the lane. A missing branch or an unknown remote is `not-started` for INTEGRATION — the
        // remote turn is never replayed (ADR-126 A4).
        let lane = { branch: candidate.branch ?? '', path: candidate.path ?? '' };
        if (lane.path === '' && candidate.remoteBranch !== undefined) {
            const fetched = await this.fetchRemote(base, candidate.remoteBranch, wbs, attempt, pinned?.commit);
            if ('reason' in fetched) return { kind: 'not-started', wbs, attempt, reason: fetched.reason };
            try {
                const opened = await this.deps.lanes.open(wbs, attempt, { branch: fetched.branch });
                lane = { branch: opened.branch, path: opened.path };
            } catch (error) {
                return {
                    kind: 'not-started',
                    wbs,
                    attempt,
                    reason: `lane open failed: ${error instanceof Error ? error.message : String(error)}`,
                };
            }
        }
        if (lane.path === '') return { kind: 'not-started', wbs, attempt, reason: 'no lane for this attempt' };
        const { branch, path } = lane;
        const cleanPin = async (): Promise<boolean> =>
            (await this.git(['rev-parse', 'HEAD'], path)) === pinned?.commit &&
            (await this.git(['status', '--porcelain'], path)) === '';
        if (pinned !== undefined) {
            if (!(await cleanPin())) return refuse('remote lane no longer matches the pinned commit');
            if ((await this.git(['merge-base', pinned.base, pinned.commit], path).catch(() => '')) !== pinned.base) {
                return refuse('pinned remote commit is not descended from its recorded base');
            }
            if (!recovering && (await this.deps.reviewRemote?.(candidate, path)) !== 'PASS') {
                return refuse('independent review of the pinned commit did not pass');
            }
            if (!(await cleanPin())) return refuse('remote lane changed during review');
        } else {
            try {
                await this.git(['rebase', this.deps.baseBranch], path);
            } catch {
                await this.git(['rebase', '--abort'], path).catch(() => '');
                await this.deps.lanes.retain(wbs, attempt, 'integration-conflict');
                return { kind: 'conflict', wbs, attempt, path, branch };
            }
        }
        // 2. Gate the rebased tree. The gate's receipt is keyed by the tree hash, so an unchanged
        //    tree reuses its PASS and a moved tree is gated again — no second hash mechanism here.
        const verdict = recovering ? 'PASS' : await this.deps.runGate(wbs, path);
        const receipt = await this.gateReceipt(path, wbs);
        if (verdict !== 'PASS') {
            await this.deps.lanes.retain(wbs, attempt, 'gate-failed');
            return { kind: 'gate-failed', wbs, attempt, gateReceiptId: receipt.path };
        }
        // 3. Fast-forward only: no merge commit, and a base that moved under us retains the lane.
        if (!recovering) {
            if (pinned !== undefined) {
                if (!(await cleanPin())) return refuse('remote lane changed during the integration gate');
                if (!(await renew())) return refuse('remote integration claim expired');
                if (
                    (await this.git(['rev-parse', 'HEAD'], base)) !== pinned.base ||
                    (await this.git(['symbolic-ref', '--short', 'HEAD'], base).catch(() => '')) !==
                        this.deps.baseBranch ||
                    (await this.git(['status', '--porcelain'], base)) !== ''
                ) {
                    return refuse('remote receipt base moved during integration');
                }
                await this.emit(REMOTE_LANDING_PREPARED, { wbs, attempt, ...pinned });
            }
            try {
                await this.git(['merge', '--ff-only', pinned?.commit ?? branch], base);
            } catch {
                await this.deps.lanes.retain(wbs, attempt, 'integration-conflict');
                return { kind: 'conflict', wbs, attempt, path, branch };
            }
        }
        // 4. Evidence before disposal: a throw here must not lose the lane's run rows.
        const taskFile = await this.deps.taskFileOf?.(wbs);
        try {
            await persistWorktreeRuns({
                fromWorkdir: path,
                toWorkdir: base,
                ...(taskFile !== null && taskFile !== undefined ? { taskFiles: [taskFile] } : {}),
            });
        } catch (error) {
            await this.deps.lanes.retain(wbs, attempt, 'evidence-persist-failed');
            throw error;
        }
        const baseAfter = await this.git(['rev-parse', 'HEAD'], base);
        const outcome: IntegrationOutcome = {
            kind: 'landed',
            wbs,
            attempt,
            baseBefore: pinned?.base ?? baseBefore,
            baseAfter,
            treeHash: receipt.treeHash,
            gateReceiptId: receipt.path,
        };
        await this.emit(INTEGRATED_EVENT, { ...outcome });
        // 5. Sync each feature once, after its last un-landed slice, then trigger feature-lifecycle
        // completion hook when wired (G83 1553 F3).
        const feature = await this.deps.featureOf(wbs);
        if (feature !== null) {
            const siblings = queued.filter((other) => other.wbs !== wbs);
            const siblingFeatures = await Promise.all(siblings.map((other) => this.deps.featureOf(other.wbs)));
            if (!siblingFeatures.includes(feature)) {
                // The lane being landed is still listed until evidence is persisted and the
                // worktree is disposed below. Pass its WBS so the runtime can distinguish that
                // expected lane from an active/conflicted sibling that must block completion.
                await this.deps.syncFeature(feature, wbs);
                // 1555 R4: the marker records that the LIFECYCLE step ran, not that a sync did — a
                // queue with no completion hook must leave the trigger available for the next tick.
                if (this.deps.completeFeature !== undefined) {
                    if ((await this.deps.completeFeature(feature, wbs)) !== false) {
                        await this.emit(FEATURE_COMPLETED_EVENT, {
                            featureId: feature,
                            wbs,
                            generation: await this.featureGeneration(feature),
                        });
                    }
                }
            }
        }
        await this.deps.lanes.dispose(wbs, attempt);
        // A fetched remote branch is Spur's own ref, so it goes with the lane; `dispose` only knows
        // this attempt's local name.
        if (branch !== laneBranch(wbs, attempt)) await this.git(['branch', '-D', branch], base).catch(() => '');
        return outcome;
    }

    /**
     * Fetch `<remote>/<branch>` into `sp/remote-<wbs>-<attempt>` (G76 1345). The operator's own git
     * config and credential helpers do the work; Spur stores no URL and no credential (R4).
     */
    private async fetchRemote(
        base: string,
        remoteBranch: string,
        wbs: string,
        attempt: number,
        commit?: string,
    ): Promise<{ branch: string } | { reason: string }> {
        const [remote, ...rest] = remoteBranch.split('/');
        const source = rest.join('/');
        if (remote === undefined || remote === '' || remote.startsWith('-') || source === '') {
            return { reason: `remoteBranch '${remoteBranch}' is not '<remote>/<branch>'` };
        }
        try {
            await this.git(['remote', 'get-url', '--', remote], base);
        } catch {
            return { reason: `remote '${remote}' is not configured in ${base}` };
        }
        const branch = `sp/remote-${wbs}-${attempt}`;
        const sourceRef = `refs/heads/${source}`;
        try {
            await this.git(['check-ref-format', sourceRef], base);
            if (commit === undefined) {
                await this.git(['fetch', '--no-tags', '--', remote, `${sourceRef}:${branch}`], base);
            } else {
                const receivedRef = `refs/spur/import/${randomUUID()}`;
                try {
                    await this.git(
                        [
                            'fetch',
                            '--no-tags',
                            '--no-recurse-submodules',
                            '--no-write-fetch-head',
                            '--',
                            remote,
                            `${sourceRef}:${receivedRef}`,
                        ],
                        base,
                    );
                    if ((await this.git(['rev-parse', receivedRef], base)) !== commit) {
                        return { reason: 'fetched ref does not match the pinned commit' };
                    }
                    await this.git(['branch', '-f', branch, commit], base);
                } finally {
                    await this.git(['update-ref', '-d', receivedRef], base);
                }
            }
        } catch (error) {
            return {
                reason: `fetch ${remoteBranch} failed: ${error instanceof Error ? error.message : String(error)}`,
            };
        }
        return { branch };
    }

    /** The gate receipt's tree hash + repo-relative path, read from the lane the gate just judged. */
    private async gateReceipt(lanePath: string, wbs: string): Promise<{ path: string; treeHash: string }> {
        const path = join('.spur', 'run', `${wbs}-check-receipt.json`);
        try {
            const parsed = JSON.parse(await createNodeFileSystem(lanePath).readFile(path)) as { inputDigest?: unknown };
            return { path, treeHash: typeof parsed.inputDigest === 'string' ? parsed.inputDigest : '' };
        } catch {
            // No receipt (a gate that never wrote one) is not a landing blocker: the verdict above
            // is the decision, and an empty hash only weakens the record.
            return { path, treeHash: '' };
        }
    }

    private async emit(name: string, payload: Record<string, unknown>): Promise<void> {
        await new SystemEventDao(await this.deps.getDb()).insert({
            id: randomUUID(),
            event_name: name,
            occurred_at: new Date().toISOString(),
            actor: 'fleet',
            payload_json: JSON.stringify(payload),
            entity_kind: 'task',
            entity_id: typeof payload.wbs === 'string' ? payload.wbs : null,
        });
    }

    /** A missing generation port is the legacy single-generation behavior. */
    private async featureGeneration(featureId: string): Promise<string> {
        const generation = await this.deps.featureGenerationOf?.(featureId);
        return generation ?? 'legacy';
    }

    /** Every landing git call goes through one argv-only executor (no shell, no `child_process`). */
    private async git(args: string[], cwd: string): Promise<string> {
        const res = await new NodeProcessExecutor().run({ command: 'git', args, cwd, rejectOnError: false });
        if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${(res.stderr ?? '').trim()}`);
        return (res.stdout ?? '').trim();
    }
}
