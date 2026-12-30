import { basename, dirname, join } from 'node:path';
import {
    type AgentConfig,
    type AgentFleet,
    type AgentRoleName,
    type ExecutionCapabilities,
    type ExecutionCapabilityState,
    ExecutorDisabledError,
    getEnvVars,
    type ManagedFleetPolicy,
    type MemberIdentity,
    memberLocalId,
    normalizeExecutorAvailability,
    type ResolvedExecutor,
    resolveExecutor,
    type SpurConfig,
} from '@gobing-ai/spur-config';
import {
    applyManagedFleetTransaction,
    type ManagedFleetApplyResult,
    ManagedFleetError,
    type ManagedFleetPlan,
    type ManagedFleetRequest,
    planManagedFleet,
    retireManagedFleetMember,
} from '@gobing-ai/spur-config/loader';
import {
    BotMutationDao,
    type DbAdapter,
    isTierEligible,
    type MemberLifecycleObservation,
    type MemberLifecycleState,
    type MemberSessionObservation,
    type ProjectClaim,
    ProjectClaimDao,
    type RecordLifecycleResult,
    readLifecycle,
    readMemberSessions,
    recordLifecycle,
    WorkerPullClaimDao,
} from '@gobing-ai/spur-domain';
import { type AgentSpec, loadAgentSpecs, saveAgentSpec, validateAgentId } from '@gobing-ai/ts-ai-runner';
import type { EventBus } from '@gobing-ai/ts-infra';
import type { FileSystem } from '@gobing-ai/ts-runtime';
import { ValidationError } from '@gobing-ai/ts-utils';
import { renderAgentIdentity } from './agent-identity';
import { resolveAgentRoles } from './agent-roles';
import type { AgentRoleDefinition } from './agent-service';
import { cheapestEligibleExecutors, getExecutorTier } from './executor-tier';
import { FleetExecutorHealth } from './fleet-executor-health';
import { isReservedInboxId, type MessageEventPayload } from './inbox-service';
import { authorizeManagedAccess } from './managed-access';
import {
    type ImportedMemberRow,
    readImportedProjection,
    resolveImportedMembersAgainstLocal,
    resolveImportedMembersForFleet,
} from './peer-imports';
import { normalizeProjectPath, ProjectRegistry } from './project-registry';
import { validateAcceptGlobs } from './spur-op';
import type { TaskService } from './task-service';

// ---------------------------------------------------------------------------
// Public types (0835)
// ---------------------------------------------------------------------------

/** Metadata-only payload for the `task.assigned` event. */
export interface TaskAssignedEventPayload {
    memberId: string | null;
    agentType: string | null;
    outcome: string;
    taskId?: string | null;
    severity?: 'info' | 'warning' | 'error';
}

/** Bus shape consumed by FleetService / InboxService — message + assignment event names. */
export type CoordinationEventBus = EventBus<{
    'message.sent': (event: MessageEventPayload) => void;
    'message.replied': (event: MessageEventPayload) => void;
    'message.read': (event: MessageEventPayload) => void;
    'task.assigned': (event: TaskAssignedEventPayload) => void;
}>;

/** Input shape for creating an agent spec. */
export interface AgentSpecInput {
    id: string;
    name?: string;
    type: string;
    executor?: string;
    workspace?: string;
    purpose?: string;
    tags?: string[];
    config?: Record<string, unknown>;
    autoStart?: boolean;
}

/** Context injected into FleetService — the config/role slice of the coordination service context. */
export interface FleetServiceContext {
    /** Optional default project root for spec/assignment helpers when callers omit `projectPath`. */
    cwd?: string;
    /** Optional output sink for shadowed/reserved spec warnings. */
    output?: { write(message: string): void; error(message: string): void };
    /** Task-corpus writer for `assignTask` (1078 R2). */
    tasks?: Pick<TaskService, 'assign'>;
    /** Optional EventBus for `task.assigned` events. */
    eventBus?: CoordinationEventBus;
    /** Optional single-project DB opener (alias for `openDb`). */
    getDb?: () => Promise<DbAdapter>;
    /**
     * Merged global+project config threaded from the composition root (A5 /
     * ADR-082). `null`/absent = load failed/absent; role-only members then fail
     * resolution loudly (no silent bare-binary fallback).
     */
    spurConfig?: SpurConfig | null;
    /** 0799 R3 parity: launch boundaries prefer a fresh merged config. */
    reloadAgentConfig?: () => Promise<SpurConfig | null>;
    /** Layer-1 role → tier map (0543 R1); role-only fleet members resolve through it. */
    roles?: ReadonlyMap<string, AgentRoleDefinition>;
    /** Filesystem port (no-direct-fs-io: declaration reads go through the seam). */
    fs: FileSystem;
    /** Environment for the paired-peer inventory read (G93 1710); defaults to the process env. */
    env?: Record<string, string | undefined>;
    /**
     * Project registry for slug lookup (registry entry `name`). Optional so
     * tests can point one at a temp file; defaults to the machine registry.
     */
    registry?: ProjectRegistry;
    /**
     * 0836: factory for the project's migrated SQLite adapter (the one holding
     * `project_claims`). The caller owns the adapter's lifecycle — FleetService
     * opens through the factory and never closes it, so a caller may hand back
     * a cached/shared handle. Required only by {@link FleetService.resolveOrchestrator}.
     */
    openDb?: (projectPath: string) => Promise<DbAdapter>;
    /**
     * Optional doctor-backed healthy executor names (G83 1552 F2): consulted when
     * `agent.fleet.autoSynthesizeFromDoctor` is true and `members` is empty.
     *
     * 1555 R3: when this override is ABSENT the service uses real liveness evidence
     * ({@link FleetExecutorHealth}) instead of every enabled executor — the override exists for
     * deterministic unit boundaries, not as the production default.
     */
    healthyExecutors?: () => Promise<readonly string[]>;
    /** Explicit liveness provider (tests / a caller that owns the doctor cache). */
    executorHealth?: FleetExecutorHealth;
    /** G95 1754: trusted capacity observations for managed target ranking. */
    capacityObservations?: () => Promise<readonly ManagedCapacityObservation[]>;
}

/** One fleet member resolved against config (0835). Desired state only — no liveness (R5). */
export interface ResolvedFleetMember {
    /** `<projectSlug>-<memberLocalId>` — the spec id / mailbox identity (R3). */
    instanceId: string;
    /**
     * The roster-local id (`coder`), the same value `instanceId` is suffixed with.
     * `--agent` compares against it EXACTLY — a raw suffix test would let `--agent der`
     * pick `proj-coder` (1333 review P3). Absent only on hand-built members.
     */
    localId?: string;
    role?: AgentRoleName;
    /** Declared executor, or the tier-ladder winner for a role-only member. `''` = not resolved (disabled member). */
    executor: string;
    /**
     * The resolved executor profile's `model`, when it declares one — the SAME
     * value `materializeRoster` writes to the generated spec's `config.model`,
     * so a reader names the model this member will actually run. Omitted when
     * the profile declares none, and for a disabled member (never resolved).
     */
    /** Resolved executor profile's model. Empty/absent for an A2A-driven member. */
    model?: string;
    /**
     * `true` for an A2A/project-addressed remote member (ADR-148); `'pull'` (task 1656 R3) for a
     * pull-lane member with no local executor and no push transport — its bound worker polls.
     */
    remote?: true | 'pull';
    /** Agent Card host, URL or local path (ADR-148); presence selects the A2A turn driver. */
    a2a?: string;
    /** Variable naming the card address on each machine; kept so an unset one is reported by name. */
    a2aEnv?: string;
    gtdGitRemote?: string;
    /** Registered local project owning the target member (1395) — resolved to a card URL per dispatch. */
    project?: string;
    /** Target member's local id inside {@link project}. */
    member?: string;
    /** NAME of the environment variable holding the A2A credential. */
    authEnv?: string;
    /** Credential command (argv, no shell) whose trimmed stdout is the bearer token (G82 1546). */
    tokenCommand?: string[];
    /** G93 1710: the paired-peer inventory row when this member was imported, never declared. */
    imported?: ImportedMemberRow;
    /** `<type>.<action>` globs this member accepts (1581 R2); absent means every registered row. */
    accepts?: readonly string[];
    enabled: boolean;
    /** G95 1748: source-owned member omitted from its source's roster — no new claims, history kept. */
    draining?: true;
    /** True iff the resolved executor's `fsWrite` attestation is `enforced`/`available` (R4). */
    writeCapable: boolean;
    /** The resolved executor's `fsWrite` axis state; missing data is `unknown` (never grants). */
    capabilityState: ExecutionCapabilityState;
    /** Local executor attestation used before a new stage is enqueued. */
    executionCapabilities?: ExecutionCapabilities;
    /**
     * The member's current agent session (0897): the newest
     * `fleet.member-session`/`-reset` ledger row for the instance (reset rows
     * clear the resume id). Absent when the member never ran, when no `openDb`
     * seam is provided, or when the ledger is unreadable — observability
     * degrades, it never fails the resolution.
     */
    session?: MemberSessionObservation;
    /**
     * The member's current lifecycle state (G73 R3, task 1080): the newest
     * `agent.lifecycle.changed` ledger row for the instance — reported by the
     * member's own host hooks. Absent when the member never reported, when no
     * `openDb` seam is provided, or when the ledger is unreadable; observability
     * degrades, it never fails the resolution.
     */
    lifecycle?: MemberLifecycleObservation;
}

/** A resolved project fleet (0835). `missing` names what a caller must fix (R7 — a value, not an exception). */
export interface ResolvedFleet {
    projectPath: string;
    /**
     * The declared fleet switch (`agent.fleet.enabled`, default `false`).
     * Reported by the read surfaces so a disabled fleet is named as disabled
     * rather than as an empty roster (0858 R3/R5); `false` when no section is
     * declared at all.
     */
    enabled: boolean;
    members: ResolvedFleetMember[];
    /** `'no-declaration'` | `'fleet-disabled'` | `'no-enabled-members'`. */
    missing: string[];
    /** Actionable liveness evidence when doctor refresh could not establish a synthesized roster. */
    diagnostics?: string[];
}

/**
 * 0836 R4: orchestrator availability. `missing` (nothing bound — declare one in
 * `agent.fleet`) and `bound-offline` (bound, no live claim — start/heartbeat
 * the instance) are DIFFERENT states with different next actions; never collapse
 * them, never represent either as "0 orchestrators".
 */
export type OrchestratorState = 'bound-online' | 'bound-offline' | 'missing' | 'unresolvable';

/** 0836: the resolved orchestrator binding for a project (a value, not an exception — R5). */
export interface OrchestratorBinding {
    state: OrchestratorState;
    /** Resolved spec id of the bound member (`<slug>-<memberLocalId>`), when the pointer resolves. */
    instanceId?: string;
    /** Current claim holder, when a live claim exists. */
    holderId?: string;
    /** The live claim row, when `bound-online`. */
    claim?: ProjectClaim;
    /**
     * Why: `'no-orchestrator-declared'` (missing), `'no-live-claim'`
     * (bound-offline), or the specific unresolvable reason — an unresolvable
     * pointer is an ERROR state, never a search problem (Q&A: error, never
     * inference).
     */
    reason?: string;
}

// ---------------------------------------------------------------------------
// Shared roster projection (0835) — moved from the retired team service (0860 R3)
// ---------------------------------------------------------------------------

/**
 * The member shape the shared roster projection consumes: the identity fields
 * {@link memberLocalId} derives from, plus the optional per-spec overrides the
 * projection carries onto the generated spec. The project fleet declaration's
 * `FleetMember` (config) is structurally assignable. (0857: the retired team
 * roster union that previously supplied these fields is gone; the fleet
 * declaration is the only member source.)
 */
export interface RosterMember extends MemberIdentity {
    purpose?: string;
    /** A2A member card and credential variable name; mutually exclusive with `executor`. */
    a2a?: string;
    /** Registered local project owning the target member (1395) — the alternative to a literal a2a. */
    project?: string;
    /** Target member's local id inside {@link project}. */
    member?: string;
    authEnv?: string;
    /** Credential command (argv, no shell) whose trimmed stdout is the bearer token (G82 1546). */
    tokenCommand?: string[];
    /** Fleet-only (0835): `false` keeps the derived id but leaves the member out of the derived specs. */
    enabled?: boolean;
}

// ---------------------------------------------------------------------------
// Shared roster projection (0835)
// ---------------------------------------------------------------------------

/** Result of the shared roster projection: specs to upsert + the desired id set. */
export interface RosterProjection {
    toUpsert: AgentSpec[];
    desiredIds: Set<string>;
}

/** Parameters for {@link resolveMemberExecutor}. */
export interface ResolveMemberExecutorParams {
    member: MemberIdentity;
    /** Roster position — error messages only. */
    index: number;
    /** Human label for loud errors, e.g. `Team "devops"` or `Fleet "my-project"`. */
    label: string;
    agentConfig: AgentConfig | undefined;
    /** Layer-1 role → tier map; role-only members resolve through it (0543 R1). */
    roles?: ReadonlyMap<string, AgentRoleDefinition>;
    /** Full roster, so error texts name the member by its frozen-index local id. */
    roster?: readonly MemberIdentity[];
}

/**
 * Resolve one roster member's executor — the SAME funnel `--agent <role>` uses
 * (0835, extracted verbatim from the pre-0835 materializeTeam loop). An
 * executor pin is authoritative (0543 R2, 111 R4: a pin to a disabled profile
 * fails loudly here, before spawn); a role-only member resolves the cheapest
 * tier-eligible executor, or fails naming the fix. Returns both the resolved
 * kind/model (for the spec `type`/`config.model`) and the executor NAME (for
 * the spec `executor` binding, 0537 R1).
 */
export function resolveMemberExecutor(params: ResolveMemberExecutorParams): {
    resolved: ResolvedExecutor;
    executorName: string;
} {
    const { member, index, label, agentConfig, roles, roster } = params;
    if (member.executor !== undefined) {
        let resolved: ResolvedExecutor;
        try {
            resolved = resolveExecutor(member.executor, agentConfig);
        } catch (error) {
            if (error instanceof ExecutorDisabledError) {
                // Verbatim pre-0835-extraction wording: the member names itself
                // by its frozen-index local id (0835 review P4).
                const localId =
                    roster !== undefined ? memberLocalId(member, roster, index) : (member.id ?? member.executor);
                throw new Error(
                    `${label} member "${localId}" pins disabled executor "${member.executor}" — ${error.message}; enable the profile or repin the member`,
                );
            }
            throw error;
        }
        return { resolved, executorName: member.executor };
    }
    const role = member.role;
    // R4 validation rejects neither-role-nor-executor at config load; this is a
    // defensive loud error for unvalidated callers.
    if (role === undefined) {
        throw new Error(
            `${label} member at index ${index} declares neither role nor executor — at least one is required`,
        );
    }
    const roleTier = roles?.get(role)?.tier;
    if (roleTier === undefined) {
        throw new Error(
            `${label} member at index ${index} declares role "${role}" but no Layer-1 role table is available (the role table is threaded only at the CLI / serve boundary)`,
        );
    }
    const eligible = cheapestEligibleExecutors(agentConfig?.executors ?? [], roleTier);
    const winner = eligible[0];
    if (winner === undefined) {
        // 111 R3: distinguish "nothing at that tier" from "all tier-eligible
        // profiles are disabled" so the fix is actionable in one read.
        const disabledEligible = (agentConfig?.executors ?? [])
            .filter(
                (e) =>
                    normalizeExecutorAvailability(e.disabled).disabled && isTierEligible(getExecutorTier(e), roleTier),
            )
            .map((e) => e.name);
        if (disabledEligible.length > 0) {
            throw new Error(
                `${label} member at index ${index}: every tier-eligible executor for role "${role}" (tier ${roleTier}) is disabled (${disabledEligible.join(', ')}) — enable one via agent.executors.<name>.disabled: false`,
            );
        }
        throw new Error(
            `${label} member at index ${index}: no executor configured to serve role "${role}" (tier ${roleTier}) — define executors under agent.executors`,
        );
    }
    return { resolved: { agent: winner.agent, model: winner.model }, executorName: winner.name };
}

/** Parameters for {@link materializeRoster}. */
export interface MaterializeRosterParams {
    /** Spec id prefix AND group tag suffix — the generated id is `<slug>-<localId>`. */
    slug: string;
    /** Human label for loud errors, e.g. `Team "devops"` or `Fleet "my-project"`. */
    label: string;
    /** Full roster, in declaration order — ids derive over it (frozen index, 0835 R3). */
    members: readonly RosterMember[];
    /** Default workspace for members without their own `workspace`. */
    defaultWorkspace: string;
    agentConfig: AgentConfig | undefined;
    /** Layer-1 role → tier map; role-only members resolve through it (0543 R1). */
    roles?: ReadonlyMap<string, AgentRoleDefinition>;
    /**
     * The full roster, for error texts that name a member by its frozen-index
     * local id (0835 review P4). Optional: without it, executor-pinned error
     * texts fall back to `member.id ?? member.executor`.
     */
    roster?: readonly RosterMember[];
}

/**
 * Project one roster into the `spur:generated` agent specs the fleet declares — the
 * declaration is the ONLY authoring surface (G72 R2), so the projection is
 * declaration-only and nothing is written. Id derivation delegates to
 * `memberLocalId` (0543 R3 / 0835 R3 — the frozen-index allocator config-load
 * uses, so a converted roster produces byte-identical ids) and executor
 * resolution delegates to {@link resolveMemberExecutor}.
 */
export function materializeRoster(params: MaterializeRosterParams): RosterProjection {
    const { slug, label, members, defaultWorkspace, agentConfig, roles } = params;
    const desiredIds = new Set<string>();
    const toUpsert: AgentSpec[] = [];

    for (const [index, member] of members.entries()) {
        // 0543 R3 / 0835 R3: ids derive over the FULL roster (frozen index) via
        // the shared allocator — never re-derived per consumer.
        const localId = memberLocalId(member, members, index);
        const composedId = `${slug}-${localId}`;
        desiredIds.add(composedId);

        // 0835 review P3: a disabled member (fleet declarations) keeps its id
        // in the desired set but is NOT resolved against executors — an
        // unresolvable executor on a disabled member must not block launch.
        // (G72 R2: nothing is pruned any more — `FleetService.specs` filters the
        // projection to the enabled subset, so the id simply stays undeclared.)
        if (member.enabled === false) continue;

        if (member.a2a !== undefined || member.project !== undefined) {
            toUpsert.push({
                id: composedId,
                name: member.purpose ?? composedId,
                type: 'a2a',
                workspace: defaultWorkspace,
                purpose: member.purpose && member.purpose.length > 0 ? member.purpose : 'A2A remote agent',
                tags: [`fleet:${slug}`, 'spur:generated'],
                config: {
                    ...(member.a2a !== undefined ? { a2a: member.a2a } : {}),
                    ...(member.project !== undefined ? { project: member.project } : {}),
                    ...(member.member !== undefined ? { member: member.member } : {}),
                    ...(member.authEnv !== undefined ? { authEnv: member.authEnv } : {}),
                    ...(member.tokenCommand !== undefined ? { tokenCommand: member.tokenCommand } : {}),
                    ...(member.role !== undefined ? { role: member.role } : {}),
                },
            });
            continue;
        }

        const { resolved, executorName } = resolveMemberExecutor({
            member,
            index,
            label,
            agentConfig,
            roles,
            roster: members,
        });
        const spec: AgentSpec = {
            id: composedId,
            name: member.purpose ?? composedId,
            type: resolved.agent,
            // Executor binding (0537 R1): carry the configured executor name
            // beside the coding-agent kind so drain can resolve back through
            // `resolveExecutor`'s executor-first lookup. For a role-only member
            // this is the RESOLVED executor entry (0543 R1). `type` stays:
            // AiRunner resolves the runner from it, and pre-existing specs
            // carry only `type` (drain falls back to it).
            executor: executorName,
            // 1078 R3: the roster carries no `workspace` — `FleetMemberSchema` never populated it,
            // so this was always the default. The retired field's dead reads are gone with it.
            workspace: defaultWorkspace,
            purpose: member.purpose && member.purpose.length > 0 ? member.purpose : `${resolved.agent} agent`,
            tags: [`fleet:${slug}`, 'spur:generated'],
            config: {
                ...(resolved.model !== undefined ? { model: resolved.model } : {}),
                // Layer-1 role (0538 R3): carried beside the executor binding so
                // routing reads it off the spec (0543 R1 — the role and the
                // resolved executor name are BOTH recorded).
                ...(member.role !== undefined ? { role: member.role } : {}),
            },
        };
        toUpsert.push(spec);
    }

    return { toUpsert, desiredIds };
}

// ---------------------------------------------------------------------------
// FleetService
// ---------------------------------------------------------------------------

/** Result of merging hand-authored on-disk specs with the declared fleet specs (G72 R2). */
export interface AgentSpecMergeResult {
    /** Hand-authored specs first, then declared fleet specs (declaration wins an id clash). */
    specs: AgentSpec[];
    /** Ids where the declared fleet spec replaced a hand-authored on-disk spec. */
    shadowed: string[];
}

/**
 * Merge the project's addressable agent specs (G72 R2): hand-authored specs on disk
 * plus the declared `agent.fleet` specs, which win on an id clash. A stale
 * fleet-generated file left in `.spur/agents/` from before the derivation change is
 * ignored — the declaration is the source of truth, so a leftover file can never
 * shadow the config. Pure and order-stable; the caller owns the warning.
 */
export function mergeAgentSpecs(
    diskSpecs: readonly AgentSpec[],
    fleetSpecs: readonly AgentSpec[],
): AgentSpecMergeResult {
    const byId = new Map<string, AgentSpec>();
    for (const spec of diskSpecs) {
        if (spec.tags?.includes('fleet:generated')) continue;
        byId.set(spec.id, spec);
    }
    const shadowed: string[] = [];
    for (const spec of fleetSpecs) {
        if (byId.has(spec.id)) shadowed.push(spec.id);
        byId.set(spec.id, spec);
    }
    return { specs: [...byId.values()], shadowed };
}

/** One imported peer-inventory member as a resolved fleet roster row (G93 1710). */
function importedResolvedMember(row: ImportedMemberRow): ResolvedFleetMember {
    return {
        instanceId: row.instanceId,
        executor: '',
        remote: true,
        enabled: true,
        writeCapable: false,
        capabilityState: 'unavailable',
        imported: row,
    };
}

/** One imported member as a listed agent spec carrying its peer origin and availability (G93 1710 R1). */
function importedMemberSpec(row: ImportedMemberRow, workspace: string): AgentSpec {
    return {
        id: row.instanceId,
        name: row.instanceId,
        type: 'a2a',
        workspace,
        purpose: `imported from peer "${row.peerName}"`,
        tags: ['spur:generated', 'fleet:imported'],
        config: {
            origin: row.peerName,
            available: row.available,
            ...(row.unavailableReason === undefined ? {} : { unavailableReason: row.unavailableReason }),
        },
    };
}

/**
 * Application-layer read/resolve for a project's fleet (`agent.fleet` in the
 * project's `.spur/config.yaml`, 0835 carrier moved by 0858 R3). The declaration
 * is the ONLY authoring surface for a project fleet: {@link FleetService.specs}
 * derives the member specs from it and nothing is written into `.spur/agents/`
 * (G72 R2 — instances are derived, not stored). Ids derive through the shared
 * `memberLocalId` allocator (R3) and write capability reads the executor's
 * `fsWrite` attestation, never the role name (R4).
 */
/** G95 1754: one trusted capacity observation for a managed member. */
export interface ManagedCapacityObservation {
    /** Member instance id the observation describes. */
    member: string;
    /** When the observation was taken (epoch ms). */
    observedAt: number;
    /** Exclusive freshness boundary; `observedAt <= now < validUntil` is fresh. */
    validUntil: number;
    /** Available slots; null/absent/non-finite = unknown usage. */
    availableSlots?: number | null;
    /** Workspace the capacity was observed for. */
    workspace?: string | null;
}

/** Input for {@link FleetService.resolveManagedTarget}. */
export interface ResolveManagedTargetRequest {
    /** Logical bot id requested by the caller. */
    logicalTarget: string;
    /** Stable client message id — the replay key for the recorded decision. */
    messageId: string;
    /** Authenticated caller id the policy is evaluated for. */
    callerId: string;
    /** Preferred workspace (matched before instance id ordering). */
    intendedWorkspace?: string;
    /** Pinned member instance id; rejected busy/denied without fallback. */
    pinnedMember?: string;
}

/** One ranked candidate (authorized, eligible, not draining or actively claimed). */
export interface ManagedCandidateRank {
    member: string;
    freshness: 'fresh' | 'unknown';
    availableSlots: number | null;
    unknownReason?: 'missing' | 'stale' | 'future' | 'invalid';
    observedAt: number | null;
    ageMs: number | null;
    workspaceMatch: boolean;
}

/** The recorded target decision. `selected: null` means the caller must stop (no fallback). */
export interface ManagedTargetDecision {
    selected: string | null;
    reason: string;
    /** Unknown usage is never reported as zero: null + `unknownReason` instead. */
    availableSlots: number | null;
    unknownReason?: 'missing' | 'stale' | 'future' | 'invalid';
    observationAt: number | null;
    ageMs: number | null;
    evaluatedAt: number;
    replayed: boolean;
    candidates: ManagedCandidateRank[];
}

/** Project fleet service: declaration reads, address resolution and (1754) managed target ranking. */
export class FleetService {
    private readonly ctx: FleetServiceContext;
    private readonly fs: FileSystem;
    private readonly registry: ProjectRegistry;
    /** Service-lifetime liveness evidence for a synthesized roster (1555 R3). */
    private executorHealth: FleetExecutorHealth | undefined;

    constructor(ctx: FleetServiceContext) {
        this.ctx = ctx;
        this.fs = ctx.fs;
        this.registry = ctx.registry ?? new ProjectRegistry();
    }

    /**
     * Read the project's merged `agent.fleet` section, or `null` when the
     * project declares none (R7).
     *
     * 0858 R3: the section comes from the project's MERGED config through the
     * config seam (`reloadAgentConfig` at launch boundaries, else the threaded
     * `spurConfig`), not from a file — one carrier, one read path. An invalid
     * section never reaches here: `loadSpurConfig` fails the load naming every
     * issue with its `agent.fleet.*` path (R8), so "absent" and "invalid" are
     * different outcomes rather than a silently empty fleet.
     */
    async load(projectPath: string): Promise<AgentFleet | null> {
        // The path is still normalized for callers whose read follows with a
        // project-scoped query; the section itself is config-scoped (one server
        // serves one project, and the CLI resolves the merged config of `cwd`).
        normalizeProjectPath(projectPath);
        const config = await this.effectiveConfig();
        const fleet = config?.agent?.fleet ?? null;
        // 1581 R2: a declared allowlist entry that matches no registered SpurOp is a config error,
        // not an empty allowlist — it would silently accept nothing (or everything) forever.
        for (const member of fleet?.members ?? []) {
            const problem = validateAcceptGlobs(member.accepts);
            if (problem === null) continue;
            throw new ValidationError(
                `agent.fleet member "${member.id ?? member.role ?? member.executor ?? '?'}": ${problem}`,
            );
        }
        return fleet;
    }

    /**
     * Member ADDRESSES only, without executor resolution (feature G9 task 1336).
     *
     * The A2A listener publishes a card for each declared member and queues work to its inbox
     * address; it never runs the member, so it must not fail on a config problem that belongs to
     * the member's own launch (`resolve` throws when a pinned executor is globally disabled).
     * Same slug and same `memberLocalId` allocator as `resolve`, so the address a caller sees is
     * the address the member loop claims.
     */
    async memberAddresses(projectPath: string): Promise<
        {
            instanceId: string;
            localId?: string;
            executor: string;
            enabled: boolean;
            /** G95 1750: managed-access policy reference from the declaration. */
            policyRef?: string;
            /** G95 1751: logical bot group and advertised capabilities for the scoped listing. */
            logicalBotId?: string;
            capabilities?: readonly string[];
            /** G95 1748: draining members keep their address and history but accept no new claim. */
            draining?: true;
            remote?: true;
            /** 1656 R3: pull-lane member advertised with the worker-pull extension. */
            pull?: true;
            role?: string;
            purpose?: string;
            accepts?: readonly string[];
        }[]
    > {
        const normalized = normalizeProjectPath(projectPath);
        const declaration = await this.load(normalized);
        if (declaration === null) return [];
        const slug = await this.projectSlug(normalized);
        // 1555 R2: a synthesized roster must be SERVED, not only resolved — the served address/card
        // set is what a remote caller and the A2A listener read.
        // 1555 R2: no config read on this path unless synthesis is actually required — an explicit
        // roster must project exactly as declared, and a config load must not become a new way for
        // the served addresses to fail.
        const effective = await this.effectiveMembers(declaration);
        if (effective.diagnostic !== undefined) this.ctx.output?.error(effective.diagnostic);
        const members = effective.members;
        return members.map((member, index) => ({
            instanceId: `${slug}-${memberLocalId(member, members, index)}`,
            localId: memberLocalId(member, members, index),
            executor: member.executor ?? '',
            enabled: member.enabled !== false,
            ...(member.managed?.draining === true ? { draining: true as const } : {}),
            ...(member.managed?.policyRef === undefined ? {} : { policyRef: member.managed.policyRef }),
            ...(member.managed?.logicalBotId === undefined ? {} : { logicalBotId: member.managed.logicalBotId }),
            ...(member.managed?.capabilities === undefined ? {} : { capabilities: member.managed.capabilities }),
            ...(member.a2a !== undefined || member.project !== undefined ? { remote: true as const } : {}),
            ...(member.remote === 'pull' ? { pull: true as const } : {}),
            // 1421 R4: the A2A card's skill derives from the declaration, so the address carries
            // the declared role and purpose the card projects.
            ...(member.role === undefined ? {} : { role: member.role }),
            ...(member.purpose === undefined ? {} : { purpose: member.purpose }),
            ...(member.accepts === undefined ? {} : { accepts: member.accepts }),
        }));
    }

    /**
     * The roster every read path must use (1555 R2, F2).
     *
     * The post-release review found `resolve` synthesizing members from doctor while `memberAddresses`
     * and the generated specs still projected the EMPTY declaration — so an advertised automatic roster
     * had no startable specs and no servable addresses. One helper, three callers, one answer.
     *
     * Explicit declarations win unchanged (including disabled-member index preservation); synthesis
     * happens only for an empty `members` with `autoSynthesizeFromDoctor: true`, and it never rewrites
     * config or materializes agent files.
     */
    private async effectiveMembers(
        declaration: AgentFleet,
        loadedAgentConfig?: AgentConfig,
    ): Promise<{ members: AgentFleet['members']; diagnostic?: string }> {
        if (declaration.members.length > 0 || declaration.autoSynthesizeFromDoctor !== true) {
            return { members: declaration.members };
        }
        // Synthesis is the only path that needs config, so it is the only path that loads it.
        const agentConfig = loadedAgentConfig ?? (await this.effectiveConfig())?.agent;
        const enabledExecutors = (agentConfig?.executors ?? []).filter((executor) => executor.disabled !== true);
        if (enabledExecutors.length === 0) return { members: [] };
        let healthy: readonly string[];
        let diagnostic: string | undefined;
        if (this.ctx.healthyExecutors !== undefined) {
            try {
                healthy = await this.ctx.healthyExecutors();
            } catch (error) {
                diagnostic = `doctor refresh failed for configured executors: ${error instanceof Error ? error.message : String(error)}`;
                return { members: [], diagnostic };
            }
        } else {
            this.executorHealth ??= this.ctx.executorHealth ?? new FleetExecutorHealth({ fileSystem: this.fs });
            healthy = await this.executorHealth.healthy(agentConfig?.executors);
            if (this.executorHealth.lastDiagnostic !== null) diagnostic = this.executorHealth.lastDiagnostic;
        }
        const healthySet = new Set(healthy);
        const candidates = enabledExecutors.filter((executor) => healthySet.has(executor.name));
        return {
            members: candidates.map((executor, index) => ({
                id: executor.name,
                executor: executor.name,
                role: index === 0 ? 'coder' : 'reviewer',
                enabled: true,
            })),
            ...(diagnostic === undefined ? {} : { diagnostic }),
        };
    }

    /**
     * Resolve the declaration against config: stable instance ids (R3, via the
     * shared `memberLocalId` allocator), executor resolution through the same
     * pinned-or-tier-ladder funnel teams use, the resolved model that funnel
     * yields (0857 R5), and `fsWrite`-attested write capability (R4). A missing declaration or an all-disabled roster resolves
     * cleanly with `missing` naming the fix (R7) — it does not throw. Disabled
     * members keep their derived id (index preservation) but are not resolved
     * against executors.
     */
    async resolve(projectPath: string): Promise<ResolvedFleet> {
        const normalized = normalizeProjectPath(projectPath);
        const declaration = await this.load(normalized);
        if (declaration === null) {
            return { projectPath: normalized, enabled: false, members: [], missing: ['no-declaration'] };
        }
        const fleetEnabled = declaration.enabled;

        const config = await this.effectiveConfig();
        const agentConfig: AgentConfig | undefined = config?.agent;
        // 1555 R2: ONE effective roster — the explicit declaration, or the synthesized one — shared
        // by resolution, the served addresses and the generated specs.
        const effective = await this.effectiveMembers(declaration, agentConfig);
        if (effective.diagnostic !== undefined) this.ctx.output?.error(effective.diagnostic);
        const members = effective.members;
        const enabledIndexes = new Set(members.flatMap((m, i) => (m.enabled !== false ? [i] : [])));
        const slug = await this.projectSlug(normalized);

        const resolvedMembers: ResolvedFleetMember[] = [];
        for (const [index, member] of members.entries()) {
            // R3: ids derive over the FULL roster (disabled members preserve
            // their index) via the shared allocator — never re-derived here.
            const instanceId = `${slug}-${memberLocalId(member, members, index)}`;
            if (!enabledIndexes.has(index)) {
                resolvedMembers.push({
                    instanceId,
                    localId: memberLocalId(member, members, index),
                    ...(member.role !== undefined ? { role: member.role } : {}),
                    ...(member.remote === 'pull' ? { remote: 'pull' as const } : {}),
                    executor: member.executor ?? '',
                    ...(member.a2a !== undefined ? { a2a: member.a2a } : {}),
                    ...(member.project !== undefined ? { project: member.project } : {}),
                    ...(member.member !== undefined ? { member: member.member } : {}),
                    ...(member.authEnv !== undefined ? { authEnv: member.authEnv } : {}),
                    ...(member.tokenCommand !== undefined ? { tokenCommand: member.tokenCommand } : {}),
                    ...(member.accepts !== undefined ? { accepts: member.accepts } : {}),
                    ...(member.a2aEnv !== undefined ? { a2aEnv: member.a2aEnv } : {}),
                    enabled: false,
                    writeCapable: false,
                    capabilityState: 'unknown',
                });
                continue;
            }
            // 1656 R3: a `remote: 'pull'` member has no local executor and no push transport; its
            // bound worker claims work from the hub inbox, so resolveMemberExecutor must not see it.
            if (member.remote === 'pull') {
                resolvedMembers.push({
                    instanceId,
                    localId: memberLocalId(member, members, index),
                    ...(member.role !== undefined ? { role: member.role } : {}),
                    executor: '',
                    remote: 'pull',
                    ...(member.purpose !== undefined ? { purpose: member.purpose } : {}),
                    ...(member.accepts !== undefined ? { accepts: member.accepts } : {}),
                    enabled: true,
                    writeCapable: false,
                    capabilityState: 'unknown',
                });
                continue;
            }
            // A2A-shaped members (a literal card, or a project address from 1395) need no local
            // executor: they are driven by the remote card, so resolveMemberExecutor must not see them.
            if (member.a2a !== undefined || member.project !== undefined) {
                resolvedMembers.push({
                    instanceId,
                    localId: memberLocalId(member, members, index),
                    ...(member.role !== undefined ? { role: member.role } : {}),
                    executor: '',
                    ...(member.a2a !== undefined ? { a2a: member.a2a } : {}),
                    ...(member.a2aEnv !== undefined ? { a2aEnv: member.a2aEnv } : {}),
                    ...(member.project !== undefined ? { project: member.project } : {}),
                    ...(member.member !== undefined ? { member: member.member } : {}),
                    ...(member.authEnv !== undefined ? { authEnv: member.authEnv } : {}),
                    ...(member.tokenCommand !== undefined ? { tokenCommand: member.tokenCommand } : {}),
                    ...(member.accepts !== undefined ? { accepts: member.accepts } : {}),
                    enabled: true,
                    ...(member.gtdGitRemote === undefined ? {} : { gtdGitRemote: member.gtdGitRemote }),
                    writeCapable: false,
                    capabilityState: 'unavailable',
                });
                continue;
            }
            const { executorName, resolved: resolvedExecutor } = resolveMemberExecutor({
                roster: members,
                member,
                index,
                label: `Fleet "${slug}"`,
                agentConfig,
                roles: this.ctx.roles ?? resolveAgentRoles(agentConfig),
            });
            // R4: write capability is read from the RESOLVED executor profile's
            // `fsWrite` attestation (0706 vocabulary as-is). `enforced` or
            // `available` grants; `unavailable`, `unknown`, and an absent
            // axis/profile all yield false — missing data never grants. The
            // role name is never consulted.
            const executionCapabilities = agentConfig?.executors?.find(
                (executor) => executor.name === executorName,
            )?.executionCapabilities;
            const capabilityState: ExecutionCapabilityState = executionCapabilities?.axes.fsWrite?.state ?? 'unknown';
            resolvedMembers.push({
                instanceId,
                localId: memberLocalId(member, members, index),
                ...(member.role !== undefined ? { role: member.role } : {}),
                executor: executorName,
                ...(resolvedExecutor.model !== undefined ? { model: resolvedExecutor.model } : {}),
                ...(member.accepts !== undefined ? { accepts: member.accepts } : {}),
                enabled: true,
                writeCapable: capabilityState === 'enforced' || capabilityState === 'available',
                capabilityState,
                ...(executionCapabilities === undefined ? {} : { executionCapabilities }),
            });
        }
        // G95 1748: a source-owned member omitted from its roster drains — resolution keeps its
        // identity (history, sessions, lifecycle join) and only new dispatch is excluded.
        members.forEach((member, index) => {
            const resolved = resolvedMembers[index];
            if (member.managed?.draining === true && resolved !== undefined) resolved.draining = true;
        });

        // 0897: join the runtime session state (ledger rows written by the
        // member's own loop) onto the declaration-resolved roster. Best-effort:
        // an unreadable ledger omits `session` rather than failing the snapshot.
        if (this.ctx.openDb !== undefined && resolvedMembers.length > 0) {
            try {
                const sessions = await readMemberSessions(
                    await this.ctx.openDb(normalized),
                    resolvedMembers.map((m) => m.instanceId),
                );
                for (const member of resolvedMembers) {
                    const session = sessions.get(member.instanceId);
                    if (session !== undefined) member.session = session;
                }
            } catch {
                // Degrade: no db, unreadable ledger — members keep no session field.
            }
            // G73 R3 (1080): join the reported lifecycle state the same way. Same
            // degradation contract — a member with no report carries no field.
            try {
                const lifecycles = await readLifecycle(
                    await this.ctx.openDb(normalized),
                    resolvedMembers.map((m) => m.instanceId),
                );
                for (const member of resolvedMembers) {
                    const lifecycle = lifecycles.get(member.instanceId);
                    if (lifecycle !== undefined) member.lifecycle = lifecycle;
                }
            } catch {
                // Degrade: no db, unreadable ledger — members keep no lifecycle field.
            }
        }

        const missing: string[] = [];
        // 0858 R3/R5: a disabled fleet still RESOLVES its roster (the Board must be
        // able to explain why nothing runs) but is named as disabled, which is a
        // different state from an empty roster.
        if (!fleetEnabled) missing.push('fleet-disabled');
        if (!members.some((m) => m.enabled !== false)) missing.push('no-enabled-members');
        return {
            projectPath: normalized,
            enabled: fleetEnabled,
            members: resolvedMembers,
            missing,
            ...(effective.diagnostic === undefined ? {} : { diagnostics: [effective.diagnostic] }),
        };
    }

    /**
     * 0836: resolve the project's orchestrator binding (R1, R2, R4, R5). The
     * declaration's `orchestrator` pointer names a member by its `memberLocalId`
     * (the declaration-level id operators author); the binding carrier is that
     * member's existing `role: 'planner'` + `purpose: 'orchestrator'` — no new
     * role value, no new schema field (R2). Both are ASSERTED here: a pointer
     * that does not resolve to an enabled planner-role member carrying
     * `purpose: 'orchestrator'` is `unresolvable` — refusing to guess is the
     * point, a mis-typed pointer must not silently promote "the only planner"
     * (the resulting orchestrator would hold the write slot).
     *
     * Precedence, first match wins: (1) no declaration or pointer → `missing`;
     * (2) unknown / disabled / wrong-role / wrong-purpose pointer →
     * `unresolvable`; (3) member resolves but no live `project_claims` row for
     * `slot='orchestrator'` → `bound-offline`; (4) live claim → `bound-online`.
     * Returns a value, never throws, for every declarative state (R5) — the
     * only throw is a missing `openDb` seam, which is a wiring error.
     */
    async resolveOrchestrator(projectPath: string): Promise<OrchestratorBinding> {
        const normalized = normalizeProjectPath(projectPath);
        const declaration = await this.load(normalized);
        const pointer = declaration?.orchestrator;
        if (declaration === null || pointer === undefined) {
            return { state: 'missing', reason: 'no-orchestrator-declared' };
        }
        const members = declaration.members;
        const localIds = members.map((m, i) => memberLocalId(m, members, i));
        const index = localIds.indexOf(pointer);
        if (index === -1) {
            return {
                state: 'unresolvable',
                reason: `unknown-member:${pointer} (declared member ids: ${localIds.join(', ') || 'none'})`,
            };
        }
        const member = members[index];
        const instanceId = `${await this.projectSlug(normalized)}-${pointer}`;
        if (member === undefined) {
            return { state: 'unresolvable', instanceId, reason: `unknown-member:${pointer}` };
        }
        if (member.enabled === false) {
            return { state: 'unresolvable', instanceId, reason: `member-disabled:${pointer}` };
        }
        if (member.role !== 'planner') {
            return {
                state: 'unresolvable',
                instanceId,
                reason: `wrong-role:${pointer} (role=${member.role ?? 'none'} — the orchestrator binding carrier is a planner-role member)`,
            };
        }
        if (member.purpose !== 'orchestrator') {
            return {
                state: 'unresolvable',
                instanceId,
                reason: `missing-purpose:${pointer} (purpose=${member.purpose ?? 'unset'} — expected 'orchestrator')`,
            };
        }
        if (this.ctx.openDb === undefined) {
            throw new Error(
                `FleetService.resolveOrchestrator cannot read project_claims without FleetServiceContext.openDb — provide a per-project db adapter factory (project: ${normalized})`,
            );
        }
        const db = await this.ctx.openDb(normalized);
        const claim = await new ProjectClaimDao(db).get(normalized, 'orchestrator');
        if (claim === null || claim.expiresAt <= Date.now()) {
            return { state: 'bound-offline', instanceId, reason: 'no-live-claim' };
        }
        if (claim.holderId !== instanceId) {
            return { state: 'bound-offline', instanceId, reason: `claim-holder-mismatch:${claim.holderId}` };
        }
        return { state: 'bound-online', instanceId, holderId: claim.holderId, claim };
    }

    /**
     * The fleet's declared specs: one `spur:generated` spec per ENABLED member (ids
     * derived over the full roster so disabled members preserve everyone's index).
     *
     * Derived, never written (G72 R2 / ADR-086 A3): `.spur/agents/` holds
     * hand-authored specs only, and a member's runtime instance comes from
     * `agent.fleet` plus occupancy. Ids are validated here so a registry display
     * name that cannot form an agent id fails loudly at the read boundary.
     *
     * Returns `[]` — never an exception — when the project declares no
     * `agent.fleet`, the fleet is disabled, or no member is enabled: this is a read
     * projection consumed by role/addressee resolution on projects that may have no
     * fleet at all. A launch boundary asserts its own ground truth
     * ({@link FleetService.assertLaunchGroundTruth}, R6) before starting anything.
     */
    async specs(projectPath: string): Promise<AgentSpec[]> {
        const normalized = normalizeProjectPath(projectPath);
        const declaration = await this.load(normalized);
        if (declaration === null) return [];

        const resolved = await this.resolve(normalized);
        const enabled = resolved.members.filter((m) => m.enabled);
        if (!resolved.enabled || enabled.length === 0) return [];

        const slug = await this.projectSlug(normalized);
        const config = await this.effectiveConfig();

        // Shared roster projection (0835): ids over the FULL roster — disabling a
        // member retires its spec without freeing its id index.
        const projection = materializeRoster({
            slug,
            label: `Fleet "${slug}"`,
            members: (await this.effectiveMembers(declaration, config?.agent)).members,
            defaultWorkspace: normalized,
            agentConfig: config?.agent,
            roles: this.ctx.roles ?? resolveAgentRoles(config?.agent),
        });
        // Generated-spec namespace (0835 review P2; 0860 R3): fleet specs carry
        // the `fleet:generated` marker plus a `fleet:<slug>` group tag, so a stale
        // generated file left on disk stays identifiable and never shadows config
        // (G72 R2).
        for (const spec of projection.toUpsert) {
            spec.tags = [`fleet:${slug}`, 'spur:generated', 'fleet:generated'];
        }
        const enabledIds = new Set(enabled.map((m) => m.instanceId));
        const specs = projection.toUpsert.filter((s) => enabledIds.has(s.id));
        // The registry display name is the id prefix; a name that cannot form a
        // valid agent id fails here, naming the fix, before anything resolves it.
        for (const spec of specs) {
            try {
                validateAgentId(spec.id);
            } catch (error) {
                throw new Error(
                    `Fleet "${slug}" cannot form a valid spec id "${spec.id}" (the registry display name is the id prefix) — rename the registry entry (spur projects add --name): ${error instanceof Error ? error.message : String(error)}`,
                );
            }
        }
        return specs;
    }

    // -------------------------------------------------------------------------
    // Internals
    // -------------------------------------------------------------------------

    /** Effective merged config — fresh reload at launch boundaries (0799 R3 parity). */
    private async effectiveConfig(): Promise<SpurConfig | null> {
        return this.ctx.reloadAgentConfig !== undefined
            ? await this.ctx.reloadAgentConfig()
            : (this.ctx.spurConfig ?? null);
    }

    /**
     * The spec-id prefix: the registry entry `name` for a registered project,
     * else the path basename (0835 Design — the existing team id for a
     * converted project; G64/0847 owns the conversion mapping).
     */
    private async projectSlug(normalized: string): Promise<string> {
        const entry = await this.registry.getByPath(normalized);
        return entry?.name ?? basename(normalized);
    }

    /**
     * Assign a task to an agent via {@link TaskService.assign} and emit `task.assigned`.
     */
    async assignTask(taskId: string, agentId: string, projectPath?: string): Promise<void> {
        validateAgentId(agentId);
        const tasks = this.ctx.tasks;
        if (tasks === undefined) {
            throw new Error('assignTask requires the TaskService seam (1078 R2) — wire `tasks` on FleetServiceContext');
        }
        await tasks.assign(taskId, agentId);
        const root = projectPath ?? this.ctx.cwd ?? process.cwd();
        const agentType = await this.resolveAgentType(agentId, join(root, '.spur', 'agents'));
        this.emitTaskAssignedEvent({
            memberId: agentId,
            agentType,
            outcome: 'assigned',
            taskId,
        });
    }

    /**
     * Create and persist an agent spec at `.spur/agents/<id>.yaml`.
     */
    async createAgentSpec(input: AgentSpecInput, projectPath?: string): Promise<AgentSpec> {
        validateAgentId(input.id);
        const root = projectPath ?? this.ctx.cwd ?? process.cwd();
        const configDir = join(root, '.spur', 'agents');
        if ((await this.load(root)) !== null || input.tags?.some((tag) => tag.startsWith('fleet:'))) {
            await this.assertLaunchGroundTruth(input.workspace ?? root);
        }
        const existing = (await loadAgentSpecs(configDir)).find((spec) => spec.id === input.id);
        if (existing !== undefined) {
            throw new Error(`Agent spec already exists: ${input.id}`);
        }
        const spec: AgentSpec = {
            id: input.id,
            name: input.name ?? input.id,
            type: input.type,
            ...(input.executor !== undefined ? { executor: input.executor } : {}),
            workspace: input.workspace ?? root,
            purpose: input.purpose && input.purpose.length > 0 ? input.purpose : `${input.type} agent`,
            tags: input.tags ?? [],
            config: input.config ?? {},
            ...(input.autoStart !== undefined ? { autoStart: input.autoStart } : {}),
        };
        await saveAgentSpec(spec, configDir);
        return spec;
    }

    /**
     * List addressable agent specs: `.spur/agents/` plus declared `agent.fleet` members.
     */
    async listAgentSpecs(projectPath?: string): Promise<AgentSpec[]> {
        const root = projectPath ?? this.ctx.cwd ?? process.cwd();
        const configDir = join(root, '.spur', 'agents');
        const disk = await loadAgentSpecs(configDir);
        const declaredSpecs = await this.specs(root);
        const { specs, shadowed } = mergeAgentSpecs(disk, declaredSpecs);
        for (const id of shadowed) {
            this.ctx.output?.error(`agent spec "${id}" under .spur/agents/ is shadowed by the agent.fleet declaration`);
        }
        // G93 1710 R1: imported members join the listing read with origin and availability; a local
        // (declared or hand-authored) id wins a conflict, so imported rows never shadow local specs.
        const taken = new Set([...disk.map((spec) => spec.id), ...specs.map((spec) => spec.id)]);
        const resolvedDeclared = (await this.resolve(root)).members;
        const importedSpecs = this.importedRows(resolvedDeclared)
            .filter((row) => !taken.has(row.instanceId))
            .map((row): AgentSpec => importedMemberSpec(row, root));
        return [...specs, ...importedSpecs].filter((spec) => {
            if (!isReservedInboxId(spec.id)) return true;
            this.ctx.output?.error(`agent spec "${spec.id}" uses a reserved inbox identity and is ignored`);
            return false;
        });
    }

    /**
     * List the project's declared fleet members plus members imported from paired peers
     * (G93 1710 R1): an imported row carries its peer origin and availability at read time. A declared
     * id wins a conflict, and imported rows resolve to the local gateway route on dispatch.
     */
    async listFleetMembers(projectPath?: string): Promise<ResolvedFleetMember[]> {
        const root = projectPath ?? this.ctx.cwd ?? process.cwd();
        const declared = (await this.resolve(root)).members;
        return [...declared, ...this.importedRows(declared).map((row) => importedResolvedMember(row))];
    }

    /**
     * G95 1748: preview a source-owned roster reconcile against the project declaration. Read-only;
     * never touches unmanaged members (mixed rosters reconcile idempotently) and rejects a stale
     * `expectedRevision`. See `packages/config/src/managed-fleet.ts` for the decision rules.
     */
    async planManagedFleet(
        projectPath: string,
        request: Omit<ManagedFleetRequest, 'projectPath'>,
    ): Promise<ManagedFleetPlan> {
        const normalized = normalizeProjectPath(projectPath);
        return planManagedFleet({ ...request, projectPath: normalized });
    }

    /** G95 1748: apply a reconcile under the shared config transaction (re-read, re-plan, reject stale). */
    async applyManagedFleet(
        projectPath: string,
        request: Omit<ManagedFleetRequest, 'projectPath' | 'expectedRevision'> & { expectedRevision: string },
    ): Promise<ManagedFleetApplyResult> {
        const normalized = normalizeProjectPath(projectPath);
        await this.load(normalized);
        return applyManagedFleetTransaction({ ...request, projectPath: normalized });
    }

    /**
     * G95 1748: explicit retirement of a drained owned declaration. Refuses while an active pull
     * claim exists (settlement must land first); history and the active attempt are preserved.
     */
    async retireManagedMember(
        projectPath: string,
        input: { sourceOwner: string; expectedRevision: string; id: string },
    ): Promise<ManagedFleetApplyResult> {
        const normalized = normalizeProjectPath(projectPath);
        const instanceId = `${await this.projectSlug(normalized)}-${input.id}`;
        const db = await this.requireDb(normalized);
        const active = await new WorkerPullClaimDao(db).listActiveByMember(normalized, instanceId);
        if (active.length > 0) {
            throw new ManagedFleetError(
                'MEMBER_ACTIVE',
                `fleet member "${input.id}" still has ${active.length} active claim(s) — settle them before retirement`,
            );
        }
        return retireManagedFleetMember({ ...input, projectPath: normalized });
    }

    /**
     * G95 1754: resolve a logical managed target deterministically. A duplicate message id returns
     * the RECORDED decision after reauthorizing it (no re-ranking). New work intersects the caller's
     * policy, enabled/draining state, proven capability (accepts), receiver transport and current
     * claim occupancy, excludes freshly exhausted members, then orders: fresh before unknown,
     * descending available slots, workspace match, ascending instance id (code-unit). Unknown usage
     * stays unknown (null + reason), never zero. A pinned busy/denied member is rejected without
     * fallback; no remaining candidate returns `unavailable`.
     */
    async resolveManagedTarget(
        projectPath: string,
        request: ResolveManagedTargetRequest,
    ): Promise<ManagedTargetDecision> {
        const normalized = normalizeProjectPath(projectPath);
        const now = Date.now();
        const members = (await this.memberAddresses(normalized)).filter((member) => member.enabled);
        const ledgerKey = `managed-target:${request.logicalTarget}:${request.messageId}`;

        // Authorize one candidate against the caller's trusted managed policy (deny = hidden).
        const policyAllows = async (instanceId: string, policyRef: string | undefined): Promise<boolean> => {
            if (policyRef === undefined) return true;
            const policy = await this.managedPolicy(policyRef);
            const decision = authorizeManagedAccess({
                principal: request.callerId,
                claimedSender: request.callerId,
                destination: instanceId,
                intent: 'request',
                policyRef,
                policy,
            });
            return decision.allowed;
        };

        // Duplicate message id: reauthorize the recorded selection, then return it unchanged.
        const existing = await this.recordedTargetDecision(normalized, ledgerKey);
        if (existing !== null) {
            const recorded = JSON.parse(existing.receiptJson) as ManagedTargetDecision;
            const member = members.find((candidate) => candidate.instanceId === recorded.selected);
            if (
                recorded.selected !== null &&
                member !== undefined &&
                !(await policyAllows(member.instanceId, member.policyRef))
            ) {
                return {
                    selected: null,
                    reason: 'destination-denied',
                    availableSlots: null,
                    unknownReason: inferredUnknownReason(recorded),
                    observationAt: recorded.observationAt,
                    ageMs: recorded.ageMs,
                    evaluatedAt: now,
                    replayed: false,
                    candidates: recorded.candidates,
                };
            }
            return { ...recorded, replayed: true };
        }

        const group = members.filter((member) => member.logicalBotId === request.logicalTarget);
        if (group.length === 0 && request.pinnedMember === undefined) {
            return {
                selected: null,
                reason: 'not-a-target',
                availableSlots: null,
                observationAt: null,
                ageMs: null,
                evaluatedAt: now,
                replayed: false,
                candidates: [],
            };
        }
        const isBusy = async (instanceId: string): Promise<boolean> => {
            const db = await this.requireDb(normalized);
            const active = await new WorkerPullClaimDao(db).listActiveByMember(normalized, instanceId);
            return active.length > 0;
        };
        const denial = (reason: string): ManagedTargetDecision => ({
            selected: null,
            reason,
            availableSlots: null,
            ...(request.pinnedMember === undefined ? {} : {}),
            observationAt: null,
            ageMs: null,
            evaluatedAt: now,
            replayed: false,
            candidates: [],
        });

        // A pinned target never falls back to another member.
        if (request.pinnedMember !== undefined) {
            const pinned = members.find((member) => member.instanceId === request.pinnedMember);
            if (pinned === undefined) return denial('pinned-not-found');
            if (pinned.draining === true) return denial('pinned-draining');
            if (!(await policyAllows(pinned.instanceId, pinned.policyRef))) return denial('destination-denied');
            if (await isBusy(pinned.instanceId)) return denial('pinned-busy');
            const observations = (await this.ctx.capacityObservations?.()) ?? [];
            const ranked = this.rankManagedCandidates([pinned], observations, request.intendedWorkspace, now);
            if (ranked.length === 0) return denial('pinned-busy');
            const winner = ranked[0] as ManagedCandidateRank;
            if (winner.freshness === 'fresh' && winner.availableSlots === 0) return denial('pinned-busy');
            const decision: ManagedTargetDecision = {
                selected: pinned.instanceId,
                reason:
                    winner.freshness === 'fresh'
                        ? 'pinned-eligible'
                        : `pinned-unknown-capacity:${winner.unknownReason ?? 'missing'}`,
                availableSlots: winner.availableSlots,
                ...(winner.unknownReason === undefined ? {} : { unknownReason: winner.unknownReason }),
                observationAt: winner.observedAt,
                ageMs: winner.ageMs,
                evaluatedAt: now,
                replayed: false,
                candidates: ranked,
            };
            await this.recordTargetDecision(normalized, ledgerKey, request.callerId, decision);
            return decision;
        }

        const observations = (await this.ctx.capacityObservations?.()) ?? [];
        const eligible: typeof group = [];
        for (const member of group) {
            if (member.draining === true) continue;
            if (!(await policyAllows(member.instanceId, member.policyRef))) continue;
            if (await isBusy(member.instanceId)) continue;
            eligible.push(member);
        }
        const ranked = this.rankManagedCandidates(eligible, observations, request.intendedWorkspace, now).filter(
            (candidate) => !(candidate.freshness === 'fresh' && candidate.availableSlots === 0),
        );
        const winner = ranked[0];
        if (winner === undefined) {
            return { ...denial('unavailable'), candidates: ranked };
        }
        const decision: ManagedTargetDecision = {
            selected: winner.member,
            reason:
                winner.freshness === 'fresh'
                    ? 'selected:fresh'
                    : `selected:unknown-capacity:${winner.unknownReason ?? 'missing'}`,
            availableSlots: winner.availableSlots,
            ...(winner.unknownReason === undefined ? {} : { unknownReason: winner.unknownReason }),
            observationAt: winner.observedAt,
            ageMs: winner.ageMs,
            evaluatedAt: now,
            replayed: false,
            candidates: ranked,
        };
        await this.recordTargetDecision(normalized, ledgerKey, request.callerId, decision);
        return decision;
    }

    /** Deterministic ordering over authorized eligible candidates: fresh → unknown, slots desc, workspace, id. */
    private rankManagedCandidates(
        members: readonly { instanceId: string }[],
        observations: readonly ManagedCapacityObservation[],
        intendedWorkspace: string | undefined,
        now: number,
    ): ManagedCandidateRank[] {
        const ranked: ManagedCandidateRank[] = members.map((member) => {
            const observation = observations.find((entry) => entry.member === member.instanceId);
            if (observation === undefined) {
                return {
                    member: member.instanceId,
                    freshness: 'unknown',
                    availableSlots: null,
                    unknownReason: 'missing',
                    observedAt: null,
                    ageMs: null,
                    workspaceMatch: false,
                };
            }
            const observedAt = observation.observedAt;
            const validUntil = observation.validUntil;
            const slots = observation.availableSlots;
            if (!Number.isFinite(observedAt) || !Number.isFinite(validUntil)) {
                return {
                    member: member.instanceId,
                    freshness: 'unknown',
                    availableSlots: null,
                    unknownReason: 'invalid',
                    observedAt: Number.isFinite(observedAt) ? observedAt : null,
                    ageMs: null,
                    workspaceMatch: false,
                };
            }
            if (observedAt > now) {
                return {
                    member: member.instanceId,
                    freshness: 'unknown',
                    availableSlots: null,
                    unknownReason: 'future',
                    observedAt,
                    ageMs: null,
                    workspaceMatch: false,
                };
            }
            if (now >= validUntil) {
                return {
                    member: member.instanceId,
                    freshness: 'unknown',
                    availableSlots: null,
                    unknownReason: 'stale',
                    observedAt,
                    ageMs: now - observedAt,
                    workspaceMatch: false,
                };
            }
            if (
                slots === undefined ||
                slots === null ||
                !Number.isFinite(slots) ||
                slots < 0 ||
                !Number.isInteger(slots)
            ) {
                return {
                    member: member.instanceId,
                    freshness: 'unknown',
                    availableSlots: null,
                    unknownReason: 'invalid',
                    observedAt,
                    ageMs: now - observedAt,
                    workspaceMatch: false,
                };
            }
            return {
                member: member.instanceId,
                freshness: 'fresh',
                availableSlots: slots,
                observedAt,
                ageMs: now - observedAt,
                workspaceMatch: intendedWorkspace !== undefined && observation.workspace === intendedWorkspace,
            };
        });
        return ranked.sort((a, b) => {
            if (a.freshness !== b.freshness) return a.freshness === 'fresh' ? -1 : 1;
            if (a.freshness === 'fresh') {
                const slotsA = a.availableSlots ?? 0;
                const slotsB = b.availableSlots ?? 0;
                if (slotsA !== slotsB) return slotsB - slotsA;
                if (a.workspaceMatch !== b.workspaceMatch) return a.workspaceMatch ? -1 : 1;
            }
            return a.member < b.member ? -1 : a.member > b.member ? 1 : 0;
        });
    }

    private async recordedTargetDecision(
        projectPath: string,
        ledgerKey: string,
    ): Promise<{ receiptJson: string } | null> {
        const db = await this.requireDb(projectPath).catch(() => null);
        if (db === null) return null;
        const row = await new BotMutationDao(db).get(projectPath, ledgerKey);
        return row === undefined ? null : { receiptJson: row.receiptJson };
    }

    private async recordTargetDecision(
        projectPath: string,
        ledgerKey: string,
        actor: string,
        decision: ManagedTargetDecision,
    ): Promise<void> {
        const db = await this.requireDb(projectPath).catch(() => null);
        if (db === null) return;
        await new BotMutationDao(db).put({
            projectPath,
            mutationId: ledgerKey,
            actor,
            operation: 'managed_target',
            digest: ledgerKey,
            receiptJson: JSON.stringify(decision),
            createdAt: decision.evaluatedAt,
        });
    }

    /** G95 1750: the trusted managed-access policy a `policyRef` names in this project's declaration. */
    async managedPolicy(policyRef: string): Promise<ManagedFleetPolicy | null> {
        const config = await this.effectiveConfig();
        return config?.agent?.fleet?.policies?.[policyRef] ?? null;
    }

    /** G95 1748: fresh claim eligibility for a member instance (drain fence rechecked at claim time). */
    async memberClaimEligible(projectPath: string, instanceId: string): Promise<boolean> {
        const fleet = await this.resolve(projectPath);
        const member = fleet.members.find((candidate) => candidate.instanceId === instanceId);
        if (member === undefined) return false;
        return member.enabled && member.draining !== true;
    }

    /** Imported peer members merged at fleet read seams: local declarations win, ambiguity refuses (G93 1710). */
    private importedRows(declared: readonly ResolvedFleetMember[]): ImportedMemberRow[] {
        const env = this.ctx.env ?? getEnvVars();
        return resolveImportedMembersAgainstLocal(
            resolveImportedMembersForFleet(readImportedProjection(env).members, declared),
            this.registry.peek().projects,
        );
    }

    /** Record a fleet member's reported lifecycle state (monotonic ledger write). */
    async reportLifecycle(specId: string, state: MemberLifecycleState, seq: number): Promise<RecordLifecycleResult> {
        const db = await this.requireDb(this.ctx.cwd ?? process.cwd());
        return recordLifecycle(db, specId, { state, seq });
    }

    /** Build the identity preamble for an agent and its workspace peers. */
    async buildIdentity(spec: AgentSpec, taskId?: string, taskTitle?: string, projectPath?: string): Promise<string> {
        const root = projectPath ?? this.ctx.cwd ?? process.cwd();
        const configDir = join(root, '.spur', 'agents');
        const peers = (await loadAgentSpecs(configDir))
            .filter((peer) => peer.workspace === spec.workspace && peer.id !== spec.id)
            .map((peer) => ({ id: peer.id, type: peer.type, purpose: peer.purpose }));
        return renderAgentIdentity({
            agentId: spec.id,
            agentType: spec.type,
            workspace: spec.workspace,
            purpose: spec.purpose,
            taskId,
            taskTitle,
            peers,
        });
    }

    private async requireDb(projectPath: string): Promise<DbAdapter> {
        if (this.ctx.getDb) return this.ctx.getDb();
        if (this.ctx.openDb) return this.ctx.openDb(projectPath);
        throw new Error('FleetService requires `getDb` or `openDb` for database operations');
    }

    private emitTaskAssignedEvent(payload: TaskAssignedEventPayload): void {
        const bus = this.ctx.eventBus;
        if (!bus) return;
        try {
            bus.emit('task.assigned', { ...payload, severity: 'info' });
        } catch {
            // Swallow — event is observable metadata only.
        }
    }

    private async resolveAgentType(agentId: string, configDir: string): Promise<string | null> {
        try {
            const specs = await loadAgentSpecs(configDir);
            const spec = specs.find((s) => s.id === agentId);
            if (!spec) return null;
            return typeof spec.type === 'string' && spec.type.length > 0 ? spec.type : null;
        } catch {
            return null;
        }
    }

    /**
     * R6 ground truth: the process cwd AND the storage root (the `.spur/`
     * parent the process resolves) must both normalize to the project. A
     * mismatch is a loud error naming both paths; `SPUR_SPEC_ID` /
     * `SPUR_RUN_ID` env values are never consulted as proof.
     */
    async assertLaunchGroundTruth(projectPath: string): Promise<void> {
        const expected = normalizeProjectPath(projectPath);
        const expectedStorageRoot = join(expected, '.spur');
        const cwd = normalizeProjectPath(process.cwd());
        const storageRoot = normalizeProjectPath(this.fs.resolve('.spur'));
        const db = this.ctx.openDb ? await this.ctx.openDb(expected) : this.ctx.getDb ? await this.ctx.getDb() : null;
        const databasePath = db !== null ? await new ProjectClaimDao(db).databasePath() : '';
        const databaseRoot = databasePath === '' ? expectedStorageRoot : normalizeProjectPath(dirname(databasePath));
        if (cwd !== expected || storageRoot !== expectedStorageRoot || databaseRoot !== expectedStorageRoot) {
            throw new Error(
                `Ground-truth mismatch for fleet at ${expected}: process cwd resolves to ${cwd}, storage root (.spur) resolves to ${storageRoot}, database root resolves to ${databaseRoot} — materialization only launches for the project it runs in; SPUR_* environment values are context, not proof (0835 R6)`,
            );
        }
    }
}

/** G95 1754: carry the recorded unknown-capacity reason across a replayed/denied decision. */
function inferredUnknownReason(decision: ManagedTargetDecision): ManagedTargetDecision['unknownReason'] {
    return decision.unknownReason;
}
