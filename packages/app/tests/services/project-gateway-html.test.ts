import { describe, expect, it } from 'bun:test';
import { GATEWAY_FAVICON_SVG, type GatewayIndexMcp, renderGatewayIndex } from '../../src/services/project-gateway-html';

describe('renderGatewayIndex', () => {
    it('escapes a remote host inside badge attributes (K47 R12)', () => {
        const html = renderGatewayIndex({
            port: 3000,
            projects: [
                {
                    entry: { name: 'box', path: '/srv/box', host: 'evil"onmouseover="x', port: 4000 },
                    prefix: null,
                    live: true,
                },
            ],
        });
        expect(html).not.toContain('onmouseover="x');
        expect(html).toContain('title="Host evil&#34;onmouseover=&#34;x');
    });

    it('shows the pinned port, or a dash, on a stopped card instead of the stale 0 (K47 R12)', () => {
        const html = renderGatewayIndex({
            port: 3000,
            projects: [
                { entry: { name: 'idle', path: '/srv/idle', port: 0 }, prefix: '/idle', live: false },
                {
                    entry: { name: 'pinned', path: '/srv/pinned', port: 0, preferredPort: 4321 },
                    prefix: '/pinned',
                    live: false,
                },
            ],
        });
        expect(html).not.toContain('title="Port 0');
        expect(html).toContain('title="Port not assigned"');
        expect(html).toContain('title="Port 4321 (pinned)"');
        expect(html).toContain('data-port-value>4321<');
    });

    it('renders local cards with live state and remote cards with a host:port badge', () => {
        const html = renderGatewayIndex({
            port: 3000,
            projects: [
                {
                    entry: { name: 'alpha', path: '/Users/dev/alpha', port: 3007 },
                    prefix: '/alpha',
                    live: true,
                },
                {
                    entry: { name: 'remote-box', path: '/srv/remote', host: '192.168.1.50', port: 4000 },
                    prefix: null,
                    live: true,
                },
            ],
        });

        expect(html).toContain('class="project-grid"');
        expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg">');
        expect(html).toContain('<meta name="theme-color" content="#031f3c">');
        expect(html).toContain('href="/alpha/board"');
        expect(html).not.toContain('card-footer');
        expect(html).not.toContain('Gateway route');
        expect(html).not.toContain('Open Board');
        // K47 R11: state is text, not colour alone.
        expect(html).toContain('data-state="running"');
        expect(html).toContain('<span class="status-text">Running</span>');
        expect(html).not.toContain('Starts on demand');
        expect(html).toContain('class="remote-pill">Remote</span>');
        expect(html).toContain('192.168.1.50:4000');
        expect(html).toContain('href="http://192.168.1.50:4000/board"');
        expect(html).toContain('1 local &middot; 1 remote');
        expect(html).toContain('1 local / 1 remote');
        expect(html).toContain('Loopback only');
        expect(html).toContain('/api/health');
        expect(html).toContain('id="theme-toggle"');
        expect(html).toContain('spur-theme');
        expect(html).toContain('[data-theme="light"]');
        expect(html).toContain('class="card-remove"');
        // K47 R12: badges carry the full value in the tooltip and the accessible name.
        expect(html).toContain('title="Gateway prefix /alpha" aria-label="Gateway prefix /alpha"');
        expect(html).toContain('title="Port 3007" aria-label="Port 3007"');
        expect(html).toContain('aria-label="Project path /Users/dev/alpha"');
        // K47 R13/R14: lifecycle buttons exist on the local card with action-named labels.
        expect(html).toContain('aria-label="Stop alpha"');
        expect(html).toContain('aria-label="Restart alpha"');
        expect(html).toContain('aria-label="Start alpha" title="Start project" hidden');
        expect(html).toContain('aria-label="Stop alpha" title="Stop project"><svg');
        // Remote cards get no lifecycle buttons at all.
        expect(html).not.toContain('aria-label="Start remote-box"');
        expect(html).not.toContain('aria-label="Stop remote-box"');
        expect(html).toContain('data-path="/Users/dev/alpha"');
        expect(html).toContain('data-host="192.168.1.50"');
        expect(html).toContain('id="remove-modal"');
        expect(html).toContain('/api/projects/remove');
        expect(html).not.toContain('id="project-filter"');
    });

    it('omits port 0 and port 80 on remote project cards while keeping non-80 ports', () => {
        const html = renderGatewayIndex({
            port: 3000,
            projects: [
                {
                    entry: { name: 'kk-0', path: '/srv/kk-0', host: 'spur.robinmin.net', port: 0 },
                    prefix: null,
                    live: false,
                },
                {
                    entry: { name: 'kk-80', path: '/srv/kk-80', host: 'spur80.robinmin.net', port: 80 },
                    prefix: null,
                    live: true,
                },
                {
                    entry: { name: 'kk-8080', path: '/srv/kk-8080', host: '192.168.1.50', port: 8080 },
                    prefix: null,
                    live: true,
                },
            ],
        });

        expect(html).toContain('href="http://spur.robinmin.net/board"');
        expect(html).not.toContain('spur.robinmin.net:0');
        expect(html).toContain('href="http://spur80.robinmin.net/board"');
        expect(html).not.toContain('spur80.robinmin.net:80');
        expect(html).toContain('href="http://192.168.1.50:8080/board"');
        expect(html).toContain('192.168.1.50:8080');
    });

    it('renders empty state when no projects are registered', () => {
        const html = renderGatewayIndex({
            port: 3000,
            projects: [],
        });

        expect(html).toContain('No projects registered');
        expect(html).toContain('spur projects add');
        expect(html).toContain('0 local');
    });

    it('escapes HTML in project names, paths, hosts, and edge hosts, and enables filter above 4 projects', () => {
        const projects = Array.from({ length: 5 }, (_, i) => ({
            entry: {
                name: i === 0 ? '<script>alert(1)</script>' : `proj-${i}`,
                path: `/tmp/"quoted"/${i}`,
                port: 0,
            },
            prefix: `/proj-${i}`,
            live: false,
        }));

        const html = renderGatewayIndex({
            port: 3000,
            edge: { bindHost: '0.0.0.0', allowedHosts: ['gw.example.com'] },
            projects,
        });

        expect(html).not.toContain('<script>alert(1)');
        expect(html).toContain('&#60;script&#62;alert(1)&#60;/script&#62;');
        expect(html).toContain('&#34;quoted&#34;');
        expect(html).toContain('Edge (0.0.0.0)');
        expect(html).toContain('gw.example.com');
        expect(html).toContain('id="project-filter"');
    });

    it('exports a self-contained theme-aware Spur SVG favicon', () => {
        expect(GATEWAY_FAVICON_SVG).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
        expect(GATEWAY_FAVICON_SVG).toContain('<title>Spur</title>');
        expect(GATEWAY_FAVICON_SVG).toContain('@media (prefers-color-scheme: dark)');
    });
});

// ─── 1442 R1/R2: the root page's gateway MCP and routing snapshot ────────────────────────────
describe('renderGatewayIndex — gateway MCP and routing snapshot', () => {
    const routing = {
        since: '2026-11-23T00:00:00.000Z',
        requests: 12,
        status4xx: 3,
        status5xx: 1,
        upstreamRestarts: { '/alpha': 2 },
    };
    const project = {
        entry: { name: 'alpha', path: '/Users/dev/alpha', port: 3007 },
        prefix: '/alpha',
        live: true,
    };

    it('reports MCP state, credential presence, namespaces, diagnostics and the counters', () => {
        const html = renderGatewayIndex({
            port: 3000,
            projects: [project],
            routing,
            mcp: {
                enabled: true,
                auth: { envName: 'SPUR_MCP_TOKEN', tokenPresent: true },
                namespaces: [{ name: 'alpha', prefix: '/alpha', namespace: 'alphaspace' }],
                diagnostics: [
                    {
                        name: 'one, two',
                        reason: 'namespace-collision',
                        remedy: 'give each project a distinct plugin.json name',
                    },
                    {
                        name: 'remote-box',
                        reason: 'remote-not-proxied (ADR-151)',
                        remedy: 'run the project locally',
                    },
                ],
            },
        });
        expect(html).toContain('data-gateway-mcp="on"');
        expect(html).toContain('SPUR_MCP_TOKEN');
        expect(html).toContain('set');
        expect(html).toContain('data-gateway-namespace="alpha"');
        expect(html).toContain('alphaspace');
        expect(html).toContain('data-gateway-diagnostic="namespace-collision"');
        expect(html).toContain('data-gateway-diagnostic="remote-not-proxied (ADR-151)"');
        expect(html).toContain('give each project a distinct plugin.json name');
        expect(html).toContain('data-gateway-routing="requests">12<');
        expect(html).toContain('data-gateway-routing="errors">3 / 1<');
        expect(html).toContain('/alpha: 2');
        expect(html).toContain('2026-11-23T00:00:00.000Z');
    });

    it('escapes every dynamic value and never renders a credential value', () => {
        const html = renderGatewayIndex({
            port: 3000,
            projects: [project],
            routing,
            mcp: {
                enabled: true,
                auth: { envName: 'TOKEN<script>', tokenPresent: false },
                namespaces: [{ name: '<b>evil</b>', prefix: '/evil"', namespace: null }],
                diagnostics: [{ name: '<i>x</i>', reason: 'r&d', remedy: '<script>alert(1)</script>' }],
            },
        });
        expect(html).not.toContain('<script>alert(1)</script>');
        expect(html).toContain('&#60;script&#62;');
        expect(html).toContain('&#60;b&#62;evil&#60;/b&#62;');
        expect(html).toContain('unassigned');
        expect(html).toContain('unset');
    });

    it('an MCP-off gateway shows the off state and no namespace list', () => {
        const html = renderGatewayIndex({
            port: 3000,
            projects: [project],
            routing,
            mcp: { enabled: false, auth: { envName: '', tokenPresent: false }, namespaces: [], diagnostics: [] },
        });
        expect(html).toContain('data-gateway-mcp="off"');
        expect(html).toContain('no variable configured');
        expect(html).not.toContain('data-gateway-namespaces');
        // The counters stay: "off" is not "no information".
        expect(html).toContain('data-gateway-routing="requests"');
    });

    it('an unavailable discovery keeps the cards and counters and says so', () => {
        const html = renderGatewayIndex({
            port: 3000,
            projects: [project],
            routing,
            mcp: {
                enabled: true,
                auth: { envName: 'SPUR_MCP_TOKEN', tokenPresent: true },
                namespaces: [],
                diagnostics: [],
                unavailable: true,
            },
        });
        expect(html).toContain('data-gateway-discovery="unavailable"');
        expect(html).toContain('Discovery unavailable');
        expect(html).toContain('class="project-grid"');
        expect(html).toContain('data-gateway-routing="requests"');
    });
});

// Failure modes: the icon is missing or offered with nothing behind it; a snippet is shown for an endpoint
// that answers 404; a config value breaks out of the markup; the unauthenticated policy is dropped.
describe('renderGatewayIndex — MCP client setup (task 1697)', () => {
    const render = (mcp?: Partial<GatewayIndexMcp>) =>
        renderGatewayIndex({
            port: 3070,
            projects: [],
            ...(mcp === undefined
                ? {}
                : {
                      mcp: {
                          enabled: true,
                          auth: { envName: 'SPUR_MCP_TOKEN', tokenPresent: true },
                          namespaces: [],
                          diagnostics: [],
                          ...mcp,
                      },
                  }),
        });

    it('offers every agent and transport, on the loopback URL, with one combination visible', () => {
        const html = render({});
        expect(html).toContain('id="mcp-setup-trigger"');
        expect(html).toContain('aria-label="MCP client setup"');
        expect(html.match(/data-mcp-config="/g)).toHaveLength(20);
        expect(html.match(/data-mcp-config="[^"]+" hidden/g)).toHaveLength(19);
        expect(html).toContain('http://localhost:3070/mcp');
        expect(html).toContain('spur mcp --gateway');
        expect(html).toContain('server/discover');
        expect(html).toContain('SPUR_MCP_TOKEN');
    });

    it('explains a disabled endpoint and shows no snippet', () => {
        const html = render({ enabled: false });
        expect(html).toContain('id="mcp-setup-trigger"');
        expect(html).toContain('data-mcp-setup="off"');
        expect(html).toContain('server.mcp.enabled');
        expect(html).toContain('spur projects start --gateway');
        expect(html).not.toContain('data-mcp-config=');
        expect(html).not.toContain('server/discover');
    });

    it('escapes the credential name and always renders the Authorization header', () => {
        const hostile = render({ auth: { envName: '</code><script>x', tokenPresent: false } });
        expect(hostile).not.toContain('</code><script>x');
        const unset = render({ auth: { envName: '', tokenPresent: false } });
        expect(unset).toContain('Authorization: Bearer');
    });

    it('offers no setup icon without an MCP snapshot', () => {
        expect(render()).not.toContain('id="mcp-setup-trigger"');
    });

    it('adds a one-click stdio bridge switch button on legacy HTTP panels', () => {
        const html = render({});
        expect(html).toContain('class="mcp-warn"');
        expect(html).toContain('data-switch-agent="claude"');
        expect(html).toContain('data-switch-agent="codex"');
        expect(html).toContain('data-switch-agent="pi"');
        expect(html).toContain('Switch to stdio bridge');
    });
});

describe('renderGatewayIndex — overhaul (counts, peer sections, collisions, dialogs)', () => {
    it('counts imported peer projects separately, hides local port badges, and shows unavailability reasons', () => {
        const html = renderGatewayIndex({
            port: 3070,
            peers: [{ name: 'mac.lan', available: false, consecutiveFailures: 3 }],
            projects: [
                {
                    entry: { name: 'local-app', path: '/srv/local-app', port: 3001 },
                    prefix: '/local-app',
                    live: true,
                },
                {
                    entry: { name: 'mac.lan-alpha', path: 'peer:p1:/alpha', port: 0, prefix: '/mac-lan-alpha' },
                    prefix: '/mac-lan-alpha',
                    live: false,
                    imported: true,
                    origin: 'mac.lan',
                    sourceName: 'alpha',
                    peerState: 'running',
                    unavailableReason: 'peer-unavailable',
                },
                {
                    entry: { name: 'mac.lan-beta', path: 'peer:p1:/beta', port: 0, prefix: '/mac-lan-beta' },
                    prefix: '/mac-lan-beta',
                    live: false,
                    imported: true,
                    origin: 'mac.lan',
                    sourceName: 'beta',
                    unavailableReason: 'entry-missing',
                },
                {
                    entry: { name: 'other-gamma', path: 'peer:p2:/gamma', port: 0, prefix: '/other-gamma' },
                    prefix: '/other-gamma',
                    live: false,
                    imported: true,
                    origin: 'other',
                    unavailableReason: 'alias-ambiguous',
                },
            ],
        });

        expect(html).toContain('1 local &middot; 3 peer');
        expect(html).toContain('1 local / 3 peer / 0 remote');
        expect(html).toContain('data-peer-name="mac.lan"');
        expect(html).toContain('Offline');
        expect(html).toContain('<span class="card-title">alpha</span>');
        expect(html).toContain('Imported from mac.lan');
        expect(html).not.toContain('>from mac.lan</span>');
        expect(html).not.toContain('aria-label="Remove mac.lan-alpha');
        const markup = html.slice(html.indexOf('id="workspace-root"'), html.indexOf('</main>'));
        expect(markup.match(/data-port-badge/g)).toHaveLength(1);
        expect(html).toContain('Peer mac.lan is offline — gateway retries automatically');
        expect(html).toContain('No longer listed on mac.lan (retained up to 7 days)');
        expect(html).toContain('Route prefix conflicts with another paired peer');
    });

    it('sorts running local projects ahead of stopped ones and renders prefix collision banner', () => {
        const html = renderGatewayIndex({
            port: 3070,
            collisions: [{ prefix: '/dup', names: ['dup-one', 'dup-two'] }],
            projects: [
                { entry: { name: 'stopped-first', path: '/srv/s', port: 0 }, prefix: '/stopped-first', live: false },
                {
                    entry: { name: 'running-second', path: '/srv/r', port: 3001 },
                    prefix: '/running-second',
                    live: true,
                },
                {
                    entry: { name: 'dup-one', path: '/srv/d1', port: 0 },
                    prefix: '/dup',
                    live: false,
                    collisionWith: ['dup-one', 'dup-two'],
                },
            ],
        });

        expect(html.indexOf('running-second')).toBeLessThan(html.indexOf('stopped-first'));
        expect(html).toContain('data-collision-banner');
        expect(html).toContain('Prefix collision detected');
        expect(html).toContain('dup-one');
        expect(html).toContain('dup-two');
        expect(html).toContain('has-collision');
        expect(html).toContain('data-running-summary>1 running &middot; 3 total<');
    });

    it('uses native dialogs for remove and auth, filter pills above 4 projects, and safe error parsing', () => {
        const projects = Array.from({ length: 5 }, (_, i) => ({
            entry: { name: `p-${i}`, path: `/srv/p-${i}`, port: i === 0 ? 3001 : 0 },
            prefix: `/p-${i}`,
            live: i === 0,
        }));
        const html = renderGatewayIndex({ port: 3070, projects });

        expect(html).toContain('<dialog class="modal-dialog" id="remove-modal"');
        expect(html).toContain('<dialog class="modal-dialog" id="auth-modal"');
        expect(html).toContain('/api/session');
        expect(html).toContain('id="filter-empty"');
        expect(html).toContain('id="refresh-btn"');
        expect(html).toContain('data-filter-kind="running"');
        expect(html).toContain('data-filter-kind="local"');
        expect(html).toContain('data.error.message');
        expect(html).toContain('prefers-reduced-motion: reduce');
        expect(html).toContain('Filter by name, prefix, path…');
    });
});
