import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { isLocalHost, type ProjectEntry } from '@gobing-ai/spur-config/loader';
import {
    DatabaseInspector,
    DecisionLogDao,
    EvolutionProposalDao,
    openExistingDb,
    RuleEvalRunDao,
    RuleRunDao,
} from '@gobing-ai/spur-domain';
import { createNodeFileSystem, type FileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { parse as parseYaml } from 'yaml';
import { configuredSecretValues, redactAndBound } from '../observability/agent-execution';
import { type EvolutionProposalInput, evolutionProposalInputSchema } from '../services/evolution-service';
import { ProjectRegistry } from '../services/project-registry';
import { deriveVerifiedOutcome } from '../services/verified-outcome';

/** Check whether `repoRoot/package.json` identifies the `@gobing-ai/spur` source repo (1499 R4). */
export async function isSpurSourceRepo(repoRoot: string): Promise<boolean> {
    const fs = createNodeFileSystem();
    const pkgPath = join(repoRoot, 'package.json');
    if (!(await fs.exists(pkgPath))) return false;
    try {
        const parsed = JSON.parse(await fs.readFile(pkgPath)) as { name?: unknown };
        return parsed.name === '@gobing-ai/spur';
    } catch {
        return false;
    }
}

/** Categories of cross-project failure signatures extracted in v1. */
export type CrossProjectSignalCategory = 'rule-error' | 'decision-unreliable' | 'proposal';

/** Reasons a registered project may be skipped during aggregation. */
export type CrossProjectSkipReason = 'remote' | 'missing' | 'locked' | 'unmigrated' | 'error';

/** One anonymized, aggregated failure signature across local projects. */
export interface CrossProjectSignal {
    signatureKey: string;
    category: CrossProjectSignalCategory;
    artifactId: string;
    upstreamPath: string | null;
    projectCount: number;
    occurrences: number;
    firstSeen: string;
    lastSeen: string;
    crossProject: boolean;
    excerpts: string[];
}

/** Structured skip entry when a registered project cannot be aggregated. */
export interface CrossProjectSkippedProject {
    projectRef: string;
    reason: CrossProjectSkipReason;
    detail: string;
}

/** Per-source warning when a project DB is missing one source table. */
export interface CrossProjectSourceWarning {
    projectRef: string;
    source: 'rule_eval_runs' | 'decision_logs' | 'evolution_proposals';
    detail: string;
}

/** Per-project verified-outcome context. */
export interface CrossProjectContextSummary {
    projectRef: string;
    verifiedRate: number | null;
}

/** Return payload of {@link aggregateCrossProjectSignals}. */
export interface CrossProjectAggregationResult {
    signals: CrossProjectSignal[];
    skippedProjects: CrossProjectSkippedProject[];
    sourceWarnings: CrossProjectSourceWarning[];
    projects: CrossProjectContextSummary[];
}

/** Database handle type returned by {@link openExistingDb}. */
export type AggregatorDb = Awaited<ReturnType<typeof openExistingDb>>;

/** Options for {@link aggregateCrossProjectSignals}. */
export interface AggregateCrossProjectSignalsOptions {
    /** Registry instance or explicit project list (injectable for tests). */
    registry?: ProjectRegistry | readonly ProjectEntry[];
    /** Spur source repo root used to resolve bundled upstream artifacts. */
    sourceRepoRoot?: string;
    /** Lookback window in days (default: 30). */
    windowDays?: number;
    /** Minimum distinct projects required to flag `crossProject: true` (default: 2). */
    minProjects?: number;
    /** Clock override for deterministic tests. */
    now?: () => Date;
    /** Extra secret strings to redact from excerpts. */
    secrets?: readonly string[];
    /** Injectable git root-commit resolver for tests. */
    resolveGitRootCommit?: (projectDir: string) => Promise<string | null>;
    /** Injectable DB opener for tests. */
    openDb?: (dbPath: string) => Promise<AggregatorDb>;
    /** Injectable verified-outcome reader for tests. */
    readVerifiedRate?: (db: AggregatorDb, cwd: string, since: string) => Promise<number | null>;
}

const SOURCE_TABLES = ['rule_eval_runs', 'decision_logs', 'evolution_proposals'] as const;
const MAX_EXCERPTS_PER_SIGNAL = 3;
const MAX_EXCERPT_CHARS = 500;
const MIN_DECISION_SAMPLE = 5;
const UNRELIABLE_DECISION_SHARE = 0.5;

function shortHash(value: string): string {
    return createHash('sha256').update(value).digest('hex').slice(0, 12);
}

function computeSignatureKey(category: CrossProjectSignalCategory, artifactId: string): string {
    return createHash('sha256').update(`${category}\0${artifactId}`).digest('hex');
}

function isLockedError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /SQLITE_BUSY|database is locked/i.test(message);
}

async function defaultResolveGitRootCommit(projectDir: string): Promise<string | null> {
    try {
        const res = await new NodeProcessExecutor().run({
            command: 'git',
            args: ['rev-list', '--max-parents=0', 'HEAD'],
            cwd: projectDir,
            rejectOnError: false,
        });
        if (res.exitCode !== 0) return null;
        const firstLine = res.stdout.trim().split(/\r?\n/)[0]?.trim() ?? '';
        return firstLine.length > 0 ? firstLine : null;
    } catch {
        return null;
    }
}

async function defaultReadVerifiedRate(db: AggregatorDb, cwd: string, since: string): Promise<number | null> {
    try {
        const stat = await deriveVerifiedOutcome({ db, cwd, fs: createNodeFileSystem() }, { since });
        return stat?.verifiedRate ?? null;
    } catch {
        return null;
    }
}

async function walkYamlFiles(fs: FileSystem, dir: string): Promise<string[]> {
    if (!(await fs.exists(dir))) return [];
    const out: string[] = [];
    for (const name of await fs.readDir(dir)) {
        const full = join(dir, name);
        if (name.endsWith('.yaml') || name.endsWith('.yml')) {
            out.push(full);
        } else {
            try {
                out.push(...(await walkYamlFiles(fs, full)));
            } catch {
                // Not a directory.
            }
        }
    }
    return out;
}

interface BundledCatalogIndex {
    rulesById: Map<string, string>;
    decisionsById: Map<string, string>;
    repoRoot: string;
    fs: FileSystem;
}

async function buildBundledCatalogIndex(fs: FileSystem, sourceRepoRoot: string): Promise<BundledCatalogIndex> {
    const rulesById = new Map<string, string>();
    const decisionsById = new Map<string, string>();

    for (const file of await walkYamlFiles(fs, join(sourceRepoRoot, 'config', 'rules'))) {
        try {
            const parsed = parseYaml(await fs.readFile(file)) as { rules?: Array<{ id?: unknown }> } | null;
            const rel = relative(sourceRepoRoot, file).replace(/\\/g, '/');
            for (const rule of parsed?.rules ?? []) {
                if (typeof rule?.id === 'string' && rule.id.length > 0 && !rulesById.has(rule.id)) {
                    rulesById.set(rule.id, rel);
                }
            }
        } catch {
            // Skip malformed YAML files in catalog scan.
        }
    }

    for (const file of await walkYamlFiles(fs, join(sourceRepoRoot, 'config', 'decisions'))) {
        try {
            const parsed = parseYaml(await fs.readFile(file)) as { decisions?: Record<string, unknown> } | null;
            const rel = relative(sourceRepoRoot, file).replace(/\\/g, '/');
            for (const decisionId of Object.keys(parsed?.decisions ?? {})) {
                if (!decisionsById.has(decisionId)) {
                    decisionsById.set(decisionId, rel);
                }
            }
        } catch {
            // Skip malformed YAML files in catalog scan.
        }
    }

    return { rulesById, decisionsById, repoRoot: sourceRepoRoot, fs };
}

async function resolveUpstreamPath(
    catalog: BundledCatalogIndex,
    category: CrossProjectSignalCategory,
    artifactId: string,
    proposalTargetPath?: string,
): Promise<string | null> {
    if (category === 'rule-error') {
        return catalog.rulesById.get(artifactId) ?? null;
    }
    if (category === 'decision-unreliable') {
        return catalog.decisionsById.get(artifactId) ?? null;
    }
    if (proposalTargetPath) {
        const normalized = proposalTargetPath.replace(/\\/g, '/').replace(/^\.\//, '');
        if (normalized.startsWith('plugins/sp/') || normalized.startsWith('config/')) {
            if (await catalog.fs.exists(resolve(catalog.repoRoot, normalized))) {
                return normalized;
            }
        }
    }
    return null;
}

interface RedactionContext {
    projectPaths: string[];
    homeDir: string;
    registryNames: string[];
    secrets: readonly string[];
}

function redactExcerpt(raw: string, ctx: RedactionContext, maxChars = MAX_EXCERPT_CHARS): string {
    let text = raw.trim();
    if (!text) return '';

    // Replace longest paths first so subpaths do not leave fragments behind.
    const sortedPaths = [...ctx.projectPaths].sort((a, b) => b.length - a.length);
    for (const projectPath of sortedPaths) {
        if (projectPath.length > 0) {
            text = text.split(projectPath).join('<project>');
        }
    }
    if (ctx.homeDir.length > 0) {
        text = text.split(ctx.homeDir).join('~');
    }

    const sortedNames = [...ctx.registryNames].sort((a, b) => b.length - a.length);
    for (const name of sortedNames) {
        if (name.length > 0) {
            text = text.split(name).join('<project>');
        }
    }

    return redactAndBound(text, ctx.secrets, maxChars);
}

function redactArtifactId(artifactId: string, ctx: RedactionContext): string {
    const redacted = redactExcerpt(artifactId, ctx, Number.MAX_SAFE_INTEGER);
    return redacted === '' ? '<redacted>' : redacted;
}

interface RawObservation {
    category: CrossProjectSignalCategory;
    artifactId: string;
    timestamp: string;
    occurrences: number;
    excerpt: string;
    proposalTargetPath?: string;
}

interface SignalAccumulator {
    signatureKey: string;
    category: CrossProjectSignalCategory;
    artifactId: string;
    upstreamPath: string | null;
    projectKeys: Set<string>;
    occurrences: number;
    firstSeen: string;
    lastSeen: string;
    excerpts: string[];
}

async function recordObservation(
    accumulators: Map<string, SignalAccumulator>,
    catalog: BundledCatalogIndex,
    identityKey: string,
    obs: RawObservation,
    redactionCtx: RedactionContext,
): Promise<void> {
    const artifactId = redactArtifactId(obs.artifactId, redactionCtx);
    const signatureKey = computeSignatureKey(obs.category, artifactId);
    const upstreamPath = await resolveUpstreamPath(catalog, obs.category, artifactId, obs.proposalTargetPath);
    let acc = accumulators.get(signatureKey);
    if (!acc) {
        acc = {
            signatureKey,
            category: obs.category,
            artifactId,
            upstreamPath,
            projectKeys: new Set<string>(),
            occurrences: 0,
            firstSeen: obs.timestamp,
            lastSeen: obs.timestamp,
            excerpts: [],
        };
        accumulators.set(signatureKey, acc);
    } else if (!acc.upstreamPath && upstreamPath) {
        acc.upstreamPath = upstreamPath;
    }

    acc.projectKeys.add(identityKey);
    acc.occurrences += obs.occurrences;
    if (obs.timestamp < acc.firstSeen) acc.firstSeen = obs.timestamp;
    if (obs.timestamp > acc.lastSeen) acc.lastSeen = obs.timestamp;

    if (acc.excerpts.length < MAX_EXCERPTS_PER_SIGNAL && obs.excerpt.trim().length > 0) {
        const redacted = redactExcerpt(obs.excerpt, redactionCtx);
        if (redacted.length > 0 && !acc.excerpts.includes(redacted)) {
            acc.excerpts.push(redacted);
        }
    }
}

async function listAllDecisionLogsSince(db: AggregatorDb, since: string) {
    const dao = new DecisionLogDao(db);
    const rows = [];
    let cursor: { started_at: string; id: string } | undefined;
    for (let page = 0; page < 4; page += 1) {
        const res = await dao.list({ since, before: cursor, limit: 500 });
        rows.push(...res.rows);
        if (!res.nextCursor) break;
        cursor = res.nextCursor;
    }
    return rows;
}

/**
 * Aggregate anonymized failure signatures across all local projects in the
 * Spur project registry without making network calls or mutating project DBs.
 */
export async function aggregateCrossProjectSignals(
    options: AggregateCrossProjectSignalsOptions = {},
): Promise<CrossProjectAggregationResult> {
    const windowDays = options.windowDays ?? 30;
    const minProjects = options.minProjects ?? 2;
    const now = options.now ? options.now() : new Date();
    const since = new Date(now.getTime() - windowDays * 86_400_000).toISOString();
    const sourceRepoRoot = options.sourceRepoRoot ?? process.cwd();
    const resolveGitRootCommit = options.resolveGitRootCommit ?? defaultResolveGitRootCommit;
    const openDb = options.openDb ?? openExistingDb;
    const readVerifiedRate = options.readVerifiedRate ?? defaultReadVerifiedRate;

    let entries: readonly ProjectEntry[];
    if (Array.isArray(options.registry)) {
        entries = options.registry as readonly ProjectEntry[];
    } else {
        const registry = (options.registry ?? new ProjectRegistry()) as ProjectRegistry;
        if (typeof registry.peek === 'function') {
            const snapshot = registry.peek();
            if (snapshot.unreadable) throw new Error('project registry is unreadable');
            entries = snapshot.projects;
        } else {
            entries = await registry.list();
        }
    }

    const fs = createNodeFileSystem();
    const registryNames = entries.map((e) => e.name).filter((n) => n.length > 0);
    const secrets = options.secrets ?? configuredSecretValues(getEnvVars());
    const homeDir = homedir();
    const catalog = await buildBundledCatalogIndex(fs, sourceRepoRoot);

    const skippedProjects: CrossProjectSkippedProject[] = [];
    const sourceWarnings: CrossProjectSourceWarning[] = [];
    const projects: CrossProjectContextSummary[] = [];
    const accumulators = new Map<string, SignalAccumulator>();

    const seenRealpaths = new Set<string>();
    const rootCommitToIdentity = new Map<string, string>();

    for (const entry of entries) {
        if (!isLocalHost(entry.host)) {
            skippedProjects.push({
                projectRef: shortHash(entry.path),
                reason: 'remote',
                detail: `remote host (${entry.host}) skipped`,
            });
            continue;
        }

        let realPath: string;
        try {
            realPath = fs.realPath ? await fs.realPath(entry.path) : entry.path;
        } catch {
            skippedProjects.push({
                projectRef: shortHash(entry.path),
                reason: 'missing',
                detail: 'project directory does not exist',
            });
            continue;
        }

        if (seenRealpaths.has(realPath)) {
            continue;
        }
        seenRealpaths.add(realPath);

        const projectRef = shortHash(realPath);
        const dbPath = join(realPath, '.spur', 'spur.db');
        if (!(await fs.exists(dbPath))) {
            skippedProjects.push({
                projectRef,
                reason: 'missing',
                detail: '.spur/spur.db not found',
            });
            continue;
        }

        const rootCommit = await resolveGitRootCommit(realPath);
        let identityKey = projectRef;
        if (rootCommit) {
            const existing = rootCommitToIdentity.get(rootCommit);
            if (existing) {
                identityKey = existing;
            } else {
                rootCommitToIdentity.set(rootCommit, projectRef);
            }
        }

        const redactionCtx: RedactionContext = {
            projectPaths: realPath === entry.path ? [realPath] : [realPath, entry.path],
            homeDir,
            registryNames,
            secrets,
        };

        let db: AggregatorDb | undefined;
        try {
            db = await openDb(dbPath);
            const tables = new Set(await new DatabaseInspector(db).listTables());
            const hasAnySource = SOURCE_TABLES.some((table) => tables.has(table));
            if (!hasAnySource) {
                skippedProjects.push({
                    projectRef,
                    reason: 'unmigrated',
                    detail: 'database lacks all signature source tables',
                });
                continue;
            }

            const verifiedRate = await readVerifiedRate(db, realPath, since);
            projects.push({ projectRef, verifiedRate });

            if (tables.has('rule_eval_runs')) {
                const ruleRuns = await new RuleRunDao(db).list({ since, limit: 1000 });
                const evalDao = new RuleEvalRunDao(db);
                for (const run of ruleRuns) {
                    const evals = await evalDao.byRunId(run.id);
                    for (const row of evals) {
                        if (row.status !== 'failed') continue;
                        await recordObservation(
                            accumulators,
                            catalog,
                            identityKey,
                            {
                                category: 'rule-error',
                                artifactId: row.rule_id,
                                timestamp: row.completed_at ?? row.started_at,
                                occurrences: 1,
                                excerpt: row.error ?? row.findings_json ?? `rule ${row.rule_id} failed`,
                            },
                            redactionCtx,
                        );
                    }
                }
            } else {
                sourceWarnings.push({
                    projectRef,
                    source: 'rule_eval_runs',
                    detail: 'table rule_eval_runs missing',
                });
            }

            if (tables.has('decision_logs')) {
                const decisionRows = await listAllDecisionLogsSince(db, since);
                const grouped = new Map<string, typeof decisionRows>();
                for (const row of decisionRows) {
                    const list = grouped.get(row.decision_id) ?? [];
                    list.push(row);
                    grouped.set(row.decision_id, list);
                }
                for (const [decisionId, rows] of grouped.entries()) {
                    if (rows.length < MIN_DECISION_SAMPLE) continue;
                    const failures = rows.filter((r) => r.outcome === 'fallback' || r.outcome === 'rejected');
                    if (failures.length / rows.length < UNRELIABLE_DECISION_SHARE) continue;
                    const latest = failures[0] ?? rows[0];
                    if (!latest) continue;
                    await recordObservation(
                        accumulators,
                        catalog,
                        identityKey,
                        {
                            category: 'decision-unreliable',
                            artifactId: decisionId,
                            timestamp: latest.started_at,
                            occurrences: failures.length,
                            excerpt:
                                failures.find((f) => f.error || f.reason)?.error ??
                                failures.find((f) => f.reason)?.reason ??
                                `decision ${decisionId} ${failures.length}/${rows.length} fallback/rejected`,
                        },
                        redactionCtx,
                    );
                }
            } else {
                sourceWarnings.push({
                    projectRef,
                    source: 'decision_logs',
                    detail: 'table decision_logs missing',
                });
            }

            if (tables.has('evolution_proposals')) {
                const proposals = await new EvolutionProposalDao(db).list({ limit: 1000 });
                for (const row of proposals) {
                    if (row.created_at < since) continue;
                    await recordObservation(
                        accumulators,
                        catalog,
                        identityKey,
                        {
                            category: 'proposal',
                            artifactId: row.finding_key,
                            timestamp: row.created_at,
                            occurrences: 1,
                            excerpt: row.hypothesis,
                            proposalTargetPath: row.target_path,
                        },
                        redactionCtx,
                    );
                }
            } else {
                sourceWarnings.push({
                    projectRef,
                    source: 'evolution_proposals',
                    detail: 'table evolution_proposals missing',
                });
            }
        } catch (error) {
            skippedProjects.push({
                projectRef,
                reason: isLockedError(error) ? 'locked' : 'error',
                detail: error instanceof Error ? error.message : String(error),
            });
        } finally {
            if (db) {
                try {
                    await db.close();
                } catch {
                    // Best-effort close.
                }
            }
        }
    }

    const signals: CrossProjectSignal[] = [...accumulators.values()]
        .map((acc) => {
            const projectCount = acc.projectKeys.size;
            return {
                signatureKey: acc.signatureKey,
                category: acc.category,
                artifactId: acc.artifactId,
                upstreamPath: acc.upstreamPath,
                projectCount,
                occurrences: acc.occurrences,
                firstSeen: acc.firstSeen,
                lastSeen: acc.lastSeen,
                crossProject: acc.upstreamPath !== null && projectCount >= minProjects,
                excerpts: acc.excerpts,
            };
        })
        .sort((a, b) => {
            if (a.crossProject !== b.crossProject) return a.crossProject ? -1 : 1;
            if (a.projectCount !== b.projectCount) return b.projectCount - a.projectCount;
            if (a.occurrences !== b.occurrences) return b.occurrences - a.occurrences;
            return a.signatureKey.localeCompare(b.signatureKey);
        });

    return {
        signals,
        skippedProjects,
        sourceWarnings,
        projects,
    };
}

const RULES_PREFIX = ['config', 'rules', ''].join('/');
const WORKFLOWS_PREFIX = ['config', 'workflows', ''].join('/');

function inferTargetSurface(
    category: CrossProjectSignalCategory,
    upstreamPath: string,
): EvolutionProposalInput['targetSurface'] {
    if (category === 'rule-error' || upstreamPath.startsWith(RULES_PREFIX)) return 'rule';
    if (category === 'decision-unreliable' || upstreamPath.startsWith('config/decisions/')) return 'decision';
    if (upstreamPath.startsWith('plugins/sp/skills/')) return 'skill';
    if (upstreamPath.startsWith(WORKFLOWS_PREFIX)) return 'workflow';
    return 'code';
}

/**
 * Pure mapper converting eligible cross-project signals (`crossProject && upstreamPath`)
 * into validated {@link EvolutionProposalInput} items for `EvolutionService.ingestProposals`.
 */
export function toUpstreamProposals(signals: readonly CrossProjectSignal[]): EvolutionProposalInput[] {
    const out: EvolutionProposalInput[] = [];
    for (const signal of signals) {
        if (!signal.crossProject || !signal.upstreamPath) continue;
        const item = evolutionProposalInputSchema.parse({
            source: 'cross-project-aggregator',
            findingKey: signal.signatureKey,
            targetSurface: inferTargetSurface(signal.category, signal.upstreamPath),
            targetPath: signal.upstreamPath,
            autonomyTier: 2,
            hypothesis: `Cross-project ${signal.category} for ${signal.artifactId} observed across ${signal.projectCount} projects (${signal.occurrences} occurrences).`,
            expectedDelta: {
                projectCount: signal.projectCount,
                occurrences: signal.occurrences,
            },
            evidenceRef: `.spur/evolution/signals/${signal.signatureKey}.json`,
        });
        out.push(item);
    }
    return out;
}

/** Bounded local window for the daily local-signal collector (task 1622 R4). */
export interface LocalSignalWindow {
    since: string;
    until: string;
}

/** One project-scoped signal observation curated for the daily local funnel (1622 R4). */
export interface LocalSignalObservation {
    category: 'rule-error' | 'decision-unreliable';
    signatureKey: string;
    artifactId: string;
    occurrences: number;
    firstSeen: string;
    lastSeen: string;
    excerpt: string;
    upstreamPath: string | null;
}

/** Result of {@link collectLocalProjectSignals}. */
export interface LocalSignalCollection {
    signals: LocalSignalObservation[];
    warnings: string[];
}

/**
 * Explicit single-project, bounded-window collector over the injected DB handle (task 1622 R4).
 *
 * Reuses the aggregator's redaction, signature-key and catalog-resolution helpers, but never reads
 * the global project registry or a second project database: the daily caller supplies the current
 * workflow DB and the repository root, and the window is an explicit `[since, until]`.
 */
export async function collectLocalProjectSignals(
    db: AggregatorDb,
    root: string,
    window: LocalSignalWindow,
    opts: { secrets?: readonly string[]; sourceRepoRoot?: string; fs?: FileSystem; homeDir?: string } = {},
): Promise<LocalSignalCollection> {
    const fs = opts.fs ?? createNodeFileSystem();
    const catalog = await buildBundledCatalogIndex(fs, opts.sourceRepoRoot ?? process.cwd());
    const redactionCtx: RedactionContext = {
        projectPaths: [root],
        homeDir: opts.homeDir ?? homedir(),
        registryNames: [],
        secrets: opts.secrets ?? configuredSecretValues(getEnvVars()),
    };
    const sinceMs = Date.parse(window.since);
    const untilMs = Date.parse(window.until);
    if (!Number.isFinite(sinceMs) || !Number.isFinite(untilMs) || untilMs <= sinceMs) {
        return { signals: [], warnings: ['local-signal-window-invalid'] };
    }
    const inWindow = (value: string | null | undefined): string | null => {
        if (typeof value !== 'string' || value.trim() === '') return null;
        const ms = Date.parse(value);
        return Number.isFinite(ms) && ms >= sinceMs && ms <= untilMs ? value : null;
    };
    const warnings: string[] = [];
    const accumulators = new Map<string, SignalAccumulator>();
    const identityKey = shortHash(root);
    const tables = new Set(await new DatabaseInspector(db).listTables());

    if (tables.has('rule_eval_runs') && tables.has('rule_runs')) {
        const ruleRuns = await new RuleRunDao(db).list({ since: window.since, limit: 1000 });
        const evalDao = new RuleEvalRunDao(db);
        for (const run of ruleRuns) {
            if (Date.parse(run.started_at) > untilMs) continue;
            for (const row of await evalDao.byRunId(run.id)) {
                if (row.status !== 'failed') continue;
                const ts = inWindow(row.completed_at ?? row.started_at);
                if (ts === null) continue;
                await recordObservation(
                    accumulators,
                    catalog,
                    identityKey,
                    {
                        category: 'rule-error',
                        artifactId: row.rule_id,
                        timestamp: ts,
                        occurrences: 1,
                        excerpt: row.error ?? row.findings_json ?? `rule ${row.rule_id} failed`,
                    },
                    redactionCtx,
                );
            }
        }
    } else {
        warnings.push('rule_eval_runs missing');
    }

    if (tables.has('decision_logs')) {
        const decisionRows = (await listAllDecisionLogsSince(db, window.since)).filter(
            (row) => Date.parse(row.started_at) <= untilMs,
        );
        const grouped = new Map<string, typeof decisionRows>();
        for (const row of decisionRows) {
            const list = grouped.get(row.decision_id) ?? [];
            list.push(row);
            grouped.set(row.decision_id, list);
        }
        for (const [decisionId, rows] of grouped.entries()) {
            if (rows.length < MIN_DECISION_SAMPLE) continue;
            const failures = rows.filter((r) => r.outcome === 'fallback' || r.outcome === 'rejected');
            if (failures.length / rows.length < UNRELIABLE_DECISION_SHARE) continue;
            const latest = failures[0] ?? rows[0];
            if (!latest) continue;
            await recordObservation(
                accumulators,
                catalog,
                identityKey,
                {
                    category: 'decision-unreliable',
                    artifactId: decisionId,
                    timestamp: latest.started_at,
                    occurrences: failures.length,
                    excerpt:
                        failures.find((f) => f.error || f.reason)?.error ??
                        failures.find((f) => f.reason)?.reason ??
                        `decision ${decisionId} ${failures.length}/${rows.length} fallback/rejected`,
                },
                redactionCtx,
            );
        }
    } else {
        warnings.push('decision_logs missing');
    }

    const signals: LocalSignalObservation[] = [...accumulators.values()]
        .map((acc) => ({
            category: acc.category as LocalSignalObservation['category'],
            signatureKey: acc.signatureKey,
            artifactId: acc.artifactId,
            occurrences: acc.occurrences,
            firstSeen: acc.firstSeen,
            lastSeen: acc.lastSeen,
            excerpt: acc.excerpts[0] ?? '',
            upstreamPath: acc.upstreamPath,
        }))
        .sort((a, b) => b.occurrences - a.occurrences || a.signatureKey.localeCompare(b.signatureKey));
    return { signals, warnings };
}

const SAFE_SIGNAL_TARGET = /^(?:config\/(?:rules|decisions)\/|plugins\/sp\/)[A-Za-z0-9._/-]+$/;

/**
 * Pure local converter (task 1622 R4): only rule-error and decision-unreliable signals with a
 * concrete, safe, repo-relative resolved target become tier-2 proposals for the ledger. Missing or
 * unsafe targets and schema failures are diagnostics, never invented paths.
 */
export function toLocalSignalProposals(
    signals: readonly LocalSignalObservation[],
    evidenceRefBase: string,
): { proposals: EvolutionProposalInput[]; diagnostics: string[] } {
    const proposals: EvolutionProposalInput[] = [];
    const diagnostics: string[] = [];
    for (const signal of signals) {
        const target = signal.upstreamPath;
        if (target === null || target === '' || target.includes('..') || target.startsWith('/')) {
            diagnostics.push(`unresolved-target:${signal.signatureKey}`);
            continue;
        }
        if (!SAFE_SIGNAL_TARGET.test(target)) {
            diagnostics.push(`unsafe-target:${signal.signatureKey}`);
            continue;
        }
        const source = signal.category === 'rule-error' ? 'rule-trace' : 'decision-reliability';
        const targetSurface = signal.category === 'rule-error' ? 'rule' : 'decision';
        const parsed = evolutionProposalInputSchema.safeParse({
            source,
            findingKey: signal.signatureKey,
            targetSurface,
            targetPath: target,
            autonomyTier: 2,
            hypothesis: `Observed ${signal.occurrences} ${signal.category} occurrence(s) for ${signal.artifactId} in the daily window; repair ${target} so the failure stops recurring.`,
            expectedDelta: { occurrences: -signal.occurrences },
            evidenceRef: `${evidenceRefBase}#${signal.signatureKey}`,
        });
        if (!parsed.success) {
            diagnostics.push(`invalid-proposal:${signal.signatureKey}`);
            continue;
        }
        proposals.push(parsed.data);
    }
    return { proposals, diagnostics };
}
