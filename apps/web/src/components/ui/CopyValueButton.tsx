import { useState } from 'react';

/** Props for the compact clipboard copy icon button. */
export interface CopyValueButtonProps {
    value: string;
    label: string;
}

/** Compact clipboard copy button with transient copied/failed status feedback. */
export function CopyValueButton({ value, label }: CopyValueButtonProps) {
    const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

    const handleCopy = async (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        try {
            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(value);
                setStatus('copied');
                setTimeout(() => setStatus('idle'), 1500);
            } else {
                setStatus('failed');
                setTimeout(() => setStatus('idle'), 2000);
            }
        } catch {
            setStatus('failed');
            setTimeout(() => setStatus('idle'), 2000);
        }
    };

    if (!value || value === '-' || value === 'unavailable') return null;

    return (
        <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center justify-center p-0.5 rounded text-base-content/40 hover:text-base-content hover:bg-base-content/10 transition-colors cursor-pointer shrink-0 text-[10px] focus:outline-none focus:ring-1 focus:ring-primary/40"
            title={status === 'copied' ? 'Copied' : status === 'failed' ? 'Copy failed' : `Copy ${label}`}
            aria-label={
                status === 'copied' ? `Copied ${label}` : status === 'failed' ? `Copy ${label} failed` : `Copy ${label}`
            }
        >
            <span aria-hidden="true">{status === 'copied' ? '✓' : status === 'failed' ? '!' : '📋'}</span>
            <span className="sr-only" aria-live="polite">
                {status === 'copied' ? `${label} copied` : status === 'failed' ? `${label} copy failed` : ''}
            </span>
        </button>
    );
}
