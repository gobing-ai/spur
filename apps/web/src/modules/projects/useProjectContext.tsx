import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';

// ── Transport shapes (0840) ──
// Mirrors of the G62 runtime vocabulary (FleetService 0835/0836, StrategyRuntime
// 0838), field-for-field. The web app reaches the services only through the
// server (ADR-021 thin transports) — packages/app types are never imported here.

export type OrchestratorState = 'bound-online' | 'bound-offline' | 'missing' | 'unresolvable';

/**
 * Wire shape the server projects from the live claim (0840 review F1):
 * holderId is included; the raw ProjectClaim row is never sent.
 */
export interface OrchestratorBinding {
    state: OrchestratorState;
    instanceId?: string;
    holderId?: string;
    reason?: string;
}

export type StrategyName = 'rest' | 'gtd';

export interface ProjectStrategyInfo {
    name: StrategyName;
    version: number;
}

/** Field names mirror FleetService's ResolvedFleetMember (0835) exactly. */
export interface ResolvedFleetMember {
    instanceId: string;
    /** Roster-local id (e.g. `macmini-coder`), used when no role is declared. */
    localId?: string;
    role?: string;
    executor: string;
    /** Resolved model; omitted when the executor profile declares none (0857 R5). */
    model?: string;
    enabled: boolean;
    writeCapable: boolean;
    capabilityState: string;
    /** Current agent session (0897): mode + resume id; absent when the member never ran. */
    session?: MemberSession;
    /**
     * Reported lifecycle state (G73 R3, task 1080); absent when the member never
     * reported. `blocked` means it is waiting on a human.
     */
    lifecycle?: MemberLifecycle;
    /**
     * Remote addressing as the declaration names it (1441 R1): a literal A2A card URL, an env var
     * holding the card URL, a registered project (and optionally one of its members), or neither
     * for a local member.
     */
    a2a?: string;
    /** Environment variable name holding the peer's A2A card URL (ADR-116 amendment). */
    a2aEnv?: string;
    project?: string;
    member?: string;
}

/**
 * Return true when a declared fleet member targets a remote A2A peer or cross-project peer
 * rather than a local executor.
 */
export function isRemoteMember(
    member: Pick<ResolvedFleetMember, 'a2a' | 'a2aEnv' | 'project'> | null | undefined,
): boolean {
    return Boolean(member && (member.a2a !== undefined || member.a2aEnv !== undefined || member.project !== undefined));
}

/**
 * Format the remote target address (project/member, card URL, or env var reference) for
 * display on remote member rows/cards; returns null for local or undeclared members.
 */
export function remoteMemberTarget(
    member: Pick<ResolvedFleetMember, 'a2a' | 'a2aEnv' | 'project' | 'member'> | null | undefined,
): string | null {
    if (!member) return null;
    if (member.project !== undefined) {
        return member.member ? `${member.project}/${member.member}` : member.project;
    }
    if (member.a2a) return member.a2a;
    if (member.a2aEnv) return `env:${member.a2aEnv}`;
    return null;
}

/**
 * The transport badge one declared member earns: `A2A` for a literal or env-backed remote target,
 * `Cross-project` for a project address, and none for a local member or an undeclared row (1441 R1).
 */
export function transportBadge(
    member: Pick<ResolvedFleetMember, 'a2a' | 'a2aEnv' | 'project'> | null | undefined,
): 'A2A' | 'Cross-project' | null {
    if (member?.a2a !== undefined || member?.a2aEnv !== undefined) return 'A2A';
    if (member?.project !== undefined) return 'Cross-project';
    return null;
}

/** Member agent session on the wire (0897). `id` rides only `resume` mode. */
export interface MemberSession {
    mode: 'persistent' | 'resume' | 'one-shot';
    id?: string;
}

/** Member lifecycle on the wire (G73): the hook-reported state and its sequence. */
export interface MemberLifecycle {
    state: 'working' | 'idle' | 'blocked';
    seq: number;
    at: string;
}

/** Configured agent role from agent.roles. */
export interface ConfiguredAgentRole {
    name: string;
    tier: string;
    stages: string[];
    isCustom?: boolean;
    electedExecutor?: string | null;
    candidateExecutors?: string[];
}

/** Configured executor profile from agent.executors. */
export interface ConfiguredAgentExecutor {
    name: string;
    agent: string;
    model?: string;
    tier: string;
    disabled: boolean;
    disabledOwner?: string;
    disabledReason?: string;
    disabledSince?: string;
    installed?: boolean;
    usable?: boolean;
    version?: string | null;
    error?: string | null;
    elected?: string[];
    executionCapabilities?: Record<string, unknown>;
    sourceLayer?: 'project' | 'global';
    sourcePath?: string;
}

/** Configured pipeline stage row from the perspective of agent executors. */
export interface ConfiguredStageInfo {
    id: string;
    alias?: string;
    description: string;
    role: string;
    tier: string;
    skill?: string;
    electedExecutor?: string | null;
    candidateExecutors?: string[];
}

/** Wire shape of GET /api/project/fleet. `path` is null only off a project cwd (CF Worker). */
export interface ProjectFleetSnapshot {
    path: string | null;
    /** `agent.fleet.enabled` — the declared switch; false for an absent section too (0858 R5). */
    enabled: boolean;
    strategy: ProjectStrategyInfo | null;
    orchestrator: OrchestratorBinding;
    members: ResolvedFleetMember[];
    capacity: { total: number; enabled: number; writeCapable: number; missing: string[] };
    roles?: ConfiguredAgentRole[];
    stages?: ConfiguredStageInfo[];
    executors?: ConfiguredAgentExecutor[];
}

/** Wire shape of GET /api/project. */
interface ProjectInfo {
    name?: string | null;
    path?: string | null;
}

// ── Context ──

export interface ProjectContextValue {
    /** Canonical worktree path — the identity key for every project-scoped surface. Null while loading or unresolvable. */
    path: string | null;
    /** Display label only, never a key. */
    name: string;
    /** Runtime header facts; null while loading or when the fleet fetch failed (degrades the header only). */
    fleet: ProjectFleetSnapshot | null;
    state: 'loading' | 'ready' | 'unresolvable';
}

const defaultValue: ProjectContextValue = { path: null, name: '', fleet: null, state: 'loading' };

/**
 * Board-wide project identity (0840 R4). Provided by `BoardLayout` — ABOVE the
 * module — so `GlobalAgentBar` (mounted outside `<Outlet/>`) reaches `path` from
 * every Board route; one fetch serves the whole board.
 */
export const ProjectContext = createContext<ProjectContextValue>(defaultValue);

/**
 * Fetch `/api/project` (identity) and `/api/project/fleet` (runtime facts).
 * A failed or path-less `/api/project` is `unresolvable`; a slow or failed
 * fleet fetch degrades the header only and never blocks tab rendering.
 */
export function ProjectProvider({ children }: { children: ReactNode }) {
    const [value, setValue] = useState<ProjectContextValue>(defaultValue);

    useEffect(() => {
        const controller = new AbortController();
        let cancelled = false;

        fetchWithTimeout(new Request(`${resolveApiUrl()}/project`, { signal: controller.signal }))
            .then(async (res) => (res.ok ? ((await res.json()) as ProjectInfo) : null))
            .then((project) => {
                if (cancelled) return;
                if (!project?.path) {
                    setValue({ path: null, name: '', fleet: null, state: 'unresolvable' });
                    return;
                }
                const path = project.path;
                // Functional update (0840 review F2): the fleet fetch runs in
                // parallel and may already have landed — a plain set here would
                // clobber its snapshot back to null.
                setValue((prev) => ({ ...prev, path, name: project.name ?? '', state: 'ready' }));
            })
            .catch(() => {
                if (!cancelled) setValue({ path: null, name: '', fleet: null, state: 'unresolvable' });
            });

        fetchWithTimeout(new Request(`${resolveApiUrl()}/project/fleet`, { signal: controller.signal }))
            .then(async (res) => (res.ok ? ((await res.json()) as ProjectFleetSnapshot) : null))
            .then((fleet) => {
                if (cancelled || fleet === null) return;
                setValue((prev) => ({ ...prev, fleet }));
            })
            .catch(() => {
                // fleet facts stay null — the header names their absence
            });

        return () => {
            cancelled = true;
            controller.abort();
        };
    }, []);

    return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
}

/** Read the served project's identity + runtime facts. */
export function useProjectContext(): ProjectContextValue {
    return useContext(ProjectContext);
}
