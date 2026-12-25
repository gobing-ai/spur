import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import ProjectSwitcher, {
    projectDisplayName,
    projectEndpointLabel,
    projectIdentity,
} from '@/components/ProjectSwitcher';
import { resetFetchForTesting, setFetchForTesting } from '../../src/lib/rpc-client';
import { registerHappyDom, teardownHappyDom } from '../happy-dom';

/**
 * G93 task 1709 R3: the Board project switcher renders imported peer projects as
 * `<peer name>-<prefix>` with their origin and availability, using the existing read model.
 */

registerHappyDom();
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});
afterAll(teardownHappyDom);

const importedRow = {
    name: 'beta-peer-alpha',
    path: 'peer:PEER:/alpha',
    host: 'localhost',
    port: 0,
    running: true,
    current: false,
    prefix: '/beta-peer-alpha',
    url: '/beta-peer-alpha/board',
    imported: true,
    origin: 'beta-peer',
    available: true,
};

describe('ProjectSwitcher imported peer projects (G93 1709 R3)', () => {
    it('keeps the alias display and origin label helpers deterministic', () => {
        expect(projectDisplayName({ name: 'beta-peer-alpha', host: 'localhost' })).toBe('beta-peer-alpha');
        expect(projectEndpointLabel({ prefix: '/beta-peer-alpha', port: 0 })).toBe('/beta-peer-alpha');
        expect(projectIdentity({ path: 'peer:PEER:/alpha', host: 'localhost' })).toBe('localhost|peer:PEER:/alpha');
    });

    it('renders the imported alias with its origin and marks an unavailable import', async () => {
        const mockFetch: typeof fetch = Object.assign(
            async () =>
                new Response(
                    JSON.stringify({
                        projects: [
                            importedRow,
                            {
                                ...importedRow,
                                name: 'beta-peer-beta',
                                path: 'peer:PEER:/beta',
                                prefix: '/beta-peer-beta',
                                url: '/beta-peer-beta/board',
                                available: false,
                                unavailableReason: 'entry-missing',
                            },
                        ],
                    }),
                    { status: 200, headers: { 'content-type': 'application/json' } },
                ),
            { preconnect: () => {} },
        );
        setFetchForTesting(mockFetch);
        const view = render(createElement(ProjectSwitcher, { currentName: 'local-project' }));
        fireEvent.click(view.getByTestId('project-switcher-trigger'));
        await waitFor(() => {
            expect(view.getByTestId('project-item-beta-peer-alpha')).toBeDefined();
        });
        expect(view.getByTestId('project-item-beta-peer-alpha').textContent).toContain('beta-peer-alpha');
        expect(view.getByTestId('project-origin-beta-peer-alpha').textContent).toContain('from beta-peer');
        expect(view.getByTestId('project-item-beta-peer-beta').textContent).toContain('beta-peer-beta');
        expect(view.getByTestId('project-origin-beta-peer-beta').textContent).toContain('from beta-peer');
        expect(view.getByTestId('project-origin-beta-peer-beta').textContent).toContain('unavailable');
    });
});
