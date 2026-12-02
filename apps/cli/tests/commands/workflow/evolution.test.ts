/**
 * Thin-wrapper tests for the four RSI proposal-queue verbs (feature I622 / task 1491 R3, R7).
 * Business logic is pinned in `packages/app/tests/services/evolution-service.test.ts`; these
 * tests pin the CLI surface: exit codes, `--json` / `--json-envelope` payloads and the error
 * codes the pipeline and `spur-doctor` consume.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { main } from '../../../src/index';
import { createCapturedOutput } from '../../helpers';

let scratch = '';

async function run(argv: string[]) {
    const output = createCapturedOutput();
    const exitCode = await main(argv, { cwd: scratch, output, env: { PATH: getEnvVars().PATH, HOME: scratch } });
    return { exitCode, stdout: output.messages.join('\n'), stderr: output.errors.join('\n') };
}

function writeJson(name: string, payload: unknown): string {
    const path = join(scratch, name);
    writeFileSync(path, JSON.stringify(payload));
    return path;
}

function proposal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        source: 'history-anatomy',
        findingKey: 'gate-red:0042',
        targetSurface: 'workflow',
        targetPath: 'packages/app/src/services/gate-x.ts',
        autonomyTier: 1,
        hypothesis: 'Raising the gate timeout removes the red gate',
        expectedDelta: { gateFailureRate: -0.1 },
        evidenceRef: 'docs/report/2026-11-29-history-anatomy.md',
        ...overrides,
    };
}

beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'cli-evolution-'));
});

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('spur workflow proposal-ingest / proposals / memory / trial-record', () => {
    test('an empty ledger lists nothing and reports no cooldown', async () => {
        const listed = await run(['workflow', 'proposals', '--json']);
        expect(listed.exitCode).toBe(0);
        expect(JSON.parse(listed.stdout)).toEqual([]);

        const emptyText = await run(['workflow', 'proposals']);
        expect(emptyText.exitCode).toBe(0);
        expect(emptyText.stdout).toContain('no evolution proposals');

        const memory = await run(['workflow', 'memory', '--json']);
        expect(memory.exitCode).toBe(0);
        expect(JSON.parse(memory.stdout)).toEqual({
            positiveTrials: [],
            negativeTrials: [],
            cooldowns: [],
            cooldownActive: false,
            cooldownUntil: null,
        });
    });

    test('ingesting a file persists a queued proposal that `proposals` then lists', async () => {
        const file = writeJson('ingest-1.json', { proposals: [proposal()] });
        const ingest = await run(['workflow', 'proposal-ingest', '--file', file, '--json']);

        expect(ingest.exitCode).toBe(0);
        const result = JSON.parse(ingest.stdout) as { inserted: { finding_key: string }[]; updated: unknown[] };
        expect(result.inserted).toHaveLength(1);
        expect(result.inserted[0]?.finding_key).toBe('gate-red:0042');
        expect(result.updated).toHaveLength(0);

        const listed = await run(['workflow', 'proposals', '--status', 'queued', '--json']);
        const rows = JSON.parse(listed.stdout) as { status: string; target_path: string }[];
        expect(rows).toHaveLength(1);
        expect(rows[0]?.status).toBe('queued');
        expect(rows[0]?.target_path).toBe('packages/app/src/services/gate-x.ts');
    });

    test('re-ingesting updates in place (AC6) and the envelope wraps the payload', async () => {
        const file = writeJson('ingest-2.json', [proposal({ evidenceRef: 'docs/report/2026-11-29-second.md' })]);
        const ingest = await run(['workflow', 'proposal-ingest', '--file', file, '--json', '--json-envelope']);

        expect(ingest.exitCode).toBe(0);
        const envelope = JSON.parse(ingest.stdout) as {
            ok: boolean;
            data: { inserted: unknown[]; updated: unknown[] };
        };
        expect(envelope.ok).toBe(true);
        expect(envelope.data.inserted).toHaveLength(0);
        expect(envelope.data.updated).toHaveLength(1);
    });

    test('trial-record moves the proposal status and exposes the negative trial through memory', async () => {
        const proposals = JSON.parse((await run(['workflow', 'proposals', '--json'])).stdout) as { id: string }[];
        const id = proposals[0]?.id as string;
        const delta = writeJson('delta-rejected.json', { gateFailureRate: 0.02 });

        const trial = await run([
            'workflow',
            'trial-record',
            '--proposal',
            id,
            '--outcome',
            'rejected',
            '--delta-file',
            delta,
            '--root-cause',
            'no measurable delta',
            '--cooldown-hours',
            '6',
            '--json',
        ]);
        expect(trial.exitCode).toBe(0);
        const recorded = JSON.parse(trial.stdout) as { proposal: { status: string; cooldown_until: string } };
        expect(recorded.proposal.status).toBe('rejected');
        expect(recorded.proposal.cooldown_until).not.toBeNull();

        const memory = await run([
            'workflow',
            'memory',
            '--finding-key',
            'gate-red:0042',
            '--target',
            'packages/app/src/services/gate-x.ts',
            '--json',
        ]);
        const payload = JSON.parse(memory.stdout) as {
            cooldownActive: boolean;
            negativeTrials: { negative_root_cause: string }[];
        };
        expect(payload.cooldownActive).toBe(true);
        expect(payload.negativeTrials[0]?.negative_root_cause).toBe('no measurable delta');
    });

    test('a cooled-down target suppresses a fresh proposal (AC2 through the CLI)', async () => {
        const file = writeJson('ingest-3.json', [proposal({ hypothesis: 'a brand new idea' })]);
        const ingest = await run(['workflow', 'proposal-ingest', '--file', file, '--json']);

        expect(ingest.exitCode).toBe(0);
        const result = JSON.parse(ingest.stdout) as { inserted: unknown[]; suppressed: { reason: string }[] };
        expect(result.inserted).toHaveLength(0);
        expect(result.suppressed[0]?.reason).toBe('sim-cooldown');
    });

    test('AC7: one invalid item among valid ones exits 1 with VALIDATION_FAILED and writes no row', async () => {
        const before = JSON.parse((await run(['workflow', 'proposals', '--json'])).stdout) as unknown[];
        const file = writeJson('ingest-bad.json', [
            proposal({ findingKey: 'fresh-key', hypothesis: 'an unrelated new idea' }),
            proposal({ findingKey: 'other-key', autonomyTier: 9 }),
        ]);

        const ingest = await run(['workflow', 'proposal-ingest', '--file', file, '--json']);

        expect(ingest.exitCode).toBe(1);
        expect(ingest.stderr).toContain('proposal 1: autonomyTier');
        const after = JSON.parse((await run(['workflow', 'proposals', '--json'])).stdout) as unknown[];
        expect(after).toHaveLength(before.length);
    });

    test('an unknown proposal id is NOT_FOUND (exit 1)', async () => {
        const delta = writeJson('delta-promoted.json', { gateFailureRate: -0.1 });
        const trial = await run([
            'workflow',
            'trial-record',
            '--proposal',
            'evp_missing',
            '--outcome',
            'promoted',
            '--delta-file',
            delta,
            '--json',
            '--json-envelope',
        ]);

        expect(trial.exitCode).toBe(1);
        expect(trial.stdout).toContain('NOT_FOUND');
    });

    test('a negative outcome without --root-cause is VALIDATION_FAILED (exit 1)', async () => {
        const proposals = JSON.parse((await run(['workflow', 'proposals', '--json'])).stdout) as { id: string }[];
        const delta = writeJson('delta-empty.json', {});
        const trial = await run([
            'workflow',
            'trial-record',
            '--proposal',
            proposals[0]?.id as string,
            '--outcome',
            'reverted',
            '--delta-file',
            delta,
            '--json',
            '--json-envelope',
        ]);

        expect(trial.exitCode).toBe(1);
        expect(trial.stdout).toContain('VALIDATION_FAILED');
        expect(trial.stdout).toContain('--root-cause');
    });

    test('usage errors exit 2 (missing --file, unknown --status)', async () => {
        const missing = await run(['workflow', 'proposal-ingest', '--json']);
        expect(missing.exitCode).toBe(2);

        const badStatus = await run(['workflow', 'proposals', '--status', 'nonsense', '--json', '--json-envelope']);
        expect(badStatus.exitCode).toBe(2);
        expect(badStatus.stdout).toContain('VALIDATION_FAILED');

        const badLimit = await run(['workflow', 'proposals', '--limit', 'nope', '--json']);
        expect(badLimit.exitCode).toBe(2);
        const badMemoryLimit = await run(['workflow', 'memory', '--limit', 'nope', '--json']);
        expect(badMemoryLimit.exitCode).toBe(2);

        const delta = writeJson('usage-delta.json', {});
        const badOutcome = await run([
            'workflow',
            'trial-record',
            '--proposal',
            'evp_missing',
            '--outcome',
            'nonsense',
            '--delta-file',
            delta,
            '--json',
        ]);
        expect(badOutcome.exitCode).toBe(2);
        const badCooldown = await run([
            'workflow',
            'trial-record',
            '--proposal',
            'evp_missing',
            '--outcome',
            'promoted',
            '--cooldown-hours',
            'nope',
            '--delta-file',
            delta,
            '--json',
        ]);
        expect(badCooldown.exitCode).toBe(2);

        const noTrialFlags = await run(['workflow', 'trial-record', '--json']);
        expect(noTrialFlags.exitCode).toBe(2);
    });

    test('non-JSON output stays human-readable', async () => {
        const listed = await run(['workflow', 'proposals']);
        expect(listed.exitCode).toBe(0);
        expect(listed.stdout).toContain('gate-red:0042');

        const memory = await run(['workflow', 'memory']);
        expect(memory.exitCode).toBe(0);
        expect(readFileSync(writeJson('noop.json', {}), 'utf8')).toBe('{}');
    });

    test('AC3 (1509): promoted trials surface through memory JSON and human output', async () => {
        const file = writeJson('ingest-promoted.json', [
            proposal({
                findingKey: 'promoted-key',
                targetSurface: 'skill',
                targetPath: 'plugins/sp/skills/code-implementation/SKILL.md',
                hypothesis: 'trim the redundant checklist',
            }),
        ]);
        const ingest = await run(['workflow', 'proposal-ingest', '--file', file, '--json']);
        expect(ingest.exitCode).toBe(0);
        const created = (JSON.parse(ingest.stdout) as { inserted: { id: string }[] }).inserted[0] as { id: string };
        const delta = writeJson('delta-promoted.json', { verifiedWithoutCorrectionRate: 0.2 });

        const recorded = await run([
            'workflow',
            'trial-record',
            '--proposal',
            created.id,
            '--outcome',
            'promoted',
            '--delta-file',
            delta,
            '--json',
        ]);
        expect(recorded.exitCode).toBe(0);

        const keyed = ['--finding-key', 'promoted-key', '--target', 'plugins/sp/skills/code-implementation/SKILL.md'];
        const json = await run(['workflow', 'memory', ...keyed, '--json']);
        expect(json.exitCode).toBe(0);
        const payload = JSON.parse(json.stdout) as {
            positiveTrials: { outcome: string; hypothesis: string; measured_delta_json: string }[];
            negativeTrials: unknown[];
            cooldownActive: boolean;
        };
        expect(payload.cooldownActive).toBe(false);
        expect(payload.negativeTrials).toEqual([]);
        expect(payload.positiveTrials).toHaveLength(1);
        expect(payload.positiveTrials[0]?.outcome).toBe('promoted');
        expect(payload.positiveTrials[0]?.hypothesis).toBe('trim the redundant checklist');
        expect(payload.positiveTrials[0]?.measured_delta_json).toBe('{"verifiedWithoutCorrectionRate":0.2}');

        const human = await run(['workflow', 'memory', ...keyed]);
        expect(human.exitCode).toBe(0);
        expect(human.stdout).toContain('promoted (1)');
        expect(human.stdout).toContain('trim the redundant checklist');
        expect(human.stdout).toContain('{"verifiedWithoutCorrectionRate":0.2}');
    });
});

describe('spur workflow evolution verbs — remaining surface branches', () => {
    test('human-readable output for each verb, including suppression and negative-trial lines', async () => {
        const file = writeJson('human-1.json', {
            proposals: [proposal({ findingKey: 'human-key', hypothesis: 'a human-readable idea' })],
        });
        const ingest = await run(['workflow', 'proposal-ingest', '--file', file]);
        expect(ingest.exitCode).toBe(0);
        expect(ingest.stdout).toContain('inserted 1 · updated 0 · suppressed 0');

        // A cooled-down target reports its suppression reason in text, not only in JSON.
        const proposals = JSON.parse((await run(['workflow', 'proposals', '--json'])).stdout) as { id: string }[];
        const delta = writeJson('human-delta.json', {});
        const recorded = await run([
            'workflow',
            'trial-record',
            '--proposal',
            proposals[0]?.id as string,
            '--outcome',
            'rejected',
            '--delta-file',
            delta,
            '--root-cause',
            'measured nothing',
            '--cooldown-hours',
            '5',
        ]);
        expect(recorded.exitCode).toBe(0);
        expect(recorded.stdout).toContain('recorded evt_');
        expect(recorded.stdout).toContain('until');

        const suppressedFile = writeJson('human-2.json', [
            proposal({ findingKey: 'human-key', hypothesis: 'another idea for the same target' }),
        ]);
        const suppressed = await run(['workflow', 'proposal-ingest', '--file', suppressedFile]);
        expect(suppressed.stdout).toContain('suppressed human-key');
        expect(suppressed.stdout).toContain('sim-cooldown');

        const memory = await run([
            'workflow',
            'memory',
            '--finding-key',
            'human-key',
            '--target',
            'packages/app/src/services/gate-x.ts',
        ]);
        expect(memory.exitCode).toBe(0);
        expect(memory.stdout).toContain('cooldown active until');
        expect(memory.stdout).toContain('cooling human-key');
        expect(memory.stdout).toContain('measured nothing');
    });

    test('payload and file failures map to VALIDATION_FAILED or INTERNAL_ERROR without crashing', async () => {
        const notArray = writeJson('bad-shape.json', { notProposals: [] });
        const shape = await run(['workflow', 'proposal-ingest', '--file', notArray, '--json', '--json-envelope']);
        expect(shape.exitCode).toBe(1);
        expect(shape.stdout).toContain('VALIDATION_FAILED');
        expect(shape.stdout).toContain('payload must be a proposal array');

        const malformed = join(scratch, 'malformed.json');
        writeFileSync(malformed, '{not json');
        const broken = await run(['workflow', 'proposal-ingest', '--file', malformed, '--json', '--json-envelope']);
        expect(broken.exitCode).toBe(1);
        expect(broken.stdout).toContain('--file is not valid JSON');

        const missingFile = await run([
            'workflow',
            'proposal-ingest',
            '--file',
            join(scratch, 'absent.json'),
            '--json',
            '--json-envelope',
        ]);
        expect(missingFile.exitCode).toBe(1);
        expect(missingFile.stdout).toContain('INTERNAL_ERROR');

        const badOutcome = await run([
            'workflow',
            'trial-record',
            '--proposal',
            'evp_any',
            '--outcome',
            'nonsense',
            '--delta-file',
            writeJson('empty-object.json', {}),
            '--json',
            '--json-envelope',
        ]);
        expect(badOutcome.exitCode).toBe(2);
        expect(badOutcome.stdout).toContain('VALIDATION_FAILED');
        expect(badOutcome.stdout).toContain('unknown --outcome');

        const arrayDelta = writeJson('array-delta.json', [1, 2]);
        const proposals = JSON.parse((await run(['workflow', 'proposals', '--json'])).stdout) as { id: string }[];
        const badDelta = await run([
            'workflow',
            'trial-record',
            '--proposal',
            proposals[0]?.id as string,
            '--outcome',
            'promoted',
            '--delta-file',
            arrayDelta,
            '--json',
            '--json-envelope',
        ]);
        expect(badDelta.exitCode).toBe(1);
        expect(badDelta.stdout).toContain('must contain a JSON object');

        // Bad numeric flags are usage errors, rejected before any SQLite query.
        const badLimit = await run(['workflow', 'memory', '--limit', 'not-a-number', '--json', '--json-envelope']);
        expect(badLimit.exitCode).toBe(2);
        expect(badLimit.stdout).toContain('VALIDATION_FAILED');
    });
});
