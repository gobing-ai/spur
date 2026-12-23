import type { IntegrationsUsage } from '@gobing-ai/spur-contracts';
import { useState } from 'react';
import { Card, CardBody } from '../../components/module-kit';
import {
    type InboxRequestRow,
    inboxLink,
    type ProtocolEventRow,
    requestState,
    sortRowsBy,
    systemEventLink,
    type TableSort,
    toggleTableSort,
    traceLink,
} from '../../lib/integration-helpers';
import { type SortableColumn, SortableTableHead } from '../../lib/SortableTableHead';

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

export function A2aActivity({
    requests,
    events,
    usage,
}: {
    requests: InboxRequestRow[];
    events: ProtocolEventRow[];
    usage: IntegrationsUsage | null;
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
        <>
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
        </>
    );
}
