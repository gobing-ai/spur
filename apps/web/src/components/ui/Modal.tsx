import type React from 'react';

export interface ModalProps extends React.HTMLAttributes<HTMLDivElement> {
    /** Controls visibility. When false, renders nothing. */
    open: boolean;
    /** Called when the user requests dismissal (backdrop click or Escape). */
    onClose?: () => void;
}

/**
 * ## Modal
 *
 * Typed wrapper around daisyUI 5's CSS-only `modal` classes. Every modal in
 * apps/web imports from `@/ui`, never writes `className="modal …"` directly.
 *
 * Renders the daisyUI `modal` + `modal-box` structure: an outer `modal`
 * div (the backdrop/dialog container) and an inner `modal-box` div for
 * content. Use `open` to toggle visibility and `onClose` for dismissal.
 *
 * Follows the wrapper conventions established in `Button`.
 */
export function Modal({ open: isOpen, onClose, className, children, ...rest }: ModalProps) {
    if (!isOpen) return null;

    const boxClasses = ['modal-box', className].filter(Boolean).join(' ');

    return (
        <div
            className="modal modal-open"
            role="dialog"
            aria-modal="true"
            tabIndex={-1}
            onClick={(e) => {
                // Backdrop click closes; clicks inside the box bubble with a
                // different target and are ignored (no stopPropagation needed).
                if (e.target === e.currentTarget) onClose?.();
            }}
            onKeyDown={(e) => {
                if (e.key === 'Escape') onClose?.();
            }}
            {...rest}
        >
            <div className={boxClasses}>{children}</div>
        </div>
    );
}
