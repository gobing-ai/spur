import type { ProjectFileEntry } from '@gobing-ai/spur-contracts';
import { ChevronRight, FileText, Folder } from 'lucide-react';
import { useEffect, useState } from 'react';
import { MDEditor } from '@/ui';
import ModuleIcon from '../../components/ModuleIcon';
import { Diagnostic, EmptyState, Loading, ModuleHeader, ModuleShell } from '../../components/module-kit';
import { api } from '../../lib/rpc-client';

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
                            <FileText aria-hidden="true" className="size-4 shrink-0 text-base-content/60" />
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

const languageAliases: Readonly<Record<string, string>> = {
    cjs: 'javascript',
    h: 'c',
    hpp: 'cpp',
    mdx: 'markdown',
    mjs: 'javascript',
    mts: 'typescript',
    cts: 'typescript',
    svg: 'markup',
    yml: 'yaml',
};

const fence = '```';

function Source({ path, content }: { path: string; content: string }) {
    const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name;
    const language = Object.hasOwn(languageAliases, extension) ? languageAliases[extension] : extension;
    const info = /^[a-z][a-z0-9]{0,20}$/.test(language ?? '') ? language : '';
    return (
        <MDEditor.Markdown
            className="!bg-transparent"
            source={`${fence}${info}\nsource\n${fence}`}
            disableCopy
            rehypeRewrite={(node, _index, parent) => {
                // Insert source as a text node after Markdown parsing, before syntax highlighting.
                if (
                    node.type === 'element' &&
                    node.tagName === 'code' &&
                    parent?.type === 'element' &&
                    parent.tagName === 'pre'
                ) {
                    node.children = [{ type: 'text', value: content }];
                }
            }}
        />
    );
}

function FilePreview({ path }: { path: string }) {
    const [result, setResult] = useState<{ content: string } | { error: string } | null>(null);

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

    return (
        <>
            <h2
                className="shrink-0 overflow-hidden text-ellipsis whitespace-nowrap border-b border-spur-border px-4 py-3 font-mono text-sm"
                title={path}
            >
                {path}
            </h2>
            {!result ? (
                <div className="p-4">
                    <Loading size="sm" aria-label="Loading file preview" />
                </div>
            ) : 'error' in result ? (
                <Diagnostic title="Could not preview this file" detail={result.error} />
            ) : result.content === '' ? (
                <EmptyState>This file is empty.</EmptyState>
            ) : (
                <div className="overflow-auto p-3">
                    <Source path={path} content={result.content} />
                </div>
            )}
        </>
    );
}

/** Split-pane project explorer with a read-only source preview. */
export default function FilesShell() {
    const [selected, setSelected] = useState<string | null>(null);
    return (
        <ModuleShell data-files-shell className="min-h-0">
            <ModuleHeader icon={<ModuleIcon id="files" size="lg" className="text-spur-accent" />} title="Files" />
            <div className="grid min-h-0 grid-cols-1 items-start gap-4 md:grid-cols-[16rem_minmax(0,1fr)] xl:grid-cols-[19rem_minmax(0,1fr)]">
                <aside
                    aria-label="Project files"
                    className="max-h-[35vh] overflow-auto rounded-md border border-spur-border bg-base-100 p-1 md:max-h-[calc(100dvh-12rem)]"
                >
                    <h2 className="flex items-center gap-2 border-b border-spur-border px-3 py-2 text-sm font-semibold">
                        <Folder aria-hidden="true" className="size-4 shrink-0 text-base-content/60" />
                        Project root
                    </h2>
                    <ProjectDirectory path="" selected={selected} select={setSelected} />
                </aside>
                <section
                    aria-label="File preview"
                    className="flex min-h-40 min-w-0 flex-col overflow-hidden rounded-md border border-spur-border bg-base-100 md:max-h-[calc(100dvh-12rem)]"
                >
                    {selected ? (
                        <FilePreview key={selected} path={selected} />
                    ) : (
                        <EmptyState>Select a file from the project tree to preview its source.</EmptyState>
                    )}
                </section>
            </div>
        </ModuleShell>
    );
}
