import type { DbAdapter } from '@gobing-ai/spur-domain';
import { CoordinationRunDao, ProjectClaimDao, ProjectStrategyDao } from '@gobing-ai/spur-domain';
import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, NodeProcessExecutor, type ProcessExecutor } from '@gobing-ai/ts-runtime';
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

/** Injected seams: the db, the tag hop and the acceptance read. */
export interface HandoffDispatchDeps {
    getDb: () => Promise<DbAdapter>;
    /** Tag one ready task for the fleet (`task update --add-tag fleet:auto`), idempotent. */
    tag?: (wbs: string, projectPath: string) => Promise<void>;
    /** True when a member actually took this task (a coordination run exists for it). */
    accepted?: (wbs: string) => Promise<boolean>;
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
    | 'dispatched'
    | 'partial'
    | 'dispatched-unobserved'
    /** No task could be tagged at all — a broken tag hop, reported rather than thrown. */
    | 'dispatch-failed';

interface Options {
    artifact?: string;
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

export class HandoffDispatchActionRunner implements ActionRunner {
    readonly kind = KIND;

    constructor(private readonly deps: HandoffDispatchDeps) {}

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const opts = options as Options;
        const cwd = asString(context.workdir) ?? '.';
        const artifact = asString(opts.artifact);
        if (artifact === undefined) {
            return { ok: false, error: 'handoff.dispatch requires `artifact`: the typed spur.handoff/v1 path' };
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
        if (asString(opts.dispatch) === 'manual') {
            return this.report('manual', [], ready, 'dispatch mode is manual — nothing was tagged');
        }

        const consumer = await this.consumer(cwd);
        if (!consumer.online) {
            return this.report('consumer-offline', [], ready, consumer.reason);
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
        const accepted = await this.observe(
            tagged,
            dispatchStartedAt,
            asNumber(opts.waitMs) ?? DEFAULT_WAIT_MS,
            asNumber(opts.pollMs) ?? DEFAULT_POLL_MS,
        );
        const unobserved = [...tagged.filter((wbs) => !accepted.includes(wbs)), ...failed.map((row) => row.wbs)];
        const state: HandoffDispatchState =
            tagged.length === 0 && failed.length > 0
                ? 'dispatch-failed'
                : unobserved.length === 0
                  ? 'dispatched'
                  : accepted.length === 0
                    ? 'dispatched-unobserved'
                    : 'partial';
        return this.report(state, accepted, unobserved, undefined, tagged, failed);
    }

    /** One report shape for every state: the sets are evidence, never a claim about them. */
    private report(
        state: HandoffDispatchState,
        accepted: string[],
        unobserved: string[],
        reason: string | undefined,
        tagged: string[] = [],
        failed: Array<{ wbs: string; reason: string }> = [],
    ): ActionResult {
        return {
            ok: true,
            data: {
                state,
                tagged,
                accepted,
                unobserved,
                failed,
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

    /** Bounded observation: an accepted inbox request per ready task, polled until the wait ends. */
    private async observe(
        tagged: string[],
        dispatchStartedAt: number,
        waitMs: number,
        pollMs: number,
    ): Promise<string[]> {
        const deadline = (this.deps.now?.() ?? Date.now()) + waitMs;
        const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
        const accepted = new Set<string>();
        for (;;) {
            for (const wbs of tagged) {
                if (accepted.has(wbs)) continue;
                if (await this.accepted(wbs, dispatchStartedAt)) accepted.add(wbs);
            }
            if (accepted.size === tagged.length) break;
            if ((this.deps.now?.() ?? Date.now()) >= deadline) break;
            await sleep(pollMs);
        }
        return [...accepted];
    }

    /**
     * Acceptance evidence: a coordination run recorded for the task. A tagged-but-unclaimed task has
     * no run row, so it stays unobserved — which is exactly what the report must say.
     */
    private async accepted(wbs: string, dispatchStartedAt: number): Promise<boolean> {
        if (this.deps.accepted !== undefined) return await this.deps.accepted(wbs);
        try {
            const rows = await new CoordinationRunDao(await this.deps.getDb()).listByTaskId(wbs);
            return rows.some((row) => Date.parse(row.started_at) >= dispatchStartedAt);
        } catch {
            return false;
        }
    }
}
