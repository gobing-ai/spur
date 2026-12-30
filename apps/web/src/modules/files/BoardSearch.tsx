import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { SearchDialog } from './SearchDialog';

const SearchContext = createContext<{
    open: boolean;
    show: () => void;
    selected: string | null;
    setSelected: (path: string) => void;
} | null>(null);

export function useBoardSearch() {
    return useContext(SearchContext);
}

export function BoardSearch({ children, enabled = true }: { children?: ReactNode; enabled?: boolean }) {
    const navigate = useNavigate();
    const location = useLocation();
    const [open, setOpen] = useState(false);
    const [selected, setSelected] = useState<string | null>(null);

    // Task and feature links navigate directly from search results.
    useLayoutEffect(() => {
        setOpen(false);
        if (location.pathname !== '/board/files') setSelected(null);
    }, [location]);

    useEffect(() => {
        if (!enabled || open) return;
        function shortcut(event: KeyboardEvent) {
            if (
                event.defaultPrevented ||
                event.isComposing ||
                event.repeat ||
                event.altKey ||
                event.shiftKey ||
                event.ctrlKey === event.metaKey ||
                event.key.toLowerCase() !== 'k'
            )
                return;
            const target = event.target;
            if (
                target instanceof HTMLElement &&
                (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'))
            )
                return;
            if (document.querySelector('dialog[open], [aria-modal="true"], [role="dialog"]')) return;
            event.preventDefault();
            setOpen(true);
        }
        window.addEventListener('keydown', shortcut);
        return () => window.removeEventListener('keydown', shortcut);
    }, [enabled, open]);

    return (
        <SearchContext.Provider value={enabled ? { open, show: () => setOpen(true), selected, setSelected } : null}>
            {children}
            <SearchDialog
                open={enabled && open}
                onClose={() => setOpen(false)}
                onSelect={(path) => {
                    setSelected(path);
                    setOpen(false);
                    if (location.pathname !== '/board/files') navigate('/board/files');
                }}
            />
        </SearchContext.Provider>
    );
}
