import { ManagedAssignments } from './ManagedAssignments';
import { formatUptime, type MemberIssue, type RosterEntry, sessionLabel } from './roster';
import type { ProjectFleetSnapshot } from './useProjectContext';
import { isRemoteMember, remoteMemberTarget, transportBadge } from './useProjectContext';

/** Copy-ready starter fleet; `rest` never dispatches work on its own. */
const FLEET_SNIPPET = `agent:
  fleet:
    enabled: true
    strategy: rest
    orchestrator: planner-1
    members:
      - { id: planner-1, role: planner, purpose: orchestrator }
      - { id: coder-1, role: coder }
      - { id: reviewer-1, role: reviewer }`;

/** Icon + text per issue (0842 Design table — 0844/0845 freeze on this text; never colour-alone). */
const ISSUE_FACTS: Record<MemberIssue, { icon: string; label: string; action: string }> = {
    'executor-unavailable': {
        icon: '⛔',
        label: 'executor unavailable',
        action: "the executor cannot run here — check the executor's install/attestation",
    },
    'capability-unknown': {
        icon: '❔',
        label: 'capability unknown',
        action: 'no attestation exists; it grants nothing and is not a failure',
    },
    unresolved: {
        icon: '⚠️',
        label: 'unresolved',
        action: 'the instance is listed in the fleet capacity as missing',
    },
    undeclared: {
        icon: '❗',
        label: 'undeclared',
        action: 'a live process with no declared member',
    },
    disabled: {
        icon: '⏸️',
        label: 'disabled',
        action: 'declared with enabled: false',
    },
};

/**
 * The observed fact's label + next action (R5). `executor-unavailable` and
 * `capability-unknown` are their own states with their own actions; plain
 * not-running suggests start; a stale orchestrator claim is named as such.
 */
function observedFact(entry: RosterEntry, orchestratorOffline: boolean): { label: string; action: string | null } {
    if (entry.observed.status === 'running') return { label: 'running', action: null };
    if (orchestratorOffline && entry.isOrchestrator)
        return {
            label: 'orchestrator offline',
            action: 'its claim is held but stale — see project_claims',
        };
    const capabilityIssue =
        entry.issues.includes('executor-unavailable') || entry.issues.includes('capability-unknown');
    if (!capabilityIssue) return { label: 'not running', action: 'start it' };
    return {
        label: entry.observed.status === 'exited' ? 'exited' : 'not started',
        action: null,
    };
}

/**
 * Agent Fleet section of Projects › Fleet: every declared member joined with its observed
 * process (0842), so a declared-but-stopped member is visible and can be opened and started.
 * `entries` is null until the process feed has answered once — a member is never shown as
 * stopped on the strength of a feed that could not be read.
 */
export default function FleetRoster({
    fleet,
    fleetFailed,
    entries,
    processesFailed,
    projectPath,
    onOpen,
}: {
    fleet: ProjectFleetSnapshot | null;
    fleetFailed: boolean;
    entries: RosterEntry[] | null;
    processesFailed: boolean;
    projectPath: string | null | undefined;
    onOpen: (instanceId: string, opener: HTMLElement) => void;
}) {
    return (
        <section className="space-y-3" data-fleet-section>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold tracking-tight text-spur-text">Agent Fleet</h2>
                    <code className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-spur-surface-2 border border-spur-border text-spur-accent">
                        agent.fleet
                    </code>
                </div>
                {fleet && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                            className={`px-2 py-0.5 rounded-md font-medium text-[11px] ${
                                fleet.enabled
                                    ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                    : 'bg-spur-surface-2 border border-spur-border text-spur-text-muted'
                            }`}
                        >
                            {fleet.enabled ? 'Fleet Enabled' : 'Fleet Disabled'}
                        </span>
                        {fleet.strategy && (
                            <span className="px-2 py-0.5 rounded-md bg-spur-surface-2 border border-spur-border text-spur-text text-[11px]">
                                strategy: <strong className="font-mono text-spur-accent">{fleet.strategy.name}</strong>
                            </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-spur-surface-2 border border-spur-border text-spur-text text-[11px]">
                            orchestrator:{' '}
                            <span className="font-mono text-spur-text-muted">{fleet.orchestrator.state}</span>
                        </span>
                    </div>
                )}
            </div>

            {fleet === null && (
                <div
                    className="p-4 text-sm text-spur-text-muted bg-spur-surface border border-spur-border rounded-xl"
                    data-roster-fetch-failed={fleetFailed ? 'true' : undefined}
                    role={fleetFailed ? 'alert' : undefined}
                >
                    {fleetFailed
                        ? 'Fleet roster unavailable — the fleet feed could not be read.'
                        : 'Loading fleet roster…'}
                </div>
            )}

            {fleet !== null && fleet.members.length === 0 && (
                <div
                    className="p-4 space-y-2 text-sm text-spur-text-muted bg-spur-surface border border-spur-border rounded-xl"
                    data-roster-empty
                >
                    <p>
                        No fleet declared. A fleet is optional: to run named agents for this project, add this to{' '}
                        <code className="font-mono text-spur-accent break-all">{`${projectPath ?? 'this project'}/.spur/config.yaml`}</code>{' '}
                        and restart the project's server.
                    </p>
                    <pre className="p-3 overflow-x-auto text-xs font-mono text-spur-text bg-spur-surface-2 border border-spur-border rounded-lg select-all">
                        {FLEET_SNIPPET}
                    </pre>
                </div>
            )}

            {fleet !== null && fleet.members.length > 0 && entries === null && (
                <div
                    className="p-4 text-sm text-spur-text-muted bg-spur-surface border border-spur-border rounded-xl"
                    data-roster-fetch-failed={processesFailed ? 'true' : undefined}
                    role={processesFailed ? 'alert' : undefined}
                >
                    {processesFailed
                        ? 'Live member status unavailable — the process feed could not be read.'
                        : 'Loading live member status…'}{' '}
                    Declared members:{' '}
                    <span className="font-mono text-spur-text">
                        {fleet.members.map((m) => m.instanceId).join(', ')}
                    </span>
                </div>
            )}

            {fleet !== null && entries !== null && entries.length > 0 && (
                <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3" data-roster-grid>
                    {entries.map((entry) => (
                        <RosterCard
                            key={entry.instanceId}
                            entry={entry}
                            orchestratorOffline={fleet.orchestrator.state === 'bound-offline'}
                            onOpen={onOpen}
                        />
                    ))}
                </div>
            )}

            <ManagedAssignments projectPath={projectPath} />
        </section>
    );
}

function RosterCard({
    entry,
    orchestratorOffline,
    onOpen,
}: {
    entry: RosterEntry;
    orchestratorOffline: boolean;
    onOpen: (instanceId: string, opener: HTMLElement) => void;
}) {
    const observed = observedFact(entry, orchestratorOffline);
    const transport = transportBadge(entry.declared);
    const remote = isRemoteMember(entry.declared);
    const remoteTarget = remoteMemberTarget(entry.declared);
    const declaredSummary =
        entry.declared === null
            ? 'none'
            : remote
              ? `${entry.declared.enabled ? 'enabled' : 'disabled'} · remote transport`
              : !entry.declared.enabled && entry.declared.capabilityState === 'unknown'
                ? 'disabled'
                : `${entry.declared.enabled ? 'enabled' : 'disabled'} · capability ${entry.declared.capabilityState}`;
    // AC1: running + derivable start time only; null for exited/not-started/null startedAt.
    const uptime = entry.observed.status === 'running' ? formatUptime(entry.observed.startedAt) : null;
    return (
        <div
            className="relative flex flex-col gap-2 text-left p-3.5 bg-spur-surface border border-spur-border rounded-xl hover:bg-spur-surface-2/40 focus-within:border-spur-accent transition-colors"
            data-roster-entry={entry.instanceId}
        >
            <div className="flex flex-wrap items-center gap-2 min-h-6">
                {/* Stretched over the card, so the whole card opens the member's detail pane. */}
                <button
                    type="button"
                    data-g6="open-member"
                    data-roster-role
                    title={`Open ${entry.instanceId}`}
                    aria-haspopup="dialog"
                    className="font-medium text-spur-text text-sm cursor-pointer focus:outline-none after:absolute after:inset-0 after:content-['']"
                    onClick={(e) => onOpen(entry.instanceId, e.currentTarget)}
                >
                    {entry.declared?.role ?? entry.declared?.localId ?? entry.instanceId}
                </button>
                {entry.isOrchestrator && (
                    <span data-roster-orchestrator className="text-xs px-1 rounded bg-spur-accent/20 text-spur-accent">
                        orchestrator
                    </span>
                )}
                {/* 1441 R1: the configured transport, beside (never instead of) the lifecycle states. */}
                {transport === null ? null : (
                    <span
                        data-roster-transport={transport}
                        className="text-xs px-1 rounded bg-spur-surface-3 text-spur-text-muted border border-spur-border"
                    >
                        {transport}
                    </span>
                )}
            </div>
            <div className="text-xs text-spur-text-muted">
                {remote ? 'target ' : 'executor '}
                <span
                    data-roster-executor
                    className={`font-mono text-spur-text${remote ? ' break-all' : ''}`}
                    title={remote ? (remoteTarget ?? undefined) : undefined}
                >
                    {remote ? (remoteTarget ?? '—') : entry.declared?.executor || '—'}
                </span>
            </div>
            {/* R2: two labeled facts, never one combined status. */}
            <div className="grid grid-cols-1 gap-1 text-xs border-y border-spur-border/60 py-2">
                <span data-roster-declared>
                    <span className="text-spur-text-muted">declared:</span>{' '}
                    <span className="text-spur-text">{declaredSummary}</span>
                </span>
                <span data-roster-observed>
                    <span className="text-spur-text-muted">observed:</span>{' '}
                    <span className="text-spur-text">
                        {entry.observed.status}
                        {entry.observed.pid !== null ? ` — pid ${entry.observed.pid}` : ''}
                        {entry.observed.exitCode !== null ? ` — exit ${entry.observed.exitCode}` : ''}
                    </span>
                </span>
            </div>
            {uptime !== null && (
                <div data-roster-uptime className="text-xs text-spur-text-muted">
                    {uptime}
                </div>
            )}
            {/* 0897 R3: the member's agent session, read-only text — process feed
                first, fleet snapshot member as fallback. No interaction. */}
            <div data-roster-session className="text-xs text-spur-text-muted">
                session{' '}
                <span className="font-mono text-spur-text">
                    {sessionLabel(entry.observed.session ?? entry.declared?.session) ?? '—'}
                </span>
            </div>
            {entry.issues.length > 0 && (
                <div className="mt-1 space-y-0.5">
                    {entry.issues.map((issue) => {
                        const actionText =
                            issue === 'disabled' && entry.declared?.a2aEnv && !entry.declared?.a2a
                                ? `card address ${entry.declared.a2aEnv} is unset on this host — set it in ~/.config/spur/.env`
                                : ISSUE_FACTS[issue].action;
                        return (
                            <div key={issue} data-roster-issue={issue} className="text-xs">
                                <span aria-hidden="true">{ISSUE_FACTS[issue].icon}</span>{' '}
                                <span className="text-spur-text">{ISSUE_FACTS[issue].label}</span>
                                <span className="text-spur-text-muted"> — {actionText}</span>
                            </div>
                        );
                    })}
                </div>
            )}
            {observed.action !== null && (
                <div data-roster-next-action className="text-xs text-spur-text-muted">
                    next: {observed.action}
                </div>
            )}
        </div>
    );
}
