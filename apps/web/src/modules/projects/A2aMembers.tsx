import type { IntegrationsOutboundMember, IntegrationsStatus } from '@gobing-ai/spur-contracts';
import { useEffect, useState } from 'react';
import { withBase } from '../../components/base-path';
import { Badge, Button } from '../../components/module-kit';
import { a2aExamples, type InboxRequestRow, outboundMembers, requestState } from '../../lib/integration-helpers';
import { type ApiClient, api, fetchWithTimeout } from '../../lib/rpc-client';

/** The inspector's one-shot state: nothing fetched yet, in flight, the JSON text, or the failure. */
type CardState =
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'ready'; json: string }
    | { status: 'error'; error: string };

/**
 * The public Agent Card JSON, fetched only when the operator asks for it (1440 R1). The card
 * is the one public A2A route of a local project; for an imported project the gateway wants the Board
 * session before it dials the peer, so the read is same-origin. An error stays inside the inspector
 * so a refused card never blanks the tab.
 */
function CardInspector({ member, fetchCard }: { member: string; fetchCard?: (url: string) => Promise<Response> }) {
    const [state, setState] = useState<CardState>({ status: 'idle' });
    const load = () => {
        setState({ status: 'loading' });
        void (async () => {
            try {
                const read =
                    fetchCard ??
                    ((url: string) =>
                        fetchWithTimeout(new Request(url, { credentials: 'same-origin', redirect: 'error' })));
                const res = await read(
                    withBase(`/a2a/members/${encodeURIComponent(member)}/.well-known/agent-card.json`),
                );
                if (!res.ok) throw new Error(`card fetch answered ${res.status}`);
                setState({ status: 'ready', json: JSON.stringify(await res.json(), null, 2) });
            } catch (error) {
                setState({ status: 'error', error: error instanceof Error ? error.message : String(error) });
            }
        })();
    };
    return (
        <div className="mt-2">
            <Button size="sm" variant="ghost" onClick={load} data-testid="integrations-a2a-card-load">
                {state.status === 'ready' ? 'Reload card JSON' : 'Card JSON'}
            </Button>
            {state.status === 'loading' ? <span className="ml-2 text-xs text-base-content/60">loading…</span> : null}
            {state.status === 'error' ? (
                <div className="mt-1 flex items-center gap-2" data-testid="integrations-a2a-card-error">
                    <span className="text-xs text-error">{state.error}</span>
                    <Button size="sm" variant="ghost" onClick={load}>
                        Retry
                    </Button>
                </div>
            ) : null}
            {state.status === 'ready' ? (
                <pre
                    className="mt-1 max-h-64 overflow-auto rounded bg-base-200 p-2 text-xs"
                    data-testid="integrations-a2a-card-json"
                >
                    {state.json}
                </pre>
            ) : null}
        </div>
    );
}

/** One receipt's remote refs, each rendered only when its own run persisted it (1440 R2). */
function RemoteRefs({ row }: { row: InboxRequestRow }) {
    const refs: Array<[string, string | null | undefined]> = [
        ['task', row.remoteTaskId],
        ['context', row.remoteContextId],
        ['branch', row.remoteBranch],
    ];
    const present = refs.filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '');
    if (present.length === 0) return <span className="text-base-content/50"> no remote refs</span>;
    return (
        <span className="text-base-content/60">
            {present.map(([label, value]) => (
                <span key={label} className="ml-2">
                    {label} <span className="font-mono">{value}</span>
                </span>
            ))}
        </span>
    );
}

/** The direction label every member row carries, so one list reads both ways (K44 1451). */
function DirectionBadge({ member, direction }: { member: string; direction: 'inbound' | 'outbound' }) {
    return (
        <Badge variant={direction === 'inbound' ? 'info' : 'neutral'} size="sm">
            <span data-testid={`integrations-a2a-direction-${member}`}>{direction}</span>
        </Badge>
    );
}

/** An outbound peer's row body: its target, credential state and its own receipts. */
function OutboundMember({
    member,
    rows,
    unavailable,
}: {
    member: IntegrationsOutboundMember;
    rows: InboxRequestRow[];
    unavailable?: boolean;
}) {
    return (
        <>
            <div className="flex items-center gap-2">
                <span className="font-semibold text-sm">{member.member}</span>
                <DirectionBadge member={member.member} direction="outbound" />
                <Badge variant="ghost" size="sm">
                    {member.kind}
                </Badge>
                <span className="font-mono text-xs break-all">{member.target}</span>
            </div>
            <div className="mt-1 text-xs" data-testid={`integrations-a2a-auth-${member.member}`}>
                {member.auth === undefined || member.auth.envName === '' ? (
                    <span className="text-base-content/60">no credential declared</span>
                ) : (
                    <>
                        <span className="font-mono">{member.auth.envName}</span>{' '}
                        <Badge variant={member.auth.tokenPresent ? 'success' : 'warning'} size="sm">
                            {member.auth.tokenPresent ? 'set' : 'unset'}
                        </Badge>
                    </>
                )}
            </div>
            {unavailable ? (
                <p role="status" className="text-xs text-base-content/60">
                    Receipts unavailable.
                </p>
            ) : rows.length === 0 ? (
                <p className="text-xs text-base-content/60">No receipts.</p>
            ) : (
                <ul className="mt-1 flex flex-col gap-1 text-xs">
                    {rows.map((row) => (
                        <li key={row.messageId} className="font-mono">
                            {row.messageId} · {requestState(row)}
                            <RemoteRefs row={row} />
                        </li>
                    ))}
                </ul>
            )}
        </>
    );
}

export function A2aMembers({
    status,
    receipts,
    fetchCard,
}: {
    status: IntegrationsStatus;
    receipts: Array<{ member: string; rows: InboxRequestRow[]; unavailable?: boolean }>;
    fetchCard?: (url: string) => Promise<Response>;
}) {
    return (
        <>
            {status.a2a.members.length === 0 ? (
                <p className="text-sm text-base-content/70">No members declare an A2A surface.</p>
            ) : (
                <ul className="grid gap-2 sm:grid-cols-2" data-testid="integrations-a2a-members">
                    {status.a2a.members.map((member) => (
                        <li
                            key={member.member}
                            className="rounded-md border border-base-content/10 p-3"
                            data-testid={`integrations-a2a-member-${member.member}`}
                        >
                            {member.direction === 'inbound' ? (
                                <>
                                    <div className="flex items-center gap-2">
                                        <span className="font-semibold text-sm">{member.member}</span>
                                        <DirectionBadge member={member.member} direction="inbound" />
                                        <Badge variant="ghost" size="sm">
                                            {member.role ?? 'general'}
                                        </Badge>
                                        <Badge variant={member.writeFenced ? 'success' : 'ghost'} size="sm">
                                            {member.writeFenced ? 'write-fenced' : 'read-only'}
                                        </Badge>
                                    </div>
                                    {status.a2a.enabled ? (
                                        <>
                                            <a
                                                className="mt-1 block break-all font-mono text-xs link"
                                                href={member.cardUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                            >
                                                {member.cardUrl}
                                            </a>
                                            <CardInspector member={member.member} fetchCard={fetchCard} />
                                            <details className="mt-2">
                                                <summary className="cursor-pointer text-xs">Request examples</summary>
                                                <pre
                                                    className="mt-2 overflow-auto rounded bg-base-200 p-2 text-xs"
                                                    data-testid={`integrations-a2a-examples-${member.member}`}
                                                >
                                                    {[
                                                        a2aExamples(member.cardUrl, status.a2a.auth.envName).card,
                                                        a2aExamples(member.cardUrl, status.a2a.auth.envName).send,
                                                    ].join('\n')}
                                                </pre>
                                            </details>
                                        </>
                                    ) : (
                                        <div className="mt-1 flex flex-wrap items-center gap-2">
                                            <code className="block break-all font-mono text-xs text-base-content/60">
                                                {member.cardUrl}
                                            </code>
                                            <span className="text-xs text-base-content/50">(A2A listener off)</span>
                                        </div>
                                    )}
                                </>
                            ) : (
                                <OutboundMember
                                    member={member}
                                    rows={receipts.find((entry) => entry.member === member.member)?.rows ?? []}
                                    unavailable={receipts.find((entry) => entry.member === member.member)?.unavailable}
                                />
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </>
    );
}

export async function loadMemberReceipts(
    client: ApiClient,
    status: IntegrationsStatus,
    requestRows: InboxRequestRow[],
) {
    // One receipt page serves both the A2A task list and the per-member outbound receipts: the
    // receipt row IS the request row, so no second read and no N+1 per message.
    const receiptById = new Map(requestRows.map((row) => [row.messageId, row]));
    return Promise.all(
        outboundMembers(status).map(async (member) => {
            try {
                const page = await client.a2a.threads.list({ member: member.member, direction: 'in', limit: 20 });
                // Only request rows are outbound traffic; plain chat is not a receipt.
                return {
                    member: member.member,
                    rows: page.messages
                        .filter((message) => message.kind === 'request')
                        .map((message) => receiptById.get(message.id) ?? deliveryRow(message)),
                };
            } catch {
                // One unreadable outbound member must not blank the whole tab.
                return { member: member.member, rows: [], unavailable: true };
            }
        }),
    );
}

/** A request message's delivery state, for the window before its receipt row exists. */
function deliveryRow(message: {
    id: string;
    requestKey: string | null;
    status: string;
    taskId: string | null;
}): InboxRequestRow {
    return {
        messageId: message.id,
        requestKey: message.requestKey,
        status: message.status,
        runId: null,
        taskId: message.taskId,
        outcome: null,
    };
}

export function A2aMembersSection() {
    const [data, setData] = useState<{
        status: IntegrationsStatus;
        receipts: Awaited<ReturnType<typeof loadMemberReceipts>>;
    } | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let cancelled = false;
        void (async () => {
            try {
                const status = await api.integrations.status();
                const requests =
                    outboundMembers(status).length > 0 ? await api.a2a.requests({ limit: 100, scope: 'all' }) : [];
                const receipts = await loadMemberReceipts(api, status, requests);
                if (!cancelled) setData({ status, receipts });
            } catch {
                if (!cancelled) setFailed(true);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);
    return (
        <section className="space-y-3" data-a2a-members-section>
            <h2 className="text-sm font-semibold">A2A Members</h2>
            {failed ? (
                <p role="alert">A2A members unavailable</p>
            ) : data === null ? (
                <p>Loading A2A members…</p>
            ) : (
                <A2aMembers status={data.status} receipts={data.receipts} />
            )}
        </section>
    );
}
