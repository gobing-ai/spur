import {
    collectDecisionCatalog,
    collectEffectiveConfig,
    collectGeneralInfo,
    collectNounStatuses,
    collectSelfStatus,
    decisionReliability,
    getDecisionService,
    probeToolVersions,
    readDecisionStatusReadiness,
    reduceDecisionReliability,
    registeredDecisionPaths,
    type ToolVersionProbe,
} from '@gobing-ai/spur-app';
import { getEnvVars } from '@gobing-ai/spur-config';
import { contract, type Dependency } from '@gobing-ai/spur-contracts';
import { implement } from '@orpc/server';
import { version } from '../../../package.json';
import type { ServerContext } from '../../context';
import { redactSettingsPayload, settingsSecrets } from './redact';

const os = implement(contract).settings;

type SettingsContext = Pick<ServerContext, 'cwd'> &
    Partial<Pick<ServerContext, 'fleet' | 'systemEventDao' | 'reloadAgentConfig' | 'spurConfig' | 'bootConfig'>>;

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
            });
            const secrets = settingsSecrets(
                env,
                credentialNames.map((name) => env[name] ?? ''),
            );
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
            const config = (await ctx.reloadAgentConfig?.().catch(() => null)) ?? null;
            const fleet = ctx.fleet;
            const systemEventDao = ctx.systemEventDao;
            const response = await collectNounStatuses({
                cwd,
                env,
                config,
                version,
                selfStatus: () =>
                    collectSelfStatus({
                        cwd,
                        env,
                        config,
                        git: { root: null, branch: null, dirty: false },
                        version,
                    }),
                ...(fleet !== undefined ? { agentSpecs: () => fleet.call(ctx).listAgentSpecs(cwd) } : {}),
                ...(systemEventDao !== undefined
                    ? {
                          decisionReadiness: async () => {
                              const service = await getDecisionService(config, cwd);
                              const status = service.status();
                              const dao = await systemEventDao.call(ctx);
                              return readDecisionStatusReadiness(dao, status, config?.decisions?.outcomeMap);
                          },
                      }
                    : {}),
            });
            return redactSettingsPayload(response, settingsSecrets(env));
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
