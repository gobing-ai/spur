import { MDEditor } from '@/ui';
import { stripFrontmatter } from '../../lib/frontmatter';
import { markdownPreviewSafety } from '../../lib/markdown-safety';
import { nodeText, renderCodeBlock } from '../../modules/task-kanban/MarkdownBody';
import { cleanHeadingText, createSlugTracker } from './PlanningDocToc';

export interface PlanningDocMarkdownBodyProps {
    kind: 'plan' | 'design';
    source: string;
    className?: string;
}

export default function PlanningDocMarkdownBody({ kind, source, className }: PlanningDocMarkdownBodyProps) {
    const cleanSource = stripFrontmatter(source);
    const tracker = createSlugTracker();

    const createHeading = (level: number) => {
        const Tag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
        return ({ children, ...props }: React.HTMLAttributes<HTMLHeadingElement>) => {
            const id = tracker.nextId(cleanHeadingText(nodeText(children).trim()));
            return (
                <Tag id={id} className="scroll-mt-6 group" {...props}>
                    {children}
                </Tag>
            );
        };
    };

    const components = {
        code: renderCodeBlock,
        h1: createHeading(1),
        h2: createHeading(2),
        h3: createHeading(3),
        h4: createHeading(4),
        h5: createHeading(5),
        h6: createHeading(6),
    };

    return (
        <div className={`${kind}-markdown-container ${className ?? ''}`} data-testid={`${kind}-markdown-body`}>
            <MDEditor.Markdown
                source={cleanSource}
                wrapperElement={{ 'data-color-mode': 'light' }}
                {...markdownPreviewSafety}
                components={components}
            />
        </div>
    );
}
