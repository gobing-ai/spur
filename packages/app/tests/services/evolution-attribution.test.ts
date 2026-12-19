import { describe, expect, test } from 'bun:test';
import {
    applyCliMigrations,
    EvolutionDailyObservationDao,
    EvolutionProposalDao,
    EvolutionTrialDao,
} from '@gobing-ai/spur-domain';
import { createDbAdapter, type DbAdapter } from '@gobing-ai/ts-db';
import {
    addLocalDays,
    EvolutionAttributionService,
    extractSection4FindingKeys,
    recurrenceTrialId,
    validatedDailyProvenance,
} from '../../src/services/evolution-attribution';

const KEY = 'workflow:agents-md:navigation';
const TZ = 'America/Los_Angeles';
const DAY = '2026-12-10';
const DOW = '2026-12-18T00:00:00.000Z'; // after D+7 (2026-12-17)

function observedDay(day: string): string {
    return `${day}T00:00:00.000-08:00`;
}
function observedUntil(day: string): string {
    return `${day}T23:59:59.999-08:00`;
}

function reportMarkdown(
    day: string,
    opts: {
        keys?: string[];
        runId?: string | null;
        validatedAt?: string | null;
        mode?: string;
        windowState?: string;
    } = {},
): string {
    const keys = opts.keys ?? [];
    const lines = [
        '---',
        'identity:',
        '  contractVersion: "1"',
        `  mode: ${opts.mode ?? 'daily'}`,
        `  date: "${day}"`,
        `  timezone: ${TZ}`,
        '  bounds:',
        `    since: ${observedDay(day)}`,
        `    until: ${observedUntil(day)}`,
        '  sources:',
        `windowState: "${opts.windowState ?? 'closed'}"`,
        'generatedAt: "2026-12-18T23:00:00.000Z"',
        ...(opts.validatedAt === null ? [] : [`validatedAt: "${opts.validatedAt ?? '2026-12-18T23:05:00.000Z'}"`]),
        'artifactDigest: "abc"',
        ...(opts.runId === null ? [] : [`runId: "${opts.runId ?? 'run-1'}"`]),
        'coverage:',
        '---',
        '',
        `# History anatomy report — ${day}`,
        '',
        '## Scope and provenance',
        '',
        'body',
        '',
        '## Findings',
        '',
        ...keys.flatMap((key) => [`### ${key}`, '', `- \`key\`: \`${key}\``, '']),
        '## Evidence ledger',
    ];
    return lines.join('\n');
}

async function freshDb(): Promise<DbAdapter> {
    const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
    await applyCliMigrations(adapter);
    return adapter;
}

async function serviceOn(adapter: DbAdapter, now: Date = new Date(DOW)) {
    const observations = new EvolutionDailyObservationDao(adapter);
    const proposals = new EvolutionProposalDao(adapter);
    const trials = new EvolutionTrialDao(adapter);
    const service = new EvolutionAttributionService({ observations, proposals, trials, now: () => now });
    return { service, observations, proposals, trials };
}

async function seedEffect(
    adapter: DbAdapter,
    opts: { outcome?: 'promoted' | 'evaluating'; kind?: string; effectiveAt?: string } = {},
) {
    const proposals = new EvolutionProposalDao(adapter);
    const trials = new EvolutionTrialDao(adapter);
    const proposal = await proposals.insert({
        id: 'evp_1',
        source: 'history-anatomy',
        finding_key: KEY,
        target_surface: 'code',
        target_path: 'AGENTS.md',
        autonomy_tier: 1,
        hypothesis: 'Shorter navigation reduces file-hunt turns',
        expected_delta_json: '{}',
        status: 'promoted',
        cooldown_until: '2027-01-01T00:00:00.000Z',
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-09T00:00:00.000Z',
    });
    const effectiveAt = opts.effectiveAt ?? `${DAY}T18:00:00.000Z`;
    const trial = await trials.insert({
        id: 'evt_effect',
        proposal_id: proposal.id,
        run_id: 'review-run',
        measured_delta_json: JSON.stringify({
            kind: opts.kind ?? 'review-effect-v1',
            reviewId: 'ir-1',
            actionKey: 'at-1',
            disposition: 'applied',
            effectiveAt,
            findingKey: KEY,
            targetPath: 'AGENTS.md',
        }),
        outcome: opts.outcome ?? 'promoted',
        created_at: `${DAY}T18:00:05.000Z`,
    });
    return { proposal, trial };
}

async function seedDay(adapter: DbAdapter, day: string, keys: string[], timeZone = TZ) {
    return new EvolutionDailyObservationDao(adapter).insertOnce({
        day,
        time_zone: timeZone,
        since: observedDay(day),
        until: observedUntil(day),
        report_digest: `digest-${day}`,
        run_id: `run-${day}`,
        finding_keys_json: JSON.stringify(keys),
        recorded_at: `${day}T23:00:00.000Z`,
    });
}

async function seedWindow(
    adapter: DbAdapter,
    pre: number,
    post: number,
    opts: { skipDay?: string; zoneDay?: string; zone?: string } = {},
) {
    const preDays = Array.from({ length: 7 }, (_, i) => addLocalDays(DAY, i - 7));
    const postDays = Array.from({ length: 7 }, (_, i) => addLocalDays(DAY, i + 1));
    for (const [index, day] of [...preDays, ...postDays].entries()) {
        if (opts.skipDay === day) continue;
        const inPre = index < 7;
        const present = inPre ? index < pre : index - 7 < post;
        const zone = opts.zoneDay === day ? (opts.zone ?? 'UTC') : TZ;
        await seedDay(adapter, day, present ? [KEY, 'telemetry:other:x'] : [], zone);
    }
    return { preDays, postDays };
}

describe('validated daily provenance (1621 R3)', () => {
    test('accepts only a validated closed daily calendar-day report', () => {
        expect(validatedDailyProvenance(reportMarkdown(DAY))).toEqual({
            day: DAY,
            timeZone: TZ,
            since: observedDay(DAY),
            until: observedUntil(DAY),
            runId: 'run-1',
        });
        expect(validatedDailyProvenance(reportMarkdown(DAY, { validatedAt: null }))).toBeNull();
        expect(validatedDailyProvenance(reportMarkdown(DAY, { runId: null }))).toBeNull();
        expect(validatedDailyProvenance(reportMarkdown(DAY, { mode: 'ad-hoc' }))).toBeNull();
        expect(validatedDailyProvenance(reportMarkdown(DAY, { windowState: 'provisional' }))).toBeNull();
        expect(validatedDailyProvenance('# no frontmatter')).toBeNull();
    });

    test('extractSection4FindingKeys is sorted, unique and closed-category only', () => {
        const keys = extractSection4FindingKeys(
            reportMarkdown(DAY, {
                keys: [KEY, 'telemetry:derived:gap', KEY, 'not-a-category:foo:bar'],
            }).replace('## Evidence ledger', '| performance:codex:cost-surge | row |\n\n## Evidence ledger'),
        );
        expect(keys).toEqual(['performance:codex:cost-surge', 'telemetry:derived:gap', KEY]);
    });
});

describe('recordObservation (1621 R3/R4)', () => {
    test('records the first validated observation and replays cache hits without rewriting the day', async () => {
        const adapter = await freshDb();
        const { service } = await serviceOn(adapter);
        const first = await service.recordObservation({ reportMarkdown: reportMarkdown(DAY, { keys: [KEY] }) });
        expect(first).toEqual({ recorded: true, day: DAY, findingKeys: 1 });

        const replay = await service.recordObservation({ reportMarkdown: reportMarkdown(DAY, { keys: [KEY] }) });
        expect(replay).toEqual({ recorded: false, day: DAY, findingKeys: 1 });

        const differing = await service.recordObservation({
            reportMarkdown: reportMarkdown(DAY, { keys: [KEY], runId: 'run-2' }),
        });
        expect(differing.diagnostic).toBe(`differing-report-ignored:${DAY}`);
    });

    test('unvalidated, ad-hoc or provisional publications are ignored', async () => {
        const adapter = await freshDb();
        const { service, observations } = await serviceOn(adapter);
        for (const markdown of [
            reportMarkdown(DAY, { validatedAt: null }),
            reportMarkdown(DAY, { mode: 'ad-hoc' }),
            reportMarkdown(DAY, { windowState: 'provisional' }),
        ]) {
            const result = await service.recordObservation({ reportMarkdown: markdown });
            expect(result.recorded).toBe(false);
            expect(result.diagnostic).toBe('unvalidated-or-non-daily-provenance');
        }
        expect(await observations.findByDay(DAY)).toBeNull();
    });

    test('an empty observed day is recorded as a real empty array and stays immutable', async () => {
        const adapter = await freshDb();
        const { service, observations } = await serviceOn(adapter);
        const result = await service.recordObservation({ reportMarkdown: reportMarkdown(DAY) });
        expect(result).toEqual({ recorded: true, day: DAY, findingKeys: 0 });
        expect((await observations.findByDay(DAY))?.finding_keys_json).toBe('[]');
        expect((await service.recordObservation({ reportMarkdown: reportMarkdown(DAY) })).recorded).toBe(false);
    });

    test('a missing table degrades to a visible observation diagnostic', async () => {
        const adapter = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        const { service } = await serviceOn(adapter);
        const result = await service.run({ reportMarkdown: reportMarkdown(DAY, { keys: [KEY] }) });
        expect(result.observation.recorded).toBe(false);
        expect(result.observation.diagnostic).toBe('missing-observation-table');
        expect(result.diagnostics).toContain('missing-observation-table');
    });
});

describe('attribute — 7-day pre/post recurrence windows (1621 R3)', () => {
    test('post-fix recurrence lower than baseline records a positive promoted trial and preserves the proposal state', async () => {
        const adapter = await freshDb();
        const { service, trials, proposals } = await serviceOn(adapter);
        await seedEffect(adapter);
        await seedWindow(adapter, 4, 1);

        const { attributions, diagnostics } = await service.attribute();
        expect(diagnostics).toEqual([]);
        expect(attributions).toEqual([
            {
                effectTrialId: 'evt_effect',
                trialId: recurrenceTrialId('evt_effect'),
                outcome: 'promoted',
                preCount: 4,
                postCount: 1,
            },
        ]);
        const row = await trials.findById(recurrenceTrialId('evt_effect'));
        expect(row?.outcome).toBe('promoted');
        expect(row?.negative_root_cause).toBeNull();
        const delta = JSON.parse(row?.measured_delta_json ?? '{}') as Record<string, unknown>;
        expect(delta.kind).toBe('recurrence-v1');
        expect(delta.effectTrialId).toBe('evt_effect');
        expect(delta.preCount).toBe(4);
        expect(delta.postCount).toBe(1);
        expect(delta.delta).toBe(-3);
        expect((delta.sourceReportDigests as unknown[]).length).toBe(14);
        // Evidence only: the proposal status and cooldown are untouched.
        const after = await proposals.findById('evp_1');
        expect(after?.status).toBe('promoted');
        expect(after?.cooldown_until).toBe('2027-01-01T00:00:00.000Z');
    });

    test('unchanged or worse recurrence records a negative attribution trial without auto-revert', async () => {
        const adapter = await freshDb();
        const { service, trials, proposals } = await serviceOn(adapter);
        await seedEffect(adapter);
        await seedWindow(adapter, 2, 3);

        const { attributions } = await service.attribute();
        expect(attributions[0]?.outcome).toBe('rejected');
        const row = await trials.findById(recurrenceTrialId('evt_effect'));
        expect(row?.outcome).toBe('rejected');
        expect(row?.negative_root_cause).toContain('2 -> 3');
        const after = await proposals.findById('evp_1');
        expect(after?.status).toBe('promoted');
        expect(after?.cooldown_until).toBe('2027-01-01T00:00:00.000Z');
    });

    test('a repeated measurement and the run replay never duplicate the attribution trial', async () => {
        const adapter = await freshDb();
        const { service, trials } = await serviceOn(adapter);
        await seedEffect(adapter);
        await seedWindow(adapter, 3, 1);
        await service.attribute();
        const second = await service.attribute();
        expect(second.attributions[0]?.outcome).toBe('skipped');
        expect(second.attributions[0]?.reason).toBe('replayed');
        expect(
            (await trials.listForProposal('evp_1')).filter((t) => t.outcome === 'promoted' || t.outcome === 'rejected'),
        ).toHaveLength(2);
    });

    test('an incomplete window, a zero baseline or a mixed-timezone window skips with a typed diagnostic', async () => {
        // Incomplete: a missing observation day.
        const incompleteDb = await freshDb();
        await seedEffect(incompleteDb);
        await seedWindow(incompleteDb, 4, 1, { skipDay: addLocalDays(DAY, 3) });
        const incomplete = await serviceOn(incompleteDb);
        const first = await incomplete.service.attribute();
        expect(first.diagnostics).toEqual(['incomplete-window:evt_effect']);
        expect(first.attributions).toEqual([]);

        // Zero baseline: nothing observed before the fix.
        const zeroDb = await freshDb();
        await seedEffect(zeroDb);
        await seedWindow(zeroDb, 0, 1);
        const zero = await serviceOn(zeroDb);
        expect((await zero.service.attribute()).diagnostics).toEqual(['zero-baseline:evt_effect']);

        // Mixed timezone: one window day recorded under another zone.
        const mixedDb = await freshDb();
        await seedEffect(mixedDb);
        await seedWindow(mixedDb, 4, 1, { zoneDay: addLocalDays(DAY, 2), zone: 'UTC' });
        const mixed = await serviceOn(mixedDb);
        expect((await mixed.service.attribute()).diagnostics).toEqual(['mixed-timezone-window:evt_effect']);
    });

    test('evaluating, non review-effect and unmatched proposals never learn', async () => {
        // An evaluating (filed-task) trial is not a certified direct application.
        const evaluatingDb = await freshDb();
        await seedEffect(evaluatingDb, { outcome: 'evaluating' });
        await seedWindow(evaluatingDb, 4, 1);
        expect((await serviceOn(evaluatingDb)).service.attribute()).resolves.toEqual({
            attributions: [],
            diagnostics: [],
        });

        // A promoted trial of another kind is ignored.
        const otherDb = await freshDb();
        await seedEffect(otherDb, { kind: 'i66Outcome' });
        await seedWindow(otherDb, 4, 1);
        expect((await serviceOn(otherDb)).service.attribute()).resolves.toEqual({ attributions: [], diagnostics: [] });
    });

    test('an unknown application day (no nearby observation to resolve the zone) skips', async () => {
        const adapter = await freshDb();
        await seedEffect(adapter, { effectiveAt: '2026-12-10T18:00:00.000Z' });
        const { service } = await serviceOn(adapter);
        const result = await service.attribute();
        expect(result.diagnostics).toContain('application-day-unknown:evt_effect');
    });

    test('an effect measured before the post window completes or past D+14 is outside the attribution window', async () => {
        // Only 3 days after the fix: D+7 not reached yet.
        const earlyDb = await freshDb();
        await seedEffect(earlyDb);
        await seedWindow(earlyDb, 4, 1);
        const early = await serviceOn(earlyDb, new Date('2026-12-13T00:00:00.000Z'));
        expect((await early.service.attribute()).diagnostics).toEqual(['outside-attribution-window:evt_effect']);

        // Long past D+14: the effect's measurement window expired.
        const late = await serviceOn(earlyDb, new Date('2026-12-30T00:00:00.000Z'));
        expect((await late.service.attribute()).diagnostics).toEqual(['outside-attribution-window:evt_effect']);
    });

    test('run() records the observation and attributes in one pass, with diagnostics visible', async () => {
        const adapter = await freshDb();
        const { service } = await serviceOn(adapter);
        await seedEffect(adapter);
        await seedWindow(adapter, 4, 1);
        const result = await service.run({ reportMarkdown: reportMarkdown(addLocalDays(DAY, 8), { keys: [KEY] }) });
        expect(result.observation.recorded).toBe(true);
        expect(result.attributions[0]?.outcome).toBe('promoted');
        expect(result.diagnostics).toEqual([]);
    });
});
