import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import {
    describePredecessors,
    readStageHandoff,
    SPUR_STAGE_HANDOFF_SCHEMA_ID,
    type StageHandoff,
    StageHandoffSchema,
    selectPredecessors,
    stageHandoffPath,
    writeStageHandoff,
} from '../../src/workflow/stage-handoff';

/** G82 1549 R1: the typed stage handoff a settled `agent.run` stage leaves behind. */

describe('stage handoff artifact', () => {
    test('writes and reads back one settled stage under <runDir>/<runId>/handoffs/', async () => {
        const root = mkdtempSync(join(tmpdir(), 'stage-handoff-'));
        try {
            const fs = createNodeFileSystem(root);
            const runDir = join(root, '.spur/run');
            const path = await writeStageHandoff(fs, runDir, {
                runId: 'run-1',
                wbs: '1549',
                state: 'implement',
                outcome: 'done',
                filesChanged: ['packages/app/src/workflow/stage-handoff.ts'],
                summary: 'stage implement completed',
                openQuestions: [],
            });
            expect(path).toBe(stageHandoffPath(runDir, 'run-1', 'implement'));
            const read = await readStageHandoff(fs, runDir, 'run-1', 'implement');
            expect(read).toMatchObject({
                schema: SPUR_STAGE_HANDOFF_SCHEMA_ID,
                runId: 'run-1',
                wbs: '1549',
                state: 'implement',
                outcome: 'done',
                filesChanged: ['packages/app/src/workflow/stage-handoff.ts'],
            });
            expect(read?.at).toBeTruthy();
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('a missing artifact reads as null, and an invalid one is never written', async () => {
        const root = mkdtempSync(join(tmpdir(), 'stage-handoff-'));
        try {
            const fs = createNodeFileSystem(root);
            const runDir = join(root, '.spur/run');
            expect(await readStageHandoff(fs, runDir, 'run-x', 'gate')).toBeNull();
            // An empty state id fails the schema, so nothing lands (evidence, never a failure).
            const written = await writeStageHandoff(fs, runDir, {
                runId: 'run-x',
                state: '',
                outcome: 'done',
                filesChanged: [],
                summary: '',
                openQuestions: [],
            });
            expect(written).toBeNull();
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

// 1555 R14 (F15): predecessor order used to come from the FILE NAME, so a review stage offering
// "prior handoffs" handed over `review.json` before `implement.json` regardless of what ran. Order is
// now settlement time, then attempt, then state — paused and the current stage are never predecessors.
describe('selectPredecessors (1555 R14)', () => {
    const handoff = (overrides: Partial<StageHandoff>): StageHandoff => ({
        schema: SPUR_STAGE_HANDOFF_SCHEMA_ID,
        runId: 'run-1',
        state: 'implement',
        outcome: 'done',
        filesChanged: [],
        summary: 'settled',
        openQuestions: [],
        attempt: 1,
        at: '2026-12-07T10:00:00.000Z',
        ...overrides,
    });

    test('settlement order wins over the alphabetical order a file listing used to give', () => {
        const selected = selectPredecessors([
            handoff({ state: 'review', at: '2026-12-07T10:00:00.000Z' }),
            handoff({ state: 'implement', at: '2026-12-07T12:00:00.000Z' }),
            handoff({ state: 'precheck', at: '2026-12-07T09:00:00.000Z' }),
        ]);
        expect(selected.map((entry) => entry.state)).toEqual(['implement', 'review', 'precheck']);
    });

    test('a paused stage is not a settled predecessor', () => {
        const selected = selectPredecessors([
            handoff({ state: 'implement', outcome: 'paused', at: '2026-12-07T12:00:00.000Z' }),
            handoff({ state: 'precheck', at: '2026-12-07T09:00:00.000Z' }),
        ]);
        expect(selected.map((entry) => entry.state)).toEqual(['precheck']);
    });

    test('the stage that is starting never receives its own earlier attempt', () => {
        const selected = selectPredecessors(
            [
                handoff({ state: 'review', at: '2026-12-07T11:00:00.000Z' }),
                handoff({ state: 'implement', at: '2026-12-07T12:00:00.000Z' }),
            ],
            { currentState: 'review' },
        );
        expect(selected.map((entry) => entry.state)).toEqual(['implement']);
    });

    test('a retry breaks an equal timestamp by attempt, then by state', () => {
        const selected = selectPredecessors([
            handoff({ state: 'implement', attempt: 1 }),
            handoff({ state: 'implement', attempt: 2 }),
            handoff({ state: 'precheck', attempt: 1 }),
        ]);
        expect(selected.map((entry) => [entry.state, entry.attempt])).toEqual([
            ['implement', 2],
            ['implement', 1],
            ['precheck', 1],
        ]);
    });

    test('more than three stages never displace the three most recent settlements', () => {
        const selected = selectPredecessors([
            handoff({ state: 'a', at: '2026-12-07T01:00:00.000Z' }),
            handoff({ state: 'b', at: '2026-12-07T02:00:00.000Z' }),
            handoff({ state: 'c', at: '2026-12-07T03:00:00.000Z' }),
            handoff({ state: 'd', at: '2026-12-07T04:00:00.000Z' }),
            handoff({ state: 'e', at: '2026-12-07T05:00:00.000Z' }),
        ]);
        expect(selected.map((entry) => entry.state)).toEqual(['e', 'd', 'c']);
    });

    test('a legacy artifact without an attempt reads as attempt 1', () => {
        const legacy = StageHandoffSchema.parse({
            schema: SPUR_STAGE_HANDOFF_SCHEMA_ID,
            runId: 'run-1',
            state: 'implement',
            outcome: 'done',
            filesChanged: [],
            summary: 'settled',
            openQuestions: [],
            at: '2026-12-07T10:00:00.000Z',
        });
        expect(legacy.attempt).toBe(1);
    });
});

// 1555 R5: fleet and subprocess stages cannot read the run's work-item inputs, so their prompt carries
// a bounded signpost of what the prior stages settled. Bounded on purpose: the record on disk stays the
// contract, and a long summary must not crowd out the stage's own instructions.
describe('describePredecessors (1555 R5)', () => {
    const settled = (overrides: Partial<StageHandoff> = {}): StageHandoff => ({
        schema: SPUR_STAGE_HANDOFF_SCHEMA_ID,
        runId: 'run-1',
        state: 'implement',
        outcome: 'done',
        filesChanged: ['packages/app/src/a.ts'],
        summary: 'stage implement completed',
        openQuestions: [],
        attempt: 2,
        at: '2026-12-07T10:00:00.000Z',
        ...overrides,
    });

    test('renders outcome, attempt, files, verdict, questions and the on-disk contract', () => {
        const text = describePredecessors([
            settled({ verdict: 'PASS', openQuestions: ['which branch?'] }),
            settled({ state: 'review', outcome: 'failed', summary: 'review failed: 2 P2 findings' }),
        ]);
        expect(text).toContain('## Settled predecessor stages (newest settlement first)');
        expect(text).toContain('**implement** — done, attempt 2, settled 2026-12-07T10:00:00.000Z');
        expect(text).toContain('verdict: PASS');
        expect(text).toContain('files changed: packages/app/src/a.ts');
        expect(text).toContain('open questions: which branch?');
        expect(text).toContain('contract: .spur/run/run-1/handoffs/implement.json');
        expect(text).toContain('**review** — failed');
    });

    test('bounds each field and stays empty when nothing settled', () => {
        expect(describePredecessors([])).toBe('');
        const text = describePredecessors([settled({ summary: 'x'.repeat(5_000) })]);
        expect(text.length).toBeLessThan(1_000);
        expect(text).toContain('…');
    });
});
