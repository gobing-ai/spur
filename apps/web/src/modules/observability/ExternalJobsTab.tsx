import type { ExternalJobListRowDto, ExternalJobsResponseDto } from '@gobing-ai/spur-contracts';
import { type FC, useCallback, useEffect, useState } from 'react';
import { Badge, Button, Loading } from '@/ui';
import { EmptyState } from '../../components/module-kit/EmptyState';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';

type StatusFilter = 'active' | 'all';

/** Badge tone for one job state. */
function stateVariant(state: ExternalJobListRowDto['state']): 'success' | 'warning' | 'info' | 'error' {
    switch (state) {
        case 'succeeded':
            return 'success';
        case 'failed':
            return 'error';
        case 'running':
            return 'info';
        default:
            return 'warning';
    }
}

/** Compact elapsed label: seconds below 90, minutes above. */
export function formatElapsed(ms: number): string {
    const seconds = Math.round(ms / 1000);
    return seconds >= 90 ? `${Math.round(seconds / 60)}m` : `${seconds}s`;
}

/**
 * Resource cell (D95 R1): the slot state the operator can act on — `waiting <name> (held/max)`,
 * `holds <name>`, `holds <name> (lost)`, `released <name>`, or an em dash without a resource.
 */
export function formatAdmission(row: {
    admission?: { resource: string; state: string; held?: number; max?: number; lost?: boolean };
}): string {
    const admission = row.admission;
    if (admission === undefined) return '—';
    if (admission.state === 'waiting') {
        return `${admission.resource} (${String(admission.held ?? 0)}/${String(admission.max ?? 0)})`;
    }
    if (admission.state === 'held')
        return admission.lost === true ? `${admission.resource} (lost)` : admission.resource;
    return `${admission.resource} (released)`;
}

/** Progress cell: a percentage, or an em dash when the downstream reported none. */
export function formatProgress(progress: number | null): string {
    return progress === null ? '—' : `${Math.round(progress * 100)}%`;
}

interface CancelState {
    key: string;
    phase: 'confirm' | 'running';
    error?: string;
}

/**
 * External jobs section of the Jobs tab (D93 R3 / task 1480) — every run waiting on a downstream provider.
 *
 * Read-only list plus the operator cancel affordance: a cancel asks for confirmation, then calls the
 * run-cancel route (which also reaches the remote job) and refreshes. The section refetches on its own
 * refresh key rather than a socket; live push is explicitly out of scope (D93).
 */
const ExternalJobsTab: FC = () => {
    const [status, setStatus] = useState<StatusFilter>('active');
    const [rows, setRows] = useState<ExternalJobListRowDto[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [refreshKey, setRefreshKey] = useState(0);
    const [cancel, setCancel] = useState<CancelState | null>(null);

    useEffect(() => {
        // The key is the refetch trigger; referencing it keeps the dependency honest.
        void refreshKey;
        const controller = new AbortController();
        setLoading(true);
        setError(null);
        (async () => {
            try {
                const res = await fetchWithTimeout(
                    new Request(`${resolveApiUrl()}/runs/external-jobs?status=${status}`, {
                        signal: controller.signal,
                    }),
                );
                if (!res.ok) {
                    const text = await res.text();
                    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
                }
                const payload = (await res.json()) as ExternalJobsResponseDto;
                if (controller.signal.aborted) return;
                setRows(payload.items);
            } catch (err) {
                if (controller.signal.aborted) return;
                setError(err instanceof Error ? err.message : String(err));
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        })();
        return () => controller.abort();
    }, [status, refreshKey]);

    const cancelRun = useCallback(async (row: ExternalJobListRowDto) => {
        setCancel({ key: row.key, phase: 'running' });
        try {
            const res = await fetchWithTimeout(
                new Request(`${resolveApiUrl()}/runs/${encodeURIComponent(row.runId)}/cancel`, { method: 'POST' }),
            );
            if (!res.ok) {
                const text = await res.text();
                throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
            }
            setCancel(null);
            setRefreshKey((key) => key + 1);
        } catch (err) {
            setCancel({ key: row.key, phase: 'confirm', error: err instanceof Error ? err.message : String(err) });
        }
    }, []);

    return (
        <div className="flex flex-col gap-4" data-testid="observability-external-jobs-tab">
            <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                    <Button
                        variant={status === 'active' ? 'primary' : 'ghost'}
                        size="xs"
                        onClick={() => setStatus('active')}
                        data-testid="external-jobs-filter-active"
                    >
                        Waiting
                    </Button>
                    <Button
                        variant={status === 'all' ? 'primary' : 'ghost'}
                        size="xs"
                        onClick={() => setStatus('all')}
                        data-testid="external-jobs-filter-all"
                    >
                        All
                    </Button>
                    <Button
                        variant="ghost"
                        size="xs"
                        disabled={loading}
                        onClick={() => setRefreshKey((key) => key + 1)}
                        data-testid="external-jobs-refresh"
                    >
                        Refresh
                    </Button>
                </div>
                <span className="text-xs text-base-content/60">{rows.length} job(s)</span>
            </div>

            {error !== null ? (
                <EmptyState testId="external-jobs-error">
                    Could not read external jobs: {error}. The list is read-only; no run was changed.
                </EmptyState>
            ) : loading ? (
                <Loading />
            ) : rows.length === 0 ? (
                <EmptyState testId="external-jobs-empty">
                    No external jobs {status === 'active' ? 'are waiting' : 'have been recorded'} for this project.
                </EmptyState>
            ) : (
                <div className="overflow-x-auto">
                    <table className="table table-xs" data-testid="external-jobs-table">
                        <thead>
                            <tr>
                                <th>Provider</th>
                                <th>Resource</th>
                                <th>Job</th>
                                <th>Node</th>
                                <th>State</th>
                                <th>Progress</th>
                                <th>Elapsed</th>
                                <th>Run</th>
                                <th />
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => {
                                const terminal = row.state === 'succeeded' || row.state === 'failed';
                                const confirming = cancel?.key === row.key;
                                return (
                                    <tr key={`${row.runId}:${row.key}`} data-testid={`external-job-row-${row.key}`}>
                                        <td>{row.provider ?? '—'}</td>
                                        <td className="font-mono" data-testid={`external-job-resource-${row.key}`}>
                                            {formatAdmission(row)}
                                        </td>
                                        <td className="font-mono">{row.jobId}</td>
                                        <td className="font-mono">{row.node}</td>
                                        <td>
                                            <Badge variant={stateVariant(row.state)}>{row.state}</Badge>
                                        </td>
                                        <td>{formatProgress(row.progress)}</td>
                                        <td>{formatElapsed(row.elapsedMs)}</td>
                                        <td>
                                            <a
                                                className="link link-hover font-mono"
                                                href={`/board/observability?tab=trace&runId=${encodeURIComponent(row.runId)}`}
                                            >
                                                {row.runId.slice(0, 8)}
                                            </a>
                                            <span className="ml-1 text-base-content/50">{row.workflow}</span>
                                        </td>
                                        <td>
                                            {terminal ? null : confirming ? (
                                                <span className="flex items-center gap-1">
                                                    <Button
                                                        variant="error"
                                                        size="xs"
                                                        disabled={cancel?.phase === 'running'}
                                                        onClick={() => void cancelRun(row)}
                                                        data-testid={`external-job-confirm-${row.key}`}
                                                    >
                                                        {cancel?.phase === 'running' ? 'Cancelling…' : 'Confirm'}
                                                    </Button>
                                                    <Button
                                                        variant="ghost"
                                                        size="xs"
                                                        onClick={() => setCancel(null)}
                                                        data-testid={`external-job-dismiss-${row.key}`}
                                                    >
                                                        Keep
                                                    </Button>
                                                </span>
                                            ) : (
                                                <Button
                                                    variant="ghost"
                                                    size="xs"
                                                    onClick={() => setCancel({ key: row.key, phase: 'confirm' })}
                                                    data-testid={`external-job-cancel-${row.key}`}
                                                >
                                                    Cancel
                                                </Button>
                                            )}
                                            {confirming && cancel?.error !== undefined ? (
                                                <span className="block text-xs text-error">{cancel.error}</span>
                                            ) : null}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
};

export default ExternalJobsTab;
