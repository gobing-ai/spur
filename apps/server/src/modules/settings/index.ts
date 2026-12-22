import {
    collectConfigFiles,
    collectDecisionCatalog,
    collectEffectiveConfig,
    collectGeneralInfo,
    collectNounStatuses,
    collectProjectWorkflows,
    configSecretValues,
    decisionReliability,
    gitContext,
    mapAgentProcessStatus,
    probeToolVersions,
    reduceDecisionReliability,
    registeredDecisionPaths,
    statusProjectId,
    type ToolVersionProbe,
} from '@gobing-ai/spur-app';
import { getEnvVars, IN_MEMORY_DATABASE_URL } from '@gobing-ai/spur-config';
import { contract, type Dependency } from '@gobing-ai/spur-contracts';
import { type DbAdapter, readMemberSessions } from '@gobing-ai/spur-domain';
import { implement } from '@orpc/server';
import { version } from '../../../package.json';
import type { ServerContext } from '../../context';
import { inlineSecretValues, redactSettingsPayload, settingsSecrets } from './redact';

const os = implement(contract).settings;

type SettingsContext = Pick<ServerContext, 'cwd'> &
    Partial<
        Pick<
            ServerContext,
            | 'fleet'
            | 'systemEventDao'
            | 'reloadAgentConfig'
            | 'spurConfig'
            | 'bootConfig'
            | 'databaseTarget'
            | 'fs'
            | 'getDb'
            | 'supervisor'
            | 'workflowService'
        >
    >;

/** Process-wide dependency probe cache (60 s) — tools do not change mid-session. */
const DEPENDENCY_CACHE_MS = 60_000;
let dependencyCache: { at: number; rows: Dependency[] } | null = null;

const cachedProbe: ToolVersionProbe = async (tools, opts) => {
    if (dependencyCache !== null && Date.now() - dependencyCache.at < DEPENDENCY_CACHE_MS) {
        return dependencyCache.rows;
    }
    const rows = await probeToolVersions(tools, opts);
    dependencyCache = { at: Date.now(), rows };
    return rows;
};

/** Bind the read-only Settings procedures to this server's project directory. */
export function createSettingsHandlers(ctx?: SettingsContext) {
    return {
        configs: os.configs.handler(() => readSettingsConfigFiles(ctx)),
        workflows: os.workflows.handler(() => collectProjectWorkflows(ctx)),
        general: os.general.handler(async () => {
            if (!ctx?.cwd) return { runtime: [], dependencies: [], envVars: [] };
            const env = getEnvVars();
            const config = (await ctx.reloadAgentConfig?.().catch(() => null)) ?? ctx.spurConfig ?? null;
            const boot = ctx.bootConfig?.();
            const credentialNames = [
                boot?.a2a?.authEnv,
                boot?.mcp?.authEnv,
                env.SPUR_A2A_AUTH_ENV,
                env.SPUR_MCP_AUTH_ENV,
            ].filter((name): name is string => typeof name === 'string' && name.length > 0);
            const info = await collectGeneralInfo({
                cwd: ctx.cwd,
                env,
                probe: cachedProbe,
                version,
                config,
                credentialNames,
                ...(ctx.databaseTarget !== undefined ? { databaseTarget: ctx.databaseTarget } : {}),
            });
            const secrets = settingsSecrets(env, [
                ...credentialNames.map((name) => env[name] ?? ''),
                ...configSecretValues(config),
            ]);
            const redacted = redactSettingsPayload(info, secrets);
            return {
                ...redacted,
                envVars: info.envVars.map((row, index) => ({ ...row, value: redacted.envVars[index]?.value ?? null })),
            };
        }),
        status: os.status.handler(async () => {
            if (!ctx?.cwd) return { cards: [], generatedAt: new Date().toISOString(), partial: false };
            const env = getEnvVars();
            const cwd = ctx.cwd;
            const config = (await ctx.reloadAgentConfig?.().catch(() => null)) ?? ctx.spurConfig ?? null;
            const fleet = ctx.fleet;
            // Database safety (feature A861): the lazy server DB opener creates/migrates a missing file
            // and ts-db enables WAL, so only an actual in-memory target or an existing file that the
            // server already owns may be read. Anything else reports ledger evidence unavailable.
            const safeDb = async (): Promise<DbAdapter | null> => {
                if (ctx.getDb === undefined || ctx.databaseTarget === undefined) return null;
                if (ctx.databaseTarget === IN_MEMORY_DATABASE_URL) {
                    try {
                        return await ctx.getDb.call(ctx);
                    } catch {
                        return null;
                    }
                }
                const exists = ctx.fs === undefined ? false : await ctx.fs.exists(ctx.databaseTarget);
                if (!exists) return null;
                try {
                    return await ctx.getDb.call(ctx);
                } catch {
                    return null;
                }
            };
            let git: { root: string | null; branch: string | null; dirty: boolean } | undefined;
            try {
                git = await gitContext(cwd);
            } catch {
                git = undefined;
            }
            const supervisor = ctx.supervisor;
            const agentProcesses =
                supervisor === undefined
                    ? undefined
                    : async () => {
                          try {
                              const entries = supervisor.call(ctx).list();
                              let sessions = new Map<string, { mode: string; id?: string }>();
                              try {
                                  const db = await safeDb();
                                  if (db !== null)
                                      sessions = await readMemberSessions(
                                          db,
                                          entries.map((e) => e.agentId),
                                      );
                              } catch {
                                  sessions = new Map();
                              }
                              const map = new Map();
                              for (const entry of entries) {
                                  const session = sessions.get(entry.agentId);
                                  map.set(entry.agentId, {
                                      status: mapAgentProcessStatus(entry.status),
                                      pid: entry.pid ?? null,
                                      ...(session === undefined ? {} : { session }),
                                  });
                              }
                              return map;
                          } catch {
                              return null;
                          }
                      };
            const response = await collectNounStatuses({
                cwd,
                env,
                config,
                version,
                embeddedSchemas: undefined,
                ...(git === undefined ? {} : { git }),
                safeDb,
                ...(fleet !== undefined ? { agentSpecs: () => fleet.call(ctx).listAgentSpecs(cwd) } : {}),
                ...(agentProcesses === undefined ? {} : { agentProcesses }),
                servingSelf: true,
            });
            const secrets = settingsSecrets(env, configSecretValues(config));
            return {
                ...redactSettingsPayload(response, secrets),
                projectId: statusProjectId(cwd),
            };
        }),
        decisions: os.decisions.handler(async () => {
            if (!ctx?.cwd) return { files: [], loadErrors: [], duplicateIds: [] };
            const env = getEnvVars();
            const config = (await ctx.reloadAgentConfig?.().catch(() => null)) ?? null;
            const payload = await collectDecisionCatalog({
                cwd: ctx.cwd,
                registered: registeredDecisionPaths(config),
            });
            return redactSettingsPayload(payload, settingsSecrets(env));
        }),
        decisionReliability: os.decisionReliability.handler(async ({ input }) => {
            if (!ctx?.cwd || ctx.systemEventDao === undefined) return { samples: 0 as const };
            const env = getEnvVars();
            const config = (await ctx.reloadAgentConfig?.().catch(() => null)) ?? null;
            const dao = await ctx.systemEventDao.call(ctx);
            const report = await decisionReliability(dao, {
                decisionId: input.id,
                outcomeMap: config?.decisions?.outcomeMap,
            });
            return redactSettingsPayload(reduceDecisionReliability(report, input.id), settingsSecrets(env));
        }),
        effectiveConfig: os.effectiveConfig.handler(async () => {
            if (!ctx?.cwd) return { rows: [] };
            const env = getEnvVars();
            const result = await collectEffectiveConfig(ctx.cwd, env);
            // Rows named with a secret-like leaf carry the inline secret value itself.
            const inline = result.rows
                .filter((row) => /(?:secret|token|password|api[_-]?key|credential)/i.test(row.key))
                .map((row) => row.value);
            return redactSettingsPayload(result, settingsSecrets(env, inline));
        }),
    };
}

/** The canonical route and legacy alias share this redaction boundary. */
export async function readSettingsConfigFiles(ctx?: Pick<ServerContext, 'cwd'> & Partial<Pick<ServerContext, 'fs'>>) {
    const payload = await collectConfigFiles(ctx);
    const secrets = settingsSecrets(
        getEnvVars(),
        inlineSecretValues([payload.global.content, payload.project.content]),
    );
    return redactSettingsPayload(payload, secrets);
}
