/**
 * Copyable MCP client configs for the gateway endpoint (task 1697, feature A89).
 *
 * Every view names the endpoint and the VARIABLE holding the token — never a value, because no
 * caller of this module is given one.
 */

/** Where a client connects, and which credential the endpoint checks. */
export interface McpClientTarget {
    url: string;
    auth: { envName: string; tokenPresent: boolean; allowUnauthenticated?: boolean };
}

/** The agents with a verified native MCP config format, in display order (1449 R3). */
export const MCP_CLIENT_AGENTS = [
    'claude',
    'codex',
    'gemini',
    'pi',
    'omp',
    'opencode',
    'grok',
    'openclaw',
    'deepseek',
    'generic',
] as const;
/** One agent with a verified native MCP config format. */
export type McpClientAgent = (typeof MCP_CLIENT_AGENTS)[number];

/** How a client reaches the endpoint: the stdio bridge, or MCP over HTTP directly. */
export const MCP_CLIENT_TRANSPORTS = ['gateway-stdio', 'http'] as const;
/** One way a client reaches the endpoint. */
export type McpClientTransport = (typeof MCP_CLIENT_TRANSPORTS)[number];

/** One rendered client config: the snippet plus the guidance that makes it actionable. */
export interface McpClientConfigView {
    agent: McpClientAgent;
    label: string;
    format: 'json' | 'toml' | 'yaml';
    configPath: string;
    snippet: string;
    transportNote: string;
    authNote: string;
    /** The `export` line to run first when a required token is unset; null when nothing is missing. */
    exportCommand: string | null;
}

/** The stdio bridge to the gateway endpoint on this machine. */
export const GATEWAY_MCP_COMMAND = 'spur mcp --gateway';

const [BRIDGE_COMMAND = '', ...BRIDGE_ARGS] = GATEWAY_MCP_COMMAND.split(' ');

const AGENTS: Record<McpClientAgent, { label: string; format: McpClientConfigView['format']; path: string }> = {
    claude: { label: 'Claude Code', format: 'json', path: '~/.claude.json (or .mcp.json)' },
    codex: { label: 'Codex', format: 'toml', path: '~/.codex/config.toml' },
    gemini: { label: 'Gemini CLI', format: 'json', path: '~/.gemini/settings.json' },
    pi: { label: 'pi', format: 'json', path: '.pi/mcp.json' },
    omp: { label: 'omp', format: 'yaml', path: '~/.omp/agent/config.yml' },
    opencode: { label: 'OpenCode', format: 'json', path: 'opencode.json' },
    grok: { label: 'Grok CLI', format: 'toml', path: '.grok/config.toml' },
    openclaw: { label: 'OpenClaw', format: 'json', path: '~/.openclaw/openclaw.json' },
    deepseek: { label: 'dsh', format: 'yaml', path: '~/.dsh/profiles/headless/cordis.patch.yml' },
    generic: { label: 'Generic HTTP', format: 'json', path: 'any MCP 2026-07-28 client' },
};

/** Clients whose MCP revision predates 2026-07-28; the endpoint refuses their direct HTTP entry. */
const LEGACY_REVISION_AGENTS: readonly McpClientAgent[] = ['claude', 'codex', 'pi'];

const isEnvName = (value: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);

/** The `Authorization` value, or null when the endpoint admits callers without a token. */
function authorization({ auth }: McpClientTarget): string | null {
    if (auth.allowUnauthenticated === true && !auth.tokenPresent) return null;
    return `Bearer \${${isEnvName(auth.envName) ? auth.envName : '<ENV_NAME>'}}`;
}

/** What the credential variable is, and the one command that sets it. */
function authGuidance(target: McpClientTarget): { authNote: string; exportCommand: string | null } {
    const { envName, tokenPresent } = target.auth;
    if (authorization(target) === null)
        return {
            authNote: 'No Authorization header: server.mcp.allowUnauthenticated admits callers without a token.',
            exportCommand: null,
        };
    if (envName === '')
        return {
            authNote:
                'No credential is configured: set server.mcp.authEnv to the NAME of an environment variable holding the token.',
            exportCommand: null,
        };
    const note = `${envName} names an environment variable. The token value is never stored in the config or shown here.`;
    if (tokenPresent) return { authNote: note, exportCommand: null };
    return {
        authNote: `${note} It is not set in the gateway's environment yet: export it for the gateway and the client, then restart the gateway.`,
        exportCommand: isEnvName(envName) ? `export ${envName}="$(openssl rand -hex 32)"` : null,
    };
}

function jsonSnippet(agent: McpClientAgent, url: string | null, auth: string | null): string {
    const headers = auth === null ? undefined : { Authorization: auth };
    const spur = ((): object => {
        if (agent === 'opencode')
            return url === null
                ? { type: 'local', command: [BRIDGE_COMMAND, ...BRIDGE_ARGS] }
                : { type: 'remote', url, headers };
        if (url === null) return { command: BRIDGE_COMMAND, args: BRIDGE_ARGS };
        if (agent === 'openclaw') return { url, headers };
        return agent === 'gemini' ? { httpUrl: url, headers } : { type: 'http', url, headers };
    })();
    const root =
        agent === 'opencode'
            ? { $schema: 'https://opencode.ai/config.json', mcp: { spur } }
            : agent === 'openclaw'
              ? { mcp: { servers: { spur } } }
              : { mcpServers: { spur } };
    return JSON.stringify(root, null, 2);
}

function tomlSnippet(agent: McpClientAgent, url: string | null, auth: string | null, envName: string): string {
    // JSON string escaping is valid for a TOML basic string, and a JSON string array for a TOML array.
    const array = (values: string[]): string => `[${values.map((value) => JSON.stringify(value)).join(', ')}]`;
    const lines = ['[mcp_servers.spur]', 'enabled = true'];
    if (url !== null) {
        lines.push(`url = ${JSON.stringify(url)}`);
        if (auth !== null) lines.push('[mcp_servers.spur.headers]', `Authorization = ${JSON.stringify(auth)}`);
        return lines.join('\n');
    }
    lines.push(`command = ${JSON.stringify(BRIDGE_COMMAND)}`, `args = ${array(BRIDGE_ARGS)}`);
    // Codex filters the bridge's environment, so every variable the bridge reads must be allowlisted.
    if (agent === 'codex')
        lines.push(
            `env_vars = ${array(['SPUR_GATEWAY_PORT', 'SPUR_MCP_ENABLED', 'SPUR_MCP_AUTH_ENV', envName || 'SPUR_MCP_TOKEN'])}`,
        );
    return lines.join('\n');
}

function yamlSnippet(agent: McpClientAgent, url: string | null, auth: string | null): string {
    const dsh = agent === 'deepseek';
    // A dsh profile patch is an array of loader entries, one `@deepseek-ai/dsh-mcp-client` per server.
    const lines = dsh
        ? ['- id: spur', "  name: '@deepseek-ai/dsh-mcp-client'", '  config:', '    serverName: spur']
        : ['mcp_servers:', '  spur:'];
    if (dsh) lines.push(`    transport: ${url === null ? 'stdio' : 'streamable-http'}`);
    if (url === null) {
        lines.push(`    command: ${BRIDGE_COMMAND}`, '    args:', ...BRIDGE_ARGS.map((arg) => `      - ${arg}`));
    } else {
        lines.push(`    url: ${url}`);
        if (auth !== null) lines.push('    headers:', `      Authorization: ${JSON.stringify(auth)}`);
    }
    return lines.join('\n');
}

/** Render one agent's config, in its own native format, for one transport. */
export function renderMcpClientConfig(
    target: McpClientTarget,
    agent: McpClientAgent,
    transport: McpClientTransport,
): McpClientConfigView {
    const { label, format, path } = AGENTS[agent];
    const url = transport === 'http' ? target.url : null;
    const auth = authorization(target);
    const snippet =
        format === 'json'
            ? jsonSnippet(agent, url, auth)
            : format === 'toml'
              ? tomlSnippet(agent, url, auth, target.auth.envName)
              : yamlSnippet(agent, url, auth);
    const transportNote =
        url === null
            ? `Runs ${GATEWAY_MCP_COMMAND}, the stdio bridge to the gateway on the client's own machine.`
            : LEGACY_REVISION_AGENTS.includes(agent)
              ? `${label} speaks an MCP revision before 2026-07-28, so this endpoint refuses its direct HTTP entry. Use the stdio bridge.`
              : 'Speaks MCP over HTTP directly. The client must support protocol 2026-07-28 or newer.';
    return { agent, label, format, configPath: path, snippet, transportNote, ...authGuidance(target) };
}

/** A `server/discover` request that proves the endpoint answers; the shell expands the token variable. */
export function mcpDiscoverProbe(target: McpClientTarget): string {
    const auth = authorization(target);
    return [
        `curl -s -X POST '${target.url}' \\`,
        ...(auth === null ? [] : [`  -H "Authorization: ${auth}" \\`]),
        `  -H 'Content-Type: application/json' \\`,
        `  -H 'Mcp-Protocol-Version: 2026-07-28' \\`,
        `  -H 'Mcp-Method: server/discover' \\`,
        `  -d '{"jsonrpc":"2.0","id":1,"method":"server/discover"}'`,
    ].join('\n');
}
