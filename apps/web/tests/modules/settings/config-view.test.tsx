registerHappyDom();

import { afterAll, afterEach, expect, test } from 'bun:test';
import { cleanup, render, waitFor } from '@testing-library/react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import ConfigView from '../../../src/modules/settings/ConfigView';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

afterAll(teardownHappyDom);
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});

const missing = (displayPath: string) => ({
    exists: false,
    path: displayPath,
    displayPath,
    content: '',
    sizeBytes: 0,
    updatedAt: null,
});

test('a missing global config shows the existing `spur self init` command', async () => {
    setFetchForTesting((async () =>
        Response.json({
            global: missing('~/.config/spur/config.yaml'),
            project: missing('.spur/config.yaml'),
        })) as unknown as typeof fetch);
    const view = render(<ConfigView />);
    await waitFor(() => expect(view.container.querySelector('[data-missing-file-card]')).toBeTruthy());
    const commands = [...view.container.querySelectorAll('[data-missing-file-card] code')].map((el) =>
        el.textContent?.trim(),
    );
    expect(commands).toEqual(['~/.config/spur/config.yaml', 'spur self init']);
});
