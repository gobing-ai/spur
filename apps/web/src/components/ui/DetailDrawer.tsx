import { X } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { Button } from './Button';

/** Props for the shared right-side slide-over detail drawer. */
export interface DetailDrawerProps {
    ariaLabel: string;
    testId: string;
    closeTestId: string;
    headerLeft: ReactNode;
    headerActions?: ReactNode;
    /** Optional Tailwind max-width class for the drawer panel. Defaults to `max-w-xl`. */
    widthClass?: string;
    onClose: () => void;
    children: ReactNode;
}

/** Right-side overlay drawer with Escape dismissal, backdrop click close, and scrollable body. */
export function DetailDrawer({
    ariaLabel,
    testId,
    closeTestId,
    headerLeft,
    headerActions,
    widthClass = 'max-w-xl',
    onClose,
    children,
}: DetailDrawerProps) {
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    return (
        <div
            className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
            onClick={onClose}
            onKeyDown={(e) => {
                if (e.key === 'Escape') onClose();
            }}
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel}
            data-testid={testId}
        >
            <div
                className={`w-full ${widthClass} h-full bg-base-100 border-l border-base-content/10 shadow-2xl flex flex-col overflow-hidden`}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
                role="document"
            >
                <div className="px-5 py-4 border-b border-base-content/10 flex items-center justify-between gap-3 bg-base-200/50 shrink-0">
                    <div className="flex items-center gap-2 min-w-0 flex-1">{headerLeft}</div>
                    <div className="flex items-center gap-2 shrink-0">
                        {headerActions}
                        <Button
                            variant="ghost"
                            size="xs"
                            onClick={onClose}
                            aria-label="Close drawer"
                            data-testid={closeTestId}
                        >
                            <X className="size-4" aria-hidden="true" />
                        </Button>
                    </div>
                </div>
                <div className="p-5 flex-1 overflow-y-auto space-y-5">{children}</div>
            </div>
        </div>
    );
}
