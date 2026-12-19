import type { SpurConfig } from '@gobing-ai/spur-config';
import type { NounStatus, StatusResponse } from '@gobing-ai/spur-contracts';
import type { DecisionStatusReadiness } from '../decision/decision-status-readiness';
import { collectSelfStatus, type SelfStatusAggregate, type SelfStatusSection } from '../services/self-status';

/** Link map from a card noun to the Board page that reads it. */
export const NOUN_STATUS_LINKS: Readonly<Record<string, string>> = {
    agent: '/board/settings/agents',
    decision: '/board/settings/decisions',
    'self.workflows': '/board/settings/workflows',
    'self.projects': '/board/projects',
};

/** Minimal agent-spec projection mapped into the card metrics. */
export interface AgentSpecSummary {
    id: string;
    name?: string;
    type?: string;
}

/** Inputs for {@link collectNounStatuses}; every reader is injectable for tests. */
export interface NounStatusContext {
    cwd: string;
    env: Record<string, string | undefined>;
    config?: SpurConfig | null;
    version?: string | null;
    selfStatus?: () => Promise<SelfStatusAggregate>;
    agentSpecs?: () => Promise<readonly AgentSpecSummary[]>;
    decisionReadiness?: () => Promise<DecisionStatusReadiness>;
}

/** Options for {@link collectNounStatuses}. */
export interface NounStatusCollectOptions {
    deadlineMs?: number;
}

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
        link: NOUN_STATUS_LINKS[noun] ?? null,
        source: section.source,
        durationMs: null,
    };
}

/** Map the fleet agent-spec listing into the shared NounStatus envelope. */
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
        remedy: specs.length === 0 ? { command: 'spur agent list --specs' } : null,
        link: NOUN_STATUS_LINKS.agent ?? null,
        source: 'services/fleet-service.ts',
        durationMs: null,
    };
}

/** Map the decision readiness overlay into the shared NounStatus envelope. */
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
        link: NOUN_STATUS_LINKS.decision ?? null,
        source: 'decision/decision-status-readiness.ts',
        durationMs: null,
    };
}

type RaceResult<T> = { ok: true; value: T; ms: number } | { ok: false; ms: number; summary: string };

async function raceSource<T>(run: () => Promise<T>, deadlineMs: number): Promise<RaceResult<T>> {
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), deadlineMs);
        if (typeof timer === 'object' && 'unref' in timer) timer.unref();
    });
    try {
        const value = await Promise.race([run(), timeout]);
        const ms = Date.now() - started;
        if (value === 'timeout') return { ok: false, ms, summary: `timed out after ${deadlineMs}ms` };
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

const EMPTY_DECISION_READINESS: DecisionStatusReadiness = {
    makers: [],
    perDecision: [],
    evidenceWindow: { since: null, basis: 'retained-ledger' },
};

/**
 * Collect one readiness card per source (self sections, agent specs, decision readiness) under
 * one shared deadline. A source that times out or throws yields an `unavailable` card and flips
 * `partial: true` — no card is dropped.
 */
export async function collectNounStatuses(
    ctx: NounStatusContext,
    opts: NounStatusCollectOptions = {},
): Promise<StatusResponse> {
    const deadlineMs = opts.deadlineMs ?? 5000;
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
        raceSource(selfReader, deadlineMs),
        raceSource(agentReader, deadlineMs),
        raceSource(decisionReader, deadlineMs),
    ]);

    const cards: NounStatus[] = [];
    let partial = false;

    if (selfRes.ok) {
        for (const [id, section] of Object.entries(selfRes.value.sections)) {
            if (id === 'agents' || id === 'decisions') continue;
            cards.push({ ...selfSectionToNounStatus(id, section), durationMs: selfRes.ms });
        }
    } else {
        partial = true;
        cards.push(
            unavailableCard('self', 'Self status', 'spur self status --json', selfRes.summary, null, selfRes.ms),
        );
    }

    if (agentRes.ok) {
        cards.push({ ...agentSpecsToNounStatus(agentRes.value), durationMs: agentRes.ms });
    } else {
        partial = true;
        cards.push(
            unavailableCard(
                'agent',
                'Agents',
                'spur agent status --json',
                agentRes.summary,
                NOUN_STATUS_LINKS.agent ?? null,
                agentRes.ms,
            ),
        );
    }

    if (decisionRes.ok) {
        cards.push({ ...decisionReadinessToNounStatus(decisionRes.value), durationMs: decisionRes.ms });
    } else {
        partial = true;
        cards.push(
            unavailableCard(
                'decision',
                'Decisions',
                'spur decision status --json',
                decisionRes.summary,
                NOUN_STATUS_LINKS.decision ?? null,
                decisionRes.ms,
            ),
        );
    }

    return { cards, generatedAt: new Date().toISOString(), partial };
}
