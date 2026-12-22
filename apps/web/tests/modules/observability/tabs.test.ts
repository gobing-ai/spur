import { describe, expect, test } from 'bun:test';

import { OBSERVABILITY_TABS } from '../../../src/modules/observability/tabs';

describe('OBSERVABILITY_TABS', () => {
    test('is a non-empty readonly array', () => {
        expect(Array.isArray(OBSERVABILITY_TABS)).toBe(true);
        expect(OBSERVABILITY_TABS.length).toBeGreaterThan(0);
    });

    test('every tab has the required fields', () => {
        for (const tab of OBSERVABILITY_TABS) {
            expect(typeof tab.id).toBe('string');
            expect(tab.id.length).toBeGreaterThan(0);
            expect(typeof tab.label).toBe('string');
            expect(tab.label.length).toBeGreaterThan(0);
            expect(typeof tab.component).toBe('function');
        }
    });

    test('tab ids are unique stable selectors', () => {
        const ids = OBSERVABILITY_TABS.map((t) => t.id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    test('contains exactly the consolidated telemetry tabs (J92 R4, E72 R1, task 1100, tasks 1666–1668)', () => {
        // J92 consolidation: Observability registers exactly system-events, jobs, and routing.
        // Legacy tasks and tool-using are removed. E72 adds the run-centric Trace tab.
        // Task 1100 adds the decision-log Decisions tab.
        const ids = OBSERVABILITY_TABS.map((t) => t.id);
        // Task 1480 (D93) adds the External jobs tab over the recorded `job.await` records.
        // Task 1666 (J95) adds the operational MCP tab after System Events; 1667 adds A2A; 1668 adds Workflow.
        expect(ids).toEqual([
            'summary',
            'system-events',
            'mcp',
            'a2a',
            'workflow',
            'jobs',
            'trace',
            'routing',
            'decisions',
            'external-jobs',
        ]);
        expect(ids).not.toContain('tasks');
        expect(ids).not.toContain('tool-using');
        expect(ids).not.toContain('inbox');
        expect(ids).not.toContain('process-list');
    });

    test('component fields are resolvable React component types', () => {
        for (const tab of OBSERVABILITY_TABS) {
            // ComponentType is a function (class or functional component).
            // A falsy value or non-function would break React rendering.
            expect(tab.component).toBeTruthy();
        }
    });
});
