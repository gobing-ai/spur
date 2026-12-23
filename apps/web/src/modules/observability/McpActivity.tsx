import type { IntegrationsStatus, IntegrationsUsage } from '@gobing-ai/spur-contracts';
import { useState } from 'react';
import { Card, CardBody } from '../../components/module-kit';
import {
    clusterRange,
    type ProtocolEventRow,
    sortRowsBy,
    type TableSort,
    toggleTableSort,
} from '../../lib/integration-helpers';
import { type SortableColumn, SortableTableHead } from '../../lib/SortableTableHead';

type RecentCallColumn = 'tool' | 'duration' | 'outcome' | 'errorCode';
const RECENT_CALL_COLUMNS: ReadonlyArray<SortableColumn<RecentCallColumn>> = [
    { key: 'tool', label: 'Tool' },
    { key: 'duration', label: 'Duration', align: 'right' },
    { key: 'outcome', label: 'Outcome' },
    { key: 'errorCode', label: 'Error code' },
];

export function McpActivity({
    status,
    usage,
    events,
}: {
    status: IntegrationsStatus;
    usage: IntegrationsUsage | null;
    events: ProtocolEventRow[];
}) {
    const [recentCallSort, setRecentCallSort] = useState<TableSort<RecentCallColumn> | null>(null);
    const sortedRecentCalls = sortRowsBy(
        events,
        recentCallSort,
        (event, column) => {
            switch (column) {
                case 'tool':
                    return event.tool ?? event.eventName;
                case 'duration':
                    return event.durationMs ?? null;
                case 'outcome':
                    return event.outcome ?? null;
                case 'errorCode':
                    return event.errorCode ?? null;
            }
        },
        (event) => event.id,
    );

    const resourceUsage = usage?.resources ?? [];
    const clusters = usage?.failureClusters ?? [];
    return (
        <>
            <Card>
                <CardBody>
                    <h3 className="text-sm font-semibold mb-2">Resource templates</h3>
                    {status.mcp.resources.length === 0 ? (
                        <p className="text-sm text-base-content/70">No resource templates advertised.</p>
                    ) : (
                        <ul className="text-xs font-mono flex flex-col gap-1" data-testid="integrations-mcp-resources">
                            {status.mcp.resources.map((resource) => (
                                <li key={resource.uriTemplate}>
                                    {resource.uriTemplate}
                                    {resource.description === '' ? null : (
                                        <span className="ml-2 font-sans text-base-content/60">
                                            {resource.description}
                                        </span>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </CardBody>
            </Card>

            <Card>
                <CardBody>
                    <h3 className="text-sm font-semibold mb-2">Resource reads</h3>
                    {resourceUsage.length === 0 ? (
                        <p
                            className="text-sm text-base-content/70"
                            data-testid="integrations-mcp-usage-resources-empty"
                        >
                            No resource reads in this window.
                        </p>
                    ) : (
                        <ul className="text-xs flex flex-col gap-1" data-testid="integrations-mcp-usage-resources">
                            {resourceUsage.map((resource) => (
                                <li key={resource.uri} className="font-mono break-all">
                                    {resource.uri}
                                    <span className="ml-2 font-sans text-base-content/60">
                                        {resource.reads} reads · {resource.failures} failures
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </CardBody>
            </Card>

            <Card>
                <CardBody>
                    <h3 className="text-sm font-semibold mb-2">Repeated failures</h3>
                    {clusters.length === 0 ? (
                        <p className="text-sm text-base-content/70" data-testid="integrations-mcp-usage-clusters-empty">
                            No repeated failure pair in this window.
                        </p>
                    ) : (
                        <ul className="text-xs flex flex-col gap-1" data-testid="integrations-mcp-usage-clusters">
                            {clusters.map((cluster) => (
                                <li key={`${cluster.tool}:${cluster.errorCode}`}>
                                    <span className="font-mono">{cluster.tool}</span> ·{' '}
                                    <span className="font-mono">{cluster.errorCode}</span> · {cluster.count}× ·{' '}
                                    {clusterRange(cluster)}
                                </li>
                            ))}
                        </ul>
                    )}
                </CardBody>
            </Card>

            <Card>
                <CardBody>
                    <h3 className="text-sm font-semibold mb-2">Recent calls</h3>
                    {events.length === 0 ? (
                        <p className="text-sm text-base-content/70">No MCP calls in this window.</p>
                    ) : (
                        <div className="min-h-0 max-h-[70vh] flex-1 overflow-auto">
                            <table className="table table-sm w-full" data-testid="integrations-mcp-calls">
                                <SortableTableHead
                                    columns={RECENT_CALL_COLUMNS}
                                    sort={recentCallSort}
                                    onSort={(column) => setRecentCallSort((prev) => toggleTableSort(prev, column))}
                                />
                                <tbody>
                                    {sortedRecentCalls.map((event) => (
                                        <tr className="hover:bg-base-200/70" key={event.id}>
                                            <td className="font-mono text-xs">{event.tool ?? event.eventName}</td>
                                            <td className="text-right font-mono tabular-nums">
                                                {event.durationMs === null || event.durationMs === undefined
                                                    ? '—'
                                                    : `${event.durationMs}ms`}
                                            </td>
                                            <td>{event.outcome ?? '—'}</td>
                                            <td className="font-mono text-xs">{event.errorCode ?? '—'}</td>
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
                    <h3 className="text-sm font-semibold mb-2">Calls by actor</h3>
                    {usage?.byActor.length ? (
                        <ul className="text-xs flex flex-col gap-1">
                            {usage.byActor.map((actor) => (
                                <li key={actor.actor}>
                                    <span className="font-mono">{actor.actor}</span> · {actor.calls} calls ·{' '}
                                    {actor.failures} failures
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-sm text-base-content/70">No actor calls in this window.</p>
                    )}
                </CardBody>
            </Card>
        </>
    );
}
