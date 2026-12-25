import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { Command } from '@commander-js/extra-typings';
import {
    aggregateCrossProjectSignals,
    defaultResolveOwnerPort,
    FleetService,
    type FleetServiceContext,
    isGatewayAnswering,
    isLocalHost,
    isPortLive,
    loopbackFetch,
    type OrchestratorBinding,
    ProjectRegistry,
    type ProjectStartResult,
    readImportedProjection,
    resolveImportedAgainstLocal,
    startGatewayViaSupervisor,
    startRegisteredProject,
    stopRegisteredProject,
    validatePeerHost,
    validatePeerScopes,
} from '@gobing-ai/spur-app';
import { buildConfigFromEnv, getEnvVars } from '@gobing-ai/spur-config';
import {
    findRegistryFindings,
    findRegistrySuspects,
    type ProjectEntry,
    resolveProjectGatewayUrl,
    resolveProjectPrefix,
    resolveRemoteBoardUrl,
} from '@gobing-ai/spur-config/loader';
import { createMigratedDb, type DbAdapter, type ProjectStrategy, ProjectStrategyDao } from '@gobing-ai/spur-domain';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { bootFree } from '../boot-free-route';
import type { CliContext } from '../context';
import { toEnvelopeJson, writeJsonError } from '../output';
import { fetchInviteOverSsh } from '../services/peer-ssh';
import { collectCliNounStatus, renderNounStatusHuman } from '../status-runner';
import { resolveDaemonDeps } from './self/shared';
import { SHARED_OPTIONS } from './shared-options';

/** One row of a `--all` fleet sweep — one row per registry entry, whatever its outcome. */
interface FleetRow {
    name: string;
    host: string;
    outcome: 'started' | 'alreadyRunning' | 'stopped' | 'failed' | 'skipped';
    port?: number;
    reason?: string;
}

function fleetRow(
    entry: ProjectEntry,
    outcome: FleetRow['outcome'],
    extra: { port?: number; reason?: string } = {},
): FleetRow {
    return {
        name: entry.name,
        host: entry.host ?? 'localhost',
        outcome,
        ...(extra.port === undefined || extra.port <= 0 ? {} : { port: extra.port }),
        ...(extra.reason === undefined ? {} : { reason: extra.reason }),
    };
}

/**
 * Emit a `--all` sweep: JSON `{ ok, results }` (ok false iff any row failed), or one text line per
 * row. The caller owns the exit code — `ok` and the exit code must agree.
 */
function writeFleetRows(
    context: CliContext,
    rows: FleetRow[],
    options: { json?: boolean; jsonEnvelope?: boolean },
): void {
    if (options.json) {
        context.output.write(
            toEnvelopeJson(
                { ok: !rows.some((row) => row.outcome === 'failed'), results: rows },
                {
                    enveloped: options.jsonEnvelope,
                },
            ),
        );
        return;
    }
    for (const row of rows) {
        const port = row.port === undefined ? '' : ` ${row.port}`;
        const reason = row.reason === undefined ? '' : ` — ${row.reason}`;
        context.output.write(`${row.outcome} ${row.name}${port}${reason}`);
    }
}

/**
 * Start one registry entry (shared by the single-target and `--all` paths).
 *
 * `reservedPorts` carries the gateway's fixed port so the allocation band can never hand it to a
 * project serve — the same reserved set `spur self serve --gateway` uses for its lazy start.
 */
async function startOne(
    registry: ProjectRegistry,
    target: string,
    reservedPorts: ReadonlySet<number>,
    overrides: { entry?: ProjectEntry; port?: number } = {},
): Promise<{ entry?: ProjectEntry; result: ProjectStartResult }> {
    const entry = overrides.entry ?? (await registry.getByName(target)) ?? (await registry.getByPath(target));
    const result = await startRegisteredProject(registry, target, {
        ...(entry === undefined ? {} : { entry }),
        port: overrides.port,
        owner: null,
        startedBy: 'cli',
        reservedPorts,
    });
    return { ...(entry === undefined ? {} : { entry }), result };
}

/**
 * Ownership-verified stop of one local entry (shared by the single-target and `--all` paths).
 * A refusal never clears the port: only a verified stop writes `port: 0`.
 */
async function stopOne(registry: ProjectRegistry, entry: ProjectEntry): Promise<{ stopped: boolean; reason?: string }> {
    const result = await stopRegisteredProject(entry, { processExecutor: new NodeProcessExecutor() });
    if (!result.stopped) {
        return { stopped: false, ...(result.reason === undefined ? {} : { reason: result.reason }) };
    }
    await registry.setPort(entry.path, 0, entry.host);
    return { stopped: true };
}

/**
 * Registers the `spur projects` CLI command group (add, remove, list, start, stop).
 */

export function registerProjectsCommand(program: Command, context: CliContext): void {
    const projectsCmd = program.command('projects').summary('manage the Spur multi-project registry');

    projectsCmd
        .command('add')
        .argument('<path>', 'Project root directory path')
        .option('--host <host>', 'Host for local or remote project (default: "localhost")')
        .option('--prefix <slug>', 'URL path prefix for a local project on the gateway (default: /<name slug>)')
        .option(...SHARED_OPTIONS.portProjects, parseInt)
        .option(...SHARED_OPTIONS.nameProjectDisplay)
        .option(...SHARED_OPTIONS.jsonProjectsResponse)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (pathArg, options) => {
            try {
                const host = options.host ?? 'localhost';
                const isLocal = isLocalHost(host);
                let absolutePath = pathArg;

                if (isLocal) {
                    absolutePath = resolve(context.cwd, pathArg);
                    if (!(await context.fs.exists(absolutePath))) {
                        throw new Error(`Directory does not exist: ${absolutePath}`);
                    }
                }
                // K47 R9: `--port` pins the bind port; `--port 0` clears the pin. The range and the
                // cross-entry uniqueness are the registry's own validation (ADR-037 amendment); the
                // gateway port is machine config, so it is refused here.
                const rawPort = options.port;
                if (rawPort !== undefined && !Number.isInteger(rawPort)) {
                    throw new Error(`Invalid --port "${rawPort}": expected an integer`);
                }
                const gatewayPort = buildConfigFromEnv(getEnvVars()).server.gateway.port;
                if (rawPort !== undefined && rawPort > 0 && rawPort === gatewayPort) {
                    throw new Error(
                        `Port ${rawPort} is the project gateway's port; choose another with --port (0 clears the pin)`,
                    );
                }
                const name = options.name ?? basename(absolutePath);
                const registry = new ProjectRegistry();
                const entry = await registry.upsert({
                    path: absolutePath,
                    name,
                    host,
                    prefix: options.prefix,
                    ...(rawPort === undefined ? {} : { preferredPort: rawPort }),
                });

                if (options.json) {
                    context.output.write(
                        toEnvelopeJson({ ok: true, project: entry }, { enveloped: options.jsonEnvelope }),
                    );
                } else {
                    const hostLabel = !isLocalHost(entry.host) ? ` on host ${entry.host}` : '';
                    const prefixLabel = entry.prefix ? ` (gateway /${entry.prefix.slice(1)})` : '';
                    const pinLabel = entry.preferredPort ? ` (pinned port ${entry.preferredPort})` : '';
                    context.output.write(
                        `Registered project "${entry.name}" at ${entry.path}${hostLabel}${prefixLabel}${pinLabel}`,
                    );
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            { ok: false, error: message },
                            { enveloped: options.jsonEnvelope, error: { code: 'INTERNAL_ERROR', message: message } },
                        ),
                    );
                } else {
                    context.output.error(`Error: ${message}`);
                }
                context.setExitCode(1);
            }
        });

    projectsCmd
        .command('remove')
        .argument('<target>', 'Project display name or directory path')
        .option('--host <host>', 'Remove only the entry registered for this host (default: every match)')
        .option(...SHARED_OPTIONS.jsonProjectsResponse)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (target, options) => {
            try {
                const registry = new ProjectRegistry();
                const removed = await registry.remove(target, options.host);
                if (!removed) {
                    throw new Error(`Project not found in registry: "${target}"`);
                }

                if (options.json) {
                    context.output.write(
                        toEnvelopeJson({ ok: true, removed: target }, { enveloped: options.jsonEnvelope }),
                    );
                } else {
                    context.output.write(`Removed project "${target}" from registry`);
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            { ok: false, error: message },
                            { enveloped: options.jsonEnvelope, error: { code: 'INTERNAL_ERROR', message } },
                        ),
                    );
                } else {
                    context.output.error(`Error: ${message}`);
                }
                context.setExitCode(1);
            }
        });

    projectsCmd
        .command('clean')
        .alias('refresh')
        .description('purge missing project directories, report stale entries and terminate lingering processes')
        .option('--no-terminate-processes', 'Skip process termination on occupied ports')
        .option(
            '--remove-suspects',
            'Also remove entries whose directory exists but whose path is ephemeral or registered more than once',
        )
        .option(...SHARED_OPTIONS.jsonProjectsResponse)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (options) => {
            try {
                const registry = new ProjectRegistry();
                // Suspects first: `refreshProjects` only purges missing directories, so an entry whose
                // ephemeral root still exists survived every sweep (Q R7).
                const registered = await registry.peek().projects;
                // The owner claim is the only authority on which port a path actually serves; a
                // stored number that disagrees is reported, never used to remove the entry.
                const portOwners = new Map<string, number>();
                for (const project of registered) {
                    if (project.port <= 0 || !isLocalHost(project.host)) continue;
                    const owner = await defaultResolveOwnerPort(project.path);
                    if (owner !== null) portOwners.set(project.path, owner);
                }
                const suspects = findRegistrySuspects(registered, { tmpdir: tmpdir(), portOwners });
                const removedSuspects: string[] = [];
                if (options.removeSuspects === true) {
                    for (const suspect of suspects) {
                        // A port mismatch alone never justifies deleting a registration.
                        if (suspect.reasons.every((reason) => reason === 'foreign-port')) continue;
                        if (await registry.remove(suspect.path, suspect.host)) removedSuspects.push(suspect.name);
                    }
                }
                const result = await registry.refreshProjects({
                    terminateProcesses: options.terminateProcesses !== false,
                });

                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            {
                                ok: true,
                                purgedCount: result.purgedProjects.length,
                                purgedProjects: result.purgedProjects,
                                suspects,
                                ...(options.removeSuspects === true ? { removedSuspects } : {}),
                                terminatedProcesses: result.terminatedProcesses,
                                ...(result.orphaned && result.orphaned.length > 0 ? { orphaned: result.orphaned } : {}),
                                ...(result.orphanErrors && result.orphanErrors.length > 0
                                    ? { orphanErrors: result.orphanErrors }
                                    : {}),
                                ...(result.resetPorts && result.resetPorts.length > 0
                                    ? { resetPorts: result.resetPorts }
                                    : {}),
                            },
                            { enveloped: options.jsonEnvelope },
                        ),
                    );
                } else if (
                    result.purgedProjects.length === 0 &&
                    result.terminatedProcesses.length === 0 &&
                    (!result.orphaned || result.orphaned.length === 0) &&
                    (!result.orphanErrors || result.orphanErrors.length === 0) &&
                    (!result.resetPorts || result.resetPorts.length === 0) &&
                    suspects.length === 0
                ) {
                    context.output.write('Registry is clean. No stale project entries found.');
                } else {
                    if (suspects.length > 0) {
                        context.output.write(
                            `Found ${suspects.length} suspect project entr${suspects.length === 1 ? 'y' : 'ies'}:`,
                        );
                        for (const suspect of suspects) {
                            context.output.write(`- ${suspect.message}`);
                        }
                        context.output.write(
                            options.removeSuspects === true
                                ? `Removed ${removedSuspects.length} suspect entr${removedSuspects.length === 1 ? 'y' : 'ies'}.`
                                : 'Nothing removed; re-run with --remove-suspects to delete them.',
                        );
                    }
                    if (result.purgedProjects.length > 0) {
                        context.output.write(`Purged ${result.purgedProjects.length} stale project(s):`);
                        for (const project of result.purgedProjects) {
                            context.output.write(`- ${project.name} (${project.path})`);
                        }
                    }
                    if (result.terminatedProcesses.length > 0) {
                        context.output.write(`Terminated ${result.terminatedProcesses.length} lingering process(es):`);
                        for (const proc of result.terminatedProcesses) {
                            context.output.write(`- PID ${proc.pid} on port ${proc.port} (${proc.signal})`);
                        }
                    }
                    if (options.terminateProcesses === false && result.orphaned && result.orphaned.length > 0) {
                        context.output.write(`Found ${result.orphaned.length} orphaned supervised process(es):`);
                        for (const orphan of result.orphaned) {
                            context.output.write(`- ${orphan.kind} ${orphan.id} (PID ${orphan.pid})`);
                        }
                    }
                    if (result.orphanErrors && result.orphanErrors.length > 0) {
                        context.output.write(`Failed to signal ${result.orphanErrors.length} orphaned process(es):`);
                        for (const err of result.orphanErrors) {
                            context.output.write(`- ${err.kind} ${err.id} (PID ${err.pid}): ${err.error}`);
                        }
                    }
                    if (result.resetPorts && result.resetPorts.length > 0) {
                        context.output.write(`Reset ${result.resetPorts.length} closed port(s):`);
                        for (const project of result.resetPorts) {
                            const hostLabel = !isLocalHost(project.host) ? `${project.host}:` : '';
                            context.output.write(`- ${project.name} (${hostLabel}${project.port} -> 0)`);
                        }
                    }
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            { ok: false, error: message },
                            { enveloped: options.jsonEnvelope, error: { code: 'INTERNAL_ERROR', message } },
                        ),
                    );
                } else {
                    context.output.error(`Error: ${message}`);
                }
                context.setExitCode(1);
            }
        });

    projectsCmd
        .command('list')
        .option(...SHARED_OPTIONS.jsonProjectsArray)
        .option(
            '--fleet',
            "Also resolve each project's agent.fleet declaration and orchestrator binding (0835/0836/0858)",
        )
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (options) => {
            try {
                const registry = new ProjectRegistry();
                const rawProjects = await registry.list();

                // Local public URLs stay canonical regardless of gateway liveness; availability is
                // reported separately. Listing never starts a gateway.
                const server = buildConfigFromEnv(getEnvVars()).server;
                const gatewayPort = server.gateway.port;
                const gatewayLive = await isGatewayAnswering(gatewayPort);

                const localProjects = await Promise.all(
                    rawProjects.map(async (p) => {
                        const prefix = resolveProjectPrefix(p);
                        const host = p.host ?? 'localhost';
                        return {
                            ...p,
                            running: p.port > 0 ? await isPortLive(p.port, undefined, p.host) : false,
                            prefix,
                            url:
                                resolveProjectGatewayUrl(p, { host: server.host, port: gatewayPort }, '/board') ??
                                resolveRemoteBoardUrl(host, p.port, '/board'),
                        };
                    }),
                );
                // G93 1709 R3: imported peer projects merge at read time as `<peer name>-<prefix>`
                // with their origin; a hand-written local entry wins a conflict.
                const importedProjects = resolveImportedAgainstLocal(
                    readImportedProjection(getEnvVars()).projects,
                    rawProjects,
                ).map((row) => ({
                    name: row.alias,
                    path: null as string | null,
                    host: 'localhost',
                    port: 0,
                    running: row.available,
                    prefix: row.prefix,
                    url: `http://${server.host}:${gatewayPort}${row.prefix}/board`,
                    imported: true,
                    origin: row.peerName,
                    available: row.available,
                    ...(row.unavailableReason === undefined ? {} : { unavailableReason: row.unavailableReason }),
                    ...(row.description === undefined ? {} : { description: row.description }),
                }));
                const projects = [...localProjects, ...importedProjects];

                // --fleet (0835/0836/0858): resolve each project's agent.fleet section
                // and orchestrator binding under the existing verb (no new noun —
                // public-surface rule). Per-project config is re-layered so
                // executor/capability resolution reads THAT project's config, not the
                // caller's; a project that fails resolution reports the error instead of
                // failing the whole listing.
                //
                // 0836: orchestrator state reads `project_claims` from the PROJECT's own
                // db, opened lazily through `openDb` — only projects whose pointer
                // actually resolves touch SQLite; missing/unresolvable states never do.
                // The adapter is process-transient (the CLI exits after listing), so it
                // is not closed here.
                const openProjectDb = async (projectPath: string): Promise<DbAdapter> => {
                    const url = join(projectPath, '.spur', 'spur.db');
                    await context.fs.ensureDir(dirname(url));
                    return createMigratedDb({ url });
                };
                const fleets = options.fleet
                    ? await Promise.all(
                          localProjects.map(async (p) => {
                              // Built inside each try: the project's config load is the first
                              // step, so a sibling project with an invalid (or retired-source)
                              // config reports `fleet: unavailable` naming the loader's message
                              // instead of aborting the whole listing (0858 R2/R5).
                              const loadStrict = context.loadAgentConfigStrict ?? context.loadAgentConfig;
                              const fleetCtx = async (): Promise<FleetServiceContext> => ({
                                  output: context.output,
                                  spurConfig: (await loadStrict(p.path)) ?? undefined,
                                  roles: context.agentRoles,
                                  fs: context.fs,
                                  openDb: openProjectDb,
                              });
                              let fleet: Awaited<ReturnType<FleetService['resolve']>> | null = null;
                              let error: string | undefined;
                              try {
                                  fleet = await new FleetService(await fleetCtx()).resolve(p.path);
                              } catch (err) {
                                  error = err instanceof Error ? err.message : String(err);
                              }
                              let orchestrator: OrchestratorBinding | null = null;
                              let orchestratorError: string | undefined;
                              try {
                                  orchestrator = await new FleetService(await fleetCtx()).resolveOrchestrator(p.path);
                              } catch (err) {
                                  orchestratorError = err instanceof Error ? err.message : String(err);
                              }
                              // 0838: the persisted strategy (R1) — read-only here; a
                              // project with no row reports the `rest` default and never
                              // writes one (the Board/runtime owns persistence).
                              let strategy: ProjectStrategy | null = null;
                              let strategyError: string | undefined;
                              try {
                                  strategy = await new ProjectStrategyDao(await openProjectDb(p.path)).get(p.path);
                              } catch (err) {
                                  strategyError = err instanceof Error ? err.message : String(err);
                              }
                              return {
                                  path: p.path,
                                  fleet,
                                  ...(error !== undefined ? { error } : {}),
                                  orchestrator,
                                  ...(orchestratorError !== undefined ? { orchestratorError } : {}),
                                  strategy,
                                  ...(strategyError !== undefined ? { strategyError } : {}),
                              };
                          }),
                      )
                    : null;

                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            {
                                gateway: { host: server.host, port: gatewayPort, running: gatewayLive },
                                projects: fleets
                                    ? [
                                          ...localProjects.map((p, i) => {
                                              const f = fleets[i];
                                              return {
                                                  ...p,
                                                  fleet: f?.fleet ?? null,
                                                  ...(f?.error !== undefined ? { fleetError: f.error } : {}),
                                                  orchestrator: f?.orchestrator ?? null,
                                                  ...(f?.orchestratorError !== undefined
                                                      ? { orchestratorError: f.orchestratorError }
                                                      : {}),
                                                  strategy: f?.strategy ?? null,
                                                  ...(f?.strategyError !== undefined
                                                      ? { strategyError: f.strategyError }
                                                      : {}),
                                              };
                                          }),
                                          ...importedProjects.map((p) => ({ ...p, fleet: null })),
                                      ]
                                    : projects,
                            },
                            { enveloped: options.jsonEnvelope },
                        ),
                    );
                } else {
                    if (projects.length === 0) {
                        context.output.write('No projects registered.');
                        return;
                    }
                    // Derived findings are report-only at load (task 1357) — the same derivation the
                    // Board renders, so both surfaces name the same remedy (Q R6).
                    for (const finding of findRegistryFindings(rawProjects)) {
                        context.output.write(`Warning: ${finding.message}`);
                    }
                    context.output.write(
                        `Gateway: http://${server.host}:${gatewayPort} ${gatewayLive ? '[RUNNING]' : '[UNAVAILABLE]'}`,
                    );
                    context.output.write('Registered Projects:\n');
                    for (const [i, p] of localProjects.entries()) {
                        const hostLabel = !isLocalHost(p.host) ? ` (${p.host})` : '';
                        const status = p.running ? `[RUNNING: ${p.port}]` : '[STOPPED]';
                        context.output.write(`- ${p.name}${hostLabel} ${status} (${p.path})`);
                        // The route an operator needs is the prefix; a remote entry has none.
                        context.output.write(`    prefix: ${p.prefix ?? 'none (remote)'}`);
                        // Local routes stay canonical for stopped/gateway-down entries; only remote
                        // entries retain the old running-only direct URL display.
                        if (p.prefix !== null || p.running) {
                            context.output.write(`    url: ${p.url}`);
                        } else {
                            context.output.write(
                                `    url: none (stopped; start it with spur projects start ${p.name})`,
                            );
                        }
                        const f = fleets?.[i];
                        if (f === undefined) continue;
                        if (f.fleet === null) {
                            context.output.write(`    fleet: unavailable (${f.error})`);
                            continue;
                        }
                        if (f.fleet.missing.includes('no-declaration')) {
                            context.output.write('    fleet: no declaration (agent.fleet)');
                            continue;
                        }
                        // 0858 R5: the off switch is named, not implied by an empty roster.
                        // The roster still prints — a disabled fleet is a resolved state.
                        if (f.fleet.missing.includes('fleet-disabled')) {
                            context.output.write('    fleet: disabled (agent.fleet.enabled: false)');
                        }
                        for (const m of f.fleet.members) {
                            const flag = m.enabled ? '' : ' [disabled]';
                            const role = m.role ?? '-';
                            context.output.write(
                                `    - ${m.instanceId}${flag} role=${role} executor=${m.executor} fsWrite=${m.capabilityState} write=${m.writeCapable}`,
                            );
                        }
                        if (f.fleet.missing.includes('no-enabled-members')) {
                            context.output.write('    fleet: no enabled members');
                        }
                        // 0836 R4: `missing` (nothing bound) and `bound-offline` (bound,
                        // no live claim) are different lines with different next actions.
                        const o = f.orchestrator;
                        if (o !== null) {
                            switch (o.state) {
                                case 'bound-online':
                                    context.output.write(
                                        `    orchestrator: bound-online ${o.instanceId} (holder ${o.holderId})`,
                                    );
                                    break;
                                case 'bound-offline':
                                    context.output.write(
                                        `    orchestrator: bound-offline ${o.instanceId} (no live claim)`,
                                    );
                                    break;
                                case 'missing':
                                    context.output.write(`    orchestrator: missing (${o.reason})`);
                                    break;
                                case 'unresolvable':
                                    context.output.write(`    orchestrator: unresolvable (${o.reason})`);
                                    break;
                            }
                        } else if (f.orchestratorError !== undefined) {
                            context.output.write(`    orchestrator: unavailable (${f.orchestratorError})`);
                        }
                        // 0838 R1: the persisted strategy, or the `rest` default (never written by a read).
                        if (f.strategy !== null) {
                            context.output.write(
                                `    strategy: ${f.strategy.strategy} (v${f.strategy.strategyVersion})`,
                            );
                        } else if (f.strategyError !== undefined) {
                            context.output.write(`    strategy: unavailable (${f.strategyError})`);
                        } else {
                            context.output.write('    strategy: rest (default)');
                        }
                    }
                    for (const p of importedProjects) {
                        context.output.write(
                            `- ${p.name} (imported from ${p.origin}) ${p.available ? '[AVAILABLE]' : '[UNAVAILABLE]'}`,
                        );
                        context.output.write(`    prefix: ${p.prefix}`);
                        context.output.write(`    url: ${p.url}`);
                    }
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            { ok: false, error: message },
                            { enveloped: options.jsonEnvelope, error: { code: 'INTERNAL_ERROR', message } },
                        ),
                    );
                } else {
                    context.output.error(`Error: ${message}`);
                }
                context.setExitCode(1);
            }
        });

    projectsCmd
        .command('start')
        .argument('[target]', 'Project display name or path (optional with --all or --gateway)')
        .option(...SHARED_OPTIONS.allProjects)
        .option(...SHARED_OPTIONS.portProjects, parseInt)
        .option('--gateway', 'Start the one-port project gateway detached through the supervisor path')
        .option(...SHARED_OPTIONS.jsonProjectsResponse)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (target, options) => {
            try {
                const port = typeof options.port === 'number' && !Number.isNaN(options.port) ? options.port : undefined;
                // K47 R4: a fleet sweep owns its own targets and ports — refuse the combination
                // before the registry is read or any serve is spawned.
                if (options.all === true && target !== undefined) {
                    throw new Error(
                        '--all cannot be combined with a <target>: it starts every local project in the registry',
                    );
                }
                if (options.all === true && port !== undefined) {
                    throw new Error('--all cannot be combined with --port: each project keeps its own port');
                }
                if (options.all === true && options.gateway === true) {
                    throw new Error(
                        '--all cannot be combined with --gateway: --all starts project serves, not the gateway',
                    );
                }

                const server = buildConfigFromEnv(getEnvVars()).server;
                const reservedPorts = new Set([server.gateway.port]);

                if (options.gateway === true) {
                    const port =
                        typeof options.port === 'number' && !Number.isNaN(options.port) ? options.port : undefined;
                    const gatewayResult = await startGatewayViaSupervisor({
                        port,
                        gatewayDeps: resolveDaemonDeps(port),
                    });
                    if (options.json) {
                        context.output.write(
                            toEnvelopeJson(
                                {
                                    ok: true,
                                    gateway: {
                                        port: gatewayResult.port,
                                        pid: gatewayResult.pid,
                                    },
                                    running: true,
                                    url: gatewayResult.url,
                                },
                                { enveloped: options.jsonEnvelope },
                            ),
                        );
                    } else {
                        context.output.write(`Gateway started at ${gatewayResult.url}`);
                    }
                    return;
                }
                const registry = new ProjectRegistry();
                if (options.all === true) {
                    const rows: FleetRow[] = [];
                    for (const entry of await registry.list()) {
                        // A remote entry is another machine's serve: this CLI cannot spawn it and
                        // probing locally would report a healthy remote as stopped.
                        if (!isLocalHost(entry.host)) {
                            rows.push(
                                fleetRow(entry, 'skipped', { port: entry.port, reason: `remote on ${entry.host}` }),
                            );
                            continue;
                        }
                        try {
                            const { result } = await startOne(registry, entry.path, reservedPorts, { entry });
                            rows.push(
                                fleetRow(entry, result.alreadyRunning ? 'alreadyRunning' : 'started', {
                                    port: result.port,
                                }),
                            );
                        } catch (err) {
                            rows.push(
                                fleetRow(entry, 'failed', { reason: err instanceof Error ? err.message : String(err) }),
                            );
                        }
                    }
                    writeFleetRows(context, rows, options);
                    if (rows.some((row) => row.outcome === 'failed')) context.setExitCode(1);
                    return;
                }
                if (!target) {
                    throw new Error('missing required argument <target> (or pass --all or --gateway)');
                }
                const { entry: selectedEntry, result } = await startOne(registry, target, reservedPorts, {
                    ...(port === undefined ? {} : { port }),
                });
                const publicUrl =
                    selectedEntry === undefined || isLocalHost(selectedEntry.host)
                        ? (resolveProjectGatewayUrl(
                              {
                                  name: result.name,
                                  host: selectedEntry?.host ?? 'localhost',
                                  prefix: selectedEntry?.prefix,
                              },
                              { host: server.host, port: server.gateway.port },
                              '/board',
                          ) ?? result.url)
                        : result.url;

                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            {
                                ok: true,
                                project: {
                                    name: result.name,
                                    path: result.path,
                                    port: result.port,
                                },
                                running: true,
                                alreadyRunning: result.alreadyRunning,
                                url: publicUrl,
                            },
                            { enveloped: options.jsonEnvelope },
                        ),
                    );
                } else if (result.alreadyRunning) {
                    context.output.write(`Project "${result.name}" is already running at ${publicUrl}`);
                } else {
                    context.output.write(`Started project "${result.name}" on ${publicUrl}`);
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            { ok: false, error: message },
                            { enveloped: options.jsonEnvelope, error: { code: 'INTERNAL_ERROR', message } },
                        ),
                    );
                } else {
                    context.output.error(`Error: ${message}`);
                }
                context.setExitCode(1);
            }
        });

    projectsCmd
        .command('stop')
        .argument('[target]', 'Project display name or path (optional with --all)')
        .option(...SHARED_OPTIONS.allProjects)
        .option(...SHARED_OPTIONS.jsonProjectsResponse)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (target, options) => {
            try {
                if (options.all === true && target !== undefined) {
                    throw new Error(
                        '--all cannot be combined with a <target>: it stops every local project in the registry',
                    );
                }
                const registry = new ProjectRegistry();
                if (options.all === true) {
                    const rows: FleetRow[] = [];
                    for (const entry of await registry.list()) {
                        if (!isLocalHost(entry.host)) {
                            rows.push(
                                fleetRow(entry, 'skipped', { port: entry.port, reason: `remote on ${entry.host}` }),
                            );
                            continue;
                        }
                        const result = await stopOne(registry, entry);
                        rows.push(
                            result.stopped
                                ? fleetRow(entry, 'stopped', { port: entry.port })
                                : fleetRow(entry, 'failed', {
                                      port: entry.port,
                                      reason: result.reason ?? 'stop refused',
                                  }),
                        );
                    }
                    writeFleetRows(context, rows, options);
                    if (rows.some((row) => row.outcome === 'failed')) context.setExitCode(1);
                    return;
                }
                if (target === undefined) {
                    throw new Error('missing required argument <target> (or pass --all)');
                }
                const entry = (await registry.getByName(target)) ?? (await registry.getByPath(target));
                if (!entry) {
                    throw new Error(`Project not found: "${target}"`);
                }

                // A remote entry is another machine's serve: this CLI cannot verify or
                // signal it, and probing locally read an absent local listener as "already
                // stopped", clearing the remote port while its serve kept listening.
                if (!isLocalHost(entry.host)) {
                    throw new Error(
                        `Refusing to stop "${entry.name}": it is a remote project on ${entry.host}` +
                            `${entry.port > 0 ? `:${entry.port}` : ''}. Stop that serve on ${entry.host}, or remove the entry with \`spur projects remove ${entry.name} --host ${entry.host}\`.`,
                    );
                }

                // 1156: the shared ownership-verified stop — a live listener is
                // signaled only after it proves service:spur and this exact
                // project path over loopback HTTP, with the PID rediscovered
                // unchanged. A foreign/unverified listener is refused (exit 1,
                // port preserved, never reported Stopped); an absent listener is
                // an idempotent success that clears the stale port.
                const result = await stopOne(registry, entry);
                if (!result.stopped) {
                    throw new Error(result.reason ?? `Refused to stop project "${entry.name}"`);
                }

                if (options.json) {
                    context.output.write(
                        toEnvelopeJson({ ok: true, stopped: entry.name }, { enveloped: options.jsonEnvelope }),
                    );
                }
                // Text mode stays silent on success: the exit code is the signal.
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            { ok: false, error: message },
                            { enveloped: options.jsonEnvelope, error: { code: 'INTERNAL_ERROR', message } },
                        ),
                    );
                } else {
                    context.output.error(`Error: ${message}`);
                }
                context.setExitCode(1);
            }
        });

    projectsCmd
        .command('signals')
        .summary('aggregate anonymized failure signatures across registered local projects')
        .option('--window-days <n>', 'Lookback window in days', '30')
        .option('--min-projects <n>', 'Minimum distinct projects required for crossProject flag', '2')
        .option(...SHARED_OPTIONS.jsonProjectsResponse)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (options) => {
            try {
                const windowDays = Number(options.windowDays);
                const minProjects = Number(options.minProjects);
                if (!Number.isInteger(windowDays) || windowDays < 1) {
                    throw new Error(`Invalid --window-days value: "${options.windowDays}"`);
                }
                if (!Number.isInteger(minProjects) || minProjects < 1) {
                    throw new Error(`Invalid --min-projects value: "${options.minProjects}"`);
                }

                const result = await aggregateCrossProjectSignals({
                    sourceRepoRoot: context.cwd,
                    windowDays,
                    minProjects,
                });

                if (options.json) {
                    context.output.write(toEnvelopeJson(result, { enveloped: options.jsonEnvelope }));
                } else {
                    const crossCount = result.signals.filter((s) => s.crossProject).length;
                    context.output.write(
                        `Signals: ${result.signals.length} (${crossCount} cross-project), projects: ${result.projects.length}, skipped: ${result.skippedProjects.length}`,
                    );
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            { ok: false, error: message },
                            { enveloped: options.jsonEnvelope, error: { code: 'INTERNAL_ERROR', message } },
                        ),
                    );
                } else {
                    context.output.error(`Error: ${message}`);
                }
                context.setExitCode(1);
            }
        });

    // Feature A861: read-only registry/project status (never list(), which heals entries).
    projectsCmd
        .command('pair')
        .summary('pair this machine with a peer by invite code over pinned TLS')
        .option('--invite', 'Create a single-use invite code valid for 10 minutes')
        .option('--host <host>', 'Peer host to pair with')
        .option('--port <n>', 'Peer listener port (default: gateway port, 3000)', (value) => Number(value))
        .option('--code <code>', 'Single-use invite code from the peer')
        .option(
            '--scope <scope>',
            'Scope granted to the peer and requested from it (repeatable; default a2a:send, mcp:read)',
            (value: string, previous: string[] = []) => [...previous, value],
            [] as string[],
        )
        .option('--name <name>', 'Display name for the peer')
        .option(...SHARED_OPTIONS.dryRunPeerPair)
        .option(...SHARED_OPTIONS.json)
        .allowExcessArguments(false)
        .action(async (options) => {
            try {
                const inviteMode = options.invite === true;
                const hostOption = typeof options.host === 'string' ? options.host.trim() : '';
                if (inviteMode && options.host !== undefined) {
                    throw new Error('--invite cannot be combined with --host: choose one pairing mode');
                }
                if (!inviteMode && hostOption === '') {
                    throw new Error(
                        'specify --invite to create a code on this machine, or --host <h> [--code <c>] to pair with a peer',
                    );
                }
                if (
                    inviteMode &&
                    (options.code !== undefined ||
                        options.port !== undefined ||
                        options.name !== undefined ||
                        options.dryRun === true)
                ) {
                    throw new Error('--invite accepts only --scope and --json');
                }
                if (!inviteMode) validatePeerHost(hostOption);
                if (options.code !== undefined && (typeof options.code !== 'string' || options.code.trim() === '')) {
                    throw new Error('--code must not be empty; omit --code to fetch an invite over SSH');
                }
                const env = getEnvVars();
                const gateway = buildConfigFromEnv(env).server.gateway;
                const scopes = Array.isArray(options.scope) && options.scope.length > 0 ? options.scope : undefined;
                validatePeerScopes(scopes);
                const peerPort = options.port === undefined ? gateway.port : options.port;
                if (
                    !inviteMode &&
                    (typeof peerPort !== 'number' || !Number.isInteger(peerPort) || peerPort < 1 || peerPort > 65535)
                ) {
                    throw new Error(`Invalid --port "${String(options.port)}": expected an integer 1-65535`);
                }
                if (!(await isGatewayAnswering(gateway.port))) {
                    throw new Error(
                        `Local gateway is not running on localhost:${gateway.port}; start it with \`spur self serve --gateway\``,
                    );
                }
                let requested: { path: string; body: Record<string, unknown> };
                if (inviteMode) {
                    requested = { path: '/api/peers/invite', body: scopes === undefined ? {} : { scopes } };
                } else {
                    let code = typeof options.code === 'string' ? options.code.trim() : '';
                    if (code === '') {
                        const outcome = await fetchInviteOverSsh({
                            host: hostOption,
                            ...(scopes === undefined ? {} : { scopes }),
                        });
                        if (!outcome.ok) throw new Error(outcome.message);
                        code = outcome.code;
                    }
                    requested = {
                        path: '/api/peers',
                        body: {
                            host: hostOption,
                            port: peerPort,
                            code,
                            ...(scopes === undefined ? {} : { scopes }),
                            ...(typeof options.name === 'string' && options.name.trim() !== ''
                                ? { name: options.name.trim() }
                                : {}),
                            ...(options.dryRun === true ? { dryRun: true } : {}),
                        },
                    };
                }
                const response = await loopbackFetch(fetch, { env })(
                    `http://localhost:${gateway.port}${requested.path}`,
                    {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify(requested.body),
                    },
                );
                const payload = (await response.json().catch(() => null)) as
                    | (Record<string, unknown> & { error?: { code?: string; message?: string } })
                    | null;
                if (!response.ok || payload === null) {
                    const message = payload?.error?.message ?? `pairing request failed (HTTP ${response.status})`;
                    throw new Error(message);
                }
                if (inviteMode) {
                    const invite = payload.invite as { code: string; scopes: string[]; expiresAt: string };
                    if (options.json) {
                        context.output.write(toEnvelopeJson({ ok: true, invite }, { enveloped: false }));
                    } else {
                        context.output.write(`Invite code: ${invite.code}`);
                        context.output.write(`Scopes: ${invite.scopes.join(', ')}`);
                        context.output.write(`Expires: ${invite.expiresAt} (single use, five attempts)`);
                        context.output.write(
                            'On the other machine run: spur projects pair --host <this-machine> --code <code>',
                        );
                    }
                    return;
                }
                const result = payload as {
                    ok: true;
                    dryRun: boolean;
                    consumed: boolean;
                    stored: boolean;
                    reverseReachable?: boolean;
                    peer: {
                        id: string;
                        name: string;
                        host: string;
                        port: number;
                        scopes: string[];
                        status: string;
                        inventory: {
                            projects: Array<{ name: string; prefix: string; state: string }>;
                            members: Array<{ id: string; agent: string; capabilities: string[]; state: string }>;
                        };
                    };
                };
                if (options.json) {
                    context.output.write(toEnvelopeJson(result, { enveloped: false }));
                    return;
                }
                const peer = result.peer;
                if (result.dryRun) {
                    context.output.write('Dry run — nothing consumed or stored.');
                    context.output.write(`Peer: ${peer.name} (${peer.id}) at ${peer.host}:${peer.port}`);
                    context.output.write(`Scopes: ${peer.scopes.join(', ')}`);
                    context.output.write(`Projects: ${peer.inventory.projects.length}`);
                    for (const project of peer.inventory.projects) {
                        context.output.write(`- ${project.name} ${project.prefix} (${project.state})`);
                    }
                    context.output.write(`Members: ${peer.inventory.members.length}`);
                    for (const member of peer.inventory.members) {
                        context.output.write(`- ${member.id} ${member.agent} (${member.state})`);
                    }
                    context.output.write('Consumed: no; stored: no.');
                    return;
                }
                context.output.write(
                    `Paired with ${peer.name} (${peer.id}) at ${peer.host}:${peer.port} — ${peer.status}`,
                );
                context.output.write(`Scopes: ${peer.scopes.join(', ')}`);
                if (peer.status === 'one-way') {
                    context.output.write(
                        `One-way: ${peer.name} cannot connect back to this machine; allow this machine's peer port or pair again once it is reachable`,
                    );
                } else {
                    context.output.write('Both machines can connect to each other.');
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            { ok: false, error: message },
                            {
                                enveloped: false,
                                error: { code: 'INTERNAL_ERROR', message },
                            },
                        ),
                    );
                } else {
                    context.output.error(`Error: ${message}`);
                }
                context.setExitCode(1);
            }
        });

    projectsCmd
        .command('unpair')
        .summary('end a pairing: revoke local credentials, remove the peer record and notify the peer')
        .description(
            'Revoke all local peer credentials first, remove the peer record, then tell the peer when reachable; when it cannot be reached, print the command to run there.',
        )
        .option('--host <host>', 'Paired peer name or address to unpair')
        .option(...SHARED_OPTIONS.json)
        .allowExcessArguments(false)
        .action(async (options) => {
            try {
                const host = typeof options.host === 'string' ? options.host.trim() : '';
                if (host === '') {
                    throw new Error('--host <h> is required: the paired peer name or address to unpair');
                }
                validatePeerHost(host);
                const env = getEnvVars();
                const gateway = buildConfigFromEnv(env).server.gateway;
                if (!(await isGatewayAnswering(gateway.port))) {
                    throw new Error(
                        `Local gateway is not running on localhost:${gateway.port}; start it with \`spur self serve --gateway\``,
                    );
                }
                const response = await loopbackFetch(fetch, { env })(
                    `http://localhost:${gateway.port}/api/peers/unpair`,
                    {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ host }),
                    },
                );
                const payload = (await response.json().catch(() => null)) as
                    | {
                          ok: true;
                          status: 'unpaired' | 'not-paired';
                          host: string;
                          localRevoked: boolean;
                          removed: boolean;
                          remoteNotified: boolean;
                          peer?: { id: string; name: string; host: string; port: number };
                          remoteCleanupCommand?: string;
                          remoteError?: string;
                          error?: { code?: string; message?: string };
                      }
                    | { ok?: false; error?: { code?: string; message?: string } }
                    | null;
                if (!response.ok || payload === null || payload.ok !== true) {
                    const message =
                        (payload as { error?: { message?: string } } | null)?.error?.message ??
                        `unpair request failed (HTTP ${response.status})`;
                    throw new Error(message);
                }
                const result = payload;
                if (options.json) {
                    context.output.write(toEnvelopeJson(result, { enveloped: false }));
                    return;
                }
                if (result.status === 'not-paired') {
                    context.output.write(`No paired peer matches ${result.host}; nothing to unpair.`);
                    return;
                }
                const peer = result.peer;
                context.output.write(
                    peer === undefined
                        ? `Unpaired from ${result.host}. Local credentials revoked and peer record removed.`
                        : `Unpaired from ${peer.name} (${peer.id}) at ${peer.host}:${peer.port}. Local credentials revoked and peer record removed.`,
                );
                if (result.remoteNotified) {
                    context.output.write('The peer removed its side of the pairing.');
                } else {
                    if (result.remoteError !== undefined) {
                        context.output.write(`Could not notify the peer: ${result.remoteError}`);
                    }
                    if (result.remoteCleanupCommand !== undefined) {
                        context.output.write(`On the peer machine run: ${result.remoteCleanupCommand}`);
                    }
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (options.json) {
                    context.output.write(
                        toEnvelopeJson(
                            { ok: false, error: message },
                            { enveloped: false, error: { code: 'INTERNAL_ERROR', message } },
                        ),
                    );
                } else {
                    context.output.error(`Error: ${message}`);
                }
                context.setExitCode(1);
            }
        });

    bootFree(projectsCmd.command('status'), 'status')
        .summary('Read-only project registry and selected-project status')
        .description('Read-only project registry and selected-project status (never heals or rewrites entries).')
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (options) => {
            try {
                const card = await collectCliNounStatus(context, 'projects');
                if (options.json === true) {
                    context.output.write(
                        toEnvelopeJson({ nounStatus: card }, { enveloped: options.jsonEnvelope === true }),
                    );
                } else {
                    context.output.write(renderNounStatusHuman(card));
                }
                context.setExitCode(card.state === 'unavailable' || card.state === 'error' ? 1 : 0);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                if (options.json === true) writeJsonError(context.output, options, message);
                else context.output.error(message);
                context.setExitCode(1);
            }
        });
}
