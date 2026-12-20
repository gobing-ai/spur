import DOMPurify, { type Config } from 'dompurify';
import { useEffect, useId, useRef, useState } from 'react';
import { MDEditor } from '@/ui';
import { withBase } from '../../lib/base-path';
import { markdownPreviewSafety } from '../../lib/markdown-safety';

/**
 * Renders a fenced ```mermaid block as an SVG diagram.
 *
 * `mermaid` is loaded lazily on first mount so the (heavy) library stays out of
 * the initial bundle and off the path of tasks whose bodies have no diagrams.
 *
 * Security note: `securityLevel: 'loose'` keeps labels readable ('strict' renders them
 * as `<foreignObject>` HTML that a bare SVG-profile sanitizer blanks). 'loose' also lets
 * diagram source carry HTML and click handlers, and this component renders task, feature
 * and design bodies — agent-written from untrusted input — not just workflow YAML. So the
 * SVG always passes through `sanitizeMermaidSvg` before injection.
 */
/**
 * The Mermaid sanitize config. Exported so the test can sanitize a browser-faithful node tree:
 * happy-dom does not implement the `foreignObject` HTML integration point, so its parser always
 * puts HTML labels in the SVG namespace and a string input cannot reach this path.
 */
export const MERMAID_SANITIZE_CONFIG: Config = {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ['foreignObject'],
    HTML_INTEGRATION_POINTS: { foreignobject: true },
};

/**
 * Strip script, event handlers and `javascript:` URLs from Mermaid output. The html profile
 * plus `foreignObject` keeps HTML labels (other diagram types still emit them) visible.
 */
export function sanitizeMermaidSvg(svg: string): string {
    // Bind to the live window: the module-level instance is inert if imported before a DOM exists.
    return DOMPurify(window).sanitize(svg, MERMAID_SANITIZE_CONFIG);
}

export function MermaidBlock({ code }: { code: string }) {
    const id = useId().replace(/:/g, '');
    const containerRef = useRef<HTMLDivElement>(null);
    const [svg, setSvg] = useState<string | null>(null);
    const [error, setError] = useState(false);
    const [theme, setTheme] = useState<'dark' | 'light'>('light');

    // Sync theme with document's data-theme attribute
    useEffect(() => {
        if (typeof document === 'undefined') return;
        const current = document.documentElement.getAttribute('data-theme');
        if (current === 'dark' || current === 'light') {
            setTheme(current);
        }
    }, []);

    useEffect(() => {
        if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return;
        const observer = new MutationObserver(() => {
            const current = document.documentElement.getAttribute('data-theme') || 'light';
            setTheme(current as 'dark' | 'light');
        });
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        let cancelled = false;
        setError(false);
        setSvg(null);
        void (async () => {
            try {
                const mermaid = (await import('mermaid')).default;
                mermaid.initialize({
                    startOnLoad: false,
                    // 'loose' = native SVG <text> elements for labels (readable).
                    // 'strict' = foreignObject HTML labels that DOMPurify strips → invisible nodes.
                    securityLevel: 'loose',
                    theme: theme === 'dark' ? 'dark' : 'default',
                    fontFamily: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
                    flowchart: { htmlLabels: false, useMaxWidth: false },
                });
                const rendered = await mermaid.render(`mermaid-${id}`, code);
                // Patch the SVG to stretch to 100% width so it fills the container.
                const svgWithFullWidth = sanitizeMermaidSvg(rendered.svg)
                    .replace(/(<svg[^>]*?)\s+width="[^"]*"/, '$1 width="100%"')
                    .replace(/(<svg[^>]*?)\s+height="[^"]*"/, '$1');
                if (!cancelled) {
                    setError(false);
                    setSvg(svgWithFullWidth);
                }
            } catch {
                if (!cancelled) setError(true);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [code, id, theme]);

    // Inject the rendered SVG via the DOM API — mermaid returns a complete SVG
    // string with no node-based render alternative. It was sanitized above.
    // Depend on `error` too so recovering from error=true remounts and injects the new SVG.
    useEffect(() => {
        if (!error && containerRef.current) {
            containerRef.current.innerHTML = svg ?? '';
        }
    }, [svg, error]);

    if (error) {
        return (
            <pre className="text-xs font-mono p-3 bg-spur-surface-2 rounded border border-spur-border overflow-x-auto">
                <code>{code}</code>
            </pre>
        );
    }
    return <div ref={containerRef} className="mermaid-diagram" data-testid="mermaid-diagram" />;
}

interface CodeProps {
    className?: string;
    children?: React.ReactNode;
}

/** Extract the language token from a `language-xxx` className, or null. */
export function languageOf(className: string | undefined): string | null {
    const match = (className ?? '').match(/language-(\w+)/);
    return match?.[1] ?? null;
}

/**
 * Recursively collect the plain text of a React node tree.
 *
 * rehype-prism-plus tokenizes fenced code into nested `<span>` elements, so a
 * code block's `children` is no longer a bare string. Mermaid needs the raw
 * un-highlighted source, so we walk the tree and concatenate its text leaves.
 */
export function nodeText(node: React.ReactNode): string {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(nodeText).join('');
    if (typeof node === 'object' && 'props' in node) {
        return nodeText((node as { props: { children?: React.ReactNode } }).props.children);
    }
    return '';
}

/**
 * Detail-body markdown renderer.
 *
 * The body renders in the normal (light) theme — `data-color-mode="light"` pins it
 * there regardless of the OS `prefers-color-scheme`. Only fenced code blocks get a
 * dark treatment, applied via scoped CSS in global.css (dark `pre` background + the
 * dark prettylights syntax palette). Syntax highlighting itself comes from
 * react-markdown-preview's bundled `rehype-prism-plus`. The only custom wiring is the
 * `code` component override that diverts ```mermaid fences to {@link MermaidBlock};
 * every other language renders through the default highlighter.
 */
/**
 * Renders a fenced code block, diverting ```mermaid to {@link MermaidBlock}.
 * Extracted from the default export for direct testing without MDEditor.Markdown.
 */
export function renderCodeBlock({ className, children, ...props }: CodeProps) {
    if (languageOf(className) === 'mermaid') {
        return <MermaidBlock code={nodeText(children).trim()} />;
    }
    return (
        <code className={className} {...props}>
            {children}
        </code>
    );
}

export interface MarkdownBodyProps {
    source: string;
    className?: string;
    style?: React.CSSProperties;
}

/**
 * Anchor override: a Markdown link to a root-relative Board path (`/board/tasks/123`) must resolve
 * under the active base path, or it escapes to the origin root behind the gateway. External,
 * protocol-relative and fragment links pass through untouched.
 */
export function renderAnchor({ href, children, ...props }: React.ComponentProps<'a'>) {
    return (
        <a {...props} href={href === undefined ? undefined : withBase(href)}>
            {children}
        </a>
    );
}

export default function MarkdownBody({ source, className, style }: MarkdownBodyProps) {
    return (
        <MDEditor.Markdown
            source={source}
            className={className}
            style={style}
            wrapperElement={{ 'data-color-mode': 'light' }}
            {...markdownPreviewSafety}
            components={{
                code: renderCodeBlock,
                a: renderAnchor,
            }}
        />
    );
}
