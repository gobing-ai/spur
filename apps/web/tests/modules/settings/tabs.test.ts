import { describe, expect, test } from 'bun:test';
import AgentsView from '../../../src/modules/settings/AgentsView';
import ConfigView from '../../../src/modules/settings/ConfigView';
import { DEFAULT_SETTINGS_TAB, SETTINGS_TABS } from '../../../src/modules/settings/tabs';
import WorkflowsView from '../../../src/modules/settings/WorkflowsView';

describe('SETTINGS_TABS', () => {
    test('lists the six tabs in the fixed order', () => {
        expect(SETTINGS_TABS.map((t) => t.id)).toEqual([
            'general',
            'config',
            'status',
            'decisions',
            'agents',
            'workflows',
        ]);
    });

    test('tab ids are unique and labels are non-empty', () => {
        const ids = SETTINGS_TABS.map((t) => t.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const tab of SETTINGS_TABS) {
            expect(tab.label.length).toBeGreaterThan(0);
            expect(typeof tab.component).toBe('function');
        }
    });

    test('default tab is general', () => {
        expect(DEFAULT_SETTINGS_TAB).toBe('general');
    });

    test('config mounts ConfigView, agents mounts AgentsView, workflows mounts WorkflowsView', () => {
        expect(SETTINGS_TABS.find((t) => t.id === 'config')?.component).toBe(ConfigView);
        expect(SETTINGS_TABS.find((t) => t.id === 'agents')?.component).toBe(AgentsView);
        expect(SETTINGS_TABS.find((t) => t.id === 'workflows')?.component).toBe(WorkflowsView);
    });
});
