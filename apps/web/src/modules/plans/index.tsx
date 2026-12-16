import PlanningDocShell from '../../components/planning-docs/PlanningDocShell';
import type { WebModule } from '../types';

function PlansShell() {
    return <PlanningDocShell kind="plan" />;
}

/** Plans board module — delegates to the shared PlanningDocShell. */
export const module: WebModule = {
    id: 'plans',
    name: 'Plans',
    route: 'plans',
    component: PlansShell,
    sidebarLabel: 'Plans',
    description: 'Project roadmap, release commitments, and execution proposals',
    order: 24,
};
