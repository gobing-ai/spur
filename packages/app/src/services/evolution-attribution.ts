/**
 * Deterministic daily observation + 7-day post-fix recurrence attribution for the Self-Improvement
 * Memory ledger (feature I628, task 1621 R3/R4).
 *
 * The prospective observation ledger records one row per validated daily history-anatomy
 * publication: the exact section-4 finding keys observed that day (an empty array is a real
 * observed day, a missing row is unknown — never a fabricated zero day). Attribution reads only
 * complete observed windows: for a certified direct application on local day D, it compares the
 * finding's presence over the seven local days before D with the seven after it (D itself is
 * excluded) and records one measured recurrence trial per application — positive when recurrence
 * drops, negative when it does not. It never changes the effect status or cooldown, and never
 * invents a baseline.
 */
import { createHash } from 'node:crypto';
import type {
    EvolutionDailyObservationDao,
    EvolutionDailyObservationRow,
    EvolutionProposalDao,
    EvolutionProposalRow,
    EvolutionTrialDao,
    EvolutionTrialRow,
} from '@gobing-ai/spur-domain';
import { parseProvenance } from './history-anatomy';

const CATEGORIES = ['reliability', 'repetition', 'workflow', 'performance', 'coverage', 'telemetry', 'positive'];

function sha256(text: string): string {
    return createHash('sha256').update(text).digest('hex');
}

/** Deterministic attribution trial id, keyed by the effect trial it measures (1621 R3). */
export function recurrenceTrialId(effectTrialId: string): string {
    return `evt_${sha256(`recurrence-v1|${effectTrialId}`).slice(0, 32)}`;
}

/** The `YYYY-MM-DD` local calendar date of an instant in a timezone, or null when unreadable. */
export function localDateInZone(iso: string, timeZone: string): string | null {
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return null;
    try {
        return new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).format(at);
    } catch {
        return null;
    }
}

/** Calendar-day arithmetic on `YYYY-MM-DD` values — DST-safe because the value is a local date. */
export function addLocalDays(day: string, delta: number): string {
    const date = new Date(`${day}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + delta);
    return date.toISOString().slice(0, 10);
}

function sectionBody(markdown: string, name: string): string | undefined {
    const idx = markdown.search(new RegExp(`^##\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'im'));
    if (idx === -1) return undefined;
    const tail = markdown.slice(idx);
    const next = tail.slice(1).search(/^##\s+/im);
    return next === -1 ? tail : tail.slice(0, next + 1);
}

/**
 * Sorted unique exact section-4 finding keys from a report body — the observation's payload.
 * Accepts both authored shapes (the bullet `key` field and the legacy pipe row).
 */
export function extractSection4FindingKeys(reportMarkdown: string): string[] {
    const body = sectionBody(reportMarkdown, 'Findings');
    if (body === undefined) return [];
    const keys = new Set<string>();
    for (const match of body.matchAll(/`([a-z]+:[A-Za-z0-9][\w./:+-]*)`/g)) {
        const key = match[1] as string;
        if (CATEGORIES.includes(key.split(':')[0] as string)) keys.add(key);
    }
    for (const match of body.matchAll(/^\|\s*([a-z]+:[^\s|]+)\s*\|/gm)) {
        const key = match[1] as string;
        if (CATEGORIES.includes(key.split(':')[0] as string)) keys.add(key);
    }
    return [...keys].sort();
}

/** Validated daily publication provenance (1621 R3). */
export interface DailyPublicationProvenance {
    day: string;
    timeZone: string;
    since: string;
    until: string;
    runId: string;
}

/**
 * Read the published report's frozen provenance and accept it only as a validated, closed daily
 * calendar-day publication: `validatedAt` + `runId` present (1620), `windowState: closed`,
 * `mode: daily`, and both bounds naming the same local date as `identity.date`.
 */
export function validatedDailyProvenance(reportMarkdown: string): DailyPublicationProvenance | null {
    const p = parseProvenance(reportMarkdown);
    if (p === null) return null;
    if (p.identity.mode !== 'daily' || p.windowState !== 'closed') return null;
    if (p.validatedAt.trim() === '' || (p.runId ?? '').trim() === '') return null;
    const day = p.identity.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    const { since, until } = p.identity.bounds;
    if (!since.startsWith(day) || !until.startsWith(day)) return null;
    return { day, timeZone: p.identity.timezone, since, until, runId: p.runId as string };
}

/** Result of recording today's observation. */
export interface DailyObservationOutcome {
    recorded: boolean;
    day?: string;
    findingKeys?: number;
    diagnostic?: string;
}

/** One attribution decision for one certified effect trial. */
export interface AttributionOutcome {
    effectTrialId: string;
    trialId: string;
    outcome: 'promoted' | 'rejected' | 'skipped';
    reason?: string;
    preCount?: number;
    postCount?: number;
}

/** Result of the daily attribution pass. */
export interface DailyAttributionResult {
    observation: DailyObservationOutcome;
    attributions: AttributionOutcome[];
    diagnostics: string[];
}

/** Dependencies of {@link EvolutionAttributionService} (the three evolution DAOs). */
export interface EvolutionAttributionDeps {
    observations: EvolutionDailyObservationDao;
    proposals: EvolutionProposalDao;
    trials: EvolutionTrialDao;
    now?: () => Date;
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

/** Deterministic daily observation + recurrence attribution (1621 R3/R4). */
export class EvolutionAttributionService {
    private readonly now: () => Date;

    constructor(private readonly deps: EvolutionAttributionDeps) {
        this.now = deps.now ?? (() => new Date());
    }

    /** Record the first validated observation for the report's local day; never rewrites a day. */
    async recordObservation(input: { reportMarkdown: string; now?: Date }): Promise<DailyObservationOutcome> {
        const prov = validatedDailyProvenance(input.reportMarkdown);
        if (prov === null) return { recorded: false, diagnostic: 'unvalidated-or-non-daily-provenance' };
        const keys = extractSection4FindingKeys(input.reportMarkdown);
        const row: EvolutionDailyObservationRow = {
            day: prov.day,
            time_zone: prov.timeZone,
            since: prov.since,
            until: prov.until,
            report_digest: sha256(input.reportMarkdown),
            run_id: prov.runId,
            finding_keys_json: JSON.stringify(keys),
            recorded_at: (input.now ?? this.now()).toISOString(),
        };
        const { row: stored, inserted, missing } = await this.deps.observations.insertOnce(row);
        if (missing === true) {
            return {
                recorded: false,
                day: prov.day,
                findingKeys: keys.length,
                diagnostic: 'missing-observation-table',
            };
        }
        if (inserted) return { recorded: true, day: prov.day, findingKeys: keys.length };
        if (stored.report_digest === row.report_digest || stored.run_id === row.run_id) {
            return { recorded: false, day: prov.day, findingKeys: keys.length };
        }
        return {
            recorded: false,
            day: prov.day,
            findingKeys: keys.length,
            diagnostic: `differing-report-ignored:${prov.day}`,
        };
    }

    /**
     * Run the recurrence attribution over promoted review-effect trials. Every skip is a typed
     * diagnostic; a genuine DB error surfaces as a diagnostic rather than failing publication.
     */
    async attribute(now: Date = this.now()): Promise<{ attributions: AttributionOutcome[]; diagnostics: string[] }> {
        const attributions: AttributionOutcome[] = [];
        const diagnostics: string[] = [];
        const todayUtc = now.toISOString().slice(0, 10);
        const nowIso = now.toISOString();
        let rows: EvolutionTrialRow[];
        try {
            rows = await this.deps.trials.listByOutcomeInRange({
                outcome: 'promoted',
                from: `${addLocalDays(todayUtc, -30)}T00:00:00.000Z`,
                to: `${addLocalDays(todayUtc, 1)}T00:00:00.000Z`,
                limit: 500,
            });
        } catch (error) {
            return { attributions, diagnostics: [`attribution-read-failed:${errorText(error)}`] };
        }
        for (const row of rows) {
            const delta = parseJson(row.measured_delta_json);
            if (delta === null || typeof delta !== 'object') continue;
            const envelope = delta as Record<string, unknown>;
            if (envelope.kind !== 'review-effect-v1') continue;
            const effectiveAt = typeof envelope.effectiveAt === 'string' ? envelope.effectiveAt : '';
            const findingKey = typeof envelope.findingKey === 'string' ? envelope.findingKey : '';
            if (effectiveAt === '' || findingKey === '') {
                diagnostics.push(`effect-metadata-incomplete:${row.id}`);
                continue;
            }
            const trialId = recurrenceTrialId(row.id);
            const skip = (reason: string): void => {
                attributions.push({ effectTrialId: row.id, trialId, outcome: 'skipped', reason });
            };
            if ((await this.deps.trials.findById(trialId)) !== null) {
                skip('replayed');
                continue;
            }
            // Resolve the application's local calendar day in the timezone the project's daily
            // observations are recorded in (the nearest observed report's zone).
            const effectiveDay = effectiveAt.slice(0, 10);
            const nearby = await this.deps.observations.listRange(
                addLocalDays(effectiveDay, -2),
                addLocalDays(effectiveDay, 2),
                11,
            );
            const timeZone = nearby[0]?.time_zone;
            const day = timeZone === undefined ? null : localDateInZone(effectiveAt, timeZone);
            if (timeZone === undefined || day === null) {
                diagnostics.push(`application-day-unknown:${row.id}`);
                continue;
            }
            const todayLocal = localDateInZone(nowIso, timeZone) ?? todayUtc;
            if (todayLocal < addLocalDays(day, 7) || todayLocal > addLocalDays(day, 14)) {
                diagnostics.push(`outside-attribution-window:${row.id}`);
                continue;
            }
            const preDays = Array.from({ length: 7 }, (_, i) => addLocalDays(day, i - 7));
            const postDays = Array.from({ length: 7 }, (_, i) => addLocalDays(day, i + 1));
            const windowDays = [...preDays, ...postDays];
            const observed = await this.deps.observations.listRange(addLocalDays(day, -7), addLocalDays(day, 7), 21);
            const byDay = new Map(observed.map((r) => [r.day, r]));
            if (windowDays.some((d) => !byDay.has(d))) {
                diagnostics.push(`incomplete-window:${row.id}`);
                continue;
            }
            const zones = new Set(windowDays.map((d) => byDay.get(d)?.time_zone as string));
            if (zones.size !== 1 || !zones.has(timeZone)) {
                diagnostics.push(`mixed-timezone-window:${row.id}`);
                continue;
            }
            const present = (d: string): boolean => {
                const parsed = parseJson(byDay.get(d)?.finding_keys_json as string);
                return Array.isArray(parsed) && parsed.includes(findingKey);
            };
            const preCount = preDays.filter(present).length;
            const postCount = postDays.filter(present).length;
            if (preCount < 1) {
                diagnostics.push(`zero-baseline:${row.id}`);
                continue;
            }
            const proposal: EvolutionProposalRow | null = await this.deps.proposals.findById(row.proposal_id);
            if (proposal === null) {
                diagnostics.push(`proposal-missing:${row.id}`);
                continue;
            }
            const positive = postCount < preCount;
            const outcome = positive ? 'promoted' : 'rejected';
            const measuredDelta = JSON.stringify({
                kind: 'recurrence-v1',
                effectTrialId: row.id,
                findingKey,
                applicationDay: day,
                baseline: { from: preDays[0], to: preDays[6] },
                post: { from: postDays[0], to: postDays[6] },
                preCount,
                postCount,
                delta: postCount - preCount,
                sourceReportDigests: windowDays.map((d) => ({
                    day: d,
                    digest: (byDay.get(d) as EvolutionDailyObservationRow).report_digest,
                })),
            });
            try {
                await this.deps.trials.recordOnceWithStatus(
                    {
                        trial: {
                            id: trialId,
                            proposal_id: proposal.id,
                            run_id: null,
                            measured_delta_json: measuredDelta,
                            outcome,
                            negative_root_cause: positive
                                ? null
                                : `recurrence not reduced: ${preCount} -> ${postCount} over 7-day windows`,
                            created_at: nowIso,
                        },
                        proposalId: proposal.id,
                        // Evidence only: the effect status and cooldown are preserved.
                        status: proposal.status,
                        cooldown_until: proposal.cooldown_until,
                        updated_at: proposal.updated_at,
                    },
                    { status: proposal.status, updated_at: proposal.updated_at },
                );
                attributions.push({ effectTrialId: row.id, trialId, outcome, preCount, postCount });
            } catch (error) {
                if ((await this.deps.trials.findById(trialId)) !== null) {
                    skip('replayed');
                    continue;
                }
                diagnostics.push(`attribution-write-failed:${row.id}:${errorText(error)}`);
            }
        }
        return { attributions, diagnostics };
    }

    /** The daily pass: record this report's observation, then attribute eligible effects. */
    async run(input: { reportMarkdown: string; now?: Date }): Promise<DailyAttributionResult> {
        const diagnostics: string[] = [];
        let observation: DailyObservationOutcome;
        try {
            observation = await this.recordObservation(input);
        } catch (error) {
            observation = { recorded: false, diagnostic: `observation-write-failed:${errorText(error)}` };
        }
        if (observation.diagnostic !== undefined) diagnostics.push(observation.diagnostic);
        const attributed = await this.attribute(input.now ?? this.now());
        diagnostics.push(...attributed.diagnostics);
        return { observation, attributions: attributed.attributions, diagnostics };
    }
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
