import { PanelRightOpen, X } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { Button } from '../../components/module-kit';

export function IntegrationDetails({
    title,
    leading,
    controls,
    inline = false,
    children,
}: {
    title: string;
    leading?: ReactNode;
    controls?: ReactNode;
    inline?: boolean;
    children: ReactNode;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const trigger = (
        <Button
            size="sm"
            variant="ghost"
            className="aspect-square px-0 shrink-0"
            aria-label={title}
            aria-haspopup="dialog"
            title={title}
            onClick={(event) => {
                event.currentTarget.focus();
                dialog.current?.showModal();
            }}
        >
            <PanelRightOpen size={18} aria-hidden="true" />
        </Button>
    );
    return (
        <>
            {inline ? (
                trigger
            ) : (
                <div
                    className={
                        leading === undefined
                            ? 'flex flex-wrap items-center justify-end gap-2'
                            : 'flex flex-wrap items-center justify-between gap-2'
                    }
                >
                    {leading === undefined ? null : <div className="min-w-0">{leading}</div>}
                    <div className="flex items-center gap-2 ml-auto">
                        {controls}
                        {trigger}
                    </div>
                </div>
            )}
            <dialog
                ref={dialog}
                aria-label={title}
                className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden bg-transparent p-0 text-base-content backdrop:bg-black/40"
            >
                <button
                    type="button"
                    className="absolute inset-0 cursor-default"
                    tabIndex={-1}
                    aria-hidden="true"
                    data-details-backdrop
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => dialog.current?.close()}
                />
                <div className="absolute inset-y-0 right-0 flex w-full flex-col border-l border-spur-border bg-spur-surface shadow-2xl sm:w-[min(80vw,56rem)]">
                    <header className="flex items-center justify-between border-b border-spur-border px-4 py-3">
                        <h2 className="text-sm font-semibold">{title}</h2>
                        <Button
                            size="sm"
                            variant="ghost"
                            className="aspect-square px-0"
                            aria-label="Close details"
                            onClick={() => dialog.current?.close()}
                        >
                            <X size={18} aria-hidden="true" />
                        </Button>
                    </header>
                    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">{children}</div>
                </div>
            </dialog>
        </>
    );
}
