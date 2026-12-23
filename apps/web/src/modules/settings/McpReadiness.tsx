import type { IntegrationsAgentReadiness } from '@gobing-ai/spur-contracts';
import { ORPCError } from '@orpc/client';
import { useEffect, useState } from 'react';
import { Badge } from '../../components/module-kit';
import { api } from '../../lib/rpc-client';

/** How a readiness state reads as a badge tone. */
const READINESS_TONE: Record<
    IntegrationsAgentReadiness['agents'][number]['state'],
    'success' | 'primary' | 'warning' | 'ghost' | 'error'
> = {
    active: 'success',
    configured: 'primary',
    misconfigured: 'warning',
    'not-configured': 'ghost',
    'not-installed': 'error',
};

export function McpReadiness({ readiness }: { readiness: IntegrationsAgentReadiness | null }) {
    return (
        <>
            {readiness === null || !readiness.available ? (
                <p className="text-sm text-base-content/70" data-testid="integrations-mcp-readiness-unavailable">
                    This server does not report per-agent readiness.
                    {readiness?.reason && ` ${readiness.reason}`}
                </p>
            ) : (
                <ul className="flex flex-col gap-2 text-xs" data-testid="integrations-mcp-readiness">
                    {readiness.agents.map((entry) => (
                        <li key={entry.agent} data-testid={`integrations-readiness-${entry.agent}`}>
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold">{entry.label}</span>
                                <Badge variant={READINESS_TONE[entry.state]} size="sm">
                                    {entry.state}
                                </Badge>
                                <span className="font-mono text-[11px] text-base-content/60">
                                    {entry.transport ?? 'no entry'} · {entry.observedCalls} calls
                                </span>
                            </div>
                            <div className="text-base-content/70">{entry.detail}</div>
                            {entry.remedy === null ? null : (
                                <div className="text-base-content/60">→ {entry.remedy}</div>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </>
    );
}

export function McpReadinessSection({ hidden }: { hidden: boolean }) {
    const [readiness, setReadiness] = useState<IntegrationsAgentReadiness | null | undefined>(undefined);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let cancelled = false;
        void api.integrations.agentReadiness().then(
            (value) => {
                if (!cancelled) setReadiness(value);
            },
            (error: unknown) => {
                if (cancelled) return;
                if (error instanceof ORPCError && [404, 503].includes(error.status)) setReadiness(null);
                else setFailed(true);
            },
        );
        return () => {
            cancelled = true;
        };
    }, []);
    return (
        <section hidden={hidden} className="space-y-3" data-mcp-readiness-section>
            <h2 className="text-sm font-semibold">MCP Readiness</h2>
            {failed ? (
                <p role="alert">MCP readiness unavailable</p>
            ) : readiness === undefined ? (
                <p>Loading MCP readiness…</p>
            ) : (
                <McpReadiness readiness={readiness} />
            )}
        </section>
    );
}
