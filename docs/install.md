# Install Spur with your coding agent

> Follow this guide to set up Spur for this repository and my coding agent. Verify the CLI, the
> agent's MCP entry and the live tool list. Tell me which checks passed and which need my input.

Run the steps from the Git repository root. Start by checking `spur --version`,
`superskill --version`, and whether `.spur/config.yaml` already exists. Reuse a working install
that supports the commands below and preserve existing project and agent settings.

## 1. Install and initialize

Run these steps on macOS, Linux or inside the WSL distribution where the coding agent runs.
Verify `git --version` and `curl --version`. Add the user bin directories to the shell and
to the environment that launches the coding agent. Put them before the system directories
because Linux also ships an unrelated `sg` command.

```sh
export PATH="$HOME/.local/bin:${BUN_INSTALL:-$HOME/.bun}/bin:$PATH"
```

### Bun packages and coding-agent adapters

Install [Bun](https://bun.com/docs/installation) if needed. These commands use Bun's default
global package directory. If your Bun configuration changes the directory, use the actual
package roots containing `.claude-plugin/marketplace.json`.

```sh
bun add -g @gobing-ai/superskill @gobing-ai/spur
marketplace="${BUN_INSTALL:-$HOME/.bun}/install/global/node_modules/@gobing-ai"
superskill install cc --verbose --magent team-stark-children --marketplace "$marketplace/superskill"
superskill install sp --verbose --marketplace "$marketplace/spur"
spur self install --with rg --with sg --with kev --daemon --json   # drop --daemon off macOS
```

The two Superskill commands install agent adapters. `team-stark-children` also installs a
main-agent configuration, so omit the `cc` command if you need to preserve an existing persona
or already have the shared skills you want. To limit the `sp` install to your agent, add
`--targets <target>` using a target from `superskill install --help`. Alternatively,
`spur self install --with rg --with sg --with kev --with sp-plugin --json` can delegate `sp`
installation to Superskill using the bundled marketplace.

### Standalone binary

On macOS or Linux (including WSL), the shell installer checks the binary's release checksum,
seeds machine defaults and requests ripgrep, ast-grep and Kev setup. On macOS it also installs
the gateway LaunchAgent ([§2.2](#22-keep-the-gateway-running)); set `SPUR_INSTALL_DAEMON=0` to skip it. It uses your existing
tools where possible and returns a nonzero exit if a selected step needs attention.

```sh
curl -fsSL https://raw.githubusercontent.com/gobing-ai/spur/main/scripts/install.sh | sh
```

To install the binary and seeds only, download the script and use
`SPUR_INSTALL_SEARCH=0 SPUR_INSTALL_KEV=0 SPUR_INSTALL_DAEMON=0 sh ./install.sh`. Install the Bun packages and
adapters above when you want to connect a coding agent. See the
[standalone release and installer options](../apps/cli/README.md#if-you-dont-have-bun--standalone-binary).

### Dependencies, credentials and readiness

- Check `rg --version` for `ripgrep` and `sg --version` for `ast-grep`. On macOS with
  [Homebrew](https://brew.sh/), `brew install ripgrep ast-grep` provides both. On Ubuntu/Debian/WSL, use
  `sudo apt-get update && sudo apt-get install -y ripgrep` if the noninteractive installer
  needs privileges. After Kev setup provides uv, `uv tool install ast-grep-cli` installs
  the Linux `sg`; make sure `~/.local/bin` is ahead of `/usr/bin`. See
  [ripgrep installation](https://github.com/BurntSushi/ripgrep#installation) for other Linux distributions, and
  [ast-grep installation](https://ast-grep.github.io/guide/quick-start.html#installation).
- Fresh Spur configs use `kev-local`. Setup reuses a reachable `KEV_BASE_URL` or installs
  [Kev 0.8B](https://github.com/jaredpalmer/kev/releases/tag/kev-1.0) on
  `http://127.0.0.1:8008`. It uses [uv](https://docs.astral.sh/uv/getting-started/installation/)
  for Python and downloads the model on first start. macOS uses a user LaunchAgent.
  Linux/WSL starts a background process with `flock` from util-linux. Rerun
  `spur self install --with kev` after that process stops or WSL shuts down. For a slow
  initial download, inspect the Kev logs printed by setup and retry. A local Kev install
  needs no API key. For an existing authenticated Kev server, supply `KEV_BASE_URL` and
  `KEV_API_KEY` through your environment or `~/.config/spur/.env`.
  In a source checkout, `scripts/install-kev.sh` links to the [CLI's Kev installer](../apps/cli/src/config/install-kev.sh).
  Installed copies of Spur embed that same script and run it through `spur self install --with kev`.
- Install and sign in to the coding agent you use. Hosted decision makers require their own
  credentials only when selected. For example, TypeSafe uses `TYPESAFE_API_KEY`; see
  [enable Jev in Spur](help/how_to_enable_jev_in_spur.md). Let the operator enter secrets in
  the provider's login flow or local env file. Keep them out of logs, YAML and reports.
- `zg` is optional for hybrid search. Run `spur self install --with zg` if you use it.
  Spur uses native HTTP+JSON for A2A and needs no external `a2a` command.

If `.spur/config.yaml` is missing, run:

```sh
spur self init --minimal --json
```

From the project root, run `spur self status --json`, `spur agent doctor --json` and
`spur decision status --probe --json`. Inspect `probes` for the effective maker and whether it served a live answer.
A fallback result means the configured maker still needs attention. For MCP,
register the repo locally if its path is absent from `spur projects list --json`:

```sh
spur projects add . --json
```

## 2. Connect the coding agent

Every agent reaches Spur the same way: a `spur` MCP entry that runs `spur mcp --gateway`, a stdio
bridge in front of the local gateway's `/mcp`. The bridge resolves `http://localhost:<port>/mcp`
from `server.gateway` and reads the bearer from the variable `server.auth.tokenEnv` names, so no
token ever lands in an agent config file. Set up the machine once (2.1–2.2), then add the entry
to each agent you use (2.3).

### 2.1 Machine config

`spur self install` seeds `~/.config/spur/config.yaml` from the shipped default when the file is
absent. That default enables MCP and requires a token, so the same run generates `SPUR_MCP_TOKEN` in
`~/.config/spur/.env` (mode 600) unless one is already there or exported. A fresh machine needs no
exports. If the file predates this, add (or compare against) the `server` block
from [`config/config.global.yaml`](../config/config.global.yaml):

```yaml
server:
    auth:
        tokenEnv: SPUR_MCP_TOKEN  # the NAME of the unified operator token variable, never the token
    mcp:                          # drives the gateway root /mcp AND each project's /<prefix>/mcp
        enabled: true
    a2a:                          # enable for installs that receive fleet work
        enabled: false
    # gateway:
    #     port: 3000             # set only when 3000 is taken; the bridge reads the same value
```

One MCP block and one token cover both MCP endpoints: the gateway checks the bearer at its root
`/mcp` and forwards the same token to each project's loopback `/mcp`
([project gateway](design/project-gateway.md)). A leftover `server.gateway.mcp` block from an older
release is ignored; delete it.

`server.a2a` is the fleet surface a member exposes for other Spur installs
([A2A member transport](design/a2a-member-transport.md)): with `enabled: true` a peer can send
SpurOp work to a member's inbox over HTTP+JSON. It is **off unless the block enables it** and is
authenticated by the same unified operator token as MCP.

Upgrading from v0.4.78 or earlier: there is no warning release. Retired settings stop startup, and local
`/api/*` calls need a credential unless you set `server.auth.localApi: warn`.

Existing configs are never rewritten: G94 rejects the retired per-surface keys
`server.mcp.authEnv`, `server.a2a.authEnv`, `server.mcp.allowUnauthenticated`,
`server.a2a.allowUnauthenticated` and `server.allowUnauthenticatedApi` at load (and the
`SPUR_MCP_AUTH_ENV` / `SPUR_A2A_AUTH_ENV` variables when present), naming every file, key and
replacement. Migrate to `server.auth.tokenEnv` and `server.auth.localApi`, put the operator token
value in `~/.config/spur/.env` (the machine-wide env file the CLI and the LaunchAgent gateway both
read), and restart the gateway:

```sh
openssl rand -hex 32
# Privately save the generated value as SPUR_MCP_TOKEN=<value> in ~/.config/spur/.env.
chmod 600 ~/.config/spur/.env
```

An enabled MCP/A2A surface with no declared `server.auth.tokenEnv` fails the config load rather
than accepting everyone, and an unset or empty token value fails closed at request time
([`packages/config/src/index.ts`](../packages/config/src/index.ts)).

An explicit shell export still wins over the file, which is handy for a one-off session.

Process variables (`SPUR_GATEWAY_PORT`, `SPUR_MCP_ENABLED`, `SPUR_AUTH_TOKEN_ENV`) override the file
for one session. Config and env are read at startup, so restart the gateway after editing either.

### 2.2 Keep the gateway running

On macOS, install the LaunchAgent once so the gateway starts at login (the shell installer and
the Bun command in step 1 already do this):

```sh
spur self install --daemon --json
```

The LaunchAgent uses `server.gateway.port` from the YAML (default 3000). To change the port,
change that setting and rerun the command; the bridges read the same setting. Rerunning is
idempotent: an unchanged plist is left alone, a changed one is reloaded.

On macOS, Spur keeps two user LaunchAgents running. Check both after setup or a reboot:

| LaunchAgent | Installed by | Serves |
| --- | --- | --- |
| `ai.gobing.spur.gateway` | `spur self install --daemon` | the gateway, which starts project servers and their schedulers |
| `ai.gobing.kev.serve` | `spur self install --with kev` | the local Kev decision maker on `127.0.0.1:8008` |

```sh
launchctl list | grep ai.gobing                      # both listed with a PID
spur self status --json                              # gateway daemon state
curl -fsS http://127.0.0.1:8008/v1/models >/dev/null && echo kev-ready
```

Both plists are generated, so reinstall with the commands above instead of copying or editing
them. Two pitfalls:

- **Credentials:** keep keys such as `TYPESAFE_API_KEY` in `~/.config/spur/.env`, never in a
  plist, crontab or shell profile. Every `spur` process reads that file at startup, but a
  variable that is already set wins, and an empty value counts as set. One `TYPESAFE_API_KEY=`
  in a job's environment hides the file and turns every TypeSafe decision into a fallback.
  `spur decision status` checks the shell you run it from, not the LaunchAgent's environment.
- **Kev model cache on an external drive:** if `~/.cache/huggingface` points to a volume under
  `/Volumes`, macOS asks for permission the first time Kev reads it from launchd. Until someone
  allows it on that Mac's screen, Kev hangs at startup without logging anything. Allow Python
  under System Settings → Privacy & Security → Files and Folders → Removable Volumes (or grant
  Full Disk Access), then run `launchctl kickstart -k gui/$(id -u)/ai.gobing.kev.serve`.

Elsewhere, or for a one-off session, run it in the background of the shell that launches your
agents and wait for its startup message:

```sh
spur self serve --gateway --no-open &
```

A startup line beginning `config: project config could not be loaded` means the YAML did not
parse; fix it before going on, or the gateway runs with every surface off.

### 2.3 Add the agent entry

Use the adapter installation from step 1. Superskill translates the
[plugin MCP manifest](../plugins/sp/mcp.json) into each target's native config and is idempotent.
Inspect the target file it wrote. Add the entry by hand only where Superskill generated none, and
keep any other servers already in that file.

All entries run the same command. Transport verdicts come from the
[MCP agent adoption matrix](design/mcp-agent-adoption.md); only omp passed direct HTTP, because
Spur accepts HTTP revisions `2026-07-28` and newer, so use the stdio bridge everywhere else.

| Agent | Native file (user / project) | Entry key | Observed verdict |
| --- | --- | --- | --- |
| Claude Code | native `sp` plugin; else `~/.claude.json` / `.mcp.json` | `mcpServers.spur` | plugin connected (1417); matrix: cli-only |
| Codex CLI | `~/.codex/config.toml` | `[mcp_servers.spur]` + `env_vars` | mcp-stdio-bridge |
| Gemini CLI | `~/.gemini/settings.json` / `.gemini/settings.json` | `mcpServers.spur` | unobserved (account error) |
| pi | `~/.pi/agent/mcp.json` / `.pi/mcp.json` (trusted projects) | `mcpServers.spur` | mcp-stdio-bridge |
| omp | `~/.omp/agent/config.yml` | `mcp_servers.spur` | mcp-http (stdio also passes) |
| OpenCode | `~/.config/opencode/opencode.json` / `opencode.json` | `mcp.spur` | unobserved (provider balance) |
| Grok CLI | `~/.grok/config.toml` / `.grok/config.toml` | `[mcp_servers.spur]` | unobserved (no request) |
| OpenClaw | `~/.openclaw/openclaw.json` | `mcp.servers.spur` | unobserved (provider auth) |
| Antigravity | `~/.gemini/antigravity/mcp_config.json` / `~/.gemini/config/mcp_config.json` / `.agents/mcp_config.json` | `mcpServers.spur` | unobserved (stdio only expected) |
| Hermes | `~/.hermes/config.yaml` / `.hermes/config.yaml` | `mcp_servers.spur` | unobserved (stdio only expected) |

"Unobserved" means the harness never reached MCP on that client, not that its MCP support is
missing; the entry below is the format the harness injected. These are the same snippets the
Board shows under **Integrations › MCP › Client config**.

Claude Code, Gemini CLI, pi (and any `mcpServers` JSON client):

```json
{
  "mcpServers": {
    "spur": { "command": "spur", "args": ["mcp", "--gateway"] }
  }
}
```

Codex filters the child environment, so allowlist the variables the bridge reads. Use your own
token variable name in place of `SPUR_MCP_TOKEN` if you changed `server.auth.tokenEnv`:

```toml
[mcp_servers.spur]
enabled = true
command = "spur"
args = ["mcp", "--gateway"]
env_vars = ["SPUR_GATEWAY_PORT", "SPUR_MCP_ENABLED", "SPUR_AUTH_TOKEN_ENV", "SPUR_MCP_TOKEN"]
```

Grok CLI uses the same TOML without `env_vars`. omp (YAML):

```yaml
mcp_servers:
  spur:
    command: spur
    args:
      - mcp
      - --gateway
```

omp may instead use `url: http://localhost:3000/mcp` directly, plus
`headers: { Authorization: "Bearer ${SPUR_MCP_TOKEN}" }` when tokens are required.

OpenCode:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "spur": { "type": "local", "command": ["spur", "mcp", "--gateway"] }
  }
}
```

OpenClaw:

```json
{
  "mcp": {
    "servers": {
      "spur": { "command": "spur", "args": ["mcp", "--gateway"] }
    }
  }
}
```

`spur` must be on the PATH the agent launches children with; if it is not, put the absolute path
from `command -v spur` in `command`. Start a fresh agent session after adding the entry. The Board's
**Integrations › MCP** readiness pins show, per agent, whether the binary is installed, the entry is
valid (`configured` / `misconfigured`) and the gateway has seen its calls (`active`); they read the
same files and change nothing.

## 3. Verify the live catalog

Run these probes from a shell with the same environment as the agent. They use the same bridge as the installed
agent entry. Inspect the JSON-RPC response for a `result` or `error`.

```sh
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' |
  spur mcp --gateway

printf '%s\n' '{"jsonrpc":"2.0","id":2,"method":"server/discover"}' |
  spur mcp --gateway
```

`tools/list` returns all advertised tools in `result.tools`. For a list of names, pipe the response
through `jq -r '.result.tools[].name'` if jq is available. The built-in `sp_*` tools appear once
with a required `project` selector. The remaining entries come from opted-in workflows in
registered local projects. Listing leaves project servers stopped. `server/discover` returns
the local project names, prefixes and namespaces in `result.projects` and reports namespace
collisions and remote-project exclusions in `result.diagnostics`.

To verify a downstream tool, give its project one depth-one `plugins/<plugin>/plugin.json` with
a unique `name` matching `^[a-z][a-z0-9]{1,15}$`. Set `metadata.mcp.expose: true` as nested YAML
keys on an existing workflow you intend to expose. Run `spur workflow validate <file> --json`
from that project, then rerun `tools/list`. For example, namespace `acme` and workflow
`release-check` produce `acme_release_check`. Use distinct manifest names
and leave the shared `SPUR_MCP_NAMESPACE` override unset for multi-project discovery. See the
[workflow tool contract](design/embedded-mcp-server.md#4-tools-and-resources) for workflow roots
and validation rules.

Check whether the fresh agent session sees the tools. Call `sp_task_list` with `project` set to the
registered name or prefix to confirm end-to-end routing.

To expose a project-owned `plugins/<namespace>/mcp-tools.yaml` tool to a scoped caller, review its
fixed executable and all argument variants, add an explicit `effect: read` or `effect: write` that
matches its annotations, and issue that caller the matching `mcp:read` or `mcp:write` scope (plus an
applicable project restriction when limited). An entry without an effect stays operator-only for
scoped callers and its hints grant no access; there is no automatic migration, and manifest
executables remain operator-trusted same-user subprocesses (not sandboxed, ADR-152). See the
[scoped manifest delegation](design/embedded-mcp-server.md#scoped-manifest-delegation-b94) contract
for the permission matrix, opt-in migration and trust assumptions. The bridge supports discovery and calls
from legacy stdio clients. If the agent does not expose the tools, check its MCP config and
startup diagnostics, then use the
[Spur CLI equivalents](../plugins/sp/skills/spur-cli/references/mcp-tools.md) if needed.

Report the installed versions, project path, whether the agent entry was generated, the tool
names and any discovery diagnostics. Record agent-session availability separately from the
bridge check. Omit credentials from the report.
