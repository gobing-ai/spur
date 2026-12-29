import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StructuredConfigSchemaError } from '@gobing-ai/ts-runtime';
import { getEnvVar, getEnvVars, removeEnvVar, setEnvVar } from '../src/index';
import {
    enrichSchemaViolationError,
    loadSpurConfig,
    mergeSpurConfigLayers,
    parseMergedWithProvenance,
    resolveConfigLayers,
} from '../src/loader';

/**
 * Layered-config tests (task 0640). In-process runs are project-layer-only by default
 * (tests/setup.ts sets SPUR_SKIP_GLOBAL_CONFIG='true'), so every two-layer scenario runs
 * in a hermetic subprocess with HOME pointed at a temp dir — the pattern established by
 * the `resolveConfigFile global fallback` suite in loader.test.ts.
 */

interface LayerDirs {
    fakeHome: string;
    globalPath: string;
    projectDir: string;
}

async function makeLayerDirs(globalYaml?: string, projectYaml?: string): Promise<LayerDirs> {
    const fakeHome = await mkdtemp(join(tmpdir(), 'spur-home-'));
    const globalPath = join(fakeHome, '.config', 'spur', 'config.yaml');
    const projectDir = await mkdtemp(join(tmpdir(), 'spur-proj-'));
    if (globalYaml !== undefined) {
        await mkdir(join(fakeHome, '.config', 'spur'), { recursive: true });
        await writeFile(globalPath, globalYaml);
    }
    if (projectYaml !== undefined) {
        await mkdir(join(projectDir, '.spur'), { recursive: true });
        await writeFile(join(projectDir, '.spur', 'config.yaml'), projectYaml);
    }
    return { fakeHome, globalPath, projectDir };
}

const dirsToClean: LayerDirs[] = [];

async function runLoaderScript(
    dirs: LayerDirs,
    scriptBody: string,
    envOverrides: Record<string, string> = {},
): Promise<string> {
    const loaderPath = join(import.meta.dir, '..', 'src', 'loader.ts');
    const script = `
        import { loadSpurConfig, resolveConfigLayers, invalidateSpurConfig } from '${loaderPath}';
        ${scriptBody}
    `;
    const proc = Bun.spawn(['bun', '-e', script], {
        env: {
            ...getEnvVars(),
            HOME: dirs.fakeHome,
            USERPROFILE: dirs.fakeHome,
            SPUR_SKIP_GLOBAL_CONFIG: '',
            ...envOverrides,
        },
        stdout: 'pipe',
        stderr: 'pipe',
    });
    const stdout = await new Response(proc.stdout).text();
    const code = await proc.exited;
    if (code !== 0) {
        throw new Error(`subprocess failed (${code}): ${await new Response(proc.stderr).text()}`);
    }
    return stdout;
}

let originalSkipGlobalConfig: string | undefined;

beforeEach(() => {
    // Hermetic regardless of preload: root tests/setup.ts sets this too, but standalone
    // runs from packages/config skip the preload and would leak the operator's real
    // ~/.config/spur/config.yaml into every in-process assertion.
    originalSkipGlobalConfig = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
    setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
});

afterEach(async () => {
    if (originalSkipGlobalConfig === undefined) {
        removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
    } else {
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', originalSkipGlobalConfig);
    }

    while (dirsToClean.length > 0) {
        const dirs = dirsToClean.pop();
        if (dirs === undefined) break;
        await rm(dirs.fakeHome, { recursive: true, force: true });
        await rm(dirs.projectDir, { recursive: true, force: true });
    }
});

describe('resolveConfigLayers', () => {
    test('project layer resolves and global stays undefined under the skip env', async () => {
        const dirs = await makeLayerDirs('name: g\n', 'name: p\n');
        dirsToClean.push(dirs);
        const layers = resolveConfigLayers(dirs.projectDir);
        expect(layers.project).toBe(join(dirs.projectDir, '.spur', 'config.yaml'));
        // In-process SPUR_SKIP_GLOBAL_CONFIG='true' (tests/setup.ts): global must be absent.
        expect(layers.global).toBeUndefined();
    });

    test('both layers present in a hermetic subprocess', async () => {
        const dirs = await makeLayerDirs('name: g\n', 'name: p\n');
        dirsToClean.push(dirs);
        const out = await runLoaderScript(
            dirs,
            `const layers = resolveConfigLayers('${dirs.projectDir}');
             process.stdout.write(JSON.stringify(layers));`,
        );
        const layers = JSON.parse(out) as { global?: string; project?: string };
        expect(layers.global).toBe(dirs.globalPath);
        expect(layers.project).toBe(join(dirs.projectDir, '.spur', 'config.yaml'));
    });
});

describe('loadSpurConfig layering', () => {
    test('only the global configuration can delegate Board authentication', async () => {
        const project = 'server:\n  gateway:\n    boardAuthHost: other.example.com\n    port: 3070\n';
        for (const hostname of [undefined, 'board.example.com']) {
            const globalYaml = hostname && `server:\n  gateway:\n    boardAuthHost: ${hostname}\n`;
            const dirs = await makeLayerDirs(globalYaml, project);
            dirsToClean.push(dirs);
            const out = await runLoaderScript(
                dirs,
                `const config = await loadSpurConfig('${dirs.projectDir}');
                process.stdout.write(JSON.stringify(config.server.gateway));`,
            );
            expect(JSON.parse(out)).toEqual({ port: 3070, ...(hostname ? { boardAuthHost: hostname } : {}) });
        }
    });

    test('executor fragment merge: fields compose across layers (R1/R2)', async () => {
        const dirs = await makeLayerDirs(
            ['agent:', '  executors:', '    - name: omp', '      agent: omp', '      tier: standard'].join('\n'),
            ['agent:', '  executors:', '    - name: omp', '      model: volc/glm-5.2'].join('\n'),
        );
        dirsToClean.push(dirs);
        const out = await runLoaderScript(
            dirs,
            `const config = await loadSpurConfig('${dirs.projectDir}', { validateJsonSchema: false });
             const exec = config.agent?.executors?.[0];
             process.stdout.write(JSON.stringify({ agent: exec?.agent, tier: exec?.tier, model: exec?.model }));`,
        );
        expect(JSON.parse(out)).toEqual({ agent: 'omp', tier: 'standard', model: 'volc/glm-5.2' });
    });

    test('merged config passes JSON Schema validation that fragments would fail (R2/R3)', async () => {
        const dirs = await makeLayerDirs(
            [
                '$schema: "@gobing-ai/spur/schemas/spur-config.schema.json"',
                'agent:',
                '  executors:',
                '    - name: omp',
            ].join('\n'),
            [
                '$schema: "@gobing-ai/spur/schemas/spur-config.schema.json"',
                'agent:',
                '  executors:',
                '    - name: omp',
                '      agent: omp',
            ].join('\n'),
        );
        dirsToClean.push(dirs);
        const out = await runLoaderScript(
            dirs,
            `const config = await loadSpurConfig('${dirs.projectDir}', { validateJsonSchema: true });
             process.stdout.write(config.agent?.executors?.[0]?.agent ?? 'undefined');`,
        );
        expect(out).toBe('omp');
    });

    test('missing executor agent names the executor and its layer (R7)', async () => {
        // Neither layer supplies `agent` for the matched executor "ghost".
        const dirs = await makeLayerDirs(
            ['agent:', '  executors:', '    - name: ghost'].join('\n'),
            ['agent:', '  executors:', '    - name: ghost', '      model: m'].join('\n'),
        );
        dirsToClean.push(dirs);
        const out = await runLoaderScript(
            dirs,
            `try {
                 await loadSpurConfig('${dirs.projectDir}', { validateJsonSchema: false });
                 process.stdout.write('NO-ERROR');
             } catch (error) {
                 process.stdout.write((error as Error).message);
             }`,
        );
        expect(out).toContain('executor "ghost"');
        expect(out).toContain('missing in both layers');
    });

    test('JSON Schema violation on merged config is enriched with layer provenance (R7)', async () => {
        const dirs = await makeLayerDirs(
            [
                '$schema: "@gobing-ai/spur/schemas/spur-config.schema.json"',
                'agent:',
                '  executors:',
                '    - name: broken',
            ].join('\n'),
            'name: p\n',
        );
        dirsToClean.push(dirs);
        const out = await runLoaderScript(
            dirs,
            `try {
                 await loadSpurConfig('${dirs.projectDir}', { validateJsonSchema: true });
                 process.stdout.write('NO-ERROR');
             } catch (error) {
                 process.stdout.write((error as Error).message);
             }`,
        );
        expect(out).toContain('broken');
        expect(out).toContain('global layer');
    });

    test('editing the global layer invalidates the cache (R4)', async () => {
        const dirs = await makeLayerDirs('name: before\n', 'tasks:\n  severity: {}');
        dirsToClean.push(dirs);
        const out = await runLoaderScript(
            dirs,
            `const first = await loadSpurConfig('${dirs.projectDir}', { validateJsonSchema: false });
             const { writeFile } = await import('node:fs/promises');
             const { utimesSync } = await import('node:fs');
             await writeFile('${dirs.globalPath}', 'name: after\\n');
             utimesSync('${dirs.globalPath}', new Date(), new Date(Date.now() + 5000));
             const second = await loadSpurConfig('${dirs.projectDir}', { validateJsonSchema: false });
             process.stdout.write(JSON.stringify({ first: first.name, second: second.name }));`,
        );
        expect(JSON.parse(out)).toEqual({ first: 'before', second: 'after' });
    });

    test('SPUR_SKIP_GLOBAL_CONFIG=true loads the project layer only (R5)', async () => {
        const dirs = await makeLayerDirs(
            ['agent:', '  executors:', '    - name: omp', '      agent: omp'].join('\n'),
            'name: p\n',
        );
        dirsToClean.push(dirs);
        const out = await runLoaderScript(
            dirs,
            `const config = await loadSpurConfig('${dirs.projectDir}', { validateJsonSchema: false });
             process.stdout.write(JSON.stringify({ name: config.name, executors: config.agent?.executors?.length ?? 0 }));`,
            { SPUR_SKIP_GLOBAL_CONFIG: 'true' },
        );
        expect(JSON.parse(out)).toEqual({ name: 'p', executors: 0 });
    });

    test('rules.paths concatenates with duplicate removal (0639 deferred default)', async () => {
        const dirs = await makeLayerDirs(
            ['rules:', '  paths:', '    - rules-a', '    - rules-b'].join('\n'),
            ['rules:', '  paths:', '    - rules-b', '    - rules-c'].join('\n'),
        );
        dirsToClean.push(dirs);
        const out = await runLoaderScript(
            dirs,
            `const config = await loadSpurConfig('${dirs.projectDir}', { validateJsonSchema: false });
             process.stdout.write(JSON.stringify(config.rules?.paths));`,
        );
        expect(JSON.parse(out)).toEqual(['rules-a', 'rules-b', 'rules-c']);
    });

    test('agent.roles stages arrays replace across layers (0639 table)', async () => {
        // 0857: the `agent.team.*.members` merge-by-id rule retired with the roster;
        // the replace-not-merge half of the 0639 table still holds for roles.
        const dirs = await makeLayerDirs(
            ['agent:', '  roles:', '    coder:', '      tier: standard', '      stages: [implement]'].join('\n'),
            ['agent:', '  roles:', '    coder:', '      stages: [review]'].join('\n'),
        );
        dirsToClean.push(dirs);
        const out = await runLoaderScript(
            dirs,
            `const config = await loadSpurConfig('${dirs.projectDir}', { validateJsonSchema: false });
             process.stdout.write(JSON.stringify(config.agent?.roles?.coder?.stages));`,
        );
        expect(JSON.parse(out)).toEqual(['review']);
    });

    test('version is label-only: 1, 1.1, and 1.2 all parse (R6 zod side)', async () => {
        for (const version of ['1', '1.1', '1.2']) {
            const dirs = await makeLayerDirs(undefined, `version: '${version}'\n`);
            dirsToClean.push(dirs);
            const config = await loadSpurConfig(dirs.projectDir, { validateJsonSchema: false });
            expect(config.version).toBe(version);
        }
    });

    test('project-only behavior is unchanged: no global file in play', async () => {
        const dirs = await makeLayerDirs(undefined, 'name: solo\n');
        dirsToClean.push(dirs);
        const config = await loadSpurConfig(dirs.projectDir, { validateJsonSchema: false });
        expect(config.name).toBe('solo');
        const layers = resolveConfigLayers(dirs.projectDir);
        expect(layers.global).toBeUndefined();
        expect(layers.project).toBeDefined();
    });
});

describe('layer merge machinery (in-process unit coverage)', () => {
    test('executors merge by name; new entries append', () => {
        const merged = mergeSpurConfigLayers(
            { agent: { executors: [{ name: 'omp', agent: 'omp', tier: 'standard' }] } },
            {
                agent: {
                    executors: [
                        { name: 'omp', model: 'm' },
                        { name: 'new', agent: 'n' },
                    ],
                },
            },
        );
        const executors = (merged.agent as { executors: Record<string, unknown>[] }).executors;
        expect(executors).toHaveLength(2);
        expect(executors[0]).toEqual({ name: 'omp', agent: 'omp', tier: 'standard', model: 'm' });
        expect(executors[1]).toEqual({ name: 'new', agent: 'n' });
    });

    test('same-layer duplicate identities survive merge for schema rejection', () => {
        const duplicateExecutors = {
            agent: {
                executors: [
                    { name: 'dup', agent: 'a' },
                    { name: 'dup', agent: 'b' },
                ],
            },
        };
        for (const [globalRaw, projectRaw] of [
            [duplicateExecutors, {}],
            [{}, duplicateExecutors],
        ] as const) {
            const merged = mergeSpurConfigLayers(globalRaw, projectRaw);
            expect(() => parseMergedWithProvenance(merged, globalRaw, projectRaw, {})).toThrow(
                'Duplicate executor name: dup',
            );
        }
    });

    test('concat paths dedup; other arrays replace', () => {
        const merged = mergeSpurConfigLayers(
            { rules: { paths: ['a', 'b'] }, agent: { roles: { coder: { stages: ['implement'] } } } },
            { rules: { paths: ['b', 'c'] }, agent: { roles: { coder: { stages: ['review'] } } } },
        );
        expect((merged.rules as { paths: string[] }).paths).toEqual(['a', 'b', 'c']);
        const roles = (merged.agent as { roles: { coder: { stages: string[] } } }).roles;
        expect(roles.coder.stages).toEqual(['review']);
    });

    test('parseMergedWithProvenance enriches zod failures with both-layer provenance', () => {
        const globalRaw = { agent: { executors: [{ name: 'ghost' }] } };
        const projectRaw = { agent: { executors: [{ name: 'ghost' }] } };
        const merged = mergeSpurConfigLayers(globalRaw, projectRaw);
        try {
            parseMergedWithProvenance(merged, globalRaw, projectRaw, { global: '/g.yaml', project: '/p.yaml' });
            expect.unreachable();
        } catch (error) {
            const message = (error as Error).message;
            expect(message).toContain('executor "ghost"');
            expect(message).toContain('missing in both layers');
            expect(message).toContain('/g.yaml');
            expect(message).toContain('/p.yaml');
        }
    });

    test('parseMergedWithProvenance passes a valid merged config', () => {
        const config = parseMergedWithProvenance({}, {}, {}, {});
        expect(config.name).toBeUndefined();
    });

    test('enrichSchemaViolationError names the layer behind a schema violation', () => {
        const globalRaw = { agent: { executors: [{ name: 'broken' }] } };
        const error = new StructuredConfigSchemaError('boom', [
            { path: 'agent.executors[0].agent', message: "must have required property 'agent'" },
        ]);
        const enriched = enrichSchemaViolationError(
            error,
            mergeSpurConfigLayers(globalRaw, {}),
            globalRaw,
            {},
            {
                global: '/g.yaml',
                project: undefined,
            },
        );
        expect(enriched.message).toContain('broken');
        expect(enriched.message).toContain('global layer');
        expect(enriched.message).toContain('/g.yaml');
    });
});

// ---- disabled flag layering (0796 R1) ----

describe('disabled flag layering (0796)', () => {
    test('global disabled=true survives a project layer that omits the flag', () => {
        const globalRaw = { agent: { executors: [{ name: 'omp', agent: 'omp', disabled: true }] } };
        const merged = mergeSpurConfigLayers(globalRaw, { agent: { executors: [{ name: 'omp', model: 'm' }] } });
        const config = parseMergedWithProvenance(merged, globalRaw, {}, {});
        const executors = config.agent?.executors ?? [];
        expect(executors).toHaveLength(1);
        expect(executors[0]?.disabled).toBe(true);
    });

    test('project disabled=false overrides global disabled=true', () => {
        const globalRaw = { agent: { executors: [{ name: 'omp', agent: 'omp', disabled: true }] } };
        const projectRaw = { agent: { executors: [{ name: 'omp', agent: 'omp2', disabled: false }] } };
        const merged = mergeSpurConfigLayers(globalRaw, projectRaw);
        const config = parseMergedWithProvenance(merged, globalRaw, projectRaw, {});
        expect(config.agent?.executors?.[0]?.disabled).toBe(false);
    });

    test('both layers omitting the flag parses to false', () => {
        const merged = mergeSpurConfigLayers({ agent: { executors: [{ name: 'omp', agent: 'omp' }] } }, {});
        const config = parseMergedWithProvenance(merged, {}, {}, {});
        expect(config.agent?.executors?.[0]?.disabled).toBe(false);
    });
});

// ---- agent.routing layered policy (1736 R1–R3) ----

describe('agent.routing layered policy (1736)', () => {
    const parse = (globalRaw: Record<string, unknown>, projectRaw: Record<string, unknown> = {}) => {
        const merged = mergeSpurConfigLayers(globalRaw, projectRaw);
        return parseMergedWithProvenance(merged, globalRaw, projectRaw, {});
    };

    test('absent block stays undefined; {} enables it with the §4 defaults', () => {
        expect(parse({}).agent?.routing).toBeUndefined();
        const routing = parse({ agent: { routing: {} } }).agent?.routing;
        expect(routing?.enabled).toBe(true);
        expect(routing?.design).toEqual({ feature: 'capable-3', task: 'capable-2', approve: ['P0', 'P1'] });
        expect(routing?.implement).toEqual({ simple: 'standard', normal: 'capable-1', complex: 'capable-2' });
        expect(routing?.verify).toEqual({
            default: 'capable-2',
            P0: 'capable-3',
            P1: 'capable-3',
            prefer_other_vendor: true,
        });
        expect(routing?.repair.same_tier).toBe(1);
        expect(routing?.repair.then).toBe('capable-2');
        expect(routing?.quota).toEqual({ climb: ['P0', 'P1'], max_wait_minutes: 60, max_climbs: 3 });
    });

    test('project overrides per key; partial nested maps keep sibling defaults; lists replace including []', () => {
        const config = parse(
            {
                agent: {
                    routing: {
                        design: { approve: ['P0'] },
                        implement: { simple: 'cheap', complex: 'capable-3' },
                        quota: { climb: ['P0', 'P1'] },
                    },
                },
            },
            {
                agent: {
                    routing: {
                        enabled: false,
                        implement: { normal: 'capable-2' },
                        quota: { climb: [], max_climbs: 5 },
                    },
                },
            },
        );
        const routing = config.agent?.routing;
        expect(routing?.enabled).toBe(false);
        expect(routing?.design).toEqual({ feature: 'capable-3', task: 'capable-2', approve: ['P0'] });
        expect(routing?.implement).toEqual({ simple: 'cheap', normal: 'capable-2', complex: 'capable-3' });
        expect(routing?.verify).toEqual({
            default: 'capable-2',
            P0: 'capable-3',
            P1: 'capable-3',
            prefer_other_vendor: true,
        });
        expect(routing?.repair.same_tier).toBe(1);
        expect(routing?.repair.then).toBe('capable-2');
        expect(routing?.quota).toEqual({ climb: [], max_wait_minutes: 60, max_climbs: 5 });
    });

    test('rejects unknown keys and values naming the key and its accepted values', () => {
        expect(() => parse({ agent: { routing: { designs: {} } } })).toThrow(
            /Unknown routing key "designs" — accepted: enabled, design, implement, verify, repair, quota/,
        );
        expect(() => parse({ agent: { routing: { implement: { hard: 'standard' } } } })).toThrow(
            /Unknown implement complexity "hard" — accepted: simple, normal, complex/,
        );
        expect(() => parse({ agent: { routing: { verify: { P3: 'cheap' } } } })).toThrow(
            /Unknown verify key "P3" — accepted: default, P0, P1, prefer_other_vendor/,
        );
        expect(() => parse({ agent: { routing: { implement: { simple: 'mega' } } } })).toThrow(/capable-3/);
        expect(() => parse({ agent: { routing: { quota: { max_climbs: -1 } } } })).toThrow();
        expect(() => parse({ agent: { routing: { repair: { same_tier: 1.5 } } } })).toThrow();
    });
});

// ---- G94 R1/R2: retired server auth settings fail at load ----

describe('retired server auth keys (G94 R1)', () => {
    test('aggregates every retired key from both raw layers, including false and null, naming file and replacement only', async () => {
        const dirs = await makeLayerDirs(
            [
                'server:',
                '  mcp:',
                '    authEnv: GLOBAL_SECRET_TOKEN_VALUE',
                '    allowUnauthenticated: false',
                '  allowUnauthenticatedApi: false',
                '',
            ].join('\n'),
            ['server:', '  a2a:', '    authEnv: null', '    allowUnauthenticated: null', ''].join('\n'),
        );
        dirsToClean.push(dirs);
        const out = await runLoaderScript(
            dirs,
            `try {
                 await loadSpurConfig(${JSON.stringify(dirs.projectDir)});
                 process.stdout.write('LOADED');
             } catch (error) {
                 process.stdout.write(error.message);
             }`,
        );
        expect(out).not.toBe('LOADED');
        for (const key of [
            'server.mcp.authEnv',
            'server.mcp.allowUnauthenticated',
            'server.a2a.authEnv',
            'server.a2a.allowUnauthenticated',
            'server.allowUnauthenticatedApi',
        ]) {
            expect(out).toContain(key);
        }
        expect(out).toContain(dirs.globalPath);
        expect(out).toContain(join(dirs.projectDir, '.spur', 'config.yaml'));
        expect(out).toContain('server.auth.tokenEnv');
        expect(out).toContain('server.auth.localApi');
        // The guard never prints a value, including when the value is false or null.
        expect(out).not.toContain('GLOBAL_SECRET_TOKEN_VALUE');
        expect(out).not.toMatch(/\bfalse\b|\bnull\b/);
    });

    test('a shadowed key present in both layers is reported for each file', async () => {
        const dirs = await makeLayerDirs(
            'server:\n  allowUnauthenticatedApi: false\n',
            'server:\n  allowUnauthenticatedApi: true\n',
        );
        dirsToClean.push(dirs);
        const out = await runLoaderScript(
            dirs,
            `try {
                 await loadSpurConfig(${JSON.stringify(dirs.projectDir)});
                 process.stdout.write('LOADED');
             } catch (error) {
                 process.stdout.write(error.message);
             }`,
        );
        expect(out).not.toBe('LOADED');
        expect(out).toContain(`server.allowUnauthenticatedApi in ${dirs.globalPath}`);
        expect(out).toContain(`server.allowUnauthenticatedApi in ${join(dirs.projectDir, '.spur', 'config.yaml')}`);
    });
});

describe('G94 R3: fleet member authEnv survives server auth retirement', () => {
    test('config load preserves agent.fleet[].authEnv names retained from the warning release', async () => {
        const dirs = await makeLayerDirs(
            undefined,
            [
                'agent:',
                '  fleet:',
                '    members:',
                '      - id: peer',
                '        a2a: https://peer.example.test',
                '        authEnv: SPUR_A2A_TOKEN',
                '',
            ].join('\n'),
        );
        dirsToClean.push(dirs);
        const config = await loadSpurConfig(dirs.projectDir);
        expect(config.agent?.fleet?.members?.[0]?.authEnv).toBe('SPUR_A2A_TOKEN');
    });
});

describe('retired server auth env selectors (G94 R2)', () => {
    test('loadSpurConfig rejects a defined selector including empty, with no config file at all', async () => {
        const emptyDir = await mkdtemp(join(tmpdir(), 'spur-g94-empty-'));
        const previousMcp = getEnvVar('SPUR_MCP_AUTH_ENV');
        const previousA2a = getEnvVar('SPUR_A2A_AUTH_ENV');
        try {
            setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
            setEnvVar('SPUR_MCP_AUTH_ENV', '');
            await expect(loadSpurConfig(emptyDir)).rejects.toThrow(/SPUR_MCP_AUTH_ENV.*server\.auth\.tokenEnv/);
            removeEnvVar('SPUR_MCP_AUTH_ENV');
            setEnvVar('SPUR_A2A_AUTH_ENV', 'NOT_A_VALUE');
            await expect(loadSpurConfig(emptyDir)).rejects.toThrow(/SPUR_A2A_AUTH_ENV.*server\.auth\.tokenEnv/);
            removeEnvVar('SPUR_A2A_AUTH_ENV');
            await expect(loadSpurConfig(emptyDir)).resolves.toBeDefined();
        } finally {
            if (previousMcp === undefined) removeEnvVar('SPUR_MCP_AUTH_ENV');
            else setEnvVar('SPUR_MCP_AUTH_ENV', previousMcp);
            if (previousA2a === undefined) removeEnvVar('SPUR_A2A_AUTH_ENV');
            else setEnvVar('SPUR_A2A_AUTH_ENV', previousA2a);
            await rm(emptyDir, { recursive: true, force: true });
        }
    });

    test('the rejection precedes a warm cache hit', async () => {
        const dirs = await makeLayerDirs(undefined, 'name: cached\n');
        dirsToClean.push(dirs);
        const previousMcp = getEnvVar('SPUR_MCP_AUTH_ENV');
        try {
            expect((await loadSpurConfig(dirs.projectDir)).name).toBe('cached');
            setEnvVar('SPUR_MCP_AUTH_ENV', 'SPUR_MCP_TOKEN');
            await expect(loadSpurConfig(dirs.projectDir)).rejects.toThrow(/SPUR_MCP_AUTH_ENV.*server\.auth\.tokenEnv/);
            removeEnvVar('SPUR_MCP_AUTH_ENV');
            expect((await loadSpurConfig(dirs.projectDir)).name).toBe('cached');
        } finally {
            if (previousMcp === undefined) removeEnvVar('SPUR_MCP_AUTH_ENV');
            else setEnvVar('SPUR_MCP_AUTH_ENV', previousMcp);
        }
    });
});
