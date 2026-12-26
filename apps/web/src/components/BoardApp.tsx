import type { BoardCatalog } from '@gobing-ai/spur-contracts';
import { useEffect, useState } from 'react';
import { RouterProvider } from 'react-router';
import { api, resolveApiUrl } from '../lib/rpc-client';
import { AUTH_CHECK_EVENT, AUTH_REQUIRED_EVENT, fetchWithTimeout } from '../lib/rpc-fetch';
import { composeBoardModules } from '../modules/compose';
import { BoardRegistryProvider, type BoardRegistryValue } from '../modules/RegistryProvider';
import { builtinRegistry, createRegistry } from '../modules/registry';
import { createAppRouter } from '../router';
import SignInView from './SignInView';

/**
 * Resolve the one registry the Board renders from: fetch the typed project catalog through the
 * existing bounded client, compose it with the built-in entries, and validate the result.
 *
 * Both failure directions are non-fatal: an unreachable catalog becomes a host diagnostic with
 * built-ins alone, and a composed set that fails registry validation (e.g. a claimed built-in
 * route) also falls back to built-ins — the Board stays navigable either way (R1, R3).
 */
export async function loadBoardRegistry(
    fetchCatalog: () => Promise<BoardCatalog> = () => api.board.modules(),
): Promise<BoardRegistryValue> {
    const catalog = await fetchCatalog().catch(() => null);
    const composed = await composeBoardModules(catalog, builtinRegistry.modules);
    try {
        return { registry: createRegistry([...composed.modules]), hostDiagnostics: composed.hostDiagnostics };
    } catch (error) {
        return {
            registry: builtinRegistry,
            hostDiagnostics: [
                ...composed.hostDiagnostics,
                {
                    moduleId: 'catalog',
                    category: 'catalog',
                    message: error instanceof Error ? error.message : String(error),
                },
            ],
        };
    }
}

interface BoardBoot {
    readonly value: BoardRegistryValue;
    readonly router: ReturnType<typeof createAppRouter>;
}

type AuthState = 'checking' | 'signin' | 'ready';

/**
 * Client-only root: owns all React Router routing. Rendered via `client:only="react"` so the router
 * (and `createBrowserRouter`, which needs `document`) is only built in the browser, never at build
 * time. The auth state settles first (one unauthenticated Board shows the sign-in view, G93 1706
 * R5); a 401 from any API call or stream error re-opens it. The catalog settles once signed in,
 * then exactly one combined registry and router are built per mount.
 */
export default function BoardApp() {
    const [auth, setAuth] = useState<AuthState>('checking');
    const [proxyAuthenticated, setProxyAuthenticated] = useState(false);
    const [boot, setBoot] = useState<BoardBoot | null>(null);

    useEffect(() => {
        if (auth !== 'checking') return;
        let cancelled = false;
        void (async () => {
            try {
                const response = await fetchWithTimeout(new Request(`${resolveApiUrl()}/project`));
                if (cancelled) return;
                setProxyAuthenticated(response.ok && response.headers.get('x-spur-board-auth') === 'proxy');
                setAuth(response.status === 401 ? 'signin' : 'ready');
            } catch {
                if (!cancelled) setAuth('ready');
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [auth]);

    useEffect(() => {
        const onAuthRequired = () => {
            setBoot(null);
            setAuth('signin');
        };
        const onAuthCheck = () => {
            void fetchWithTimeout(new Request(`${resolveApiUrl()}/project`)).catch(() => undefined);
        };
        window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
        window.addEventListener(AUTH_CHECK_EVENT, onAuthCheck);
        return () => {
            window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
            window.removeEventListener(AUTH_CHECK_EVENT, onAuthCheck);
        };
    }, []);

    useEffect(() => {
        if (auth !== 'ready') return;
        let alive = true;
        loadBoardRegistry().then((value) => {
            if (alive) setBoot({ value, router: createAppRouter(value.registry) });
        });
        return () => {
            alive = false;
        };
    }, [auth]);

    if (auth === 'checking') return null;
    if (auth === 'signin') return <SignInView onSignedIn={() => setAuth('checking')} />;
    if (!boot) return null;

    return (
        <BoardRegistryProvider value={{ ...boot.value, proxyAuthenticated }}>
            <RouterProvider router={boot.router} />
        </BoardRegistryProvider>
    );
}
