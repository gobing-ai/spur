import { describe, expect, test } from 'bun:test';
import {
    parseSpurHandoff,
    SPUR_HANDOFF_SCHEMA_ID,
    type SpurHandoffV1,
    SpurHandoffV1Schema,
} from '../../src/workflow/handoff-schema';

/**
 * G82 1548 R1: the typed idea→task→feature handoff artifact. The schema is the consumer contract
 * (workflows and the strategy dispatch from it), so its rejections are as important as its accepts.
 */

const VALID: SpurHandoffV1 = {
    schema: SPUR_HANDOFF_SCHEMA_ID,
    runId: 'run-1',
    featureId: 'G82',
    ready: [
        { wbs: '1544', ready: true },
        { wbs: '1545', ready: false, reason: 'missing Design section' },
    ],
    recommendedNext: {
        workflow: 'refine',
        vars: { featureId: 'G82', runId: 'run-1' },
        command: '/sp:dev-refine --all --feature G82 --auto --depth ready',
    },
    summary: '1 of 2 task(s) need refinement before execution',
    autoEligible: false,
};

describe('1548 R1: spur.handoff/v1 schema', () => {
    test('accepts a fully specified artifact and round-trips it unchanged', () => {
        expect(SpurHandoffV1Schema.parse(VALID)).toEqual(VALID);
    });

    test('rejects an artifact written for a different schema id', () => {
        expect(() => parseSpurHandoff({ ...VALID, schema: 'spur.handoff/v2' })).toThrow(
            /spur.handoff\/v1 artifact is invalid/,
        );
    });

    test('rejects a task id that is not four digits, and an unready task with no reason field type', () => {
        expect(() => parseSpurHandoff({ ...VALID, ready: [{ wbs: '82', ready: true }] })).toThrow(/ready\.0\.wbs/);
        expect(() => parseSpurHandoff({ ...VALID, ready: [{ wbs: '1544', ready: false, reason: '' }] })).toThrow(
            /ready\.0\.reason/,
        );
    });

    test('rejects a handoff with no recommended next step', () => {
        const { recommendedNext: _drop, ...withoutNext } = VALID;
        expect(() => parseSpurHandoff(withoutNext)).toThrow(/recommendedNext/);
    });

    test('the error names every offending field path, not just the first', () => {
        const error = (() => {
            try {
                parseSpurHandoff({ ...VALID, runId: '', featureId: '' });
            } catch (caught) {
                return String(caught);
            }
            return '';
        })();
        expect(error).toContain('runId');
        expect(error).toContain('featureId');
    });
});
