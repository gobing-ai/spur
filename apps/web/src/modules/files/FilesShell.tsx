import type { ProjectFileEntry } from '@gobing-ai/spur-contracts';
import { ChevronRight, Folder, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/ui';
import DocumentMetadataModal from '../../components/DocumentMetadataModal';
import ModuleIcon from '../../components/ModuleIcon';
import { Diagnostic, EmptyState, Loading, ModuleHeader, ModuleShell } from '../../components/module-kit';
import { parseMarkdownFrontmatter } from '../../lib/frontmatter';
import { api } from '../../lib/rpc-client';
import MarkdownBody from '../task-kanban/MarkdownBody';
import { CodeBlock } from './CodeBlock';
import { FileEntryIcon, getFileExtension } from './file-icons';
import { SearchDialog } from './SearchDialog';

interface TreeProps {
    path: string;
    selected: string | null;
    select: (path: string) => void;
}

function ProjectDirectory({ path, selected, select }: TreeProps) {
    const [result, setResult] = useState<{ entries: ProjectFileEntry[] } | { error: string } | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        void api.projectFiles.list(path ? { path } : {}, { signal: controller.signal }).then(
            (value) => {
                if (!controller.signal.aborted) setResult(value);
            },
            (error: unknown) => {
                if (!controller.signal.aborted) {
                    setResult({ error: error instanceof Error ? error.message : 'The directory could not be loaded.' });
                }
            },
        );
        return () => controller.abort();
    }, [path]);

    if (!result) return <Loading size="sm" aria-label="Loading project files" />;
    if ('error' in result) return <Diagnostic title="Could not load project files" detail={result.error} />;
    if (result.entries.length === 0) return <EmptyState>No browsable files in this directory.</EmptyState>;

    return (
        <ul className="min-w-0 space-y-0.5 p-1 text-sm">
            {result.entries.map((entry) => (
                <li key={entry.path}>
                    {entry.kind === 'directory' ? (
                        <FolderBranch entry={entry} selected={selected} select={select} />
                    ) : (
                        <button
                            type="button"
                            aria-current={entry.path === selected ? 'true' : undefined}
                            data-file-path={entry.path}
                            className="flex w-full min-w-0 items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-base-200 aria-current:bg-primary/10 aria-current:text-primary focus-visible:outline-2 focus-visible:outline-primary"
                            onClick={() => select(entry.path)}
                            title={entry.name}
                        >
                            <FileEntryIcon name={entry.name} />
                            <span className="overflow-hidden text-ellipsis whitespace-nowrap">{entry.name}</span>
                        </button>
                    )}
                </li>
            ))}
        </ul>
    );
}

function FolderBranch({ entry, selected, select }: Omit<TreeProps, 'path'> & { entry: ProjectFileEntry }) {
    const [open, setOpen] = useState(false);
    return (
        <details className="group/folder" onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary
                data-file-path={entry.path}
                title={entry.name}
                className="flex cursor-pointer list-none items-center gap-2 rounded px-2 py-1.5 hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-primary"
            >
                <ChevronRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 transition-transform group-open/folder:rotate-90"
                />
                <Folder aria-hidden="true" className="size-4 shrink-0 text-base-content/60" />
                <span className="overflow-hidden text-ellipsis whitespace-nowrap">{entry.name}</span>
            </summary>
            {open ? (
                <div className="ml-4 border-l border-spur-border">
                    <ProjectDirectory path={entry.path} selected={selected} select={select} />
                </div>
            ) : null}
        </details>
    );
}

function isMarkdownPath(path: string): boolean {
    const ext = getFileExtension(path);
    return ext === 'md' || ext === 'markdown';
}

function FilePreview({ path }: { path: string }) {
    const [result, setResult] = useState<{ content: string } | { error: string } | null>(null);
    const [showMetadataModal, setShowMetadataModal] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        void api.projectFiles.preview({ path }, { signal: controller.signal }).then(
            (value) => {
                if (!controller.signal.aborted) setResult(value);
            },
            (error: unknown) => {
                if (!controller.signal.aborted) {
                    setResult({ error: error instanceof Error ? error.message : 'The file could not be loaded.' });
                }
            },
        );
        return () => controller.abort();
    }, [path]);

    const isMd = isMarkdownPath(path);
    const parsedMarkdown = useMemo(() => {
        if (!isMd || !result || 'error' in result) {
            return { frontmatterRaw: null, frontmatter: null, body: '' };
        }
        return parseMarkdownFrontmatter(result.content);
    }, [isMd, result]);

    return (
        <>
            <div className="shrink-0 flex items-center justify-between gap-2 border-b border-spur-border px-4 py-3">
                <h2 className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-sm" title={path}>
                    {path}
                </h2>
                {parsedMarkdown.frontmatterRaw !== null && (
                    <Button
                        variant="ghost"
                        size="xs"
                        className="text-spur-text-muted hover:text-spur-accent flex items-center gap-1 shrink-0"
                        onClick={() => setShowMetadataModal(true)}
                        aria-label="View document metadata"
                        title="View document metadata"
                        data-testid="metadata-toggle"
                    >
                        ℹ Metadata
                    </Button>
                )}
            </div>
            {!result ? (
                <div className="p-4">
                    <Loading size="sm" aria-label="Loading file preview" />
                </div>
            ) : 'error' in result ? (
                <Diagnostic title="Could not preview this file" detail={result.error} />
            ) : result.content === '' ? (
                <EmptyState>This file is empty.</EmptyState>
            ) : isMd ? (
                <div className="flex-1 min-h-0 overflow-y-auto p-4 md:p-6" data-testid="files-markdown-body">
                    <MarkdownBody source={parsedMarkdown.body} />
                </div>
            ) : (
                <CodeBlock path={path} content={result.content} />
            )}
            {parsedMarkdown.frontmatterRaw !== null && (
                <DocumentMetadataModal
                    open={showMetadataModal}
                    onClose={() => setShowMetadataModal(false)}
                    filePath={path}
                    frontmatterRaw={parsedMarkdown.frontmatterRaw}
                    frontmatter={parsedMarkdown.frontmatter}
                />
            )}
        </>
    );
}

/**
 * Filtered flat list of project files across all subdirectories matching `query`.
 */
function FilteredProjectFiles({
    query,
    selected,
    select,
    onClear,
}: {
    query: string;
    selected: string | null;
    select: (path: string) => void;
    onClear: () => void;
}) {
    const [result, setResult] = useState<{ entries: ProjectFileEntry[] } | { error: string } | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        setResult(null);
        void api.projectFiles.list({ query }, { signal: controller.signal }).then(
            (value) => {
                if (!controller.signal.aborted) setResult(value);
            },
            (error: unknown) => {
                if (!controller.signal.aborted) {
                    setResult({ error: error instanceof Error ? error.message : 'The files could not be filtered.' });
                }
            },
        );
        return () => controller.abort();
    }, [query]);

    if (!result) return <Loading size="sm" aria-label="Filtering project files" />;
    if ('error' in result) return <Diagnostic title="Could not filter project files" detail={result.error} />;
    if (result.entries.length === 0) {
        return (
            <div className="p-3 text-xs text-spur-text-muted italic text-center">
                <div>No files match "{query}".</div>
                <Button variant="ghost" size="xs" className="mt-2 text-spur-accent" onClick={onClear}>
                    Clear filter
                </Button>
            </div>
        );
    }

    return (
        <ul className="min-w-0 space-y-0.5 p-1 text-sm" data-filtered-file-list>
            {result.entries.map((entry) => {
                const slash = entry.path.lastIndexOf('/');
                const dir = slash > 0 ? entry.path.slice(0, slash) : '';
                return (
                    <li key={entry.path}>
                        <button
                            type="button"
                            aria-current={entry.path === selected ? 'true' : undefined}
                            data-file-path={entry.path}
                            className="flex w-full min-w-0 items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-base-200 aria-current:bg-primary/10 aria-current:text-primary focus-visible:outline-2 focus-visible:outline-primary"
                            onClick={() => select(entry.path)}
                            title={entry.path}
                        >
                            <FileEntryIcon name={entry.name} />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate">{entry.name}</span>
                                {dir && <span className="block truncate text-[11px] text-spur-text-muted">{dir}</span>}
                            </span>
                        </button>
                    </li>
                );
            })}
        </ul>
    );
}

/**
 * Project file explorer with a floating tree dock on wide screens (matching FeaturesShell),
 * dark code highlighting with line numbers, rich Markdown rendering, and extension-based icons.
 */
export default function FilesShell() {
    const [selected, setSelected] = useState<string | null>(null);
    const [isTreeOpen, setIsTreeOpen] = useState(true);
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [debouncedQuery, setDebouncedQuery] = useState('');
    const treeScrollRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        const trimmed = searchQuery.trim();
        if (!trimmed) {
            setDebouncedQuery('');
            return;
        }
        const timer = setTimeout(() => setDebouncedQuery(trimmed), 150);
        return () => clearTimeout(timer);
    }, [searchQuery]);

    useEffect(() => {
        if (debouncedQuery !== undefined && treeScrollRef.current) {
            treeScrollRef.current.scrollTop = 0;
        }
    }, [debouncedQuery]);

    return (
        <ModuleShell className="relative h-full max-w-none overflow-hidden" data-files-shell>
            <div
                className="flex flex-col h-full w-full max-w-full 3xl:max-w-[1200px] 4xl:max-w-[1600px] mx-auto gap-3"
                data-files-workspace
            >
                <ModuleHeader
                    icon={<ModuleIcon id="files" size="lg" className="text-spur-accent" />}
                    title="Files"
                    subtitle="Project file explorer, syntax-highlighted source viewer, and Markdown preview"
                    filters={
                        <Button
                            variant="ghost"
                            size="xs"
                            className="text-spur-text-muted hover:text-spur-accent"
                            onClick={() => setIsTreeOpen((prev) => !prev)}
                            aria-label={isTreeOpen ? 'Collapse file tree' : 'Expand file tree'}
                            aria-expanded={isTreeOpen}
                            aria-controls="files-tree-dock"
                            title={isTreeOpen ? 'Collapse file tree' : 'Expand file tree'}
                        >
                            {isTreeOpen ? '◧' : '▶'}
                        </Button>
                    }
                />
                <div className="flex-1 min-h-0 flex items-stretch gap-3 overflow-hidden 3xl:relative 3xl:block 3xl:overflow-visible">
                    <aside
                        id="files-tree-dock"
                        aria-label="Project files"
                        hidden={!isTreeOpen}
                        className={`${
                            isTreeOpen ? 'flex' : 'hidden'
                        } w-64 lg:w-72 shrink-0 flex-col overflow-hidden rounded-lg border border-spur-border bg-base-200 shadow-xs 3xl:absolute 3xl:right-[calc(100%_+_12px)] 3xl:top-0 3xl:bottom-0 3xl:z-20 3xl:w-72 4xl:w-80 3xl:shadow-xl`}
                    >
                        <div className="flex items-center justify-between gap-2 border-b border-spur-border bg-base-300/60 px-3 py-2 shrink-0">
                            <h2 className="flex items-center gap-2 text-xs font-semibold">
                                <Folder aria-hidden="true" className="size-4 shrink-0 text-base-content/60" />
                                Project root
                            </h2>
                            <Button
                                variant="ghost"
                                size="xs"
                                className="text-spur-text-muted hover:text-spur-accent"
                                onClick={() => setIsSearchOpen(true)}
                                aria-label="Search project files"
                                aria-haspopup="dialog"
                                aria-expanded={isSearchOpen}
                                title="Search project files"
                                data-testid="files-search-button"
                            >
                                <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            </Button>
                        </div>
                        <div className="p-2 border-b border-spur-border bg-base-100/50 shrink-0">
                            <div className="relative">
                                <input
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder="Filter files..."
                                    className="w-full text-xs px-2.5 py-1.5 pl-7 pr-7 rounded border border-spur-border bg-base-100 text-spur-text placeholder:text-spur-text-muted/60 focus:outline-none focus:border-spur-accent"
                                    aria-label="Filter project files"
                                />
                                <Search
                                    className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-spur-text-muted pointer-events-none"
                                    aria-hidden="true"
                                />
                                {searchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setSearchQuery('')}
                                        className="absolute right-1.5 top-1/2 -translate-y-1/2 text-spur-text-muted hover:text-spur-text p-0.5 rounded"
                                        aria-label="Clear filter"
                                    >
                                        <X className="w-3 h-3" aria-hidden="true" />
                                    </button>
                                )}
                            </div>
                        </div>
                        <div ref={treeScrollRef} className="flex-1 overflow-y-auto p-1">
                            {debouncedQuery ? (
                                <FilteredProjectFiles
                                    query={debouncedQuery}
                                    selected={selected}
                                    select={setSelected}
                                    onClear={() => setSearchQuery('')}
                                />
                            ) : (
                                <ProjectDirectory path="" selected={selected} select={setSelected} />
                            )}
                        </div>
                    </aside>
                    <section
                        aria-label="File preview"
                        className="flex-1 min-w-0 h-full flex flex-col overflow-hidden rounded-lg border border-spur-border bg-base-100 relative 3xl:w-full 3xl:flex-none"
                    >
                        {selected ? (
                            <FilePreview key={selected} path={selected} />
                        ) : (
                            <EmptyState>Select a file from the project tree to preview its source.</EmptyState>
                        )}
                    </section>
                </div>
            </div>
            <SearchDialog
                open={isSearchOpen}
                onClose={() => setIsSearchOpen(false)}
                onSelect={(path) => {
                    setSelected(path);
                    setIsSearchOpen(false);
                }}
            />
        </ModuleShell>
    );
}
