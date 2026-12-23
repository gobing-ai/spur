import { integrationsStatusSchema, integrationsUsageSchema } from '@gobing-ai/spur-contracts';
import { type ReactNode, useEffect, useState } from 'react';
import { Diagnostic, Loading } from '../../components/module-kit';
import { a2aRequests, projectProtocolEvent } from '../../lib/integration-helpers';
import { api, apiFetchWithTimeout } from '../../lib/rpc-client';
import { A2aActivity } from './A2aActivity';
import { A2aSequence } from './A2aSequence';
import { eventsHistoryUrl } from './events-history';
import { McpActivity } from './McpActivity';

export async function readProtocolStatus() {
    return integrationsStatusSchema.parse(await api.integrations.status());
}

async function readUsage(since?: string) {
    return integrationsUsageSchema.parse(await api.integrations.usage(since ? { since } : {}));
}

async function readEvents(prefix: string, since?: string) {
    const response = await apiFetchWithTimeout(new Request(eventsHistoryUrl({ prefix, since, limit: 50 })));
    if (!response.ok) throw new Error(`Events history answered ${response.status}`);
    const body = (await response.json()) as { events: unknown[] };
    return body.events.flatMap((row) => {
        const event = projectProtocolEvent(row);
        return event ? [event] : [];
    });
}

export function useProtocolRead<T>(load: (since?: string) => Promise<T>, since?: string) {
    const [state, setState] = useState<{ data?: T; error?: string }>({});
    useEffect(() => {
        let cancelled = false;
        setState({});
        void load(since).then(
            (data) => {
                if (!cancelled) setState({ data });
            },
            (error) => {
                if (!cancelled) setState({ error: String(error) });
            },
        );
        return () => {
            cancelled = true;
        };
    }, [load, since]);
    return state;
}

function Collapsed({ title, children }: { title: string; children: ReactNode }) {
    const [opened, setOpened] = useState(false);
    return (
        <details
            className="rounded-xl border border-base-content/10 bg-base-200 p-4"
            onToggle={(event) => {
                if (!opened && event.currentTarget.open) setOpened(true);
            }}
        >
            <summary className="cursor-pointer text-sm font-semibold">{title}</summary>
            {opened && <div className="flex flex-col gap-3 mt-3">{children}</div>}
        </details>
    );
}

async function readMcpDiagnostics(since?: string) {
    const [status, usage, events] = await Promise.all([
        readProtocolStatus(),
        readUsage(since),
        readEvents('mcp', since),
    ]);
    return { status, usage, events };
}

function McpDiagnosticsBody({ since }: { since?: string }) {
    const { data, error } = useProtocolRead(readMcpDiagnostics, since);
    return error ? (
        <Diagnostic title="Failed to load MCP diagnostics" detail={error} hint="Reopen the MCP tab to retry." />
    ) : data ? (
        <McpActivity {...data} />
    ) : (
        <Loading aria-busy="true" aria-label="Loading MCP diagnostics" />
    );
}

export function McpDiagnostics({ since }: { since?: string }) {
    return (
        <Collapsed title="Diagnostics">
            <McpDiagnosticsBody since={since} />
        </Collapsed>
    );
}

export function CooperationSequence({ since }: { since?: string }) {
    const { data, error } = useProtocolRead(readProtocolStatus);
    return (
        <section className="flex flex-col gap-3 rounded-xl border border-base-content/10 bg-base-200 p-4">
            <h3 className="text-sm font-semibold">Cooperation sequence</h3>
            {error ? (
                <Diagnostic
                    title="Failed to load cooperation sequence"
                    detail={error}
                    hint="Reopen the A2A tab to retry."
                />
            ) : data ? (
                <A2aSequence
                    status={data}
                    since={since}
                    banner={
                        data.a2a.enabled && !data.a2a.members.some((member) => member.direction === 'inbound') ? (
                            <p className="text-sm text-warning">
                                The A2A listener is enabled but no member declares an inbound surface, so nothing can
                                reach this project. Declare a fleet member with an executor, or turn the listener off.
                            </p>
                        ) : null
                    }
                />
            ) : (
                <Loading aria-busy="true" aria-label="Loading cooperation sequence" />
            )}
        </section>
    );
}

async function readA2aDiagnostics(since?: string) {
    const [usage, a2a, auth, receipts] = await Promise.all([
        readUsage(since),
        readEvents('a2a', since),
        readEvents('auth', since),
        api.a2a.requests({ limit: 100, scope: 'all' }),
    ]);
    const requests = a2aRequests(receipts);
    // Receipts have no timestamp; match their ids against the bounded timeline.
    const pending = new Set(requests.map((row) => row.messageId));
    let cursor: string | null = null;
    while (since && pending.size) {
        const page = await api.a2a.timeline({
            kind: 'request',
            limit: 500,
            since: Date.parse(since),
            ...(cursor ? { cursor } : {}),
        });
        for (const message of page.messages) pending.delete(message.id);
        cursor = page.nextCursor;
        if (!cursor) break;
    }
    return {
        usage,
        events: [...a2a, ...auth].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
        requests: since ? requests.filter((row) => !pending.has(row.messageId)) : requests,
    };
}

function A2aDiagnosticsBody({ since }: { since?: string }) {
    const { data, error } = useProtocolRead(readA2aDiagnostics, since);
    return error ? (
        <Diagnostic title="Failed to load A2A diagnostics" detail={error} hint="Reopen the A2A tab to retry." />
    ) : data ? (
        <A2aActivity {...data} />
    ) : (
        <Loading aria-busy="true" aria-label="Loading A2A diagnostics" />
    );
}

export function A2aDiagnostics({ since }: { since?: string }) {
    return (
        <Collapsed title="Diagnostics">
            <A2aDiagnosticsBody since={since} />
        </Collapsed>
    );
}
