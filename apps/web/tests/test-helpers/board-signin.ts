import type { BrowserSession } from './cdp';

/**
 * Complete the Board sign-in view (G93 1706) for a browser proof whose fixture configures an
 * operator credential: enter the token in the focused field, submit, and wait for the shell.
 */
export async function signInBoard(
    browser: BrowserSession,
    page: string,
    token: string,
    label = 'Board',
): Promise<void> {
    await browser.waitFor('Boolean(document.querySelector("[data-testid=board-signin]"))', {
        sessionId: page,
        label: `${label} sign-in view`,
    });
    await browser.evaluate('document.getElementById("board-signin-token")?.focus(); true', { sessionId: page });
    await browser.send('Input.insertText', { text: token }, page);
    await browser.waitFor('document.getElementById("board-signin-token")?.value.length > 0', {
        sessionId: page,
        label: `${label} token entered`,
    });
    await browser.click('[data-testid="signin-submit"]', page);
    await browser.waitFor(
        'Boolean(document.querySelector("[data-testid=sidebar-collapse], [data-testid=sidebar-expand]"))',
        { sessionId: page, label: `${label} signed-in shell` },
    );
}
