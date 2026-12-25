import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { DEFAULT_FEATURES_DIR, DEFAULT_TASKS_DIR, type SpurConfig } from '@gobing-ai/spur-config';
import { getProjectsFilePath } from '@gobing-ai/spur-config/loader';
import type { NounStatus, NounStatusDetails, StatusResponse } from '@gobing-ai/spur-contracts';
import { PUBLIC_STATUS_NOUNS, type StatusNoun } from '@gobing-ai/spur-contracts';
import {
    type DbAdapter,
    distinctSourceFileCounts,
    FEATURE_STATUSES,
    latestHistoryImportedAt,
    normalizeFeatureStatus,
    RuleRunDao,
    RunDao,
    SystemEventDao,
    TASK_STATUSES,
} from '@gobing-ai/spur-domain';
import { createNodeFileSystem, type FileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { getDecisionService } from '../decision/decision-service';
import type { DecisionStatusReadiness } from '../decision/decision-status-readiness';
import { decisionStatusReadiness, readDecisionStatusReadiness } from '../decision/decision-status-readiness';
import type { AgentProcessStatus } from '../services/agent-process-status';
import { FeatureService } from '../services/feature-service';
import { FleetService } from '../services/fleet-service';
import type { GatewayStatusResult } from '../services/gateway-daemon';
import { loopbackFetch } from '../services/loopback-client';
import { PlanningWriteService } from '../services/planning-write-service';
import { normalizeProjectPath, ProjectRegistry } from '../services/project-registry';
import { RuleService } from '../services/rule-service';
import { collectSelfStatus, type SelfStatusAggregate, type SelfStatusSection } from '../services/self-status';
import { TaskService } from '../services/task-service';
import { WorkflowAppService } from '../services/workflow-service';
import { configSecretValues, redactSettingsPayload, settingsSecrets } from './redaction';

export { PUBLIC_STATUS_NOUNS, type StatusNoun };

/** Shared wall-clock deadline for every noun collection (R5). */
export const NOUN_STATUS_DEADLINE_MS = 5_000;

/** Platform fetch captured once; direct platform fetch calls trip the HTTP-boundary rule. */
const platformFetch: typeof fetch = fetch;

/**
 * Loopback literals for a local Spur HTTP probe. `localhost` resolution is family-dependent: Bun
 * connects `::1` first on macOS even when the target listens on `127.0.0.1`, so a `localhost`
 * probe can hit an unrelated IPv6 listener on the same port and misread a live Spur server as
 * unreachable. Same dual-stack rule as `isPortLive` in services/project-process.ts.
 */
const LOOPBACK_PROBE_HOSTS = ['127.0.0.1', '::1'] as const;

/** Probe a local Spur `/api/health` endpoint over explicit loopback literals; any 2xx wins. */
async function probeLocalHealth(
    port: number,
    host?: string | null,
    env?: Record<string, string | undefined>,
): Promise<Response | null> {
    const requested = host?.trim();
    const candidates =
        requested === undefined || requested === '' || requested === 'localhost' ? LOOPBACK_PROBE_HOSTS : [requested];
    const fetchImpl = loopbackFetch(platformFetch, { ...(env !== undefined ? { env } : {}) });
    const responses = await Promise.all(
        candidates.map(async (candidate) => {
            const authority = candidate.includes(':') ? `[${candidate}]` : candidate;
            try {
                return await fetchImpl(`http://${authority}:${port}/api/health`, {
                    redirect: 'error',
                    // Stays inside the shared 5 s noun deadline while a loaded loopback endpoint
                    // still answers; 1.5 s timed out a healthy local listener under gate contention.
                    signal: AbortSignal.timeout(4_000),
                });
            } catch {
                return null;
            }
        }),
    );
    return responses.find((response) => response?.ok) ?? responses.find((response) => response !== null) ?? null;
}

/** Short stable digest of a project root, used to confirm a live backend serves the same project. */
export function statusProjectId(cwd: string): string {
    return createHash('sha256').update(normalizeProjectPath(cwd)).digest('hex').slice(0, 16);
}

/** Link map from a card noun to the Board page that reads it (existing routes only). */
export const NOUN_STATUS_LINKS: Readonly<Record<string, string>> = {
    agent: '/board/settings/agents',
    decision: '/board/settings/decisions',
    feature: '/board/features',
    history: '/board/history',
    projects: '/board/projects',
    self: '/board/settings/general',
    task: '/board/tasks',
    workflow: '/board/settings/workflows',
};

/** Minimal agent-spec projection mapped into the agent card. */
export interface AgentSpecSummary {
    id: string;
    name?: string;
    type?: string;
}

/** Project-registry entry projection needed by the projects card. */
export interface ProjectRegistryEntrySummary {
    name: string;
    path: string;
    host?: string | null;
    port?: number;
    prefix?: string | null;
}

/** Inputs for the noun-status collectors; every reader is injectable for tests. */
export interface NounStatusContext {
    cwd: string;
    env: Record<string, string | undefined>;
    config?: SpurConfig | null;
    /** Config-load failure message; non-null means the config layer could not be parsed. */
    configError?: string;
    version?: string | null;
    fs?: FileSystem;
    embeddedSchemas?: ReadonlyMap<string, string>;
    /** Extra secret values redacted from every message and detail. */
    secrets?: readonly string[];
    deadlineMs?: number;
    /**
     * Safely available project DB adapter (already-open/injected). Must return `null` when
     * absent/unreadable — never create a file or migrate schema.
     */
    safeDb?: () => Promise<DbAdapter | null>;
    selfStatus?: () => Promise<SelfStatusAggregate>;
    agentSpecs?: () => Promise<readonly AgentSpecSummary[]>;
    agentProcesses?: () => Promise<Map<string, AgentProcessStatus> | null>;
    decisionReadiness?: () => Promise<DecisionStatusReadiness>;
    decisionCatalogLayers?: () => Promise<{ project: number; registered: number; shared: number }>;
    git?: { root: string | null; branch: string | null; dirty: boolean };
    daemon?: () => Promise<GatewayStatusResult | null>;
    registry?: () => { projects: ProjectRegistryEntrySummary[]; unreadable: boolean };
    /**
     * True when this collection runs inside the live server answering for `cwd`. The server's own
     * project is running by construction — probing itself over HTTP is redundant and fails under
     * a loaded event loop (a 1.5 s loopback self-probe times out and misreports `degraded`).
     */
    servingSelf?: boolean;
    /** Full noun override seam (tests inject hung/throwing/partial schemas here). */
    readers?: Partial<Record<StatusNoun, (signal: AbortSignal) => Promise<NounDraft>>>;
}

/** Options for {@link collectNounStatus} / {@link collectNounStatuses}. */
export interface NounStatusCollectOptions {
    deadlineMs?: number;
    /** Abort signal owned by a caller with a tighter outer budget. */
    signal?: AbortSignal;
}

/** Raw per-noun report a collector returns before the card envelope is applied. */
export interface NounDraft {
    state: NounStatus['state'];
    summary: string;
    source: string;
    scope?: NounStatus['scope'];
    metrics?: NounStatus['metrics'];
    details?: NounStatusDetails;
    remedy?: NounStatus['remedy'];
    /** true when some evidence the noun needs could not be read (drives `partial`). */
    partial?: boolean;
}

const NOUN_META: Record<StatusNoun, { title: string; command: string }> = {
    agent: { title: 'Agents', command: 'spur agent status --json' },
    builder: { title: 'Builder', command: 'spur builder status --json' },
    decision: { title: 'Decisions', command: 'spur decision status --json' },
    feature: { title: 'Features', command: 'spur feature status --json' },
    history: { title: 'History', command: 'spur history status --json' },
    projects: { title: 'Projects', command: 'spur projects status --json' },
    rule: { title: 'Rules', command: 'spur rule status --json' },
    self: { title: 'Self status', command: 'spur self status --json' },
    task: { title: 'Tasks', command: 'spur task status --json' },
    workflow: { title: 'Workflows', command: 'spur workflow status --json' },
};

function nounSecrets(ctx: NounStatusContext): string[] {
    return [
        ...new Set([...settingsSecrets(ctx.env), ...configSecretValues(ctx.config ?? null), ...(ctx.secrets ?? [])]),
    ];
}

function sanitizeMessage(message: string, secrets: readonly string[]): string {
    let out = message;
    for (const secret of secrets) {
        if (secret.length >= 4 && out.includes(secret)) out = out.split(secret).join('[REDACTED]');
    }
    return out;
}

type RaceResult<T> = { ok: true; value: T; ms: number } | { ok: false; ms: number; summary: string };

async function raceSource<T>(
    run: (signal: AbortSignal) => Promise<T>,
    deadlineAt: number,
    controller: AbortController,
): Promise<RaceResult<T>> {
    const started = Date.now();
    const remaining = Math.max(0, deadlineAt - started);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), remaining);
        if (typeof timer === 'object' && 'unref' in timer) timer.unref();
    });
    try {
        const value = await Promise.race([run(controller.signal), timeout]);
        const ms = Date.now() - started;
        if (value === 'timeout') return { ok: false, ms, summary: `timed out after ${remaining}ms` };
        return { ok: true, value: value as T, ms };
    } catch (error) {
        return {
            ok: false,
            ms: Date.now() - started,
            summary: error instanceof Error ? error.message : String(error),
        };
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

function buildCard(noun: StatusNoun, draft: NounDraft, durationMs: number): NounStatus {
    const meta = NOUN_META[noun];
    return {
        schemaVersion: 1,
        noun,
        title: meta.title,
        command: meta.command,
        scope: draft.scope ?? 'project',
        state: draft.state,
        summary: draft.summary,
        metrics: draft.metrics ?? [],
        remedy: draft.remedy ?? null,
        link: NOUN_STATUS_LINKS[noun] ?? null,
        source: draft.source,
        durationMs,
        ...(draft.details === undefined ? {} : { details: draft.details }),
    };
}

function unavailableDraft(noun: StatusNoun, summary: string): NounDraft {
    const meta = NOUN_META[noun];
    return {
        state: 'unavailable',
        summary,
        source: `settings/noun-status.ts:${noun}`,
        remedy: { command: meta.command },
        partial: true,
    };
}

function errorDraft(noun: StatusNoun, summary: string): NounDraft {
    const meta = NOUN_META[noun];
    return {
        state: 'error',
        summary,
        source: `settings/noun-status.ts:${noun}`,
        remedy: { command: meta.command },
        partial: true,
    };
}

// ─── Default source adapters ────────────────────────────────────────────────

function fsOf(ctx: NounStatusContext): FileSystem {
    return ctx.fs ?? createNodeFileSystem(ctx.cwd);
}

function defaultSelfStatus(ctx: NounStatusContext, fs: FileSystem): Promise<SelfStatusAggregate> {
    return collectSelfStatus({
        cwd: ctx.cwd,
        env: ctx.env,
        config: ctx.config ?? null,
        embeddedSchemas: ctx.embeddedSchemas,
        git: ctx.git ?? { root: null, branch: null, dirty: false },
        version: ctx.version ?? null,
        fs,
        ...(ctx.configError === undefined ? {} : { configError: ctx.configError }),
    });
}

async function defaultAgentSpecs(ctx: NounStatusContext): Promise<readonly AgentSpecSummary[]> {
    const fleet = new FleetService({
        cwd: ctx.cwd,
        fs: fsOf(ctx),
        output: { write: () => {}, error: () => {} },
        spurConfig: ctx.config ?? null,
        getDb: async () => {
            throw new Error('status does not open the project database');
        },
    });
    return fleet.listAgentSpecs(ctx.cwd);
}

async function defaultDecisionReadiness(ctx: NounStatusContext): Promise<DecisionStatusReadiness> {
    const db = await ctx.safeDb?.();
    if (db === undefined || db === null) throw new Error('retained decision ledger unavailable');
    const service = await getDecisionService(ctx.config ?? null, ctx.cwd, undefined, ctx.embeddedSchemas, ctx.env);
    const status = service.status();
    return readDecisionStatusReadiness(new SystemEventDao(db), status, ctx.config?.decisions?.outcomeMap);
}

function defaultRegistry(ctx: NounStatusContext): { projects: ProjectRegistryEntrySummary[]; unreadable: boolean } {
    const registry = new ProjectRegistry(ctx.env.SPUR_PROJECTS_FILE ?? getProjectsFilePath());
    const snapshot = registry.peek();
    return {
        unreadable: snapshot.unreadable,
        projects: snapshot.projects.map((project) => ({
            name: project.name,
            path: project.path,
            ...(project.host === undefined ? {} : { host: project.host }),
            port: project.port ?? 0,
            ...(project.prefix === undefined ? {} : { prefix: project.prefix }),
        })),
    };
}

async function readGitCommand(
    executor: NodeProcessExecutor,
    cwd: string,
    args: string[],
): Promise<{ code: number; stdout: string } | null> {
    try {
        const result = await executor.run({ command: 'git', args, cwd, forceBuffered: true });
        return { code: result.exitCode ?? -1, stdout: result.stdout ?? '' };
    } catch {
        return null;
    }
}

async function gitRepoFacts(ctx: NounStatusContext): Promise<{
    root: string | null;
    branch: string | null;
    dirty: boolean | null;
    taggedAtHead: boolean | null;
    ahead: number | null;
    behind: number | null;
}> {
    if (ctx.git !== undefined && ctx.git.root === null) {
        return { root: null, branch: null, dirty: null, taggedAtHead: null, ahead: null, behind: null };
    }
    const executor = new NodeProcessExecutor({ defaultTimeout: 1_500, defaultMaxOutput: 64_000 });
    const rootResult = await readGitCommand(executor, ctx.cwd, ['rev-parse', '--show-toplevel']);
    if (rootResult === null || rootResult.code !== 0) {
        return { root: null, branch: null, dirty: null, taggedAtHead: null, ahead: null, behind: null };
    }
    const branchResult =
        ctx.git !== undefined
            ? { code: 0, stdout: ctx.git.branch ?? '' }
            : await readGitCommand(executor, ctx.cwd, ['branch', '--show-current']);
    const statusResult = await readGitCommand(executor, ctx.cwd, ['status', '--short']);
    let dirty: boolean | null = ctx.git !== undefined ? ctx.git.dirty : null;
    if (statusResult !== null && statusResult.code === 0) dirty = statusResult.stdout.trim().length > 0;
    const tagResult = await readGitCommand(executor, ctx.cwd, ['describe', '--tags', '--exact-match', 'HEAD']);
    const taggedAtHead = tagResult === null ? null : tagResult.code === 0;
    let ahead: number | null = null;
    let behind: number | null = null;
    const baseRefs: string[] = [];
    const origin = await readGitCommand(executor, ctx.cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
    if (origin !== null && origin.code === 0 && origin.stdout.trim().length > 0) baseRefs.push(origin.stdout.trim());
    baseRefs.push('main', 'master');
    for (const base of baseRefs) {
        const verify = await readGitCommand(executor, ctx.cwd, [
            'rev-parse',
            '--verify',
            '--quiet',
            `${base}^{commit}`,
        ]);
        if (verify === null || verify.code !== 0) continue;
        const count = await readGitCommand(executor, ctx.cwd, [
            'rev-list',
            '--left-right',
            '--count',
            `${base}...HEAD`,
        ]);
        if (count === null || count.code !== 0) continue;
        const [left, right] = count.stdout
            .trim()
            .split(/\s+/)
            .map((part) => Number.parseInt(part, 10));
        if (Number.isFinite(left) && Number.isFinite(right)) {
            behind = left as number;
            ahead = right as number;
            break;
        }
    }
    return {
        root: rootResult.stdout.trim() || null,
        branch:
            ctx.git !== undefined
                ? ctx.git.branch
                : branchResult && branchResult.code === 0
                  ? branchResult.stdout.trim() || null
                  : null,
        dirty,
        taggedAtHead,
        ahead,
        behind,
    };
}

function resolveFolderConfig(
    ctx: NounStatusContext,
    fs: FileSystem,
): {
    tasksDir: string;
    featuresDir: string;
    /** Relative folder labels (never absolute paths in the report). */
    folders: Array<{ label: string; dir: string }>;
    foldersConfig: { active_folder: string; folders: Record<string, { baseCounter: number }> };
    configInvalid: boolean;
} {
    const configInvalid = ctx.configError !== undefined;
    const tasks = ctx.config?.tasks;
    const active = tasks?.active ?? DEFAULT_TASKS_DIR;
    const labels = [...new Set([active, ...Object.keys(tasks?.folders ?? {})])];
    if (labels.length === 0) labels.push(DEFAULT_TASKS_DIR);
    const folderRecord: Record<string, { baseCounter: number }> = {};
    for (const [key, value] of Object.entries(tasks?.folders ?? {})) {
        folderRecord[fs.resolve(key)] = { baseCounter: (value as { baseCounter?: number }).baseCounter ?? 0 };
    }
    for (const label of labels) folderRecord[fs.resolve(label)] ??= { baseCounter: 0 };
    return {
        tasksDir: fs.resolve(active),
        featuresDir: fs.resolve(ctx.config?.features?.dir ?? DEFAULT_FEATURES_DIR),
        folders: labels.map((label) => ({ label, dir: fs.resolve(label) })),
        foldersConfig: { active_folder: fs.resolve(active), folders: folderRecord },
        configInvalid,
    };
}

// ─── Per-noun collectors ────────────────────────────────────────────────────

async function collectSelfDraft(ctx: NounStatusContext, fs: FileSystem): Promise<NounDraft> {
    const aggregate = await (ctx.selfStatus ? ctx.selfStatus() : defaultSelfStatus(ctx, fs));
    const daemon = ctx.daemon === undefined ? null : await ctx.daemon();
    const sections = Object.entries(aggregate.sections).map(([key, section]) => ({
        key,
        state: section.state,
        scope: section.scope,
        message: section.message,
    }));
    const failing = sections.filter((section) => section.state !== 'ready' && section.state !== 'not-applicable');
    const state: NounStatus['state'] =
        aggregate.overallState === 'missing'
            ? 'missing'
            : failing.some((section) => section.state === 'error')
              ? 'error'
              : aggregate.overallState === 'degraded'
                ? 'degraded'
                : 'ready';
    const details: NounStatusDetails = {
        kind: 'self',
        overallState: aggregate.overallState,
        sections,
        git: aggregate.git,
        daemon:
            daemon === null
                ? null
                : {
                      installed: daemon.installed,
                      loaded: daemon.loaded,
                      pid: daemon.pid ?? null,
                      gateway:
                          daemon.health === null || daemon.health === undefined
                              ? 'unknown'
                              : (daemon.health as { gateway?: unknown }).gateway === true
                                ? 'on'
                                : 'off',
                  },
    };
    return {
        state,
        summary: `${aggregate.overallState} · ${aggregate.sections.configuration.state} config · ${sections.length} sections`,
        source: 'services/self-status.ts',
        scope: 'both',
        metrics: [
            {
                label: 'overall',
                value: aggregate.overallState,
                tone: aggregate.overallState === 'ready' ? 'success' : 'warning',
            },
            {
                label: 'config',
                value: aggregate.spurConfig ? 'present' : 'missing',
                tone: aggregate.spurConfig ? 'success' : 'warning',
            },
            { label: 'agents', value: String(aggregate.agentSpecs.length), tone: 'neutral' },
            { label: 'sections', value: String(sections.length), tone: 'neutral' },
        ],
        details,
    };
}

async function collectAgentDraft(ctx: NounStatusContext): Promise<NounDraft> {
    const specs = await (ctx.agentSpecs ? ctx.agentSpecs() : defaultAgentSpecs(ctx));
    const observedMap = ctx.agentProcesses === undefined ? null : await ctx.agentProcesses();
    const observed = observedMap !== null;
    const rows = specs.map((spec) => {
        const proc = observedMap?.get(spec.id);
        return {
            id: spec.id,
            name: spec.name ?? null,
            type: spec.type ?? null,
            status: observed ? (proc?.status ?? ('stopped' as const)) : ('unknown' as const),
            pid: proc?.pid ?? null,
            session:
                proc?.session !== undefined
                    ? { mode: proc.session.mode, ...(proc.session.id === undefined ? {} : { id: proc.session.id }) }
                    : null,
        };
    });
    const running = rows.filter((row) => row.status === 'running').length;
    const stopped = rows.filter((row) => row.status === 'stopped' || row.status === 'errored').length;
    const state: NounStatus['state'] =
        specs.length === 0 ? 'missing' : observed ? ('ready' as const) : ('degraded' as const);
    const details: NounStatusDetails = {
        kind: 'agent',
        declared: specs.length,
        running,
        stopped,
        observed: observed ? 'available' : 'unavailable',
        agents: rows,
    };
    return {
        state,
        summary: observed
            ? `${specs.length} agent spec(s) · ${running} running · ${stopped} stopped`
            : `${specs.length} agent spec(s) · observed process state unavailable`,
        source: 'services/fleet-service.ts',
        metrics: [
            { label: 'declared', value: String(specs.length), tone: 'neutral' },
            { label: 'running', value: observed ? String(running) : 'unknown', tone: observed ? 'success' : 'warning' },
            { label: 'stopped', value: observed ? String(stopped) : 'unknown', tone: 'neutral' },
            {
                label: 'observed',
                value: observed ? 'available' : 'unavailable',
                tone: observed ? 'success' : 'warning',
            },
        ],
        details,
        remedy: specs.length === 0 ? { command: 'spur agent status' } : null,
        partial: !observed,
    };
}

async function collectBuilderDraft(ctx: NounStatusContext, fs: FileSystem): Promise<NounDraft> {
    let packageName: string | null = null;
    let version: string | null = null;
    let packagePresent = false;
    try {
        const raw = await fs.readFile(join(ctx.cwd, 'package.json'));
        packagePresent = true;
        const parsed = JSON.parse(raw) as { name?: unknown; version?: unknown };
        packageName = typeof parsed.name === 'string' ? parsed.name : null;
        version = typeof parsed.version === 'string' ? parsed.version : null;
    } catch {
        packagePresent = false;
    }
    const git = await gitRepoFacts(ctx);
    const hasGit = git.root !== null;
    const dirty = hasGit ? git.dirty : null;
    const releaseReadiness: 'ready' | 'degraded' | 'missing' | 'not-applicable' =
        !packagePresent && !hasGit
            ? 'not-applicable'
            : !packagePresent
              ? 'missing'
              : !hasGit
                ? 'not-applicable'
                : dirty === false && git.taggedAtHead === true
                  ? 'ready'
                  : 'degraded';
    const state: NounStatus['state'] =
        releaseReadiness === 'ready'
            ? 'ready'
            : releaseReadiness === 'missing'
              ? 'missing'
              : releaseReadiness === 'not-applicable'
                ? 'not-applicable'
                : 'degraded';
    const details: NounStatusDetails = {
        kind: 'builder',
        branch: hasGit ? git.branch : null,
        dirty,
        packageName,
        version,
        taggedAtHead: hasGit ? git.taggedAtHead : null,
        ahead: git.ahead,
        behind: git.behind,
        releaseReadiness,
    };
    return {
        state,
        summary: !hasGit
            ? `no Git repository · package ${packagePresent ? `${packageName ?? 'unnamed'}@${version ?? '?'}` : 'absent'}`
            : `${git.branch ?? 'detached'}${dirty === false ? ' clean' : dirty === true ? ' dirty' : ''} · ${packageName ?? 'no package'}@${version ?? '?'} · ${releaseReadiness}`,
        source: 'services/git-context.ts + settings/noun-status.ts:builder',
        metrics: [
            { label: 'package', value: packageName ?? '—', tone: 'neutral' },
            { label: 'version', value: version ?? '—', tone: 'neutral' },
            { label: 'branch', value: hasGit ? (git.branch ?? 'detached') : '—', tone: 'neutral' },
            { label: 'readiness', value: releaseReadiness, tone: releaseReadiness === 'ready' ? 'success' : 'warning' },
        ],
        details,
    };
}

async function collectDecisionDraft(ctx: NounStatusContext): Promise<NounDraft> {
    const service = await getDecisionService(ctx.config ?? null, ctx.cwd, undefined, ctx.embeddedSchemas, ctx.env);
    const status = service.status();
    const catalogLayers = ctx.decisionCatalogLayers
        ? await ctx.decisionCatalogLayers()
        : { project: status.layers.project, registered: status.layers.registered, shared: status.layers.shared };
    let readiness: DecisionStatusReadiness | null = null;
    let evidenceState: 'available' | 'empty' | 'unavailable' = 'unavailable';
    let evidenceError: string | null = null;
    try {
        readiness = ctx.decisionReadiness
            ? await ctx.decisionReadiness()
            : ctx.safeDb === undefined
              ? null
              : await defaultDecisionReadiness(ctx);
        if (readiness !== null) {
            const recorded = readiness.perDecision.reduce((sum, row) => sum + row.evidence.recorded, 0);
            evidenceState = recorded > 0 || readiness.makers.length > 0 ? 'available' : 'empty';
        }
    } catch (error) {
        evidenceError = error instanceof Error ? error.message : String(error);
        evidenceState = 'unavailable';
    }
    const capabilitiesByName = new Map(status.makerCapabilities.map((cap) => [cap.name, cap]));
    const makers: Array<{
        name: string;
        registered: boolean;
        configuredBy: readonly string[];
        serves: readonly string[];
        evidence: { recorded: number; accepted: number; lastSeen: string | null };
    }> = readiness?.makers ?? decisionStatusReadiness(status, []).makers;
    const makerRows = makers.map((maker) => {
        const cap = capabilitiesByName.get(maker.name);
        return {
            name: maker.name,
            registered: maker.registered,
            configured: cap?.staticConfigured === true,
            configuredBy: [...maker.configuredBy],
            requirements: [...(cap?.requirements ?? [])],
            serves: [...maker.serves],
            samples: evidenceState === 'unavailable' ? null : maker.evidence.recorded,
            acceptedRate:
                evidenceState === 'unavailable' || maker.evidence.recorded === 0
                    ? null
                    : maker.evidence.accepted / maker.evidence.recorded,
            fallbackRate:
                evidenceState === 'unavailable' || maker.evidence.recorded === 0
                    ? null
                    : (maker.evidence.recorded - maker.evidence.accepted) / maker.evidence.recorded,
            lastSeen: evidenceState === 'unavailable' ? null : maker.evidence.lastSeen,
        };
    });
    const decisionRows = (readiness?.perDecision ?? status.perDecision).map((row) => {
        const rowEvidence = (row as { evidence?: { recorded: number; accepted: number; lastSeen: string | null } })
            .evidence;
        const evidence =
            readiness !== undefined && rowEvidence !== undefined
                ? {
                      recorded: rowEvidence.recorded,
                      accepted: rowEvidence.accepted,
                      lastSeen: rowEvidence.lastSeen,
                  }
                : null;
        return {
            id: row.id,
            type: row.type,
            registered: row.registered,
            ok: row.registered && !status.errors.some((error) => error.includes(row.id)),
            maker: row.maker,
            ...(row.makers === undefined ? {} : { makers: [...row.makers] }),
            source: row.source,
            minConfidence: row.minConfidence,
            layer: row.layer,
            evidence,
        };
    });
    const decisions = status.perDecision.length;
    const configuredMakers = makerRows.filter((maker) => maker.configured).length;
    const assignedMakers = makerRows.filter((maker) => maker.serves.length > 0).length;
    const unconfiguredAssigned = makerRows.some((maker) => maker.serves.length > 0 && !maker.configured);
    const state: NounStatus['state'] =
        decisions === 0
            ? 'not-applicable'
            : status.errors.length > 0
              ? 'degraded'
              : configuredMakers === 0 || unconfiguredAssigned
                ? 'degraded'
                : 'ready';
    const details: NounStatusDetails = {
        kind: 'decision',
        decisions,
        makers: makerRows.length,
        configuredMakers,
        assignedMakers,
        evidenceState,
        evidenceWindow: readiness?.evidenceWindow ?? null,
        makerRows,
        decisionRows,
        catalogLayers,
    };
    return {
        state,
        summary: `${decisions} decision(s) · ${makerRows.length} maker(s) · ${configuredMakers} configured · ${assignedMakers} active · evidence ${evidenceState}`,
        source: 'decision/decision-status-readiness.ts',
        metrics: [
            { label: 'decisions', value: String(decisions), tone: 'neutral' },
            { label: 'makers', value: String(makerRows.length), tone: 'neutral' },
            {
                label: 'configured',
                value: String(configuredMakers),
                tone: configuredMakers === 0 ? 'warning' : 'success',
            },
            {
                label: 'active',
                value: String(assignedMakers),
                tone: unconfiguredAssigned || assignedMakers === 0 ? 'warning' : 'neutral',
            },
            { label: 'evidence', value: evidenceState, tone: evidenceState === 'available' ? 'success' : 'warning' },
        ],
        details,
        remedy: decisions === 0 || unconfiguredAssigned ? { command: 'spur decision status --json' } : null,
        partial: evidenceState === 'unavailable',
        ...(evidenceError === null
            ? {}
            : { summary: `${decisions} decision(s) · ${makerRows.length} maker(s) · evidence unavailable` }),
    };
}

async function collectFeatureDraft(ctx: NounStatusContext, fs: FileSystem): Promise<NounDraft> {
    const folders = resolveFolderConfig(ctx, fs);
    if (folders.configInvalid) {
        return errorDraft('feature', 'project config could not be read; feature catalog unavailable');
    }
    const featuresDirAbs = folders.featuresDir;
    const exists = await fs.exists(featuresDirAbs);
    if (!exists) {
        return {
            state: 'missing',
            summary: `feature folder ${ctx.config?.features?.dir ?? DEFAULT_FEATURES_DIR} is absent`,
            source: 'services/feature-service.ts',
            metrics: [
                { label: 'total', value: '0', tone: 'neutral' },
                { label: 'folder', value: 'absent', tone: 'warning' },
            ],
            details: {
                kind: 'feature',
                total: 0,
                byStatus: Object.fromEntries(FEATURE_STATUSES.map((status) => [status, 0])),
                active: 0,
                verifying: 0,
                blocked: 0,
                evidenceState: 'empty',
            },
            remedy: { command: 'spur feature list --json' },
        };
    }
    const service = new FeatureService({
        fs,
        writeService: new PlanningWriteService({ fs, projectName: 'spur' }),
        featuresDir: folders.featuresDir,
        tasksDir: folders.tasksDir,
        foldersConfig: folders.foldersConfig,
    });
    const features = await service.list();
    const byStatus: Record<string, number> = Object.fromEntries(FEATURE_STATUSES.map((status) => [status, 0]));
    let invalid = 0;
    for (const feature of features) {
        try {
            const canonical = normalizeFeatureStatus(feature.status);
            byStatus[canonical] = (byStatus[canonical] ?? 0) + 1;
        } catch {
            invalid += 1;
        }
    }
    const total = features.length;
    const details: NounStatusDetails = {
        kind: 'feature',
        total,
        byStatus,
        active: byStatus.active ?? 0,
        verifying: byStatus.verifying ?? 0,
        blocked: byStatus.blocked ?? 0,
        evidenceState: total === 0 ? 'empty' : 'available',
    };
    const state: NounStatus['state'] = total === 0 ? 'not-applicable' : invalid > 0 ? 'degraded' : 'ready';
    return {
        state,
        summary:
            total === 0
                ? 'no feature records yet (valid empty catalog)'
                : `${total} feature(s) · ${byStatus.active ?? 0} active · ${byStatus.verifying ?? 0} verifying${invalid > 0 ? ` · ${invalid} invalid status` : ''}`,
        source: 'services/feature-service.ts',
        metrics: [
            { label: 'total', value: String(total), tone: 'neutral' },
            { label: 'active', value: String(byStatus.active ?? 0), tone: 'success' },
            { label: 'verifying', value: String(byStatus.verifying ?? 0), tone: 'neutral' },
            {
                label: 'blocked',
                value: String(byStatus.blocked ?? 0),
                tone: (byStatus.blocked ?? 0) > 0 ? 'warning' : 'neutral',
            },
        ],
        details,
    };
}

async function collectHistoryDraft(ctx: NounStatusContext): Promise<NounDraft> {
    const db = await ctx.safeDb?.();
    if (db === undefined || db === null) {
        return {
            state: 'unavailable',
            summary: 'history ledger unavailable (no safely readable project database)',
            source: 'analytics/history-board-rollup.ts',
            metrics: [
                { label: 'evidence', value: 'unavailable', tone: 'warning' },
                { label: 'sources', value: 'unknown', tone: 'warning' },
            ],
            details: { kind: 'history', evidenceState: 'unavailable', sources: [], lastImportedAt: null },
            remedy: { command: 'spur history status --json' },
            partial: true,
        };
    }
    // A fresh database may not have the importer-owned history tables yet: that is a valid empty
    // history ledger, not an unreadable one. Any other read failure propagates to the deadline race.
    const missingTable = (error: unknown) =>
        /no such table: history_/.test(error instanceof Error ? error.message : String(error));
    let filesBySource = new Map<string, number>();
    let lastImportedAt: string | null = null;
    try {
        filesBySource = await distinctSourceFileCounts(db);
    } catch (error) {
        if (!missingTable(error)) throw error;
    }
    try {
        lastImportedAt = await latestHistoryImportedAt(db);
    } catch (error) {
        if (!missingTable(error)) throw error;
    }
    const sources = [...filesBySource.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([id, importedFiles]) => ({ id, importedFiles }));
    const evidenceState: 'available' | 'empty' = sources.length > 0 || lastImportedAt !== null ? 'available' : 'empty';
    const details: NounStatusDetails = { kind: 'history', evidenceState, sources, lastImportedAt };
    const totalFiles = sources.reduce((sum, source) => sum + (source.importedFiles ?? 0), 0);
    return {
        state: evidenceState === 'empty' ? 'not-applicable' : 'ready',
        summary:
            evidenceState === 'empty'
                ? 'history ledger is valid empty'
                : `${sources.length} source(s) · ${totalFiles} imported file(s)${lastImportedAt === null ? '' : ` · last import ${lastImportedAt}`}`,
        source: 'analytics/history-board-rollup.ts',
        metrics: [
            { label: 'sources', value: String(sources.length), tone: 'neutral' },
            { label: 'imported files', value: String(totalFiles), tone: 'neutral' },
            { label: 'last import', value: lastImportedAt ?? '—', tone: 'neutral' },
        ],
        details,
    };
}

async function collectProjectsDraft(ctx: NounStatusContext): Promise<NounDraft> {
    const snapshot = ctx.registry ? ctx.registry() : defaultRegistry(ctx);
    if (snapshot.unreadable) {
        return {
            state: 'unavailable',
            summary: 'project registry is unreadable; run `spur projects list` to rewrite it',
            source: 'services/project-registry.ts',
            metrics: [
                { label: 'registered', value: 'unknown', tone: 'warning' },
                { label: 'running', value: 'unknown', tone: 'warning' },
            ],
            details: {
                kind: 'projects',
                registered: null,
                local: null,
                remote: null,
                running: null,
                gateway: 'unavailable',
                selected: null,
            },
            remedy: { command: 'spur projects list --json' },
            partial: true,
        };
    }
    const localEntries = snapshot.projects.filter(
        (project) =>
            project.host === undefined ||
            project.host === null ||
            project.host === '' ||
            project.host === 'localhost' ||
            project.host === '127.0.0.1',
    );
    const remoteEntries = snapshot.projects.filter((project) => !localEntries.includes(project));
    // Local liveness only: a remote entry is counted from the registry and never probed.
    const servingSelf = ctx.servingSelf === true;
    const probeLocal = async (
        entry: (typeof snapshot.projects)[number],
    ): Promise<'running' | 'stopped' | 'unreachable'> => {
        if (servingSelf && normalizeProjectPath(entry.path) === normalizeProjectPath(ctx.cwd)) return 'running';
        const port = entry.port ?? 0;
        if (port <= 0) return 'stopped';
        const response = await probeLocalHealth(port, entry.host, ctx.env);
        return response?.ok === true ? 'running' : 'unreachable';
    };
    const [localStates, gateway] = await Promise.all([
        Promise.all(localEntries.map(async (entry) => [entry, await probeLocal(entry)] as const)),
        gatewayVerdict(ctx),
    ]);
    const selected = snapshot.projects.find(
        (project) => normalizeProjectPath(project.path) === normalizeProjectPath(ctx.cwd),
    );
    let selectedOut: {
        name: string;
        prefix: string | null;
        port: number | null;
        state: 'running' | 'stopped' | 'unreachable' | 'unknown';
    } | null = null;
    if (selected !== undefined) {
        const port = selected.port ?? 0;
        const state = localEntries.includes(selected)
            ? (localStates.find(([entry]) => entry === selected)?.[1] ?? 'stopped')
            : 'unknown';
        selectedOut = { name: selected.name, prefix: selected.prefix ?? null, port: port > 0 ? port : null, state };
    }
    const partial = remoteEntries.length > 0 || localStates.some(([, state]) => state === 'unreachable');
    const running = partial ? null : localStates.filter(([, state]) => state === 'running').length;
    const details: NounStatusDetails = {
        kind: 'projects',
        registered: snapshot.projects.length,
        local: localEntries.length,
        remote: remoteEntries.length,
        running,
        gateway,
        selected: selectedOut,
    };
    const state: NounStatus['state'] =
        snapshot.projects.length === 0 ? 'not-applicable' : partial ? 'degraded' : 'ready';
    return {
        state,
        summary: `${snapshot.projects.length} registered · ${localEntries.length} local · ${remoteEntries.length} remote${selectedOut === null ? ' · this project not registered' : ` · selected ${selectedOut.name} (${selectedOut.state})`}`,
        source: 'services/project-registry.ts',
        scope: 'machine',
        metrics: [
            { label: 'registered', value: String(snapshot.projects.length), tone: 'neutral' },
            { label: 'local', value: String(localEntries.length), tone: 'neutral' },
            { label: 'remote', value: String(remoteEntries.length), tone: 'neutral' },
            { label: 'gateway', value: gateway, tone: gateway === 'ready' ? 'success' : 'neutral' },
        ],
        details,
        partial,
    };
}

async function gatewayVerdict(
    ctx: NounStatusContext,
): Promise<'ready' | 'degraded' | 'not-applicable' | 'unavailable'> {
    const port = (ctx.config as { server?: { gateway?: { port?: number } } } | null)?.server?.gateway?.port ?? 3000;
    const response = await probeLocalHealth(port, 'localhost', ctx.env);
    if (response === null) return 'not-applicable';
    if (!response.ok) return 'degraded';
    const body = (await response.json().catch(() => null)) as { gateway?: unknown } | null;
    return body?.gateway === true ? 'ready' : 'degraded';
}

async function collectRuleDraft(ctx: NounStatusContext, fs: FileSystem): Promise<NounDraft> {
    const ruleService = new RuleService({
        cwd: ctx.cwd,
        env: ctx.env,
        fs,
        output: { write: () => {}, error: () => {} },
    });
    const listed = await ruleService.list();
    const enabledIds = new Set<string>();
    for (const preset of listed.presets) {
        for (const rule of preset.rules) {
            if (rule.enabled) enabledIds.add(rule.id);
        }
    }
    const invalidFiles = [...listed.categories.flatMap((category) => category.files), ...listed.uncategorized].filter(
        (file) => !file.valid,
    );
    let latestRun: { status: string; findingCount: number; timestamp: string | null } | null = null;
    let evidenceState: 'available' | 'empty' | 'unavailable' = 'unavailable';
    const db = await ctx.safeDb?.();
    if (db !== undefined && db !== null) {
        try {
            const runs = await new RuleRunDao(db).list({ limit: 1 });
            const run = runs[0];
            evidenceState = run === undefined ? 'empty' : 'available';
            latestRun =
                run === undefined
                    ? null
                    : { status: run.status, findingCount: run.finding_count, timestamp: run.started_at ?? null };
        } catch {
            evidenceState = 'unavailable';
        }
    }
    const details: NounStatusDetails = {
        kind: 'rule',
        ruleFiles: listed.totalFiles,
        presets: listed.presets.length,
        enabledRules: enabledIds.size,
        evidenceState,
        latestRun,
    };
    const state: NounStatus['state'] =
        listed.totalFiles === 0 && listed.presets.length === 0
            ? 'not-applicable'
            : invalidFiles.length > 0
              ? 'degraded'
              : 'ready';
    return {
        state,
        summary:
            listed.totalFiles === 0 && listed.presets.length === 0
                ? 'no rule files or presets configured (valid empty catalog)'
                : `${listed.totalFiles} rule file(s) · ${listed.presets.length} preset(s) · ${enabledIds.size} enabled rule(s)${invalidFiles.length > 0 ? ` · ${invalidFiles.length} invalid` : ''}`,
        source: 'services/rule-service.ts',
        metrics: [
            { label: 'files', value: String(listed.totalFiles), tone: 'neutral' },
            { label: 'presets', value: String(listed.presets.length), tone: 'neutral' },
            { label: 'enabled rules', value: String(enabledIds.size), tone: 'neutral' },
            { label: 'evidence', value: evidenceState, tone: evidenceState === 'available' ? 'success' : 'warning' },
        ],
        details,
        partial: evidenceState === 'unavailable',
    };
}

async function collectTaskDraft(ctx: NounStatusContext, fs: FileSystem): Promise<NounDraft> {
    const folders = resolveFolderConfig(ctx, fs);
    if (folders.configInvalid) {
        return errorDraft('task', 'project config could not be read; task catalogs unavailable');
    }
    const service = new TaskService({
        fs,
        writeService: new PlanningWriteService({ fs, projectName: 'spur' }),
        tasksDir: folders.tasksDir,
        featuresDir: folders.featuresDir,
        foldersConfig: folders.foldersConfig,
    });
    const seen = new Map<string, { status: string; dependencies: string[] }>();
    const folderRows: Array<{ label: string; count: number }> = [];
    const absentFolders: string[] = [];
    const folderErrors: string[] = [];
    let duplicates = 0;
    for (const folder of folders.folders) {
        const exists = await fs.exists(folder.dir);
        if (!exists) {
            folderRows.push({ label: folder.label, count: 0 });
            absentFolders.push(folder.label);
            continue;
        }
        try {
            const listed = await service.list({ folder: folder.dir });
            let count = 0;
            for (const task of listed) {
                if (seen.has(task.wbs)) {
                    duplicates += 1;
                    continue;
                }
                seen.set(task.wbs, {
                    status: task.status,
                    dependencies: task.dependencies ?? [],
                });
                count += 1;
            }
            folderRows.push({ label: folder.label, count });
        } catch (error) {
            folderErrors.push(`${folder.label}: ${error instanceof Error ? error.message : String(error)}`);
            folderRows.push({ label: folder.label, count: 0 });
        }
    }
    if (folderErrors.length === folders.folders.length && seen.size === 0) {
        return unavailableDraft('task', `task folders unreadable: ${folderErrors.join('; ')}`);
    }
    const missingFolders = absentFolders.map((folder) => `${folder}: absent`);
    const byStatus: Record<string, number> = Object.fromEntries(TASK_STATUSES.map((status) => [status, 0]));
    let invalidStatus = 0;
    for (const task of seen.values()) {
        if ((TASK_STATUSES as readonly string[]).includes(task.status)) {
            byStatus[task.status] = (byStatus[task.status] ?? 0) + 1;
        } else {
            invalidStatus += 1;
        }
    }
    let ready = 0;
    let blocked = 0;
    for (const [wbs, task] of seen) {
        const unmet = task.dependencies.some((dep) => seen.get(dep)?.status !== 'done');
        const terminal = task.status === 'done' || task.status === 'cancelled' || task.status === 'deprecated';
        if (task.status === 'todo' && !unmet) ready += 1;
        if (!terminal && task.dependencies.length > 0 && unmet) blocked += 1;
        void wbs;
    }
    const total = seen.size;
    const details: NounStatusDetails = {
        kind: 'task',
        total,
        byStatus,
        ready,
        blocked,
        folders: folderRows,
    };
    const state: NounStatus['state'] =
        total === 0
            ? missingFolders.length > 0 || folderErrors.length > 0
                ? 'missing'
                : 'not-applicable'
            : duplicates > 0 || invalidStatus > 0 || folderErrors.length > 0
              ? 'degraded'
              : 'ready';
    const diagnostics = [
        duplicates > 0 ? `${duplicates} duplicate WBS` : null,
        invalidStatus > 0 ? `${invalidStatus} invalid status` : null,
        ...folderErrors,
        ...missingFolders,
    ].filter((item): item is string => item !== null);
    return {
        state,
        summary:
            total === 0
                ? folderErrors.length > 0
                    ? `no tasks readable (${folderErrors.join('; ')})`
                    : missingFolders.length > 0
                      ? `no task folders present (${missingFolders.join('; ')})`
                      : 'no task records yet (valid empty catalog)'
                : `${total} task(s) · ${byStatus.todo ?? 0} todo · ${ready} ready · ${blocked} blocked${diagnostics.length > 0 ? ` · ${diagnostics.join(' · ')}` : ''}`,
        source: 'services/task-service.ts',
        metrics: [
            { label: 'total', value: String(total), tone: 'neutral' },
            { label: 'ready', value: String(ready), tone: 'success' },
            { label: 'blocked', value: String(blocked), tone: blocked > 0 ? 'warning' : 'neutral' },
            { label: 'folders', value: String(folderRows.length), tone: 'neutral' },
        ],
        details,
    };
}

async function collectWorkflowDraft(ctx: NounStatusContext): Promise<NounDraft> {
    const stub = () => {
        throw new Error('workflow service not available for status');
    };
    const service = new WorkflowAppService({
        cwd: ctx.cwd,
        spoorConfig: undefined,
        ...(ctx.config === undefined ? {} : { spurConfig: ctx.config }),
        getDb: async () => stub(),
        agentService: () => stub(),
        ruleService: () => stub(),
        hitlResponder: () => ({ respond: async () => ({ value: false }) }),
    } as never);
    const listed = await service.list();
    const valid = listed.entries.filter((entry) => entry.valid).length;
    const invalid = listed.entries.filter((entry) => !entry.valid).length;
    const byLayer: Record<string, number> = {};
    for (const entry of listed.entries) byLayer[entry.source] = (byLayer[entry.source] ?? 0) + 1;
    let latestRun: { name: string; state: string; time: string | null } | null = null;
    let evidenceState: 'available' | 'empty' | 'unavailable' = 'unavailable';
    const db = await ctx.safeDb?.();
    if (db !== undefined && db !== null) {
        try {
            const rows = await new RunDao(db).traceRows({ limit: 1 });
            const row = rows[0];
            evidenceState = row === undefined ? 'empty' : 'available';
            latestRun =
                row === undefined ? null : { name: row.workflow_name, state: row.status, time: row.started_at ?? null };
        } catch {
            evidenceState = 'unavailable';
        }
    }
    const details: NounStatusDetails = {
        kind: 'workflow',
        total: listed.totalFiles,
        valid,
        invalid,
        byLayer,
        evidenceState,
        latestRun,
    };
    const state: NounStatus['state'] = listed.totalFiles === 0 ? 'not-applicable' : invalid > 0 ? 'degraded' : 'ready';
    return {
        state,
        summary:
            listed.totalFiles === 0
                ? 'no workflow definitions configured (valid empty catalog)'
                : `${listed.totalFiles} workflow(s) · ${valid} valid${invalid > 0 ? ` · ${invalid} invalid` : ''} · evidence ${evidenceState}`,
        source: 'services/workflow-service.ts',
        metrics: [
            { label: 'total', value: String(listed.totalFiles), tone: 'neutral' },
            { label: 'valid', value: String(valid), tone: invalid > 0 ? 'warning' : 'success' },
            { label: 'invalid', value: String(invalid), tone: invalid > 0 ? 'error' : 'neutral' },
            { label: 'evidence', value: evidenceState, tone: evidenceState === 'available' ? 'success' : 'warning' },
        ],
        details,
        partial: evidenceState === 'unavailable',
    };
}

// ─── Collection entry points ────────────────────────────────────────────────

type Collector = (ctx: NounStatusContext, fs: FileSystem, signal: AbortSignal) => Promise<NounDraft>;

const COLLECTORS: Record<StatusNoun, Collector> = {
    agent: (ctx) => collectAgentDraft(ctx),
    builder: (ctx, fs) => collectBuilderDraft(ctx, fs),
    decision: (ctx) => collectDecisionDraft(ctx),
    feature: (ctx, fs) => collectFeatureDraft(ctx, fs),
    history: (ctx) => collectHistoryDraft(ctx),
    projects: (ctx) => collectProjectsDraft(ctx),
    rule: (ctx, fs) => collectRuleDraft(ctx, fs),
    self: (ctx, fs) => collectSelfDraft(ctx, fs),
    task: (ctx, fs) => collectTaskDraft(ctx, fs),
    workflow: (ctx) => collectWorkflowDraft(ctx),
};

async function collectOne(
    ctx: NounStatusContext,
    noun: StatusNoun,
    deadlineAt: number,
    sharedSignal: AbortSignal | undefined,
): Promise<{ card: NounStatus; partial: boolean }> {
    const fs = fsOf(ctx);
    const secrets = nounSecrets(ctx);
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (sharedSignal !== undefined) {
        if (sharedSignal.aborted) controller.abort();
        else sharedSignal.addEventListener('abort', onAbort, { once: true });
    }
    const injected = ctx.readers?.[noun];
    const runner = injected ?? ((signal: AbortSignal) => COLLECTORS[noun](ctx, fs, signal));
    const result = await raceSource(runner, deadlineAt, controller);
    try {
        if (result.ok) {
            const draft = result.value;
            const sanitized: NounDraft = redactSettingsPayload(draft, secrets);
            const card = buildCard(noun, sanitized, result.ms);
            const partial =
                sanitized.partial === true || sanitized.state === 'unavailable' || sanitized.state === 'error';
            return { card, partial };
        }
        const card = buildCard(noun, unavailableDraft(noun, sanitizeMessage(result.summary, secrets)), result.ms);
        return { card, partial: true };
    } finally {
        sharedSignal?.removeEventListener('abort', onAbort);
    }
}

function deadlineController(
    ctx: NounStatusContext,
    opts: NounStatusCollectOptions,
): { deadlineAt: number; controller: AbortController; timer: ReturnType<typeof setTimeout> } {
    const deadlineMs = opts.deadlineMs ?? ctx.deadlineMs ?? NOUN_STATUS_DEADLINE_MS;
    const deadlineAt = Date.now() + deadlineMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deadlineMs);
    if (typeof timer === 'object' && 'unref' in timer) timer.unref();
    return { deadlineAt, controller, timer };
}

/** Collect one typed per-noun report under the bounded deadline. */
export async function collectNounStatus(
    ctx: NounStatusContext,
    noun: StatusNoun,
    opts: NounStatusCollectOptions = {},
): Promise<NounStatus> {
    const { deadlineAt, controller, timer } = deadlineController(ctx, opts);
    try {
        return (await collectOne(ctx, noun, deadlineAt, opts.signal ?? controller.signal)).card;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Collect exactly ten public noun reports in CLI-help order under one shared wall-clock
 * deadline. A source that times out or throws yields an `unavailable` card and flips
 * `partial: true` — no card is dropped, and one failure never blocks the others.
 */
export async function collectNounStatuses(
    ctx: NounStatusContext,
    opts: NounStatusCollectOptions = {},
): Promise<StatusResponse> {
    const { deadlineAt, controller, timer } = deadlineController(ctx, opts);
    try {
        const signal = opts.signal ?? controller.signal;
        const results = await Promise.all(PUBLIC_STATUS_NOUNS.map((noun) => collectOne(ctx, noun, deadlineAt, signal)));
        return {
            cards: results.map((result) => result.card),
            generatedAt: new Date().toISOString(),
            partial: results.some((result) => result.partial),
        };
    } finally {
        clearTimeout(timer);
    }
}

// ─── Legacy `self status` projection (kept for the old `nounStatuses` layout) ──

const SELF_TITLES: Record<string, string> = {
    installation: 'Installation',
    configuration: 'Configuration',
    schema: 'Schema',
    dependencies: 'Dependencies',
    projects: 'Projects',
    corpus: 'Corpus',
    workflows: 'Workflows',
    gateway: 'Gateway',
    agents: 'Agents',
    decisions: 'Decisions',
};

/** Legacy link map for the retired self subsection envelopes. */
export const LEGACY_SELF_LINKS: Readonly<Record<string, string>> = {
    agent: '/board/settings/agents',
    decision: '/board/settings/decisions',
    'self.workflows': '/board/settings/workflows',
    'self.projects': '/board/projects',
};

function scalarMetrics(data: Record<string, unknown> | undefined): NounStatus['metrics'] {
    const out: NounStatus['metrics'] = [];
    for (const [label, value] of Object.entries(data ?? {})) {
        if (out.length >= 4) break;
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            out.push({ label, value: String(value), tone: 'neutral' });
        }
    }
    return out;
}

/** Map one `spur self status --json` section into the shared NounStatus envelope. */
export function selfSectionToNounStatus(id: string, section: SelfStatusSection): NounStatus {
    const noun = `self.${id}`;
    return {
        schemaVersion: 1,
        noun,
        title: SELF_TITLES[id] ?? id,
        command: 'spur self status --json',
        scope: section.scope,
        state: section.state,
        summary: section.message,
        metrics: scalarMetrics(section.data),
        remedy: null,
        link: LEGACY_SELF_LINKS[noun] ?? null,
        source: section.source,
        durationMs: null,
    };
}

/** Map the fleet agent-spec listing into the shared NounStatus envelope (legacy shape). */
export function agentSpecsToNounStatus(specs: readonly AgentSpecSummary[]): NounStatus {
    return {
        schemaVersion: 1,
        noun: 'agent',
        title: 'Agents',
        command: 'spur agent status --json',
        scope: 'project',
        state: specs.length > 0 ? 'ready' : 'missing',
        summary: specs.length > 0 ? `${specs.length} agent spec(s)` : 'no agent specs under .spur/agents/',
        metrics: [
            { label: 'specs', value: String(specs.length), tone: 'neutral' },
            ...specs.slice(0, 3).map((spec) => ({ label: 'spec', value: spec.id, tone: 'neutral' as const })),
        ],
        remedy: specs.length === 0 ? { command: 'spur agent status' } : null,
        link: LEGACY_SELF_LINKS.agent ?? null,
        source: 'services/fleet-service.ts',
        durationMs: null,
    };
}

/** Map the decision readiness overlay into the shared NounStatus envelope (legacy shape). */
export function decisionReadinessToNounStatus(readiness: DecisionStatusReadiness): NounStatus {
    const decisions = readiness.perDecision.length;
    const makers = readiness.makers.length;
    const configured = readiness.makers.filter((maker) => maker.registered && maker.configuredBy.length > 0).length;
    const state: NounStatus['state'] = decisions === 0 ? 'missing' : configured === 0 ? 'degraded' : 'ready';
    return {
        schemaVersion: 1,
        noun: 'decision',
        title: 'Decisions',
        command: 'spur decision status --json',
        scope: 'project',
        state,
        summary: `${decisions} decision(s) · ${makers} maker(s) · ${configured} configured`,
        metrics: [
            { label: 'decisions', value: String(decisions), tone: 'neutral' },
            { label: 'makers', value: String(makers), tone: 'neutral' },
            { label: 'configured', value: String(configured), tone: configured === 0 ? 'warning' : 'success' },
        ],
        remedy: state === 'missing' ? { command: 'spur decision status --json' } : null,
        link: LEGACY_SELF_LINKS.decision ?? null,
        source: 'decision/decision-status-readiness.ts',
        durationMs: null,
    };
}

const EMPTY_DECISION_READINESS: DecisionStatusReadiness = {
    makers: [],
    perDecision: [],
    evidenceWindow: { since: null, basis: 'retained-ledger' },
};

/**
 * Legacy `spur self status --json` `nounStatuses` envelope list: one envelope per self
 * section (minus agents/decisions), plus the richer agent and decision envelopes. Used only by
 * the old `self status` payload — it does NOT execute the ten public collectors.
 */
export async function collectLegacySelfNounStatuses(ctx: {
    cwd: string;
    env: Record<string, string | undefined>;
    config?: SpurConfig | null;
    version?: string | null;
    selfStatus?: () => Promise<SelfStatusAggregate>;
    agentSpecs?: () => Promise<readonly AgentSpecSummary[]>;
    decisionReadiness?: () => Promise<DecisionStatusReadiness>;
    deadlineMs?: number;
}): Promise<NounStatus[]> {
    const deadlineMs = ctx.deadlineMs ?? NOUN_STATUS_DEADLINE_MS;
    const deadlineAt = Date.now() + deadlineMs;
    const controller = new AbortController();
    const selfReader =
        ctx.selfStatus ??
        (() =>
            collectSelfStatus({
                cwd: ctx.cwd,
                env: ctx.env,
                config: ctx.config ?? null,
                git: { root: null, branch: null, dirty: false },
                version: ctx.version ?? null,
            }));
    const agentReader = ctx.agentSpecs ?? (async () => []);
    const decisionReader = ctx.decisionReadiness ?? (async () => EMPTY_DECISION_READINESS);

    const [selfRes, agentRes, decisionRes] = await Promise.all([
        raceSource(() => selfReader(), deadlineAt, controller),
        raceSource(() => agentReader(), deadlineAt, controller),
        raceSource(() => decisionReader(), deadlineAt, controller),
    ]);

    const cards: NounStatus[] = [];
    if (selfRes.ok) {
        for (const [id, section] of Object.entries(selfRes.value.sections)) {
            if (id === 'agents' || id === 'decisions') continue;
            cards.push({ ...selfSectionToNounStatus(id, section), durationMs: selfRes.ms });
        }
    } else {
        cards.push(
            unavailableCard('self', 'Self status', 'spur self status --json', selfRes.summary, null, selfRes.ms),
        );
    }
    if (agentRes.ok) {
        cards.push({ ...agentSpecsToNounStatus(agentRes.value), durationMs: agentRes.ms });
    } else {
        cards.push(
            unavailableCard(
                'agent',
                'Agents',
                'spur agent status --json',
                agentRes.summary,
                LEGACY_SELF_LINKS.agent ?? null,
                agentRes.ms,
            ),
        );
    }
    if (decisionRes.ok) {
        cards.push({ ...decisionReadinessToNounStatus(decisionRes.value), durationMs: decisionRes.ms });
    } else {
        cards.push(
            unavailableCard(
                'decision',
                'Decisions',
                'spur decision status --json',
                decisionRes.summary,
                LEGACY_SELF_LINKS.decision ?? null,
                decisionRes.ms,
            ),
        );
    }
    return cards;
}

function unavailableCard(
    noun: string,
    title: string,
    command: string,
    summary: string,
    link: string | null,
    durationMs: number,
): NounStatus {
    return {
        schemaVersion: 1,
        noun,
        title,
        command,
        scope: 'project',
        state: 'unavailable',
        summary,
        metrics: [],
        remedy: null,
        link,
        source: 'services/self-status.ts',
        durationMs,
    };
}
