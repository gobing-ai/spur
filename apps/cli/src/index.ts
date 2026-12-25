#!/usr/bin/env bun
// Force ts-db into the --compile static bundle so that dynamic
// import('@gobing-ai/ts-db') calls in ts-runtime resolve at runtime.
// Bun --compile bundles only the static import graph into bunfs;
// string-literal dynamic imports resolve from the bundled graph,
// but variable-specifier imports (ts-runtime@0.4.6 uses
// `const spec = '@gobing-ai/ts-db'; await import(spec)`) do not.
// The side-effect import below forces ts-db into the static graph.
// `spur-dev.ts build-cli` patches the variable specifier in ts-runtime's
// dist to a string literal at build time so it resolves at runtime.
import './sanitize-env';
import { Command } from '@commander-js/extra-typings';
import { disposeDecisionServices } from '@gobing-ai/spur-app';
import { loadGlobalEnvFile } from '@gobing-ai/spur-app/global-env';
import {
    getEnvVar,
    getEnvVars,
    isRetiredServerAuthConfigError,
    type SpurAppConfig,
    type SpurConfig,
} from '@gobing-ai/spur-config';
import { loadSpurConfig, resolveConfigFile } from '@gobing-ai/spur-config/loader';
import type { DbAdapter } from '@gobing-ai/spur-domain';
import type { ApplicationRuntime } from '@gobing-ai/ts-infra/application';
import { bootFreeMode } from './boot-free-route';
import { registerAgentCommand } from './commands/agent';
import { registerBuilderCommand } from './commands/builder';
import { registerDecisionCommand } from './commands/decision';
import { registerFeatureCommand } from './commands/feature';
import { registerHistoryCommand } from './commands/history';
import { MCP_COMMAND_NAME, registerMcpCommand } from './commands/mcp';
import { registerProjectsCommand } from './commands/projects';
import { registerRuleCommand } from './commands/rule';
import { registerSelfCommand } from './commands/self';

import type { RegisterServeOptions } from './commands/self/serve';
import { registerTaskCommand } from './commands/task';
import { registerWorkflowCommand } from './commands/workflow';
import { CLI_CONFIG } from './config';
import { EMBEDDED_SPUR_SCHEMAS } from './config/embedded-schemas';
import { createCliContext, createMigratedDbAdapter } from './context';
import { errorMessage } from './errors';
import { type CommandOutput, consoleOutput, toJson } from './output';
import { isWorkflowTransportInvocation } from './workflow-transport-argv';
/** Options for programmatic CLI execution in tests. */
export interface MainOptions {
    cwd?: string;
    env?: Record<string, string | undefined>;
    output?: CommandOutput;
    dbUrl?: string;
    /** Pre-built DB adapter. Injectable so tests can assert close-on-shutdown (ADR-018). */
    db?: DbAdapter;
    /** Database-free serve launch seam for startup tests. */
    startServer?: typeof import('@gobing-ai/spur-server').startServer;
}

/**
 * Project-config load for callers that tolerate a missing or broken config: one named helper so the
 * tolerant-accessor path has a single covered implementation instead of a fresh `.catch()` closure
 * per call site (A94 1411).
 */
async function loadProjectConfigOrNull(root: string): Promise<SpurConfig | null> {
    try {
        return await loadSpurConfig(root, { embeddedSchemas: EMBEDDED_SPUR_SCHEMAS });
    } catch (error) {
        // G94: a retired server-auth config is a fatal startup refusal, never env-only degradation.
        if (isRetiredServerAuthConfigError(error)) throw error;
        return null;
    }
}

/** Run the Spur CLI with explicit argv and injectable runtime dependencies. */
export async function main(argv = process.argv.slice(2), options: MainOptions = {}): Promise<number> {
    const output = options.output ?? consoleOutput;
    // Fast-path bare `--version` / `-V` before constructing all 107 Commander subcommands,
    // except when a caller explicitly injected a DB adapter (bootstrap lifecycle tests).
    if (options.db === undefined && argv.length === 1 && (argv[0] === '--version' || argv[0] === '-V')) {
        output.write(`${CLI_CONFIG.binaryVersion}\n`);
        return 0;
    }
    let exitCode = 0;

    const cwd = options.cwd ?? process.cwd();
    const env = options.env ?? getEnvVars();
    // A boot-free verb that needs project config (e.g. `builder check-deps` reading
    // `builder.dependencyScope`) asks for it lazily through the threaded accessor; nothing loads
    // eagerly here, so the boot-free contract is unchanged (A94 1411).
    const bootContext = createCliContext({
        cwd,
        env,
        output,
        ...(options.db !== undefined ? { db: options.db } : {}),
        loadAgentConfig: loadProjectConfigOrNull,
    });
    const bootProgram = buildProgram(bootContext, output, {
        startServer: options.startServer,
        loadProjectConfig: loadProjectConfigOrNull,
    });
    // Fast-path `--help`/`--version` without booting SQLite or loading config unless the caller
    // explicitly injected a DB adapter (e.g. bootstrap lifecycle tests verifying DB close).
    const mode = bootFreeMode(bootProgram, argv, { allowFlagFastPath: options.db === undefined });
    if (mode !== undefined) {
        if (mode === 'config' || mode === 'status') {
            try {
                bootContext.spurConfig = await loadSpurConfig(options.cwd, {
                    embeddedSchemas: EMBEDDED_SPUR_SCHEMAS,
                });
            } catch (error) {
                const message = errorMessage(error);
                if (mode === 'status' && argv.includes('--json')) {
                    output.write(toJson({ error: { code: 'config', message } }));
                } else {
                    output.error(message);
                }
                return 1;
            }
        }
        return runCommandDispatch(argv, bootContext, output, bootProgram);
    }

    // Task 0817 R1: forward `options.cwd` verbatim — which may be undefined — so the
    // loader's `SPUR_SKIP_PROJECT_CONFIG` gate can suppress the project layer for
    // unpinned programmatic runs. `cwd` stays materialized for the DB and context seams.
    const configFile = resolveConfigFile(options.cwd);
    const db = options.db ?? (await createMigratedDbAdapter(cwd, env, options.dbUrl));

    // Load the merged global+project config ONCE at the composition root (A5 /
    // ADR-082) — covering both the config-present and no-config branches — and
    // thread the result into dispatch as the only app-config source. A config-load
    // failure emits exactly one error and exits 1 (R4); the loader's message already
    // names the failing layer path and is propagated verbatim.
    let spurConfig: SpurConfig;
    try {
        // Pass the embedded schemas so the `$schema` ref resolves without
        // node_modules (dev tree and --compile binary alike).
        spurConfig = await loadSpurConfig(options.cwd, { embeddedSchemas: EMBEDDED_SPUR_SCHEMAS });
    } catch (err) {
        const message = errorMessage(err);
        if (argv.includes('--json')) {
            output.write(toJson({ error: { code: 'config', message } }));
        } else {
            output.error(message);
        }
        await db.close();
        return 1;
    }

    // 0799 (ADR-082): re-load accessor for the quota-update flow (R3 executor
    // refresh, drain-time binding checks). Only this composition root may call
    // the loader; commands receive the closure through CliContext.
    const loadAgentConfig = async (projectRoot: string): Promise<SpurConfig | null> => {
        try {
            return await loadSpurConfig(projectRoot, { embeddedSchemas: EMBEDDED_SPUR_SCHEMAS });
        } catch {
            return null;
        }
    };

    // 0858 R2/R5: the fail-loud sibling. A read surface that reports a project's
    // declared fleet state must surface a broken config (retired source, invalid
    // section) instead of degrading it to "nothing declared".
    const loadAgentConfigStrict = (projectRoot: string): Promise<SpurConfig> =>
        loadSpurConfig(projectRoot, { embeddedSchemas: EMBEDDED_SPUR_SCHEMAS });

    try {
        if (configFile !== undefined) {
            const { runNodeApplication } = await import('@gobing-ai/ts-infra/application-node');
            // Bootstrap through runNodeApplication — standard path (R1).
            // `bootstrap` is project-shaped (0641 split); the app section comes from
            // the merged load, so the appConfig validator is dropped and
            // appRt.appConfig is never read.
            const app = await runNodeApplication<SpurAppConfig>({
                configLoader: {
                    configFile,
                    bootstrapSection: 'bootstrap',
                },
                // Under test, force logging off so initializeLogger() does not
                // reconfigure LogTape with a console sink — which would reset the
                // global mute installed in tests/setup.ts and leak JSON log lines
                // from every later app.* logger (e.g. the rule engine).
                // Outside test, enforce console off — all output goes to file.
                config:
                    getEnvVar('NODE_ENV') === 'test'
                        ? { logging: { enabled: false } }
                        : { logging: { console: false } },
                services: { db },
                async start(appRt: ApplicationRuntime<SpurAppConfig>) {
                    void appRt;
                    const context = createCliContext({
                        cwd,
                        env,
                        output,
                        db,
                        spurConfig,
                        loadAgentConfig,
                        loadAgentConfigStrict,
                    });
                    exitCode = await runCommandDispatch(argv, context, output);
                },
            });
            await app.stop('shutdown');
        } else {
            // No config file — direct path (pre-init, tests).
            const context = createCliContext({
                cwd,
                env,
                output,
                db,
                spurConfig,
                loadAgentConfig,
                loadAgentConfigStrict,
            });
            exitCode = await runCommandDispatch(argv, context, output);
        }
    } finally {
        // ADR-018: ts-infra 0.3.6 no longer closes a caller-injected services.db.
        // Spur owns the adapter it creates — close it in both bootstrap branches.
        await db.close();
    }

    return exitCode;
}

/**
 * Build the Commander program with every noun command group registered.
 * Exported so the docs/help flag-set parity test (task 0800 R3) walks the same
 * tree the dispatcher runs — a separately-built tree would drift.
 */
export function buildProgram(
    context: ReturnType<typeof createCliContext>,
    output: CommandOutput,
    serve?: RegisterServeOptions,
): Command {
    const program = new Command();
    program.name('spur').version(CLI_CONFIG.binaryVersion).exitOverride();
    program.configureOutput({
        writeOut: (str: string) => output.write(str),
        writeErr: (str: string) => output.error(str),
    });
    program.option('-v, --cli-verbose', 'Show internal diagnostics');
    // Global startup-decoration opt-out (A31/0719). Registered at the composition root so the
    // token is accepted before or after nested noun/verb tokens; runCli() consumes it via raw
    // argv, so this registration only owns help visibility and parse acceptance.
    program.option('--no-logo', 'Suppress the startup ASCII banner');

    // Register every noun command group — UNCHANGED (R3).
    registerAgentCommand(program, context);
    registerBuilderCommand(program, context);
    registerDecisionCommand(program, context);
    registerFeatureCommand(program, context);
    registerHistoryCommand(program, context);
    registerMcpCommand(program, context);
    registerProjectsCommand(program, context);
    registerRuleCommand(program, context);

    // Task 1388: `self` is the only home for init/maintain/migrate/serve/status — the hidden
    // top-level aliases are gone, so one spelling per action.
    const selfCommand = program.command('self').summary('inspect and manage the Spur installation itself');
    registerSelfCommand(selfCommand, context, serve);

    registerTaskCommand(program, context);
    registerWorkflowCommand(program, context);

    return program;
}

/** Build the Commander program and run the dispatch. Returns exit code. */
async function runCommandDispatch(
    argv: string[],
    context: ReturnType<typeof createCliContext>,
    output: CommandOutput,
    program = buildProgram(context, output),
): Promise<number> {
    let exitCode = 0;
    context.setExitCode = (code: number) => {
        exitCode = code;
    };

    try {
        await program.parseAsync(argv, { from: 'user' });
        return exitCode;
    } catch (err) {
        if (err instanceof Error && 'exitCode' in err) {
            return (err as Error & { exitCode: number }).exitCode;
        }
        output.error(errorMessage(err));
        return exitCode !== 0 ? exitCode : 1;
    }
}

/** Pre-rendered figlet Standard banner for `spur` (byte-identical to figlet.textSync). */
const SPUR_BANNER =
    '                       \n' +
    '  ___ _ __  _   _ _ __ \n' +
    " / __| '_ \\| | | | '__|\n" +
    ' \\__ \\ |_) | |_| | |   \n' +
    ' |___/ .__/ \\__,_|_|   \n' +
    '     |_|               ';

/** Render the startup ASCII banner without runtime font parsing or file I/O. */
export function bannerText(): string {
    return SPUR_BANNER;
}

/**
 * Startup-banner policy (A31/0719) — single composition-root owner. Exact argv
 * tokens only: near-misses like `--no-logos` must not suppress the logo. `main()`
 * never consults this — programmatic dispatch stays banner-free by construction.
 */
export function shouldRenderBanner(argv: readonly string[]): boolean {
    // The inline driver parses these transports' stdout (JSON verdicts, fingerprints).
    if (isWorkflowTransportInvocation(argv)) return false;
    // JSON-only output with no --json flag; sp:session-review pipes it to jq.
    if (argv[0] === 'history' && argv[1] === 'timeline') return false;
    // `spur mcp` (feature B9, task 1373): stdout is the NDJSON JSON-RPC channel — a banner
    // would corrupt the stream the client parses.
    if (argv[0] === MCP_COMMAND_NAME) return false;
    // 1218: `builder show-branches --format json` is the same JSON-only surface as `--json`.
    if (argv[0] === 'builder' && argv[1] === 'show-branches' && requestsJsonFormat(argv)) return false;
    return !argv.some((arg) => arg === '--no-logo' || arg === '--json' || arg === '--quiet' || arg === '--silent');
}

/** `--format json` in either spelling; a machine consumer parses this verb's stdout. */
function requestsJsonFormat(argv: readonly string[]): boolean {
    const index = argv.indexOf('--format');
    return argv.includes('--format=json') || (index !== -1 && argv[index + 1] === 'json');
}

/** CLI entry point extracted for test coverage. Does NOT call process.exit(). */
export async function runCli(): Promise<number> {
    const argv = process.argv.slice(2);
    const isMetaFlag =
        argv.length === 1 && (argv[0] === '--version' || argv[0] === '-V' || argv[0] === '--help' || argv[0] === '-h');
    // Machine-wide settings live in `~/.config/spur/.env` (template: `.env.example`), so the
    // LaunchAgent gateway, `spur mcp --gateway` and every child see the same tokens and ports.
    // Explicit exports still win, and the suite must never read the operator's real file.
    if (!isMetaFlag && getEnvVar('NODE_ENV') !== 'test' && getEnvVar('SPUR_SKIP_GLOBAL_CONFIG') !== 'true') {
        await loadGlobalEnvFile({ cwd: process.cwd(), env: getEnvVars() });
    }
    if (shouldRenderBanner(argv)) {
        consoleOutput.write(bannerText());
    }
    try {
        return await main();
    } finally {
        // A local decision maker owns resources outside the heap (a loaded ONNX agent, a child
        // server); the CLI owns the service, so it releases them at the process boundary.
        await disposeDecisionServices();
    }
}

if (import.meta.main) {
    // main() closes its runtime and DB; natural shutdown also drains buffered pipe output.
    process.exitCode = await runCli();
}
