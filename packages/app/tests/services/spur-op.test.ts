/**
 * G84 task 1580 — the SpurOp registry, validation and rendering (AC2/AC3).
 *
 * The registry is the closed contract: a pair that is not listed cannot be executed, a payload the
 * row does not declare is refused before enqueue, and rendering is what the receiving member runs —
 * so the rendering, not the sender's prose, is what these cases pin.
 */
import { describe, expect, test } from 'bun:test';
import {
    acceptsRow,
    evaluateSpurOpDone,
    findSpurOpRow,
    opSkillId,
    parseStoredSpurOp,
    renderSpurOp,
    SPUR_OP_REGISTRY,
    SPUR_OP_SCHEMA_ID,
    SPUR_OP_TYPES,
    type SpurOp,
    type SpurOpDoneDeps,
    validateAcceptGlobs,
    validateSpurOp,
    workForRow,
} from '../../src/services/spur-op';

const FLEET_LINE =
    '\nFleet write lane: set workflow vars {deferFeatureSync: "true"}. Do not sync the shared feature in this lane; ' +
    'the serialized integration queue owns feature sync after landing.';

function op(overrides: Partial<SpurOp> = {}): SpurOp {
    return { schema: 'spur.op/v1', type: 'task', id: '1234', action: 'run', ...overrides } as SpurOp;
}

describe('1580 — the registry is closed and named', () => {
    test('every row uses the schema id and a known operation family', () => {
        expect(SPUR_OP_SCHEMA_ID).toBe('spur.op/v1');
        for (const row of SPUR_OP_REGISTRY) expect(SPUR_OP_TYPES).toContain(row.type);
    });

    test('only stage.run is pipeline-internal', () => {
        const internal = SPUR_OP_REGISTRY.filter((row) => row.internal === true).map(
            (row) => `${row.type}.${row.action}`,
        );
        expect(internal).toEqual(['stage.run']);
    });

    test('an unregistered pair has no row', () => {
        expect(findSpurOpRow('task', 'deploy')).toBeUndefined();
        expect(findSpurOpRow('task', 'run')).toBeDefined();
    });
});

describe('1580 — validation refuses what the row does not declare (AC2)', () => {
    test('an unknown pair is op.unregistered', () => {
        const refused = validateSpurOp(op({ action: 'deploy' }));
        expect(refused.ok).toBe(false);
        if (refused.ok) throw new Error('expected a refusal');
        expect(refused.code).toBe('op.unregistered');
    });

    test('a task id that is not a WBS is op.invalid', () => {
        const refused = validateSpurOp(op({ id: '12345' }));
        expect(refused.ok).toBe(false);
        if (refused.ok) throw new Error('expected a refusal');
        expect(refused.code).toBe('op.invalid');
    });

    test('a feature id must match the feature pattern', () => {
        expect(validateSpurOp({ schema: 'spur.op/v1', type: 'feature', id: 'G84', action: 'refine' }).ok).toBe(true);
        expect(validateSpurOp({ schema: 'spur.op/v1', type: 'feature', id: 'g84', action: 'refine' }).ok).toBe(false);
    });

    test('an undeclared flag, a wrong flag type, and an illegal enum value are refused', () => {
        for (const payload of [
            { flags: { force: true } },
            { flags: { continue: 'yes' } },
            { flags: { depth: 'deep' } },
            { vars: { somethingElse: 'true' } },
        ]) {
            const refused = validateSpurOp(op({ action: 'refine', payload } as Partial<SpurOp>));
            expect(refused.ok).toBe(false);
        }
        expect(
            validateSpurOp(op({ action: 'refine', payload: { flags: { depth: 'ready' } } } as Partial<SpurOp>)).ok,
        ).toBe(true);
    });

    test('an unknown top-level field is refused instead of ignored', () => {
        expect(validateSpurOp({ ...op(), project: 'spur-new' }).ok).toBe(false);
    });
});

describe('1580 — rendering is the executed contract (AC3)', () => {
    test('a bare task.run renders the row command', () => {
        expect(renderSpurOp(op())).toBe('/sp:dev-run 1234 --auto');
    });

    test('continue and the lane vars render byte-identically to the GTD body', () => {
        const rendered = renderSpurOp(
            op({ payload: { flags: { continue: true }, vars: { deferFeatureSync: 'true' } } } as Partial<SpurOp>),
        );
        expect(rendered).toBe(`/sp:dev-run 1234 --auto --continue${FLEET_LINE}`);
    });

    test('a false boolean flag renders nothing', () => {
        expect(renderSpurOp(op({ payload: { flags: { continue: false } } } as Partial<SpurOp>))).toBe(
            '/sp:dev-run 1234 --auto',
        );
    });

    test('a feature row substitutes the id after --feature, not the first token', () => {
        const rendered = renderSpurOp({
            schema: 'spur.op/v1',
            type: 'feature',
            id: 'G84',
            action: 'refine',
            payload: { flags: { depth: 'ready' } },
        } as SpurOp);
        expect(rendered).toBe('/sp:dev-refine --all --feature G84 --auto --depth ready');
    });
});

describe('1581 — targeting helpers (R2, R5)', () => {
    const runRow = SPUR_OP_REGISTRY.find((row) => row.type === 'task' && row.action === 'run');
    const verifyRow = SPUR_OP_REGISTRY.find((row) => row.type === 'task' && row.action === 'verify');
    if (runRow === undefined || verifyRow === undefined) throw new Error('registry rows missing');

    test('an absent allowlist accepts every row', () => {
        expect(acceptsRow(undefined, runRow)).toBe(true);
        expect(acceptsRow([], runRow)).toBe(true);
    });

    test('an exact, glob or type-wide entry accepts, and a non-matching one refuses', () => {
        expect(acceptsRow(['task.run'], runRow)).toBe(true);
        expect(acceptsRow(['task.*'], runRow)).toBe(true);
        expect(acceptsRow(['*'], runRow)).toBe(true);
        expect(acceptsRow(['task.verify'], runRow)).toBe(false);
        expect(acceptsRow(['feature.*'], runRow)).toBe(false);
    });

    test('a glob matching no registered row fails validation naming the glob', () => {
        expect(validateAcceptGlobs(['task.*'])).toBeNull();
        expect(validateAcceptGlobs(undefined)).toBeNull();
        const problem = validateAcceptGlobs(['nope.*']);
        expect(problem).toContain('nope.*');
        expect(problem).toContain('task.run');
    });

    test('a code row implies write work; a corpus row implies none', () => {
        expect(workForRow(runRow)).toEqual({ requireDiff: true });
        expect(workForRow(verifyRow)).toBeUndefined();
    });

    test('the card skill id is one stable spelling per row', () => {
        expect(opSkillId(runRow)).toBe('spur.op:task.run');
    });

    test('a stored op parses, and an unreadable column reads as absent', () => {
        expect(parseStoredSpurOp(JSON.stringify(op()))?.id).toBe('1234');
        expect(parseStoredSpurOp(null)).toBeNull();
        expect(parseStoredSpurOp('not json')).toBeNull();
        expect(parseStoredSpurOp('{"schema":"spur.op/v1"}')).toBeNull();
    });
});

describe('1582 — done is read from the corpus, per row (R1/R2)', () => {
    const deps = (overrides: Partial<SpurOpDoneDeps> = {}): SpurOpDoneDeps => ({
        taskStatus: async () => 'done',
        taskReady: async () => true,
        verdictPass: async () => true,
        reviewWritten: async () => true,
        featureHasBacklog: async () => false,
        ...overrides,
    });

    test('task.run is done only when the task reads done', async () => {
        expect(await evaluateSpurOpDone(op(), deps({ taskStatus: async () => 'done' }))).toEqual({
            done: true,
            detail: 'task 1234 status done, verdict PASS',
        });
        expect(await evaluateSpurOpDone(op(), deps({ taskStatus: async () => 'testing' }))).toEqual({
            done: false,
            detail: 'task 1234 status testing',
        });
        expect((await evaluateSpurOpDone(op(), deps({ taskStatus: async () => null }))).detail).toContain('not found');
    });

    test('each remaining row evaluates its own corpus condition', async () => {
        expect((await evaluateSpurOpDone(op({ action: 'refine' }), deps({ taskReady: async () => false }))).done).toBe(
            false,
        );
        expect(
            (await evaluateSpurOpDone(op({ action: 'verify' }), deps({ verdictPass: async () => false }))).done,
        ).toBe(false);
        expect(
            (await evaluateSpurOpDone(op({ action: 'review' }), deps({ reviewWritten: async () => false }))).done,
        ).toBe(false);
        const feature = { schema: 'spur.op/v1', type: 'feature', id: 'G84', action: 'refine' } as SpurOp;
        expect((await evaluateSpurOpDone(feature, deps({ featureHasBacklog: async () => true }))).done).toBe(false);
        expect((await evaluateSpurOpDone(feature, deps({ featureHasBacklog: async () => false }))).done).toBe(true);
    });

    test('stage.run claims nothing — its pipeline owns completion', async () => {
        const stage = { schema: 'spur.op/v1', type: 'stage', id: 's1', action: 'run' } as SpurOp;
        const result = await evaluateSpurOpDone(stage, deps());
        expect(result.done).toBe(false);
        expect(result.detail).toContain('stage.run');
    });

    test('a reader that throws is not done and names the failure, never done', async () => {
        const result = await evaluateSpurOpDone(
            op(),
            deps({
                taskStatus: async () => {
                    throw new Error('db locked');
                },
            }),
        );
        expect(result.done).toBe(false);
        expect(result.detail).toContain('db locked');
    });
});
