import React from 'react';

const ORIENTATION_CLASSES = {
    horizontal: 'join-horizontal',
    vertical: 'join-vertical',
} as const;

type JoinOrientation = keyof typeof ORIENTATION_CLASSES;

export interface JoinProps extends React.HTMLAttributes<HTMLDivElement> {
    /** Layout orientation. Default: horizontal. */
    orientation?: JoinOrientation;
}

export interface JoinItemProps extends React.HTMLAttributes<HTMLElement> {
    /** Render the assembled `join-item` classes onto a single child element instead of wrapping. */
    asChild?: boolean;
}

/**
 * ## Join / JoinItem
 *
 * Typed wrappers around daisyUI 5's CSS-only `join` / `join-item` classes.
 * Every grouped control in apps/web imports from `@/ui`, never writes
 * `className="join …"` or `className="join-item …"` directly.
 *
 * `Join` renders the `join` container; `JoinItem` renders a `join-item`
 * child. Follows the wrapper conventions established in `Button`.
 */
export function Join({ orientation = 'horizontal', className, children, ...rest }: JoinProps) {
    const classes = ['join', orientation && ORIENTATION_CLASSES[orientation], className].filter(Boolean).join(' ');
    return (
        <div className={classes} {...rest}>
            {children}
        </div>
    );
}

export function JoinItem({ asChild, className, children, ...rest }: JoinItemProps) {
    const classes = ['join-item', className].filter(Boolean).join(' ');

    if (asChild && React.isValidElement(children)) {
        const child = children as React.ReactElement<{ className?: string }>;
        const merged = [classes, child.props.className].filter(Boolean).join(' ');
        return React.cloneElement(child, { className: merged });
    }

    return (
        <span className={classes} {...rest}>
            {children}
        </span>
    );
}
