import type { IntegrationsOutboundMember, IntegrationsStatus, IntegrationsUsage } from '@gobing-ai/spur-contracts';
import { useState } from 'react';
import { withBase } from '../../components/base-path';
import { Badge, Button, Card, CardBody } from '../../components/module-kit';
import { a2aExamples, type InboxRequestRow, type ProtocolEventRow, requestState } from '../../lib/integration-helpers';
import { fetchWithTimeout } from '../../lib/rpc-client';
import { A2aActivity } from '../observability/A2aActivity';
import { IntegrationDetails } from './IntegrationDetails';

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

            <A2aActivity requests={requests} events={events} usage={usage} />
        </IntegrationDetails>
    );
}
