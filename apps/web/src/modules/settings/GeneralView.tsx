import type { Dependency, EnvVar, GeneralResponse, IntegrationsStatus } from '@gobing-ai/spur-contracts';
import { RotateCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Checkbox, CopyValueButton, Input } from '@/ui';
import { gatewayWithoutProjectMcp, projectMcpCommand, surfaceState } from '../../lib/integration-helpers';
import { api } from '../../lib/rpc-client';
import { formatUptime } from '../projects/roster';

const CATEGORY_LABELS: Record<string, string> = {
    server: 'Server',
    gateway: 'Gateway',
    a2a: 'A2A',
    mcp: 'MCP',
    config: 'Config',
    quality: 'Quality',
    telemetry: 'Telemetry',
    internal: 'Internal',
};

const STATE_VARIANTS: Record<Dependency['state'], 'success' | 'warning' | 'error' | 'ghost'> = {
    ready: 'success',
    outdated: 'warning',
    missing: 'error',
    unavailable: 'ghost',
};

function DependencyRow({ dependency }: { dependency: Dependency }) {
    const [copied, setCopied] = useState(false);
    const copyFix = () => {
        if (!dependency.fix) return;
        void navigator.clipboard?.writeText(dependency.fix).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        });
    };
    return (
        <tr className="border-t border-spur-border/40" data-dependency-row={dependency.name}>
            <td className="px-3 py-1.5 font-mono text-spur-accent">{dependency.name}</td>
            <td className="px-3 py-1.5 text-spur-text-muted">{dependency.role}</td>
            <td className="px-3 py-1.5 font-mono">{dependency.version ?? '—'}</td>
            <td className="px-3 py-1.5 font-mono text-spur-text-muted">{dependency.minimum ?? '—'}</td>
            <td className="px-3 py-1.5">
                <Badge size="sm" variant={STATE_VARIANTS[dependency.state]}>
                    {dependency.state}
                </Badge>
            </td>
            <td className="px-3 py-1.5">
                {dependency.fix && (
                    <Button
                        size="xs"
                        variant="ghost"
                        onClick={copyFix}
                        title={dependency.fix}
                        data-copy-fix={dependency.name}
                    >
                        {copied ? 'copied' : 'copy fix'}
                    </Button>
                )}
            </td>
        </tr>
    );
}

function EnvVarRow({ envVar }: { envVar: EnvVar }) {
    return (
        <tr className="border-t border-spur-border/40" data-env-var={envVar.name}>
            <td className="px-3 py-1.5 font-mono text-spur-accent">{envVar.name}</td>
            <td className="px-3 py-1.5 text-spur-text-muted">{envVar.purpose}</td>
            <td className="px-3 py-1.5">
                {!envVar.set ? (
                    <span className="text-spur-text-muted">unset</span>
                ) : envVar.secret ? (
                    <Badge size="sm" variant="warning">
                        set · {envVar.length ?? 0} chars
                    </Badge>
                ) : (
                    <span className="font-mono break-all">{envVar.value}</span>
                )}
            </td>
        </tr>
    );
}

export default function GeneralView() {
    const [info, setInfo] = useState<GeneralResponse | null>(null);
    const [integrations, setIntegrations] = useState<IntegrationsStatus | null>(null);
    const [integrationError, setIntegrationError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState('');
    const [showUnset, setShowUnset] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const [general, protocols] = await Promise.allSettled([api.settings.general(), api.integrations.status()]);
            if (protocols.status === 'fulfilled') {
                setIntegrations(protocols.value);
                setIntegrationError(null);
            } else {
                setIntegrations(null);
                setIntegrationError('Protocol status unavailable');
            }
            if (general.status === 'rejected') throw general.reason;
            setInfo(general.value);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const grouped = useMemo(() => {
        const envVars = (info?.envVars ?? []).filter((envVar) => {
            if (!showUnset && !envVar.set) return false;
            if (filter !== '' && !envVar.name.toLowerCase().includes(filter.toLowerCase())) return false;
            return true;
        });
        const byCategory = new Map<string, EnvVar[]>();
        for (const envVar of envVars) {
            const list = byCategory.get(envVar.category) ?? [];
            list.push(envVar);
            byCategory.set(envVar.category, list);
        }
        return [...byCategory.entries()];
    }, [info, filter, showUnset]);

    return (
        <div className="flex flex-col h-full gap-4 overflow-y-auto pr-1" data-general-view>
            <div className="flex items-center justify-between gap-3 border-b border-spur-border/60 pb-3 shrink-0">
                <h2 className="text-sm font-semibold text-spur-text">General</h2>
                <Button
                    size="sm"
                    variant="outline"
                    disabled={loading}
                    aria-busy={loading}
                    onClick={() => void load()}
                    aria-label="Refresh"
                    title="Refresh"
                    data-reload-button
                >
                    <RotateCw size={16} aria-hidden="true" className={loading ? 'animate-spin' : undefined} />
                </Button>
            </div>

            {error && (
                <p className="text-xs text-rose-400" data-error-banner>
                    {error}
                </p>
            )}

            {/* Runtime grid */}
            <section className="space-y-2" aria-label="Runtime" data-runtime-grid>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-spur-text-muted">Runtime</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                    {(info?.runtime ?? []).map((field) => (
                        <div
                            key={field.label}
                            className="rounded-xl border border-spur-border/60 bg-spur-surface-2 px-3 py-2"
                        >
                            <div className="text-[11px] text-spur-text-muted">{field.label}</div>
                            <div className="font-mono text-xs text-spur-text break-all">
                                {field.label === 'Backend started'
                                    ? `${new Date(field.value).toLocaleString()} · ${formatUptime(field.value) ?? 'unknown'}`
                                    : field.value}
                            </div>
                        </div>
                    ))}
                </div>
            </section>

            <section className="space-y-2" aria-label="Services" data-services>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-spur-text-muted">Services</h3>
                {integrationError && <p className="text-xs text-spur-text-muted">{integrationError}</p>}
                {integrations && <Services status={integrations} />}
            </section>
            <section className="space-y-2" aria-label="Paths" data-paths>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-spur-text-muted">Paths</h3>
                <div className="overflow-x-auto rounded-xl border border-spur-border/60">
                    <table className="w-full text-xs text-left">
                        <thead className="bg-spur-surface-2 text-spur-text-muted">
                            <tr>
                                <th className="px-3 py-1.5">Name</th>
                                <th className="px-3 py-1.5">Scope</th>
                                <th className="px-3 py-1.5">Path</th>
                                <th className="px-3 py-1.5">State</th>
                            </tr>
                        </thead>
                        <tbody>
                            {(info?.paths ?? []).map((row) => (
                                <tr key={`${row.label}-${row.path}`} className="border-t border-spur-border/40">
                                    <td className="px-3 py-1.5 whitespace-nowrap">{row.label}</td>
                                    <td className="px-3 py-1.5 text-spur-text-muted">{row.scope}</td>
                                    <td className="px-3 py-1.5 font-mono break-all">{row.path}</td>
                                    <td className="px-3 py-1.5">
                                        <Badge size="sm" variant={row.exists ? 'success' : 'ghost'}>
                                            {row.exists ? 'Found' : 'Missing'}
                                        </Badge>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>

            {/* Dependencies */}
            <section className="space-y-2" aria-label="Dependencies" data-dependencies>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-spur-text-muted">Dependencies</h3>
                <div className="overflow-x-auto rounded-xl border border-spur-border/60">
                    <table className="w-full text-xs" data-dependency-table>
                        <thead>
                            <tr className="bg-spur-surface-2 text-spur-text-muted text-left">
                                <th className="px-3 py-1.5 font-medium">Tool</th>
                                <th className="px-3 py-1.5 font-medium">Role</th>
                                <th className="px-3 py-1.5 font-medium">Version</th>
                                <th className="px-3 py-1.5 font-medium">Minimum</th>
                                <th className="px-3 py-1.5 font-medium">State</th>
                                <th className="px-3 py-1.5 font-medium">Fix</th>
                            </tr>
                        </thead>
                        <tbody>
                            {(info?.dependencies ?? []).map((dependency) => (
                                <DependencyRow key={dependency.name} dependency={dependency} />
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>

            {/* Env vars */}
            <section className="space-y-2" aria-label="Environment variables" data-env-vars>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-spur-text-muted">
                        Environment variables
                    </h3>
                    <div className="flex items-center gap-2">
                        <Input
                            type="search"
                            size="sm"
                            value={filter}
                            onChange={(event) => setFilter(event.target.value)}
                            placeholder="Filter by name"
                            data-env-filter
                        />
                        <label
                            htmlFor="settings-show-unset"
                            className="flex items-center gap-1.5 text-xs text-spur-text-muted cursor-pointer"
                        >
                            <Checkbox
                                id="settings-show-unset"
                                size="sm"
                                checked={showUnset}
                                onChange={(event) => setShowUnset(event.target.checked)}
                                data-show-unset
                            />
                            Show unset
                        </label>
                    </div>
                </div>
                {grouped.map(([category, rows]) =>
                    category === 'internal' ? (
                        <details
                            key={category}
                            className="rounded-xl border border-spur-border/60"
                            data-env-category={category}
                        >
                            <summary className="px-3 py-1.5 text-xs font-medium text-spur-text-muted cursor-pointer">
                                {CATEGORY_LABELS[category] ?? category} ({rows.length})
                            </summary>
                            <table className="w-full text-xs">
                                <thead className="text-left text-spur-text-muted">
                                    <tr>
                                        <th className="px-3 py-1.5 font-medium">Name</th>
                                        <th className="px-3 py-1.5 font-medium">Description</th>
                                        <th className="px-3 py-1.5 font-medium">Value</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((envVar) => (
                                        <EnvVarRow key={envVar.name} envVar={envVar} />
                                    ))}
                                </tbody>
                            </table>
                        </details>
                    ) : (
                        <div
                            key={category}
                            className="rounded-xl border border-spur-border/60"
                            data-env-category={category}
                        >
                            <div className="px-3 py-1.5 text-xs font-medium uppercase tracking-wide text-spur-text-muted bg-spur-surface-2">
                                {CATEGORY_LABELS[category] ?? category} ({rows.length})
                            </div>
                            <table className="w-full text-xs" data-env-table={category}>
                                <thead className="text-left text-spur-text-muted">
                                    <tr>
                                        <th className="px-3 py-1.5 font-medium">Name</th>
                                        <th className="px-3 py-1.5 font-medium">Description</th>
                                        <th className="px-3 py-1.5 font-medium">Value</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((envVar) => (
                                        <EnvVarRow key={envVar.name} envVar={envVar} />
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ),
                )}
            </section>
        </div>
    );
}

function Services({ status }: { status: IntegrationsStatus }) {
    const gateway = status.gateway.served ? status.gateway : null;
    const command = status.mcp.enabled ? projectMcpCommand(status) : null;
    const surfaces = [
        { id: 'gateway-mcp', label: 'Gateway MCP', surface: gateway?.mcp, url: gateway?.rootMcpUrl },
        { id: 'project-mcp', label: 'Project MCP', surface: status.mcp, url: status.mcp.url },
        { id: 'a2a', label: 'A2A listener', surface: status.a2a, url: status.a2a.url },
    ];
    return (
        <>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                <div
                    className="rounded-xl border border-spur-border/60 bg-spur-surface-2 px-3 py-2 space-y-1"
                    data-service-surface="gateway"
                >
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">Gateway</span>
                        <Badge size="sm" variant={gateway ? 'success' : 'ghost'}>
                            {gateway ? 'on' : 'off'}
                        </Badge>
                    </div>
                    <div className="text-xs font-mono break-all">
                        {gateway ? new URL(gateway.rootMcpUrl).origin : '—'}
                    </div>
                    <div className="text-xs text-spur-text-muted">
                        {gateway
                            ? gateway.counters
                                ? `${new Date(gateway.counters.since).toLocaleString()} · ${formatUptime(gateway.counters.since) ?? 'unknown'}`
                                : 'Startup time unavailable'
                            : 'Standalone backend'}
                    </div>
                </div>
                {surfaces.map(({ id, label, surface, url }) => (
                    <div
                        key={id}
                        data-service-surface={id}
                        className="rounded-xl border border-spur-border/60 bg-spur-surface-2 px-3 py-2 space-y-1"
                    >
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold">{label}</span>
                            <Badge
                                size="sm"
                                variant={
                                    surface?.enabled
                                        ? surfaceState(surface) === 'on'
                                            ? 'success'
                                            : 'warning'
                                        : 'ghost'
                                }
                            >
                                {surface ? surfaceState(surface) : gateway ? 'unknown' : 'off'}
                            </Badge>
                        </div>
                        <div className="text-xs font-mono break-all">{url ?? '—'}</div>
                        <div className="text-xs text-spur-text-muted">
                            {surface ? `Bearer auth · ${surface.auth.envName || 'no variable configured'}` : '—'}
                            {surface?.auth.allowUnauthenticated && ' · Unauthenticated access allowed'}
                        </div>
                        {id === 'project-mcp' && command !== null && (
                            <div className="flex flex-wrap items-center gap-2">
                                <code className="text-xs break-all">{command}</code>
                                <CopyValueButton value={command} label="project MCP command" />
                            </div>
                        )}
                    </div>
                ))}
            </div>
            {status.configDiagnostic !== undefined && (
                <p role="status" className="text-xs text-warning">
                    The project config could not be loaded at startup: {status.configDiagnostic}. Surface state reflects
                    env-only defaults. Fix the named file, then restart spur self serve.
                </p>
            )}
            {gatewayWithoutProjectMcp(status) && (
                <p role="status" className="text-xs text-warning">
                    Gateway MCP is on but project MCP is off. Enable server.mcp.enabled on every target project and
                    restart the backend.
                </p>
            )}
        </>
    );
}
