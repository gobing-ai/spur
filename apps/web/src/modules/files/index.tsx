import type { WebModule } from '../types';
import FilesShell from './FilesShell';

/** Built-in viewer for source and documents in the serving project. */
export const module: WebModule = {
    id: 'files',
    name: 'File Explorer',
    route: 'files',
    component: FilesShell,
    sidebarLabel: 'Files',
    description: 'Browse project files and review source code',
    order: 60,
};
