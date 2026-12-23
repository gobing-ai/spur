import type { IntegrationsStatus, IntegrationsUsage } from '@gobing-ai/spur-contracts';
import { useMemo } from 'react';
import type { InboxRequestRow, ProtocolEventRow, UsageWindow } from '../../lib/integration-helpers';
import { sinceForWindow } from '../../lib/integration-helpers';
import { A2aSequence, type SequenceClient } from '../observability/A2aSequence';
import { A2aConfigDrawer } from './A2aConfigDrawer';

/** The cooperation sequence leads the A2A view, with configuration available on demand. */
export function A2aTab({
    status,
    requests,
    receipts,
    events,
    usage,
    window,
    client,
    fetchCard,
}: {
    status: IntegrationsStatus;
    requests: InboxRequestRow[];
    receipts: Array<{ member: string; rows: InboxRequestRow[] }>;
    events: ProtocolEventRow[];
    usage: IntegrationsUsage | null;
    /** The module header's usage window: the sequence's lower time bound. */
    window: UsageWindow;
    /** The `inbox.timeline`/`inbox.requests` pair; defaults to the production client. */
    client?: SequenceClient;
    fetchCard?: (url: string) => Promise<Response>;
}) {
    const since = useMemo(() => sinceForWindow(window), [window]);
    const warning =
        status.a2a.enabled && !status.a2a.members.some((member) => member.direction === 'inbound') ? (
            <p className="text-sm text-warning" data-testid="integrations-a2a-no-inbound">
                The A2A listener is enabled but no member declares an inbound surface, so nothing can reach this
                project. Declare a fleet member with an executor, or turn the listener off.
            </p>
        ) : null;
    return (
        <div className="flex flex-col gap-4">
            <A2aSequence
                status={status}
                since={since}
                {...(client === undefined ? {} : { client })}
                {...(fetchCard === undefined ? {} : { fetchCard })}
                banner={warning}
                toolbarEnd={
                    <A2aConfigDrawer
                        inline
                        status={status}
                        requests={requests}
                        receipts={receipts}
                        events={events}
                        usage={usage}
                        {...(fetchCard === undefined ? {} : { fetchCard })}
                    />
                }
            />
        </div>
    );
}
