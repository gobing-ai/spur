import {
    collectNounStatus,
    defaultResolveOwnerPort,
    FleetService,
    fetchAgentProcesses,
    isLocalHost,
    loopbackFetch,
    NOUN_STATUS_DEADLINE_MS,
    type NounStatusContext,
    normalizeProjectPath,
    ProjectRegistry,
    PUBLIC_STATUS_NOUNS,
    type StatusNoun,
    statusProjectId,
} from '@gobing-ai/spur-app';
import { getProjectsFilePath, resolveProjectHost } from '@gobing-ai/spur-config/loader';
import type { NounStatus, StatusResponse } from '@gobing-ai/spur-contracts';
import { readDaemonStatusOrNull } from './commands/self/shared';
import { CLI_CONFIG } from './config';
import { EMBEDDED_SPUR_SCHEMAS } from './config/embedded-schemas';
import type { CliContext } from './context';
import { gitContext } from './git-context';

// Stays inside the shared 5 s noun deadline while a loaded loopback listener still answers;
// 2 s timed out the healthy test server under gate contention and reported the agent feed unavailable.
const LIVE_PROBE_CAP_MS = 4_000;

/** Platform fetch captured once; direct platform fetch calls trip the HTTP-boundary rule. */
const platformFetch: typeof fetch = fetch;

/** Find the registry entry for THIS project (exact normalized path, local host only). */
function localEntry(context: CliContext): { port: number; host: string } | null {
    try {
        const registry = new ProjectRegistry(context.env.SPUR_PROJECTS_FILE ?? getProjectsFilePath());
        const snapshot = registry.peek();
        if (snapshot.unreadable) return null;
        const normalized = normalizeProjectPath(context.cwd);
        const entry = snapshot.projects.find(
            (project) => isLocalHost(project.host) && normalizeProjectPath(project.path) === normalized,
        );
        if (entry === undefined || !(entry.port > 0)) return null;
        return { port: entry.port, host: resolveProjectHost(entry) };
    } catch {
        return null;
    }
}

/**
 * Resolve the live local backend for this project: registry entry with `port > 0` first, then
 * read-only `.spur/server-owner.lock` discovery when `projects.json` still records `port: 0`.
 */
async function resolveLiveEndpoint(context: CliContext): Promise<{ port: number; host: string } | null> {
    const entry = localEntry(context);
    if (entry !== null) return entry;
    const ownerPort = await defaultResolveOwnerPort(context.cwd);
    if (ownerPort === null) return null;
    return { host: '127.0.0.1', port: ownerPort };
}

async function readRegisteredAgentProcesses(context: CliContext, timeoutMs: number) {
    const entry = await resolveLiveEndpoint(context);
    if (entry === null) return null;
    try {
        return await fetchAgentProcesses(`http://${entry.host}:${entry.port}/api`, {
            fetchImpl: fetch,
            signal: AbortSignal.timeout(Math.min(timeoutMs, LIVE_PROBE_CAP_MS)),
            env: context.env,
        });
    } catch {
        return null;
    }
}

/**
 * Build the app collector context for a boot-free CLI status invocation. No project DB is opened:
 * only an explicitly injected adapter is readable; ledger facts otherwise come from a live backend
 * serving this same project, or are reported unavailable.
 */
export function buildCliNounContext(
    context: CliContext,
    overrides: Partial<NounStatusContext> = {},
): NounStatusContext {
    return {
        cwd: context.cwd,
        env: context.env,
        config: context.spurConfig ?? null,
        version: CLI_CONFIG.binaryVersion,
        fs: context.fs,
        embeddedSchemas: EMBEDDED_SPUR_SCHEMAS,
        ...(context.injectedDb !== undefined ? { safeDb: async () => context.injectedDb ?? null } : {}),
        agentSpecs: async () =>
            new FleetService({
                cwd: context.cwd,
                fs: context.fs,
                output: context.output,
                spurConfig: context.spurConfig ?? null,
                getDb: async () => {
                    throw new Error('status does not open the project database');
                },
            }).listAgentSpecs(context.cwd),
        agentProcesses: async () => readRegisteredAgentProcesses(context, LIVE_PROBE_CAP_MS),
        ...overrides,
    };
}

/**
 * Read the same typed `/project/settings/status` response the Board consumes when this project
 * has a registered, live local backend. Returns null on any mismatch (different project digest,
 * older backend with `self.*` keys, unreachable health) so the caller falls back to local readers.
 */
async function fetchLiveStatus(context: CliContext, deadlineAt: number): Promise<StatusResponse | null> {
    const entry = await resolveLiveEndpoint(context);
    if (entry === null) return null;
    const base = `http://${entry.host}:${entry.port}/api`;
    const fetchImpl = loopbackFetch(platformFetch, { env: context.env });
    const remaining = () => deadlineAt - Date.now();
    if (remaining() <= 0) return null;
    try {
        // Both probes share the noun deadline and run together: sequential round trips ate the
        // 5 s budget on a loaded host and misread a live server as absent.
        const signal = AbortSignal.timeout(remaining());
        const [health, response] = await Promise.all([
            fetchImpl(`${base}/health`, { redirect: 'error', signal }),
            fetchImpl(`${base}/project/settings/status`, { redirect: 'error', signal }),
        ]);
        if (!health.ok || !response.ok) return null;
        const body = (await response.json()) as StatusResponse;
        if (body.projectId !== statusProjectId(context.cwd)) return null;
        if (!Array.isArray(body.cards) || body.cards.length !== PUBLIC_STATUS_NOUNS.length) return null;
        if (body.cards.map((card) => card.noun).join(',') !== PUBLIC_STATUS_NOUNS.join(',')) return null;
        if (!body.cards.every((card) => card.schemaVersion === 1)) return null;
        return body;
    } catch {
        return null;
    }
}

function selectLiveNounCard(response: StatusResponse, noun: StatusNoun): NounStatus | null {
    const card = response.cards.find((candidate) => candidate.noun === noun);
    if (card === undefined) return null;
    // Total source failure omits details; anything else must carry the typed details for this noun.
    if (card.details !== undefined && card.details.kind !== noun) return null;
    if (card.details === undefined && card.state !== 'unavailable' && card.state !== 'error') return null;
    return card;
}

/** Collect one noun status and report whether it came from the live backend or local fallback. */
export async function collectCliNounStatusWithSource(
    context: CliContext,
    noun: StatusNoun,
    overrides: Partial<NounStatusContext> = {},
): Promise<{ card: NounStatus; source: 'live' | 'local' }> {
    const deadlineAt = Date.now() + NOUN_STATUS_DEADLINE_MS;
    const live = await fetchLiveStatus(context, deadlineAt);
    if (live !== null) {
        const card = selectLiveNounCard(live, noun);
        if (card !== null) return { card, source: 'live' };
    }
    const extra: Partial<NounStatusContext> = {};
    if (noun === 'self') {
        try {
            extra.git = await gitContext(context.cwd);
        } catch {
            // Git absence is reported by the self collector itself.
        }
        extra.daemon = () => readDaemonStatusOrNull();
    }
    const remaining = Math.max(1, deadlineAt - Date.now());
    const card = await collectNounStatus(buildCliNounContext(context, { ...extra, ...overrides }), noun, {
        deadlineMs: remaining,
    });
    return { card, source: 'local' };
}

/** Collect one noun status for the CLI: live-backend parity first, then local read-only collectors. */
export async function collectCliNounStatus(
    context: CliContext,
    noun: StatusNoun,
    overrides: Partial<NounStatusContext> = {},
): Promise<NounStatus> {
    const { card } = await collectCliNounStatusWithSource(context, noun, overrides);
    return card;
}

/** Shared human rendering: heading, report fields, noun-specific details and diagnostics. */
export function renderNounStatusHuman(card: NounStatus): string {
    const lines: string[] = [`${card.title} (${card.noun}) — ${card.state}`, card.summary];
    const details = card.details;
    if (details !== undefined) {
        switch (details.kind) {
            case 'agent':
                lines.push(
                    `declared=${details.declared} running=${details.running} stopped=${details.stopped} observed=${details.observed}`,
                );
                for (const row of details.agents) {
                    const pid = row.pid === null ? '' : ` pid=${row.pid}`;
                    const session =
                        row.session === null
                            ? ''
                            : ` session=${row.session.mode}${row.session.id === undefined ? '' : `:${row.session.id}`}`;
                    lines.push(`  ${row.id}\t${row.type ?? '—'}\t${row.status}${pid}${session}`);
                }
                break;
            case 'builder':
                lines.push(
                    `branch=${details.branch ?? '—'} dirty=${details.dirty === null ? 'unknown' : details.dirty} package=${details.packageName ?? '—'} version=${details.version ?? '—'}`,
                    `taggedAtHead=${details.taggedAtHead === null ? 'unknown' : details.taggedAtHead} ahead=${details.ahead ?? '—'} behind=${details.behind ?? '—'} releaseReadiness=${details.releaseReadiness}`,
                );
                break;
            case 'decision':
                lines.push(
                    `decisions=${details.decisions ?? '—'} makers=${details.makers ?? '—'} configured=${details.configuredMakers ?? '—'} active=${details.assignedMakers ?? '—'} evidence=${details.evidenceState}`,
                );
                for (const maker of details.makerRows) {
                    const serves = maker.serves.length > 0 ? ` serves=${maker.serves.length}` : '';
                    lines.push(
                        `  maker ${maker.name} registered=${maker.registered} configured=${maker.configured}${serves} samples=${maker.samples ?? '—'} acceptedRate=${maker.acceptedRate === null ? '—' : maker.acceptedRate.toFixed(4)} fallbackRate=${maker.fallbackRate === null ? '—' : maker.fallbackRate.toFixed(4)}`,
                    );
                }
                for (const row of details.decisionRows) {
                    lines.push(
                        `  decision ${row.id} (${row.type}) maker=${row.maker} layer=${row.layer} evidence=${row.evidence === null ? 'unavailable' : `${row.evidence.recorded} recorded`}`,
                    );
                }
                break;
            case 'feature':
                lines.push(
                    `total=${details.total} active=${details.active} verifying=${details.verifying} blocked=${details.blocked} evidence=${details.evidenceState}`,
                    `byStatus ${Object.entries(details.byStatus)
                        .map(([status, count]) => `${status}=${count}`)
                        .join(' ')}`,
                );
                break;
            case 'history':
                lines.push(
                    `evidence=${details.evidenceState} sources=${details.sources.length} lastImportedAt=${details.lastImportedAt ?? '—'}`,
                );
                for (const source of details.sources) {
                    lines.push(`  ${source.id}\timportedFiles=${source.importedFiles ?? '—'}`);
                }
                break;
            case 'projects':
                lines.push(
                    `registered=${details.registered ?? '—'} local=${details.local ?? '—'} remote=${details.remote ?? '—'} running=${details.running ?? '—'} gateway=${details.gateway}`,
                );
                if (details.selected !== null) {
                    lines.push(
                        `  selected ${details.selected.name} prefix=${details.selected.prefix ?? '—'} port=${details.selected.port ?? '—'} state=${details.selected.state}`,
                    );
                }
                break;
            case 'rule':
                lines.push(
                    `ruleFiles=${details.ruleFiles} presets=${details.presets} enabledRules=${details.enabledRules} evidence=${details.evidenceState}`,
                );
                if (details.latestRun !== null) {
                    lines.push(
                        `  latestRun status=${details.latestRun.status} findings=${details.latestRun.findingCount} time=${details.latestRun.timestamp ?? '—'}`,
                    );
                }
                break;
            case 'self':
                lines.push(
                    `overall=${details.overallState} git=${details.git.branch ?? '—'}${details.git.dirty ? ' dirty' : ''}`,
                );
                for (const section of details.sections) {
                    lines.push(
                        `  ${section.key}: ${section.state}${section.message === '' ? '' : ` — ${section.message}`}`,
                    );
                }
                break;
            case 'task':
                lines.push(
                    `total=${details.total} ready=${details.ready} blocked=${details.blocked}`,
                    `byStatus ${Object.entries(details.byStatus)
                        .map(([status, count]) => `${status}=${count}`)
                        .join(' ')}`,
                );
                for (const folder of details.folders) lines.push(`  ${folder.label}\t${folder.count}`);
                break;
            case 'workflow':
                lines.push(
                    `total=${details.total} valid=${details.valid} invalid=${details.invalid} evidence=${details.evidenceState}`,
                );
                lines.push(
                    `byLayer ${
                        Object.entries(details.byLayer)
                            .map(([layer, count]) => `${layer}=${count}`)
                            .join(' ') || '(none)'
                    }`,
                );
                if (details.latestRun !== null) {
                    lines.push(
                        `  latestRun ${details.latestRun.name} state=${details.latestRun.state} time=${details.latestRun.time ?? '—'}`,
                    );
                }
                break;
        }
    }
    if (card.remedy !== null) lines.push(`remedy: ${card.remedy.command}`);
    return lines.join('\n');
}
