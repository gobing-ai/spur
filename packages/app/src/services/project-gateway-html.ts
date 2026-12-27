import { formatRemoteAuthority, type ProjectEntry, resolveRemoteBoardUrl } from '@gobing-ai/spur-config/loader';
import {
    GATEWAY_MCP_COMMAND,
    MCP_CLIENT_AGENTS,
    MCP_CLIENT_TRANSPORTS,
    type McpClientTarget,
    mcpDiscoverProbe,
    renderMcpClientConfig,
} from './mcp-client-config';
import type { ImportedUnavailableReason } from './peer-imports';
import type { GatewayEdgeOptions } from './project-gateway';

/** Escape one HTML text/attribute value — project names and paths come from the local registry. */
export function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/**
 * Self-contained Spur favicon SVG matching `apps/web/public/favicon.svg`, served at `/favicon.svg`
 * on the gateway root with zero filesystem or external asset dependencies.
 */
export const GATEWAY_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="2230 1030 5200 5200">
    <title>Spur</title>
    <style>
        .spur-chevron { fill: #031f3c; }
        .spur-circuit { fill: #3cbce6; }
        @media (prefers-color-scheme: dark) {
            .spur-chevron { fill: #f8fafc; }
            .spur-circuit { fill: #38bdf8; }
        }
    </style>
    <g class="spur-chevron">
        <path d="M4063 5863 c-293-2-533-6-533-9 0-3 93-107 208-231 114-125 261-285 326-357 66-72 192-210 281-306 373-404 773-838 819-887 l48-53 194 0 194 0 0 168 c0 155 2 170 20 187 12 11 28 15 43 12 13-4 134-125 282-283 143-153 299-319 348-371 50-53 87-102 87-113 0-24-50-81-380-427-336-354-336-353-349-353-6 0-20 9-31 20-18 18-20 33-20 185 l0 165-198 0-198 0-159-167 c-87-93-312-327-499-522-188-194-379-394-426-444 l-85-91 0-87 c0-82-2-89-31-125-45-57-77-76-131-81-118-12-223 106-194 215 28 103 142 180 227 152 29-10 37-9 57 7 27 21 666 676 991 1016 l228 237 237 0 238 0 24-26 c21-23 24-36 27-125 3-67 8-99 16-99 6 0 79 69 161 153 238 241 305 314 305 331 0 15-69 16-790 16-580 0-790-3-790-11 0-16-405-438-1542-1607-291-299-526-547-523-553 4-5 467-9 1228-9 l1222 1 510 520 c828 844 1265 1292 1461 1497 166 173 183 194 172 211-7 10-258 274-558 586-608 634-753 785-1250 1304 l-345 361-195-3 c-107-1-435-3-727-4z"/>
        <path d="M2520 5853 c0-3 28-36 63-72 184-195 771-807 1197-1250 267-277 549-572 628-655 79-83 157-163 175-178 l31-28 788 0 c722 0 788 1 788 16 0 30-443 494-471 494-15 0-18-13-21-111-3-107-4-112-31-135-28-24-30-24-247-24 l-218 0-32 27 c-30 25-203 210-704 752-110 119-258 279-331 356-72 77-184 199-249 270-65 72-204 223-310 337 l-191 207-432 1 c-238 0-433-3-433-7z"/>
    </g>
    <g class="spur-circuit">
        <path d="M3386 5838 c11-13 106-115 210-228 104-113 236-257 294-320 57-63 164-178 236-255 72-77 220-237 330-356 501-542 674-727 704-752 l32-27 228 0 c227 0 229 0 257 24 27 23 28 28 31 135 2 61 7 111 11 111 14 0 461-470 461-484 0-3-353-6-785-6 l-785 0 0-60 0-60 785 0 c725 0 785-1 777-16-5-9-108-118-228-242 l-219-226-5 101 c-4 90-8 104-29 127 l-24 26-248 0-247 0-208-217 c-114-120-296-308-404-418-107-110-291-298-408-417-206-211-213-217-240-207-63 25-165-18-212-89-69-104-38-227 73-284 31-16 54-19 99-16 64 5 93 21 142 82 29 36 31 43 31 125 l0 87 85 91 c47 50 238 250 426 444 187 195 412 429 499 522 l159 167 188 0 188 0 0-165 c0-152 2-167 20-185 30-30 58-24 104 22 118 122 559 588 614 648 85 96 84 107-16 213-42 45-180 193-306 327-307 329-318 340-354 340-56 0-62-19-62-203 l0-167-184 0-184 0-48 53 c-43 46-236 256-819 887-89 96-213 231-276 300-63 69-210 230-327 358 l-213 232-86 0-86 0 19-22z"/>
    </g>
</svg>`;

/** Compact inline Spur emblem for the header brand mark (inherits white fill inside the badge). */
const BRAND_MARK_SVG = `<svg width="16" height="16" viewBox="2230 1030 5200 5200" fill="none" aria-hidden="true">
    <path fill="#ffffff" d="M4063 5863 c-293-2-533-6-533-9 0-3 93-107 208-231 114-125 261-285 326-357 66-72 192-210 281-306 373-404 773-838 819-887 l48-53 194 0 194 0 0 168 c0 155 2 170 20 187 12 11 28 15 43 12 13-4 134-125 282-283 143-153 299-319 348-371 50-53 87-102 87-113 0-24-50-81-380-427-336-354-336-353-349-353-6 0-20 9-31 20-18 18-20 33-20 185 l0 165-198 0-198 0-159-167 c-87-93-312-327-499-522-188-194-379-394-426-444 l-85-91 0-87 c0-82-2-89-31-125-45-57-77-76-131-81-118-12-223 106-194 215 28 103 142 180 227 152 29-10 37-9 57 7 27 21 666 676 991 1016 l228 237 237 0 238 0 24-26 c21-23 24-36 27-125 3-67 8-99 16-99 6 0 79 69 161 153 238 241 305 314 305 331 0 15-69 16-790 16-580 0-790-3-790-11 0-16-405-438-1542-1607-291-299-526-547-523-553 4-5 467-9 1228-9 l1222 1 510 520 c828 844 1265 1292 1461 1497 166 173 183 194 172 211-7 10-258 274-558 586-608 634-753 785-1250 1304 l-345 361-195-3 c-107-1-435-3-727-4z"/>
    <path fill="#a5f3fc" d="M2520 5853 c0-3 28-36 63-72 184-195 771-807 1197-1250 267-277 549-572 628-655 79-83 157-163 175-178 l31-28 788 0 c722 0 788 1 788 16 0 30-443 494-471 494-15 0-18-13-21-111-3-107-4-112-31-135-28-24-30-24-247-24 l-218 0-32 27 c-30 25-203 210-704 752-110 119-258 279-331 356-72 77-184 199-249 270-65 72-204 223-310 337 l-191 207-432 1 c-238 0-433-3-433-7z"/>
</svg>`;

/** One registry row rendered into the gateway landing page's project list. */
export interface GatewayIndexProject {
    entry: ProjectEntry;
    /** Gateway path prefix (`/slug`) for local projects; `null` for remote projects. */
    prefix: string | null;
    /**
     * Loopback liveness for a local entry, registry state for a remote one (K47 R11). A nonzero
     * registry port is not liveness: a serve that died without deregistering still records one.
     */
    live: boolean;
    /** G93 1709: imported peer project (navigates by alias; no local lifecycle controls). */
    imported?: boolean;
    /** G93 1709: paired peer name the imported project originates from. */
    origin?: string;
    /** Original project name on the paired peer (displayed cleanly when present). */
    sourceName?: string;
    /** Last reported runtime state on the paired peer (e.g. `running` / `stopped`). */
    peerState?: string;
    /** Why an imported peer project is currently unavailable. */
    unavailableReason?: ImportedUnavailableReason;
    /** ISO timestamp when an imported peer project was omitted from a good peer snapshot. */
    missingSince?: string;
    /** Names of local entries colliding on this prefix, when a derived prefix collision exists. */
    collisionWith?: string[];
}

/** One local project's gateway-root MCP namespace; `null` means the project claims none (1442 R1). */
export interface GatewayIndexNamespace {
    name: string;
    prefix: string;
    namespace: string | null;
}

/** One display-safe discovery diagnostic: the reason and remedy, never internal exception text. */
export interface GatewayIndexDiagnostic {
    name: string;
    reason: string;
    remedy: string;
}

/** The gateway-root MCP block the root page reports, sampled at render time. */
export interface GatewayIndexMcp {
    enabled: boolean;
    /** The credential variable NAME and whether it resolved — never the value. */
    auth: { envName: string; tokenPresent: boolean };
    namespaces: GatewayIndexNamespace[];
    diagnostics: GatewayIndexDiagnostic[];
    /** The discovery resolver failed: the page says so and keeps everything else usable. */
    unavailable?: boolean;
}

/** The since-creation routing snapshot `/api/health` and the root page share (1385, 1442). */
export interface GatewayIndexRouting {
    since: string;
    requests: number;
    status4xx: number;
    status5xx: number;
    upstreamRestarts: Record<string, number>;
}

/** Non-sensitive sync summary for one paired peer machine. */
export interface GatewayIndexPeerSummary {
    name: string;
    available: boolean;
    lastSuccessAt?: string;
    lastAttemptAt?: string;
    consecutiveFailures: number;
}

/** One derived prefix collision blocking routing until disambiguated. */
export interface GatewayIndexCollision {
    prefix: string;
    names: string[];
}

/** Template inputs for the gateway landing page render. */
export interface GatewayIndexInput {
    port: number;
    edge?: GatewayEdgeOptions;
    projects: GatewayIndexProject[];
    /** Omitted by callers that render the page without a gateway MCP snapshot. */
    mcp?: GatewayIndexMcp;
    routing?: GatewayIndexRouting;
    /** Paired-peer sync summaries used to label peer workspace group headers. */
    peers?: GatewayIndexPeerSummary[];
    /** Derived prefix collisions surfaced before a request hits a 409 dead-end. */
    collisions?: GatewayIndexCollision[];
}

/** Clients whose MCP revision predates 2026-07-28; direct HTTP is refused by the gateway. */
const LEGACY_HTTP_AGENTS = new Set(['claude', 'codex', 'pi']);

/** Small inline Lucide-compatible SVG icon helper. */
function iconSvg(paths: string, size = 12): string {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

const ICONS = {
    port: iconSvg('<path d="M4 9h16v6H4z"></path><path d="M8 9V5"></path><path d="M16 9V5"></path>'),
    prefix: iconSvg('<path d="M9 5l7 7-7 7"></path>'),
    path: iconSvg('<path d="M3 7h6l2 2h10v10H3z"></path>'),
    start: iconSvg('<path d="M7 4l13 8-13 8z"></path>', 13),
    stop: iconSvg('<rect x="6" y="6" width="12" height="12" rx="1"></rect>', 13),
    restart: iconSvg('<path d="M4 12a8 8 0 1 0 3-6.2"></path><path d="M4 4v5h5"></path>', 13),
    trash: iconSvg(
        '<path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>',
        14,
    ),
    refresh: iconSvg(
        '<path d="M3 12a9 9 0 0 1 15.3-6.4L21 8"></path><path d="M21 3v5h-5"></path><path d="M21 12a9 9 0 0 1-15.3 6.4L3 16"></path><path d="M3 21v-5h5"></path>',
        14,
    ),
    search: iconSvg('<circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path>', 14),
    alert: iconSvg(
        '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"></path><path d="M12 9v4"></path><path d="M12 17h.01"></path>',
        14,
    ),
    plug: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2v6"></path><path d="M15 2v6"></path><path d="M6 8h12v4a6 6 0 0 1-12 0Z"></path><path d="M12 18v4"></path></svg>`,
};

/** The MCP rows of the system-info popover: state, credential presence, namespaces, diagnostics. */
function mcpInfoRows(mcp: GatewayIndexMcp): string {
    const state = mcp.enabled ? 'Enabled' : 'Off';
    const credential =
        mcp.auth.envName === ''
            ? 'no variable configured'
            : `${mcp.auth.envName} ${mcp.auth.tokenPresent ? 'set' : 'unset'}`;
    const rows = [
        `<div class="sys-row"><dt>Gateway MCP</dt><dd data-gateway-mcp="${mcp.enabled ? 'on' : 'off'}">${state} &middot; ${escapeHtml(credential)}</dd></div>`,
    ];
    if (!mcp.enabled) return rows.join('');
    if (mcp.unavailable === true) {
        rows.push(
            '<div class="sys-row sys-row-stack"><dt>Discovery</dt><dd data-gateway-discovery="unavailable">Discovery unavailable — namespace assignments and diagnostics could not be read</dd></div>',
        );
        return rows.join('');
    }
    const namespaces =
        mcp.namespaces.length === 0
            ? '<li data-gateway-namespace-empty>No local project claims a gateway MCP namespace.</li>'
            : mcp.namespaces
                  .map(
                      (entry) =>
                          `<li data-gateway-namespace="${escapeHtml(entry.name)}"><code>${escapeHtml(entry.prefix)}</code> &middot; ${escapeHtml(entry.name)} &middot; ${entry.namespace === null ? 'unassigned' : `<code>${escapeHtml(entry.namespace)}</code>`}</li>`,
                  )
                  .join('');
    const diagnostics =
        mcp.diagnostics.length === 0
            ? '<li data-gateway-diagnostic-empty>No discovery diagnostics.</li>'
            : mcp.diagnostics
                  .map(
                      (entry) =>
                          `<li data-gateway-diagnostic="${escapeHtml(entry.reason)}"><strong>${escapeHtml(entry.name)}</strong> &middot; ${escapeHtml(entry.reason)}<br>${escapeHtml(entry.remedy)}</li>`,
                  )
                  .join('');
    rows.push(
        `<div class="sys-row sys-row-stack"><dt>Namespaces</dt><dd><ul class="sys-list" data-gateway-namespaces>${namespaces}</ul></dd></div>`,
        `<div class="sys-row sys-row-stack"><dt>Discovery</dt><dd><ul class="sys-list" data-gateway-diagnostics>${diagnostics}</ul></dd></div>`,
    );
    return rows.join('');
}

/** One labelled, copyable block; the page script swaps the loopback origin inside `data-mcp-code`. */
function copyBlock(label: string, code: string): string {
    return `<div class="mcp-block"><div class="mcp-block-head"><span>${escapeHtml(label)}</span><button type="button" class="btn-secondary mcp-copy" aria-label="Copy ${escapeHtml(label)}">Copy</button></div><pre tabindex="0" aria-label="${escapeHtml(label)}"><code data-mcp-code>${escapeHtml(code)}</code></pre></div>`;
}

/**
 * The MCP client setup dialog. Every agent and transport is rendered here and the page script only
 * switches which one is visible, so there is one renderer and it is the tested one.
 */
function mcpSetupDialog(mcp: GatewayIndexMcp, port: number): string {
    const frame = (state: 'on' | 'off', body: string): string =>
        `<dialog class="mcp-dialog" id="mcp-setup" aria-labelledby="mcp-setup-title" data-mcp-setup="${state}">
    <div class="mcp-dialog-body">
        <div class="mcp-dialog-head">
            <h2 id="mcp-setup-title">MCP client setup</h2>
            <button type="button" class="btn-secondary" id="mcp-setup-close">Close</button>
        </div>
        ${body}
    </div>
</dialog>`;
    if (!mcp.enabled)
        return frame(
            'off',
            `<p>The gateway MCP endpoint is off, so there is nothing for a client to connect to.</p>
        <p>Set <code>server.mcp.enabled: true</code> in the config the gateway reads, stop the running gateway, then start it with <code>spur projects start --gateway</code>.</p>`,
        );
    const target: McpClientTarget = { url: `http://localhost:${port}/mcp`, auth: mcp.auth };
    const views = MCP_CLIENT_AGENTS.flatMap((agent) =>
        MCP_CLIENT_TRANSPORTS.map((transport) => ({
            transport,
            view: renderMcpClientConfig(target, agent, transport),
        })),
    );
    const agentOptions = MCP_CLIENT_AGENTS.map(
        (agent) =>
            `<option value="${agent}">${escapeHtml(renderMcpClientConfig(target, agent, 'http').label)}</option>`,
    ).join('');
    const panels = views
        .map(({ transport, view }, index) => {
            const legacyHttp = transport === 'http' && LEGACY_HTTP_AGENTS.has(view.agent);
            const noteHtml = legacyHttp
                ? `<div class="mcp-warn"><p>${escapeHtml(view.transportNote)}</p><button type="button" class="btn-secondary mcp-switch-stdio" data-switch-agent="${escapeHtml(view.agent)}">Switch to stdio bridge</button></div>`
                : `<p>${escapeHtml(view.transportNote)}</p>`;
            return `<div data-mcp-config="${view.agent}:${transport}"${index === 0 ? '' : ' hidden'}>${noteHtml}<p>Config file: <code>${escapeHtml(view.configPath)}</code></p>${copyBlock(`${view.label} config`, view.snippet)}</div>`;
        })
        .join('');
    // The credential is the endpoint's, not the agent's: every view carries the same guidance.
    const { authNote, exportCommand } = renderMcpClientConfig(target, 'generic', 'http');
    const credential =
        mcp.auth.envName === ''
            ? ''
            : `<p>Credential: <code>${escapeHtml(mcp.auth.envName)}</code> &middot; ${mcp.auth.tokenPresent ? 'set' : 'unset'}</p>`;
    return frame(
        'on',
        `<div class="mcp-selects">
            <label>Agent<select id="mcp-agent" autocomplete="off">${agentOptions}</select></label>
            <label>Transport<select id="mcp-transport" autocomplete="off"><option value="gateway-stdio">stdio bridge</option><option value="http">HTTP</option></select></label>
        </div>
        ${panels}
        <h3>Credential</h3>
        ${credential}<p>${escapeHtml(authNote)}</p>
        ${exportCommand === null ? '' : copyBlock('Export command', exportCommand)}
        <h3>Check the connection</h3>
        ${copyBlock('Gateway command', GATEWAY_MCP_COMMAND)}
        ${copyBlock('Discovery probe', mcpDiscoverProbe(target))}
        <p class="mcp-copy-status" id="mcp-copy-status" role="status"></p>`,
    );
}

/** The routing rows of the system-info popover, from the same snapshot `/api/health` reports. */
function routingInfoRows(routing: GatewayIndexRouting): string {
    const restarts = Object.entries(routing.upstreamRestarts);
    const restartText =
        restarts.length === 0 ? 'none' : restarts.map(([prefix, count]) => `${prefix}: ${count}`).join(', ');
    return [
        `<div class="sys-row"><dt>Requests</dt><dd data-gateway-routing="requests">${routing.requests}</dd></div>`,
        `<div class="sys-row"><dt>4xx / 5xx</dt><dd data-gateway-routing="errors">${routing.status4xx} / ${routing.status5xx}</dd></div>`,
        `<div class="sys-row"><dt>Counting since</dt><dd>${escapeHtml(routing.since)}</dd></div>`,
        `<div class="sys-row"><dt>Upstream restarts</dt><dd data-gateway-routing="restarts">${escapeHtml(restartText)}</dd></div>`,
    ].join('');
}

/** Human-readable explanation for an unavailable imported peer project. */
function unavailableNote(origin: string, reason?: ImportedUnavailableReason): string {
    if (reason === 'entry-missing') {
        return `No longer listed on ${origin} (retained up to 7 days)`;
    }
    if (reason === 'alias-ambiguous') {
        return 'Route prefix conflicts with another paired peer';
    }
    return `Peer ${origin} is offline — gateway retries automatically`;
}

/** Render one project card (local, paired peer, or remote host) with a two-tier header. */
function renderProjectCard(project: GatewayIndexProject): string {
    const { entry, prefix, live, imported, origin, sourceName, peerState, unavailableReason, collisionWith } = project;
    const isRemote = prefix === null && imported !== true;
    const isImported = imported === true;
    const kind = isImported ? 'imported' : isRemote ? 'remote' : 'local';
    const safeName = escapeHtml(entry.name);
    const displayTitle = escapeHtml(isImported && sourceName ? sourceName : entry.name);
    const safePath = escapeHtml(entry.path);
    const host = entry.host?.trim() || 'localhost';
    const hostPort = formatRemoteAuthority(host, entry.port);
    const safeTag = escapeHtml(isRemote ? hostPort : (prefix ?? ''));
    const safeOrigin = escapeHtml(origin ?? 'peer');
    const href = escapeHtml(isRemote ? resolveRemoteBoardUrl(host, entry.port, '/board') : `${prefix}/board`);
    const targetAttrs = isRemote ? ' target="_blank" rel="noopener noreferrer"' : '';
    const safeHostAttr = isRemote ? ` data-host="${escapeHtml(host)}"` : '';
    const state = live ? 'running' : 'stopped';
    const stateText = isImported ? (live ? 'Available' : 'Unavailable') : live ? 'Running' : 'Stopped';
    const remoteBadge = isImported
        ? `<span class="remote-pill" data-imported-origin="${escapeHtml(origin ?? '')}">Imported from ${safeOrigin}</span>`
        : isRemote
          ? '<span class="remote-pill">Remote</span>'
          : '';
    const searchTokens = [
        safeName.toLowerCase(),
        isImported && sourceName ? escapeHtml(sourceName.toLowerCase()) : '',
        safeTag.toLowerCase(),
        isImported ? '' : safePath.toLowerCase(),
        isImported ? `imported peer ${safeOrigin.toLowerCase()}` : isRemote ? 'remote' : 'local',
    ]
        .filter((token) => token !== '')
        .join(' ');
    const lifecycle =
        isRemote || isImported
            ? ''
            : [
                  `<button type="button" class="card-action" data-action="start" data-path="${safePath}" aria-label="Start ${safeName}" title="Start project"${live ? ' hidden' : ''}>${ICONS.start}</button>`,
                  `<button type="button" class="card-action" data-action="stop" data-path="${safePath}" aria-label="Stop ${safeName}" title="Stop project"${live ? '' : ' hidden'}>${ICONS.stop}</button>`,
                  `<button type="button" class="card-action" data-action="restart" data-path="${safePath}" aria-label="Restart ${safeName}" title="Restart project"${live ? '' : ' hidden'}>${ICONS.restart}</button>`,
              ].join('');
    const removeButton = isImported
        ? ''
        : `<button type="button" class="card-remove" data-name="${safeName}" data-path="${safePath}"${safeHostAttr} aria-label="Remove ${safeName} from projects.json" title="Remove project">${ICONS.trash}</button>`;
    const actionSep = lifecycle && removeButton ? '<span class="card-action-sep" aria-hidden="true"></span>' : '';
    const actionsHtml =
        lifecycle || removeButton ? `<div class="card-top-actions">${lifecycle}${actionSep}${removeButton}</div>` : '';

    const pinned = entry.preferredPort;
    const shownPort = entry.port > 0 ? entry.port : pinned;
    const pin = pinned === undefined ? '' : ' (pinned)';
    const portLabel = shownPort === undefined ? 'Port not assigned' : `Port ${shownPort}${pin}`;
    const portBadge =
        isRemote || isImported
            ? ''
            : `<span class="badge${shownPort === undefined ? ' badge-muted' : ''}" data-port-badge${pinned === undefined ? '' : ` data-pinned-port="${pinned}"`} title="${portLabel}" aria-label="${portLabel}">${ICONS.port}<span class="badge-value"><span data-port-value>${shownPort ?? '—'}</span>${pinned === undefined ? '' : '<span class="pin-mark" aria-hidden="true">*</span>'}</span></span>`;
    const prefixBadge = isRemote
        ? `<span class="badge" title="Host ${escapeHtml(hostPort)}" aria-label="Host ${escapeHtml(hostPort)}">${ICONS.prefix}<span class="badge-value">${escapeHtml(hostPort)}</span></span>`
        : `<span class="badge" title="Gateway prefix ${escapeHtml(prefix ?? '')}" aria-label="Gateway prefix ${escapeHtml(prefix ?? '')}">${ICONS.prefix}<span class="badge-value">${escapeHtml(prefix ?? '')}</span></span>`;
    const peerStateBadge =
        isImported && peerState
            ? `<span class="badge badge-muted" title="Peer runtime state: ${escapeHtml(peerState)}" aria-label="Peer state ${escapeHtml(peerState)}"><span class="badge-value">${escapeHtml(peerState)}</span></span>`
            : '';
    const collisionBadge =
        collisionWith && collisionWith.length > 1
            ? `<span class="badge badge-warn" title="Prefix collision with ${escapeHtml(collisionWith.join(', '))}" aria-label="Prefix collision">${ICONS.alert}<span class="badge-value">collision</span></span>`
            : '';
    const pathBadge = isImported
        ? ''
        : `<span class="badge badge-path" title="${safePath}" aria-label="Project path ${safePath}">${ICONS.path}<span class="badge-value">${safePath}</span></span>`;
    const noteHtml =
        isImported && !live
            ? `<p class="card-note" data-unavailable-reason="${escapeHtml(unavailableReason ?? 'peer-unavailable')}">${ICONS.alert}<span>${escapeHtml(unavailableNote(origin ?? 'peer', unavailableReason))}</span></p>`
            : '';
    const titleAttr = isImported && sourceName ? ` title="${safeName}"` : '';
    const cardClasses = [
        'project-card',
        isRemote ? 'is-remote' : '',
        isImported ? 'is-imported' : '',
        isImported && !live ? 'is-unavailable' : '',
        collisionWith && collisionWith.length > 1 ? 'has-collision' : '',
    ]
        .filter((cls) => cls !== '')
        .join(' ');

    return `<div class="${cardClasses}" data-kind="${kind}" data-state="${state}" data-state-label="${stateText.toLowerCase()}" data-name="${safeName}" data-path="${safePath}" data-search="${searchTokens}">
                    <div class="card-top">
                        <div class="card-meta">
                            <span class="status" data-status><span class="status-dot" aria-hidden="true"></span><span class="status-text">${stateText}</span></span>
                            ${remoteBadge}
                        </div>
                        ${actionsHtml}
                    </div>
                    <a class="card-link" href="${href}"${targetAttrs}${titleAttr}>
                        <span class="card-title">${displayTitle}</span>
                    </a>
                    ${noteHtml}
                    <div class="card-badges">
                        ${portBadge}${prefixBadge}${peerStateBadge}${collisionBadge}${pathBadge}
                    </div>
                    <p class="card-error" data-card-error role="status" hidden></p>
                </div>`;
}

/** Render the collision alert banner when two local entries share a derived prefix. */
function renderCollisionBanner(collisions: readonly GatewayIndexCollision[]): string {
    if (collisions.length === 0) return '';
    const items = collisions
        .map(
            (collision) =>
                `<li><code>${escapeHtml(collision.prefix)}</code> is claimed by <strong>${escapeHtml(collision.names.join('</strong> and <strong>'))}</strong> &mdash; disambiguate with <code>spur projects add &lt;path&gt; --prefix /&lt;other&gt;</code></li>`,
        )
        .join('');
    return `<div class="collision-banner" role="alert" data-collision-banner>
        <div class="collision-banner-head">${ICONS.alert}<span>Prefix collision detected</span></div>
        <ul>${items}</ul>
    </div>`;
}

/** Group imported peer cards by peer origin name while preserving order. */
function groupByOrigin(items: readonly GatewayIndexProject[]): Array<[string, GatewayIndexProject[]]> {
    const groups = new Map<string, GatewayIndexProject[]>();
    for (const item of items) {
        const key = item.origin ?? 'peer';
        const list = groups.get(key) ?? [];
        list.push(item);
        groups.set(key, list);
    }
    return [...groups.entries()];
}

/**
 * Render the self-contained HTML landing page for `GET /` on the Spur gateway.
 *
 * Uses the dark surface tokens and typography stack from `DESIGN.md` with zero external
 * dependencies so the gateway works offline and behind strict CSP/tunnel origins.
 */
export function renderGatewayIndex(input: GatewayIndexInput): string {
    const { port, edge, projects, mcp, routing, peers = [], collisions = [] } = input;
    const localProjects = projects
        .filter((project) => project.prefix !== null && project.imported !== true)
        .sort((a, b) => Number(b.live) - Number(a.live));
    const importedProjects = projects.filter((project) => project.imported === true);
    const remoteProjects = projects.filter((project) => project.prefix === null && project.imported !== true);

    const localCount = localProjects.length;
    const importedCount = importedProjects.length;
    const remoteCount = remoteProjects.length;
    const runningLocalCount = localProjects.filter((project) => project.live).length;

    const edgeMode = edge ? `Edge (${edge.bindHost})` : 'Loopback only';
    const allowedHosts =
        edge && edge.allowedHosts.length > 0 ? edge.allowedHosts.join(', ') : edge ? edge.bindHost : 'localhost';

    const summaryParts = [`${localCount} local`];
    if (importedCount > 0) summaryParts.push(`${importedCount} peer`);
    if (remoteCount > 0) summaryParts.push(`${remoteCount} remote`);
    const pillSummary = summaryParts.join(' &middot; ');
    const popoverProjects =
        importedCount > 0
            ? `${localCount} local / ${importedCount} peer / ${remoteCount} remote`
            : `${localCount} local / ${remoteCount} remote`;

    const peerSummaryByName = new Map(peers.map((peer) => [peer.name, peer]));

    let assignedPrimaryGridId = false;
    const gridIdAttr = (): string => {
        if (assignedPrimaryGridId) return '';
        assignedPrimaryGridId = true;
        return ' id="project-grid"';
    };

    const sectionsHtml: string[] = [];
    if (localProjects.length > 0) {
        sectionsHtml.push(`<section class="workspace-section" data-section="local">
            <div class="section-head">
                <h2>Local workspaces</h2>
                <span class="section-count" data-running-summary>${runningLocalCount} running &middot; ${localCount} total</span>
            </div>
            <div class="project-grid"${gridIdAttr()}>
                ${localProjects.map(renderProjectCard).join('\n                ')}
            </div>
        </section>`);
    }
    if (importedProjects.length > 0) {
        for (const [peerName, groupItems] of groupByOrigin(importedProjects)) {
            const summary = peerSummaryByName.get(peerName);
            const peerOnline = summary ? summary.available : groupItems.some((item) => item.live);
            const peerNote = !peerOnline
                ? '<span class="peer-note">Offline &mdash; gateway retries automatically</span>'
                : '';
            const countLabel = groupItems.length === 1 ? '1 project' : `${groupItems.length} projects`;
            sectionsHtml.push(`<section class="workspace-section peer-section" data-section="peer" data-peer-name="${escapeHtml(peerName)}">
            <div class="section-head">
                <div class="section-head-title">
                    <h2>${escapeHtml(peerName)}</h2>
                    <span class="peer-status${peerOnline ? ' is-online' : ' is-offline'}"><span class="status-dot" aria-hidden="true"></span>${peerOnline ? 'Online' : 'Offline'}</span>
                    ${peerNote}
                </div>
                <span class="section-count">${countLabel}</span>
            </div>
            <div class="project-grid"${gridIdAttr()}>
                ${groupItems.map(renderProjectCard).join('\n                ')}
            </div>
        </section>`);
        }
    }
    if (remoteProjects.length > 0) {
        const countLabel = remoteProjects.length === 1 ? '1 host' : `${remoteProjects.length} hosts`;
        sectionsHtml.push(`<section class="workspace-section" data-section="remote">
            <div class="section-head">
                <h2>Remote hosts</h2>
                <span class="section-count">${countLabel}</span>
            </div>
            <div class="project-grid"${gridIdAttr()}>
                ${remoteProjects.map(renderProjectCard).join('\n                ')}
            </div>
        </section>`);
    }

    const bodyContentHtml =
        projects.length === 0
            ? `<div class="empty-state">
                <h2>No projects registered</h2>
                <p>Register a project directory with the Spur CLI to open its Board from this gateway.</p>
                <pre><code>spur projects add &lt;path&gt;</code></pre>
            </div>`
            : `${renderCollisionBanner(collisions)}${sectionsHtml.join('\n        ')}
        <div class="filter-empty" id="filter-empty" hidden>
            <h2>No matching projects</h2>
            <p>Try a different search term or reset the active filter.</p>
            <button type="button" class="btn-secondary" id="filter-clear">Clear filters</button>
        </div>`;

    const filterPills =
        projects.length > 4
            ? [
                  `<button type="button" class="filter-pill is-active" data-filter-kind="all" aria-pressed="true">All <span class="pill-count" data-pill-count="all">${projects.length}</span></button>`,
                  `<button type="button" class="filter-pill" data-filter-kind="running" aria-pressed="false">Running <span class="pill-count" data-pill-count="running">${runningLocalCount}</span></button>`,
                  `<button type="button" class="filter-pill" data-filter-kind="local" aria-pressed="false">Local <span class="pill-count" data-pill-count="local">${localCount}</span></button>`,
                  ...(importedCount > 0
                      ? [
                            `<button type="button" class="filter-pill" data-filter-kind="imported" aria-pressed="false">Paired <span class="pill-count" data-pill-count="imported">${importedCount}</span></button>`,
                        ]
                      : []),
                  ...(remoteCount > 0
                      ? [
                            `<button type="button" class="filter-pill" data-filter-kind="remote" aria-pressed="false">Remote <span class="pill-count" data-pill-count="remote">${remoteCount}</span></button>`,
                        ]
                      : []),
              ].join('')
            : '';

    const controlsHtml =
        projects.length > 4
            ? `<div class="controls-bar">
                <div class="filter-pills" role="group" aria-label="Filter workspaces by status or type">${filterPills}</div>
                <div class="controls-right">
                    <span class="filter-count" id="filter-count" aria-live="polite"></span>
                    <div class="filter-wrap">
                        <span class="filter-icon" aria-hidden="true">${ICONS.search}</span>
                        <input id="project-filter" class="filter-input" type="search" placeholder="Filter by name, prefix, path…" aria-label="Filter projects" />
                        <kbd class="filter-kbd" aria-hidden="true">/</kbd>
                    </div>
                    <button type="button" class="icon-btn" id="refresh-btn" aria-label="Refresh workspace status" title="Refresh status">${ICONS.refresh}</button>
                </div>
            </div>`
            : '';

    const mcpAttention = mcp !== undefined && (!mcp.enabled || !mcp.auth.tokenPresent);
    const mcpDot = mcpAttention
        ? `<span class="nav-dot${mcp.enabled ? ' is-warn' : ' is-off'}" aria-hidden="true"></span>`
        : '';

    return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spur Gateway</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<meta name="theme-color" content="#031f3c">
<script>
(() => {
    let theme = null;
    try {
        const stored = localStorage.getItem('spur-theme');
        if (stored === 'light' || stored === 'dark') theme = stored;
    } catch {}
    if (!theme) theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
})();
</script>
<style>
:root {
    --bg-canvas: #010102;
    --nav-bg: rgba(1, 1, 2, 0.88);
    --bg-surface-1: #0f1011;
    --bg-surface-2: #141516;
    --bg-surface-3: #18191a;
    --ink: #f7f8f8;
    --ink-muted: #d0d6e0;
    --ink-subtle: #8a8f98;
    --ink-tertiary: #62666d;
    --primary: #5e6ad2;
    --primary-hover: #828fff;
    --primary-focus: #5e69d1;
    --hairline: #23252a;
    --hairline-strong: #34343a;
    --card-top-edge: rgba(255, 255, 255, 0.06);
    --popover-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);
    --overlay: rgba(0, 0, 0, 0.65);
    --success: #3fb950;
    --success-bg: rgba(39, 166, 68, 0.14);
    --success-border: rgba(39, 166, 68, 0.36);
    --danger: #f87171;
    --danger-solid: #dc2626;
    --danger-solid-hover: #b91c1c;
    --danger-bg: rgba(220, 38, 38, 0.14);
    --danger-border: rgba(220, 38, 38, 0.38);
    --warning: #fbbf24;
    --warning-bg: rgba(245, 158, 11, 0.14);
    --warning-border: rgba(245, 158, 11, 0.35);
    --pill-accent-ink: #a5b4fc;
    --pill-accent-bg: rgba(94, 106, 210, 0.16);
    --pill-accent-border: rgba(130, 143, 255, 0.35);
    --font-sans: "Linear Text", "SF Pro Display", -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", Roboto, sans-serif;
    --font-mono: "Linear Mono", ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace;
}
:root[data-theme="light"] {
    --bg-canvas: #ffffff;
    --nav-bg: rgba(255, 255, 255, 0.9);
    --bg-surface-1: #f8fafc;
    --bg-surface-2: #f1f5f9;
    --bg-surface-3: #ffffff;
    --ink: #0f172a;
    --ink-muted: #334155;
    --ink-subtle: #475569;
    --ink-tertiary: #64748b;
    --primary: #4f46e5;
    --primary-hover: #4338ca;
    --primary-focus: #4f46e5;
    --hairline: #e2e8f0;
    --hairline-strong: #cbd5e1;
    --card-top-edge: #e2e8f0;
    --popover-shadow: 0 12px 32px rgba(15, 23, 42, 0.12);
    --overlay: rgba(15, 23, 42, 0.45);
    --success: #15803d;
    --success-bg: rgba(21, 128, 61, 0.1);
    --success-border: rgba(21, 128, 61, 0.32);
    --danger: #b91c1c;
    --danger-solid: #dc2626;
    --danger-solid-hover: #b91c1c;
    --danger-bg: rgba(220, 38, 38, 0.08);
    --danger-border: rgba(220, 38, 38, 0.3);
    --warning: #b45309;
    --warning-bg: rgba(217, 119, 6, 0.1);
    --warning-border: rgba(217, 119, 6, 0.32);
    --pill-accent-ink: #3730a3;
    --pill-accent-bg: rgba(79, 70, 229, 0.1);
    --pill-accent-border: rgba(79, 70, 229, 0.28);
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
    margin: 0;
    padding: 0;
    min-height: 100%;
    background: var(--bg-canvas);
    color: var(--ink);
    font-family: var(--font-sans);
    font-size: 14px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
}
.top-nav {
    position: sticky;
    top: 0;
    z-index: 20;
    height: 56px;
    background: var(--nav-bg);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--hairline);
}
.top-nav-inner {
    max-width: 1280px;
    height: 100%;
    margin: 0 auto;
    padding: 0 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
}
.brand {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    color: var(--ink);
    font-weight: 600;
    font-size: 15px;
    letter-spacing: -0.2px;
    text-decoration: none;
}
.brand-mark {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    background: var(--primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
}
.brand-sub {
    color: var(--ink-subtle);
    font-weight: 400;
    font-size: 13px;
}
.nav-actions {
    display: inline-flex;
    align-items: center;
    gap: 8px;
}
.theme-toggle, .icon-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    padding: 0;
    border-radius: 8px;
    border: 1px solid var(--hairline);
    background: var(--bg-surface-1);
    color: var(--ink-subtle);
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.theme-toggle:hover, .icon-btn:hover {
    background: var(--bg-surface-2);
    border-color: var(--hairline-strong);
    color: var(--primary-hover);
}
.theme-toggle:focus-visible, .icon-btn:focus-visible {
    outline: 2px solid var(--primary-focus);
    outline-offset: 2px;
}
.icon-btn[aria-busy="true"] svg {
    animation: spin 700ms linear infinite;
}
@keyframes spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
}
.nav-dot {
    position: absolute;
    top: 5px;
    right: 5px;
    width: 7px;
    height: 7px;
    border-radius: 9999px;
    border: 1.5px solid var(--bg-surface-1);
}
.nav-dot.is-warn { background: var(--warning); }
.nav-dot.is-off { background: var(--ink-tertiary); }
.theme-toggle .icon-moon { display: none; }
:root[data-theme="light"] .theme-toggle .icon-sun { display: none; }
:root[data-theme="light"] .theme-toggle .icon-moon { display: block; }
.mcp-dialog {
    position: fixed;
    inset: 0 0 0 auto;
    width: 480px;
    max-width: 100vw;
    height: 100dvh;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    border-left: 1px solid var(--hairline-strong);
    background: var(--bg-surface-3);
    color: var(--ink-muted);
    font-size: 13px;
}
.mcp-dialog::backdrop { background: var(--overlay); }
.mcp-dialog-body { min-height: 100%; padding: 20px; }
.mcp-dialog-head, .mcp-block-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}
.mcp-dialog h2, .mcp-dialog h3 { margin: 0; font-weight: 600; color: var(--ink); }
.mcp-dialog h2 { font-size: 17px; }
.mcp-dialog h3 { margin-top: 24px; font-size: 14px; }
.mcp-dialog p { margin: 10px 0; overflow-wrap: anywhere; }
.mcp-dialog code { font-family: var(--font-mono); font-size: 12px; color: var(--ink); }
.mcp-warn {
    margin: 12px 0;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--warning-border);
    background: var(--warning-bg);
    color: var(--ink);
}
.mcp-warn p { margin: 0 0 8px; font-size: 12px; }
.mcp-selects { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 16px; }
.mcp-selects label { display: grid; gap: 4px; font-size: 12px; }
.mcp-selects select {
    width: 100%;
    padding: 8px;
    border: 1px solid var(--hairline-strong);
    border-radius: 8px;
    background: var(--bg-surface-1);
    color: var(--ink);
    font: 13px var(--font-sans);
}
.mcp-block { margin: 12px 0; }
.mcp-block pre {
    margin: 6px 0 0;
    padding: 12px;
    overflow-x: auto;
    border: 1px solid var(--hairline);
    border-radius: 8px;
    background: var(--bg-surface-1);
}
.mcp-dialog .btn-secondary { padding: 5px 10px; font-size: 12px; }
.mcp-dialog :focus-visible { outline: 2px solid var(--primary-focus); outline-offset: 2px; }
.mcp-copy-status { min-height: 1.5em; }
.mcp-copy-status:not(:empty) { position: sticky; bottom: 0; padding: 10px 0; background: var(--bg-surface-3); }
.sys-wrap {
    position: relative;
}
.sys-trigger {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding: 0 12px;
    border-radius: 9999px;
    border: 1px solid var(--hairline);
    background: var(--bg-surface-1);
    color: var(--ink-muted);
    font-family: var(--font-sans);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.sys-trigger:hover {
    background: var(--bg-surface-2);
    border-color: var(--hairline-strong);
    color: var(--ink);
}
.sys-trigger:focus-visible {
    outline: 2px solid var(--primary-focus);
    outline-offset: 2px;
}
.sys-trigger .mono {
    font-family: var(--font-mono);
    color: var(--ink);
}
.sys-dot {
    width: 7px;
    height: 7px;
    border-radius: 9999px;
    background: var(--success);
    flex-shrink: 0;
}
.sys-popover {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    width: min(380px, calc(100vw - 32px));
    max-height: min(75vh, 560px);
    overflow-y: auto;
    background: var(--bg-surface-3);
    border: 1px solid var(--hairline-strong);
    border-radius: 12px;
    padding: 14px 16px;
    box-shadow: var(--popover-shadow);
    z-index: 30;
}
.sys-popover[hidden] { display: none; }
.sys-popover-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 10px;
    margin-bottom: 10px;
    border-bottom: 1px solid var(--hairline);
}
.sys-popover-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--ink);
}
.sys-health-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    font-weight: 500;
    color: var(--success);
    background: var(--success-bg);
    border: 1px solid var(--success-border);
    padding: 2px 8px;
    border-radius: 9999px;
}
.sys-rows {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
}
.sys-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    font-size: 12px;
}
.sys-row-stack {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    padding-top: 4px;
    border-top: 1px solid var(--hairline);
}
.sys-row dt {
    color: var(--ink-subtle);
    flex-shrink: 0;
}
.sys-row dd {
    margin: 0;
    color: var(--ink-muted);
    font-family: var(--font-mono);
    font-size: 12px;
    text-align: right;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.sys-row-stack dd {
    text-align: left;
    white-space: normal;
}
.sys-row dd .sys-list {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 4px;
    white-space: normal;
    text-align: left;
    font-family: var(--font-sans);
    overflow-wrap: anywhere;
}
.sys-popover-foot {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--hairline);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
}
.sys-popover-foot a, .sys-link-btn {
    color: var(--primary-hover);
    font-family: var(--font-sans);
    font-size: 12px;
    font-weight: 500;
    text-decoration: none;
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
}
.sys-popover-foot a:hover, .sys-link-btn:hover {
    text-decoration: underline;
}
.main {
    max-width: 1280px;
    margin: 0 auto;
    padding: 40px 24px 72px;
}
.page-header {
    margin-bottom: 24px;
}
.eyebrow {
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.4px;
    text-transform: uppercase;
    color: var(--ink-subtle);
    margin: 0 0 6px;
}
h1 {
    margin: 0 0 6px;
    font-size: 28px;
    font-weight: 600;
    line-height: 1.2;
    letter-spacing: -0.6px;
    color: var(--ink);
}
.subtitle {
    margin: 0;
    color: var(--ink-subtle);
    font-size: 14px;
}
.controls-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 24px;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--hairline);
}
.filter-pills {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
}
.filter-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border-radius: 9999px;
    border: 1px solid var(--hairline);
    background: var(--bg-surface-1);
    color: var(--ink-subtle);
    font-family: var(--font-sans);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.filter-pill:hover {
    background: var(--bg-surface-2);
    border-color: var(--hairline-strong);
    color: var(--ink);
}
.filter-pill.is-active {
    background: var(--primary);
    border-color: var(--primary);
    color: #ffffff;
}
.filter-pill:focus-visible {
    outline: 2px solid var(--primary-focus);
    outline-offset: 2px;
}
.pill-count {
    font-family: var(--font-mono);
    font-size: 11px;
    opacity: 0.85;
}
.controls-right {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex: 1 1 280px;
    justify-content: flex-end;
}
.filter-count {
    font-size: 12px;
    color: var(--ink-subtle);
    white-space: nowrap;
}
.filter-wrap {
    position: relative;
    min-width: 220px;
    flex: 0 1 320px;
}
.filter-icon {
    position: absolute;
    left: 10px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--ink-tertiary);
    display: inline-flex;
    pointer-events: none;
}
.filter-input {
    width: 100%;
    height: 34px;
    padding: 0 32px 0 32px;
    border-radius: 8px;
    border: 1px solid var(--hairline);
    background: var(--bg-surface-1);
    color: var(--ink);
    font-family: var(--font-sans);
    font-size: 13px;
}
.filter-input::placeholder { color: var(--ink-tertiary); }
.filter-input:focus {
    outline: 2px solid var(--primary-focus);
    outline-offset: 0;
    border-color: var(--primary-focus);
}
.filter-kbd {
    position: absolute;
    right: 8px;
    top: 50%;
    transform: translateY(-50%);
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 4px;
    border: 1px solid var(--hairline);
    background: var(--bg-surface-2);
    color: var(--ink-tertiary);
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 16px;
    text-align: center;
    pointer-events: none;
}
.filter-input:focus + .filter-kbd, .filter-input:not(:placeholder-shown) + .filter-kbd { display: none; }
.collision-banner {
    margin-bottom: 24px;
    padding: 12px 16px;
    border-radius: 10px;
    border: 1px solid var(--warning-border);
    background: var(--warning-bg);
    color: var(--ink);
    font-size: 13px;
}
.collision-banner-head {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    color: var(--warning);
    margin-bottom: 6px;
}
.collision-banner ul {
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 4px;
}
.collision-banner code {
    font-family: var(--font-mono);
    font-size: 12px;
}
.workspace-section {
    margin-bottom: 32px;
}
.workspace-section:last-child { margin-bottom: 0; }
.workspace-section[hidden] { display: none; }
.section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 14px;
}
.section-head-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
}
.section-head h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.2px;
    color: var(--ink);
}
.section-count {
    font-size: 12px;
    color: var(--ink-subtle);
    font-family: var(--font-mono);
}
.peer-status {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: 9999px;
    font-size: 11px;
    font-weight: 500;
    border: 1px solid var(--hairline);
    background: var(--bg-surface-1);
    color: var(--ink-subtle);
}
.peer-status .status-dot { width: 6px; height: 6px; box-shadow: none; }
.peer-status.is-online {
    color: var(--success);
    background: var(--success-bg);
    border-color: var(--success-border);
}
.peer-status.is-online .status-dot { background: var(--success); }
.peer-status.is-offline {
    color: var(--warning);
    background: var(--warning-bg);
    border-color: var(--warning-border);
}
.peer-status.is-offline .status-dot { background: var(--warning); }
.peer-note {
    font-size: 12px;
    color: var(--ink-subtle);
}
.project-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
    gap: 16px;
}
.project-card {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 20px;
    background: var(--bg-surface-1);
    border: 1px solid var(--hairline);
    border-top-color: var(--card-top-edge);
    border-radius: 12px;
    color: inherit;
    transition: background-color 150ms ease, border-color 150ms ease, transform 150ms ease;
}
.project-card:hover {
    background: var(--bg-surface-2);
    border-color: var(--hairline-strong);
    transform: translateY(-1px);
}
.project-card.is-unavailable {
    opacity: 0.78;
}
.project-card.has-collision {
    border-color: var(--warning-border);
}
.project-card:has(.card-link:focus-visible) {
    outline: 2px solid var(--primary-focus);
    outline-offset: 2px;
}
.project-card[hidden] { display: none; }
.card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 32px;
}
.card-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
}
.card-top-actions {
    position: relative;
    z-index: 2;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
}
.card-action-sep {
    width: 1px;
    height: 16px;
    margin: 0 2px;
    background: var(--hairline-strong);
}
.card-link {
    text-decoration: none;
    color: inherit;
    display: block;
    min-width: 0;
}
.card-link:focus-visible { outline: none; }
.card-link::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 1;
    border-radius: 12px;
}
.card-title {
    display: block;
    font-size: 17px;
    font-weight: 600;
    line-height: 1.3;
    letter-spacing: -0.25px;
    color: var(--ink);
    overflow-wrap: break-word;
}
.card-remove, .card-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--ink-subtle);
    cursor: pointer;
    opacity: 0.85;
    transition: opacity 140ms ease, background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.card-action[hidden] { display: none; }
.project-card:hover .card-remove,
.project-card:hover .card-action,
.card-remove:focus-visible,
.card-action:focus-visible { opacity: 1; }
.card-remove:hover {
    background: var(--danger-bg);
    border-color: var(--danger-border);
    color: var(--danger);
}
.card-action:hover {
    background: var(--bg-surface-3);
    border-color: var(--hairline-strong);
    color: var(--primary-hover);
}
.card-remove:focus-visible,
.card-action:focus-visible {
    outline: 2px solid var(--primary-focus);
    outline-offset: 2px;
}
.card-action[aria-busy="true"] {
    cursor: progress;
    opacity: 0.45;
}
.remote-pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 9999px;
    font-size: 11px;
    font-weight: 500;
    flex-shrink: 0;
    color: var(--pill-accent-ink);
    background: var(--pill-accent-bg);
    border: 1px solid var(--pill-accent-border);
}
.status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    padding: 2px 8px;
    border-radius: 9999px;
    border: 1px solid var(--hairline);
    background: var(--bg-surface-2);
    font-size: 11px;
    font-weight: 500;
    color: var(--ink-subtle);
}
.status-dot {
    width: 7px;
    height: 7px;
    border-radius: 9999px;
    background: var(--ink-tertiary);
    flex-shrink: 0;
}
.project-card[data-state="running"] .status {
    background: var(--success-bg);
    border-color: var(--success-border);
    color: var(--success);
}
.project-card[data-state="running"] .status-dot {
    background: var(--success);
}
.project-card[data-state="running"] .status-text { color: inherit; }
.project-card.is-unavailable .status {
    background: var(--warning-bg);
    border-color: var(--warning-border);
    color: var(--warning);
}
.project-card.is-unavailable .status-dot {
    background: var(--warning);
}
.card-note {
    margin: 0;
    display: flex;
    align-items: flex-start;
    gap: 6px;
    font-size: 12px;
    line-height: 1.4;
    color: var(--warning);
}
.card-note svg { flex-shrink: 0; margin-top: 2px; }
.card-badges {
    position: relative;
    z-index: 2;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin-top: auto;
    user-select: text;
}
.badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    padding: 3px 8px;
    border-radius: 6px;
    border: 1px solid var(--hairline);
    background: var(--bg-surface-2);
    color: var(--ink-muted);
    font-family: var(--font-mono);
    font-size: 12px;
}
.badge-muted {
    color: var(--ink-tertiary);
    background: transparent;
}
.badge-warn {
    color: var(--warning);
    background: var(--warning-bg);
    border-color: var(--warning-border);
}
.badge-path { flex: 1 1 100%; }
.badge-value {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.pin-mark {
    margin-left: 2px;
    color: var(--primary-hover);
}
.card-error {
    position: relative;
    z-index: 2;
    margin: 0;
    font-size: 12px;
    line-height: 1.4;
    color: var(--danger);
    overflow-wrap: anywhere;
}
.card-error[hidden] { display: none; }
.empty-state, .filter-empty {
    max-width: 520px;
    margin: 32px auto 0;
    padding: 32px;
    background: var(--bg-surface-1);
    border: 1px solid var(--hairline);
    border-radius: 12px;
    text-align: center;
}
.filter-empty[hidden] { display: none; }
.empty-state h2, .filter-empty h2 {
    margin: 0 0 8px;
    font-size: 18px;
    font-weight: 500;
    color: var(--ink);
}
.empty-state p, .filter-empty p {
    margin: 0 0 16px;
    color: var(--ink-subtle);
    font-size: 14px;
}
.empty-state pre {
    margin: 0;
    display: inline-block;
    padding: 8px 14px;
    background: var(--bg-surface-2);
    border: 1px solid var(--hairline);
    border-radius: 8px;
    font-family: var(--font-mono);
    font-size: 13px;
    color: var(--ink-muted);
}
.modal-dialog {
    width: min(420px, calc(100vw - 32px));
    padding: 24px;
    background: var(--bg-surface-3);
    border: 1px solid var(--hairline-strong);
    border-radius: 12px;
    box-shadow: var(--popover-shadow);
    color: var(--ink);
}
.modal-dialog::backdrop {
    background: var(--overlay);
    backdrop-filter: blur(4px);
}
.modal-dialog h2 {
    margin: 0 0 8px;
    font-size: 17px;
    font-weight: 600;
    color: var(--ink);
}
.modal-dialog p {
    margin: 0 0 12px;
    font-size: 13px;
    color: var(--ink-subtle);
    line-height: 1.5;
}
.modal-path {
    display: block;
    margin-bottom: 16px;
    padding: 8px 10px;
    background: var(--bg-surface-1);
    border: 1px solid var(--hairline);
    border-radius: 8px;
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--ink-muted);
    overflow-wrap: anywhere;
}
.modal-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 14px;
    font-size: 12px;
    color: var(--ink-subtle);
}
.modal-input {
    width: 100%;
    height: 36px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--hairline-strong);
    background: var(--bg-surface-1);
    color: var(--ink);
    font-family: var(--font-mono);
    font-size: 13px;
}
.modal-input:focus {
    outline: 2px solid var(--primary-focus);
    outline-offset: 0;
    border-color: var(--primary-focus);
}
.modal-error {
    margin: 0 0 12px;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--danger-bg);
    border: 1px solid var(--danger-border);
    color: var(--danger);
    font-size: 12px;
}
.modal-error[hidden] { display: none; }
.modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
}
.btn-primary, .btn-secondary, .btn-danger {
    padding: 8px 14px;
    border-radius: 8px;
    font-family: var(--font-sans);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    border: 1px solid var(--hairline);
}
.btn-primary {
    background: var(--primary);
    border-color: var(--primary);
    color: #ffffff;
}
.btn-primary:hover { background: var(--primary-hover); border-color: var(--primary-hover); }
.btn-secondary {
    background: var(--bg-surface-1);
    color: var(--ink);
}
.btn-secondary:hover { background: var(--bg-surface-2); }
.btn-danger {
    background: var(--danger-solid);
    border-color: var(--danger-solid);
    color: #ffffff;
}
.btn-danger:hover { background: var(--danger-solid-hover); border-color: var(--danger-solid-hover); }
.btn-primary:disabled, .btn-danger:disabled, .btn-secondary:disabled { opacity: 0.6; cursor: not-allowed; }
.btn-primary:focus-visible, .btn-secondary:focus-visible, .btn-danger:focus-visible {
    outline: 2px solid var(--primary-focus);
    outline-offset: 2px;
}
@media (max-width: 640px) {
    .main { padding: 28px 16px 48px; }
    .top-nav-inner { padding: 0 16px; }
    .brand-sub { display: none; }
    .project-grid { grid-template-columns: 1fr; }
    .controls-right { flex-basis: 100%; justify-content: stretch; }
    .filter-wrap { flex: 1 1 auto; }
}
@media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
        animation-duration: 0.01ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.01ms !important;
        scroll-behavior: auto !important;
    }
    .project-card:hover { transform: none; }
}
</style>
</head>
<body>
<header class="top-nav">
    <div class="top-nav-inner">
        <a class="brand" href="/">
            <span class="brand-mark" aria-hidden="true">${BRAND_MARK_SVG}</span>
            <span>Spur</span>
            <span class="brand-sub">Gateway</span>
        </a>
        <div class="nav-actions">
            ${
                mcp === undefined
                    ? ''
                    : `<button type="button" class="theme-toggle" id="mcp-setup-trigger" aria-haspopup="dialog" aria-label="MCP client setup" title="MCP client setup">${ICONS.plug}${mcpDot}</button>`
            }
            <button type="button" class="theme-toggle" id="theme-toggle" aria-label="Switch theme" title="Switch theme">
                <svg class="icon-sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="4"></circle>
                    <path d="M12 2v2"></path><path d="M12 20v2"></path>
                    <path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path>
                    <path d="M2 12h2"></path><path d="M20 12h2"></path>
                    <path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path>
                </svg>
                <svg class="icon-moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path>
                </svg>
            </button>
            <div class="sys-wrap" id="sys-wrap">
                <button type="button" class="sys-trigger" id="sys-trigger" aria-expanded="false" aria-controls="sys-popover">
                    <span class="sys-dot" aria-hidden="true"></span>
                    <span class="mono">:${port}</span>
                    <span aria-hidden="true">&middot;</span>
                    <span>${pillSummary}</span>
                </button>
                <div class="sys-popover" id="sys-popover" role="region" aria-label="Gateway system information" hidden>
                    <div class="sys-popover-head">
                        <span class="sys-popover-title">Gateway System Info</span>
                        <span class="sys-health-badge"><span class="sys-dot" aria-hidden="true"></span>Healthy</span>
                    </div>
                    <dl class="sys-rows">
                        <div class="sys-row"><dt>Port</dt><dd>:${port}</dd></div>
                        <div class="sys-row"><dt>Mode</dt><dd>${escapeHtml(edgeMode)}</dd></div>
                        <div class="sys-row"><dt>Allowed hosts</dt><dd title="${escapeHtml(allowedHosts)}">${escapeHtml(allowedHosts)}</dd></div>
                        <div class="sys-row"><dt>Projects</dt><dd>${popoverProjects}</dd></div>
                        <div class="sys-row"><dt>Runtime</dt><dd>Bun ${escapeHtml(Bun.version)}</dd></div>
                        ${routing === undefined ? '' : routingInfoRows(routing)}
                        ${mcp === undefined ? '' : mcpInfoRows(mcp)}
                    </dl>
                    <div class="sys-popover-foot">
                        <button type="button" class="sys-link-btn" id="sys-signin-btn">Sign in</button>
                        <a href="/api/health">View /api/health &rarr;</a>
                    </div>
                </div>
            </div>
        </div>
    </div>
</header>
<main class="main">
    <div class="page-header">
        <p class="eyebrow">Workspaces</p>
        <h1>Projects</h1>
        <p class="subtitle">Select a local project to open its Board through this gateway, or open a paired peer or remote host.</p>
    </div>
    ${controlsHtml}
    <div id="workspace-root">
        ${bodyContentHtml}
    </div>
</main>
${mcp === undefined ? '' : mcpSetupDialog(mcp, port)}
<dialog class="modal-dialog" id="remove-modal" aria-labelledby="remove-title">
    <h2 id="remove-title">Remove project?</h2>
    <p id="remove-desc">Remove <strong id="remove-name"></strong> from <code>~/.config/spur/projects.json</code>? Files on disk will not be deleted.</p>
    <code class="modal-path" id="remove-path"></code>
    <p class="modal-error" id="remove-error" hidden></p>
    <div class="modal-actions">
        <button type="button" class="btn-secondary" id="remove-cancel">Cancel</button>
        <button type="button" class="btn-danger" id="remove-confirm">Remove</button>
    </div>
</dialog>
<dialog class="modal-dialog" id="auth-modal" aria-labelledby="auth-title">
    <h2 id="auth-title">Sign in to Spur Gateway</h2>
    <p>Enter an operator, machine-local, or <code>api</code>-scoped bearer token to manage workspaces. A secure session cookie will be set for this origin.</p>
    <form id="auth-form">
        <label class="modal-field" for="auth-token">
            <span>Bearer token</span>
            <input id="auth-token" class="modal-input" type="password" autocomplete="current-password" required />
        </label>
        <p class="modal-error" id="auth-error" hidden></p>
        <div class="modal-actions">
            <button type="button" class="btn-secondary" id="auth-cancel">Cancel</button>
            <button type="submit" class="btn-primary" id="auth-submit">Sign in</button>
        </div>
    </form>
</dialog>
<script>
(() => {
    const readError = (data, status) => {
        if (data && typeof data.error === 'string' && data.error) return data.error;
        if (data && data.error && typeof data.error.message === 'string' && data.error.message) {
            return data.error.message;
        }
        return 'Request failed (' + status + ')';
    };

    const themeBtn = document.getElementById('theme-toggle');
    if (themeBtn) {
        const syncLabel = (t) => {
            const label = t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
            themeBtn.setAttribute('aria-label', label);
            themeBtn.setAttribute('title', label);
        };
        syncLabel(document.documentElement.getAttribute('data-theme') || 'dark');
        themeBtn.addEventListener('click', () => {
            const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
            const next = cur === 'dark' ? 'light' : 'dark';
            document.documentElement.setAttribute('data-theme', next);
            try { localStorage.setItem('spur-theme', next); } catch {}
            syncLabel(next);
        });
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
            let stored = null;
            try { stored = localStorage.getItem('spur-theme'); } catch {}
            if (!stored) {
                const next = e.matches ? 'dark' : 'light';
                document.documentElement.setAttribute('data-theme', next);
                syncLabel(next);
            }
        });
    }

    const wrap = document.getElementById('sys-wrap');
    const getSysTrigger = () => document.getElementById('sys-trigger');
    const getSysPopover = () => document.getElementById('sys-popover');
    const setSysOpen = (open) => {
        const trigger = getSysTrigger();
        const popover = getSysPopover();
        if (!trigger || !popover) return;
        popover.hidden = !open;
        trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    if (wrap) {
        wrap.addEventListener('click', (e) => {
            const trigger = e.target.closest('#sys-trigger');
            if (!trigger) return;
            e.stopPropagation();
            const popover = getSysPopover();
            if (popover) setSysOpen(popover.hidden);
        });
        document.addEventListener('click', (e) => {
            const popover = getSysPopover();
            if (popover && !popover.hidden && !wrap.contains(e.target)) setSysOpen(false);
        });
        document.addEventListener('keydown', (e) => {
            const popover = getSysPopover();
            if (e.key === 'Escape' && popover && !popover.hidden) {
                setSysOpen(false);
                const trigger = getSysTrigger();
                if (trigger) trigger.focus();
            }
        });
    }

    const mcpTrigger = document.getElementById('mcp-setup-trigger');
    const mcpDialog = document.getElementById('mcp-setup');
    if (mcpTrigger && mcpDialog) {
        // The address the operator actually reached, including through an edge host.
        for (const code of mcpDialog.querySelectorAll('[data-mcp-code]')) {
            code.textContent = code.textContent.replaceAll('http://localhost:${port}', window.location.origin);
        }
        mcpTrigger.addEventListener('click', () => mcpDialog.showModal());
        document.getElementById('mcp-setup-close').addEventListener('click', () => mcpDialog.close());
        mcpDialog.addEventListener('click', (e) => {
            if (e.target === mcpDialog) mcpDialog.close();
        });
        // Safari does not focus a clicked button, so the platform's focus return is not enough.
        mcpDialog.addEventListener('close', () => mcpTrigger.focus());
        const agent = document.getElementById('mcp-agent');
        const transport = document.getElementById('mcp-transport');
        const status = document.getElementById('mcp-copy-status');
        const show = () => {
            if (!agent || !transport || !status) return;
            const key = agent.value + ':' + transport.value;
            for (const panel of mcpDialog.querySelectorAll('[data-mcp-config]')) {
                panel.hidden = panel.getAttribute('data-mcp-config') !== key;
            }
            status.textContent = '';
        };
        if (agent && transport) {
            agent.addEventListener('change', show);
            transport.addEventListener('change', show);
        }
        for (const btn of mcpDialog.querySelectorAll('.mcp-switch-stdio')) {
            btn.addEventListener('click', () => {
                const targetAgent = btn.getAttribute('data-switch-agent');
                if (agent && targetAgent) agent.value = targetAgent;
                if (transport) transport.value = 'gateway-stdio';
                show();
            });
        }
        for (const btn of mcpDialog.querySelectorAll('.mcp-copy')) {
            btn.addEventListener('click', async () => {
                const code = btn.closest('.mcp-block').querySelector('[data-mcp-code]');
                try {
                    await navigator.clipboard.writeText(code.textContent);
                    status.textContent = 'Copied.';
                } catch {
                    // No clipboard on a plain-HTTP edge origin: leave the text selected instead.
                    window.getSelection().selectAllChildren(code);
                    status.textContent = 'Clipboard unavailable. The text is selected: copy it with the keyboard.';
                }
            });
        }
    }

    let activeKind = 'all';
    const filter = document.getElementById('project-filter');
    const filterCount = document.getElementById('filter-count');
    const pillButtons = Array.from(document.querySelectorAll('[data-filter-kind]'));
    const allCards = () => Array.from(document.querySelectorAll('#workspace-root .project-card'));

    const updateCounts = () => {
        const cards = allCards();
        const locals = cards.filter((c) => c.getAttribute('data-kind') === 'local');
        const runningLocals = locals.filter((c) => c.getAttribute('data-state') === 'running').length;
        const imported = cards.filter((c) => c.getAttribute('data-kind') === 'imported').length;
        const remote = cards.filter((c) => c.getAttribute('data-kind') === 'remote').length;
        const summary = document.querySelector('[data-running-summary]');
        if (summary) {
            summary.textContent = runningLocals + ' running \u00b7 ' + locals.length + ' total';
        }
        const counts = {
            all: cards.length,
            running: runningLocals,
            local: locals.length,
            imported,
            remote,
        };
        for (const el of document.querySelectorAll('[data-pill-count]')) {
            const key = el.getAttribute('data-pill-count');
            if (key && Object.hasOwn(counts, key)) el.textContent = String(counts[key]);
        }
    };

    const matchesQuery = (card, query) => {
        if (!query) return true;
        const stateLabel = (card.getAttribute('data-state-label') || '').toLowerCase();
        const hay = (card.getAttribute('data-search') || '').toLowerCase();
        const terms = query.split(/s+/).filter(Boolean);
        return terms.every((term) => {
            if (term === 'available' || term === 'unavailable' || term === 'running' || term === 'stopped') {
                return stateLabel === term || hay.includes(term);
            }
            return hay.includes(term) || stateLabel.includes(term);
        });
    };

    const applyFilters = () => {
        const q = filter ? filter.value.trim().toLowerCase() : '';
        const cards = allCards();
        let visible = 0;
        for (const card of cards) {
            const kind = card.getAttribute('data-kind') || '';
            const state = card.getAttribute('data-state') || '';
            const kindMatch =
                activeKind === 'all' ||
                (activeKind === 'running' ? kind === 'local' && state === 'running' : kind === activeKind);
            const show = kindMatch && matchesQuery(card, q);
            card.hidden = !show;
            if (show) visible += 1;
        }
        for (const section of document.querySelectorAll('#workspace-root .workspace-section')) {
            const anyVisible = section.querySelector('.project-card:not([hidden])') !== null;
            section.hidden = !anyVisible;
        }
        const empty = document.getElementById('filter-empty');
        if (empty) empty.hidden = visible > 0 || cards.length === 0;
        if (filterCount) {
            const filtering = q !== '' || activeKind !== 'all';
            filterCount.textContent = filtering ? 'Showing ' + visible + ' of ' + cards.length : '';
        }
    };

    if (filter) {
        filter.addEventListener('input', applyFilters);
        filter.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && filter.value !== '') {
                e.preventDefault();
                filter.value = '';
                applyFilters();
                filter.blur();
            }
        });
    }
    for (const pill of pillButtons) {
        pill.addEventListener('click', () => {
            activeKind = pill.getAttribute('data-filter-kind') || 'all';
            for (const other of pillButtons) {
                const selected = other === pill;
                other.classList.toggle('is-active', selected);
                other.setAttribute('aria-pressed', selected ? 'true' : 'false');
            }
            applyFilters();
        });
    }
    document.addEventListener('click', (e) => {
        if (!e.target.closest('#filter-clear')) return;
        if (filter) filter.value = '';
        activeKind = 'all';
        for (const pill of pillButtons) {
            const selected = pill.getAttribute('data-filter-kind') === 'all';
            pill.classList.toggle('is-active', selected);
            pill.setAttribute('aria-pressed', selected ? 'true' : 'false');
        }
        applyFilters();
    });
    document.addEventListener('keydown', (e) => {
        if (!filter || e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.querySelector('dialog[open]')) return;
        e.preventDefault();
        filter.focus();
    });

    const refreshWorkspace = async () => {
        const res = await window.fetch('/', { cache: 'no-store' });
        if (!res.ok) throw new Error('Refresh failed (' + res.status + ')');
        const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        const nextRoot = doc.getElementById('workspace-root');
        const curRoot = document.getElementById('workspace-root');
        if (nextRoot && curRoot) curRoot.innerHTML = nextRoot.innerHTML;
        const nextTrigger = doc.getElementById('sys-trigger');
        const curTrigger = getSysTrigger();
        if (nextTrigger && curTrigger) curTrigger.innerHTML = nextTrigger.innerHTML;
        const nextPopover = doc.getElementById('sys-popover');
        const curPopover = getSysPopover();
        if (nextPopover && curPopover) curPopover.innerHTML = nextPopover.innerHTML;
        updateCounts();
        applyFilters();
    };

    const refreshBtn = document.getElementById('refresh-btn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', async () => {
            refreshBtn.disabled = true;
            refreshBtn.setAttribute('aria-busy', 'true');
            try {
                await refreshWorkspace();
            } catch {
                window.location.reload();
            } finally {
                refreshBtn.disabled = false;
                refreshBtn.removeAttribute('aria-busy');
            }
        });
    }

    const authDialog = document.getElementById('auth-modal');
    const authForm = document.getElementById('auth-form');
    const authToken = document.getElementById('auth-token');
    const authErr = document.getElementById('auth-error');
    const authCancel = document.getElementById('auth-cancel');
    const authSubmit = document.getElementById('auth-submit');
    let pendingAuthRetry = null;

    const openAuthModal = (retry) => {
        if (!authDialog) return;
        pendingAuthRetry = retry || null;
        if (authErr) {
            authErr.hidden = true;
            authErr.textContent = '';
        }
        if (authToken) authToken.value = '';
        if (!authDialog.open) authDialog.showModal();
        if (authToken) authToken.focus();
    };

    document.addEventListener('click', (e) => {
        if (!e.target.closest('#sys-signin-btn')) return;
        setSysOpen(false);
        openAuthModal(null);
    });

    if (authDialog && authForm && authCancel && authSubmit && authToken && authErr) {
        authCancel.addEventListener('click', () => {
            pendingAuthRetry = null;
            authDialog.close();
        });
        authDialog.addEventListener('click', (e) => {
            if (e.target === authDialog && !authSubmit.disabled) {
                pendingAuthRetry = null;
                authDialog.close();
            }
        });
        authDialog.addEventListener('close', () => {
            authErr.hidden = true;
            authErr.textContent = '';
            authSubmit.disabled = false;
            authCancel.disabled = false;
        });
        authForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const token = authToken.value.trim();
            if (!token) return;
            authSubmit.disabled = true;
            authCancel.disabled = true;
            authErr.hidden = true;
            try {
                const res = await window.fetch('/api/session', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ token }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(readError(data, res.status));
                const retry = pendingAuthRetry;
                pendingAuthRetry = null;
                authDialog.close();
                if (typeof retry === 'function') await retry();
            } catch (err) {
                authErr.textContent = err instanceof Error ? err.message : String(err);
                authErr.hidden = false;
                authSubmit.disabled = false;
                authCancel.disabled = false;
            }
        });
    }

    // K47 R13/R14: card lifecycle buttons flip state in place without a page reload.
    const applyCardState = (card, running) => {
        const label = running ? 'Running' : 'Stopped';
        card.setAttribute('data-state', running ? 'running' : 'stopped');
        card.setAttribute('data-state-label', label.toLowerCase());
        const text = card.querySelector('[data-status] .status-text');
        if (text) text.textContent = label;
        for (const btn of card.querySelectorAll('.card-action')) {
            const action = btn.getAttribute('data-action');
            btn.hidden = running ? action === 'start' : action !== 'start';
        }
        updateCounts();
        applyFilters();
    };
    const applyCardPort = (card, port) => {
        const badge = card.querySelector('[data-port-badge]');
        const value = badge && badge.querySelector('[data-port-value]');
        if (!value) return;
        const pinned = badge.getAttribute('data-pinned-port');
        const shown = port || pinned;
        const label = shown ? 'Port ' + shown + (pinned ? ' (pinned)' : '') : 'Port not assigned';
        value.textContent = shown || '\u2014';
        badge.classList.toggle('badge-muted', !shown);
        badge.setAttribute('title', label);
        badge.setAttribute('aria-label', label);
    };
    const runCardAction = async (card, action, targetPath) => {
        const err = card.querySelector('[data-card-error]');
        const buttons = Array.from(card.querySelectorAll('.card-action'));
        if (err) {
            err.hidden = true;
            err.textContent = '';
        }
        for (const b of buttons) {
            b.disabled = true;
            b.setAttribute('aria-busy', 'true');
        }
        try {
            const res = await window.fetch('/api/projects/' + action, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ path: targetPath }),
            });
            if (res.status === 401 && authDialog) {
                openAuthModal(() => runCardAction(card, action, targetPath));
                return;
            }
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(readError(data, res.status));
            applyCardState(card, action !== 'stop');
            applyCardPort(card, action === 'stop' ? 0 : data.port);
        } catch (failure) {
            if (err) {
                err.textContent = failure instanceof Error ? failure.message : String(failure);
                err.hidden = false;
            }
        } finally {
            for (const b of buttons) {
                b.disabled = false;
                b.removeAttribute('aria-busy');
            }
        }
    };
    document.addEventListener('click', (e) => {
        const btn = e.target.closest('.card-action');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        const card = btn.closest('.project-card');
        if (!card) return;
        const action = btn.getAttribute('data-action');
        const targetPath = card.getAttribute('data-path') || '';
        if (!action || !targetPath) return;
        void runCardAction(card, action, targetPath);
    });

    const modal = document.getElementById('remove-modal');
    const modalName = document.getElementById('remove-name');
    const modalPath = document.getElementById('remove-path');
    const modalErr = document.getElementById('remove-error');
    const cancelBtn = document.getElementById('remove-cancel');
    const confirmBtn = document.getElementById('remove-confirm');
    if (modal && modalName && modalPath && modalErr && cancelBtn && confirmBtn) {
        let pending = null;
        let lastTrigger = null;
        const closeModal = () => {
            if (modal.open) modal.close();
        };
        modal.addEventListener('close', () => {
            modalErr.hidden = true;
            modalErr.textContent = '';
            confirmBtn.disabled = false;
            cancelBtn.disabled = false;
            if (lastTrigger && !(authDialog && authDialog.open)) lastTrigger.focus();
        });
        document.addEventListener('click', (e) => {
            const btn = e.target.closest('.card-remove');
            if (!btn) return;
            e.preventDefault();
            e.stopPropagation();
            lastTrigger = btn;
            pending = {
                path: btn.getAttribute('data-path') || '',
                host: btn.getAttribute('data-host') || undefined,
            };
            modalName.textContent = btn.getAttribute('data-name') || 'this project';
            modalPath.textContent = pending.path;
            modalErr.hidden = true;
            modal.showModal();
            cancelBtn.focus();
        });
        cancelBtn.addEventListener('click', closeModal);
        modal.addEventListener('click', (e) => {
            if (e.target === modal && !confirmBtn.disabled) closeModal();
        });
        const submitRemove = async (target) => {
            confirmBtn.disabled = true;
            cancelBtn.disabled = true;
            modalErr.hidden = true;
            try {
                const res = await window.fetch('/api/projects/remove', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(target),
                });
                if (res.status === 401 && authDialog) {
                    closeModal();
                    openAuthModal(() => submitRemove(target));
                    return;
                }
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(readError(data, res.status));
                closeModal();
                pending = null;
                try {
                    await refreshWorkspace();
                } catch {
                    window.location.reload();
                }
            } catch (err) {
                modalErr.textContent = err instanceof Error ? err.message : String(err);
                modalErr.hidden = false;
                confirmBtn.disabled = false;
                cancelBtn.disabled = false;
            }
        };
        confirmBtn.addEventListener('click', () => {
            if (!pending) return;
            void submitRemove(pending);
        });
    }
})();
</script>
</body>
</html>`;
}
