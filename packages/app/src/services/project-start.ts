import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { getEnvVar, getEnvVars } from '@gobing-ai/spur-config';
import type { ProjectEntry } from '@gobing-ai/spur-config/loader';
import { APIClient } from '@gobing-ai/ts-infra';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { GATEWAY_LABEL, type GatewayDaemonDeps, gatewayDaemonStatus } from './gateway-daemon';
import { loopbackAuthHeaders } from './loopback-client';
import { createPsProcessIdentityReader, type ProcessFingerprint, type ProcessIdentityReader } from './process-identity';
import { findListeningPid, isPortAvailable } from './project-process';
import { isLocalHost, isPidAlive, isPortLive, normalizeProjectPath, ProjectRegistry } from './project-registry';
import { shQuoteStrict as shQuote } from './shell-quote';
import { readSupervisorLedger, userGatewayLedgerPath, writeSupervisorLedger } from './supervisor-ledger';

/** Result of starting (or attaching to) a registered project serve instance. */
export interface ProjectStartResult {
    name: string;
    path: string;
    port: number;
    running: true;
    url: string;
    alreadyRunning: boolean;
}

/**
 * Minimal child handle required by start polling.
 *
 * Detached daemons are launched via ProcessExecutor + `nohup … &` (no direct
 * Bun.spawn). The shell exits immediately; `exitCode` on this handle stays
 * `null` and readiness is observed via port health polls.
 */
export interface DetachedServeChild {
    readonly exitCode: number | null;
    unref(): void;
}

/** Options accepted by the detached serve spawn seam. */
export interface DetachedServeSpawnOptions {
    cwd?: string;
    detached?: boolean;
    stdio?: ['ignore', 'ignore', 'ignore'];
    env?: NodeJS.ProcessEnv;
}

/**
 * Spawn function for detached `spur self serve`.
 *
 * May be sync or async. Tests inject a fake — never reassign global `Bun.spawn`
 * (on Bun, execa/ProcessExecutor is Bun.spawn under the hood).
 */
export type DetachedServeSpawn = (
    cmd: string[],
    options: DetachedServeSpawnOptions,
) => DetachedServeChild | Promise<DetachedServeChild>;

/** Options for starting a registered project serve instance. */
export interface ProjectStartOptions {
    /**
     * The exact registry entry to adopt or start, when the caller already resolved it (the gateway
     * resolves an entry from its prefix). Skips the host-blind name/path lookup, so a second entry
     * for the same path on another host can never supply the port for this one.
     */
    entry?: ProjectEntry;
    /** Explicit bind port; otherwise allocate from the registry free-port band. */
    port?: number;
    /** Health-poll attempts (default 100 ≈ 10s at 100ms). */
    pollAttempts?: number;
    /** Delay between health polls in ms (default 100). */
    pollIntervalMs?: number;
    /**
     * Injectable spawn for tests.
     * Defaults to ProcessExecutor-backed detached daemon launch.
     */
    spawn?: DetachedServeSpawn;
    /**
     * Injectable owner-adoption probe for tests: the port the project's live owner-claim holder
     * actually serves, or null when no live serving owner exists. Defaults to
     * {@link defaultResolveOwnerPort} (owner-claim read + lsof + health probe).
     */
    resolveOwnerPort?: (projectRoot: string) => Promise<number | null>;
    /**
     * Ports a spawned serve must never take — the project gateway holds one fixed port and the
     * band probe would otherwise hand it to the first serve that starts after a gateway stop.
     */
    reservedPorts?: ReadonlySet<number>;
    /**
     * Fingerprint of the spawning owner process (1520 R1), or `null` when started detached
     * on behalf of a user CLI (`ownerPid: null`).
     */
    owner?: ProcessFingerprint | null;
    /** Label recorded in `SupervisedEntry.startedBy` (defaults to `'gateway'` when owned, else `'cli'`). */
    startedBy?: string;
    /** Injectable identity reader for tests (defaults to `createPsProcessIdentityReader()`). */
    identityReader?: ProcessIdentityReader;
    /** Injectable served-PID lookup for tests (defaults to `readOwnerClaimPid`). */
    resolveServedPid?: (projectRoot: string) => number | null;
}

/** Flatten process env to string map for ProcessExecutor. */
function flattenEnv(env: NodeJS.ProcessEnv): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(env)) {
        if (value !== undefined) out[key] = value;
    }
    return out;
}

/**
 * Windows detached-launch spec.
 *
 * argv never appears on a command line here: cmd.exe expands %VAR% (and !VAR! under
 * delayed expansion) and the argv escaping child_process.spawn applies on win32 rewrites
 * embedded `"` to `\"`, which cmd.exe does not honor. Each element is handed to the
 * daemon as SPUR_SERVE_ARG_<i> and referenced from PowerShell, which performs no %
 * expansion.
 *
 * The daemon is created with PowerShell `Start-Process`, not `cmd /c start /b`: `start` forwards
 * cmd's whole inheritable handle table, so the daemon keeps a duplicate of the stdout pipe belonging
 * to whoever piped `spur projects start`. cmd exits, but that pipe never reaches EOF, so a buffered
 * caller (execa under the CLI, pwsh `| Out-String` above it) waits on it forever — measured on
 * windows-latest: `start /b` closed the caller stream only when the child died (14.2s for a 12s
 * child), Start-Process closed it in 0.42s while the daemon kept running. Start-Process hands the
 * daemon none of our std handles, and no shell parses its argv.
 *
 * @throws if a value cannot survive the handoff: a .cmd/.bat launcher (a batch
 * interpreter re-expands %) or `"` in any argument (the spec keeps argv quote-free).
 */
export function buildWindowsDetachedServeLaunch(cmd: readonly string[]): {
    command: string;
    args: string[];
    env: Record<string, string>;
} {
    const launcher = cmd[0];
    if (launcher === undefined) {
        throw new Error('detached serve launch: command must not be empty');
    }
    if (/\.(cmd|bat)$/i.test(launcher)) {
        throw new Error(`detached serve launch: batch launcher ${launcher} re-expands %; use the bun executable`);
    }
    const env: Record<string, string> = {};
    for (const [i, arg] of cmd.entries()) {
        if (arg.includes('"')) {
            throw new Error(`detached serve launch: argument ${i} contains '"', which the launch spec cannot carry`);
        }
        env[`SPUR_SERVE_ARG_${i}`] = arg;
    }
    const runArgs = cmd
        .slice(1)
        .map((_, i) => `$env:SPUR_SERVE_ARG_${i + 1}`)
        .join(',');
    return {
        command: 'powershell.exe',
        args: [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            `Start-Process -FilePath $env:SPUR_SERVE_ARG_0 -ArgumentList @(${runArgs}) -WindowStyle Hidden`,
        ],
        env,
    };
}

/**
 * Default production spawn: ProcessExecutor runs `nohup <cmd> &` so the serve
 * daemon outlives the CLI without a direct Bun.spawn / child_process call.
 * On Windows, argv reaches the daemon via SPUR_SERVE_ARG_<i> env vars read by
 * PowerShell Start-Process (see the builder above for why).
 *
 * The daemon must also inherit none of the caller's stdio on win32: POSIX
 * redirects to /dev/null, and Start-Process creates the daemon with a fresh
 * handle table. Without that isolation a daemon keeps a duplicate of the
 * stdout pipe of any caller that piped `projects start` (pwsh `| Out-String`,
 * execa's buffered run inside the CLI), so the pipe never reaches EOF and the
 * caller waits forever — the CLI appears to hang with zero output.
 */
export const defaultDetachedServeSpawn: DetachedServeSpawn = async (cmd, options) => {
    const executor = new NodeProcessExecutor();
    // nohup + background: PE waits only for the shell, which exits immediately.
    // macOS and Linux both ship nohup; Windows uses Start-Process (env handoff above).
    const windowsLaunch = process.platform === 'win32' ? buildWindowsDetachedServeLaunch(cmd) : undefined;
    // POSIX daemons log to the project's `.spur/run/serve-spawn.log` (append) so a boot failure
    // (e.g. an owner-claim refusal) is diagnosable — the launch's caller reads the fresh tail
    // into its error. Windows keeps the /dev/null-equivalent isolation (no log capture there).
    const logFile = options.cwd !== undefined ? join(options.cwd, '.spur', 'run', 'serve-spawn.log') : undefined;
    const shell = windowsLaunch ?? {
        command: '/bin/sh',
        args: [
            '-c',
            // `;`, never `&&`: `a && b &` backgrounds the whole list in a subshell that keeps our
            // stdout pipe open for the daemon's lifetime, so this run (and /api/projects/start) hangs.
            logFile !== undefined
                ? `mkdir -p ${shQuote(join(options.cwd ?? '', '.spur', 'run'))}; nohup ${cmd.map(shQuote).join(' ')} </dev/null >>${shQuote(logFile)} 2>&1 &`
                : `nohup ${cmd.map(shQuote).join(' ')} </dev/null >/dev/null 2>&1 &`,
        ],
    };
    await executor.run({
        command: shell.command,
        args: shell.args,
        ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
        env: { ...flattenEnv(options.env ?? getEnvVars()), ...windowsLaunch?.env },
        forceBuffered: true,
        rejectOnError: false,
    });
    return { exitCode: null, unref: () => {} };
};

/**
 * Process-wide test override for the detached serve spawn.
 *
 * Prefer `options.spawn` when the caller can pass it. Use this only from tests
 * that go through CLI/HTTP entry points that cannot inject options.
 */
let testDetachedServeSpawn: DetachedServeSpawn | undefined;

/** Install or clear the process-wide detached-serve spawn override (tests only). */
export function setDetachedServeSpawnForTests(spawn: DetachedServeSpawn | undefined): void {
    testDetachedServeSpawn = spawn;
}

/**
 * Resolve argv that can run `spur self serve …`.
 *
 * Prefer the current process entry when it *is* the spur CLI (spur.js / apps/cli).
 * When the caller is `spur self serve` (board hub), fall back to `spur` on PATH —
 * never reuse the server entry as argv[1] (that spawned the wrong program).
 */
export function resolveSpurServeCommand(): string[] {
    const cliPath = getEnvVar('SPUR_CLI_PATH');
    if (cliPath !== undefined && existsSync(cliPath)) {
        return [process.execPath, cliPath];
    }

    const argv1 = process.argv[1];
    if (typeof argv1 === 'string' && argv1.length > 0) {
        const base = argv1.replace(/\\/g, '/');
        if (
            base.endsWith('/spur.js') ||
            base.endsWith('/spur') ||
            base.includes('/apps/cli/src/index') ||
            base.endsWith('apps/cli/src/index.ts')
        ) {
            return [process.execPath, argv1];
        }
    }

    const monorepoCli = resolve(process.cwd(), 'apps/cli/src/index.ts');
    if (existsSync(monorepoCli)) {
        return [process.execPath, monorepoCli];
    }

    const fromPath = typeof Bun !== 'undefined' && typeof Bun.which === 'function' ? Bun.which('spur') : null;
    if (fromPath) {
        return [fromPath];
    }

    throw new Error(
        'Could not resolve the spur CLI to spawn `spur self serve`. Ensure `spur` is on PATH (or invoke start via the monorepo CLI).',
    );
}

/**
 * The live pid holding this project's `.spur/server-owner.lock` claim, or null when the claim is
 * absent, ambiguous (a transition in flight — never guess), malformed, or held by a dead process
 * (the boot path's own stale reaper owns that case). Read-only: a wrong null here only means the
 * caller spawns and the daemon's own acquire arbitrates.
 */
function readOwnerClaimPid(projectRoot: string): number | null {
    try {
        const directory = join(realpathSync(projectRoot), '.spur', 'server-owner.lock');
        const owners = readdirSync(directory);
        if (owners.length !== 1) return null;
        const pid = owners[0]?.match(/^(\d+)-[a-f0-9-]+$/)?.[1];
        if (pid === undefined) return null;
        const n = Number(pid);
        return isPidAlive(n) ? n : null;
    } catch {
        return null;
    }
}

/** Parse `lsof -nP -iTCP -sTCP:LISTEN` output: every listening port, in output order. */
export function parseLsofListenPorts(stdout: string): number[] {
    return [...stdout.matchAll(/TCP [^ ]*:(\d+) \(LISTEN\)/g)].map((match) => Number(match[1]));
}

/** Parse `ss -Hltnp` output: every port whose `users:(...)` names `pid`, in output order. */
export function parseSsListenPorts(stdout: string, pid: number): number[] {
    const ports: number[] = [];
    for (const line of stdout.split('\n')) {
        if (!line.includes(`pid=${pid},`)) continue;
        const port = line
            .trim()
            .split(/\s+/)[3]
            ?.match(/:(\d+)$/)?.[1];
        if (port !== undefined) ports.push(Number(port));
    }
    return ports;
}

async function runListenProbe(command: string, args: string[]): Promise<string | null> {
    try {
        const res = await new NodeProcessExecutor().run({ command, args, forceBuffered: true, rejectOnError: false });
        return res.exitCode === 0 ? res.stdout : null;
    } catch {
        return null;
    }
}

/**
 * Every TCP port this pid listens on — empty when no probe works or there is no listener.
 * lsof first; on Linux hosts without lsof (slim containers, CI images) fall back to iproute2 `ss`
 * so owner adoption does not silently degrade into a duplicate spawn.
 */
async function findPidListenPorts(pid: number): Promise<number[]> {
    const lsof = await runListenProbe('lsof', ['-nP', '-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN']);
    if (lsof !== null) return parseLsofListenPorts(lsof);
    if (process.platform !== 'linux') return [];
    const ss = await runListenProbe('ss', ['-Hltnp']);
    return ss === null ? [] : parseSsListenPorts(ss, pid);
}

/**
 * The port the project's live owner-claim holder actually serves, health-verified — or null.
 *
 * A live pid that listens nowhere is a serve hung mid-boot (the claim is taken before listen):
 * null lets the caller spawn, and the daemon's own acquire + handoff wait arbitrates with the
 * reason landing in the daemon log. A port that stops answering between lsof and the health
 * probe (owner exited mid-adoption) is likewise null — never adopt an unverified port.
 */
export async function defaultResolveOwnerPort(projectRoot: string): Promise<number | null> {
    const pid = readOwnerClaimPid(projectRoot);
    if (pid === null) return null;
    // The owner may hold other listeners; the first one is not necessarily the server.
    for (const port of await findPidListenPorts(pid)) {
        if (await isPortLive(port)) return port;
    }
    return null;
}

/** Current size of the daemon spawn log (0 when absent) — the byte offset fresh output starts at. */
function daemonLogSize(projectRoot: string): number {
    try {
        return statSync(join(projectRoot, '.spur', 'run', 'serve-spawn.log')).size;
    } catch {
        return 0;
    }
}

/**
 * Error suffix carrying the daemon log lines written since `offset` (bounded, one line). Only
 * fresh output is reported — a stale refusal from last week is not this launch's cause.
 */
function daemonLogSuffix(projectRoot: string, offset: number): string {
    try {
        const content = readFileSync(join(projectRoot, '.spur', 'run', 'serve-spawn.log'), 'utf8');
        const tail = content.slice(offset).trim().slice(-2000).replace(/\n+/g, ' | ');
        return tail === '' ? '' : ` Daemon log tail: ${tail}`;
    } catch {
        return '';
    }
}

/** Refuse a second project server before opening its database or changing its registry entry. */
export async function assertProjectServerAvailable(
    projectRoot: string,
    options: { registry?: Pick<ProjectRegistry, 'readRaw'>; isLive?: typeof isPortLive } = {},
): Promise<void> {
    const registry = options.registry ?? new ProjectRegistry();
    const path = normalizeProjectPath(projectRoot);
    const existing = registry
        .readRaw()
        .projects.find((entry) => isLocalHost(entry.host) && normalizeProjectPath(entry.path) === path);
    if (existing && existing.port > 0 && (await (options.isLive ?? isPortLive)(existing.port))) {
        throw new Error(
            `Project already has a live server at http://127.0.0.1:${existing.port}. Close that server before starting another one.`,
        );
    }
}

/**
 * Start a registered project via detached `spur self serve`, or return immediately
 * if it is already listening.
 *
 * Hardening vs the first ship:
 * - Always expand `~/…` paths before spawn/cwd (posix_spawn does not expand tilde).
 * - Bind spawned serves to `127.0.0.1` so IPv4 health checks match.
 * - Resolve the spur CLI correctly when the hub is already a serve process.
 * - Longer default poll window for cold starts.
 */
const pendingAllocatedPorts = new Set<number>();
let portAllocationChain: Promise<void> = Promise.resolve();

/**
 * Serialize port allocation/reservation across concurrent `startRegisteredProject` calls so two
 * projects warming or starting in parallel never receive the same band port before either binds
 * and persists `registry.setPort`.
 */
async function withPortAllocationLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = portAllocationChain;
    let release!: () => void;
    portAllocationChain = new Promise<void>((resolve) => {
        release = resolve;
    });
    await prev;
    try {
        return await fn();
    } finally {
        release();
    }
}

/**
 * Return `true` only when a live HTTP listener on `port` positively identifies itself via
 * `GET /api/project` as a *different* project path. Network errors, timeouts, or non-matching
 * responses return `false` so minimal test stubs without `/api/project` are not rejected.
 */
async function isForeignProjectListener(port: number, expectedProjectPath: string): Promise<boolean> {
    try {
        // Centralized APIClient (no-direct-fetch rule): the loopback probe is a 500 ms GET.
        const baseUrl = `http://127.0.0.1:${port}`;
        const client = new APIClient({
            baseUrl,
            timeout: 500,
            defaultHeaders: loopbackAuthHeaders(baseUrl),
        });
        const res = await client.rawRequest('GET', '/api/project');
        if (res.status < 200 || res.status >= 300) return false;
        const body = JSON.parse(res.body) as { path?: unknown };
        if (typeof body?.path !== 'string' || body.path.trim() === '') return false;
        return normalizeProjectPath(body.path) !== normalizeProjectPath(expectedProjectPath);
    } catch {
        return false;
    }
}

/**
 * Hand an adopted serve's ledger entry to its new long-lived owner. Without this, a restarted
 * gateway leaves its serves owned by the dead gateway, and `projects clean` sweeps them as orphans.
 * CLI-started entries carry no owner and stay that way.
 */
async function reownAdoptedServer(projectPath: string, owner: ProcessFingerprint | null | undefined): Promise<void> {
    if (!owner) return;
    const ledgerPath = join(projectPath, '.spur', 'run', 'supervised.json');
    const entries = await readSupervisorLedger(ledgerPath);
    const entry = entries.find((item) => item.kind === 'project-server' && item.id === projectPath);
    if (!entry || entry.ownerPid === null) return;
    if (entry.ownerPid === owner.pid && entry.ownerStartedAt === owner.startedAt) return;
    entry.ownerPid = owner.pid;
    entry.ownerStartedAt = owner.startedAt;
    await writeSupervisorLedger(ledgerPath, entries);
}

/** Start or attach to a registered project's serve instance, refreshing a foreign listener's port. */
export async function startRegisteredProject(
    registry: ProjectRegistry,
    target: string,
    options: ProjectStartOptions = {},
): Promise<ProjectStartResult> {
    let entry = options.entry ?? (await registry.getByName(target)) ?? (await registry.getByPath(target));

    if (!entry) {
        const absPath = normalizeProjectPath(target);
        if (existsSync(absPath)) {
            entry = await registry.upsert({ path: absPath, name: basename(absPath), port: 0 });
        } else {
            throw new Error(`Project not found in registry: "${target}"`);
        }
    }

    // Remote-host entries are served on another machine — never probe localhost for
    // them and never spawn a local daemon over their claimed port (that launched a
    // wrong local instance and pointed the Board at 127.0.0.1 instead of the remote).
    // `path` on a remote entry is the path ON THAT HOST; local normalization/existence
    // checks do not apply.
    if (!isLocalHost(entry.host)) {
        const remoteHost = entry.host?.trim() ?? '';
        if (entry.port > 0 && (await isPortLive(entry.port, 1000, remoteHost))) {
            return {
                name: entry.name,
                path: entry.path,
                port: entry.port,
                running: true,
                url: `http://${remoteHost}:${entry.port}`,
                alreadyRunning: true,
            };
        }
        throw new Error(
            `Remote project "${entry.name}" is not reachable at ${remoteHost}` +
                `${entry.port > 0 ? `:${entry.port}` : ' (no registered port — the last liveness probe reset it)'}. ` +
                `Start \`spur self serve\` on ${remoteHost} and retry.`,
        );
    }

    const projectPath = normalizeProjectPath(entry.path);
    if (!existsSync(projectPath)) {
        throw new Error(
            `Project path does not exist: "${entry.path}" (resolved to ${projectPath}). Update ~/.config/spur/projects.json.`,
        );
    }

    // Persist healed path when the registry still has a tilde/relative form.
    if (projectPath !== entry.path) {
        await registry.upsert({ name: entry.name, path: projectPath, port: entry.port });
        entry = { ...entry, path: projectPath };
    }

    if (entry.port > 0 && (await isPortLive(entry.port))) {
        if (!(await isForeignProjectListener(entry.port, projectPath))) {
            await reownAdoptedServer(projectPath, options.owner);
            return {
                name: entry.name,
                path: projectPath,
                port: entry.port,
                running: true,
                url: `http://127.0.0.1:${entry.port}`,
                alreadyRunning: true,
            };
        }
        await registry.setPort(projectPath, 0, entry.host);
    }

    // The registry can forget a live serve: a `healStale` liveness probe that misses under load
    // rewrites the entry's port to 0 while the owner keeps listening (observed 2026-10-05 — the
    // switcher could not launch ts-libs / knowledge-kit while forgotten serves held 3004/3005;
    // every spawn was then refused by the owner claim, with the reason lost in the daemon's
    // voided stderr). Adopt the claim's live serve instead of spawning a duplicate that must be
    // refused, and heal the entry to the port the owner actually serves.
    const ownerPort = await (options.resolveOwnerPort ?? defaultResolveOwnerPort)(projectPath);
    if (ownerPort !== null) {
        await registry.setPort(projectPath, ownerPort, entry.host);
        await reownAdoptedServer(projectPath, options.owner);
        return {
            name: entry.name,
            path: projectPath,
            port: ownerPort,
            running: true,
            url: `http://127.0.0.1:${ownerPort}`,
            alreadyRunning: true,
        };
    }

    // K47 R7: an explicit `--port` and a pinned `preferredPort` are both strict — the request is
    // honored or refused, never silently replaced by a band port. The free-port pre-check is what
    // makes that true: without it the readiness poll below would read a foreign listener on the
    // requested port as this project's own serve coming up.
    const requestedPort =
        options.port && options.port > 0
            ? options.port
            : entry.preferredPort && entry.preferredPort > 0
              ? entry.preferredPort
              : undefined;
    const allocatedPort = await withPortAllocationLock(async () => {
        if (requestedPort !== undefined) {
            if (options.reservedPorts?.has(requestedPort)) {
                throw new Error(
                    `Port ${requestedPort} for project "${entry.name}" is the project gateway's port, which a serve may never bind (pinned in projects.json; free it with \`spur projects add ${projectPath} --port 0\`)`,
                );
            }
            if (pendingAllocatedPorts.has(requestedPort) || !(await isPortAvailable(requestedPort))) {
                throw new Error(
                    options.port && options.port > 0
                        ? `Port ${requestedPort} for project "${entry.name}" is in use; choose another with --port`
                        : `Port ${requestedPort} for project "${entry.name}" is in use (pinned in projects.json; free it or run \`spur projects add ${projectPath} --port 0\`)`,
                );
            }
            pendingAllocatedPorts.add(requestedPort);
            return requestedPort;
        }
        const mergedReserved = new Set<number>(options.reservedPorts);
        for (const pending of pendingAllocatedPorts) {
            mergedReserved.add(pending);
        }
        const port = await registry.allocatePort(undefined, mergedReserved);
        pendingAllocatedPorts.add(port);
        return port;
    });

    try {
        const invocation = resolveSpurServeCommand();
        const spawn = options.spawn ?? testDetachedServeSpawn ?? defaultDetachedServeSpawn;
        // Fresh-output offset for the failure suffix — captured before the daemon can write.
        const logOffset = daemonLogSize(projectPath);
        const child = await Promise.resolve(
            spawn(
                [
                    ...invocation,
                    // Task 1388: the top-level `spur self serve` spelling is gone; the nested verb is the
                    // only one the CLI still resolves.
                    'self',
                    'serve',
                    '--cwd',
                    projectPath,
                    '--port',
                    String(allocatedPort),
                    '--host',
                    '127.0.0.1',
                    '--no-open',
                ],
                {
                    cwd: projectPath,
                    detached: true,
                    stdio: ['ignore', 'ignore', 'ignore'],
                    env: getEnvVars(),
                },
            ),
        );

        const pollAttempts = options.pollAttempts ?? 100;
        const pollIntervalMs = options.pollIntervalMs ?? 100;
        let live = false;
        for (let i = 0; i < pollAttempts; i++) {
            await new Promise((r) => setTimeout(r, pollIntervalMs));
            if (await isPortLive(allocatedPort)) {
                live = true;
                break;
            }
            // If the child exited before listen, fail fast with a clearer message.
            if (child.exitCode !== null) {
                child.unref();
                throw new Error(
                    `Project "${entry.name}" serve process exited with code ${child.exitCode} before port ${allocatedPort} became ready (path: ${projectPath}).${daemonLogSuffix(projectPath, logOffset)}`,
                );
            }
        }
        child.unref();

        if (!live) {
            throw new Error(
                `Project "${entry.name}" failed to start on port ${allocatedPort} within ${(pollAttempts * pollIntervalMs) / 1000}s (path: ${projectPath}).${daemonLogSuffix(projectPath, logOffset)}`,
            );
        }

        await registry.setPort(projectPath, allocatedPort, entry.host);
    } finally {
        pendingAllocatedPorts.delete(allocatedPort);
    }

    const servedPid = (options.resolveServedPid ?? readOwnerClaimPid)(projectPath);
    if (servedPid !== null) {
        const reader = options.identityReader ?? createPsProcessIdentityReader();
        const selfIdentity = await reader.read(servedPid);
        const owner = options.owner ?? null;
        const ledgerPath = join(projectPath, '.spur', 'run', 'supervised.json');
        const current = (await readSupervisorLedger(ledgerPath)).filter(
            (item) => !(item.kind === 'project-server' && item.id === projectPath),
        );
        current.push({
            kind: 'project-server',
            id: projectPath,
            pid: servedPid,
            startedAt: selfIdentity?.startedAt ?? new Date().toISOString(),
            ownerPid: owner?.pid ?? null,
            ownerStartedAt: owner?.startedAt ?? null,
            startedBy: options.startedBy ?? (owner ? 'gateway' : 'cli'),
        });
        await writeSupervisorLedger(ledgerPath, current);
    }

    return {
        name: entry.name,
        path: projectPath,
        port: allocatedPort,
        running: true,
        url: `http://127.0.0.1:${allocatedPort}`,
        alreadyRunning: false,
    };
}

/** Options for starting the detached one-port gateway through the supervisor path (1522 R2). */
export interface StartGatewaySupervisorOptions {
    port?: number;
    pollAttempts?: number;
    pollIntervalMs?: number;
    spawn?: DetachedServeSpawn;
    gatewayDeps?: GatewayDaemonDeps;
    identityReader?: ProcessIdentityReader;
    resolveServedPid?: (port: number) => Promise<number | null>;
    ledgerPath?: string;
    home?: string;
}

/** Result of starting the detached gateway through the supervisor path. */
export interface StartGatewaySupervisorResult {
    port: number;
    url: string;
    pid: number | null;
    running: true;
}

/**
 * Start `spur self serve --gateway` detached through the same nohup path as project servers,
 * recording a `gateway` entry (`ownerPid: null`) in `~/.config/spur/run/supervised.json` (1522 R2).
 * Refuses when the macOS LaunchAgent is loaded or a recorded `gateway` entry is already live.
 */
export async function startGatewayViaSupervisor(
    options: StartGatewaySupervisorOptions = {},
): Promise<StartGatewaySupervisorResult> {
    const gatewayDeps = options.gatewayDeps;
    if (gatewayDeps !== undefined && gatewayDeps.platform === 'darwin') {
        const daemon = await gatewayDaemonStatus(gatewayDeps);
        if (daemon.loaded) {
            throw new Error(
                `LaunchAgent ${GATEWAY_LABEL} is loaded (pid=${daemon.pid ?? 'none'}, lastExit=${daemon.lastExit ?? 'none'}); launchd owns its lifecycle. Use \`spur self status\` or \`spur self uninstall\`.`,
            );
        }
    }

    const ledgerPath = options.ledgerPath ?? userGatewayLedgerPath(options.home ?? gatewayDeps?.home);
    const reader = options.identityReader ?? createPsProcessIdentityReader();
    const existing = await readSupervisorLedger(ledgerPath);
    for (const item of existing) {
        if (item.kind !== 'gateway') continue;
        const live = await reader.read(item.pid);
        if (live !== null && live.startedAt === item.startedAt) {
            throw new Error(`Gateway is already running (pid=${item.pid}, startedAt=${item.startedAt}).`);
        }
    }

    const port = options.port ?? gatewayDeps?.port ?? 3000;
    if (await isPortLive(port)) {
        throw new Error(`Gateway port ${port} is already in use.`);
    }

    const invocation = resolveSpurServeCommand();
    const spawn = options.spawn ?? testDetachedServeSpawn ?? defaultDetachedServeSpawn;
    const child = await Promise.resolve(
        spawn([...invocation, 'self', 'serve', '--gateway', '--port', String(port), '--no-open'], {
            detached: true,
            stdio: ['ignore', 'ignore', 'ignore'],
            env: getEnvVars(),
        }),
    );

    const pollAttempts = options.pollAttempts ?? 100;
    const pollIntervalMs = options.pollIntervalMs ?? 100;
    let live = false;
    for (let i = 0; i < pollAttempts; i++) {
        await new Promise((r) => setTimeout(r, pollIntervalMs));
        if (await isPortLive(port)) {
            live = true;
            break;
        }
        if (child.exitCode !== null) {
            child.unref();
            throw new Error(`Gateway process exited with code ${child.exitCode} before port ${port} became ready.`);
        }
    }
    child.unref();

    if (!live) {
        throw new Error(`Gateway failed to start on port ${port} within ${(pollAttempts * pollIntervalMs) / 1000}s.`);
    }

    const servedPid =
        options.resolveServedPid !== undefined
            ? await options.resolveServedPid(port)
            : ((await findListeningPid(port)) ?? null);
    if (servedPid !== null) {
        const selfIdentity = await reader.read(servedPid);
        const next = existing.filter((item) => item.kind !== 'gateway');
        next.push({
            kind: 'gateway',
            id: GATEWAY_LABEL,
            pid: servedPid,
            startedAt: selfIdentity?.startedAt ?? new Date().toISOString(),
            ownerPid: null,
            ownerStartedAt: null,
            startedBy: 'cli',
        });
        await writeSupervisorLedger(ledgerPath, next);
    }

    return {
        port,
        url: `http://127.0.0.1:${port}`,
        pid: servedPid,
        running: true,
    };
}
