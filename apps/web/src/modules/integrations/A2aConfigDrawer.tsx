import type { IntegrationsOutboundMember, IntegrationsStatus, IntegrationsUsage } from '@gobing-ai/spur-contracts';
import { useState } from 'react';
import { withBase } from '../../components/base-path';
import { Badge, Button, Card, CardBody } from '../../components/module-kit';
import { fetchWithTimeout } from '../../lib/rpc-client';
import {
    a2aExamples,
    type InboxRequestRow,
    inboxLink,
    type ProtocolEventRow,
    requestState,
    sortRowsBy,
    systemEventLink,
    type TableSort,
    toggleTableSort,
    traceLink,
} from './helpers';
import { IntegrationDetails } from './IntegrationDetails';
import { type SortableColumn, SortableTableHead } from './SortableTableHead';

type A2aIntakeColumn = 'member' | 'received' | 'replayed' | 'conflict' | 'cancelled';
const A2A_INTAKE_COLUMNS: ReadonlyArray<SortableColumn<A2aIntakeColumn>> = [
    { key: 'member', label: 'Member' },
    { key: 'received', label: 'Received', align: 'right' },
    { key: 'replayed', label: 'Replayed', align: 'right' },
    { key: 'conflict', label: 'Conflict', align: 'right' },
    { key: 'cancelled', label: 'Cancelled', align: 'right' },
];

type A2aTaskColumn = 'messageId' | 'requestKey' | 'runState' | 'runId';
const A2A_TASK_COLUMNS: ReadonlyArray<SortableColumn<A2aTaskColumn>> = [
    { key: 'messageId', label: 'Message' },
    { key: 'requestKey', label: 'Request key' },
    { key: 'runState', label: 'Run state' },
    { key: 'runId', label: 'Run' },
];

/** The inspector's one-shot state: nothing fetched yet, in flight, the JSON text, or the failure. */
type CardState =
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'ready'; json: string }
    | { status: 'error'; error: string };

/**
 * The public Agent Card JSON, fetched only when the operator asks for it (1440 R1). The read is
 * unauthenticated — the card is the one public A2A route — and an error stays inside the inspector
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
                    ((url: string) => fetchWithTimeout(new Request(url, { credentials: 'omit', redirect: 'error' })));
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
function OutboundMember({ member, rows }: { member: IntegrationsOutboundMember; rows: InboxRequestRow[] }) {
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
            {rows.length === 0 ? (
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

/** Member configuration, card inspection, usage, and receipt details. */
export function A2aConfigDrawer({
    status,
    requests,
    receipts,
    events,
    usage,
    fetchCard,
    inline = false,
}: {
    status: IntegrationsStatus;
    requests: InboxRequestRow[];
    receipts: Array<{ member: string; rows: InboxRequestRow[] }>;
    events: ProtocolEventRow[];
    usage: IntegrationsUsage | null;
    fetchCard?: (url: string) => Promise<Response>;
    inline?: boolean;
}) {
    const [intakeSort, setIntakeSort] = useState<TableSort<A2aIntakeColumn> | null>(null);
    const [taskSort, setTaskSort] = useState<TableSort<A2aTaskColumn> | null>(null);
    const members = sortRowsBy(
        usage?.a2a ?? [],
        intakeSort,
        (member, column) => {
            switch (column) {
                case 'member':
                    return member.member;
                case 'received':
                    return member.received;
                case 'replayed':
                    return member.replayed;
                case 'conflict':
                    return member.conflict;
                case 'cancelled':
                    return member.cancelled;
            }
        },
        (member) => member.member,
    );
    const sortedRequests = sortRowsBy(
        requests,
        taskSort,
        (request, column) => {
            switch (column) {
                case 'messageId':
                    return request.messageId;
                case 'requestKey':
                    return request.requestKey;
                case 'runState':
                    return requestState(request);
                case 'runId':
                    return request.runId;
            }
        },
        (request) => request.messageId,
    );
    // Only this surface's refusals: an mcp denial is the MCP tab's to explain (1439 R1).
    const denials = (usage?.authDenied ?? []).filter((entry) => entry.surface === 'a2a');
    return (
        <IntegrationDetails title="A2A configuration" inline={inline}>
            <Card>
                <CardBody>
                    <h3 className="text-sm font-semibold mb-2">Members</h3>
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
                                                    <pre
                                                        className="mt-2 overflow-auto rounded bg-base-200 p-2 text-xs"
                                                        data-testid={`integrations-a2a-examples-${member.member}`}
                                                    >
                                                        {[
                                                            a2aExamples(member.cardUrl, status.a2a.auth.envName).card,
                                                            a2aExamples(member.cardUrl, status.a2a.auth.envName).send,
                                                        ].join('\n')}
                                                    </pre>
                                                </>
                                            ) : (
                                                <div className="mt-1 flex flex-wrap items-center gap-2">
                                                    <code className="block break-all font-mono text-xs text-base-content/60">
                                                        {member.cardUrl}
                                                    </code>
                                                    <span className="text-xs text-base-content/50">
                                                        (A2A listener off)
                                                    </span>
                                                </div>
                                            )}
                                        </>
                                    ) : (
                                        <OutboundMember
                                            member={member}
                                            rows={receipts.find((entry) => entry.member === member.member)?.rows ?? []}
                                        />
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </CardBody>
            </Card>

            <Card>
                <CardBody>
                    <h3 className="text-sm font-semibold mb-2">Intake</h3>
                    {members.length === 0 ? (
                        <p className="text-sm text-base-content/70" data-testid="integrations-a2a-usage-members-empty">
                            No A2A intake in this window.
                        </p>
                    ) : (
                        <div className="min-h-0 max-h-[70vh] flex-1 overflow-auto">
                            <table className="table table-sm w-full" data-testid="integrations-a2a-usage-members">
                                <SortableTableHead
                                    columns={A2A_INTAKE_COLUMNS}
                                    sort={intakeSort}
                                    onSort={(column) => setIntakeSort((prev) => toggleTableSort(prev, column))}
                                />
                                <tbody>
                                    {members.map((member) => (
                                        <tr key={member.member} className="hover:bg-base-200/70">
                                            <td className="font-mono text-xs">{member.member}</td>
                                            <td className="text-right font-mono tabular-nums">{member.received}</td>
                                            <td className="text-right font-mono tabular-nums">{member.replayed}</td>
                                            <td className="text-right font-mono tabular-nums">{member.conflict}</td>
                                            <td className="text-right font-mono tabular-nums">{member.cancelled}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </CardBody>
            </Card>

            <Card>
                <CardBody>
                    <h3 className="text-sm font-semibold mb-2">Auth refusals</h3>
                    {denials.length === 0 ? (
                        <p className="text-sm text-base-content/70" data-testid="integrations-a2a-usage-denials-empty">
                            No refused A2A credentials in this window.
                        </p>
                    ) : (
                        <ul className="text-xs flex flex-col gap-1" data-testid="integrations-a2a-usage-denials">
                            {denials.map((denial) => (
                                <li key={denial.reason}>
                                    <span className="font-mono">{denial.reason}</span> · {denial.count}×
                                </li>
                            ))}
                        </ul>
                    )}
                </CardBody>
            </Card>

            <Card>
                <CardBody>
                    <h3 className="text-sm font-semibold mb-2">A2A tasks</h3>
                    {requests.length === 0 ? (
                        <p className="text-sm text-base-content/70">No A2A tasks yet.</p>
                    ) : (
                        <div className="min-h-0 max-h-[70vh] flex-1 overflow-auto">
                            <table className="table table-sm w-full" data-testid="integrations-a2a-tasks">
                                <SortableTableHead
                                    columns={A2A_TASK_COLUMNS}
                                    sort={taskSort}
                                    onSort={(column) => setTaskSort((prev) => toggleTableSort(prev, column))}
                                />
                                <tbody>
                                    {sortedRequests.map((request) => {
                                        const link = traceLink(request.runId);
                                        return (
                                            <tr key={request.messageId} className="hover:bg-base-200/70">
                                                <td className="font-mono text-xs">
                                                    <a className="link" href={inboxLink()}>
                                                        {request.messageId}
                                                    </a>
                                                </td>
                                                <td className="font-mono text-xs">{request.requestKey ?? '—'}</td>
                                                <td>{requestState(request)}</td>
                                                <td className="font-mono text-xs">
                                                    {link === null ? (
                                                        (request.runId ?? '—')
                                                    ) : (
                                                        <a
                                                            className="link"
                                                            href={link}
                                                            data-testid={`integrations-a2a-run-${request.messageId}`}
                                                        >
                                                            {request.runId}
                                                        </a>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </CardBody>
            </Card>

            <Card>
                <CardBody>
                    <h3 className="text-sm font-semibold mb-2">Recent events</h3>
                    {events.length === 0 ? (
                        <p className="text-sm text-base-content/70">No A2A or auth events in this window.</p>
                    ) : (
                        <ul className="flex flex-col gap-1 text-xs" data-testid="integrations-a2a-events">
                            {events.map((event) => (
                                <li key={event.id}>
                                    <a
                                        className="link font-mono"
                                        href={systemEventLink(event.eventName, event.runId ?? null)}
                                    >
                                        {event.eventName}
                                    </a>
                                    <span className="ml-2 text-base-content/60">{event.occurredAt}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </CardBody>
            </Card>
        </IntegrationDetails>
    );
}
