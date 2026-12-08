import type { DbAdapter } from '@gobing-ai/spur-domain';
import { ProjectClaimDao, ProjectStrategyDao } from '@gobing-ai/spur-domain';
import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, NodeProcessExecutor, type ProcessExecutor } from '@gobing-ai/ts-runtime';
import { InboxService } from '../../services/inbox-service';
import { parseSpurHandoff, type SpurHandoffV1 } from '../handoff-schema';

/**
 * `handoff.dispatch` (1555 R8, F9).
 *
 * The idea pipeline's chaining hop used to be one shell line that tagged every ready task
 * `fleet:auto` and reported nothing. With no GTD consumer running, that tag claimed a dispatch that
 * never happened; with one running, the hop still could not say whether the work was picked up. This
 * action replaces it and reports exactly what it observed:
 *
 * - a MANUAL mode (or a handoff with no ready task) dispatches nothing and says so;
 * - an OFFLINE consumer — no live orchestrator claim with the GTD strategy — tags nothing;
 * - with a live consumer it tags the ready set and then OBSERVES acceptance per task inside a bounded
 *   wait, so `dispatched` never covers work nobody picked up (`partial` / `dispatched-unobserved`).
 *
 * Nothing here starts a consumer, sends a second request for a task, or rewrites config.
 */
export const KIND = 'handoff.dispatch';

const CONSUMER_SLOT = 'orchestrator';
const DEFAULT_WAIT_MS = 30_000;
const DEFAULT_POLL_MS = 1_000;

/** Fresh task/dependency evidence supplied by the composition root immediately before tagging. */
export interface HandoffReadiness {
    ready: readonly string[];
    reasons?: Readonly<Record<string, string>>;
}

/** The authorized consumer identity check owned by the production composition root. */
export interface HandoffConsumerAdmission {
    online: boolean;
    consumerId?: string;
    reason?: string;
}

/** Exact request identity observed after the GTD consumer accepted a tagged task. */
export interface HandoffAcceptedRequest {
    accepted: boolean;
    requestId?: string;
    requestKey?: string;
}

/** Correlation and freshness bounds for observing the exact accepted fleet request. */
export interface HandoffAcceptanceRequest {
    projectPath: string;
    runId: string;
    featureId: string;
    wbs: string;
    dispatchStartedAt: number;
    requestKeyPrefix: string;
}

/** Injected seams: the db, the tag hop and the acceptance read. */
export interface HandoffDispatchDeps {
    getDb: () => Promise<DbAdapter>;
    /** Tag one ready task for the fleet (`task update --add-tag fleet:auto`), idempotent. */
    tag?: (wbs: string, projectPath: string) => Promise<void>;
    /** Legacy boolean acceptance seam; production should use `acceptedRequest` for exact identity. */
    accepted?: (wbs: string) => Promise<boolean>;
    /** Fresh task-check/dependency evidence; the artifact's ready bit is never trusted alone. */
    readiness?: (projectPath: string, taskIds: readonly string[]) => Promise<HandoffReadiness>;
    /** Declared fleet/lane admission, including the authorized GTD consumer identity. */
    admitConsumer?: (projectPath: string, taskIds: readonly string[]) => Promise<HandoffConsumerAdmission>;
    /** Exact inbox/request identity observed by the authorized consumer. */
    acceptedRequest?: (request: HandoffAcceptanceRequest) => Promise<HandoffAcceptedRequest>;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    processExecutor?: ProcessExecutor;
    /** Binary used by the default tag hop (`spur ...`). */
    spurBin?: string;
}

/** What the hop actually did. Every name is an observation, never an intention. */
export type HandoffDispatchState =
    | 'nothing-ready'
    | 'manual'
    | 'consumer-offline'
    | 'not-auto-eligible'
    | 'not-ready'
    | 'dispatched'
    | 'partial'
    | 'dispatched-unobserved'
    /** No task could be tagged at all — a broken tag hop, reported rather than thrown. */
    | 'dispatch-failed';

interface Options {
    artifact?: string;
    handoffFile?: string;
    dispatch?: string;
    waitMs?: number;
    pollMs?: number;
}

function asString(value: unknown): string | undefined {
    return typeof value === 'string' && value !== '' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/** Tags ready work and reports only dispatch acceptance observed from the authorized consumer. */
export class HandoffDispatchActionRunner implements ActionRunner {
    readonly kind = KIND;

    constructor(private readonly deps: HandoffDispatchDeps) {}

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const opts = options as Options;
        const cwd = asString(context.workdir) ?? '.';
        const artifact = asString(opts.handoffFile) ?? asString(opts.artifact);
        if (artifact === undefined) {
            return {
                ok: false,
                error: 'handoff.dispatch requires `handoffFile` (or legacy `artifact`): the typed spur.handoff/v1 path',
            };
        }
        const fs = createNodeFileSystem(cwd);
        const path = artifact.startsWith('/') ? artifact : fs.resolve(artifact);
        let handoff: SpurHandoffV1;
        try {
            handoff = parseSpurHandoff(JSON.parse(await fs.readFile(path)));
        } catch (error) {
            // A handoff nobody can validate is not a dispatch order.
            return {
                ok: false,
                error: `handoff.dispatch cannot read a valid spur.handoff/v1 artifact at ${artifact}: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            };
        }
        const ready = handoff.ready.filter((row) => row.ready).map((row) => row.wbs);
        if (ready.length === 0) return this.report('nothing-ready', [], [], 'the handoff has no ready task');
        if (new Set(ready).size !== ready.length) {
            return this.report('not-ready', [], ready, 'the handoff ready set contains duplicate task identities');
        }
        if (asString(opts.dispatch) === 'manual') {
            return this.report('manual', [], ready, 'dispatch mode is manual — nothing was tagged');
        }
        if (!handoff.autoEligible) {
            return this.report(
                'not-auto-eligible',
                [],
                ready,
                'the handoff is not auto-eligible — resolve its readiness findings or choose manual mode',
            );
        }

        const consumer = await this.consumer(cwd);
        if (!consumer.online) {
            return this.report('consumer-offline', [], ready, consumer.reason);
        }
        if (this.deps.admitConsumer !== undefined) {
            let admission: HandoffConsumerAdmission;
            try {
                admission = await this.deps.admitConsumer(cwd, ready);
            } catch (error) {
                return this.report(
                    'consumer-offline',
                    [],
                    ready,
                    `declared GTD consumer admission failed: ${error instanceof Error ? error.message : String(error)}`,
                );
            }
            if (!admission.online) {
                return this.report(
                    'consumer-offline',
                    [],
                    ready,
                    admission.reason ?? 'the declared GTD consumer is not admitted',
                );
            }
        }
        if (this.deps.readiness !== undefined) {
            let fresh: HandoffReadiness;
            try {
                fresh = await this.deps.readiness(cwd, ready);
            } catch (error) {
                return this.report(
                    'not-ready',
                    [],
                    ready,
                    `fresh task/dependency readiness could not be established: ${error instanceof Error ? error.message : String(error)}`,
                );
            }
            const expected = new Set(ready);
            const actual = new Set(fresh.ready);
            const exact = actual.size === expected.size && [...expected].every((wbs) => actual.has(wbs));
            if (!exact) {
                const stale = ready.filter((wbs) => !actual.has(wbs));
                const details = stale
                    .map((wbs) => fresh.reasons?.[wbs] ?? 'fresh readiness check did not pass')
                    .join('; ');
                return this.report(
                    'not-ready',
                    [],
                    ready,
                    `fresh readiness changed for ${stale.join(', ')}: ${details}`,
                );
            }
        }

        const dispatchStartedAt = this.deps.now?.() ?? Date.now();
        const tagged: string[] = [];
        const failed: Array<{ wbs: string; reason: string }> = [];
        for (const wbs of ready) {
            // A broken tag hop is an OBSERVED outcome, not a thrown one: the pipeline must still be
            // able to report which tasks were dispatched and which never were.
            try {
                await this.tag(wbs, cwd);
                tagged.push(wbs);
            } catch (error) {
                failed.push({ wbs, reason: error instanceof Error ? error.message : String(error) });
            }
        }
        const observed = await this.observe(
            tagged,
            dispatchStartedAt,
            asNumber(opts.waitMs) ?? DEFAULT_WAIT_MS,
            asNumber(opts.pollMs) ?? DEFAULT_POLL_MS,
            cwd,
            handoff,
        );
        const accepted = [...observed.keys()];
        const acceptedRequests = [...observed.entries()]
            .filter(([, request]) => request.requestId !== undefined || request.requestKey !== undefined)
            .map(([wbs, request]) => ({
                wbs,
                ...(request.requestId === undefined ? {} : { requestId: request.requestId }),
                ...(request.requestKey === undefined ? {} : { requestKey: request.requestKey }),
            }));
        const unobserved = [...tagged.filter((wbs) => !accepted.includes(wbs)), ...failed.map((row) => row.wbs)];
        const state: HandoffDispatchState =
            tagged.length === 0 && failed.length > 0
                ? 'dispatch-failed'
                : unobserved.length === 0
                  ? 'dispatched'
                  : accepted.length === 0
                    ? 'dispatched-unobserved'
                    : 'partial';
        return this.report(state, accepted, unobserved, undefined, tagged, failed, acceptedRequests);
    }

    /** One report shape for every state: the sets are evidence, never a claim about them. */
    private report(
        state: HandoffDispatchState,
        accepted: string[],
        unobserved: string[],
        reason: string | undefined,
        tagged: string[] = [],
        failed: Array<{ wbs: string; reason: string }> = [],
        acceptedRequests: Array<{ wbs: string; requestId?: string; requestKey?: string }> = [],
    ): ActionResult {
        return {
            ok: true,
            data: {
                state,
                tagged,
                accepted,
                unobserved,
                failed,
                acceptedRequests,
                // A run reading this row must not treat an empty `accepted` as a transport failure:
                // the state says what was observed, and `reason` says why nothing was.
                ...(reason === undefined ? {} : { reason }),
            },
        };
    }

    /** A live `write` claim is the running, authorized GTD consumer (no daemon is started here). */
    private async consumer(cwd: string): Promise<{ online: true } | { online: false; reason: string }> {
        try {
            const db = await this.deps.getDb();
            const claim = await new ProjectClaimDao(db).get(cwd, CONSUMER_SLOT);
            if (claim === null) {
                return {
                    online: false,
                    reason: `no live '${CONSUMER_SLOT}' claim — no GTD consumer is running for this project`,
                };
            }
            const expiresAt =
                typeof claim.expiresAt === 'number' ? claim.expiresAt : Date.parse(String(claim.expiresAt));
            if (Number.isFinite(expiresAt) && expiresAt <= (this.deps.now?.() ?? Date.now())) {
                return {
                    online: false,
                    reason: `the '${CONSUMER_SLOT}' claim is stale — the consumer stopped heartbeating`,
                };
            }
            if ((await new ProjectStrategyDao(db).get(cwd))?.strategy !== 'gtd') {
                return {
                    online: false,
                    reason: 'the project strategy is not GTD — no automatic consumer is authorized',
                };
            }
            return { online: true };
        } catch (error) {
            return {
                online: false,
                reason: `consumer state could not be read: ${error instanceof Error ? error.message : String(error)}`,
            };
        }
    }

    /** Tag one task for fleet dispatch, through the same CLI verb the old shell hop used. */
    private async tag(wbs: string, cwd: string): Promise<void> {
        if (this.deps.tag !== undefined) {
            await this.deps.tag(wbs, cwd);
            return;
        }
        const bin = this.deps.spurBin ?? 'spur';
        const result = await (this.deps.processExecutor ?? new NodeProcessExecutor()).run({
            command: bin,
            args: ['task', 'update', wbs, '--add-tag', 'fleet:auto', '--no-lifecycle'],
            cwd,
            forceBuffered: true,
            rejectOnError: false,
        });
        if (result.exitCode !== 0) {
            throw new Error(`tagging ${wbs} for dispatch failed (exit ${result.exitCode}): ${result.stderr.trim()}`);
        }
    }

    /** Bounded observation: an accepted, identified inbox request per ready task, polled until the wait ends. */
    private async observe(
        tagged: string[],
        dispatchStartedAt: number,
        waitMs: number,
        pollMs: number,
        projectPath: string,
        handoff: SpurHandoffV1,
    ): Promise<Map<string, HandoffAcceptedRequest>> {
        const deadline = (this.deps.now?.() ?? Date.now()) + waitMs;
        const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
        const accepted = new Map<string, HandoffAcceptedRequest>();
        let polls = 0;
        const maxPolls = Math.max(1, Math.ceil(waitMs / pollMs) + 1);
        for (;;) {
            for (const wbs of tagged) {
                if (accepted.has(wbs)) continue;
                const request = await this.accepted({
                    projectPath,
                    runId: handoff.runId,
                    featureId: handoff.featureId,
                    wbs,
                    dispatchStartedAt,
                    requestKeyPrefix: `fleet:task:${wbs}:`,
                });
                if (request.accepted) accepted.set(wbs, request);
            }
            if (accepted.size === tagged.length) break;
            if ((this.deps.now?.() ?? Date.now()) >= deadline || polls >= maxPolls) break;
            polls += 1;
            await sleep(pollMs);
        }
        return accepted;
    }

    /**
     * Acceptance evidence: a fresh request row for the exact task namespace. A tagged-but-unclaimed
     * task has no request row, so it stays unobserved — historical coordination runs do not count.
     */
    private async accepted(request: HandoffAcceptanceRequest): Promise<HandoffAcceptedRequest> {
        if (this.deps.acceptedRequest !== undefined) {
            try {
                const observed = await this.deps.acceptedRequest(request);
                if (!observed.accepted) return observed;
                // An acceptance without a stable identity is not proof of this request.  A key,
                // when supplied, must name this task's fleet request namespace exactly.
                if (observed.requestId === undefined || observed.requestId === '') return { accepted: false };
                if (observed.requestKey !== undefined && !observed.requestKey.startsWith(request.requestKeyPrefix)) {
                    return { accepted: false };
                }
                return observed;
            } catch {
                return { accepted: false };
            }
        }
        // Compatibility seam for existing hosts/tests. New production composition should use the
        // exact acceptedRequest port above, which carries the inbox identity into the receipt.
        if (this.deps.accepted !== undefined) return { accepted: await this.deps.accepted(request.wbs) };
        try {
            const rows = await new InboxService({ getDb: this.deps.getDb }).messagesByTask(request.wbs);
            const row = rows.find(
                (candidate) =>
                    candidate.kind === 'request' &&
                    candidate.createdAt >= request.dispatchStartedAt &&
                    candidate.requestKey?.startsWith(request.requestKeyPrefix),
            );
            return row === undefined
                ? { accepted: false }
                : { accepted: true, requestId: row.id, requestKey: row.requestKey ?? undefined };
        } catch {
            return { accepted: false };
        }
    }
}
