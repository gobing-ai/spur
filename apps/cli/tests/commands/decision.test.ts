import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { type MainOptions, main as runMain } from '../../src/index';

/**
 * E2E CLI tests for `spur decision` (task 1093, feature D961 ACs R1–R5). Runs the real
 * command surface in-process against a temp project whose `.spur/decisions` fixture
 * joins the bundled shared catalog; makers stay offline (built-in `typesafe`).
 */

const dirs: string[] = [];
function tempProject(files: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), 'spur-decision-cli-'));
    dirs.push(dir);
    mkdirSync(join(dir, '.spur', 'decisions'), { recursive: true });
    for (const [name, content] of Object.entries(files)) {
        mkdirSync(join(dir, name, '..'), { recursive: true });
        writeFileSync(join(dir, name), content);
    }
    return dir;
}
afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

async function main(
    argv: string[],
    cwd: string,
): Promise<{ code: number; out: string; stdout: string; stderr: string }> {
    const chunks: string[] = [];
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runMain(argv, {
        cwd,
        output: {
            write: (message: string) => {
                chunks.push(message);
                stdout.push(message);
            },
            error: (message: string) => {
                chunks.push(message);
                stderr.push(message);
            },
        },
    } satisfies MainOptions);
    return { code, out: chunks.join('\n'), stdout: stdout.join('\n'), stderr: stderr.join('\n') };
}

const FIXTURE = `version: 1
defaults:
    minConfidence: 0.8
    # 1559: pinned so these offline readiness/probe/reliability proofs stay deterministic. The
    # implicit floor (kev-local) has its own test below; an unpinned fixture would probe it here.
    maker: typesafe
decisions:
    triage-test:
        type: choice
        description: Which lane?
        parameters:
            wbs:
                type: string
                description: Task WBS.
        criteria:
            low: Small.
            standard: Ordinary.
            high: Broad.
        fallback: standard
    gate-test:
        type: choice
        description: Fix or stop?
        parameters:
            attempts:
                type: number
                description: Repair attempts so far.
        criteria:
            fix: Fixable.
            stop: Not fixable.
        fallback: fix
    scale-test:
        type: score
        description: How confident is the tree?
        parameters:
            depth:
                type: boolean
                description: Deep scan?
        criteria:
            - '1: thin payload'
            - '5: rich payload'
        fallback: 1
    audit-test:
        type: score
        description: Audit the payload?
        parameters:
            payload:
                type: json
                description: Arbitrary audit payload.
        criteria:
            - '1: thin payload'
            - '5: rich payload'
        fallback: 1
`;

const CLEAN = tempProject({ '.spur/decisions/fixture.yaml': FIXTURE });

describe('spur decision list (AC1)', () => {
    test('lists fixture plus shipped shared decisions; --layer filters', async () => {
        const all = await main(['decision', 'list', '--json', '--json-envelope'], CLEAN);
        expect(all.code).toBe(0);
        const parsed = JSON.parse(all.out) as {
            ok: boolean;
            data: Array<{ id: string; layer: string; source: string }>;
        };
        expect(parsed.ok).toBe(true);
        const ids = parsed.data.map((entry) => entry.id);
        expect(ids).toContain('triage-test');
        expect(ids).toContain('task-failure-class'); // shipped shared catalog
        const fixture = parsed.data.find((entry) => entry.id === 'triage-test');
        expect(fixture?.layer).toBe('project');
        expect(fixture?.source.endsWith('fixture.yaml')).toBe(true);

        const shared = await main(['decision', 'list', '--layer', 'shared', '--json', '--json-envelope'], CLEAN);
        expect(shared.code).toBe(0);
        const sharedIds = (JSON.parse(shared.out) as { data: Array<{ id: string }> }).data.map((entry) => entry.id);
        expect(sharedIds).toContain('task-failure-class');
        expect(sharedIds).not.toContain('triage-test');
    });

    test('human output is one line per decision', async () => {
        const result = await main(['decision', 'list', '--layer', 'project'], CLEAN);
        expect(result.code).toBe(0);
        const lines = result.out.split('\n').filter((line) => line.trim() !== '');
        expect(lines.length).toBe(4);
        expect(lines[0]).toContain('triage-test');
    });

    test('unknown --layer exits 1 instead of listing nothing', async () => {
        const result = await main(['decision', 'list', '--layer', 'bogus', '--json', '--json-envelope'], CLEAN);
        expect(result.code).toBe(1);
        const parsed = JSON.parse(result.out) as { ok: boolean; error: { code: string; message: string } };
        expect(parsed.error.code).toBe('VALIDATION_FAILED');
        expect(parsed.error.message).toContain('project, registered, shared');
    });

    test('broken catalog still lists surviving decisions at exit 0 (design §3.4)', async () => {
        const broken = tempProject({
            '.spur/decisions/broken.yaml':
                'version: 1\ndecisions:\n    broken-decision:\n        type: choice\n        fallback: x\n',
        });
        const result = await main(['decision', 'list'], broken);
        expect(result.code).toBe(0);
        expect(result.out).toContain('task-failure-class'); // shared catalog still serves; broken file is dropped
    });
});

describe('spur decision show (AC2)', () => {
    test('returns the served contract with effective maker and source', async () => {
        const result = await main(['decision', 'show', 'triage-test', '--json', '--json-envelope'], CLEAN);
        expect(result.code).toBe(0);
        const parsed = JSON.parse(result.out) as {
            ok: boolean;
            data: {
                id: string;
                type: string;
                fallback: string;
                minConfidence: number;
                criteria: unknown;
                effectiveMaker: { name: string; source: string };
            };
        };
        expect(parsed.ok).toBe(true);
        expect(parsed.data.id).toBe('triage-test');
        expect(parsed.data.type).toBe('choice');
        expect(parsed.data.fallback).toBe('standard');
        expect(parsed.data.minConfidence).toBe(0.8);
        // The closed answer vocabulary is part of the served contract (feature scenario R2).
        expect(JSON.stringify(parsed.data.criteria)).toContain('standard');
        expect(parsed.data.effectiveMaker.name).toBe('typesafe'); // hub default; nothing configured
        expect(parsed.data.effectiveMaker.source).toBe('catalog-default');
    });

    test('a catalog with no maker falls to the kev-local floor (1559 R2)', async () => {
        // Fresh project, nothing configured, no catalog maker: the implicit floor is the caller's
        // own Kev, still reported as the catalog layer because that is where the contract lives.
        const bare = tempProject({
            '.spur/decisions/bare.yaml': `version: 1
decisions:
    bare-pick:
        type: choice
        criteria:
            a: a
            b: b
        fallback: a
`,
        });
        const result = await main(['decision', 'show', 'bare-pick', '--json', '--json-envelope'], bare);
        expect(result.code).toBe(0);
        const parsed = JSON.parse(result.out) as {
            data: { effectiveMaker: { name: string; source: string } };
        };
        expect(parsed.data.effectiveMaker).toEqual({ name: 'kev-local', source: 'catalog-default' });
    });

    test('unknown id exits 1 with an error envelope', async () => {
        const result = await main(['decision', 'show', 'no-such-decision', '--json', '--json-envelope'], CLEAN);
        expect(result.code).toBe(1);
        const parsed = JSON.parse(result.out) as { ok: boolean; error: { code: string } };
        expect(parsed.ok).toBe(false);
        expect(parsed.error.code).toBe('NOT_FOUND');
    });

    test('human output renders the contract fields', async () => {
        const result = await main(['decision', 'show', 'triage-test'], CLEAN);
        expect(result.code).toBe(0);
        expect(result.out).toContain('id: triage-test');
        expect(result.out).toContain('type: choice');
        expect(result.out).toContain('layer: project');
        expect(result.out).toContain('criteria: ');
        expect(result.out).toContain('model: ');
        expect(result.out).toContain('effectiveMaker: typesafe');
        expect(result.out).toContain('makerSource: catalog-default');
    });

    test('human unknown id writes the message and exits 1', async () => {
        const result = await main(['decision', 'show', 'no-such-decision'], CLEAN);
        expect(result.code).toBe(1);
        expect(result.out).toContain('no-such-decision');
    });
});

describe('spur decision run (AC3)', () => {
    test('serves the closed vocabulary and exits 0; never writes a resultFile', async () => {
        const result = await main(
            ['decision', 'run', 'triage-test', '--param', 'wbs=1093', '--json', '--json-envelope'],
            CLEAN,
        );
        expect(result.code).toBe(0);
        const parsed = JSON.parse(result.out) as {
            ok: boolean;
            data: { id: string; type: string; value: string; source: string; maker: string };
        };
        expect(parsed.ok).toBe(true);
        expect(['low', 'standard', 'high']).toContain(parsed.data.value);
        expect(['model', 'default']).toContain(parsed.data.source);
        expect(parsed.data.maker).toBe('typesafe');

        const human = await main(['decision', 'run', 'triage-test', '--param', 'wbs=1093'], CLEAN);
        expect(human.code).toBe(0);
        expect(human.out.split('\n').filter((line) => line.trim() !== '')).toHaveLength(1);
        // no workflow resultFile side effects in the project
        expect(await Array.fromAsync(new Bun.Glob('**/*.decision').scan({ cwd: CLEAN }))).toEqual([]);
    });

    test('attaches redacted, bounded evidence and coerces declared types', async () => {
        writeFileSync(join(CLEAN, 'ev.txt'), 'diff ok SECRET_TOKEN=abc123 inside\n');
        const result = await main(
            [
                'decision',
                'run',
                'gate-test',
                '--param',
                'attempts=2',
                '--evidence',
                'ev.txt',
                '--json',
                '--json-envelope',
            ],
            CLEAN,
        );
        expect(result.code).toBe(0);
        const parsed = JSON.parse(result.out) as { ok: boolean; data: { value: string } };
        expect(parsed.ok).toBe(true);
        expect(['fix', 'stop']).toContain(parsed.data.value);

        const score = await main(
            ['decision', 'run', 'scale-test', '--param', 'depth=true', '--json', '--json-envelope'],
            CLEAN,
        );
        expect(score.code).toBe(0);
        const scoreParsed = JSON.parse(score.out) as { ok: boolean; data: { type: string } };
        expect(scoreParsed.data.type).toBe('score');
    });
});

describe('spur decision run caller mistakes (AC4)', () => {
    test.each([
        ['unknown id', ['decision', 'run', 'no-such-decision']],
        ['unknown param', ['decision', 'run', 'triage-test', '--param', 'nope=1']],
        ['missing required param', ['decision', 'run', 'gate-test']],
        ['type-invalid param', ['decision', 'run', 'gate-test', '--param', 'attempts=not-a-number']],
        ['unregistered maker', ['decision', 'run', 'triage-test', '--maker', 'bogus-maker']],
    ])('%s exits 1', async (_label, argv) => {
        const result = await main([...argv, '--json', '--json-envelope'], CLEAN);
        expect(result.code).toBe(1);
        const parsed = JSON.parse(result.out) as { ok: boolean; error: { code: string } };
        expect(parsed.ok).toBe(false);
        // Caller mistakes are never reported as internal failures.
        expect(parsed.error.code).not.toBe('INTERNAL_ERROR');
    });

    test('invalid JSON param exits 1; human path reports the message', async () => {
        const bad = await main(['decision', 'run', 'audit-test', '--param', 'payload={nope'], CLEAN);
        expect(bad.code).toBe(1);
        expect(bad.out).toContain('expects valid JSON');
    });

    test('unreadable evidence exits 1', async () => {
        const result = await main(
            [
                'decision',
                'run',
                'triage-test',
                '--param',
                'wbs=1',
                '--evidence',
                'missing.txt',
                '--json',
                '--json-envelope',
            ],
            CLEAN,
        );
        expect(result.code).toBe(1);
        expect(JSON.parse(result.out).error.message).toContain('unreadable');
    });
});

describe('spur decision status (AC5)', () => {
    test('clean project exits 0 with layer counts and makers', async () => {
        const result = await main(['decision', 'status', '--json', '--json-envelope'], CLEAN);
        expect(result.code).toBe(0);
        const parsed = JSON.parse(result.out) as {
            ok: boolean;
            data: {
                layers: Record<string, number>;
                registeredMakers: string[];
                perDecision: Array<{
                    id: string;
                    type: string;
                    maker: string;
                    source: string;
                    registered: boolean;
                    layer: string;
                    minConfidence: number;
                    evidence: { recorded: number; accepted: number; lastSeen: string | null };
                }>;
                errors: string[];
            };
        };
        expect(parsed.ok).toBe(true);
        expect(parsed.data.layers.project).toBeGreaterThanOrEqual(1); // layer counts are files
        expect(parsed.data.layers.shared).toBeGreaterThanOrEqual(1);
        expect(parsed.data.registeredMakers).toContain('typesafe');
        const triage = parsed.data.perDecision.find((row) => row.id === 'triage-test');
        expect(triage?.maker).toBe('typesafe');
        expect(triage?.registered).toBe(true);
        expect(parsed.data.errors).toEqual([]);
    });

    test('catalog error exits 1', async () => {
        const broken = tempProject({
            '.spur/decisions/broken.yaml':
                'version: 1\ndecisions:\n    broken-decision:\n        type: choice\n        fallback: x\n',
        });
        const result = await main(['decision', 'status', '--json', '--json-envelope'], broken);
        expect(result.code).toBe(1);
    });

    test('human output is a sectioned readiness report, not a flat key dump', async () => {
        // Own project: the shared CLEAN fixture accumulates recorded rows from the run tests.
        const clean = tempProject({ '.spur/decisions/fixture.yaml': FIXTURE });
        const result = await main(['decision', 'status'], clean);
        expect(result.code).toBe(0);
        expect(result.out).toMatch(
            /^decision status — OK · \d+ decisions · \d+ makers · default maker \S+ \(\S+\) · 0 recorded$/m,
        );
        // 1560 R1/R2: the readiness block separates catalog validity, selection, static configuration,
        // liveness and evidence before any table.
        expect(result.out).toMatch(/^Readiness$/m);
        expect(result.out).toMatch(/^ {2}catalog {5}valid · \d+ files$/m);
        expect(result.out).toMatch(
            /^ {2}configured {2}\d+\/\d+ built-ins statically configured — configuration only, never reachability$/m,
        );
        expect(result.out).toMatch(/^ {2}probed {6}no \(static report;/m);
        expect(result.out).toMatch(/^Advisories$/m);
        // Aligned tables with a header row: the operator can read what each column is.
        expect(result.out).toMatch(
            /^ST\s+MAKER\s+STATIC\s+CONFIGURED BY\s+SERVES\s+RECORDED\s+ACCEPTED\s+ACCURACY\s+LAST SEEN$/m,
        );
        expect(result.out).toMatch(
            /^ST\s+DECISION\s+TYPE\s+MAKER\s+SOURCE\s+MIN\s+LAYER\s+RECORDED\s+ACCEPTED\s+ACCURACY\s+LAST SEEN$/m,
        );
        expect(result.out).toMatch(
            /^✓\s+triage-test\s+choice\s+typesafe\s+catalog-default\s+0.8\s+project\s+0\s+0\s+unknown\s+—$/m,
        );
        expect(result.out).toMatch(/^Catalog$/m);
        expect(result.out).toMatch(/^ {2}layers {6}project 1 · registered 0 · shared 6$/m);
        expect(result.out).toMatch(/^ {2}duplicates {2}\(none\)$/m);
        // Object values never render as a JSON blob (the old output did).
        expect(result.out).not.toContain('"project":');
        expect(result.out).not.toContain('defaultMaker:');
    });

    test('human catalog error exits 1 with the error above the tables', async () => {
        const broken = tempProject({
            '.spur/decisions/broken.yaml':
                'version: 1\ndecisions:\n    broken-decision:\n        type: choice\n        fallback: x\n',
        });
        const result = await main(['decision', 'status'], broken);
        expect(result.code).toBe(1);
        expect(result.out).toMatch(
            /^decision status — FAILED \(1 error\) · \d+ decisions · \d+ makers · default maker /m,
        );
        expect(result.out).toMatch(/^Errors \(1\)$/m);
        expect(result.out).toContain('load error in project layer');
        // Errors render before the tables, so a failing run reads top-down.
        expect(result.out.indexOf('Errors (1)')).toBeLessThan(result.out.indexOf('\nMakers\n'));
    });
});

describe('spur decision status readiness marks (feature D96111)', () => {
    const CLEAN_JSON = (
        out: string,
    ): {
        data: {
            makers: Array<{
                name: string;
                registered: boolean;
                configuredBy: string[];
                serves: string[];
                evidence: { recorded: number; accepted: number; lastSeen: string | null };
            }>;
            perDecision: Array<{ id: string; evidence: { recorded: number; accepted: number } }>;
            probes?: Array<{ maker: string; ok: boolean; value: unknown; reason: string; durationMs: number }>;
            configDecisionMakers: Record<string, string>;
        };
    } => JSON.parse(out) as ReturnType<typeof CLEAN_JSON>;

    test('R2/R3/R4: makers carry registration, configuration and served count; decisions carry evidence', async () => {
        const project = tempProject({
            '.spur/decisions/fixture.yaml': FIXTURE,
            '.spur/config.yaml': 'decisions:\n    maker: typesafe\n    makers:\n        triage-test: fm-local\n',
        });
        const result = await main(['decision', 'status', '--json', '--json-envelope'], project);
        expect(result.code).toBe(0);
        const { data } = CLEAN_JSON(result.out);
        const typesafe = data.makers.find((maker) => maker.name === 'typesafe');
        const fm = data.makers.find((maker) => maker.name === 'fm-local');
        // Configured: `decisions.maker` names typesafe, `decisions.makers.triage-test` names fm-local.
        expect(typesafe).toMatchObject({ registered: true, configuredBy: ['decisions.maker'] });
        expect(fm).toMatchObject({ registered: true, configuredBy: ['decisions.makers.triage-test'] });
        expect(fm?.serves).toEqual(['triage-test']);
        expect(typesafe?.evidence).toEqual({ recorded: 0, accepted: 0, lastSeen: null });
        expect(data.configDecisionMakers).toEqual({ 'triage-test': 'fm-local' });
        // Every pre-existing status field survives: the overlay is additive only.
        const raw = JSON.parse(result.out) as { data: Record<string, unknown> };
        expect(Object.keys(raw.data)).toEqual(
            expect.arrayContaining([
                'ok',
                'layers',
                'loadErrors',
                'duplicateIds',
                'registeredMakers',
                'configDefaultMaker',
                'configDecisionMakers',
                'perDecision',
                'errors',
                'makers',
            ]),
        );
        expect(data.probes).toBeUndefined();
    });

    test('R2/R3/R4: recorded invocations show up as evidence per decision and per maker', async () => {
        const project = tempProject({ '.spur/decisions/fixture.yaml': FIXTURE });
        for (const _ of [1, 2]) {
            expect((await main(['decision', 'run', 'triage-test', '--param', 'wbs=1'], project)).code).toBe(0);
        }
        const json = CLEAN_JSON((await main(['decision', 'status', '--json', '--json-envelope'], project)).out);
        const row = json.data.perDecision.find((entry) => entry.id === 'triage-test');
        expect(row?.evidence.recorded).toBe(2);
        expect(json.data.makers.find((maker) => maker.name === 'typesafe')?.evidence.recorded).toBe(2);
        // The human report carries the same counts in the decision row.
        const human = await main(['decision', 'status'], project);
        const line = human.out.split('\n').find((entry) => entry.includes('triage-test') && entry.includes('typesafe'));
        const cells = (line ?? '').split(/\s{2,}/);
        expect(cells[1]).toBe('triage-test');
        // 1560 R4: ACCURACY sits between ACCEPTED and LAST SEEN and reads `unknown` without labels.
        expect(cells.at(-4)).toBe('2'); // RECORDED — two served invocations
        expect(cells.at(-3)).toMatch(/^\d+$/); // ACCEPTED depends on the backend, the count is what is shown
        expect(cells.at(-2)).toBe('unknown'); // no outcome map in this project
        expect(cells.at(-1)).toMatch(/^\d{4}-\d{2}-\d{2}T.+Z$/); // LAST SEEN preserves the timestamp
    });

    test('R5: --probe asks each effective maker once and leaves the recorded evidence untouched', async () => {
        const project = tempProject({ '.spur/decisions/fixture.yaml': FIXTURE });
        const probed = await main(['decision', 'status', '--probe'], project);
        expect(probed.code).toBe(0);
        expect(probed.out).toMatch(
            /^ST\s+MAKER\s+STATIC\s+CONFIGURED BY\s+SERVES\s+RECORDED\s+ACCEPTED\s+ACCURACY\s+LAST SEEN\s+PROBE$/m,
        );
        // The streamed progress line and the table cell both carry a glyph + value + a duration.
        expect(probed.stderr).toMatch(/probing typesafe: [✓✗] .+ · \d+\.\ds/);
        const makerLine = probed.out.split('\n').find((line) => /^[✓✗]\s+typesafe\s/.test(line));
        expect(makerLine).toMatch(/[✓✗] .+ · \d+\.\ds$/);
        // The cell spells the reason for an operator; the raw taxonomy token stays in --json.
        expect(makerLine).toMatch(/via (accepted|low confidence|no backend|timed out|errored)/);
        expect(makerLine).not.toMatch(/via (no-backend|low-confidence|timeout|error)\b/);
        // A probe writes no decision log row: the evidence the report shows cannot be
        // satisfied by the probe that checked it.
        const after = CLEAN_JSON((await main(['decision', 'status', '--json', '--json-envelope'], project)).out);
        expect(after.data.makers.find((maker) => maker.name === 'typesafe')?.evidence.recorded).toBe(0);
    });

    test('R5: --probe --json stays one parseable document and carries the probe results', async () => {
        const project = tempProject({ '.spur/decisions/fixture.yaml': FIXTURE });
        const result = await main(['decision', 'status', '--probe', '--json', '--json-envelope'], project);
        expect(result.code).toBe(0);
        const json = CLEAN_JSON(result.stdout);
        expect(result.stderr).toMatch(/probing typesafe: [✓✗]/);
        expect(result.stdout).not.toContain('probing ');
        // 1559 R2: the fixture pins typesafe, while the shipped shared decisions have no maker and
        // now resolve to the kev-local floor — one probe per distinct effective maker.
        expect(json.data.probes?.map((probe) => probe.maker).sort()).toEqual(['kev-local', 'typesafe']);
        // A probe outcome is data whatever the backend does: the assertions stay true whether the
        // maker answers or falls back, which is exactly the "reported, not raised" contract.
        const probeRow = json.data.probes?.find((probe) => probe.maker === 'typesafe');
        expect(typeof probeRow?.ok).toBe('boolean');
        expect(['accepted', 'low-confidence', 'no-backend', 'timeout', 'error']).toContain(probeRow?.reason ?? 'none');
        expect(typeof probeRow?.durationMs).toBe('number');
        const raw = await main(['decision', 'status', '--probe', '--json'], project);
        expect(raw.code).toBe(0);
        expect(JSON.parse(raw.stdout).probes).toHaveLength(2);
    });

    test('R7: a catalog without the liveness entry fails --probe loudly and calls no maker', async () => {
        // A project catalog wins per basename, so this shadows the shipped maker-liveness.yaml
        // with one that serves a different id — the liveness decision is then unresolvable.
        const project = tempProject({
            '.spur/decisions/maker-liveness.yaml':
                'version: 1\ndecisions:\n    shadow-decision:\n        type: choice\n        criteria:\n            a: A.\n            b: B.\n        fallback: a\n',
        });
        const result = await main(['decision', 'status', '--probe'], project);
        expect(result.code).toBe(1);
        expect(result.out).toContain('maker-liveness');
        expect(result.out).not.toContain('probing ');
    });

    test('R8: --probe with --reliability is refused before any maker call', async () => {
        const result = await main(['decision', 'status', '--probe', '--reliability'], CLEAN);
        expect(result.code).toBe(1);
        expect(result.out).toContain('--probe and --reliability cannot be combined');
        expect(result.out).not.toContain('probing ');
    });
});

describe('spur decision status --reliability (task 1096)', () => {
    // A dedicated project so the recorded sample counts are known exactly.
    const RELIABILITY = tempProject({ '.spur/decisions/fixture.yaml': FIXTURE });

    test('reports recorded groups, fallback reasons and the evidence-none fill; plain path unchanged', async () => {
        for (const _ of [1, 2, 3]) {
            const run = await main(['decision', 'run', 'triage-test', '--param', 'wbs=1'], RELIABILITY);
            expect(run.code).toBe(0);
        }
        const once = await main(['decision', 'run', 'gate-test', '--param', 'attempts=1'], RELIABILITY);
        expect(once.code).toBe(0);

        const result = await main(['decision', 'status', '--reliability', '--json', '--json-envelope'], RELIABILITY);
        expect(result.code).toBe(0);
        const parsed = JSON.parse(result.out) as {
            ok: boolean;
            data: {
                generatedAt: string;
                groups: Array<{
                    decisionId: string;
                    maker: string;
                    evidence: string;
                    samples: number;
                    accepted: number;
                    acceptedRate: number;
                    fallbacks: Record<string, number>;
                    medianConfidence: number | null;
                    p50DurationMs: number | null;
                    p95DurationMs: number | null;
                }>;
            };
        };
        expect(parsed.ok).toBe(true);
        expect(parsed.data.generatedAt).toBeDefined();

        const triage = parsed.data.groups.find((g) => g.decisionId === 'triage-test');
        expect(triage).toMatchObject({
            maker: 'typesafe',
            evidence: 'recorded',
            samples: 3,
            accepted: 0, // offline typesafe maker serves the fallback every time
            acceptedRate: 0,
            fallbacks: { 'no-backend': 3 },
            medianConfidence: null,
        });
        const gate = parsed.data.groups.find((g) => g.decisionId === 'gate-test');
        expect(gate).toMatchObject({ evidence: 'recorded', samples: 1 });
        // Catalog ids without rows report evidence none (shared catalog included).
        const shared = parsed.data.groups.find((g) => g.decisionId === 'task-failure-class');
        expect(shared).toMatchObject({ evidence: 'none', samples: 0 });
        // A recorded id is never duplicated as a none row.
        expect(parsed.data.groups.filter((g) => g.decisionId === 'triage-test')).toHaveLength(1);

        // Plain status output and exit code stay unchanged alongside the new flag.
        const plain = await main(['decision', 'status', '--json', '--json-envelope'], RELIABILITY);
        expect(plain.code).toBe(0);
        const plainParsed = JSON.parse(plain.out) as { data: { layers: Record<string, number> } };
        expect(plainParsed.data.layers).toBeDefined();
    });

    test('human reliability output is one line per group', async () => {
        const result = await main(['decision', 'status', '--reliability'], RELIABILITY);
        expect(result.code).toBe(0);
        const lines = result.out.split('\n').filter((line) => line.trim() !== '');
        expect(lines.length).toBeGreaterThanOrEqual(2);
        expect(lines[0]).toContain('triage-test');
        expect(lines.join('\n')).toContain('none');
    });

    test('an invalid --since timestamp exits 1', async () => {
        const result = await main(
            ['decision', 'status', '--reliability', '--since', 'not-a-date', '--json', '--json-envelope'],
            RELIABILITY,
        );
        expect(result.code).toBe(1);
        const parsed = JSON.parse(result.out) as { ok: boolean; error: { code: string; message: string } };
        expect(parsed.ok).toBe(false);
        expect(parsed.error.message).toContain('invalid --since');
    });

    test('--since without --reliability is a caller mistake and plain status stays exit-coded', async () => {
        const bad = await main(['decision', 'status', '--since', '2026-10-01T00:00:00Z'], RELIABILITY);
        expect(bad.code).toBe(1);
        expect(bad.out).toContain('--since is only valid together with --reliability');
    });
});

/**
 * Task 1263 — acceptance is not accuracy. A served decision now carries the ledger key
 * (`invocationId`) and digest it was recorded under, and the outcome verb records what later
 * happened to it. First write wins; an unknown invocation is a caller mistake.
 */
describe('spur decision outcome (task 1263 R2/R3)', () => {
    const OUTCOMES = tempProject({
        '.spur/decisions/fixture.yaml': FIXTURE,
        '.spur/config.yaml': 'decisions:\n    outcomeMap:\n        triage-test:\n            standard: [fixed]\n',
        // A task whose Review table carries one FIXED P2 row and one open P4 row (AC3).
        'docs/tasks/1263_severity-fixture.md': [
            '---',
            'schema_version: 1',
            'name: Severity fixture',
            'status: done',
            'created_at: "2026-10-19T00:00:00.000Z"',
            'updated_at: "2026-10-19T00:00:00.000Z"',
            '---',
            '',
            '## 1263. Severity fixture',
            '',
            '### Review',
            '',
            '| Priority | Location | Finding | Disposition |',
            '|---|---|---|---|',
            '| P2 | `src/a.ts:3` | Missing guard on the retry path. | FIXED |',
            '| P4 | `src/b.ts:9` | Naming nit. | OPEN |',
            '',
        ].join('\n'),
    });

    /** A fresh project per accuracy sample: outcomes accumulate in the ledger, so a shared one
     * would blend this test's sample with an earlier test's. */
    function accuracyProject(): string {
        return tempProject({
            '.spur/decisions/fixture.yaml': FIXTURE,
            '.spur/config.yaml': 'decisions:\n    outcomeMap:\n        triage-test:\n            standard: [fixed]\n',
        });
    }

    async function servedInvocation(project: string = OUTCOMES): Promise<string> {
        const run = await main(['decision', 'run', 'triage-test', '--param', 'wbs=1', '--json'], project);
        expect(run.code).toBe(0);
        const served = JSON.parse(run.out) as { invocationId: string; evidenceDigest: string | null };
        // AC1's service contract: the served result carries the key and the digest.
        expect(served.invocationId).toMatch(/^[0-9a-f-]{36}$/);
        expect(served.evidenceDigest).toBeNull();
        return served.invocationId;
    }

    test('AC2: records once, reports recorded false on a replay, refuses an unknown id', async () => {
        const invocationId = await servedInvocation();
        const first = await main(['decision', 'outcome', invocationId, 'fixed', '--json', '--json-envelope'], OUTCOMES);
        expect(first.code).toBe(0);
        expect(JSON.parse(first.out)).toMatchObject({
            ok: true,
            data: { invocationId, decisionId: 'triage-test', outcome: 'fixed', recorded: true },
        });
        const second = await main(
            ['decision', 'outcome', invocationId, 'not-fixed', '--json', '--json-envelope'],
            OUTCOMES,
        );
        expect(second.code).toBe(0);
        // The first write stands; the replay reports what is actually recorded.
        expect(JSON.parse(second.out)).toMatchObject({
            ok: true,
            data: { outcome: 'fixed', recorded: false },
        });

        const unknown = await main(['decision', 'outcome', 'no-such-invocation', 'fixed', '--json'], OUTCOMES);
        expect(unknown.code).toBe(1);
        const malformed = await main(['decision', 'outcome', invocationId, 'Not A Slug', '--json'], OUTCOMES);
        expect(malformed.code).toBe(2);
    });

    test('AC3: --review-severity derives the worst finding, counting resolved rows', async () => {
        const invocationId = await servedInvocation();
        const result = await main(
            ['decision', 'outcome', invocationId, '--review-severity', '1263', '--json', '--json-envelope'],
            OUTCOMES,
        );
        expect(result.code).toBe(0);
        expect(JSON.parse(result.out)).toMatchObject({
            ok: true,
            data: { outcome: 'p2', recorded: true },
        });
    });

    test('AC4: --gate-status maps a recheck gate to fixed / not-fixed', async () => {
        for (const [status, expected] of [
            ['PASS\n', 'fixed'],
            ['FAIL\n', 'not-fixed'],
        ] as const) {
            const project = tempProject({
                '.spur/decisions/fixture.yaml': FIXTURE,
                '.spur/run/run-ac4/gate.status': status,
                '.spur/run/run-ac4-gate.status': status,
            });
            const invocationId = await servedInvocation(project);
            const result = await main(
                ['decision', 'outcome', invocationId, '--gate-status', 'run-ac4', '--json', '--json-envelope'],
                project,
            );
            expect(result.code).toBe(0);
            expect(JSON.parse(result.out)).toMatchObject({ ok: true, data: { outcome: expected, recorded: true } });
        }
        // A missing gate token is not evidence the repair worked: it records `not-fixed`.
        const missing = tempProject({ '.spur/decisions/fixture.yaml': FIXTURE });
        const invocationId = await servedInvocation(missing);
        const absent = await main(
            ['decision', 'outcome', invocationId, '--gate-status', 'no-such-run', '--json', '--json-envelope'],
            missing,
        );
        expect(JSON.parse(absent.out)).toMatchObject({ ok: true, data: { outcome: 'not-fixed' } });
    });

    test('AC5: the reliability report scores accuracy against the configured outcome map', async () => {
        const project = accuracyProject();
        const invocationId = await servedInvocation(project);
        await main(['decision', 'outcome', invocationId, 'fixed', '--json'], project);
        const report = await main(['decision', 'status', '--reliability', '--json', '--json-envelope'], project);
        expect(report.code).toBe(0);
        const parsed = JSON.parse(report.out) as {
            data: {
                groups: Array<{
                    decisionId: string;
                    outcomes: Record<string, number>;
                    accuracy: number | null;
                    fallbackAccuracy: number | null;
                }>;
            };
        };
        const group = parsed.data.groups.find((g) => g.decisionId === 'triage-test');
        expect(group?.outcomes).toEqual({ fixed: expect.any(Number) });
        // The offline maker serves the fallback (`standard`); the map scores `standard: [fixed]`,
        // so fallback accuracy is 1 for the samples that recorded an outcome.
        expect(group?.fallbackAccuracy).toBe(1);
        // No accepted sample recorded an outcome, so accuracy stays null rather than 0.
        expect(group?.accuracy).toBeNull();
    });
});

/**
 * 1560 — the operational report behind `spur decision status`. Selection, static configuration,
 * liveness and outcome-backed quality are four separate facts; the report must never let one stand
 * in for another, and an ordinary status must not touch a maker.
 */
describe('spur decision status — operational clarity (1560)', () => {
    const statusJson = (
        out: string,
    ): {
        data: {
            makerCapabilities: Array<{ name: string; staticConfigured: boolean; requirements: string[] }>;
            effectiveDefaultMaker: { name: string; source: string };
            workflowSwitches: Record<string, boolean>;
            staleOverrides: string[];
            evidenceWindow: { since: string | null; basis: string };
            errors: string[];
            ok: boolean;
            perDecision: Array<{
                id: string;
                quality?: {
                    accuracy: number | null;
                    fallbackAccuracy: number | null;
                    observedOutcomes: number;
                };
            }>;
        };
    } => JSON.parse(out) as ReturnType<typeof statusJson>;

    test('R1/R2: capabilities, default source, switches and stale overrides are additive and advisory', async () => {
        const project = tempProject({
            '.spur/decisions/fixture.yaml': FIXTURE,
            '.spur/config.yaml': [
                'decisions:',
                '    makers:',
                '        retired-decision: fm-local',
                'workflows:',
                '    decideDecisionMaker: false',
            ].join('\n'),
        });
        const result = await main(['decision', 'status', '--json', '--json-envelope'], project);
        expect(result.code).toBe(0);
        const { data } = statusJson(result.out);
        // Every built-in is visible with its static verdict and guidance — never a credential value.
        expect(data.makerCapabilities.map((capability) => capability.name).sort()).toEqual([
            'clef',
            'fm-local',
            'gemini',
            'kev-local',
            'laya-local',
            'llm-agent',
            'openai',
            'typesafe',
        ]);
        const kev = data.makerCapabilities.find((capability) => capability.name === 'kev-local');
        expect(kev).toMatchObject({ staticConfigured: true });
        expect(kev?.requirements.join(' ')).toContain('KEV_BASE_URL');
        expect(data.makerCapabilities.find((capability) => capability.name === 'gemini')).toMatchObject({
            requirements: ['GEMINI_API_KEY'],
        });
        // No `decisions.maker`: the implicit floor is named as such, not as a config claim.
        expect(data.effectiveDefaultMaker).toEqual({ name: 'kev-local', source: 'implicit-default' });
        // A switched-off decision point is reported, never treated as an error.
        expect(data.workflowSwitches).toMatchObject({ decideDecisionMaker: false, hitlDecisionMaker: false });
        expect(data.staleOverrides).toEqual(['retired-decision']);
        expect(data.errors).toEqual([]);
        expect(data.ok).toBe(true);
        expect(data.evidenceWindow).toEqual({ since: null, basis: 'retained-ledger' });
    });

    test('R2: an explicit `decisions.maker` reports the config-default source', async () => {
        const project = tempProject({
            '.spur/decisions/fixture.yaml': FIXTURE,
            '.spur/config.yaml': 'decisions:\n    maker: typesafe\n',
        });
        const { data } = statusJson((await main(['decision', 'status', '--json', '--json-envelope'], project)).out);
        expect(data.effectiveDefaultMaker).toEqual({ name: 'typesafe', source: 'config-default' });
        expect(data.staleOverrides).toEqual([]);
    });

    test('R3: ordinary status resolves no maker and calls no backend', async () => {
        const project = tempProject({ '.spur/decisions/fixture.yaml': FIXTURE });
        // The observation point is the wire itself: with Kev as the effective floor for the shipped
        // shared decisions, a maker call would land on this server. Status must never reach it.
        let hits = 0;
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            fetch: () => {
                hits += 1;
                return new Response(JSON.stringify({ answers: {} }), {
                    headers: { 'content-type': 'application/json' },
                });
            },
        });
        const previous = getEnvVar('KEV_BASE_URL');
        setEnvVar('KEV_BASE_URL', `http://127.0.0.1:${server.port}`);
        let result: Awaited<ReturnType<typeof main>>;
        try {
            result = await main(['decision', 'status', '--json', '--json-envelope'], project);
        } finally {
            server.stop(true);
            if (previous === undefined) removeEnvVar('KEV_BASE_URL');
            else setEnvVar('KEV_BASE_URL', previous);
        }
        expect(result.code).toBe(0);
        // The report is static: no factory ran, no backend was asked, nothing was probed.
        expect(hits).toBe(0);
        expect((JSON.parse(result.out) as { data: { probes?: unknown } }).data.probes).toBeUndefined();
    });

    test('R4: quality stays unknown without an outcome map and becomes accuracy with one', async () => {
        const project = tempProject({
            '.spur/decisions/fixture.yaml': FIXTURE,
            '.spur/config.yaml': [
                'decisions:',
                '    outcomeMap:',
                '        triage-test:',
                '            standard: [fixed]',
            ].join('\n'),
        });
        const record = async (outcome: string): Promise<void> => {
            const run = await main(['decision', 'run', 'triage-test', '--param', 'wbs=1', '--json'], project);
            const invocation = (JSON.parse(run.stdout) as { invocationId: string }).invocationId;
            const recorded = await main(['decision', 'outcome', invocation, outcome, '--json'], project);
            expect(recorded.code).toBe(0);
        };
        await record('fixed');
        await record('not-fixed');
        const { data } = statusJson((await main(['decision', 'status', '--json', '--json-envelope'], project)).out);
        const row = data.perDecision.find((entry) => entry.id === 'triage-test');
        // Two labelled outcomes land on the pair. The verdict maker fell back, so accuracy over
        // ACCEPTED samples stays null while the fallback's correctness is measured — the report must
        // not turn "no accepted sample" into a score.
        expect(row?.quality?.observedOutcomes).toBe(2);
        expect(row?.quality?.accuracy).toBeNull();
        expect(typeof row?.quality?.fallbackAccuracy).toBe('number');
        // An id with no recorded rows carries no quality block at all — not a zero score.
        expect(data.perDecision.find((entry) => entry.id === 'audit-test')?.quality).toBeUndefined();
    });

    test('R4: --reliability carries the same evidence window beside its unchanged report', async () => {
        const project = tempProject({ '.spur/decisions/fixture.yaml': FIXTURE });
        await main(['decision', 'run', 'triage-test', '--param', 'wbs=1'], project);
        const windowed = await main(
            ['decision', 'status', '--reliability', '--since', '2026-01-01T00:00:00Z', '--json', '--json-envelope'],
            project,
        );
        expect(windowed.code).toBe(0);
        const parsed = JSON.parse(windowed.out) as {
            data: { groups: unknown[]; evidenceWindow: { since: string | null; basis: string } };
        };
        expect(parsed.data.evidenceWindow).toEqual({ since: '2026-01-01T00:00:00Z', basis: 'retained-ledger' });
        expect(Array.isArray(parsed.data.groups)).toBe(true);
        // Without --since the default report states the whole retained window.
        const plain = JSON.parse((await main(['decision', 'status', '--json', '--json-envelope'], project)).out) as {
            data: { evidenceWindow: { since: string | null } };
        };
        expect(plain.data.evidenceWindow.since).toBeNull();
    });
});
