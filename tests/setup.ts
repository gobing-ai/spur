import { afterAll, beforeAll, beforeEach } from 'bun:test';
import { existsSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import util from 'node:util';
import { setLoggerMuted } from '@gobing-ai/ts-infra';
import { configure, reset } from '@logtape/logtape';

type UtilTypesWithEventTarget = typeof util.types & {
    isEventTarget?: (target: unknown) => boolean;
};

// Fix Bun 1.3.14 on Linux where node:util types.isEventTarget(signal) returns false for AbortSignal,
// causing node:events setMaxListeners(n, controller.signal) in execa 9.6+ to throw ERR_INVALID_ARG_TYPE.
const utilTypes = util?.types as UtilTypesWithEventTarget | undefined;
if (utilTypes && typeof utilTypes.isEventTarget === 'function') {
    const origIsEventTarget = utilTypes.isEventTarget.bind(utilTypes);
    utilTypes.isEventTarget = (target: unknown): boolean => {
        if (
            target != null &&
            (target instanceof AbortSignal ||
                (target as { constructor?: { name?: string } }).constructor?.name === 'AbortSignal')
        ) {
            return true;
        }
        return origIsEventTarget(target);
    };
}

if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.prototype === 'object' && AbortSignal.prototype !== null) {
    try {
        const noopSetMaxListeners = (_n?: number): void => {};
        Object.defineProperty(AbortSignal.prototype, 'setMaxListeners', {
            value: noopSetMaxListeners,
            writable: true,
            configurable: true,
        });
        noopSetMaxListeners(0);
    } catch {
        // Fallback for environments where prototype is frozen
    }
}

// Gate the ts-infra logger adapter (per-instance).
setLoggerMuted(true);

// Configure LogTape engine directly — no sinks, fatal-only root level.
// This silences ALL log output regardless of which ts-infra instance
// created the LogTapeLogger adapter (four duplicate ts-infra@0.3.5
// instances exist in Bun's store, each with its own `muted` flag).
// No top-level await: Bun 1.3.14 silently drops a TLA preload under `bun test --isolate`
// / `--parallel` (none of this file's env hermeticity applied, and tests wrote to the
// operator's real ~/.config/spur). Chain the async LogTape setup and await it once per file.
const logtapeReady = reset().then(() =>
    configure({
        sinks: {},
        loggers: [
            { category: ['app'], lowestLevel: 'fatal', sinks: [] },
            { category: ['logtape', 'meta'], lowestLevel: 'fatal', sinks: [] },
        ],
    }),
);

// Bun (1.4.3 and 1.4.4) can call `onExit` before `Bun.spawn` returns when the child is already dead.
// Under the test runner `node:child_process` then emits `exit`/`close` before its caller can attach a
// listener, so execa and NodeProcessExecutor wait forever and the test times out. Host load widens
// that window. Hold an early exit until the spawn has returned.
// Proof: scripts/commands/spawn-exit-race.heavy.test.ts.
interface SpawnOptions {
    onExit?: (...exit: unknown[]) => void;
}
const nativeSpawn = Bun.spawn as (...args: unknown[]) => unknown;
Bun.spawn = ((...args: unknown[]) => {
    const index = Array.isArray(args[0]) ? 1 : 0;
    const options = args[index] as SpawnOptions | undefined;
    const onExit = options?.onExit;
    if (onExit === undefined) return nativeSpawn(...args);
    let returned = false;
    let early: unknown[] | undefined;
    args[index] = {
        ...options,
        onExit: (...exit: unknown[]) => {
            if (returned) onExit(...exit);
            else early = exit;
        },
    };
    const child = nativeSpawn(...args);
    returned = true;
    if (early !== undefined) process.nextTick(onExit, ...early);
    return child;
}) as typeof Bun.spawn;

beforeAll(() => logtapeReady);

// Prevent tests from resolving the global ~/.config/spur/config.yaml fallback,
// ensuring they hit the direct (no-config) code path.
process.env.SPUR_SKIP_GLOBAL_CONFIG = 'true';

// Task 0817 R1: same hermeticity for the project layer — a test that omits `cwd`
// must not bind the CLI to this repository's own live `.spur/config.yaml` through
// `process.cwd()`. The loader honours this only for unpinned calls; fixture tests
// that pass an explicit `cwd` are unaffected.
process.env.SPUR_SKIP_PROJECT_CONFIG = 'true';

// Bare `bun test` must also preserve fixture-local database resolution.
delete process.env.DATABASE_URL;

// G94: the retired per-surface auth selectors are rejected at config load, and the operator
// shell/pipeline may still export protocol switches. Ordinary tests must not fail every load.
for (const name of [
    'SPUR_MCP_AUTH_ENV',
    'SPUR_A2A_AUTH_ENV',
    'SPUR_MCP_ENABLED',
    'SPUR_A2A_ENABLED',
    'SPUR_AUTH_TOKEN_ENV',
    'SPUR_AUTH_LOCAL_API',
]) {
    delete process.env[name];
}

// Mirror `scripts/commands/run-tests.ts`: when invoked directly via bare `bun test <file>`,
// a bloated macOS `$TMPDIR` (`/var/folders/.../T` with tens of thousands of entries) makes
// Bun's ancestor `readdir()` walk stall spawned `bun test` children past the 5 s default timeout.
// Pick the smallest OS temp directory when the ambient directory index exceeds 1 MiB.
const BLOATED_TMPDIR_BYTES = 1_048_576;
const dirIndexBytes = (dir: string): number => {
    try {
        return statSync(realpathSync(dir)).size;
    } catch {
        return 0;
    }
};
const ambientTmp = tmpdir();
const ambientTmpBytes = dirIndexBytes(ambientTmp);
if (ambientTmpBytes > BLOATED_TMPDIR_BYTES) {
    const smallerTmp = ['/tmp', '/var/tmp']
        .filter((candidate) => existsSync(candidate) && dirIndexBytes(candidate) < ambientTmpBytes)
        .sort((a, b) => dirIndexBytes(a) - dirIndexBytes(b))[0];
    if (smallerTmp !== undefined) process.env.TMPDIR = smallerTmp;
}

// Registry hermeticity: `spur self serve` upserts its project root into
// `getProjectsFilePath()` at startup (apps/server/src/serve.ts). Tests that start a
// server without overriding SPUR_PROJECTS_FILE — the ~38 unisolated `startServer`
// calls in apps/server/tests/serve.test.ts — appended their throwaway temp roots to
// the operator's real ~/.config/spur/projects.json. `refreshProjects` cannot purge
// them afterwards: the directory still exists, because Bun's test runner never fires
// `process.on('exit')`, so serve.test.ts's own cleanup handler is dead code. Point
// every test process at a disposable registry instead.
const launcherRegistryDir =
    process.env.SPUR_PROJECTS_FILE === undefined ? null : dirname(process.env.SPUR_PROJECTS_FILE);
const testRegistryDir = launcherRegistryDir ?? mkdtempSync(join(tmpdir(), 'spur-test-projects-'));
// Scope shared launcher registry files per worker PID so `--parallel` workers never contend
// on the same projects.json / slash_commands.json (matching SPUR_GATE_LOCK_DIR below).
const testRegistryFile =
    launcherRegistryDir !== null
        ? join(launcherRegistryDir, `projects-${process.pid}.json`)
        : join(testRegistryDir, 'projects.json');
process.env.SPUR_PROJECTS_FILE = testRegistryFile;
// 1089 R5: the same hermeticity for the second global file a mounted server writes.
// `apps/server/src/modules/commands` generates the slash-command catalog through
// `getSlashCommandsFilePath()`, which honours `SPUR_SLASH_COMMANDS_FILE`
// (`packages/config/src/slash-commands.ts`). Without this the isolated registry above
// was still accompanied by a real `~/.config/spur/slash_commands.json`, so
// `HOME=$(mktemp -d) cd apps/server && bun test` left a `.config/spur/` directory behind.
const testSlashCommandsFile =
    launcherRegistryDir !== null
        ? join(launcherRegistryDir, `slash_commands-${process.pid}.json`)
        : (process.env.SPUR_SLASH_COMMANDS_FILE ?? join(testRegistryDir, 'slash_commands.json'));
process.env.SPUR_SLASH_COMMANDS_FILE = testSlashCommandsFile;
// Same for the peer store: once this machine is paired, its real ~/.config/spur/peers.json adds the
// peer's projects and members to every listing. Suites that own a store under their own HOME unset this.
const testPeersFile = join(dirname(testRegistryFile), `peers-${process.pid}.json`);
process.env.SPUR_PEERS_FILE = testPeersFile;
// Task 1681: the gateway and `spur mcp` log failures here and the Board counts them, so test
// refusals must not reach the operator's real log.
process.env.SPUR_GATEWAY_EVENT_LOG = join(dirname(testRegistryFile), `gateway-events-${process.pid}.jsonl`);
// Task 1127 (restored by D65 1235): ordinary tests must never contend for the host-wide full-gate
// lock — a real gate on this host may legitimately hold it for many minutes. Point each test
// process at a per-pid path under `testRegistryDir` (which is cleaned up on exit) instead of
// calling `mkdtempSync` directly in `tmpdir()`, which leaked one directory per test load.
if (!process.env.SPUR_GATE_LOCK_DIR) {
    process.env.SPUR_GATE_LOCK_DIR = join(testRegistryDir, `gate-lock-${process.pid}`);
}
// Re-assert before every test. Suites that own a registry (apps/cli projects,
// health.test, project-registry.test) call `removeEnvVar('SPUR_PROJECTS_FILE')` in
// `afterEach` and never restore it; because Bun runs test files in one process, that
// stranded later files on the operator's real registry. Their own beforeEach runs
// after this one, so an explicit per-suite path still wins.
// The two config-skip switches get the same treatment: health.test used to `removeEnvVar`
// SPUR_SKIP_GLOBAL_CONFIG in afterEach, after which every later file in the process read the
// operator's ~/.config/spur layers (observed: rule-service preset tests resolving a stale
// global `recommended-pre-check.yaml`).
beforeEach(() => {
    process.env.SPUR_SKIP_GLOBAL_CONFIG = 'true';
    process.env.SPUR_SKIP_PROJECT_CONFIG = 'true';
    process.env.SPUR_PROJECTS_FILE = testRegistryFile;
    process.env.SPUR_SLASH_COMMANDS_FILE = testSlashCommandsFile;
    process.env.SPUR_PEERS_FILE = testPeersFile;
    process.env.KEV_BASE_URL = CLOSED_KEV_BASE_URL;
});
afterAll(() => {
    // The test entry (scripts/commands/run-tests.ts) owns the directory it exports, and under
    // `--parallel` one worker finishing must not delete a registry its siblings are still writing.
    if (launcherRegistryDir === null) rmSync(testRegistryDir, { recursive: true, force: true });
});

// 0817 residual (buglog 2026-09-09): pin bare `spur` resolution for any test-spawned
// child to this checkout's source-local CLI. A stale global `spur` on PATH is
// reachable from inside the suite and writes with its own (older) ts-db provisioning
// — observed stamping a false importer_schema@ row into a worktree DB mid-gate.
// Prepended (not replaced) so every other tool keeps resolving normally.
//
// 0818 R1: `fileURLToPath`, not `URL.pathname` — a checkout whose path contains
// a space percent-encodes to `/my%20checkout/tests/shims`, a directory
// that does not exist, so the prepend silently protected nothing.
process.env.PATH = `${fileURLToPath(new URL('./shims', import.meta.url))}:${process.env.PATH ?? ''}`;

// A pipeline's `test`/`test-recheck` gate runs as a child of the workflow run process,
// inheriting its SPUR_WORKFLOW_RUN_ACTIVE=1 marker (task 0610 R4 nested-run refusal).
// Tests are legitimate top-level processes, not nested pipelines, so drop the leaked
// marker here. The refusal test in apps/cli/tests/commands/workflow/run.test.ts sets it
// explicitly itself, so the guard stays fully covered (0753 R3: never relax the guard).
delete process.env.SPUR_WORKFLOW_RUN_ACTIVE;

// Isolated fixture projects must not run the enclosing workflow's project-specific recheck probe.
delete process.env.gateProbeCmd;

// Same class (2026-11-06): a pipeline session exports SPUR_ROLE=<role>, and agent resolution
// reads it as an inherited role. With an empty `agentConfig` that fails the dispatch with
// "No executors configured to serve role 'coder'", so tests that assert inline/auto
// substitution broke on the caller's role instead of their own fixture. Tests that need an
// inherited role inject SPUR_ROLE explicitly (agent-service role attribution cases).
delete process.env.SPUR_ROLE;

// Decision-backend hermeticity: the default `typesafe` maker resolves whenever the host
// exports TYPESAFE_API_KEY, so "no backend" tests (decision-events 1095) made a live call
// and saw reason `error` instead of `no-backend`. Tests that need a backend pass the key
// explicitly (inline-run-setup, status.test), so drop the operator's credentials here.
delete process.env.TYPESAFE_API_KEY;
delete process.env.TYPESAFE_BASE_URL;
// Same for the default `kev-local` maker: with KEV_BASE_URL unset it targets
// http://127.0.0.1:8008, so a Kev server running on the dev machine served real model
// inference to "offline" tests (executor-rescue AC5 took 4.5s idle, >20s under gate load).
// Pin a closed port; tests that need Kev start their own stub and set KEV_BASE_URL.
const CLOSED_KEV_BASE_URL = 'http://127.0.0.1:1';
process.env.KEV_BASE_URL = CLOSED_KEV_BASE_URL;
delete process.env.KEV_API_KEY;

// Gateway-port hermeticity: an agent/gateway session may export SPUR_GATEWAY_PORT (e.g. 3070),
// which overrides the default port 3000 in buildConfigFromEnv and breaks tests that assert
// canonical localhost:3000 URLs. Tests that need a custom port set SPUR_GATEWAY_PORT explicitly.
delete process.env.SPUR_GATEWAY_PORT;
