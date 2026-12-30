import { BaseDao, type DbAdapter } from '@gobing-ai/ts-db';
import { type CreateSystemEventInput, systemEventInsertSql } from './system-event-dao';

/**
 * `chat` is conversational; only `request` rows are executable assignments and enter receipt
 * reconciliation (ADR-143). `notification`, `question` and `answer` (G95 1749) are correlated
 * conversation events in a thread — never a new executable request.
 */
export type InboxMessageKind = 'chat' | 'request' | 'notification' | 'question' | 'answer';

/** The guarded transition ladder: `queued` → `claimed` → `delivered` | `failed`, with requeue. */
export type InboxMessageStatus = 'queued' | 'claimed' | 'delivered' | 'failed';

/** Exact delivery attempt; stale claimants cannot mutate a replacement claim. */
export interface InboxClaim {
    id: string;
    attempts: number;
}

/**
 * One inbox message (G11, ADR-143 §13). A fleet member is addressed by
 * `<project-slug>-<member-id>`; `operator` is the human and `spur` is the system.
 * `to_id`/`from_id` never hold a process, run or generation id, so a respawned
 * process drains the same inbox.
 */
export interface InboxMessage {
    id: string;
    fromId: string;
    /** Verified ingress identity; absent on historical or ordinary inbox messages. */
    verifiedCallerId?: string;
    toId: string;
    body: string;
    kind: InboxMessageKind;
    status: InboxMessageStatus;
    claimedAt: number | null;
    attempts: number;
    error: string | null;
    deliveredAt: number | null;
    readAt: number | null;
    inReplyTo: string | null;
    /** Root message id; a root row names itself so a thread read needs no second query. */
    threadId: string;
    requestKey: string | null;
    /** The A2A conversation (1555 R10); separate from the planning-task linkage in `taskId`. */
    contextId: string | null;
    /** The typed `spur.op/v1` envelope that produced `body` (1580 R3); NULL for a text-only send. */
    op: string | null;
    taskId: string | null;
    parentRunId: string | null;
    /** G95 1749: parent ASSIGNMENT (an inbox message id), separate from the planning-task link. */
    parentAssignmentId: string | null;
    /** G95 1749: project-qualified WBS link (`<project>:<wbs>`), never corpus completion. */
    wbs: string | null;
    createdAt: number;
    updatedAt: number;
}

/** A request row plus its newest run receipt — the single join request reconciliation reads. */
export interface InboxRequestRow extends InboxMessage {
    runId: string | null;
    runStatus: string | null;
    runOutcome: string | null;
    runTaskId: string | null;
    runContextId: string | null;
    /** The REMOTE A2A task id (`coordination_runs.remote_task_id`), distinct from the local task id. */
    runRemoteTaskId: string | null;
    runArtifactRefsJson: string | null;
}

/** Input for {@link InboxDao.timeline}; absent filters narrow nothing (A821 R2). */
export interface InboxTimelineFilter {
    /** Addresses to scope to; `direction` is relative to these and ignored when absent. */
    members?: readonly string[];
    direction?: 'in' | 'out' | 'both';
    kind?: InboxMessageKind;
    status?: InboxMessageStatus;
    threadId?: string;
    /** A2A conversation identity; legacy roots are addressed by their thread id. */
    contextId?: string;
    since?: number;
    until?: number;
}

/** Input for {@link InboxDao.insert}; the service mints the id and thread root. */
export interface NewInboxMessage {
    id: string;
    fromId: string;
    /** Verified ingress identity; absent on historical or ordinary inbox messages. */
    verifiedCallerId?: string;
    toId: string;
    body: string;
    kind: InboxMessageKind;
    status: InboxMessageStatus;
    requestKey: string | null;
    /** Optional so a hand-built fixture stays valid; stored as NULL when absent. */
    contextId?: string | null;
    /** Serialized `spur.op/v1` JSON; NULL for a text-only send. */
    op?: string | null;
    taskId: string | null;
    parentRunId: string | null;
    inReplyTo: string | null;
    threadId: string;
    /** G95 1749: optional parent assignment link and project-qualified WBS link. */
    parentAssignmentId?: string | null;
    wbs?: string | null;
    createdAt: number;
    updatedAt: number;
}

/** Per-address inbox counts backing the member list (`members()`). */
export interface InboxMemberCounts {
    id: string;
    queued: number;
    unread: number;
}

/** Outcome of a guarded `markRead`: `transitioned` is false on a repeat mark. */
export interface InboxReadReceipt {
    message: InboxMessage;
    transitioned: boolean;
}

/** Derived attempt history for one dispatched task. */
export interface InboxTaskAttempts {
    count: number;
    latest: InboxMessage | null;
}

/**
 * The arrow of a transition that must write one `system_events` row per changed message.
 * The DAO owns the statement; the service owns the event payload.
 */
export type InboxEventFactory = (row: InboxMessage) => CreateSystemEventInput;

interface InboxRow {
    id: string;
    from_id: string;
    caller_id?: string | null;
    to_id: string;
    body: string;
    kind: string;
    status: string;
    claimed_at: number | null;
    attempts: number;
    error: string | null;
    delivered_at: number | null;
    read_at: number | null;
    in_reply_to: string | null;
    thread_id: string;
    request_key: string | null;
    context_id?: string | null;
    op?: string | null;
    task_id: string | null;
    parent_run_id: string | null;
    parent_assignment_id?: string | null;
    wbs?: string | null;
    created_at: number;
    updated_at: number;
}

interface InboxRequestDbRow extends InboxRow {
    run_id: string | null;
    run_status: string | null;
    run_outcome: string | null;
    run_task_id: string | null;
    run_context_id: string | null;
    run_remote_task_id: string | null;
    run_artifact_refs_json: string | null;
}

const COLUMNS = `id, from_id, to_id, body, kind, status, claimed_at, attempts, error, delivered_at,
                 read_at, in_reply_to, thread_id, request_key, context_id, op, task_id, parent_run_id, parent_assignment_id, wbs, created_at, updated_at, caller_id`;

const INBOX_MESSAGE_KINDS: readonly InboxMessageKind[] = ['chat', 'request', 'notification', 'question', 'answer'];

function isInboxKind(value: string): InboxMessageKind {
    return (INBOX_MESSAGE_KINDS as readonly string[]).includes(value) ? (value as InboxMessageKind) : 'chat';
}

function toMessage(row: InboxRow): InboxMessage {
    return {
        id: row.id,
        fromId: row.from_id,
        ...(row.caller_id == null ? {} : { verifiedCallerId: row.caller_id }),
        toId: row.to_id,
        body: row.body,
        kind: isInboxKind(row.kind),
        status: row.status as InboxMessageStatus,
        claimedAt: row.claimed_at,
        attempts: row.attempts,
        error: row.error,
        deliveredAt: row.delivered_at,
        readAt: row.read_at,
        inReplyTo: row.in_reply_to,
        threadId: row.thread_id,
        requestKey: row.request_key,
        contextId: row.context_id ?? null,
        op: row.op ?? null,
        taskId: row.task_id,
        parentRunId: row.parent_run_id,
        parentAssignmentId: row.parent_assignment_id ?? null,
        wbs: row.wbs ?? null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}

/**
 * The only module that names `inbox_messages` (G11 R2, ADR-143). Every read and write of
 * the inbox plane lives here; `InboxService` is the only caller.
 *
 * Each mutation writes its row change and one `system_events` row per changed message in
 * ONE transaction, so a failed event insert rolls the row change back. `RETURNING` is what
 * makes the event set exactly the changed set: a guarded transition that matches no row
 * emits nothing.
 */
/**
 * The synchronous transaction-scoped handle this DAO writes against.
 *
 * ts-db 0.8.1 removed `DbAdapter.transaction` / `DbSyncTransaction`; the adapter still exposes the
 * underlying `bun:sqlite` client (`adapter.db.$client`), whose `transaction()` gives the SAME
 * synchronous bracket the removed facade provided. Synchronous matters twice over: the read-then-
 * write ladder is atomic by construction, and no other caller on this single connection can
 * interleave a write between BEGIN and COMMIT (a foreign write would otherwise be absorbed by the
 * bracket and rolled back with it).
 */
interface InboxTx {
    queryAll<T>(sql: string, ...params: unknown[]): T[];
    run(sql: string, ...params: unknown[]): void;
}

/** The bun:sqlite surface this DAO needs; absent on a driver without a synchronous connection. */
interface SyncClient {
    /** bun:sqlite returns a callable wrapper; the bracket opens when it is invoked. */
    transaction: <T>(fn: () => T) => () => T;
    prepare: (sql: string) => {
        all: (...params: unknown[]) => unknown[];
        run: (...params: unknown[]) => unknown;
    };
}

/** The synchronous client behind the adapter, or undefined when the driver has none. */
function syncClient(adapter: DbAdapter): SyncClient | undefined {
    const client = (adapter.db as unknown as { $client?: Partial<SyncClient> }).$client;
    return client?.transaction === undefined || client.prepare === undefined ? undefined : (client as SyncClient);
}

/** Statement cache: `prepare` per call dominated the guard write loops. */
const statements = new WeakMap<SyncClient, Map<string, ReturnType<SyncClient['prepare']>>>();

/** Construct the tx handle for one open transaction. */
function txHandle(client: SyncClient): InboxTx {
    let cache = statements.get(client);
    if (cache === undefined) {
        cache = new Map();
        statements.set(client, cache);
    }
    const statement = (sql: string): ReturnType<SyncClient['prepare']> => {
        let prepared = cache.get(sql);
        if (prepared === undefined) {
            prepared = client.prepare(sql);
            cache.set(sql, prepared);
        }
        return prepared;
    };
    return {
        queryAll: <T>(sql: string, ...params: unknown[]): T[] => (statement(sql).all(...params) as T[]) ?? [],
        run: (sql: string, ...params: unknown[]): void => {
            statement(sql).run(...params);
        },
    };
}

/**
 * The inbox plane's only DAO (G11 R2, ADR-143): guarded transitions, receipt reconciliation and
 * the joined request read, each writing its `system_events` row inside the same synchronous bracket.
 */
export class InboxDao extends BaseDao {
    constructor(adapter: DbAdapter) {
        super(adapter);
    }

    private async withTransaction<T>(fn: (tx: InboxTx) => T): Promise<T> {
        const client = syncClient(this.adapter);
        if (client === undefined) {
            throw new Error('Inbox mutations require the atomic synchronous transaction capability');
        }
        // One synchronous bracket: BEGIN … COMMIT never yields, so a concurrent write on this
        // connection cannot land inside it and be rolled back with it. bun:sqlite's `transaction()`
        // returns a callable wrapper — it only opens a bracket when that wrapper is invoked.
        const bracket = client.transaction(() => fn(txHandle(client)));
        return bracket();
    }

    /** Write the event rows for `changed` inside the open transaction. */
    private writeEvents(tx: InboxTx, toEvent: InboxEventFactory, changed: readonly InboxMessage[]): void {
        for (const row of changed) {
            const statement = systemEventInsertSql(toEvent(row));
            tx.run(statement.sql, ...statement.params);
        }
    }

    /**
     * Insert one message and its event atomically.
     *
     * A repeated `request_key` violates the partial unique index and throws — the service
     * turns that into a replay, so the constraint stays the arbiter of concurrent sends.
     */
    async insert(input: NewInboxMessage, toEvent: InboxEventFactory): Promise<InboxMessage> {
        return this.withTransaction((tx) => {
            const [row] = tx.queryAll<InboxRow>(
                `INSERT INTO inbox_messages (${COLUMNS})
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, 0, NULL, NULL, NULL, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
                 RETURNING ${COLUMNS}`,
                input.id,
                input.fromId,
                input.toId,
                input.body,
                input.kind,
                input.status,
                input.inReplyTo,
                input.threadId,
                input.requestKey,
                input.contextId ?? null,
                input.op ?? null,
                input.taskId,
                input.parentRunId,
                input.parentAssignmentId ?? null,
                input.wbs ?? null,
                input.createdAt,
                input.updatedAt,
                input.verifiedCallerId ?? null,
            );
            if (row === undefined) throw new Error(`inbox insert returned no row for ${input.id}`);
            const message = toMessage(row);
            this.writeEvents(tx, toEvent, [message]);
            return message;
        });
    }

    /** The stored row for an idempotency key, or null. */
    async findByRequestKey(requestKey: string): Promise<InboxMessage | null> {
        const [row] = await this.adapter.queryAll<InboxRow>(
            `SELECT ${COLUMNS} FROM inbox_messages WHERE request_key = ?1`,
            requestKey,
        );
        return row === undefined ? null : toMessage(row);
    }

    /** All origins must agree on a verified caller; unknown or mixed batches stay unattributed. */
    async verifiedCallerForMessages(messageIds: readonly string[]): Promise<string | null> {
        if (messageIds.length === 0) return null;
        const row = await this.adapter.queryFirst<{ callerId: string | null }>(
            `SELECT CASE WHEN COUNT(*) = json_array_length(?) AND COUNT(*) = COUNT(caller_id)
                         AND COUNT(DISTINCT caller_id) = 1 THEN MAX(caller_id) ELSE NULL END AS callerId
             FROM inbox_messages WHERE id IN (SELECT value FROM json_each(?))`,
            JSON.stringify(messageIds),
            JSON.stringify(messageIds),
        );
        return row?.callerId ?? null;
    }

    /** Older pull claims may lack a coordination receipt but still prohibit re-delivery. */
    async hasPullClaim(id: string): Promise<boolean> {
        const row = await this.adapter.queryFirst<{ task_id: string }>(
            'SELECT task_id FROM worker_pull_claims WHERE task_id = ? LIMIT 1',
            id,
        );
        return row !== undefined;
    }

    /** One message by id, or null. */
    async get(id: string): Promise<InboxMessage | null> {
        const [row] = await this.adapter.queryAll<InboxRow>(`SELECT ${COLUMNS} FROM inbox_messages WHERE id = ?1`, id);
        return row === undefined ? null : toMessage(row);
    }

    /**
     * Claim up to `limit` queued messages for one address: oldest first, `attempts`
     * incremented and the lease stamped on the claimed rows. Guarded on `status = 'queued'`,
     * so a second claim returns only what is still unclaimed.
     */
    async claim(
        member: string,
        limit: number,
        now: number,
        toEvent: InboxEventFactory,
        pull?: { projectPath: string; callerId: string; attemptToken: string; expiresAt: number },
        requestHint?: string,
    ): Promise<InboxMessage[]> {
        return this.withTransaction((tx) => {
            const rows = tx.queryAll<InboxRow & { claim_order: number }>(
                `UPDATE inbox_messages
                 SET status = 'claimed', claimed_at = ?2, attempts = attempts + 1, updated_at = ?2
                 WHERE id IN (
                     SELECT id FROM inbox_messages
                     WHERE to_id = ?1 AND status = 'queued'
                       ${pull === undefined ? '' : "AND kind = 'request' AND request_key IS NOT NULL"}
                       ${requestHint === undefined ? '' : 'AND id = ?4'}
                     ORDER BY created_at ASC, rowid ASC
                     LIMIT ?3
                 )
                 RETURNING ${COLUMNS}, rowid AS claim_order`,
                member,
                now,
                Math.max(0, limit),
                ...(requestHint === undefined ? [] : [requestHint]),
            );
            const changed = rows
                .sort((a, b) => a.created_at - b.created_at || a.claim_order - b.claim_order)
                .map(toMessage);
            this.writeEvents(tx, toEvent, changed);
            if (pull !== undefined) {
                for (const message of changed) {
                    const runId = `pull-${message.id}`;
                    tx.run(
                        `INSERT INTO worker_pull_claims
                         (project_path, task_id, member_id, owner_caller_id, attempt_token, attempts, state, outcome,
                          artifacts_json, message_json, expires_at, created_at, updated_at)
                         VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, NULL, ?, ?, ?, ?)`,
                        pull.projectPath,
                        message.id,
                        member,
                        pull.callerId,
                        pull.attemptToken,
                        message.attempts,
                        JSON.stringify({
                            id: message.id,
                            fromId: message.fromId,
                            body: message.body,
                            kind: message.kind,
                        }),
                        pull.expiresAt,
                        now,
                        now,
                    );
                    tx.run(
                        `INSERT INTO coordination_runs
                         (spec_id, agent_kind, process_id, run_id, generation, status, started_at, artifact_refs_json,
                          message_ids_json, task_id, parent_run_id, worker_caller_id, caller_id)
                         VALUES (?, 'pull', NULL, ?, ?, 'running', ?, '[]', ?, ?, ?, ?, ?)`,
                        member,
                        runId,
                        message.attempts,
                        new Date(now).toISOString(),
                        JSON.stringify([message.id]),
                        message.taskId,
                        message.parentRunId,
                        pull.callerId,
                        message.verifiedCallerId ?? null,
                    );
                }
            }
            return changed;
        });
    }

    /** Claim one queued message by id, with the same lease/event semantics as {@link claim}. */
    async claimById(id: string, now: number, toEvent: InboxEventFactory): Promise<InboxMessage | null> {
        return this.withTransaction((tx) => {
            const rows = tx.queryAll<InboxRow>(
                `UPDATE inbox_messages
                 SET status = 'claimed', claimed_at = ?2, attempts = attempts + 1, updated_at = ?2
                 WHERE id = ?1 AND status = 'queued'
                 RETURNING ${COLUMNS}`,
                id,
                now,
            );
            const claimed = rows[0];
            if (claimed === undefined) return null;
            const message = toMessage(claimed);
            this.writeEvents(tx, toEvent, [message]);
            return message;
        });
    }

    /**
     * Settle claimed messages as `delivered` or `failed`, matching status and claim generation:
     * a late settle after requeue or replacement changes nothing and emits nothing.
     * `delivered_at` is stamped only for a delivered row — a failure has no delivery time.
     */
    async settle(
        claims: readonly InboxClaim[],
        to: 'delivered' | 'failed',
        now: number,
        toEvent: InboxEventFactory,
        error: string | null = null,
        pull?: {
            projectPath: string;
            state: 'completed' | 'failed' | 'expired';
            outcome: string;
            artifactsJson: string | null;
        },
    ): Promise<InboxMessage[]> {
        if (claims.length === 0) return [];
        return this.withTransaction((tx) => {
            const rows = tx.queryAll<InboxRow>(
                `UPDATE inbox_messages
                 SET status = ?1, error = ?2,
                     delivered_at = CASE WHEN ?1 = 'delivered' THEN ?3 ELSE NULL END,
                     updated_at = ?3
                 WHERE (${claimPredicate(claims, 4)}) AND status = 'claimed'
                 RETURNING ${COLUMNS}`,
                to,
                error,
                now,
                ...claims.flatMap((claim) => [claim.id, claim.attempts]),
            );
            const changed = rows.map(toMessage);
            this.writeEvents(tx, toEvent, changed);
            if (pull !== undefined) {
                if (changed.length !== claims.length)
                    throw new Error('worker pull claim no longer owns inbox delivery');
                for (const message of changed) {
                    tx.run(
                        `UPDATE worker_pull_claims SET state = ?, outcome = ?, artifacts_json = ?, updated_at = ?
                         WHERE project_path = ? AND task_id = ? AND state = 'active' AND attempts = ?`,
                        pull.state,
                        pull.outcome,
                        pull.artifactsJson,
                        now,
                        pull.projectPath,
                        message.id,
                        message.attempts,
                    );
                    tx.run(
                        `UPDATE coordination_runs SET status = ?, outcome = ?, artifact_refs_json = ?, completed_at = ?
                         WHERE run_id = ? AND status = 'running'`,
                        to === 'delivered' ? 'exited' : 'errored',
                        to === 'delivered' ? 'run-exit-only' : 'errored',
                        pull.artifactsJson ?? '[]',
                        new Date(now).toISOString(),
                        `pull-${message.id}`,
                    );
                }
            }
            return changed;
        });
    }

    /** Release only this generation's claimed messages back to `queued`. */
    async release(claims: readonly InboxClaim[], now: number, toEvent: InboxEventFactory): Promise<InboxMessage[]> {
        if (claims.length === 0) return [];
        return this.withTransaction((tx) => {
            const rows = tx.queryAll<InboxRow>(
                `UPDATE inbox_messages
                 SET status = 'queued', claimed_at = NULL, updated_at = ?1
                 WHERE (${claimPredicate(claims, 2)}) AND status = 'claimed'
                 RETURNING ${COLUMNS}`,
                now,
                ...claims.flatMap((claim) => [claim.id, claim.attempts]),
            );
            const changed = rows.map(toMessage);
            this.writeEvents(tx, toEvent, changed);
            return changed;
        });
    }

    /**
     * Stamp `read_at` for the recipient. Only the first mark transitions (`read_at IS NULL`)
     * and writes an event; a repeat returns the stored stamp untouched.
     */
    async markRead(
        id: string,
        reader: string,
        now: number,
        toEvent: InboxEventFactory,
    ): Promise<InboxReadReceipt | null> {
        return this.withTransaction((tx) => {
            const [stamped] = tx.queryAll<InboxRow>(
                `UPDATE inbox_messages SET read_at = ?3, updated_at = ?3
                 WHERE id = ?1 AND to_id = ?2 AND read_at IS NULL
                 RETURNING ${COLUMNS}`,
                id,
                reader,
                now,
            );
            if (stamped !== undefined) {
                const message = toMessage(stamped);
                this.writeEvents(tx, toEvent, [message]);
                return { message, transitioned: true };
            }
            const [existing] = tx.queryAll<InboxRow>(
                `SELECT ${COLUMNS} FROM inbox_messages WHERE id = ?1 AND to_id = ?2`,
                id,
                reader,
            );
            return existing === undefined ? null : { message: toMessage(existing), transitioned: false };
        });
    }

    /**
     * Claimed rows whose lease expired, oldest claim first. The sweeper decides each row's
     * fate from its run receipt — this read never requeues anything by itself (0834 R2).
     */
    async listExpiredClaims(cutoff: number): Promise<InboxMessage[]> {
        const rows = await this.adapter.queryAll<InboxRow>(
            `SELECT ${COLUMNS} FROM inbox_messages
             WHERE status = 'claimed' AND claimed_at IS NOT NULL AND claimed_at < ?1
             ORDER BY claimed_at ASC, rowid ASC`,
            cutoff,
        );
        return rows.map(toMessage);
    }

    /**
     * One address's messages by direction, newest first, keyset-paged.
     *
     * `before` is the last row of the previous page: rows strictly older than
     * `(created_at, id)` are returned. A keyset page is stable under concurrent inserts, which an
     * offset is not. `limit + 1` rows are read so the caller knows whether a next page exists.
     */
    async list(
        member: string,
        direction: 'in' | 'out' | 'both',
        limit: number,
        before?: { createdAt: number; id: string },
    ): Promise<InboxMessage[]> {
        const scope =
            direction === 'in' ? 'to_id = ?1' : direction === 'out' ? 'from_id = ?1' : '(to_id = ?1 OR from_id = ?1)';
        const cursor = before === undefined ? '' : 'AND (created_at < ?3 OR (created_at = ?3 AND id < ?4))';
        const params: unknown[] = [member, Math.max(0, limit) + 1];
        if (before !== undefined) params.push(before.createdAt, before.id);
        const rows = await this.adapter.queryAll<InboxRow>(
            `SELECT ${COLUMNS} FROM inbox_messages
             WHERE ${scope} ${cursor}
             ORDER BY created_at DESC, id DESC
             LIMIT ?2`,
            ...params,
        );
        return rows.map(toMessage);
    }

    /**
     * Project-scoped traffic, oldest first, keyset-paged (A821 R2).
     *
     * One query across every address: `list` is per-member and newest-first, so a view needing the whole
     * project in time order could only get it by merging N pages. `after` is the last row of the previous
     * page and advances FORWARD in time (the inverse predicate of {@link list}). Every filter is a bound
     * parameter — never interpolated — and an absent filter is omitted from the WHERE entirely.
     */
    async timeline(
        filter: InboxTimelineFilter,
        limit: number,
        after?: { createdAt: number; id: string },
    ): Promise<InboxMessage[]> {
        const params: unknown[] = [];
        const conditions: string[] = [];
        if (filter.members !== undefined && filter.members.length > 0) {
            const start = params.length + 1;
            const direction = filter.direction ?? 'both';
            params.push(...filter.members);
            const list = placeholders(filter.members, start);
            // The `both` predicate names the member list twice, so the values are bound twice too.
            if (direction === 'both') params.push(...filter.members);
            conditions.push(
                direction === 'in'
                    ? `to_id IN (${list})`
                    : direction === 'out'
                      ? `from_id IN (${list})`
                      : `(from_id IN (${list}) OR to_id IN (${list}))`,
            );
        }
        if (filter.kind !== undefined) {
            params.push(filter.kind);
            conditions.push(`kind = ?${params.length}`);
        }
        if (filter.status !== undefined) {
            params.push(filter.status);
            conditions.push(`status = ?${params.length}`);
        }
        if (filter.threadId !== undefined) {
            const threadParam = params.length + 1;
            params.push(filter.threadId, filter.threadId);
            conditions.push(`(thread_id = ?${threadParam} OR context_id = ?${threadParam + 1})`);
        }
        if (filter.contextId !== undefined) {
            params.push(filter.contextId);
            conditions.push(`COALESCE(context_id, thread_id) = ?${params.length}`);
        }
        if (filter.since !== undefined) {
            params.push(filter.since);
            conditions.push(`created_at >= ?${params.length}`);
        }
        if (filter.until !== undefined) {
            params.push(filter.until);
            conditions.push(`created_at <= ?${params.length}`);
        }
        if (after !== undefined) {
            const start = params.length + 1;
            params.push(after.createdAt, after.id);
            conditions.push(`(created_at > ?${start} OR (created_at = ?${start} AND id > ?${start + 1}))`);
        }
        params.push(Math.max(0, limit) + 1);
        const where = conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`;
        const rows = await this.adapter.queryAll<InboxRow>(
            `SELECT ${COLUMNS} FROM inbox_messages
             ${where}
             ORDER BY created_at ASC, id ASC
             LIMIT ?${params.length}`,
            ...params,
        );
        return rows.map(toMessage);
    }

    /** Every row in one A2A context, including legacy rows whose context column was NULL. */
    async context(contextId: string, limit = 1_000): Promise<InboxMessage[]> {
        const rows = await this.adapter.queryAll<InboxRow>(
            `SELECT ${COLUMNS} FROM inbox_messages
             WHERE COALESCE(context_id, thread_id) = ?1
             ORDER BY created_at ASC, rowid ASC
             LIMIT ?2`,
            contextId,
            Math.max(1, limit),
        );
        return rows.map(toMessage);
    }

    /** Every message in one thread, oldest first — the root plus its replies. */
    async thread(threadId: string): Promise<InboxMessage[]> {
        const rows = await this.adapter.queryAll<InboxRow>(
            `SELECT ${COLUMNS} FROM inbox_messages
             WHERE thread_id = ?1 OR id = ?1
             ORDER BY created_at ASC, rowid ASC`,
            threadId,
        );
        return rows.map(toMessage);
    }

    /**
     * Request rows, each with its newest run receipt in one LEFT JOIN.
     * `toIds` scopes to the given addresses; `undefined` scans every address (the CLI
     * reconciler pass). The default feed includes only requests; an exact `messageId`
     * also serves chat delivery receipts without classifying chat as unresolved work.
     */
    async requests(toIds?: readonly string[], messageId?: string, since?: number): Promise<InboxRequestRow[]> {
        if (toIds !== undefined && toIds.length === 0) return [];
        const params: unknown[] = [];
        const conditions: string[] = [];
        if (messageId === undefined) conditions.push("m.kind = 'request'");
        else {
            params.push(messageId);
            conditions.push(`m.id = ?${params.length}`);
        }
        if (toIds !== undefined) {
            const start = params.length + 1;
            params.push(...toIds);
            conditions.push(`m.to_id IN (${placeholders(toIds, start)})`);
        }
        if (since !== undefined) {
            params.push(since);
            conditions.push(`m.updated_at >= ?${params.length}`);
        }
        const scope = conditions.join(' AND ');
        const rows = await this.adapter.queryAll<InboxRequestDbRow>(
            `SELECT ${COLUMNS.split(',')
                .map((column) => `m.${column.trim()}`)
                .join(', ')},
                    r.run_id AS run_id, r.status AS run_status, r.outcome AS run_outcome,
                    r.task_id AS run_task_id, r.remote_context_id AS run_context_id,
                    r.remote_task_id AS run_remote_task_id, r.artifact_refs_json AS run_artifact_refs_json
             FROM inbox_messages m
             LEFT JOIN coordination_runs r ON r.run_id = (
                 SELECT c.run_id FROM coordination_runs c, json_each(c.message_ids_json) j
                 WHERE j.value = m.id
                 ORDER BY c.started_at DESC
                 LIMIT 1
             )
             WHERE ${scope}
             ORDER BY m.created_at DESC, m.rowid DESC`,
            ...params,
        );
        return rows.map((row) => ({
            ...toMessage(row),
            runId: row.run_id ?? null,
            runStatus: row.run_status ?? null,
            runOutcome: row.run_outcome ?? null,
            runTaskId: row.run_task_id ?? null,
            runContextId: row.run_context_id ?? null,
            runRemoteTaskId: row.run_remote_task_id ?? null,
            runArtifactRefsJson: row.run_artifact_refs_json ?? null,
        }));
    }

    /**
     * Inbox rows that store a typed op envelope (E722 1690 read model): id, op, thread_id,
     * created_at only — the message body never leaves this DAO for the operation trace.
     */
    rowsWithOperation(): Promise<
        Array<{ id: string; op: string | null; thread_id: string | null; created_at: number | null }>
    > {
        return this.adapter.queryAll('SELECT id, op, thread_id, created_at FROM inbox_messages WHERE op IS NOT NULL');
    }

    /** Queued (undelivered) message count for one address. */
    async countQueued(member: string): Promise<number> {
        const [row] = await this.adapter.queryAll<{ n: number }>(
            `SELECT COUNT(*) AS n FROM inbox_messages WHERE to_id = ?1 AND status = 'queued'`,
            member,
        );
        return row?.n ?? 0;
    }

    /** Messages created in `[since, until)` (epoch ms) by current status. */
    async countByStatus(since: number, until: number): Promise<{ status: string; count: number }[]> {
        return this.adapter.queryAll<{ status: string; count: number }>(
            `SELECT status, COUNT(*) AS count FROM inbox_messages
             WHERE created_at >= ?1 AND created_at < ?2 GROUP BY status`,
            since,
            until,
        );
    }

    /** Every address that owns inbox rows, with its queued and unread counts (one grouped query). */
    async distinctRecipients(): Promise<InboxMemberCounts[]> {
        return this.adapter.queryAll<InboxMemberCounts>(
            `SELECT to_id AS id,
                    SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued,
                    SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END) AS unread
             FROM inbox_messages
             GROUP BY to_id
             ORDER BY to_id ASC`,
        );
    }

    /** Dispatch attempts for one task id, newest first — `task_id` is a column, never parsed. */
    async attemptsForTask(taskId: string): Promise<InboxTaskAttempts> {
        const rows = await this.adapter.queryAll<InboxRow>(
            `SELECT ${COLUMNS} FROM inbox_messages
             WHERE task_id = ?1
             ORDER BY created_at DESC, rowid DESC`,
            taskId,
        );
        return { count: rows.length, latest: rows[0] === undefined ? null : toMessage(rows[0]) };
    }

    /** Every dispatch attempt row for one task id, newest first. */
    async listByTask(taskId: string): Promise<InboxMessage[]> {
        const rows = await this.adapter.queryAll<InboxRow>(
            `SELECT ${COLUMNS} FROM inbox_messages
             WHERE task_id = ?1
             ORDER BY created_at DESC, rowid DESC`,
            taskId,
        );
        return rows.map(toMessage);
    }
}

/** `?start, ?start+1, …` for `values.length` bind positions. */
function placeholders(values: readonly unknown[], start: number): string {
    return values.map((_, index) => `?${start + index}`).join(', ');
}

/** Bind both identity and generation for every claim mutation. */
function claimPredicate(claims: readonly InboxClaim[], start: number): string {
    return claims
        .map((_, index) => `(id = ?${start + index * 2} AND attempts = ?${start + index * 2 + 1})`)
        .join(' OR ');
}
