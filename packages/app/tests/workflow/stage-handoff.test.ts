import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import {
    describePredecessors,
    loadStagePredecessors,
    readStageHandoff,
    SPUR_STAGE_HANDOFF_SCHEMA_ID,
    type StageHandoff,
    StageHandoffSchema,
    selectPredecessors,
    settleStageHandoff,
    stageHandoffPath,
    writeStageHandoff,
} from '../../src/workflow/stage-handoff';

/** G82 1549 R1: the typed stage handoff a settled `agent.run` stage leaves behind. */

describe('stage handoff artifact', () => {
    test('a missing native predecessor is reported even when an older settled artifact exists', async () => {
        const root = mkdtempSync(join(tmpdir(), 'stage-handoff-missing-'));
        try {
            const fs = createNodeFileSystem(root);
            const runDir = join(root, '.spur/run');
            const actions = ['implement', 'review', 'remediate'].map((node, index) => ({
                id: `action-${index}`,
                node,
                kind: 'agent.run',
                status: 'done',
                started_at: '2026-12-07T10:00:00.000Z',
                completed_at: '2026-12-07T10:01:00.000Z',
            }));
            const options = { actions, currentActionId: 'action-2' };
            await expect(loadStagePredecessors(fs, runDir, 'run-1', options)).rejects.toThrow(/missing.*handoff/i);
            await writeStageHandoff(fs, runDir, {
                runId: 'run-1',
                state: 'implement',
                actionId: 'action-0',
                outcome: 'done',
                filesChanged: [],
                summary: 'older',
                openQuestions: [],
            });
            await expect(loadStagePredecessors(fs, runDir, 'run-1', options)).rejects.toThrow(/missing.*handoff/i);
            await writeStageHandoff(fs, runDir, {
                runId: 'run-1',
                state: 'review',
                actionId: 'action-1',
                outcome: 'input-required',
                filesChanged: [],
                summary: 'waiting',
                openQuestions: ['answer?'],
            });
            expect((await loadStagePredecessors(fs, runDir, 'run-1', options)).map((entry) => entry.state)).toEqual([
                'implement',
            ]);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('a dot-prefixed filename inside the workspace is not a parent traversal', async () => {
        const root = mkdtempSync(join(tmpdir(), 'stage-handoff-dotfile-'));
        try {
            const fs = createNodeFileSystem(root);
            await fs.writeFile(join(root, '..notes'), 'Verdict: PASS\n');
            await expect(
                settleStageHandoff(fs, join(root, '.spur/run'), {
                    runId: 'r1',
                    state: 'review',
                    executor: 'host',
                    outcome: 'done',
                    startedAt: '2026-12-07T10:00:00.000Z',
                    finishedAt: '2026-12-07T10:01:00.000Z',
                    files: ['..notes'],
                    reason: null,
                }),
            ).resolves.toBeString();
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('required settlement rejects an output symlink that escapes the launch workspace', async () => {
        const root = mkdtempSync(join(tmpdir(), 'stage-handoff-symlink-'));
        const outside = mkdtempSync(join(tmpdir(), 'stage-handoff-outside-'));
        try {
            const fs = createNodeFileSystem(root);
            writeFileSync(join(outside, 'secret.md'), 'Verdict: PASS\n');
            symlinkSync(join(outside, 'secret.md'), join(root, 'escape.md'));
            await expect(
                settleStageHandoff(fs, join(root, '.spur/run'), {
                    runId: 'r1',
                    state: 'review',
                    executor: 'host',
                    outcome: 'done',
                    startedAt: '2026-12-07T10:00:00.000Z',
                    finishedAt: '2026-12-07T10:01:00.000Z',
                    files: ['escape.md'],
                    reason: null,
                }),
            ).rejects.toThrow(/escapes/i);
        } finally {
            rmSync(root, { recursive: true, force: true });
            rmSync(outside, { recursive: true, force: true });
        }
    });

    test('shared settlement carries a real verdict from a confirmed artifact', async () => {
        const root = mkdtempSync(join(tmpdir(), 'stage-handoff-verdict-'));
        try {
            const fs = createNodeFileSystem(root);
            await fs.writeFile(join(root, 'review.txt'), 'Verdict: FAIL\nA finding remains.\n');
            await settleStageHandoff(
                fs,
                join(root, '.spur/run'),
                {
                    runId: 'r1',
                    state: 'review',
                    executor: 'host',
                    outcome: 'done',
                    startedAt: '2026-12-07T10:00:00.000Z',
                    finishedAt: '2026-12-07T10:01:00.000Z',
                    files: ['review.txt'],
                    reason: null,
                },
                { actionId: 'review-action' },
            );
            expect(await readStageHandoff(fs, join(root, '.spur/run'), 'r1', 'review')).toMatchObject({
                verdict: 'FAIL',
                actionId: 'review-action',
                filesChanged: ['review.txt'],
            });
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('progress cannot overwrite a settled predecessor and required settlement failures are visible', async () => {
        const root = mkdtempSync(join(tmpdir(), 'stage-handoff-progress-'));
        try {
            const fs = createNodeFileSystem(root);
            const runDir = join(root, '.spur/run');
            const record = { runId: 'r1', state: 'review', filesChanged: [], summary: 'settled', openQuestions: [] };
            await writeStageHandoff(fs, runDir, { ...record, outcome: 'done' });
            await writeStageHandoff(fs, runDir, { ...record, outcome: 'paused' });
            expect((await readStageHandoff(fs, runDir, 'r1', 'review'))?.outcome).toBe('done');
            await expect(
                settleStageHandoff(
                    {
                        ...fs,
                        writeFile: async () => {
                            throw new Error('disk full');
                        },
                    },
                    runDir,
                    {
                        runId: 'r1',
                        state: 'review',
                        executor: 'host',
                        outcome: 'done',
                        startedAt: '2026-12-07T10:00:00.000Z',
                        finishedAt: '2026-12-07T10:01:00.000Z',
                        files: [],
                        reason: null,
                    },
                ),
            ).rejects.toThrow(/handoff/i);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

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

    test('ambiguous legacy timestamps fail visibly instead of guessing by filename', () => {
        expect(() =>
            selectPredecessors([
                handoff({ state: 'implement', attempt: 1 }),
                handoff({ state: 'implement', attempt: 2 }),
                handoff({ state: 'precheck', attempt: 1 }),
            ]),
        ).toThrow(/ambiguous/i);
    });

    test('native action order includes a prior attempt of this state and excludes current/future actions', () => {
        const actions = ['implement', 'review', 'review', 'remediate', 'review'].map((node, index) => ({
            id: `action-${index}`,
            node,
            kind: 'agent.run',
            status: 'done',
            started_at: '2026-12-07T10:00:00.000Z',
            completed_at: '2026-12-07T10:00:00.000Z',
        }));
        const selected = selectPredecessors(
            actions.map((action) =>
                handoff({
                    state: action.node,
                    actionId: action.id,
                }),
            ),
            { currentState: 'review', currentActionId: 'action-4', actions },
        );
        expect(selected.map((entry) => entry.actionId)).toEqual(['action-3', 'action-2', 'action-1']);
    });

    test('malformed legacy instants and uncorrelated native identities cannot become predecessors', () => {
        expect(() => StageHandoffSchema.parse(handoff({ at: '1' }))).toThrow();
        expect(() => selectPredecessors([handoff({ actionId: 'foreign-action' })], { actions: [] })).toThrow(
            /correlat/i,
        );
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
        const payload = text.split('\n').find((line) => line.includes('payload: '));
        expect(payload).toBeDefined();
        const decoded = JSON.parse((payload as string).split('payload: ')[1] as string) as { handoff: unknown };
        expect(StageHandoffSchema.parse(decoded.handoff)).toMatchObject({
            runId: 'run-1',
            state: 'implement',
            verdict: 'PASS',
        });
    });

    test('bounds each field and stays empty when nothing settled', () => {
        expect(describePredecessors([])).toBe('');
        const text = describePredecessors([settled({ summary: 'x'.repeat(5_000) })]);
        expect(text.length).toBeLessThan(1_000);
        expect(text).toContain('…');
    });
});

describe('stage handoff rejection paths', () => {
    const base: StageHandoff = {
        schema: SPUR_STAGE_HANDOFF_SCHEMA_ID,
        runId: 'run-1',
        state: 'implement',
        outcome: 'done',
        filesChanged: [],
        summary: 'settled',
        openQuestions: [],
        attempt: 1,
        at: '2026-12-07T10:00:30.000Z',
    };
    const action = (id: string, node: string, from: string, to: string | null) => ({
        id,
        node,
        kind: 'agent.run',
        status: 'done',
        started_at: from,
        completed_at: to,
    });
    const first = action('a0', 'implement', '2026-12-07T10:00:00.000Z', '2026-12-07T10:01:00.000Z');

    async function inWorkspace(body: (root: string) => Promise<void>) {
        const root = mkdtempSync(join(tmpdir(), 'stage-handoff-reject-'));
        try {
            await body(root);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }

    test('an unknown current action cannot select predecessors', () => {
        expect(() => selectPredecessors([base], { actions: [first], currentActionId: 'gone' })).toThrow(
            /current action cannot be correlated/,
        );
    });

    test('a legacy record is placed by the one native interval that contains it', () => {
        const review = action('a1', 'review', '2026-12-07T10:02:00.000Z', null);
        expect(selectPredecessors([base], { actions: [first, review], currentActionId: 'a1' })).toEqual([base]);
        expect(selectPredecessors([base], { actions: [first, review], currentActionId: 'a0' })).toEqual([]);
    });

    test('a legacy record matching no interval, or two, is refused', () => {
        const late = { ...base, at: '2026-12-07T11:00:00.000Z' };
        expect(() => selectPredecessors([late], { actions: [first] })).toThrow(/correlated unambiguously/);
        expect(() => selectPredecessors([base], { actions: [first, { ...first, id: 'a1' }] })).toThrow(
            /correlated unambiguously/,
        );
    });

    test('an identity that would leave the run directory is refused', () => {
        for (const id of ['', '../x', 'a/b', 'a\\b']) {
            expect(() => stageHandoffPath('.spur/run', id, 'review')).toThrow(/invalid stage handoff identity/);
        }
    });

    test('a required settlement that cannot persist throws instead of continuing', () =>
        inWorkspace(async (root) => {
            await expect(
                settleStageHandoff(createNodeFileSystem(root), join(root, '.spur/run'), {
                    runId: 'run-1',
                    state: '../escape',
                    outcome: 'done',
                    files: [],
                    finishedAt: null,
                } as unknown as Parameters<typeof settleStageHandoff>[2]),
            ).rejects.toThrow(/could not be persisted/);
        }));

    test('a foreign, conflicting or corrupt record on disk is refused', () =>
        inWorkspace(async (root) => {
            const fs = createNodeFileSystem(root);
            const runDir = join(root, '.spur/run');
            const put = (name: string, content: string) =>
                fs.writeFile(join(runDir, 'run-1', 'handoffs', name), content);

            await put('implement.json', JSON.stringify({ ...base, runId: 'run-2' }));
            await expect(loadStagePredecessors(fs, runDir, 'run-1')).rejects.toThrow(/belongs to another run/);

            await put('implement.json', JSON.stringify({ ...base, actionId: 'a0' }));
            await put('implement.a0.settled.json', JSON.stringify({ ...base, actionId: 'a0', summary: 'other' }));
            await expect(loadStagePredecessors(fs, runDir, 'run-1', { actions: [first] })).rejects.toThrow(
                /conflicting stage handoff identity/,
            );

            await put('implement.json', '{broken');
            expect(await readStageHandoff(fs, runDir, 'run-1', 'implement')).toBeNull();
        }));
});
