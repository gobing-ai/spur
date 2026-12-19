import type { ComponentType } from 'react';
import AgentsView from './AgentsView';
import ConfigView from './ConfigView';
import DecisionsView from './DecisionsView';
import GeneralView from './GeneralView';
import StatusView from './StatusView';
import WorkflowsView from './WorkflowsView';

/** Tab contract for the Settings module. */
export type SettingsTabId = 'general' | 'status' | 'config' | 'decisions' | 'agents' | 'workflows';

export interface SettingsTab {
    id: SettingsTabId;
    label: string;
    component: ComponentType;
}

export const DEFAULT_SETTINGS_TAB: SettingsTabId = 'general';

export const SETTINGS_TABS: readonly SettingsTab[] = [
    { id: 'general', label: 'General', component: GeneralView },
    { id: 'config', label: 'Config', component: ConfigView },
    { id: 'status', label: 'Status', component: StatusView },
    { id: 'decisions', label: 'Decisions', component: DecisionsView },
    { id: 'agents', label: 'Agents', component: AgentsView },
    { id: 'workflows', label: 'Workflows', component: WorkflowsView },
];
