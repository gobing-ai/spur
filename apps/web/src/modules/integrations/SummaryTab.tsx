import type { IntegrationsStatus, IntegrationsUsage } from '@gobing-ai/spur-contracts';
import { type ReactNode, useState } from 'react';
import { Badge, Card, CardBody, Diagnostic } from '../../components/module-kit';
import {
    clusterRange,
    filterSummaryRows,
    formatLatencyMs,
    formatWhen,
    gatewayWithoutProjectMcp,
    outboundMembers,
    type ProtocolEventRow,
    parseTimestampMs,
    type SortValue,
    sortRowsBy,
    stateTone,
    surfaceState,
    type TableSort,
    toggleTableSort,
    unmeasuredLabel,
} from '../../lib/integration-helpers';
import { type SortableColumn, SortableTableHead } from '../../lib/SortableTableHead';
import { IntegrationDetails } from './IntegrationDetails';

/**
 * Integrations › Summary (task 1424 R3).
 *
 * One row per surface — MCP at the project endpoint and at the gateway root, A2A received and sent
 * (one config per protocol, K44) — with the state chip, the endpoint, the auth variable NAME and the
 * window's activity. The gateway strip renders only
 * when the project is served under a gateway, and says so when its counters are unreadable.
 */

/** One Summary row. */
export interface SummaryRow {
    /** Stable id the E2E asserts on (`integrations-row-<surface>`). */
    surface: 'project-mcp' | 'gateway-mcp' | 'a2a-inbound' | 'a2a-outbound';
    label: string;
    state: ReturnType<typeof surfaceState>;
    endpoint: string;
    envName: string;
    calls: number | null;
    errorRate: number | null;
    lastCall: string | null;
    authDenials: number | null;
}

/** Sum the MCP tool statistics. */
function mcpTotals(usage: IntegrationsUsage | null): { calls: number; errors: number } {
    const totals = (usage?.tools ?? []).reduce(
        (sum, tool) => ({ calls: sum.calls + tool.calls, errors: sum.errors + tool.failures }),
        { calls: 0, errors: 0 },
    );
    return totals;
}

/** The A2A intake totals: received + replayed + conflict are all deliveries; conflicts are errors. */
function a2aTotals(usage: IntegrationsUsage | null): { calls: number; errors: number } {
    return (usage?.a2a ?? []).reduce(
        (sum, member) => ({
            calls: sum.calls + member.received + member.replayed + member.conflict,
            errors: sum.errors + member.conflict,
        }),
        { calls: 0, errors: 0 },
    );
}

/** Auth denials for one surface in the window. */
function denialsFor(usage: IntegrationsUsage | null, surface: string): number {
    return (usage?.authDenied ?? [])
        .filter((entry) => entry.surface === surface)
        .reduce((sum, entry) => sum + entry.count, 0);
}

/** Build the four rows from the status, the usage window and the newest event rows. */
export function summaryRows(
    status: IntegrationsStatus,
    usage: IntegrationsUsage | null,
    mcpEvents: ProtocolEventRow[],
    a2aEvents: ProtocolEventRow[],
): SummaryRow[] {
    const mcp = mcpTotals(usage);
    const a2a = a2aTotals(usage);
    const outbound = outboundMembers(status);
    const gateway = status.gateway.served ? status.gateway : null;
    const gatewayActivity = usage?.gatewayMcpActivity;
    const outboundActivity = usage?.outboundActivity;
    // Error rate is failures over total attempts, so a tool with 3 successes and 1 failure reads 25%.
    const rate = (errors: number, calls: number): number | null =>
        calls + errors === 0 ? null : errors / (calls + errors);
    return [
        {
            surface: 'project-mcp',
            label: 'MCP · project endpoint',
            state: surfaceState(status.mcp),
            endpoint: status.mcp.url ?? status.mcp.path,
            envName: status.mcp.auth.envName,
            calls: mcp.calls,
            errorRate: rate(mcp.errors, mcp.calls),
            lastCall: mcpEvents[0]?.occurredAt ?? null,
            authDenials: denialsFor(usage, 'mcp'),
        },
        {
            surface: 'gateway-mcp',
            label: 'MCP · gateway root',
            state: gateway?.mcp === undefined ? 'off' : surfaceState(gateway.mcp),
            endpoint: gateway === null ? 'not served under a gateway' : gateway.rootMcpUrl,
            envName: gateway?.mcp?.auth.envName ?? '',
            calls: gatewayActivity?.calls ?? null,
            errorRate: gatewayActivity?.calls ? gatewayActivity.failures / gatewayActivity.calls : null,
            lastCall: gatewayActivity?.lastCall ?? null,
            authDenials: gatewayActivity?.authDenials ?? null,
        },
        {
            surface: 'a2a-inbound',
            label: 'A2A · received',
            state: surfaceState(status.a2a),
            endpoint: status.a2a.url ?? status.a2a.basePath,
            envName: status.a2a.auth.envName,
            calls: a2a.calls,
            errorRate: a2a.calls === 0 ? null : a2a.errors / a2a.calls,
            lastCall: a2aEvents.find((event) => event.eventName === 'a2a.message.received')?.occurredAt ?? null,
            authDenials: denialsFor(usage, 'a2a'),
        },
        {
            surface: 'a2a-outbound',
            label: 'A2A · sent',
            state: outbound.length === 0 ? 'off' : 'on',
            endpoint: outbound.map((member) => member.target).join(', '),
            envName: '',
            calls: outboundActivity?.calls ?? null,
            errorRate: outboundActivity?.calls ? outboundActivity.failures / outboundActivity.calls : null,
            lastCall: outboundActivity?.lastCall ?? null,
            authDenials: outboundActivity?.authDenials ?? null,
        },
    ];
}

/** The chip class for one row's state — the error tone is the token-unset case only. */
function chipClass(state: SummaryRow['state']): string {
    const tone = stateTone(state);
    if (tone === 'error') return 'badge-error';
    return tone === 'success' ? 'badge-success' : 'badge-ghost';
}

type SummarySortColumn = 'surface' | 'state' | 'endpoint' | 'auth' | 'calls' | 'errorRate' | 'lastCall' | 'authDenials';

const SUMMARY_COLUMNS: ReadonlyArray<SortableColumn<SummarySortColumn>> = [
    { key: 'surface', label: 'Surface' },
    { key: 'state', label: 'State' },
    { key: 'endpoint', label: 'Endpoint' },
    { key: 'auth', label: 'Auth' },
    { key: 'calls', label: 'Calls', align: 'right' },
    { key: 'errorRate', label: 'Error rate', align: 'right' },
    { key: 'lastCall', label: 'Last call' },
    { key: 'authDenials', label: 'Auth denials', align: 'right' },
];

type ToolLatencyColumn = 'tool' | 'calls' | 'failures' | 'p50' | 'p95' | 'measured';
const TOOL_LATENCY_COLUMNS: ReadonlyArray<SortableColumn<ToolLatencyColumn>> = [
    { key: 'tool', label: 'Tool' },
    { key: 'calls', label: 'Calls', align: 'right' },
    { key: 'failures', label: 'Failures', align: 'right' },
    { key: 'p50', label: 'P50', unit: '(ms)', align: 'right' },
    { key: 'p95', label: 'P95', unit: '(ms)', align: 'right' },
    { key: 'measured', label: 'Measured' },
];

type ResourceReadColumn = 'uri' | 'reads' | 'failures';
const RESOURCE_READ_COLUMNS: ReadonlyArray<SortableColumn<ResourceReadColumn>> = [
    { key: 'uri', label: 'Resource' },
    { key: 'reads', label: 'Reads', align: 'right' },
    { key: 'failures', label: 'Failures', align: 'right' },
];

type ActorColumn = 'actor' | 'calls' | 'failures';
const ACTOR_COLUMNS: ReadonlyArray<SortableColumn<ActorColumn>> = [
    { key: 'actor', label: 'Actor' },
    { key: 'calls', label: 'Calls', align: 'right' },
    { key: 'failures', label: 'Failures', align: 'right' },
];

type A2aIntakeColumn = 'member' | 'received' | 'replayed' | 'conflict' | 'cancelled';
const A2A_INTAKE_COLUMNS: ReadonlyArray<SortableColumn<A2aIntakeColumn>> = [
    { key: 'member', label: 'Member' },
    { key: 'received', label: 'Received', align: 'right' },
    { key: 'replayed', label: 'Replayed', align: 'right' },
    { key: 'conflict', label: 'Conflict', align: 'right' },
    { key: 'cancelled', label: 'Cancelled', align: 'right' },
];

type AuthDenialColumn = 'surface' | 'reason' | 'count';
const AUTH_DENIAL_COLUMNS: ReadonlyArray<SortableColumn<AuthDenialColumn>> = [
    { key: 'surface', label: 'Surface' },
    { key: 'reason', label: 'Reason' },
    { key: 'count', label: 'Count', align: 'right' },
];

type ClusterColumn = 'tool' | 'errorCode' | 'count' | 'window';
const CLUSTER_COLUMNS: ReadonlyArray<SortableColumn<ClusterColumn>> = [
    { key: 'tool', label: 'Tool' },
    { key: 'errorCode', label: 'Error code' },
    { key: 'count', label: 'Count', align: 'right' },
    { key: 'window', label: 'Window' },
];

/** One usage slice: a titled sortable table, or its empty state when the window holds no rows. */
function SortableSlice<T, K extends string>({
    title,
    testId,
    rows,
    empty,
    columns,
    getValue,
    tieBreaker,
    rowKey,
    rowTestId,
    renderRow,
}: {
    title: string;
    testId: string;
    rows: readonly T[];
    empty: string;
    columns: readonly SortableColumn<K>[];
    getValue: (row: T, column: K) => SortValue;
    tieBreaker: (row: T) => string;
    rowKey: (row: T) => string;
    rowTestId?: (row: T) => string;
    renderRow: (row: T) => ReactNode;
}) {
    const [sort, setSort] = useState<TableSort<K> | null>(null);
    const sorted = sortRowsBy(rows, sort, getValue, tieBreaker);
    return (
        <Card>
            <CardBody>
                <h3 className="text-sm font-semibold mb-2">{title}</h3>
                {sorted.length === 0 ? (
                    <p className="text-sm text-base-content/70" data-testid={`${testId}-empty`}>
                        {empty}
                    </p>
                ) : (
                    <div className="min-h-0 max-h-[70vh] flex-1 overflow-auto">
                        <table className="table table-sm w-full" data-testid={testId}>
                            <SortableTableHead
                                columns={columns}
                                sort={sort}
                                onSort={(column) => setSort((prev) => toggleTableSort(prev, column))}
                            />
                            <tbody>
                                {sorted.map((row) => (
                                    <tr
                                        key={rowKey(row)}
                                        className="hover:bg-base-200/70"
                                        data-testid={rowTestId?.(row)}
                                    >
                                        {renderRow(row)}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </CardBody>
        </Card>
    );
}

/** Render the Summary tab. */
export function SummaryTab({
    status,
    usage,
    mcpEvents,
    a2aEvents,
}: {
    status: IntegrationsStatus;
    usage: IntegrationsUsage | null;
    mcpEvents: ProtocolEventRow[];
    a2aEvents: ProtocolEventRow[];
}) {
    const [query, setQuery] = useState('');
    const [summarySort, setSummarySort] = useState<TableSort<SummarySortColumn> | null>(null);
    const allRows = summaryRows(status, usage, mcpEvents, a2aEvents);
    const activeCount = allRows.filter((row) => row.state !== 'off').length;
    const rows = sortRowsBy(
        filterSummaryRows(allRows, query),
        summarySort,
        (row, column) => {
            switch (column) {
                case 'surface':
                    return row.label;
                case 'state':
                    return row.state;
                case 'endpoint':
                    return row.endpoint;
                case 'auth':
                    return row.envName;
                case 'calls':
                    return row.calls;
                case 'errorRate':
                    return row.errorRate;
                case 'lastCall':
                    return parseTimestampMs(row.lastCall);
                case 'authDenials':
                    return row.authDenials;
            }
        },
        (row) => row.surface,
    );
    const tools = usage?.tools ?? [];
    const resources = usage?.resources ?? [];
    const actors = usage?.byActor ?? [];
    const members = usage?.a2a ?? [];
    const denials = usage?.authDenied ?? [];
    const clusters = usage?.failureClusters ?? [];
    return (
        <div className="flex flex-col gap-4">
            <IntegrationDetails
                title="Summary details"
                leading={
                    <div className="flex items-center gap-2">
                        <h2 className="text-sm font-semibold">Surfaces</h2>
                        <Badge variant="ghost" size="sm" data-testid="integrations-summary-count">
                            {activeCount} / {allRows.length} on
                        </Badge>
                    </div>
                }
                controls={
                    <input
                        type="search"
                        className="input input-sm w-48 sm:w-64"
                        placeholder="Filter surfaces"
                        aria-label="Filter surfaces"
                        data-testid="integrations-summary-filter"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                    />
                }
            >
                <SortableSlice
                    title="Tool latency"
                    testId="integrations-usage-tools"
                    rows={tools}
                    empty="No MCP tool calls in this window."
                    columns={TOOL_LATENCY_COLUMNS}
                    rowKey={(tool) => tool.tool}
                    rowTestId={(tool) => `integrations-usage-tool-${tool.tool}`}
                    tieBreaker={(tool) => tool.tool}
                    getValue={(tool, column) => {
                        switch (column) {
                            case 'tool':
                                return tool.tool;
                            case 'calls':
                                return tool.calls;
                            case 'failures':
                                return tool.failures;
                            case 'p50':
                                return tool.p50Ms;
                            case 'p95':
                                return tool.p95Ms;
                            case 'measured':
                                return tool.durationUnmeasured;
                        }
                    }}
                    renderRow={(tool) => (
                        <>
                            <td className="font-mono text-xs">{tool.tool}</td>
                            <td className="text-right font-mono tabular-nums">{tool.calls}</td>
                            <td className="text-right font-mono tabular-nums">{tool.failures}</td>
                            <td className="text-right font-mono tabular-nums">{formatLatencyMs(tool.p50Ms)}</td>
                            <td className="text-right font-mono tabular-nums">{formatLatencyMs(tool.p95Ms)}</td>
                            <td className="text-xs">{unmeasuredLabel(tool.durationUnmeasured)}</td>
                        </>
                    )}
                />

                <SortableSlice
                    title="Resource reads"
                    testId="integrations-usage-resources"
                    rows={resources}
                    empty="No resource reads in this window."
                    columns={RESOURCE_READ_COLUMNS}
                    rowKey={(resource) => resource.uri}
                    tieBreaker={(resource) => resource.uri}
                    getValue={(resource, column) => {
                        switch (column) {
                            case 'uri':
                                return resource.uri;
                            case 'reads':
                                return resource.reads;
                            case 'failures':
                                return resource.failures;
                        }
                    }}
                    renderRow={(resource) => (
                        <>
                            <td className="font-mono text-xs break-all">{resource.uri}</td>
                            <td className="text-right font-mono tabular-nums">{resource.reads}</td>
                            <td className="text-right font-mono tabular-nums">{resource.failures}</td>
                        </>
                    )}
                />

                <SortableSlice
                    title="Actor attribution"
                    testId="integrations-usage-actors"
                    rows={actors}
                    empty="No actor attribution in this window."
                    columns={ACTOR_COLUMNS}
                    rowKey={(actor) => actor.actor}
                    tieBreaker={(actor) => actor.actor}
                    getValue={(actor, column) => {
                        switch (column) {
                            case 'actor':
                                return actor.actor;
                            case 'calls':
                                return actor.calls;
                            case 'failures':
                                return actor.failures;
                        }
                    }}
                    renderRow={(actor) => (
                        <>
                            <td className="font-mono text-xs">{actor.actor}</td>
                            <td className="text-right font-mono tabular-nums">{actor.calls}</td>
                            <td className="text-right font-mono tabular-nums">{actor.failures}</td>
                        </>
                    )}
                />

                <SortableSlice
                    title="A2A intake"
                    testId="integrations-usage-a2a"
                    rows={members}
                    empty="No A2A intake in this window."
                    columns={A2A_INTAKE_COLUMNS}
                    rowKey={(member) => member.member}
                    tieBreaker={(member) => member.member}
                    getValue={(member, column) => {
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
                    }}
                    renderRow={(member) => (
                        <>
                            <td className="font-mono text-xs">{member.member}</td>
                            <td className="text-right font-mono tabular-nums">{member.received}</td>
                            <td className="text-right font-mono tabular-nums">{member.replayed}</td>
                            <td className="text-right font-mono tabular-nums">{member.conflict}</td>
                            <td className="text-right font-mono tabular-nums">{member.cancelled}</td>
                        </>
                    )}
                />

                <SortableSlice
                    title="Auth refusals"
                    testId="integrations-usage-denials"
                    rows={denials}
                    empty="No refused credentials in this window."
                    columns={AUTH_DENIAL_COLUMNS}
                    rowKey={(denial) => `${denial.surface}:${denial.reason}`}
                    tieBreaker={(denial) => `${denial.surface}:${denial.reason}`}
                    getValue={(denial, column) => {
                        switch (column) {
                            case 'surface':
                                return denial.surface;
                            case 'reason':
                                return denial.reason;
                            case 'count':
                                return denial.count;
                        }
                    }}
                    renderRow={(denial) => (
                        <>
                            <td>{denial.surface}</td>
                            <td>{denial.reason}</td>
                            <td className="text-right font-mono tabular-nums">{denial.count}</td>
                        </>
                    )}
                />

                <SortableSlice
                    title="Repeated failures"
                    testId="integrations-usage-clusters"
                    rows={clusters}
                    empty="No repeated failure pair in this window."
                    columns={CLUSTER_COLUMNS}
                    rowKey={(cluster) => `${cluster.tool}:${cluster.errorCode}`}
                    tieBreaker={(cluster) => `${cluster.tool}:${cluster.errorCode}`}
                    getValue={(cluster, column) => {
                        switch (column) {
                            case 'tool':
                                return cluster.tool;
                            case 'errorCode':
                                return cluster.errorCode;
                            case 'count':
                                return cluster.count;
                            case 'window':
                                return parseTimestampMs(cluster.lastAt);
                        }
                    }}
                    renderRow={(cluster) => (
                        <>
                            <td className="font-mono text-xs">{cluster.tool}</td>
                            <td className="font-mono text-xs">{cluster.errorCode}</td>
                            <td className="text-right font-mono tabular-nums">{cluster.count}</td>
                            <td className="text-xs">{clusterRange(cluster)}</td>
                        </>
                    )}
                />

                {status.gateway.served ? (
                    <Card>
                        <CardBody>
                            <h3 className="text-sm font-semibold mb-2">Gateway</h3>
                            {status.gateway.counters === null ? (
                                <p className="text-sm text-base-content/70" data-testid="gateway-counters-unavailable">
                                    Counters unavailable
                                    {status.gateway.diagnostic ? `: ${status.gateway.diagnostic}` : ''}
                                </p>
                            ) : (
                                <dl
                                    className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4"
                                    data-testid="gateway-counters"
                                >
                                    <div>
                                        <dt className="text-base-content/60">Since</dt>
                                        <dd>{formatWhen(status.gateway.counters.since)}</dd>
                                    </div>
                                    <div>
                                        <dt className="text-base-content/60">Requests</dt>
                                        <dd>{status.gateway.counters.requests}</dd>
                                    </div>
                                    <div>
                                        <dt className="text-base-content/60">4xx</dt>
                                        <dd>{status.gateway.counters.status4xx}</dd>
                                    </div>
                                    <div>
                                        <dt className="text-base-content/60">5xx</dt>
                                        <dd>{status.gateway.counters.status5xx}</dd>
                                    </div>
                                </dl>
                            )}
                        </CardBody>
                    </Card>
                ) : null}
            </IntegrationDetails>
            {status.configDiagnostic === undefined ? null : (
                <Diagnostic
                    tone="warning"
                    testId="integrations-config-diagnostic"
                    title="The project config could not be loaded at startup"
                    detail="Every surface below is reporting its env-only default, so a surface you configured in .spur/config.yaml may show as off."
                    code={status.configDiagnostic}
                    hint="Fix the file it names, then restart `spur self serve`."
                />
            )}
            {gatewayWithoutProjectMcp(status) ? (
                <div
                    role="status"
                    className="rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-base-content/80"
                    data-testid="integrations-gateway-mcp-warning"
                >
                    The gateway root MCP is on but this project's <span className="font-mono">server.mcp.enabled</span>{' '}
                    is off: the gateway's <span className="font-mono">tools/call</span> forwards to the project's
                    loopback <span className="font-mono">/mcp</span>, so enable it on every target project.
                </div>
            ) : null}
            <Card>
                <CardBody className={rows.length === 0 ? undefined : 'p-0'}>
                    {rows.length === 0 ? (
                        <p className="text-sm text-base-content/70" data-testid="integrations-summary-no-match">
                            No surface matches “{query}”.
                        </p>
                    ) : (
                        <div className="min-h-0 max-h-[70vh] flex-1 overflow-auto">
                            <table className="table table-sm w-full" data-testid="integrations-summary-table">
                                <SortableTableHead
                                    columns={SUMMARY_COLUMNS}
                                    sort={summarySort}
                                    onSort={(column) => setSummarySort((prev) => toggleTableSort(prev, column))}
                                    sortAttr="data-summary-sort"
                                />
                                <tbody>
                                    {rows.map((row) => (
                                        <tr
                                            key={row.surface}
                                            className="hover:bg-base-200/70"
                                            data-testid={`integrations-row-${row.surface}`}
                                        >
                                            <td className="font-semibold">{row.label}</td>
                                            <td>
                                                <Badge className={chipClass(row.state)} size="sm">
                                                    {row.state}
                                                </Badge>
                                            </td>
                                            <td className="font-mono text-xs break-all">{row.endpoint}</td>
                                            <td className="font-mono text-xs">
                                                {row.envName === '' ? '—' : row.envName}
                                            </td>
                                            <td className="text-right font-mono tabular-nums">{row.calls ?? '—'}</td>
                                            <td className="text-right font-mono tabular-nums">
                                                {row.errorRate === null ? '—' : `${Math.round(row.errorRate * 100)}%`}
                                            </td>
                                            <td>{formatWhen(row.lastCall)}</td>
                                            <td className="text-right font-mono tabular-nums">
                                                {row.authDenials ?? '—'}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </CardBody>
            </Card>
        </div>
    );
}
