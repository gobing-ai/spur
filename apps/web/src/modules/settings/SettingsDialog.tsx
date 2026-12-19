import { type ReactNode, useEffect, useRef } from 'react';
import { Button, Modal } from '@/ui';

export interface SettingsDialogProps {
    title: string;
    open: boolean;
    onClose: () => void;
    children: ReactNode;
}

const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal dialog for the Settings views. Built on the `@/ui` Modal primitive; this wrapper adds the
 * modal focus trap (Tab cycling inside the dialog), Escape close and focus-return-to-trigger
 * behaviour required by A86 1628 R2.
 */
export default function SettingsDialog({ title, open, onClose, children }: SettingsDialogProps) {
    const trigger = useRef<Element | null>(null);
    const contentRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        trigger.current = document.activeElement;
        const first = contentRef.current?.querySelector<HTMLElement>(FOCUSABLE);
        (first ?? contentRef.current)?.focus();
        return () => {
            const previous = trigger.current;
            if (previous instanceof HTMLElement) previous.focus();
        };
    }, [open]);

    if (!open) return null;

    const trapTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
            return;
        }
        if (event.key !== 'Tab') return;
        const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (focusable.length === 0) return;
        const first = focusable[0] as HTMLElement;
        const last = focusable[focusable.length - 1] as HTMLElement;
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    };

    return (
        <Modal
            open
            onClose={onClose}
            data-settings-dialog={title}
            onKeyDown={trapTab}
            style={{ visibility: 'visible' }}
        >
            <div ref={contentRef} tabIndex={-1} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-spur-text">{title}</h3>
                    <Button size="xs" variant="ghost" onClick={onClose} data-dialog-close>
                        Close
                    </Button>
                </div>
                {children}
            </div>
        </Modal>
    );
}
