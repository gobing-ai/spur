import { useMemo } from 'react';
import { MDEditor } from '@/ui';
import { getFileExtension } from './file-icons';

/** Extension aliases for the language label passed to the Markdown code fence. */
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

function countSourceLines(content: string): number {
    const raw = content.split('\n');
    return content.endsWith('\n') && raw.length > 1 ? raw.length - 1 : raw.length;
}

export interface CodeBlockProps {
    /** File path used to derive the syntax-highlight language from its extension. */
    path: string;
    /** Source text (file preview or a search hit's context window / snippet). */
    content: string;
    /** First line number rendered in the gutter. Default: 1. */
    startLine?: number;
    /** Lines emphasized as matches (accent gutter number + row band). */
    matchLines?: ReadonlySet<number>;
}

/**
 * Syntax-highlighted source viewer with a real line-number gutter, shared by the
 * Files preview and search-result hits (feature A341). Reuses the Files viewer's
 * MDEditor/rehype highlighter; no extra dependency.
 */
export function CodeBlock({ path, content, startLine = 1, matchLines }: CodeBlockProps) {
    const extension = getFileExtension(path);
    const language = Object.hasOwn(languageAliases, extension) ? languageAliases[extension] : extension;
    const info = /^[a-z][a-z0-9]{0,20}$/.test(language ?? '') ? language : '';
    const lineCount = useMemo(() => countSourceLines(content), [content]);
    const lineNumbers = useMemo(
        () => Array.from({ length: lineCount }, (_, index) => startLine + index),
        [lineCount, startLine],
    );

    return (
        <div className="flex-1 min-h-0 overflow-auto bg-[#0d1117] text-[#c9d1d9]" data-testid="files-code-viewer">
            <div className="flex min-w-full w-max py-3 font-mono text-[13px] leading-6">
                <div
                    className="select-none text-[#6e7681] text-right pr-4 pl-3 shrink-0 border-r border-[#30363d] tabular-nums"
                    aria-hidden="true"
                    data-testid="files-line-numbers"
                >
                    {lineNumbers.map((lineNum) => {
                        const matched = matchLines?.has(lineNum) ?? false;
                        return (
                            <div
                                key={lineNum}
                                className={matched ? 'leading-6 text-spur-accent font-semibold' : 'leading-6'}
                                data-match={matched ? 'true' : undefined}
                            >
                                {lineNum}
                            </div>
                        );
                    })}
                </div>
                <div className="relative min-w-0 flex-1 pl-4 pr-6">
                    {matchLines && matchLines.size > 0 ? (
                        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                            {lineNumbers.map((lineNum, index) =>
                                matchLines.has(lineNum) ? (
                                    <div
                                        key={lineNum}
                                        data-testid="search-match-band"
                                        className="absolute inset-x-0 h-6 bg-spur-accent/20"
                                        style={{ top: `${index * 1.5}rem` }}
                                    />
                                ) : null,
                            )}
                        </div>
                    ) : null}
                    <div className="relative">
                        <MDEditor.Markdown
                            className="!bg-transparent"
                            wrapperElement={{ 'data-color-mode': 'dark' }}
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
                    </div>
                </div>
            </div>
        </div>
    );
}
