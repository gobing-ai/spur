import { describe, expect, it } from 'bun:test';
import {
    MCP_CLIENT_AGENTS,
    MCP_CLIENT_TRANSPORTS,
    type McpClientTarget,
    mcpDiscoverProbe,
    renderMcpClientConfig,
} from '../../src/services/mcp-client-config';

const live: McpClientTarget = {
    url: 'http://localhost:3070/mcp',
    auth: { envName: 'SPUR_MCP_TOKEN', tokenPresent: true },
};
const unset: McpClientTarget = {
    url: 'http://localhost:3070/mcp',
    auth: { envName: '', tokenPresent: false },
};

const parse = { json: JSON.parse, toml: Bun.TOML.parse, yaml: Bun.YAML.parse };

describe('renderMcpClientConfig', () => {
    // A client rejects or silently ignores a file its own format cannot parse.
    it('renders a parseable config that reaches the endpoint, for every agent and transport', () => {
        for (const target of [live, unset]) {
            for (const agent of MCP_CLIENT_AGENTS) {
                for (const transport of MCP_CLIENT_TRANSPORTS) {
                    const view = renderMcpClientConfig(target, agent, transport);
                    const parsed = JSON.stringify(parse[view.format](view.snippet));
                    expect(parsed).toContain(transport === 'http' ? live.url : '"--gateway"');
                    expect(parsed.includes('Authorization')).toBe(transport === 'http');
                }
            }
        }
    });

    it('allowlists the token variable Codex would otherwise filter from the bridge (K44 1450)', () => {
        const target = { ...live, auth: { envName: 'MY_TOKEN', tokenPresent: true } };
        const view = renderMcpClientConfig(target, 'codex', 'gateway-stdio');
        expect(view.configPath).toBe('~/.codex/config.toml');
        expect(view.snippet).toContain('args = ["mcp", "--gateway"]');
        expect(view.snippet).toContain(
            'env_vars = ["SPUR_GATEWAY_PORT", "SPUR_MCP_ENABLED", "SPUR_AUTH_TOKEN_ENV", "MY_TOKEN"]',
        );
    });

    it('uses each agent’s own tree', () => {
        const http = (agent: (typeof MCP_CLIENT_AGENTS)[number]) => {
            const view = renderMcpClientConfig(live, agent, 'http');
            return parse[view.format](view.snippet);
        };
        const headers = { Authorization: `Bearer \${SPUR_MCP_TOKEN}` };
        expect(http('gemini')).toEqual({ mcpServers: { spur: { httpUrl: live.url, headers } } });
        expect(http('generic')).toEqual({ mcpServers: { spur: { type: 'http', url: live.url, headers } } });
        expect(http('opencode')).toEqual({
            $schema: 'https://opencode.ai/config.json',
            mcp: { spur: { type: 'remote', url: live.url, headers } },
        });
        expect(http('openclaw')).toEqual({ mcp: { servers: { spur: { url: live.url, headers } } } });
        expect(http('grok')).toEqual({ mcp_servers: { spur: { enabled: true, url: live.url, headers } } });
        expect(http('omp')).toEqual({ mcp_servers: { spur: { url: live.url, headers } } });
        // dsh ignores an omp-shaped `mcp_servers` block (task 1457 R9).
        expect(http('deepseek')).toEqual([
            {
                id: 'spur',
                name: '@deepseek-ai/dsh-mcp-client',
                config: { serverName: 'spur', transport: 'streamable-http', url: live.url, headers },
            },
        ]);
    });

    it('steers clients on the older MCP revision to the stdio bridge', () => {
        for (const agent of ['claude', 'codex', 'pi'] as const) {
            expect(renderMcpClientConfig(live, agent, 'http').transportNote).toContain('stdio bridge');
        }
        expect(renderMcpClientConfig(live, 'gemini', 'http').transportNote).toContain('2026-07-28');
    });

    it('names the variable, and offers an export command only when it is unset and a valid name', () => {
        const set = renderMcpClientConfig(live, 'claude', 'http');
        expect(set.authNote).toContain('SPUR_MCP_TOKEN');
        expect(set.exportCommand).toBeNull();
        const unset = { ...live, auth: { envName: 'SPUR_MCP_TOKEN', tokenPresent: false } };
        const view = renderMcpClientConfig(unset, 'claude', 'http');
        expect(view.exportCommand).toBe('export SPUR_MCP_TOKEN="$(openssl rand -hex 32)"');
        expect(view.authNote).toContain('not set');
        const hostile = { ...live, auth: { envName: 'X;rm -rf ~', tokenPresent: false } };
        expect(renderMcpClientConfig(hostile, 'claude', 'http').exportCommand).toBeNull();
    });
});

describe('mcpDiscoverProbe', () => {
    it('sends the authorization header from the configured token variable', () => {
        expect(mcpDiscoverProbe(live)).toContain(`Authorization: Bearer \${SPUR_MCP_TOKEN}`);
        expect(mcpDiscoverProbe(unset)).toContain('Authorization: Bearer');
        expect(mcpDiscoverProbe(unset)).toContain('<ENV_NAME>');
    });

    it('sends the protocol headers the endpoint refuses a request without', () => {
        expect(mcpDiscoverProbe(live)).toContain('Mcp-Protocol-Version: 2026-07-28');
        expect(mcpDiscoverProbe(live)).toContain('Mcp-Method: server/discover');
    });
});
