import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import {
    getEnvVar,
    SPUR_ENV_REGISTRY,
    SPUR_ENV_VARS,
    type SpurConfig,
    type SpurEnvEntry,
} from '@gobing-ai/spur-config';
import { bundledConfigRoot, getProjectsFilePath } from '@gobing-ai/spur-config/loader';
import type { Dependency, EnvVar, GeneralField, GeneralResponse } from '@gobing-ai/spur-contracts';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { decisionLayers, registeredDecisionPaths } from '../decision/decision-catalog-resolver';
import { runBoundedChild } from '../services/bounded-child-run';
import { globalRulesRoot } from '../services/global-seed';
import { installationProvenance, OPTIONAL_TOOLS, REQUIRED_TOOLS } from '../services/self-status';
import { registeredWorkflowPaths, workflowLayers } from '../workflow/workflow-resolver';

/** One tool to probe and the minimum version it must satisfy (when documented). */
export interface ToolSpec {
    name: string;
    role: 'required' | 'optional';
    minimum?: string;
}

/** Injected version probe seam — the default is {@link probeToolVersions}. */
export type ToolVersionProbe = (
    tools: readonly ToolSpec[],
    opts: { perToolMs: number; totalMs: number },
) => Promise<Dependency[]>;

/** Inputs for {@link collectGeneralInfo}. */
export interface GeneralInfoContext {
    cwd: string;
    env: Record<string, string | undefined>;
    /** Probe override; defaults to the bounded child-process probe. */
    probe?: ToolVersionProbe;
    /** Running Spur version, when the caller knows it. */
    version?: string | null;
    config?: SpurConfig | null;
    credentialNames?: readonly string[];
    /** Resolved server database target (path, `:memory:` or a non-file URI). Falls back to env/default. */
    databaseTarget?: string | null;
}

/** Probe budget: 2 s per tool, 5 s overall (A86 1625 R4). */
/** Per-tool version-probe deadline (ms). */
export const PROBE_PER_TOOL_MS = 2_000;
/** Overall version-probe deadline across all tools (ms). */
export const PROBE_TOTAL_MS = 5_000;

/** Minimum versions colocated with the tool lists. */
const TOOL_MINIMUMS: Record<string, string> = { git: '2.40.0' };

const SECRET_KEY_RE = /(?:secret|token|password|api[_-]?key|credential)/i;

/** Minimum version for `bun` from the project's `packageManager` pin, when present. */
function bunMinimum(cwd: string): string | undefined {
    try {
        const text = createNodeFileSystem(cwd).readFile(join(cwd, 'package.json'));
        const raw = typeof text === 'string' ? text : '';
        const match = /"packageManager"\s*:\s*"bun@(\d+\.\d+\.\d+)/.exec(raw);
        return match?.[1];
    } catch {
        return undefined;
    }
}

/** The tool list the General tab probes (same tools `spur self status` reports). */
export function generalToolSpecs(cwd: string): ToolSpec[] {
    const specs: ToolSpec[] = REQUIRED_TOOLS.map((name) => ({
        name,
        role: 'required' as const,
        ...(TOOL_MINIMUMS[name] !== undefined ? { minimum: TOOL_MINIMUMS[name] } : {}),
    }));
    const bunSpec = specs.find((spec) => spec.name === 'bun');
    const bunMin = bunMinimum(cwd);
    if (bunSpec !== undefined && bunMin !== undefined) bunSpec.minimum = bunMin;
    for (const name of OPTIONAL_TOOLS) specs.push({ name, role: 'optional' });
    return specs;
}

function parseSemver(text: string): [number, number, number] | undefined {
    const match = /(\d+)\.(\d+)\.(\d+)/.exec(text);
    if (match === null) return undefined;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function below(version: [number, number, number], minimum: [number, number, number]): boolean {
    for (let i = 0; i < 3; i += 1) {
        if ((version[i] as number) !== (minimum[i] as number)) {
            return (version[i] as number) < (minimum[i] as number);
        }
    }
    return false;
}

/** Resolve a tool on PATH without executing it. */
async function whichOnPath(name: string): Promise<string | null> {
    const pathValue = getEnvVar('PATH') ?? '';
    const fs = createNodeFileSystem();
    for (const dir of pathValue.split(':').filter((part) => part.length > 0)) {
        const candidate = join(dir, name);
        const stat = await fs.stat(candidate);
        if (stat?.isFile()) return candidate;
    }
    return null;
}

function fixHint(spec: ToolSpec, state: Dependency['state']): string | null {
    if (state === 'ready') return null;
    if (state === 'outdated') return `upgrade ${spec.name} to ${spec.minimum ?? 'the minimum version'}`;
    if (state === 'missing') return `install ${spec.name} and ensure it is on PATH`;
    return `check that ${spec.name} --version runs within ${PROBE_PER_TOOL_MS} ms`;
}

async function probeOne(executor: NodeProcessExecutor, spec: ToolSpec, perToolMs: number): Promise<Dependency> {
    const path = await whichOnPath(spec.name);
    const base = { name: spec.name, role: spec.role, minimum: spec.minimum ?? null, path };
    if (path === null) {
        return { ...base, state: 'missing', version: null, fix: fixHint(spec, 'missing') };
    }
    try {
        const outcome = await runBoundedChild(executor, {
            command: path,
            args: ['--version'],
            timeoutMs: perToolMs,
            maxOutput: 4096,
        });
        if (outcome.timedOut || outcome.result.exitCode !== 0) {
            return { ...base, state: 'unavailable', version: null, fix: fixHint(spec, 'unavailable') };
        }
        const joined = `${outcome.result.stdout}\n${outcome.result.stderr}`;
        const parsed = parseSemver(joined);
        if (parsed === undefined) {
            return { ...base, state: 'unavailable', version: null, fix: fixHint(spec, 'unavailable') };
        }
        const version = parsed.join('.');
        const minimum = spec.minimum === undefined ? undefined : parseSemver(spec.minimum);
        if (minimum !== undefined && below(parsed, minimum)) {
            return { ...base, state: 'outdated', version, fix: fixHint(spec, 'outdated') };
        }
        return { ...base, state: 'ready', version, fix: null };
    } catch {
        return { ...base, state: 'unavailable', version: null, fix: fixHint(spec, 'unavailable') };
    }
}

/**
 * Probe each tool's `<tool> --version` in parallel under a per-tool and a total deadline.
 * A missing tool is reported without executing anything; a timeout or unparseable output is
 * `unavailable`, never a hang or a dropped row.
 */
export async function probeToolVersions(
    tools: readonly ToolSpec[],
    opts: { perToolMs: number; totalMs: number },
): Promise<Dependency[]> {
    const executor = new NodeProcessExecutor();
    const settled = new Map<string, Dependency>();
    const pending = Promise.all(
        tools.map(async (tool) => {
            const dependency = await probeOne(executor, tool, opts.perToolMs);
            settled.set(tool.name, dependency);
            return dependency;
        }),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const overall = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), opts.totalMs);
        if (typeof timer === 'object' && 'unref' in timer) timer.unref();
    });
    const winner = await Promise.race([pending, overall]);
    if (timer !== undefined) clearTimeout(timer);
    if (winner !== 'timeout') return winner;
    return Promise.all(
        tools.map(async (tool) => {
            const done = settled.get(tool.name);
            if (done !== undefined) return done;
            return {
                name: tool.name,
                role: tool.role,
                state: 'unavailable' as const,
                version: null,
                minimum: tool.minimum ?? null,
                path: await whichOnPath(tool.name),
                fix: fixHint(tool, 'unavailable'),
            };
        }),
    );
}

/** Env var rows from the single registry; secret values never leave the collector. */
export function collectEnvVars(
    env: Record<string, string | undefined>,
    credentialNames: readonly string[] = [],
): EnvVar[] {
    return SPUR_ENV_REGISTRY.map((entry: SpurEnvEntry) => {
        const raw = env[entry.name];
        const set = raw !== undefined && raw !== '';
        const secret = entry.secret || SECRET_KEY_RE.test(entry.name) || credentialNames.includes(entry.name);
        return {
            name: entry.name,
            category: entry.category,
            purpose: entry.purpose,
            set,
            secret,
            value: secret || !set ? null : (raw as string),
            length: secret && set ? (raw as string).length : null,
            origin: set ? 'process' : null,
            default: entry.default ?? null,
        };
    });
}

/** Classify the effective database target: filesystem path, in-memory, or a safe non-file kind. */
function databaseTargetOf(ctx: GeneralInfoContext): { runtime: string; path: string | null } {
    const target = ctx.databaseTarget ?? ctx.env[SPUR_ENV_VARS.databaseUrl] ?? '.spur/spur.db';
    if (target === ':memory:') return { runtime: 'in-memory', path: null };
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(target);
    if (scheme !== null && scheme[1] !== undefined && scheme[1].length > 1) {
        // Never surface the URL: it can carry credentials.
        return { runtime: `${scheme[1].toLowerCase()} (non-file)`, path: null };
    }
    const path = resolve(ctx.cwd, target);
    return { runtime: path, path };
}

function collectRuntime(ctx: GeneralInfoContext): GeneralField[] {
    const bunVersion = process.versions.bun ?? process.versions.node ?? 'unknown';
    return [
        { label: 'Spur version', value: ctx.version ?? 'unknown' },
        { label: 'Install mode', value: installationProvenance(process.argv[1] ?? null) },
        { label: 'Runtime', value: `bun ${bunVersion}` },
        { label: 'Backend started', value: new Date(Date.now() - process.uptime() * 1000).toISOString() },
        { label: 'Database target', value: databaseTargetOf(ctx).runtime },
    ];
}

async function collectPaths(ctx: GeneralInfoContext): Promise<NonNullable<GeneralResponse['paths']>> {
    const fs = createNodeFileSystem(ctx.cwd);
    const config = ctx.config ?? null;
    type PathRow = Omit<NonNullable<GeneralResponse['paths']>[number], 'exists'>;
    const rows: PathRow[] = [];
    const seen = new Set<string>();
    const add = (label: string, path: string, scope: PathRow['scope']) => {
        const resolved = resolve(ctx.cwd, path);
        const key = `${label}|${scope}|${resolved}`;
        if (seen.has(key)) return;
        seen.add(key);
        rows.push({ label, path: resolved, scope });
    };
    const global = join(ctx.env.HOME ?? ctx.env.USERPROFILE ?? homedir(), '.config', 'spur');
    add('Global config', join(global, 'config.yaml'), 'global');
    add('Project registry', ctx.env.SPUR_PROJECTS_FILE ?? getProjectsFilePath(), 'global');
    add('Runtime executable', process.execPath, 'global');
    if (process.argv[1]) add('CLI entrypoint', process.argv[1], 'global');
    add('Global rules', globalRulesRoot(ctx), 'global');
    const shared = bundledConfigRoot();
    if (shared !== null) {
        add('Shared config root', shared, 'shared');
        add('Shared rules', join(shared, 'rules'), 'shared');
    }
    add('Project root', ctx.cwd, 'project');
    add('Project config', '.spur/config.yaml', 'project');
    const database = databaseTargetOf(ctx);
    if (database.path !== null) add('Project database', database.path, 'project');
    add('Run artifacts', '.spur/run', 'project');
    add('Agent specs', '.spur/agents', 'project');
    add('Active tasks', config?.tasks?.active ?? 'docs/tasks', 'project');
    for (const path of Object.keys(config?.tasks?.folders ?? {})) {
        if (path !== config?.tasks?.active) add('Task folder', path, 'project');
    }
    add('Features', config?.features?.dir ?? 'docs/features', 'project');
    add('Project rules', '.spur/rules', 'project');
    for (const path of (ctx.env.SPUR_RULES_PATH ?? '').split(delimiter).filter(Boolean))
        add('Rule override', path, 'registered');
    for (const layer of workflowLayers({ cwd: ctx.cwd, registered: registeredWorkflowPaths(config) })) {
        add('Workflows', layer.path, layer.id);
    }
    for (const layer of decisionLayers({ cwd: ctx.cwd, registered: registeredDecisionPaths(config) })) {
        add('Decisions', layer.path, layer.id);
    }
    return Promise.all(rows.map(async (row) => ({ ...row, exists: await fs.exists(row.path) })));
}

/** Collect the General tab payload: runtime fields, dependency rows, env var rows. */
export async function collectGeneralInfo(ctx: GeneralInfoContext): Promise<GeneralResponse> {
    const probe = ctx.probe ?? probeToolVersions;
    const dependencies = await probe(generalToolSpecs(ctx.cwd), {
        perToolMs: PROBE_PER_TOOL_MS,
        totalMs: PROBE_TOTAL_MS,
    });
    const runtime = collectRuntime(ctx);
    return {
        runtime,
        dependencies,
        paths: await collectPaths(ctx),
        envVars: collectEnvVars(ctx.env, ctx.credentialNames),
    };
}
