import { useEffect, useState } from 'react';
import ModuleIcon from '../../components/ModuleIcon';
import { ModuleHeader, ModuleShell, ModuleTabs } from '../../components/module-kit';
import { attentionCount, loadSettingsStatus, subscribeSettingsStatus } from './StatusView';
import { SETTINGS_TABS } from './tabs';
import { useSettingsTab } from './useSettingsTab';

/**
 * Settings board module shell.
 *
 * Renders through the module kit (A81/A83 1426): `ModuleShell` owns the rail and padding,
 * `ModuleHeader` the one `h1` + tab strip, so this module carries no header markup of its own.
 * Tabs stay URL-driven through {@link useSettingsTab}; the kit strip keeps the arrow-key nav.
 */
export default function SettingsShell() {
    const { activeTab, selectTab } = useSettingsTab();
    const [attention, setAttention] = useState(0);
    const active = SETTINGS_TABS.find((t) => t.id === activeTab) ?? SETTINGS_TABS[0];
    const Active = active?.component;

    useEffect(() => {
        let cancelled = false;
        // Every settled response (initial load or Status-tab refresh) updates the badge from the
        // same payload the cards render, so the count and the cards can never disagree.
        const unsubscribe = subscribeSettingsStatus((response) => {
            if (!cancelled) setAttention(attentionCount(response.cards));
        });
        void loadSettingsStatus()
            .then((response) => {
                if (!cancelled) setAttention(attentionCount(response.cards));
            })
            .catch(() => {});
        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, []);

    const tabs = SETTINGS_TABS.map((tab) =>
        tab.id === 'status' && attention > 0 ? { ...tab, label: `Status · ${attention}` } : tab,
    );

    return (
        <ModuleShell className="settings h-full overflow-hidden" data-settings-shell>
            <ModuleHeader
                icon={<ModuleIcon id="settings" size="lg" className="h-7 w-7 text-spur-accent" aria-hidden="true" />}
                title="Settings"
                subtitle="System configuration, agent executors, and workspace preferences"
                tabs={
                    <ModuleTabs
                        tabs={tabs}
                        value={activeTab}
                        onChange={(id) => selectTab(id as typeof activeTab)}
                        label="Settings tabs"
                        idPrefix="settings-tab"
                    />
                }
            />

            <div
                role="tabpanel"
                id={`settings-tab-panel-${activeTab}`}
                aria-labelledby={`settings-tab-${activeTab}`}
                className="flex-1 min-h-0 overflow-hidden"
            >
                {Active ? <Active /> : null}
            </div>
        </ModuleShell>
    );
}
