import { LayoutGrid, LogOut, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink } from 'react-router';
import { Button, Tooltip } from '@/ui';
import { signOutBoard } from '../lib/board-session';
import { fetchWithTimeout, resolveApiUrl } from '../lib/rpc-client';
import { useBoardSearch } from '../modules/files/BoardSearch';
import { useBoardRegistry } from '../modules/RegistryProvider';
import ModuleIcon from './ModuleIcon';
import ProjectSwitcher from './ProjectSwitcher';
import ThemeToggle from './ThemeToggle';

/** Sidebar title shown until the server identifies the project (and on fetch failure). */
const FALLBACK_TITLE = 'Modules';

/** Wire shape of GET /api/project. `name` is null when the server has no project cwd (CF Worker). */
interface ProjectInfo {
    name?: string | null;
}

/**
 * Resolve the current project name from the server (basename of the cwd `spur self serve`
 * runs in) so users can tell which project this board belongs to. Falls back to
 * {@link FALLBACK_TITLE} while loading, when offline, or when the server has no cwd.
 */
function useProjectName(): string {
    const [name, setName] = useState(FALLBACK_TITLE);
    useEffect(() => {
        const controller = new AbortController();
        fetchWithTimeout(new Request(`${resolveApiUrl()}/project`, { signal: controller.signal }))
            .then(async (res) => {
                if (!res.ok) return;
                const body = (await res.json()) as ProjectInfo;
                if (body.name) setName(body.name);
            })
            .catch(() => {
                // offline / pre-project endpoint server → keep fallback title
            });
        return () => controller.abort();
    }, []);
    return name;
}

/** Panel toggle icon (PanelLeftClose / PanelLeftOpen). */
function SidebarFoldIcon({ direction }: { direction: 'expand' | 'collapse' }) {
    const isExpand = direction === 'expand';
    return (
        <svg
            className="h-4 w-4 shrink-0"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <rect x="2" y="2" width="12" height="12" rx="2" />
            <line x1="6" y1="2" x2="6" y2="14" />
            {isExpand ? <path d="M9 6l2 2-2 2" /> : <path d="M11 6l-2 2 2 2" />}
        </svg>
    );
}

/** Plain fold/unfold control in sidebar footer. */
function SidebarFoldButton({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
    const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    return (
        <button
            type="button"
            onClick={onToggle}
            aria-label={label}
            title={label}
            data-testid={collapsed ? 'sidebar-expand' : 'sidebar-collapse'}
            className="flex h-8 w-8 items-center justify-center rounded-md text-spur-text-muted hover:bg-spur-accent/20 hover:text-spur-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spur-accent"
        >
            <SidebarFoldIcon direction={collapsed ? 'expand' : 'collapse'} />
        </button>
    );
}

/** Settings navigation link in the sidebar footer. */
function SettingsButton({ collapsed }: { collapsed?: boolean }) {
    const link = (
        <NavLink
            to="/board/settings"
            aria-label="Open settings"
            title="Open settings"
            data-testid="sidebar-settings"
            className={({ isActive }) =>
                `flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                    isActive
                        ? 'bg-spur-accent/20 text-spur-accent'
                        : 'text-spur-text-muted hover:bg-spur-accent/20 hover:text-spur-accent'
                } focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spur-accent`
            }
        >
            <svg className="h-4 w-4 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path
                    fillRule="evenodd"
                    d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.532 1.532 0 01-2.286.948c-1.372-.836-2.942.734-2.106 2.106.54.886.061 2.042-.947 2.287-1.561.379-1.561 2.6 0 2.978a1.532 1.532 0 01.947 2.287c-.836 1.372.734 2.942 2.106 2.106a1.532 1.532 0 012.287.947c.379 1.561 2.6 1.561 2.978 0a1.533 1.533 0 012.287-.947c1.372.836 2.942-.734 2.106-2.106a1.533 1.533 0 01.947-2.287c1.561-.379 1.561-2.6 0-2.978a1.532 1.532 0 01-.947-2.287c.836-1.372-.734-2.942-2.106-2.106a1.532 1.532 0 01-2.287-.947zM10 13a3 3 0 100-6 3 3 0 000 6z"
                    clipRule="evenodd"
                />
            </svg>
        </NavLink>
    );

    if (collapsed) {
        return (
            <Tooltip position="right" tip="Settings" className="block">
                {link}
            </Tooltip>
        );
    }

    return link;
}

/** Link to the Spur Gateway project switcher root (`/`) in the sidebar footer. */
function GatewayButton({ collapsed }: { collapsed?: boolean }) {
    const link = (
        <a
            href="/"
            aria-label="Spur Gateway"
            title="Spur Gateway"
            data-testid="sidebar-gateway"
            className="flex h-8 w-8 items-center justify-center rounded-md text-spur-text-muted transition-colors hover:bg-spur-accent/20 hover:text-spur-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spur-accent"
        >
            <LayoutGrid className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
        </a>
    );

    if (collapsed) {
        return (
            <Tooltip position="right" tip="Spur Gateway" className="block">
                {link}
            </Tooltip>
        );
    }

    return link;
}

/** Sign-out control in the sidebar footer: clears the cookie and closes tracked streams. */
function SignOutButton({ collapsed }: { collapsed?: boolean }) {
    const button = (
        <button
            type="button"
            onClick={() => void signOutBoard()}
            aria-label="Sign out"
            title="Sign out"
            data-testid="sidebar-sign-out"
            className="flex h-8 w-8 items-center justify-center rounded-md text-spur-text-muted transition-colors hover:bg-spur-accent/20 hover:text-spur-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spur-accent"
        >
            <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
        </button>
    );
    if (collapsed) {
        return (
            <Tooltip position="right" tip="Sign out" className="block">
                {button}
            </Tooltip>
        );
    }
    return button;
}

interface Props {
    collapsed: boolean;
    onToggle: () => void;
    onMobileClose?: () => void;
}

export default function LeftSidebar({ collapsed, onToggle, onMobileClose }: Props) {
    const projectName = useProjectName();
    const search = useBoardSearch();
    const { registry, proxyAuthenticated } = useBoardRegistry();

    return (
        <aside
            className={`flex flex-col bg-spur-surface border-r border-spur-border ${
                collapsed ? 'overflow-visible' : 'overflow-hidden'
            }`}
        >
            {collapsed ? (
                // Collapsed rail: project icon/switcher at the top of the icon list.
                <div className="flex items-center justify-center border-b border-spur-border shrink-0 py-2">
                    <ProjectSwitcher currentName={projectName} collapsed />
                </div>
            ) : (
                // Expanded: project switcher + optional mobile close (fold control moved to footer).
                <div className="flex items-center justify-between gap-1 p-3 border-b border-spur-border shrink-0">
                    <ProjectSwitcher currentName={projectName} />

                    {onMobileClose && (
                        <Button
                            variant="ghost"
                            size="sm"
                            className="text-spur-text-muted md:hidden"
                            onClick={onMobileClose}
                            aria-label="Close navigation"
                        >
                            ✕
                        </Button>
                    )}
                </div>
            )}

            {search && (
                <Button
                    variant="ghost"
                    size="sm"
                    className="mx-1 my-1 shrink-0 text-spur-text-muted"
                    aria-label="Search project files"
                    aria-keyshortcuts="Meta+K Control+K"
                    title="Search project files (⌘K / Ctrl+K)"
                    aria-haspopup="dialog"
                    aria-expanded={search.open}
                    onClick={search.show}
                >
                    <Search className="size-4" aria-hidden="true" />
                    {!collapsed && (
                        <>
                            Search <kbd className="ml-auto text-xs">⌘K / Ctrl+K</kbd>
                        </>
                    )}
                </Button>
            )}
            <nav className={`flex-1 ${collapsed ? 'overflow-visible' : 'overflow-y-auto'}`}>
                {registry.modules
                    .filter((mod) => mod.id !== 'settings')
                    .map((mod) => {
                        const label = mod.sidebarLabel ?? mod.name;
                        const navLink = (
                            <NavLink
                                key={mod.id}
                                to={`/board/${mod.route}`}
                                className={({ isActive }) =>
                                    `flex items-center gap-2 px-3 py-2 text-sm transition-colors ${
                                        isActive
                                            ? 'bg-spur-accent/20 text-spur-accent'
                                            : 'text-spur-text-muted hover:text-spur-text hover:bg-spur-border/30'
                                    } ${collapsed ? 'justify-center py-3' : ''}`
                                }
                            >
                                <span className="flex h-5 w-5 items-center justify-center shrink-0">
                                    <ModuleIcon id={mod.id} icon={mod.icon} />
                                </span>
                                {!collapsed && <span>{label}</span>}
                            </NavLink>
                        );

                        if (collapsed) {
                            const tipText = mod.description ? `${label}\n${mod.description}` : label;
                            return (
                                <Tooltip
                                    key={mod.id}
                                    position="right"
                                    tip={tipText}
                                    className="[&:before]:whitespace-pre-line block"
                                >
                                    {navLink}
                                </Tooltip>
                            );
                        }

                        return navLink;
                    })}
            </nav>

            <div
                data-testid="sidebar-footer"
                className={`border-t border-spur-border shrink-0 ${
                    collapsed ? 'py-2 flex flex-col items-center gap-2' : 'p-3 flex items-center justify-between gap-2'
                }`}
            >
                {collapsed ? (
                    <>
                        <ThemeToggle />
                        <SettingsButton collapsed />
                        <GatewayButton collapsed />
                        {!proxyAuthenticated && <SignOutButton collapsed />}
                        <SidebarFoldButton collapsed onToggle={onToggle} />
                    </>
                ) : (
                    <>
                        <div className="flex items-center gap-2">
                            <ThemeToggle />
                            <SettingsButton />
                            <GatewayButton />
                            {!proxyAuthenticated && <SignOutButton />}
                        </div>
                        <SidebarFoldButton collapsed={false} onToggle={onToggle} />
                    </>
                )}
            </div>
        </aside>
    );
}
