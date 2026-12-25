import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import {
    AGENT_ROLE_NAMES,
    AgentConfigSchema,
    DEFAULT_AGENT_ROLES,
    DEFAULT_FEATURES_DIR,
    DEFAULT_TASKS_DIR,
    getEnvVar,
    getEnvVars,
    RedactionConfigSchema,
    RulesConfigSchema,
    removeEnvVar,
    setEnvVar,
    spurConfigSchema,
    WorkflowsConfigSchema,
} from '../src/index';
import {
    invalidateSpurConfig,
    loadSpurConfig,
    loadStructuredSpurConfig,
    type PlanningFolders,
    parseConfigYaml,
    resolveConfigFile,
    resolveConfigLayers,
    resolveDecideDecisionMakerEnabled,
    resolveImplementScopeAllowlist,
    resolvePlanningFolders,
    type TaskFoldersConfig,
} from '../src/loader';

let tmpCwd: string;
let originalSkipGlobalConfig: string | undefined;

beforeEach(async () => {
    originalSkipGlobalConfig = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
    setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
    tmpCwd = await mkdtemp(join(tmpdir(), 'spur-cfg-'));
});

afterEach(async () => {
    await rm(tmpCwd, { recursive: true, force: true });
    if (originalSkipGlobalConfig === undefined) {
        removeEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
    } else {
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', originalSkipGlobalConfig);
    }
});

const CONFIG_YAML = `version: "1"
name: test-project
agent:
  default: codex
  executors:
    - name: fast
      agent: codex
      model: gpt-5
rules:
  paths:
    - .spur/rules/recommended-pre-check.yaml
workflows:
  paths:
    - .spur/workflows/
redaction:
  enabled: true
tasks:
  folders:
    docs/tasks:
      baseCounter: 0
      label: Core
    docs/tasks2:
      baseCounter: 100
      label: Phase 2
  active: docs/tasks2
features:
  dir: docs/features
`;

async function writeConfig(cwd: string, content: string): Promise<void> {
    await mkdir(join(cwd, '.spur'), { recursive: true });
    await writeFile(join(cwd, '.spur', 'config.yaml'), content);
}

// ---- Merged schema ----

describe('spurConfigSchema (merged)', () => {
    test('parses a full config covering all sections', () => {
        const result = spurConfigSchema.safeParse({
            version: '1',
            name: 'x',
            agent: { default: 'codex' },
            rules: { paths: ['.spur/rules/x.yaml'] },
            workflows: { paths: ['.spur/workflows/'] },
            redaction: { enabled: true },
            tasks: { active: 'docs/tasks', folders: {} },
            features: { dir: 'docs/features' },
        });
        expect(result.success).toBe(true);
    });

    test('applies defaults for a fully-empty config (partial-config tolerance)', () => {
        const result = spurConfigSchema.parse({});
        expect(result.version).toBeUndefined();
        expect(result.agent).toBeUndefined();
        expect(result.tasks).toBeUndefined();
        expect(result.features).toBeUndefined();
    });

    test('tasks sub-schema defaults active to DEFAULT_TASKS_DIR when present but empty', () => {
        const result = spurConfigSchema.parse({ tasks: {} });
        expect(result.tasks?.active).toBe(DEFAULT_TASKS_DIR);
        expect(result.tasks?.folders).toEqual({});
    });

    test('externalJobs.resources defaults to an empty map and accepts positive limits (D95 R1)', () => {
        expect(spurConfigSchema.parse({}).externalJobs).toEqual({ resources: {} });
        expect(spurConfigSchema.parse({ externalJobs: {} }).externalJobs).toEqual({ resources: {} });
        expect(
            spurConfigSchema.parse({ externalJobs: { resources: { 'colab-gpu': 1, replicate: 4 } } }).externalJobs,
        ).toEqual({ resources: { 'colab-gpu': 1, replicate: 4 } });
    });

    test('externalJobs.resources rejects a zero, negative or fractional limit and an empty name', () => {
        for (const resources of [{ gpu: 0 }, { gpu: -1 }, { gpu: 1.5 }, { '': 1 }]) {
            expect(spurConfigSchema.safeParse({ externalJobs: { resources } }).success).toBe(false);
        }
    });

    test('features sub-schema defaults dir to DEFAULT_FEATURES_DIR', () => {
        const result = spurConfigSchema.parse({ features: {} });
        expect(result.features?.dir).toBe(DEFAULT_FEATURES_DIR);
    });
});

// ---- App-section schemas (moved from cli/config/schema) ----

describe('app-section schemas', () => {
    test('AgentConfigSchema rejects duplicate executor names', () => {
        const result = AgentConfigSchema.safeParse({
            executors: [
                { name: 'dup', agent: 'codex' },
                { name: 'dup', agent: 'claude' },
            ],
        });
        expect(result.success).toBe(false);
    });

    test('AgentConfigSchema accepts unique executor names', () => {
        const result = AgentConfigSchema.safeParse({
            executors: [
                { name: 'fast', agent: 'codex', model: 'gpt-5' },
                { name: 'slow', agent: 'claude' },
            ],
        });
        expect(result.success).toBe(true);
    });

    test('AgentConfigSchema rejects an executor named "inline" (task 0413 R4)', () => {
        const result = AgentConfigSchema.safeParse({
            executors: [{ name: 'inline', agent: 'pi' }],
        });
        expect(result.success).toBe(false);
        if (!result.success) {
            expect(
                result.error.issues.some((i) => i.message.includes('reserved') && i.message.includes('inline')),
            ).toBe(true);
            expect(result.error.issues.some((i) => i.path.join('.') === 'executors.0.name')).toBe(true);
        }
    });

    // ---- agent.roles (task 0572): closed-vocabulary overrides over DEFAULT_AGENT_ROLES ----

    test('DEFAULT_AGENT_ROLES carries the four roles at the frozen 0535 tiers/stages (0572 R1)', () => {
        expect([...DEFAULT_AGENT_ROLES.keys()].sort()).toEqual([...AGENT_ROLE_NAMES].sort());
        expect(DEFAULT_AGENT_ROLES.get('scribe')).toEqual({ tier: 'cheap', stages: ['changelog'] });
        expect(DEFAULT_AGENT_ROLES.get('coder')).toEqual({
            tier: 'standard',
            stages: ['implement', 'test', 'wrap'],
        });
        expect(DEFAULT_AGENT_ROLES.get('reviewer')).toEqual({
            tier: 'capable-1',
            stages: ['verify', 'review', 'dogfood'],
        });
        expect(DEFAULT_AGENT_ROLES.get('planner')).toEqual({
            tier: 'capable-2',
            stages: ['plan', 'refine', 'brainstorm'],
        });
    });

    test('AgentConfigSchema accepts a partial agent.roles override (0572 R1)', () => {
        const result = AgentConfigSchema.safeParse({
            roles: { reviewer: { tier: 'capable-2' }, coder: { stages: ['implement'] } },
        });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.roles?.reviewer).toEqual({ tier: 'capable-2' });
            expect(result.data.roles?.coder).toEqual({ stages: ['implement'] });
        }
    });

    test('AgentConfigSchema rejects an agent.roles key outside the closed vocabulary, naming the accepted four (0572 R1)', () => {
        const result = AgentConfigSchema.safeParse({ roles: { auditor: { tier: 'cheap' } } });
        expect(result.success).toBe(false);
        if (!result.success) {
            const issue = result.error.issues.find((i) => i.path.join('.') === 'roles.auditor');
            expect(issue).toBeDefined();
            expect(issue?.message).toBe(`Unknown role "auditor" — expected one of: ${AGENT_ROLE_NAMES.join(', ')}`);
        }
    });

    test('AgentConfigSchema rejects an out-of-vocabulary tier in agent.roles (0572 R1)', () => {
        const result = AgentConfigSchema.safeParse({ roles: { scribe: { tier: 'ultra' } } });
        expect(result.success).toBe(false);
    });

    test('AgentConfigSchema rejects an empty stages override — omit the field to keep the default (0572 R10)', () => {
        const result = AgentConfigSchema.safeParse({ roles: { coder: { stages: [] } } });
        expect(result.success).toBe(false);
    });

    test('AgentConfigSchema rejects an executor named "auto" (task 0413 R4)', () => {
        const result = AgentConfigSchema.safeParse({
            executors: [{ name: 'auto', agent: 'claude' }],
        });
        expect(result.success).toBe(false);
        if (!result.success) {
            expect(result.error.issues.some((i) => i.message.includes('reserved') && i.message.includes('auto'))).toBe(
                true,
            );
        }
    });

    test('AgentConfigSchema parses agent.output capture bounds (task 0414 R4)', () => {
        const result = AgentConfigSchema.safeParse({
            output: { 'max-bytes': 1024 * 1024, 'max-lines': 5000 },
        });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.output?.['max-bytes']).toBe(1024 * 1024);
            expect(result.data.output?.['max-lines']).toBe(5000);
        }
    });

    test('AgentConfigSchema output is optional and absent bounds are undefined (task 0414 R4)', () => {
        const result = AgentConfigSchema.safeParse({});
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.output).toBeUndefined();
        }
    });

    test('AgentConfigSchema rejects non-positive max-bytes (task 0414 R4)', () => {
        for (const bad of [0, -1]) {
            const result = AgentConfigSchema.safeParse({ output: { 'max-bytes': bad } });
            expect(result.success).toBe(false);
            if (!result.success) {
                expect(result.error.issues.some((i) => i.path.join('.') === 'output.max-bytes')).toBe(true);
            }
        }
    });

    test('AgentConfigSchema rejects non-integer max-lines (task 0414 R4)', () => {
        const result = AgentConfigSchema.safeParse({ output: { 'max-lines': 2.5 } });
        expect(result.success).toBe(false);
    });

    test('WorkflowsConfigSchema parses logRetentionDays and defaults to 30 (task 0429)', () => {
        expect(WorkflowsConfigSchema.parse({ logRetentionDays: 7 }).logRetentionDays).toBe(7);
        expect(WorkflowsConfigSchema.parse({}).logRetentionDays).toBe(30);
    });

    test('WorkflowsConfigSchema rejects non-positive or non-integer logRetentionDays (task 0429)', () => {
        for (const bad of [0, -1, 2.5]) {
            const result = WorkflowsConfigSchema.safeParse({ logRetentionDays: bad });
            expect(result.success).toBe(false);
        }
    });

    test('spurConfigSchema accepts the history.refresh section (task 0549)', () => {
        const result = spurConfigSchema.safeParse({
            history: { refresh: { on_completion: true, debounce_ms: 15_000 } },
        });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.history?.refresh?.on_completion).toBe(true);
            expect(result.data.history?.refresh?.debounce_ms).toBe(15_000);
        }
    });

    test('spurConfigSchema accepts the workflows section (task 0429)', () => {
        const result = spurConfigSchema.safeParse({ workflows: { logRetentionDays: 14 } });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.workflows?.logRetentionDays).toBe(14);
        }
    });

    test('executor tier accepts capable-1/2/3 and normalizes legacy bare capable (0343)', () => {
        const result = AgentConfigSchema.parse({
            executors: [
                { name: 'a', agent: 'claude', tier: 'capable-3' },
                { name: 'b', agent: 'omp', tier: 'capable' },
                { name: 'c', agent: 'pi', tier: 'capable-1' },
            ],
        });
        expect(result.executors?.map((e) => e.tier)).toEqual(['capable-3', 'capable-1', 'capable-1']);
    });

    test('executor tier rejects unknown values', () => {
        const result = AgentConfigSchema.safeParse({
            executors: [{ name: 'a', agent: 'claude', tier: 'capable-9' }],
        });
        expect(result.success).toBe(false);
    });

    test('RulesConfigSchema accepts a paths array', () => {
        expect(RulesConfigSchema.safeParse({ paths: ['a'] }).success).toBe(true);
    });

    test('WorkflowsConfigSchema accepts a paths array', () => {
        expect(WorkflowsConfigSchema.safeParse({ paths: ['a'] }).success).toBe(true);
    });

    test('RedactionConfigSchema accepts enabled boolean', () => {
        expect(RedactionConfigSchema.safeParse({ enabled: true }).success).toBe(true);
    });
});

// ---- loadSpurConfig ----

describe('loadSpurConfig', () => {
    test('returns schema defaults when the config file is absent', async () => {
        const config = await loadSpurConfig(tmpCwd);
        expect(config.tasks).toBeUndefined();
        expect(config.features).toBeUndefined();
        expect(config.agent).toBeUndefined();
    });

    test('loads and validates a full config via zod path (default in test)', async () => {
        await writeConfig(tmpCwd, CONFIG_YAML);
        const config = await loadSpurConfig(tmpCwd);
        expect(config.name).toBe('test-project');
        expect(config.agent?.default).toBe('codex');
        expect(config.agent?.executors?.[0]?.model).toBe('gpt-5');
        expect(config.redaction?.enabled).toBe(true);
        expect(config.tasks?.active).toBe('docs/tasks2');
        expect(config.tasks?.folders['docs/tasks']?.label).toBe('Core');
        expect(config.features?.dir).toBe('docs/features');
    });

    test('handles an empty config file gracefully', async () => {
        await writeConfig(tmpCwd, '');
        const config = await loadSpurConfig(tmpCwd);
        expect(config.version).toBeUndefined();
    });

    test('throws on invalid YAML structure that fails zod', async () => {
        await writeConfig(tmpCwd, 'tasks:\n  active: 12345\n  folders: "not-a-map"');
        await expect(loadSpurConfig(tmpCwd)).rejects.toThrow();
    });

    test('resolves package $schema refs from the workspace schema on disk', async () => {
        await writeConfig(
            tmpCwd,
            '$schema: "@gobing-ai/spur/schemas/spur-config.schema.json"\nversion: "1"\nname: schema-ref\n',
        );
        const config = await loadSpurConfig(tmpCwd, { validateJsonSchema: true });
        expect(config.name).toBe('schema-ref');
    });
});

// ---- resolveConfigFile ----

describe('resolveConfigFile', () => {
    test('returns the project config path when it exists', async () => {
        await writeConfig(tmpCwd, 'name: x\n');
        const result = resolveConfigFile(tmpCwd);
        expect(result).toBe(join(tmpCwd, '.spur', 'config.yaml'));
    });

    test('returns undefined when project config is missing and global is skipped', () => {
        const orig = getEnvVar('SPUR_SKIP_GLOBAL_CONFIG');
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', 'true');
        const result = resolveConfigFile(tmpCwd);
        setEnvVar('SPUR_SKIP_GLOBAL_CONFIG', orig);
        expect(result).toBeUndefined();
    });
});

// ---- resolvePlanningFolders ----

const DEFAULT_FOLDERS: TaskFoldersConfig = {
    active_folder: DEFAULT_TASKS_DIR,
    folders: { [DEFAULT_TASKS_DIR]: { baseCounter: 0 } },
};

describe('resolvePlanningFolders', () => {
    test('returns defaults when config is absent', async () => {
        const fs = createNodeFileSystem(tmpCwd);
        const result = await resolvePlanningFolders(fs);
        const expected: PlanningFolders = {
            tasksDir: DEFAULT_TASKS_DIR,
            featuresDir: DEFAULT_FEATURES_DIR,
            foldersConfig: DEFAULT_FOLDERS,
        };
        expect(result).toEqual(expected);
    });

    test('derives folders from a full config', async () => {
        await writeConfig(tmpCwd, CONFIG_YAML);
        const fs = createNodeFileSystem(tmpCwd);
        const result = await resolvePlanningFolders(fs);
        expect(result.tasksDir).toBe('docs/tasks2');
        expect(result.featuresDir).toBe('docs/features');
        expect(result.foldersConfig.active_folder).toBe('docs/tasks2');
        expect(result.foldersConfig.folders['docs/tasks']).toEqual({ baseCounter: 0, label: 'Core' });
        expect(result.foldersConfig.folders['docs/tasks2']).toEqual({ baseCounter: 100, label: 'Phase 2' });
    });

    test('falls back to defaults when the config is malformed', async () => {
        await writeConfig(tmpCwd, 'tasks: [invalid, yaml, structure]');
        const fs = createNodeFileSystem(tmpCwd);
        const result = await resolvePlanningFolders(fs);
        expect(result.tasksDir).toBe(DEFAULT_TASKS_DIR);
        expect(result.foldersConfig).toEqual(DEFAULT_FOLDERS);
    });

    test('uses features default dir when features block is absent but tasks is present', async () => {
        await writeConfig(tmpCwd, 'tasks:\n  active: docs/tasks\n  folders:\n    docs/tasks:\n      baseCounter: 5\n');
        const fs = createNodeFileSystem(tmpCwd);
        const result = await resolvePlanningFolders(fs);
        expect(result.featuresDir).toBe(DEFAULT_FEATURES_DIR);
        expect(result.tasksDir).toBe('docs/tasks');
        expect(result.foldersConfig.folders['docs/tasks']).toEqual({ baseCounter: 5 });
    });
});
// ---- resolveConfigFile: global fallback ----

describe('resolveConfigFile global fallback', () => {
    test('falls back to the global config path when project config is missing', async () => {
        // GLOBAL_CONFIG_FILE is bound at module load from homedir(), which reads $HOME.
        // Run in a subprocess with HOME pointed at a temp dir so the constant binds to a
        // path we fully control — hermetic, no touching the operator's real ~/.config.
        const fakeHome = await mkdtemp(join(tmpdir(), 'spur-home-'));
        const globalDir = join(fakeHome, '.config', 'spur');
        const globalPath = join(globalDir, 'config.yaml');
        await mkdir(globalDir, { recursive: true });
        await writeFile(globalPath, 'name: global\n');

        const projectDir = await mkdtemp(join(tmpdir(), 'spur-proj-')); // no .spur/config.yaml

        // Anchor the loader path to this test file's directory, not process.cwd():
        // the aggregate `bun run test` runs from the repo root, where a cwd-relative
        // `src/loader.ts` would not resolve. `import.meta.dir` is stable regardless.
        const loaderPath = join(import.meta.dir, '..', 'src', 'loader.ts');
        const script = `
            import { resolveConfigFile } from '${loaderPath}';
            const path = resolveConfigFile('${projectDir}');
            process.stdout.write(path ?? 'undefined');
        `;
        const proc = Bun.spawn(['bun', '-e', script], {
            // tests/setup.ts sets SPUR_SKIP_GLOBAL_CONFIG='true' globally to keep the
            // suite off the operator's real ~/.config. This test exercises the global
            // fallback on purpose, so clear that flag for the hermetic subprocess
            // (HOME is already redirected to a temp dir).
            env: { ...getEnvVars(), HOME: fakeHome, USERPROFILE: fakeHome, SPUR_SKIP_GLOBAL_CONFIG: '' },
            stdout: 'pipe',
            stderr: 'pipe',
        });
        const out = await new Response(proc.stdout).text();
        const code = await proc.exited;
        await rm(fakeHome, { recursive: true, force: true });
        await rm(projectDir, { recursive: true, force: true });
        expect(code).toBe(0);
        expect(out).toBe(globalPath);
    });

    test('loadSpurConfig uses the same global fallback as resolveConfigFile', async () => {
        const fakeHome = await mkdtemp(join(tmpdir(), 'spur-home-'));
        const globalDir = join(fakeHome, '.config', 'spur');
        await mkdir(globalDir, { recursive: true });
        await writeFile(join(globalDir, 'config.yaml'), 'name: global-loaded\n');

        const projectDir = await mkdtemp(join(tmpdir(), 'spur-proj-'));
        const loaderPath = join(import.meta.dir, '..', 'src', 'loader.ts');
        const script = `
            import { loadSpurConfig } from '${loaderPath}';
            const config = await loadSpurConfig('${projectDir}', { validateJsonSchema: false });
            process.stdout.write(config.name ?? 'undefined');
        `;
        const proc = Bun.spawn(['bun', '-e', script], {
            env: { ...getEnvVars(), HOME: fakeHome, USERPROFILE: fakeHome, SPUR_SKIP_GLOBAL_CONFIG: '' },
            stdout: 'pipe',
            stderr: 'pipe',
        });
        const out = await new Response(proc.stdout).text();
        const code = await proc.exited;
        await rm(fakeHome, { recursive: true, force: true });
        await rm(projectDir, { recursive: true, force: true });
        expect(code).toBe(0);
        expect(out).toBe('global-loaded');
    });
});

// ---- loadSpurConfig: JSON Schema validation path (production) ----

describe('loadSpurConfig JSON Schema path', () => {
    test('skips JSON Schema validation when config has no $schema (zod-only)', async () => {
        // No $schema → ts-runtime returns the parsed YAML without schema fetch/validate.
        // Covers the validateJsonSchema=true branch where $schema is absent.
        await writeConfig(
            tmpCwd,
            'name: no-schema\ntasks:\n  active: docs/tasks\n  folders:\n    docs/tasks:\n      baseCounter: 1\n',
        );
        const config = await loadSpurConfig(tmpCwd, { validateJsonSchema: true });
        expect(config.name).toBe('no-schema');
        expect(config.tasks?.active).toBe('docs/tasks');
    });

    test('validates against a local $schema file when validateJsonSchema is true', async () => {
        // Place a local schema file next to .spur/ and point $schema at it.
        const schemaPath = join(tmpCwd, 'schema.json');
        const { writeFile: wf } = await import('node:fs/promises');
        await wf(
            schemaPath,
            JSON.stringify({
                $schema: 'https://json-schema.org/draft/2020-12/schema',
                type: 'object',
                properties: { name: { type: 'string' } },
            }),
        );
        await writeConfig(tmpCwd, `$schema: "../schema.json"\nname: with-schema\n`);
        const config = await loadSpurConfig(tmpCwd, { validateJsonSchema: true });
        expect(config.name).toBe('with-schema');
    });

    test('throws StructuredConfigSchemaError when $schema points at a missing file', async () => {
        await writeConfig(tmpCwd, `$schema: "./missing.json"\nname: bad\n`);
        await expect(loadSpurConfig(tmpCwd, { validateJsonSchema: true })).rejects.toThrow();
    });

    test('embedded schema is served when manifest specifier matches (bun --compile path)', async () => {
        // Cover makeEmbeddedReader: provide embeddedSchemas + manifestSpecifier so the
        // sentinel-prefixed path resolves from the map instead of disk.
        const embeddedSchemas = new Map([
            [
                'schemas/spur-config.json',
                JSON.stringify({
                    $schema: 'https://json-schema.org/draft/2020-12/schema',
                    type: 'object',
                    properties: { name: { type: 'string' } },
                }),
            ],
        ]);
        await writeConfig(tmpCwd, `$schema: "@gobing-ai/spur/schemas/spur-config.json"\nname: embedded\n`);
        const config = await loadSpurConfig(tmpCwd, {
            validateJsonSchema: true,
            embeddedSchemas,
            schemaManifestSpecifier: '@gobing-ai/spur/package.json',
        });
        expect(config.name).toBe('embedded');
    });

    test('throws when an embedded schema ref is registered but the subpath is missing', async () => {
        // makeEmbeddedReader error branch: sentinel path hit but no schema registered for subpath.
        const embeddedSchemas = new Map<string, string>(); // empty — any subpath lookup fails
        await writeConfig(tmpCwd, `$schema: "@gobing-ai/spur/schemas/never.json"\nname: missing\n`);
        await expect(
            loadSpurConfig(tmpCwd, {
                validateJsonSchema: true,
                embeddedSchemas,
                schemaManifestSpecifier: '@gobing-ai/spur/package.json',
            }),
        ).rejects.toThrow(/No embedded schema registered/);
    });
});

// ---- resolvePlanningFolders: features-only / no-tasks branch ----

describe('resolvePlanningFolders no-tasks branch', () => {
    test('returns default tasks config but honored features dir when tasks block is absent', async () => {
        // Covers the `!parsed.tasks` branch (loader.ts ~L255): config has features but no tasks.
        await writeConfig(tmpCwd, 'features:\n  dir: docs/my-features\n');
        const fs = createNodeFileSystem(tmpCwd);
        const result = await resolvePlanningFolders(fs);
        expect(result.tasksDir).toBe(DEFAULT_TASKS_DIR);
        expect(result.featuresDir).toBe('docs/my-features');
        expect(result.foldersConfig.active_folder).toBe(DEFAULT_TASKS_DIR);
        expect(result.foldersConfig.folders[DEFAULT_TASKS_DIR]).toEqual({ baseCounter: 0 });
    });

    test('caches the parsed planning folders for the same FileSystem instance', async () => {
        await writeConfig(tmpCwd, CONFIG_YAML);
        const baseFs = createNodeFileSystem(tmpCwd);
        let readCount = 0;
        const fs = new Proxy(baseFs, {
            get(target, prop, receiver) {
                if (prop === 'readFile') {
                    return async (path: string) => {
                        readCount += 1;
                        return target.readFile(path);
                    };
                }
                const value = Reflect.get(target, prop, receiver);
                return typeof value === 'function' ? value.bind(target) : value;
            },
        });

        const first = await resolvePlanningFolders(fs);
        const second = await resolvePlanningFolders(fs);

        expect(first).toEqual(second);
        expect(readCount).toBe(1);
    });
});

// ---- CF-safety: core entry must not pull yaml or node:fs ----

describe('core CF-safety', () => {
    test('the core module does not export loader-only symbols', async () => {
        // Cast to a record — TS knows these symbols don't exist on the core type;
        // the runtime check proves the CF-safe boundary holds (no accidental re-export).
        const core = (await import('../src/index')) as Record<string, unknown>;
        expect(core.loadSpurConfig).toBeUndefined();
        expect(core.resolveConfigFile).toBeUndefined();
        expect(core.resolvePlanningFolders).toBeUndefined();
        expect(core.bundledConfigRoot).toBeUndefined();
        expect(core.renderTemplate).toBeUndefined();
    });

    test('the loader subpath exports all node-only symbols', async () => {
        const loader = await import('../src/loader');
        expect(typeof loader.loadSpurConfig).toBe('function');
        expect(typeof loader.resolveConfigFile).toBe('function');
        expect(typeof loader.resolvePlanningFolders).toBe('function');
        expect(typeof loader.bundledConfigRoot).toBe('function');
        expect(typeof loader.renderTemplate).toBe('function');
    });
});

// ---- loadStructuredSpurConfig: the low-level structured-config loader ----

describe('loadStructuredSpurConfig', () => {
    test('parses YAML and returns the raw object in test mode (no JSON Schema validation)', async () => {
        // Covers the validateJsonSchema=false branch (loader.ts ~L225-229): no $schema,
        // no validation — just parseYaml over the file contents.
        const cfgPath = join(tmpCwd, 'section-matrix.yaml');
        await writeFile(cfgPath, 'version: "1"\nsections:\n  - a\n  - b\n');
        const data = await loadStructuredSpurConfig(cfgPath);
        expect(data).toEqual({ version: '1', sections: ['a', 'b'] });
    });

    test('returns an empty object for an empty file in test mode', async () => {
        // Covers the `parseYaml(text) ?? {}` null-coalesce fallback (loader.ts ~L229).
        const cfgPath = join(tmpCwd, 'empty.yaml');
        await writeFile(cfgPath, '');
        const data = await loadStructuredSpurConfig(cfgPath);
        expect(data).toEqual({});
    });

    test('validates against a local $schema when validateJsonSchema is true', async () => {
        // Covers the validateJsonSchema=true branch (loader.ts ~L231-244): the same path
        // loadSpurConfig takes, but for an arbitrary structured-config file. task.ts uses
        // this to load section-matrix.yaml against @gobing-ai/spur/schemas/*.
        const schemaPath = join(tmpCwd, 'matrix-schema.json');
        await writeFile(
            schemaPath,
            JSON.stringify({
                $schema: 'https://json-schema.org/draft/2020-12/schema',
                type: 'object',
                properties: { sections: { type: 'array' } },
            }),
        );
        const cfgPath = join(tmpCwd, 'section-matrix.yaml');
        await writeFile(cfgPath, `$schema: "./matrix-schema.json"\nsections: [a, b]\n`);
        const data = await loadStructuredSpurConfig(cfgPath, { validateJsonSchema: true });
        expect(data.sections).toEqual(['a', 'b']);
    });

    test('embedded schema is served when manifest specifier matches (bun --compile path)', async () => {
        // Covers the embeddedSchemas + resolveFn + fileSystem branch in loadStructuredSpurConfig
        // — the exact path task.ts:592/603 take in the compiled binary.
        const embeddedSchemas = new Map([
            [
                'schemas/section-matrix.json',
                JSON.stringify({
                    $schema: 'https://json-schema.org/draft/2020-12/schema',
                    type: 'object',
                    properties: { sections: { type: 'array' } },
                }),
            ],
        ]);
        const cfgPath = join(tmpCwd, 'section-matrix.yaml');
        await writeFile(cfgPath, `$schema: "@gobing-ai/spur/schemas/section-matrix.json"\nsections: [a]\n`);
        const data = await loadStructuredSpurConfig(cfgPath, {
            validateJsonSchema: true,
            embeddedSchemas,
            schemaManifestSpecifier: '@gobing-ai/spur/package.json',
        });
        expect(data.sections).toEqual(['a']);
    });

    test('throws when embedded schema subpath is not registered', async () => {
        // Covers makeEmbeddedReader error branch when invoked via loadStructuredSpurConfig.
        const embeddedSchemas = new Map<string, string>();
        const cfgPath = join(tmpCwd, 'section-matrix.yaml');
        await writeFile(cfgPath, `$schema: "@gobing-ai/spur/schemas/never.json"\nsections: [a]\n`);
        await expect(
            loadStructuredSpurConfig(cfgPath, {
                validateJsonSchema: true,
                embeddedSchemas,
                schemaManifestSpecifier: '@gobing-ai/spur/package.json',
            }),
        ).rejects.toThrow(/No embedded schema registered/);
    });

    test('throws on a non-existent file', async () => {
        // createNodeFileSystem().readFile throws on a missing path — surfaces as a FS error,
        // not a silent empty result.
        await expect(loadStructuredSpurConfig(join(tmpCwd, 'nope.yaml'))).rejects.toThrow();
    });
});

// ---- Cache invalidation (mtime-based + explicit) ----

describe('spurConfigCache invalidation', () => {
    test('picks up config file edits via mtime-based cache key', async () => {
        await writeConfig(tmpCwd, CONFIG_YAML);
        const first = await loadSpurConfig(tmpCwd);
        expect(first.name).toBe('test-project');

        // Rewrite the config with a different name and bump mtime forward
        const configPath = join(tmpCwd, '.spur', 'config.yaml');
        const updated = CONFIG_YAML.replace('name: test-project', 'name: updated-project');
        await writeFile(configPath, updated);
        const now = new Date();
        // Advance mtime by 2s so the cache key changes
        await utimes(configPath, now, new Date(now.getTime() + 2000));
        const second = await loadSpurConfig(tmpCwd);
        expect(second.name).toBe('updated-project');
    });

    test('invalidateSpurConfig() clears the entire cache', async () => {
        await writeConfig(tmpCwd, CONFIG_YAML);
        const first = await loadSpurConfig(tmpCwd);
        expect(first.name).toBe('test-project');

        invalidateSpurConfig();
        // After clearing, a re-load must hit the filesystem again
        const updated = CONFIG_YAML.replace('name: test-project', 'name: after-clear');
        await writeConfig(tmpCwd, updated);
        const second = await loadSpurConfig(tmpCwd);
        expect(second.name).toBe('after-clear');
    });
});

// ---- retired agent.team guard (0857 R2) ----

describe('retired agent.team guard', () => {
    test('R2: a project config carrying agent.team fails the load, naming the file and the replacement', async () => {
        await writeConfig(
            tmpCwd,
            'version: "1"\nname: t\nagent:\n  team:\n    devops-01:\n      name: "Dev Ops 01"\n      work_dir: "~/x"\n      members:\n        - claude\n',
        );
        const failure = loadSpurConfig(tmpCwd, { validateJsonSchema: false });
        await expect(failure).rejects.toThrow(/agent\.team is no longer supported/);
        await expect(failure).rejects.toThrow(/agent\.fleet/);
        // The offending layer is named, so the operator knows which file to edit.
        await expect(failure).rejects.toThrow(/config\.yaml/);
    });

    test('R2: the guard runs before JSON Schema validation, so the message stays actionable', async () => {
        const schemaPath = join(import.meta.dir, '..', '..', '..', 'apps', 'cli', 'schemas', 'spur-config.schema.json');
        await writeConfig(
            tmpCwd,
            `version: "1"\nname: t\n$schema: "${schemaPath}"\nagent:\n  team:\n    devops-01:\n      name: "Dev Ops 01"\n      work_dir: "~/x"\n      members:\n        - claude\n`,
        );
        await expect(loadSpurConfig(tmpCwd, { validateJsonSchema: true })).rejects.toThrow(
            /agent\.team is no longer supported/,
        );
    });

    test('R2: a global-layer agent.team fails naming the global file', async () => {
        // GLOBAL_CONFIG_FILE binds homedir() at module load, so the hermetic path is a
        // subprocess with HOME pointed at a temp dir (same pattern as the global-fallback
        // suite below).
        const fakeHome = await mkdtemp(join(tmpdir(), 'spur-home-'));
        const globalDir = join(fakeHome, '.config', 'spur');
        await mkdir(globalDir, { recursive: true });
        const globalPath = join(globalDir, 'config.yaml');
        await writeFile(
            globalPath,
            'agent:\n  team:\n    devops-01:\n      name: "Dev Ops 01"\n      members:\n        - claude\n',
        );

        const projectDir = await mkdtemp(join(tmpdir(), 'spur-proj-'));
        await mkdir(join(projectDir, '.spur'), { recursive: true });
        await writeFile(join(projectDir, '.spur', 'config.yaml'), 'version: "1"\nname: t\n');

        const loaderPath = join(import.meta.dir, '..', 'src', 'loader.ts');
        const script = `
            import { loadSpurConfig } from '${loaderPath}';
            try {
                await loadSpurConfig('${projectDir}', { validateJsonSchema: false });
                process.stdout.write('LOADED');
            } catch (error) {
                process.stdout.write(String(error.message));
            }
        `;
        const proc = Bun.spawn(['bun', '-e', script], {
            env: { ...getEnvVars(), HOME: fakeHome, USERPROFILE: fakeHome, SPUR_SKIP_GLOBAL_CONFIG: '' },
            stdout: 'pipe',
            stderr: 'pipe',
        });
        const out = await new Response(proc.stdout).text();
        const code = await proc.exited;
        await rm(fakeHome, { recursive: true, force: true });
        await rm(projectDir, { recursive: true, force: true });
        expect(code).toBe(0);
        expect(out).not.toBe('LOADED');
        expect(out).toContain('agent.team is no longer supported');
        expect(out).toContain(globalPath);
        expect(out).toContain('agent.fleet');
    });

    test('R2: nothing is read from the retired key — the load fails instead of stripping it', async () => {
        await writeConfig(
            tmpCwd,
            'version: "1"\nname: kept\nagent:\n  team:\n    devops-01:\n      name: x\n      members:\n        - claude\n',
        );
        await expect(loadSpurConfig(tmpCwd, { validateJsonSchema: false })).rejects.toThrow();
        // A stripped key would have loaded `name: kept`; the guard must not.
        await writeConfig(tmpCwd, CONFIG_YAML);
        const config = await loadSpurConfig(tmpCwd, { validateJsonSchema: false });
        expect(config.name).toBe('test-project');
    });
});

// ---- agent.team backward-compat at the loader (R7 / AC6) ----

describe('agent.team backward-compat', () => {
    test('AC6: a config with no agent.team block loads exactly as today', async () => {
        await writeConfig(tmpCwd, CONFIG_YAML);
        const config = await loadSpurConfig(tmpCwd);
        expect(config.agent?.default).toBe('codex');
        expect(config.agent?.executors?.[0]?.model).toBe('gpt-5');
        expect(config.tasks?.active).toBe('docs/tasks2');
    });
});

// ---- agent.roles JSON schema round-trip (0572 R10) — the editor/CI aid must stay in sync with the zod SSOT ----

describe('agent.roles JSON schema round-trip (0572)', () => {
    const schemaPath = join(import.meta.dir, '..', '..', '..', 'apps', 'cli', 'schemas', 'spur-config.schema.json');

    test('a valid per-field roles override is accepted by both zod and the JSON schema', async () => {
        await writeConfig(
            tmpCwd,
            `version: "1"\nname: t\n$schema: "${schemaPath}"\nagent:\n  roles:\n    reviewer:\n      tier: capable-2\n    coder:\n      stages: [implement]\n`,
        );
        const viaJsonSchema = await loadSpurConfig(tmpCwd, { validateJsonSchema: true });
        expect(viaJsonSchema.agent?.roles?.reviewer).toEqual({ tier: 'capable-2' });
        const viaZod = await loadSpurConfig(tmpCwd, { validateJsonSchema: false });
        expect(viaZod.agent?.roles?.coder).toEqual({ stages: ['implement'] });
    });

    test('an empty stages override is rejected by both', async () => {
        await writeConfig(
            tmpCwd,
            `version: "1"\nname: t\n$schema: "${schemaPath}"\nagent:\n  roles:\n    coder:\n      stages: []\n`,
        );
        await expect(loadSpurConfig(tmpCwd, { validateJsonSchema: true })).rejects.toThrow();
        await expect(loadSpurConfig(tmpCwd, { validateJsonSchema: false })).rejects.toThrow();
    });
});

describe('parseConfigYaml (task 0649 R4)', () => {
    test('parses a YAML string into a plain object', () => {
        const parsed = parseConfigYaml('name: spur-new\nbootstrap:\n  logging: { enabled: true }\n');
        expect(parsed).toEqual({ name: 'spur-new', bootstrap: { logging: { enabled: true } } });
    });

    test('returns an empty object for an empty or null document', () => {
        expect(parseConfigYaml('')).toEqual({});
        expect(parseConfigYaml('null')).toEqual({});
    });

    test('throws on unparseable input', () => {
        expect(() => parseConfigYaml(': : : invalid')).toThrow();
    });
});

// ---- agent.executors disabled flag JSON schema round-trip (0796 R2) ----

describe('agent.executors disabled JSON schema round-trip (0796)', () => {
    const schemaPath = join(import.meta.dir, '..', '..', '..', 'apps', 'cli', 'schemas', 'spur-config.schema.json');

    test('disabled: true is accepted by both zod and the JSON schema', async () => {
        await writeConfig(
            tmpCwd,
            `version: "1"\nname: t\n$schema: "${schemaPath}"\nagent:\n  executors:\n    - name: retired\n      agent: omp\n      disabled: true\n`,
        );
        const viaJsonSchema = await loadSpurConfig(tmpCwd, { validateJsonSchema: true });
        expect(viaJsonSchema.agent?.executors?.[0]?.disabled).toBe(true);
        const viaZod = await loadSpurConfig(tmpCwd, { validateJsonSchema: false });
        expect(viaZod.agent?.executors?.[0]?.disabled).toBe(true);
    });

    test('a non-boolean disabled value is rejected by both', async () => {
        await writeConfig(
            tmpCwd,
            `version: "1"\nname: t\n$schema: "${schemaPath}"\nagent:\n  executors:\n    - name: retired\n      agent: omp\n      disabled: "yes"\n`,
        );
        await expect(loadSpurConfig(tmpCwd, { validateJsonSchema: true })).rejects.toThrow();
        await expect(loadSpurConfig(tmpCwd, { validateJsonSchema: false })).rejects.toThrow();
    });
});

// ---- SPUR_SKIP_PROJECT_CONFIG (task 0817 R1) ----
// The project layer must be suppressible for unpinned callers the same way
// SPUR_SKIP_GLOBAL_CONFIG suppresses the global layer — but only when the caller
// left `cwd` unpinned (explicit cwd > env skip > process.cwd()). The composition-root
// end-to-end check (AC1) lives in apps/cli/tests/config-layering.test.ts: a package
// test must not import an app.

describe('SPUR_SKIP_PROJECT_CONFIG hermeticity (task 0817 R1)', () => {
    /** Set the skip env, run `body`, then restore the ambient value. */
    async function withSkipEnv<T>(body: () => Promise<T>): Promise<T> {
        const saved = getEnvVar('SPUR_SKIP_PROJECT_CONFIG');
        setEnvVar('SPUR_SKIP_PROJECT_CONFIG', 'true');
        try {
            return await body();
        } finally {
            if (saved === undefined) {
                removeEnvVar('SPUR_SKIP_PROJECT_CONFIG');
            } else {
                setEnvVar('SPUR_SKIP_PROJECT_CONFIG', saved);
            }
        }
    }

    test('an unpinned call resolves no project layer under the skip env', async () => {
        await withSkipEnv(async () => {
            // No `cwd` argument on purpose — the unpinned (leak-shaped) call.
            const layers = resolveConfigLayers();
            expect(layers.project).toBeUndefined();
            expect(resolveConfigFile()).toBeUndefined();
        });
    });

    test('an explicit cwd wins over the skip env (fixture projects keep their config)', async () => {
        await withSkipEnv(async () => {
            await writeConfig(tmpCwd, 'name: pinned\n');
            const layers = resolveConfigLayers(tmpCwd);
            expect(layers.project).toBe(join(tmpCwd, '.spur', 'config.yaml'));
        });
    });

    test('unpinned loadSpurConfig applies no project-layer content under the skip env', async () => {
        await withSkipEnv(async () => {
            const config = await loadSpurConfig();
            expect(config.name).toBeUndefined();
            expect(config.agent?.executors ?? []).toEqual([]);
        });
    });
});

// ---- retired fleet carriers (0858 R2) ----

describe('retired fleet carrier guard (0858 R2)', () => {
    test('R2: agent.fleet in the GLOBAL layer fails the load, naming the global file and the project config', async () => {
        // GLOBAL_CONFIG_FILE binds homedir() at module load, so the hermetic path is a
        // subprocess with HOME pointed at a temp dir (same pattern as the agent.team
        // global-layer case above).
        const fakeHome = await mkdtemp(join(tmpdir(), 'spur-home-'));
        const globalDir = join(fakeHome, '.config', 'spur');
        await mkdir(globalDir, { recursive: true });
        const globalPath = join(globalDir, 'config.yaml');
        await writeFile(globalPath, 'agent:\n  fleet:\n    enabled: true\n    members:\n      - role: coder\n');

        const projectDir = await mkdtemp(join(tmpdir(), 'spur-proj-'));
        await mkdir(join(projectDir, '.spur'), { recursive: true });
        const projectPath = join(projectDir, '.spur', 'config.yaml');
        await writeFile(projectPath, 'version: "1"\nname: t\n');

        const loaderPath = join(import.meta.dir, '..', 'src', 'loader.ts');
        const script = `
            import { loadSpurConfig } from '${loaderPath}';
            try {
                await loadSpurConfig('${projectDir}', { validateJsonSchema: false });
                process.stdout.write('LOADED');
            } catch (error) {
                process.stdout.write(String(error.message));
            }
        `;
        const proc = Bun.spawn(['bun', '-e', script], {
            env: { ...getEnvVars(), HOME: fakeHome, USERPROFILE: fakeHome, SPUR_SKIP_GLOBAL_CONFIG: '' },
            stdout: 'pipe',
            stderr: 'pipe',
        });
        const out = await new Response(proc.stdout).text();
        const code = await proc.exited;
        await rm(fakeHome, { recursive: true, force: true });
        await rm(projectDir, { recursive: true, force: true });
        expect(code).toBe(0);
        expect(out).not.toBe('LOADED');
        expect(out).toContain('agent.fleet is not supported in the global config');
        expect(out).toContain(globalPath);
        expect(out).toContain(projectPath);
    });

    test('R2: a leftover .spur/fleet.json fails the load, naming the file and the two-step fix', async () => {
        await writeConfig(tmpCwd, CONFIG_YAML);
        const legacyFile = join(tmpCwd, '.spur', 'fleet.json');
        await writeFile(legacyFile, JSON.stringify({ version: 1, members: [{ executor: 'claude' }] }));
        try {
            const failure = loadSpurConfig(tmpCwd, { validateJsonSchema: false });
            await expect(failure).rejects.toThrow(/retired fleet declaration/);
            await expect(failure).rejects.toThrow(new RegExp(legacyFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
            await expect(failure).rejects.toThrow(/agent\.fleet/);
        } finally {
            await rm(legacyFile, { force: true });
        }
    });

    test('R2: a leftover .spur/fleet.json fails even when the project declares no config at all', async () => {
        // The layer short-circuit (no config in either layer) must not swallow the
        // retired carrier — a stray declaration is exactly what R2 forbids reading.
        const legacyFile = join(tmpCwd, '.spur', 'fleet.json');
        await mkdir(join(tmpCwd, '.spur'), { recursive: true });
        await writeFile(legacyFile, JSON.stringify({ version: 1, members: [] }));
        try {
            await expect(loadSpurConfig(tmpCwd, { validateJsonSchema: false })).rejects.toThrow(
                /retired fleet declaration/,
            );
        } finally {
            await rm(legacyFile, { force: true });
        }
    });

    test('R2: the guard precedes JSON Schema validation, so the message stays actionable', async () => {
        const schemaPath = join(import.meta.dir, '..', '..', '..', 'apps', 'cli', 'schemas', 'spur-config.schema.json');
        await writeConfig(tmpCwd, `version: "1"\nname: t\n$schema: "${schemaPath}"\n`);
        const legacyFile = join(tmpCwd, '.spur', 'fleet.json');
        await writeFile(legacyFile, '{}');
        try {
            await expect(loadSpurConfig(tmpCwd, { validateJsonSchema: true })).rejects.toThrow(
                /retired fleet declaration/,
            );
        } finally {
            await rm(legacyFile, { force: true });
        }
    });

    test('R1: agent.fleet at the project layer loads and resolves its defaults', async () => {
        await writeConfig(
            tmpCwd,
            'version: "1"\nname: t\nagent:\n  fleet:\n    members:\n      - role: coder\n        executor: claude\n',
        );
        const config = await loadSpurConfig(tmpCwd, { validateJsonSchema: false });
        expect(config.agent?.fleet?.enabled).toBe(false);
        expect(config.agent?.fleet?.strategy).toBe('rest');
        expect(config.agent?.fleet?.members).toHaveLength(1);
    });

    test('R8: an invalid project-layer agent.fleet fails the load listing every issue with its path', async () => {
        await writeConfig(
            tmpCwd,
            'version: "1"\nname: t\nagent:\n  fleet:\n    enabled: "yes"\n    strategy: round-robin\n    members:\n      - purpose: ghost\n',
        );
        const failure = loadSpurConfig(tmpCwd, { validateJsonSchema: false });
        await expect(failure).rejects.toThrow(/agent\.fleet\.enabled/);
        await expect(failure).rejects.toThrow(/agent\.fleet\.strategy/);
        await expect(failure).rejects.toThrow(/agent\.fleet\.members\[0\]/);
    });
});

test('workflows.hitlDecisionMaker is optional, false by default policy, and boolean only', () => {
    expect(WorkflowsConfigSchema.parse({}).hitlDecisionMaker ?? false).toBe(false);
    expect(WorkflowsConfigSchema.parse({ hitlDecisionMaker: true }).hitlDecisionMaker).toBe(true);
    expect(WorkflowsConfigSchema.parse({ hitlDecisionMaker: false }).hitlDecisionMaker).toBe(false);
    expect(WorkflowsConfigSchema.safeParse({ hitlDecisionMaker: 'true' }).success).toBe(false);
});

test('workflows.decideDecisionMaker is optional, false by default policy, and boolean only (0941 R4)', () => {
    expect(WorkflowsConfigSchema.parse({}).decideDecisionMaker ?? false).toBe(false);
    expect(WorkflowsConfigSchema.parse({ decideDecisionMaker: true }).decideDecisionMaker).toBe(true);
    expect(WorkflowsConfigSchema.parse({ decideDecisionMaker: false }).decideDecisionMaker).toBe(false);
    expect(WorkflowsConfigSchema.safeParse({ decideDecisionMaker: 'yes' }).success).toBe(false);
});

test('resolveDecideDecisionMakerEnabled projects the switch from a merged load (0941 gate fix)', async () => {
    // Absent config → schema defaults → switch off.
    expect(await resolveDecideDecisionMakerEnabled(tmpCwd)).toBe(false);
    await writeConfig(tmpCwd, 'version: "1"\nname: t\nworkflows:\n  decideDecisionMaker: true\n');
    // Same-path rewrite: clear the mtime-keyed cache so the reload sees the new file.
    invalidateSpurConfig();
    expect(await resolveDecideDecisionMakerEnabled(tmpCwd)).toBe(true);
    await writeConfig(tmpCwd, 'version: "1"\nname: t\nworkflows:\n  decideDecisionMaker: false\n');
    invalidateSpurConfig();
    expect(await resolveDecideDecisionMakerEnabled(tmpCwd)).toBe(false);
});

test('workflows.implementScopeAllowlist accepts repo-relative files and dir/** prefixes (1720 R1/R6)', () => {
    expect(WorkflowsConfigSchema.parse({}).implementScopeAllowlist).toBeUndefined();
    expect(
        WorkflowsConfigSchema.parse({ implementScopeAllowlist: ['config/test-lanes.json', 'docs/help/**'] })
            .implementScopeAllowlist,
    ).toEqual(['config/test-lanes.json', 'docs/help/**']);
    for (const invalid of [
        '/abs/x.md',
        '../up/x.md',
        'docs/../x.md',
        'docs/*/x.md',
        'docs/**/x.md',
        'docs/*',
        'docs/a*b.md',
        '',
    ]) {
        expect([invalid, WorkflowsConfigSchema.safeParse({ implementScopeAllowlist: [invalid] }).success]).toEqual([
            invalid,
            false,
        ]);
    }
});

test('resolveImplementScopeAllowlist projects the list and treats an invalid config as empty (1720 R6)', async () => {
    expect(await resolveImplementScopeAllowlist(tmpCwd)).toEqual([]);
    await writeConfig(
        tmpCwd,
        'version: "1"\nname: t\nworkflows:\n  implementScopeAllowlist:\n    - config/test-lanes.json\n    - docs/help/**\n',
    );
    invalidateSpurConfig();
    expect(await resolveImplementScopeAllowlist(tmpCwd)).toEqual(['config/test-lanes.json', 'docs/help/**']);
    await writeConfig(tmpCwd, 'version: "1"\nname: t\nworkflows:\n  implementScopeAllowlist:\n    - docs/*/x.md\n');
    invalidateSpurConfig();
    expect(await resolveImplementScopeAllowlist(tmpCwd)).toEqual([]);
});

test('an invalid implementScopeAllowlist entry fails the load naming the key and the entry index (1720 AC5)', async () => {
    await writeConfig(
        tmpCwd,
        'version: "1"\nname: t\nworkflows:\n  implementScopeAllowlist:\n    - docs/help/**\n    - /abs/x.md\n',
    );
    const failure = loadSpurConfig(tmpCwd, { validateJsonSchema: false });
    await expect(failure).rejects.toThrow(/workflows\.implementScopeAllowlist\[1\]/);
});

test('the JSON schema mirror declares workflows.implementScopeAllowlist (1720)', () => {
    const schemaPath = join(import.meta.dir, '..', '..', '..', 'apps', 'cli', 'schemas', 'spur-config.schema.json');
    const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as {
        properties: { workflows: { properties: Record<string, { type?: string; items?: { type?: string } }> } };
    };
    const node = schema.properties.workflows.properties.implementScopeAllowlist;
    expect(node?.type).toBe('array');
    expect(node?.items?.type).toBe('string');
});
