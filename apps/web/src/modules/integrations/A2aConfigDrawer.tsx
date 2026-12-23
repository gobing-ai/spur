import type { IntegrationsStatus, IntegrationsUsage } from '@gobing-ai/spur-contracts';
import { Card, CardBody } from '../../components/module-kit';
import type { InboxRequestRow, ProtocolEventRow } from '../../lib/integration-helpers';
import { A2aActivity } from '../observability/A2aActivity';
import { A2aMembers } from '../settings/A2aMembers';
import { IntegrationDetails } from './IntegrationDetails';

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
                    <A2aMembers status={status} receipts={receipts} fetchCard={fetchCard} />
                </CardBody>
            </Card>

            <A2aActivity requests={requests} events={events} usage={usage} />
        </IntegrationDetails>
    );
}
