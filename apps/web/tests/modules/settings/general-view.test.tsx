registerHappyDom();

import { afterAll, afterEach, expect, test } from 'bun:test';
import { cleanup, render, waitFor } from '@testing-library/react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import GeneralView from '../../../src/modules/settings/GeneralView';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

const auth = { envName: 'PROJECT_TOKEN', tokenPresent: false };
const status = {
    mcp: { enabled: true, url: 'http://localhost:3007/mcp', auth },
    a2a: { enabled: false, url: null, auth },
    gateway: { served: false },
};

afterAll(teardownHappyDom);
afterEach(() => {
    cleanup();
    resetFetchForTesting();
});

function serve(protocols: unknown, code = 200) {
    setFetchForTesting((async (request: Request) =>
        request.url.endsWith('/integrations/status')
            ? Response.json(protocols, { status: code })
            : Response.json({
                  runtime: [{ label: 'Project', value: 'demo' }],
                  dependencies: [],
                  envVars: [],
              })) as typeof fetch);
}

test('standalone Services shows four surfaces and a copyable project command', async () => {
    serve(status);
    const view = render(<GeneralView />);
    await waitFor(() => expect(view.container.querySelectorAll('[data-service-surface]').length).toBe(4));
    expect(view.container.querySelector('[data-service-surface="project-mcp"]')?.textContent).toContain(
        'spur mcp --url http://localhost:3007/mcp',
    );
    expect(view.getByRole('button', { name: 'Copy project MCP command' })).toBeTruthy();
});

test('Services shows both diagnostics and the gateway credential name', async () => {
    serve({
        ...status,
        mcp: { ...status.mcp, enabled: false, url: null },
        configDiagnostic: 'bad config.yaml',
        gateway: {
            served: true,
            rootMcpUrl: 'http://localhost:3000/mcp',
            counters: null,
            mcp: { enabled: true, auth: { envName: 'GATEWAY_TOKEN', tokenPresent: true } },
        },
    });
    const view = render(<GeneralView />);
    await waitFor(() => expect(view.container.textContent).toContain('bad config.yaml'));
    expect(view.container.textContent).toContain('server.mcp.enabled');
    expect(view.container.textContent).toContain('restart');
    expect(view.container.querySelector('[data-service-surface="gateway-mcp"]')?.textContent).toContain(
        'GATEWAY_TOKEN',
    );
});

test('protocol failure leaves runtime visible', async () => {
    serve({}, 500);
    const view = render(<GeneralView />);
    await waitFor(() => expect(view.container.textContent).toContain('Protocol status unavailable'));
    expect(view.container.textContent).toContain('demo');
});
