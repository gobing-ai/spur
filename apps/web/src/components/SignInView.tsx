import type React from 'react';
import { useState } from 'react';
import { Button, Card, CardBody, Input } from '@/ui';
import { fetchWithTimeout, resolveApiUrl } from '../lib/rpc-client';

/**
 * Unauthenticated Board sign-in view (G93 1706 R5): one accessible form exchanging an operator
 * or `api`-scoped caller credential for the HttpOnly session cookie. The token is read from the
 * transient form data and never kept in URL, storage or React state.
 */
export default function SignInView({ onSignedIn }: { onSignedIn: () => void }) {
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const raw = data.get('token');
        const token = typeof raw === 'string' ? raw.trim() : '';
        // Clear the credential from the DOM before any await.
        form.reset();
        if (token === '') {
            setError('Enter a token to sign in.');
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const response = await fetchWithTimeout(
                new Request(`${resolveApiUrl()}/session`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify({ token }),
                }),
            );
            if (response.ok) {
                onSignedIn();
                return;
            }
            setError(
                response.status === 429
                    ? 'Too many sign-in attempts. Wait a minute and try again.'
                    : 'Sign-in failed. Check the token and try again.',
            );
        } catch {
            setError('Sign-in failed. Check the connection and try again.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <main className="min-h-screen flex items-center justify-center bg-spur-canvas text-spur-text p-6">
            <Card className="w-full max-w-md" data-testid="board-signin">
                <CardBody className="gap-4 p-6">
                    <div>
                        <h1 className="text-[22px] leading-tight font-medium">Sign in to Spur Board</h1>
                        <p className="mt-2 text-sm text-spur-text-muted">
                            Enter your Spur operator token or an <code>api</code>-scoped caller token.
                        </p>
                    </div>
                    <form onSubmit={onSubmit} className="flex flex-col gap-3" aria-label="Board sign-in">
                        <label htmlFor="board-signin-token" className="text-sm font-medium text-spur-text">
                            Access token
                        </label>
                        <Input
                            id="board-signin-token"
                            name="token"
                            type="password"
                            autoFocus
                            autoComplete="off"
                            spellCheck={false}
                            placeholder="Paste the token"
                            aria-describedby="board-signin-help board-signin-error"
                            data-testid="signin-token"
                        />
                        {error !== null && (
                            <p
                                id="board-signin-error"
                                role="alert"
                                className="text-sm text-red-400"
                                data-testid="signin-error"
                            >
                                {error}
                            </p>
                        )}
                        <Button type="submit" variant="primary" loading={busy} data-testid="signin-submit">
                            Sign in
                        </Button>
                    </form>
                    <div id="board-signin-help" className="text-xs text-spur-text-subtle space-y-1">
                        <p>
                            Where to find it: the operator token is the value of the environment variable named by{' '}
                            <code>server.auth.tokenEnv</code> on the machine running this Board. The token in{' '}
                            <code>~/.config/spur/local-token</code> works only from a browser on that machine over
                            localhost, never through a tunnel or reverse proxy.
                        </p>
                        <p>
                            Behind an access proxy such as Cloudflare Access, set{' '}
                            <code>server.gateway.boardAuthHost</code> to that hostname to skip this sign-in.
                        </p>
                        <p>
                            You can also ask the machine&apos;s operator for an <code>api</code>-scoped caller token
                            issued with <code>spur agent caller-issue --scope api</code>.
                        </p>
                    </div>
                </CardBody>
            </Card>
        </main>
    );
}
