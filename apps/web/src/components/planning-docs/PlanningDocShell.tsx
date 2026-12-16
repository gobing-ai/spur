import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Button } from '@/ui';
import { parseMarkdownFrontmatter } from '../../lib/frontmatter';
import {
    loadPlanningDocContent,
    loadPlanningDocFiles,
    type PlanningDocDetail,
    type PlanningDocSummary,
} from '../../lib/planning-doc-client';
import DocumentMetadataModal from '../DocumentMetadataModal';
import ModuleIcon from '../ModuleIcon';
import { ModuleHeader, ModuleShell } from '../module-kit';
import PlanningDocList, { type PlanningDocGroupSpec } from './PlanningDocList';
import PlanningDocMarkdownBody from './PlanningDocMarkdownBody';
import PlanningDocToc from './PlanningDocToc';

interface PlanningDocVariant {
    kind: 'plan' | 'design';
    moduleId: 'plans' | 'designs';
    title: string;
    subtitle: string;
    showHeaderSubtitle?: boolean;
    dockTitle: string;
    dockEmoji: string;
    filterPlaceholder: string;
    groups: readonly PlanningDocGroupSpec[];
}

const VARIANTS: Record<'plan' | 'design', PlanningDocVariant> = {
    plan: {
        kind: 'plan',
        moduleId: 'plans',
        title: 'Plans',
        subtitle: 'Project roadmap, release commitments, and execution proposals',
        dockTitle: 'Plan Docs',
        dockEmoji: '🧭',
        filterPlaceholder: 'Filter plans...',
        groups: [
            { label: 'Core Roadmap', match: (f) => f.category === 'roadmap', icon: () => '🧭', boldTitle: true },
            { label: 'Execution Plans', match: (f) => f.category === 'plan', icon: () => '📄' },
        ],
    },
    design: {
        kind: 'design',
        moduleId: 'designs',
        title: 'Designs',
        subtitle: 'Design documents, architecture specifications, and surface contracts',
        showHeaderSubtitle: true,
        dockTitle: 'Design Docs',
        dockEmoji: '📐',
        filterPlaceholder: 'Filter design docs...',
        groups: [
            {
                label: 'Core Specifications',
                match: (f) => f.category === 'root' || f.category === 'architecture',
                icon: (f) => (f.name === 'DESIGN.md' ? '🎨' : '📐'),
                boldTitle: true,
            },
            { label: 'Design Satellites', match: (f) => f.category === 'satellite', icon: () => '📄' },
        ],
    },
};

export default function PlanningDocShell({ kind }: { kind: 'plan' | 'design' }) {
    const v = VARIANTS[kind];
    const [searchParams, setSearchParams] = useSearchParams();
    const [files, setFiles] = useState<PlanningDocSummary[] | null>(null);
    const [selectedPath, setSelectedPath] = useState<string | null>(() => searchParams.get('file'));
    const contentCacheRef = useRef<Record<string, PlanningDocDetail>>({});
    const [contentCache, setContentCache] = useState<Record<string, PlanningDocDetail>>({});
    const [isListOpen, setIsListOpen] = useState(true);
    const [isTocOpen, setIsTocOpen] = useState(true);
    const [showMetadataModal, setShowMetadataModal] = useState(false);
    const [loadingFiles, setLoadingFiles] = useState(true);
    const [loadingContent, setLoadingContent] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [contentError, setContentError] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    const mainContentScrollRef = useRef<HTMLDivElement | null>(null);
    const bodyAreaRef = useRef<HTMLDivElement | null>(null);

    const loadFiles = useCallback(
        async (signal?: AbortSignal) => {
            try {
                setLoadingFiles(true);
                const data = await loadPlanningDocFiles(kind, signal);
                setFiles(data);
                setError(null);
                return data;
            } catch (err) {
                if (signal?.aborted) return null;
                setError(err instanceof Error ? err.message : String(err));
                return null;
            } finally {
                setLoadingFiles(false);
            }
        },
        [kind],
    );

    const loadContent = useCallback(
        async (path: string, signal?: AbortSignal) => {
            if (contentCacheRef.current[path]) return;
            try {
                setLoadingContent(true);
                setContentError(null);
                const detail = await loadPlanningDocContent(kind, path, signal);
                contentCacheRef.current[path] = detail;
                setContentCache((prev) => ({ ...prev, [path]: detail }));
            } catch (err) {
                if (signal?.aborted) return;
                setContentError(err instanceof Error ? err.message : String(err));
            } finally {
                setLoadingContent(false);
            }
        },
        [kind],
    );

    const fileParam = searchParams.get('file');

    useEffect(() => {
        const controller = new AbortController();
        void (async () => {
            const loadedFiles = await loadFiles(controller.signal);
            if (loadedFiles && loadedFiles.length > 0) {
                if (fileParam && loadedFiles.some((f) => f.path === fileParam)) {
                    setSelectedPath(fileParam);
                } else if (!fileParam && loadedFiles[0]?.path) {
                    setSelectedPath(loadedFiles[0].path);
                }
            }
        })();
        return () => controller.abort();
    }, [loadFiles, fileParam]);

    useEffect(() => {
        if (fileParam && fileParam !== selectedPath) setSelectedPath(fileParam);
    }, [fileParam, selectedPath]);

    useEffect(() => {
        if (!selectedPath) return;
        const controller = new AbortController();
        void loadContent(selectedPath, controller.signal);
        return () => controller.abort();
    }, [selectedPath, loadContent]);

    const handleSelectFile = (path: string) => {
        setSelectedPath(path);
        setIsTocOpen(true);
        setSearchParams({ file: path }, { replace: true });
        if (mainContentScrollRef.current) mainContentScrollRef.current.scrollTop = 0;
    };

    const handleCopyPath = () => {
        if (!selectedPath) return;
        void navigator.clipboard.writeText(selectedPath);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const activeDetail = selectedPath ? contentCache[selectedPath] : null;
    const { frontmatterRaw, frontmatter, body } = useMemo(
        () =>
            activeDetail?.content
                ? parseMarkdownFrontmatter(activeDetail.content)
                : { frontmatterRaw: null, frontmatter: null, body: '' },
        [activeDetail?.content],
    );

    const shellAttr = kind === 'plan' ? { 'data-plans-shell': '' } : { 'data-designs-shell': '' };
    const workspaceAttr = kind === 'plan' ? { 'data-plans-workspace': '' } : { 'data-designs-workspace': '' };
    const actionsAttr = kind === 'plan' ? { 'data-plans-actions': '' } : { 'data-designs-actions': '' };
    const icon = <ModuleIcon id={v.moduleId} size="lg" className="h-7 w-7 text-spur-accent" aria-hidden="true" />;

    if (error) {
        return (
            <ModuleShell className="relative h-full max-w-none overflow-hidden" {...shellAttr}>
                <ModuleHeader icon={icon} title={v.title} subtitle={v.subtitle} />
                <div className="p-4 text-sm text-error" role="alert">
                    Failed to load {kind} documents: {error}
                </div>
            </ModuleShell>
        );
    }

    if (loadingFiles && files === null) {
        return (
            <ModuleShell className="relative h-full max-w-none overflow-hidden" {...shellAttr}>
                <ModuleHeader icon={icon} title={v.title} subtitle={v.subtitle} />
                <div className="flex items-center justify-center p-8 text-spur-text-muted text-sm">
                    Loading {kind} documents…
                </div>
            </ModuleShell>
        );
    }

    return (
        <ModuleShell className="relative h-full max-w-none overflow-hidden" {...shellAttr}>
            <div
                className="flex flex-col h-full w-full max-w-full 3xl:max-w-[1200px] 4xl:max-w-[1600px] mx-auto gap-3"
                {...workspaceAttr}
            >
                <ModuleHeader
                    icon={icon}
                    title={v.title}
                    {...(v.showHeaderSubtitle ? { subtitle: v.subtitle } : {})}
                    filters={
                        <div className="flex items-center gap-1" {...actionsAttr}>
                            <Button
                                variant="ghost"
                                size="xs"
                                className="text-spur-text-muted hover:text-spur-accent"
                                onClick={() => setIsListOpen((prev) => !prev)}
                                aria-label={isListOpen ? `Collapse ${kind} file list` : `Expand ${kind} file list`}
                                aria-expanded={isListOpen}
                                aria-controls={`${kind}-files-dock`}
                                title={isListOpen ? `Collapse ${kind} file list` : `Expand ${kind} file list`}
                            >
                                {isListOpen ? '◧' : '▶'}
                            </Button>
                            {selectedPath && activeDetail?.content && (
                                <Button
                                    variant="ghost"
                                    size="xs"
                                    className="text-spur-text-muted hover:text-spur-accent"
                                    onClick={() => setIsTocOpen((prev) => !prev)}
                                    aria-label={isTocOpen ? 'Collapse table of contents' : 'Expand table of contents'}
                                    aria-expanded={isTocOpen}
                                    aria-controls={`${kind}-toc-dock`}
                                    title={isTocOpen ? 'Collapse table of contents' : 'Expand table of contents'}
                                >
                                    {isTocOpen ? '📑' : '📖'}
                                </Button>
                            )}
                            <Button
                                variant="ghost"
                                size="xs"
                                className="text-spur-text-muted hover:text-spur-accent"
                                onClick={() => {
                                    void (async () => {
                                        await loadFiles();
                                        if (selectedPath) {
                                            delete contentCacheRef.current[selectedPath];
                                            setContentCache((prev) => {
                                                const next = { ...prev };
                                                delete next[selectedPath];
                                                return next;
                                            });
                                            void loadContent(selectedPath);
                                        }
                                    })();
                                }}
                                aria-label={`Refresh ${kind} documents`}
                                title={`Refresh ${kind} documents`}
                            >
                                🔄
                            </Button>
                        </div>
                    }
                />

                <div
                    className="flex-1 min-h-0 flex items-stretch gap-3 overflow-hidden 3xl:relative 3xl:block 3xl:overflow-visible"
                    ref={bodyAreaRef}
                >
                    <div
                        id={`${kind}-files-dock`}
                        hidden={!isListOpen}
                        className={`${
                            isListOpen ? 'flex' : 'hidden'
                        } w-64 lg:w-72 shrink-0 flex-col overflow-hidden rounded-lg border border-spur-border bg-base-200 shadow-xs 3xl:absolute 3xl:right-[calc(100%_+_12px)] 3xl:top-0 3xl:bottom-0 3xl:z-20 3xl:w-72 4xl:w-80 3xl:shadow-xl`}
                        data-testid={`${kind}-files-dock`}
                    >
                        <div className="flex items-center justify-between px-3 py-2 border-b border-spur-border bg-base-300/60 shrink-0">
                            <span className="text-xs font-semibold text-spur-text flex items-center gap-1.5">
                                <span>{v.dockEmoji}</span> {v.dockTitle}
                            </span>
                            {files && files.length > 0 && (
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-spur-accent/15 text-spur-accent font-semibold">
                                    {files.length}
                                </span>
                            )}
                        </div>
                        <div className="flex-1 overflow-hidden">
                            {files && files.length > 0 ? (
                                <PlanningDocList
                                    kind={kind}
                                    placeholder={v.filterPlaceholder}
                                    emptyLabel={`No ${kind} documents found.`}
                                    groups={v.groups}
                                    files={files}
                                    selectedPath={selectedPath}
                                    onSelect={handleSelectFile}
                                />
                            ) : (
                                <div className="p-3 text-xs text-spur-text-muted italic">
                                    No {kind} documents found.
                                </div>
                            )}
                        </div>
                    </div>

                    <div
                        className="flex-1 min-w-0 h-full overflow-hidden rounded-lg border border-spur-border bg-base-100 relative 3xl:w-full 3xl:flex-none"
                        data-testid={`${kind}-workspace`}
                    >
                        <div className="w-full h-full overflow-y-auto" ref={mainContentScrollRef}>
                            {selectedPath ? (
                                <div className="flex flex-col min-h-full">
                                    <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-3 border-b border-spur-border bg-base-100/90 backdrop-blur-xs">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <span className="text-xs font-mono px-2 py-0.5 rounded bg-base-200 text-spur-text-muted border border-spur-border shrink-0">
                                                {selectedPath}
                                            </span>
                                            {activeDetail?.title && (
                                                <h2 className="text-sm font-semibold text-spur-text truncate">
                                                    {activeDetail.title}
                                                </h2>
                                            )}
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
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
                                            <Button
                                                variant="ghost"
                                                size="xs"
                                                className="text-spur-text-muted hover:text-spur-text shrink-0"
                                                onClick={handleCopyPath}
                                                aria-label="Copy file path"
                                                title="Copy file path"
                                            >
                                                {copied ? '✓ Copied' : '📋 Copy Path'}
                                            </Button>
                                        </div>
                                    </div>

                                    <div className="p-6 md:p-8 flex-1" data-testid={`${kind}-body-container`}>
                                        {loadingContent && !activeDetail ? (
                                            <div className="flex items-center justify-center py-20 text-spur-text-muted text-sm">
                                                Loading document content…
                                            </div>
                                        ) : contentError ? (
                                            <div className="p-4 text-sm text-error bg-error/10 rounded-md border border-error/20">
                                                Failed to load document: {contentError}
                                            </div>
                                        ) : activeDetail ? (
                                            <PlanningDocMarkdownBody kind={kind} source={body} />
                                        ) : null}
                                    </div>
                                </div>
                            ) : (
                                <div className="flex flex-col items-center justify-center h-full text-spur-text-muted gap-2">
                                    <span className="text-3xl" aria-hidden="true">
                                        {v.dockEmoji}
                                    </span>
                                    <span className="text-sm font-medium">Select a {kind} document to view</span>
                                </div>
                            )}
                        </div>
                    </div>

                    {selectedPath && activeDetail?.content && isTocOpen && (
                        <PlanningDocToc
                            dockId={`${kind}-toc-dock`}
                            markdown={body}
                            scrollContainerRef={mainContentScrollRef}
                            onClose={() => setIsTocOpen(false)}
                        />
                    )}
                </div>
            </div>

            <DocumentMetadataModal
                open={showMetadataModal}
                onClose={() => setShowMetadataModal(false)}
                title={activeDetail?.title}
                filePath={selectedPath}
                frontmatterRaw={frontmatterRaw}
                frontmatter={frontmatter}
            />
        </ModuleShell>
    );
}
