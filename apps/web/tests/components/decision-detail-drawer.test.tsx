/**
 * D96112 R3 (task 1467) — the decision drawer shows the served model only when a backend reported one.
 * Also covers the redesigned detail drawer: decision type tag, description before Input,
 * structured Output JSON after Input, JSON syntax highlighting tokens, and phase timeline bars.
 */
import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import type { DecisionLogDetail, DecisionLogRow } from '@gobing-ai/spur-contracts';
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import DecisionDetailDrawer from '../../src/modules/observability/DecisionDetailDrawer';
import { registerHappyDom, teardownHappyDom } from '../happy-dom';

registerHappyDom();
afterAll(teardownHappyDom);
beforeEach(() => {
    spyOn(globalThis, 'fetch').mockImplementation(
        (async () => new Response(null, { status: 404 })) as unknown as typeof fetch,
    );
});
afterEach(() => {
    cleanup();
    mock.restore();
});

/** A list row with every contract field populated; `servedModel` is the variable under test. */
function row(servedModel: string | null, overrides: Partial<DecisionLogRow> = {}): DecisionLogRow {
    return {
        id: 'dcl_1',
        decisionId: 'publish.pr',
        decisionType: 'choice',
        caller: 'cli',
        runId: null,
        workflowName: null,
        nodeId: null,
        wbs: null,
        makerName: 'typesafe',
        makerSource: 'registered',
        catalogLayer: 'bundled',
        catalogSource: '/catalog/decisions',
        minConfidence: 0.8,
        inputKeys: ['pr', 'checks'],
        evidenceDigest: null,
        outcome: 'accepted',
        value: '"ship"',
        fallbackValue: null,
        source: 'model',
        reason: 'accepted',
        confidence: 0.9,
        confidenceLevel: 'HIGH',
        error: null,
        servedModel,
        startedAt: '2026-07-04T01:00:00.000Z',
        endedAt: '2026-07-04T01:00:01.000Z',
        durationMs: 1000,
        schemaVersion: 1,
        ...overrides,
    };
}

async function renderDrawer(
    servedModel: string | null,
    opts?: { description?: string; detail?: Partial<DecisionLogDetail> },
) {
    if (opts?.detail) {
        const base = row(servedModel);
        const detail: DecisionLogDetail = {
            ...base,
            question: null,
            inputJson: null,
            phases: [],
            ...opts.detail,
        };
        mock.restore();
        spyOn(globalThis, 'fetch').mockImplementation((async () => Response.json(detail)) as unknown as typeof fetch);
    }
    const view = render(
        createElement(DecisionDetailDrawer, {
            row: row(servedModel),
            description: opts?.description,
            onClose: () => {},
        }),
    );
    await act(async () => {});
    return view;
}

describe('D96112 R3 — served model in the decision detail drawer', () => {
    test('renders the field with the reported model', async () => {
        const view = await renderDrawer('m-x');
        const text = view.container.textContent ?? '';
        expect(text).toContain('Served model');
        expect(text).toContain('m-x');
    });

    test('omits the field entirely when no model was reported', async () => {
        const view = await renderDrawer(null);
        const text = view.container.textContent ?? '';
        expect(text).not.toContain('Served model');
    });
});

describe('DecisionDetailDrawer redesigned layout', () => {
    test('renders type tag, description before Input, Output JSON after Input, syntax tokens, and phases', async () => {
        const view = await renderDrawer('m-fast', {
            detail: {
                description: 'Decides whether to publish the pull request.',
                inputJson: JSON.stringify({ pr: 42, green: true, note: null, label: 'ready' }),
                phases: [
                    { phase: 'evidence', startedAt: 0, durationMs: 250 },
                    { phase: 'maker', startedAt: 250, durationMs: 750 },
                ],
            },
        });

        // Decision type tag in header
        const typeTag = view.getByTestId('drawer-decision-type-tag');
        expect(typeTag.textContent).toBe('choice');

        // Section ordering: Description -> Input -> Output
        const descEl = view.getByTestId('decision-detail-description');
        const inputEl = view.getByTestId('decision-detail-input');
        const outputEl = view.getByTestId('decision-detail-output');

        expect(descEl.textContent).toContain('Decides whether to publish the pull request.');
        expect(descEl.compareDocumentPosition(inputEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(inputEl.compareDocumentPosition(outputEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

        // Both Input and Output preserve valid pretty-printed JSON and highlight tokens
        expect(JSON.parse(inputEl.textContent ?? '{}')).toEqual({
            pr: 42,
            green: true,
            note: null,
            label: 'ready',
        });
        expect(inputEl.querySelectorAll('[data-json-token="key"]').length).toBeGreaterThanOrEqual(4);
        expect(inputEl.querySelectorAll('[data-json-token="string"]').length).toBeGreaterThanOrEqual(1);
        expect(inputEl.querySelectorAll('[data-json-token="number"]').length).toBeGreaterThanOrEqual(1);
        expect(inputEl.querySelectorAll('[data-json-token="boolean"]').length).toBeGreaterThanOrEqual(1);
        expect(inputEl.querySelectorAll('[data-json-token="null"]').length).toBeGreaterThanOrEqual(1);

        expect(JSON.parse(outputEl.textContent ?? '{}')).toEqual({
            outcome: 'accepted',
            value: 'ship',
            source: 'model',
            reason: 'accepted',
            confidence: 0.9,
            confidenceLevel: 'HIGH',
            minConfidence: 0.8,
            servedModel: 'm-fast',
        });
        expect(outputEl.querySelectorAll('[data-json-token="key"]').length).toBeGreaterThanOrEqual(6);
        expect(outputEl.querySelectorAll('[data-json-token="string"]').length).toBeGreaterThanOrEqual(4);

        // Phase timeline bars
        const phasesEl = view.getByTestId('decision-detail-phases');
        const items = phasesEl.querySelectorAll('li');
        expect(items).toHaveLength(2);
        expect(items[0]?.textContent).toContain('evidence');
        expect(items[0]?.textContent).toContain('25%');
        expect(items[1]?.textContent).toContain('maker');
        expect(items[1]?.textContent).toContain('75%');
    });

    test('falls back to prop description and empty hint when catalog description is absent', async () => {
        const withProp = await renderDrawer(null, { description: 'Fallback prop description.' });
        expect(withProp.getByTestId('decision-detail-description').textContent).toContain('Fallback prop description.');

        cleanup();
        const withoutAny = await renderDrawer(null);
        expect(withoutAny.getByTestId('decision-detail-description').textContent).toContain(
            'No catalog description available for this decision.',
        );
    });
});
