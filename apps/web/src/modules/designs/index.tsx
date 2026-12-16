import PlanningDocShell from '../../components/planning-docs/PlanningDocShell';
import type { WebModule } from '../types';

function DesignsShell() {
    return <PlanningDocShell kind="design" />;
}

/** Designs board module — delegates to the shared PlanningDocShell. */
export const module: WebModule = {
    id: 'designs',
    name: 'Designs',
    route: 'designs',
    component: DesignsShell,
    sidebarLabel: 'Designs',
    description: 'Design documents, architecture specifications, and surface contracts',
    order: 25,
};
