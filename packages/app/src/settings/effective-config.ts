import { homedir } from 'node:os';
import { join } from 'node:path';
import { configSchema, SPUR_ENV_VARS } from '@gobing-ai/spur-config';
import { mergeSpurConfigLayers, parseConfigYaml, resolveConfigLayers } from '@gobing-ai/spur-config/loader';
import type { ConfigFile, ConfigFilesResponse, EffectiveRow } from '@gobing-ai/spur-contracts';
import { createNodeFileSystem, type FileSystem } from '@gobing-ai/ts-runtime';

type RawConfig = Record<string, unknown>;

/**
 * Env vars read by `buildConfigFromEnv` (`packages/config/src/index.ts`) → the config key each
 * one overrides. Colocated here because the collector is the only reader that needs the reverse
 * lookup; a var not mapped there is not an effective-config override.
 */
const ENV_OVERRIDES: ReadonlyArray<{ envVar: string; key: string }> = [
    { envVar: SPUR_ENV_VARS.databaseUrl, key: 'database.url' },
    { envVar: SPUR_ENV_VARS.port, key: 'server.port' },
    { envVar: SPUR_ENV_VARS.host, key: 'server.host' },
    { envVar: SPUR_ENV_VARS.a2aEnabled, key: 'server.a2a.enabled' },
    { envVar: SPUR_ENV_VARS.authTokenEnv, key: 'server.auth.tokenEnv' },
    { envVar: SPUR_ENV_VARS.authLocalApi, key: 'server.auth.localApi' },
    { envVar: SPUR_ENV_VARS.mcpEnabled, key: 'server.mcp.enabled' },
    { envVar: SPUR_ENV_VARS.mcpNamespace, key: 'server.mcp.namespace' },
    { envVar: SPUR_ENV_VARS.gatewayPort, key: 'server.gateway.port' },
    { envVar: SPUR_ENV_VARS.gatewayAllowedHosts, key: 'server.gateway.allowedHosts' },
    { envVar: 'SPUR_TELEMETRY_ENABLED', key: 'telemetry.enabled' },
    { envVar: 'SPUR_TELEMETRY_ENDPOINT', key: 'telemetry.endpoint' },
    { envVar: 'SPUR_LOG_LEVEL', key: 'logging.level' },
];

const ENV_VAR_BY_KEY = new Map(ENV_OVERRIDES.map(({ envVar, key }) => [key, envVar]));

function isPlainObject(value: unknown): value is RawConfig {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function identityOf(item: unknown): string | undefined {
    if (!isPlainObject(item)) return undefined;
    if (typeof item.name === 'string' && item.name !== '') return item.name;
    if (typeof item.id === 'string' && item.id !== '') return item.id;
    return undefined;
}

/** Flatten a config tree to `dotted.path` → string value; keyed arrays flatten per element identity. */
function flattenLeaves(node: unknown, prefix: string, out: Map<string, string>): void {
    if (Array.isArray(node)) {
        const identities = node.map(identityOf);
        if (node.length > 0 && identities.every((id): id is string => id !== undefined)) {
            node.forEach((item, index) => {
                flattenLeaves(item, `${prefix}[${identities[index]}]`, out);
            });
            return;
        }
        out.set(prefix, JSON.stringify(node));
        return;
    }
    if (isPlainObject(node)) {
        for (const [key, value] of Object.entries(node)) {
            if (value === undefined) continue;
            flattenLeaves(value, prefix === '' ? key : `${prefix}.${key}`, out);
        }
        return;
    }
    if (node === undefined) return;
    out.set(prefix, node === null ? 'null' : String(node));
}

function readRawConfig(fs: ReturnType<typeof createNodeFileSystem>, path: string | undefined): RawConfig {
    if (!path) return {};
    return parseConfigYaml(fs.readFile(path) as string) as RawConfig;
}

/**
 * Effective config rows for one project: the loader's merged view (schema defaults < global file
 * < project file) with each leaf attributed to the layer that actually wins, plus the env
 * overrides `buildConfigFromEnv` applies. Reusing the loader's merge keeps provenance honest.
 */
export async function collectEffectiveConfig(
    cwd: string,
    env: Record<string, string | undefined>,
): Promise<{ rows: EffectiveRow[] }> {
    const layers = resolveConfigLayers(cwd);
    const fs = createNodeFileSystem(cwd);
    const globalRaw = readRawConfig(fs, layers.global);
    const projectRaw = readRawConfig(fs, layers.project);
    const defaultsRaw = configSchema.parse({}) as RawConfig;
    const merged = mergeSpurConfigLayers(mergeSpurConfigLayers(defaultsRaw, globalRaw), projectRaw) as RawConfig;

    const mergedLeaves = new Map<string, string>();
    flattenLeaves(merged, '', mergedLeaves);
    const projectKeys = new Map<string, string>();
    flattenLeaves(projectRaw, '', projectKeys);
    const globalKeys = new Map<string, string>();
    flattenLeaves(globalRaw, '', globalKeys);

    const rows: EffectiveRow[] = [];
    for (const key of [...mergedLeaves.keys()].sort()) {
        const envVar = ENV_VAR_BY_KEY.get(key);
        const envValue = envVar === undefined ? undefined : env[envVar];
        if (envVar !== undefined && envValue !== undefined && envValue !== '') {
            rows.push({ key, value: envValue, layer: 'env', envVar });
            continue;
        }
        const layer = projectKeys.has(key) ? 'project' : globalKeys.has(key) ? 'global' : 'default';
        rows.push({ key, value: mergedLeaves.get(key) as string, layer });
    }
    return { rows };
}

interface ConfigReadContext {
    cwd: string;
    fs?: FileSystem;
}
async function readConfigLayer(fs: FileSystem | undefined, path: string, displayPath: string): Promise<ConfigFile> {
    let exists = false;
    let content = '';
    let sizeBytes = 0;
    let updatedAt: string | null = null;
    try {
        if (fs && (await fs.exists(path))) {
            exists = true;
            content = await fs.readFile(path);
            const stat = await fs.stat(path);
            if (stat) {
                sizeBytes = stat.size;
                updatedAt = stat.mtimeMs ? new Date(stat.mtimeMs).toISOString() : null;
            }
        }
    } catch {
        // file read error
    }
    return { path, displayPath, exists, content, sizeBytes, updatedAt };
}

/** Read both configuration files and their metadata through the supplied filesystem. */
export async function collectConfigFiles(ctx?: ConfigReadContext): Promise<ConfigFilesResponse> {
    const globalDisplay = '~/.config/spur/config.yaml';
    const projectDisplay = '.spur/config.yaml';
    const [global, project] = await Promise.all([
        readConfigLayer(
            ctx?.fs,
            ctx ? join(homedir(), '.config', 'spur', 'config.yaml') : globalDisplay,
            globalDisplay,
        ),
        readConfigLayer(ctx?.fs, ctx ? join(ctx.cwd, '.spur', 'config.yaml') : projectDisplay, projectDisplay),
    ]);
    return { global, project };
}
