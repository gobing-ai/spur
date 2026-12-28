import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import SignInView from '../../src/components/SignInView';
import { resetFetchForTesting, setFetchForTesting } from '../../src/lib/rpc-fetch';
import { registerHappyDom, teardownHappyDom } from '../happy-dom';

registerHappyDom();
afterAll(teardownHappyDom);
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});

describe('Board sign-in view (G93 1706 R5)', () => {
    test('is keyboard accessible, states where the credential lives, and never stores the token', async () => {
        const requests: Request[] = [];
        setFetchForTesting((async (input: RequestInfo | URL) => {
            requests.push(input as Request);
            return new Response(null, { status: 204 });
        }) as unknown as typeof fetch);
        let signedIn = 0;
        const view = render(<SignInView onSignedIn={() => (signedIn += 1)} />);

        const input = view.getByTestId('signin-token') as HTMLInputElement;
        expect(input.type).toBe('password');
        expect(input.name).toBe('token');
        expect(input.labels?.[0]?.textContent).toContain('Access token');
        const help = view.getByText(/server\.auth\.tokenEnv/);
        expect(help.textContent).toContain('server.auth.tokenEnv');
        const localHelp = view.getByText(/~\/\.config\/spur\/local-token/);
        expect(localHelp.closest('p')?.textContent).toContain('never through a tunnel or reverse proxy');
        expect(view.getByText(/server\.gateway\.boardAuthHost/)).toBeTruthy();
        expect(view.getByText(/caller-issue --scope api/)).toBeTruthy();

        // Keyboard submit path: Enter on the form's submit event runs the same handler.
        const secret = 'operator-secret-value';
        fireEvent.change(input, { target: { value: secret } });
        fireEvent.submit(view.container.querySelector('form') as HTMLFormElement);

        await waitFor(() => expect(signedIn).toBe(1));
        expect(requests).toHaveLength(1);
        expect(requests[0]?.method).toBe('POST');
        expect(requests[0]?.url).toEndWith('/api/session');
        expect(await requests[0]?.clone().json()).toEqual({ token: secret });
        expect(requests[0]?.url).not.toContain(secret);
        // The credential is cleared from the DOM and never persisted anywhere client-readable.
        expect(input.value).toBe('');
        expect(localStorage.length).toBe(0);
        expect(sessionStorage.length).toBe(0);
        expect(window.location.href).not.toContain(secret);
    });

    test('failed sign-in shows a generic error and clears the field', async () => {
        setFetchForTesting((async () =>
            Response.json(
                { error: { code: 'UNAUTHENTICATED', message: 'sign-in failed' } },
                { status: 401 },
            )) as unknown as typeof fetch);
        let signedIn = 0;
        const view = render(<SignInView onSignedIn={() => (signedIn += 1)} />);
        const input = view.getByTestId('signin-token') as HTMLInputElement;
        fireEvent.change(input, { target: { value: 'wrong-secret' } });
        fireEvent.submit(view.container.querySelector('form') as HTMLFormElement);

        const alert = await view.findByTestId('signin-error');
        expect(alert.textContent).toBe('Sign-in failed. Check the token and try again.');
        expect(alert.textContent).not.toContain('wrong-secret');
        expect(input.value).toBe('');
        expect(signedIn).toBe(0);
    });
});
