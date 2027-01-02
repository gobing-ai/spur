import { describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { getEnvVar, removeEnvVar, type SpurConfig, setEnvVar, spurConfigSchema } from '@gobing-ai/spur-config';
import type { ManagedFleetMemberDesired } from '@gobing-ai/spur-config/loader';
import {
    createMigratedDb,
    type DbAdapter,
    ProjectClaimDao,
    recordLifecycle,
    recordMemberSession,
    WorkerPullClaimDao,
} from '@gobing-ai/spur-domain';
import { type AgentSpec, loadAgentSpecs, saveAgentSpec } from '@gobing-ai/ts-ai-runner';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { parse as yamlParse } from 'yaml';
import {
    type AgentRoleDefinition,
    FleetService,
    type FleetServiceContext,
    mergeAgentSpecs,
    normalizeProjectPath,
    ProjectRegistry,
} from '../../src/index';

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const ROLES = new Map<string, AgentRoleDefinition>([
    ['coder', { tier: 'standard', stages: ['implement'] }],
    ['reviewer', { tier: 'capable-1', stages: ['verify'] }],
]);

/** Executors covering every fsWrite attestation state the R4 matrix needs. */
const EXECUTORS_YAML = `agent:
  executors:
    - name: writer
      agent: claude
      executionCapabilities:
        version: 1
        axes:
          fsWrite:
            state: available
            provenance: native-known
    - name: enforced-writer
      agent: claude
      executionCapabilities:
        version: 1
        axes:
          fsWrite:
            state: enforced
            provenance: native-known
    - name: readonly
      agent: claude
      tier: capable-1
      executionCapabilities:
        version: 1
        axes:
          fsWrite:
            state: unavailable
            provenance: native-known
    - name: noaxis
      agent: codex
`;

function parseConfig(yaml: string): SpurConfig {
    return spurConfigSchema.parse(yamlParse(yaml));
}

/** A temp project dir with an isolated registry so the machine registry is never touched. */
async function makeProject(): Promise<{ project: string; slug: string; cleanup: () => Promise<void> }> {
    // mkdtemp's random suffix is mixed-case; agent ids are lowercase-only, so
    // the project itself is a fixed lowercase dir inside the temp parent.
    const base = await mkdtemp(join(tmpdir(), 'spur-fleet-'));
    const project = join(base, 'proj');
    await mkdir(join(project, '.spur'), { recursive: true });
    return {
        project,
        slug: basename(project),
        cleanup: async () => {
            await rm(base, { recursive: true, force: true });
        },
    };
}

/**
 * Per-project `agent.fleet` fixture sections. Since 0858 the fleet rides the
 * project's merged config, so a fixture writes the SECTION and the service reads
 * it through `reloadAgentConfig` — the same launch-boundary seam production uses.
 * The retired `.spur/fleet.json` file is no longer a carrier, and a section
 * written before or after service construction is visible either way.
 */
const fleetSections = new Map<string, Record<string, unknown>>();

/** The project's effective config: the base config plus its fixture fleet section. */
function configFor(spurConfig: SpurConfig | null, project: string): SpurConfig | null {
    const section = fleetSections.get(project);
    if (section === undefined) return spurConfig;
    return spurConfigSchema.parse({
        ...(spurConfig ?? {}),
        agent: { ...(spurConfig?.agent ?? {}), fleet: section },
    });
}

function makeService(spurConfig: SpurConfig | null, project: string): FleetService {
    const ctx: FleetServiceContext = {
        spurConfig: configFor(spurConfig, project),
        reloadAgentConfig: async () => configFor(spurConfig, project),
        roles: ROLES,
        fs: createNodeFileSystem(project),
        registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
    };
    return new FleetService(ctx);
}

/**
 * Declare the project's `agent.fleet` section (0858 carrier). Fixtures describe a
 * RUNNING fleet (`enabled: true`) unless the body sets `enabled` itself: before
 * 0858 a declaration always ran, and the disabled/default-false state has its own
 * tests below.
 */
async function writeFleet(project: string, body: Record<string, unknown>): Promise<void> {
    fleetSections.set(project, { enabled: true, ...body });
}

async function seedSpec(configDir: string, id: string, tags: string[], type = 'claude'): Promise<void> {
    const spec: AgentSpec = { id, name: id, type, workspace: '/tmp', purpose: 'seeded', tags, config: {} };
    await saveAgentSpec(spec, configDir);
}

// ---------------------------------------------------------------------------
// load / resolve (R1, R3, R4, R7)
// ---------------------------------------------------------------------------

describe('FleetService identity guidance', () => {
    test('preserves identity/task/peer facts without retired SDK message commands', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const spec: AgentSpec = {
                id: 'coder-1',
                name: 'Coder',
                type: 'claude',
                workspace: project,
                purpose: 'Implement ready work',
                tags: [],
                config: {},
            };
            await saveAgentSpec(spec, join(project, '.spur/agents'));
            await saveAgentSpec(
                { ...spec, id: 'reviewer-1', type: 'codex', purpose: 'Review results' },
                join(project, '.spur/agents'),
            );
            const identity = await makeService(null, project).buildIdentity(spec, '0001', 'Frozen task', project);
            expect(identity).toContain('agent `coder-1` (claude)');
            expect(identity).toContain(project);
            expect(identity).toContain('Your current task: #0001 — Frozen task.');
            expect(identity).toContain('Your purpose: Implement ready work.');
            expect(identity).toContain('`reviewer-1` (codex) — Review results');
            expect(identity).not.toContain('spur message');
        } finally {
            await cleanup();
        }
    });
});

describe('FleetService load (0835 R1/R7, 0858 R3)', () => {
    test('returns null when no declaration exists (R7)', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            expect(await svc.load(project)).toBeNull();
        } finally {
            await cleanup();
        }
    });

    test('0858 R3: reads the section from the project config, with its schema defaults', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const svc = makeService(null, project);
            // Written as a raw section: the schema's defaults are what fill in the rest.
            fleetSections.set(project, { members: [{ executor: 'writer' }] });
            const decl = await svc.load(project);
            // Defaults come from the schema, not from the service: declaring a roster
            // must not start processes by accident (0858 R1).
            expect(decl?.enabled).toBe(false);
            expect(decl?.strategy).toBe('rest');
            expect(decl?.members).toHaveLength(1);

            // A later config read is observed through the launch-boundary seam.
            await writeFleet(project, { members: [{ executor: 'readonly' }], orchestrator: 'readonly' });
            const updated = await svc.load(project);
            expect(updated?.orchestrator).toBe('readonly');
            expect(updated?.enabled).toBe(true);
        } finally {
            await cleanup();
        }
    });

    test('0858 R8: an invalid section fails the config read, naming the issue', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const svc = makeService(null, project);
            // The section is raw here: the config read is what validates it, so the
            // service can never silently serve a half-valid fleet.
            fleetSections.set(project, { members: [{ purpose: 'ghost' }] });
            await expect(svc.load(project)).rejects.toThrow(/must declare a role or an executor/);
        } finally {
            await cleanup();
        }
    });
});

describe('FleetService resolve (0835 R1/R3/R4/R7)', () => {
    test('R1: every member resolves with a stable instance id, role, executor, and capability state', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            await writeFleet(project, {
                members: [
                    { id: 'lead', role: 'coder', executor: 'writer', purpose: 'orchestrator' },
                    { role: 'reviewer', executor: 'readonly' },
                ],
            });
            const fleet = await svc.resolve(project);
            expect(fleet.missing).toEqual([]);
            expect(fleet.members).toEqual([
                {
                    instanceId: `${slug}-lead`,
                    localId: 'lead',
                    role: 'coder',
                    executor: 'writer',
                    enabled: true,
                    writeCapable: true,
                    capabilityState: 'available',
                    executionCapabilities: {
                        version: 1,
                        axes: { fsWrite: { state: 'available', provenance: 'native-known' } },
                    },
                },
                {
                    instanceId: `${slug}-reviewer-1`,
                    localId: 'reviewer-1',
                    role: 'reviewer',
                    executor: 'readonly',
                    enabled: true,
                    writeCapable: false,
                    capabilityState: 'unavailable',
                    executionCapabilities: {
                        version: 1,
                        axes: { fsWrite: { state: 'unavailable', provenance: 'native-known' } },
                    },
                },
            ]);
        } finally {
            await cleanup();
        }
    });

    test('R3: an explicitly id-ed member keeps its instance id across executor replacement AND roster reorder', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            await writeFleet(project, {
                members: [
                    { id: 'lead', role: 'coder', executor: 'writer' },
                    { role: 'reviewer', executor: 'readonly' },
                ],
            });
            const before = await svc.resolve(project);
            expect(before.members[0]?.instanceId).toBe(`${slug}-lead`);

            // Executor replaced + roster reordered.
            await writeFleet(project, {
                members: [
                    { role: 'reviewer', executor: 'readonly' },
                    { id: 'lead', role: 'coder', executor: 'enforced-writer' },
                ],
            });
            const after = await svc.resolve(project);
            expect(after.members[1]?.instanceId).toBe(`${slug}-lead`);
            expect(after.members[1]?.executor).toBe('enforced-writer');
        } finally {
            await cleanup();
        }
    });

    test('R3: derived ids come from the shared memberLocalId allocator (byte-identical with team derivation)', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            // Two role-only coders: the allocator derives coder-1 / coder-2 over
            // the role-only peers, exactly as the config-load derivation would.
            await writeFleet(project, {
                members: [{ role: 'coder' }, { role: 'coder' }, { role: 'reviewer' }],
            });
            const fleet = await svc.resolve(project);
            expect(fleet.members.map((m) => m.instanceId)).toEqual([
                `${slug}-coder-1`,
                `${slug}-coder-2`,
                `${slug}-reviewer-1`,
            ]);
        } finally {
            await cleanup();
        }
    });

    test('R4: write capability follows the fsWrite attestation, never the role name', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            await writeFleet(project, {
                members: [
                    // reviewer role but WRITE-capable: role is not evidence.
                    { role: 'reviewer', executor: 'writer' },
                    // coder role but NOT write-capable: role grants nothing.
                    { role: 'coder', executor: 'noaxis' },
                    { role: 'coder', executor: 'enforced-writer' },
                ],
            });
            const fleet = await svc.resolve(project);
            expect(fleet.members[0]).toMatchObject({
                role: 'reviewer',
                writeCapable: true,
                capabilityState: 'available',
            });
            // Absent axis resolves to unknown — missing data never grants (R4).
            expect(fleet.members[1]).toMatchObject({ role: 'coder', writeCapable: false, capabilityState: 'unknown' });
            expect(fleet.members[2]).toMatchObject({ writeCapable: true, capabilityState: 'enforced' });
        } finally {
            await cleanup();
        }
    });

    test('R7: no declaration resolves cleanly to an empty fleet that says so', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            const fleet = await svc.resolve(project);
            expect(fleet.members).toEqual([]);
            expect(fleet.enabled).toBe(false);
            expect(fleet.missing).toEqual(['no-declaration']);
        } finally {
            await cleanup();
        }
    });

    // 0858 R3/R5: the off switch is a NAMED state, not an empty roster. The declared
    // roster still resolves so the Board can explain why nothing runs.
    test('0858 R3: a disabled fleet still resolves its roster and names fleet-disabled', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            await writeFleet(project, { enabled: false, members: [{ role: 'coder', executor: 'writer' }] });
            const fleet = await svc.resolve(project);
            expect(fleet.enabled).toBe(false);
            expect(fleet.missing).toEqual(['fleet-disabled']);
            // Members are still resolved — a disabled fleet is not an empty one.
            expect(fleet.members).toEqual([
                {
                    instanceId: `${slug}-coder-1`,
                    localId: 'coder-1',
                    role: 'coder',
                    executor: 'writer',
                    enabled: true,
                    writeCapable: true,
                    capabilityState: 'available',
                    executionCapabilities: {
                        version: 1,
                        axes: { fsWrite: { state: 'available', provenance: 'native-known' } },
                    },
                },
            ]);
        } finally {
            await cleanup();
        }
    });

    test('0858 R3: an enabled fleet resolves without a missing entry', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            await writeFleet(project, { enabled: true, members: [{ executor: 'writer' }] });
            const fleet = await svc.resolve(project);
            expect(fleet.enabled).toBe(true);
            expect(fleet.missing).toEqual([]);
        } finally {
            await cleanup();
        }
    });

    // 0857 R5: the resolved model the pane renders. Own fixture (pinned profiles and a
    // role ladder whose only capable-1 rung is `rollout`) so the shared EXECUTORS_YAML
    // ladder winners other tests assert are untouched.
    test('R5: carries the resolved executor profile model, omits it when the profile declares none', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            const svc = makeService(
                parseConfig(`agent:
  executors:
    - name: writer
      agent: claude
      tier: cheap
      model: claude-sonnet-4
      executionCapabilities:
        version: 1
        axes:
          fsWrite:
            state: available
            provenance: native-known
    - name: modelless
      agent: codex
      tier: cheap
      executionCapabilities:
        version: 1
        axes:
          fsWrite:
            state: available
            provenance: native-known
    - name: rollout
      agent: claude
      tier: capable-1
      model: claude-opus-4
`),
                project,
            );
            await writeFleet(project, {
                members: [
                    { executor: 'writer' },
                    { executor: 'modelless' },
                    { role: 'reviewer' },
                    { executor: 'writer', enabled: false },
                ],
            });
            const fleet = await svc.resolve(project);
            // Pinned executor profile's model rides the member.
            expect(fleet.members[0]).toMatchObject({
                instanceId: `${slug}-writer`,
                executor: 'writer',
                model: 'claude-sonnet-4',
            });
            // Omitted, never '' — a profile declaring no model has nothing to render.
            expect(fleet.members[1]?.executor).toBe('modelless');
            expect(fleet.members[1]?.model).toBeUndefined();
            // Role-only members carry the tier-ladder winner's model (`rollout` is the
            // only profile at or above the reviewer role's capable-1 rung here).
            expect(fleet.members[2]).toMatchObject({ executor: 'rollout', model: 'claude-opus-4' });
            // A disabled member is never resolved against executors: no model, and
            // its declared executor name rides through unresolved.
            expect(fleet.members[3]?.model).toBeUndefined();
            expect(fleet.members[3]).toMatchObject({
                enabled: false,
                executor: 'writer',
                writeCapable: false,
                capabilityState: 'unknown',
            });
        } finally {
            await cleanup();
        }
    });

    test('R7: a fully disabled roster resolves with missing naming the fix, ids still derived', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            await writeFleet(project, {
                members: [
                    { role: 'coder', enabled: false },
                    { executor: 'readonly', enabled: false },
                ],
            });
            const fleet = await svc.resolve(project);
            expect(fleet.missing).toEqual(['no-enabled-members']); // Disabled members keep their id (index preservation) but resolve no executor.
            expect(fleet.members[0]).toMatchObject({
                instanceId: `${slug}-coder-1`,
                enabled: false,
                executor: '',
                capabilityState: 'unknown',
            });
            expect(fleet.members[1]).toMatchObject({ instanceId: `${slug}-readonly`, enabled: false });
        } finally {
            await cleanup();
        }
    });
});

// ---------------------------------------------------------------------------
// materialize (R2, R3, R6)
// ---------------------------------------------------------------------------

describe('FleetService session join (0897)', () => {
    test('members carry their ledger session; members without rows omit the field', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            const adapter = await createMigratedDb({ url: ':memory:' });
            await recordMemberSession(adapter, `${slug}-lead`, { mode: 'resume', id: 'sess-42' });
            const ctx: FleetServiceContext = {
                spurConfig: configFor(parseConfig(EXECUTORS_YAML), project),
                reloadAgentConfig: async () => configFor(parseConfig(EXECUTORS_YAML), project),
                roles: ROLES,
                fs: createNodeFileSystem(project),
                registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
                openDb: async () => adapter,
            };
            const svc = new FleetService(ctx);
            await writeFleet(project, {
                members: [
                    { id: 'lead', role: 'coder', executor: 'writer', purpose: 'orchestrator' },
                    { role: 'reviewer', executor: 'readonly' },
                ],
            });
            const fleet = await svc.resolve(project);
            const lead = fleet.members.find((m) => m.instanceId.endsWith('-lead'));
            const reviewer = fleet.members.find((m) => m.instanceId.endsWith('-readonly'));
            expect(lead?.session).toEqual({ mode: 'resume', id: 'sess-42' });
            expect(reviewer?.session).toBeUndefined();
        } finally {
            await cleanup();
        }
    });

    test('a failing ledger read degrades to no session (never blocks the snapshot)', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const ctx: FleetServiceContext = {
                spurConfig: configFor(parseConfig(EXECUTORS_YAML), project),
                reloadAgentConfig: async () => configFor(parseConfig(EXECUTORS_YAML), project),
                roles: ROLES,
                fs: createNodeFileSystem(project),
                registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
                openDb: async () => {
                    throw new Error('db gone');
                },
            };
            const svc = new FleetService(ctx);
            await writeFleet(project, { members: [{ id: 'lead', role: 'coder', executor: 'writer' }] });
            const fleet = await svc.resolve(project);
            expect(fleet.members).toHaveLength(1);
            expect(fleet.members[0]?.session).toBeUndefined();
        } finally {
            await cleanup();
        }
    });
});

describe('FleetService lifecycle join (1080 R3)', () => {
    test('members carry their reported lifecycle state; members without a report omit the field', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            const adapter = await createMigratedDb({ url: ':memory:' });
            await recordLifecycle(adapter, `${slug}-lead`, { state: 'blocked', seq: 4 });
            const svc = new FleetService({
                spurConfig: configFor(parseConfig(EXECUTORS_YAML), project),
                reloadAgentConfig: async () => configFor(parseConfig(EXECUTORS_YAML), project),
                roles: ROLES,
                fs: createNodeFileSystem(project),
                registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
                openDb: async () => adapter,
            });
            await writeFleet(project, {
                members: [
                    { id: 'lead', role: 'coder', executor: 'writer', purpose: 'orchestrator' },
                    { role: 'reviewer', executor: 'readonly' },
                ],
            });
            const fleet = await svc.resolve(project);
            const lead = fleet.members.find((m) => m.instanceId.endsWith('-lead'));
            const reviewer = fleet.members.find((m) => m.instanceId.endsWith('-readonly'));
            expect(lead?.lifecycle).toMatchObject({ state: 'blocked', seq: 4 });
            expect(reviewer?.lifecycle).toBeUndefined();
        } finally {
            await cleanup();
        }
    });
});

describe('FleetService.specs (G72 R2/R3)', () => {
    test('projects one spec per enabled member and writes nothing to .spur/agents/', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            await writeFleet(project, {
                members: [
                    { id: 'lead', role: 'coder', executor: 'writer' },
                    { role: 'reviewer', executor: 'readonly', enabled: false },
                ],
            });
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            const specs = await svc.specs(project);
            expect(specs.map((s) => s.id)).toEqual([`${slug}-lead`]);
            const lead = specs[0];
            expect(lead?.tags).toEqual([`fleet:${slug}`, 'spur:generated', 'fleet:generated']);
            expect(lead?.executor).toBe('writer');
            expect(lead?.type).toBe('claude');
            expect(lead?.workspace).toBe(normalizeProjectPath(project));
            // G72 R2: derivation replaced materialization — the config dir stays empty.
            expect(await loadAgentSpecs(join(project, '.spur', 'agents'))).toEqual([]);
        } finally {
            fleetSections.delete(project);
            await cleanup();
        }
    });

    test('returns [] — never an exception — with no declaration, a disabled fleet, or no enabled member', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            expect(await svc.specs(project)).toEqual([]);
            await writeFleet(project, { enabled: false, members: [{ id: 'lead', executor: 'writer' }] });
            expect(await svc.specs(project)).toEqual([]);
            await writeFleet(project, { members: [{ id: 'lead', executor: 'writer', enabled: false }] });
            expect(await svc.specs(project)).toEqual([]);
        } finally {
            fleetSections.delete(project);
            await cleanup();
        }
    });

    test('keeps the launch-boundary ground-truth guard (R6)', async () => {
        const { project, cleanup } = await makeProject();
        try {
            await writeFleet(project, { members: [{ executor: 'writer' }] });
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            // Test process stays in the repo — NOT the project.
            await expect(svc.assertLaunchGroundTruth(project)).rejects.toThrow(/Ground-truth mismatch/);
            await expect(svc.assertLaunchGroundTruth(project)).rejects.toThrow(
                new RegExp(process.cwd().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
            );
        } finally {
            fleetSections.delete(project);
            await cleanup();
        }
    });

    test('a disabled member with an unresolvable executor never blocks the projection (review P3)', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            await writeFleet(project, {
                members: [
                    { id: 'lead', executor: 'writer' },
                    // Pins an executor that does not exist — but the member is disabled,
                    // so no executor resolution may happen for it.
                    { id: 'ghost', executor: 'nonexistent', enabled: false },
                ],
            });
            const configDir = join(project, '.spur', 'agents');
            await mkdir(configDir, { recursive: true });
            // Stale generated spec from when ghost was enabled: derivation ignores it.
            await seedSpec(configDir, `${slug}-ghost`, [`fleet:${slug}`, 'spur:generated', 'fleet:generated']);
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            expect((await svc.specs(project)).map((s) => s.id)).toEqual([`${slug}-lead`]);
        } finally {
            fleetSections.delete(project);
            await cleanup();
        }
    });

    test('0857: repeated reads keep the same derived instance ids', async () => {
        const { project, cleanup } = await makeProject();
        try {
            // Registry display name == the fleet slug: the derived instance id is what
            // must stay stable, never a second group's namespace.
            const slug = 'shared';
            await new ProjectRegistry(join(project, '.spur', 'registry.json')).upsert({
                name: slug,
                path: project,
            });
            await writeFleet(project, { members: [{ id: 'lead', executor: 'writer' }] });
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            expect((await svc.specs(project)).map((s) => s.id)).toEqual([`${slug}-lead`]);
            expect((await svc.specs(project)).map((s) => s.id)).toEqual([`${slug}-lead`]);
        } finally {
            fleetSections.delete(project);
            await cleanup();
        }
    });
});

describe('mergeAgentSpecs (G72 R2)', () => {
    function disk(id: string, tags: string[] = [], name = id): AgentSpec {
        return { id, name, type: 'claude', workspace: '/w', purpose: 'fixture', tags, config: {} } as AgentSpec;
    }

    test('hand-authored specs survive and declared fleet specs are appended', () => {
        const { specs, shadowed } = mergeAgentSpecs([disk('manual')], [disk('proj-lead', ['fleet:generated'])]);
        expect(specs.map((s) => s.id)).toEqual(['manual', 'proj-lead']);
        expect(shadowed).toEqual([]);
    });

    test('a stale fleet-generated file on disk never shadows the declaration', () => {
        const { specs, shadowed } = mergeAgentSpecs(
            [disk('proj-lead', ['fleet:proj', 'spur:generated', 'fleet:generated'], 'stale-on-disk')],
            [disk('proj-lead', ['fleet:proj', 'spur:generated', 'fleet:generated'], 'declared')],
        );
        expect(specs).toHaveLength(1);
        expect(specs[0]?.name).toBe('declared');
        expect(shadowed).toEqual([]);
    });

    test('the declared fleet spec wins an id clash and is reported as shadowing', () => {
        const { specs, shadowed } = mergeAgentSpecs([disk('proj-lead')], [disk('proj-lead', ['fleet:generated'])]);
        expect(shadowed).toEqual(['proj-lead']);
        expect(specs).toHaveLength(1);
        expect(specs[0]?.tags).toContain('fleet:generated');
    });
});

describe('FleetService load error surfaces (0835 review, 0858 R3)', () => {
    test('a config-read failure is not masqueraded as no-declaration (review P3)', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const svc = new FleetService({
                spurConfig: null,
                reloadAgentConfig: async () => {
                    throw new Error('EACCES: permission denied, open the project config');
                },
                roles: ROLES,
                fs: createNodeFileSystem(project),
                registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
            });
            // 0858: the declaration rides the config, so a failed config read must fail
            // the load — never degrade to an empty fleet that silently skips autostart.
            await expect(svc.load(project)).rejects.toThrow(/EACCES/);
        } finally {
            await cleanup();
        }
    });
});

// ---------------------------------------------------------------------------
// resolveOrchestrator (0836)
// ---------------------------------------------------------------------------

describe('FleetService resolveOrchestrator (0836)', () => {
    /** FleetService whose claim reads hit a dedicated in-memory migrated db (caller-owned handle). */
    async function makeOrchestratorService(project: string): Promise<{ svc: FleetService; db: DbAdapter }> {
        const db = await createMigratedDb({ url: ':memory:' });
        const svc = new FleetService({
            // Claim-state resolution reads role/purpose from the declaration only —
            // no executor config is consulted (the pointer is asserted, not resolved
            // through the tier ladder).
            spurConfig: null,
            // 0858: the declaration lives in the project config, read through this seam.
            reloadAgentConfig: async () => configFor(null, project),
            roles: ROLES,
            fs: createNodeFileSystem(project),
            registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
            openDb: async () => db,
        });
        return { svc, db };
    }

    /** Declaration with one planner member carrying purpose 'orchestrator' (id planner-1), plus extras. */
    async function writeOrchestratorFleet(project: string, members: unknown[], orchestrator: unknown): Promise<void> {
        await writeFleet(project, { members, orchestrator });
    }

    const PLANNER = { id: 'planner-1', role: 'planner', purpose: 'orchestrator' };

    test('no declaration resolves missing, naming what to do (R5)', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const { svc, db } = await makeOrchestratorService(project);
            const binding = await svc.resolveOrchestrator(project);
            expect(binding.state).toBe('missing');
            expect(binding.reason).toBe('no-orchestrator-declared');
            db.close();
        } finally {
            await cleanup();
        }
    });

    test('a declaration without a pointer is missing — an empty fleet resolves cleanly (R5)', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const { svc, db } = await makeOrchestratorService(project);
            await writeFleet(project, { members: [] });

            const binding = await svc.resolveOrchestrator(project);
            expect(binding.state).toBe('missing');
            expect(binding.reason).toBe('no-orchestrator-declared');
            db.close();
        } finally {
            await cleanup();
        }
    });

    test('an unknown pointer is unresolvable — error, never inference', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const { svc, db } = await makeOrchestratorService(project);
            await writeOrchestratorFleet(project, [PLANNER], 'planner-typo');

            const binding = await svc.resolveOrchestrator(project);
            expect(binding.state).toBe('unresolvable');
            expect(binding.reason).toContain('unknown-member:planner-typo');
            expect(binding.reason).toContain('planner-1'); // names the ids that DO exist
            db.close();
        } finally {
            await cleanup();
        }
    });

    test('a disabled member pointer is unresolvable', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const { svc, db } = await makeOrchestratorService(project);
            await writeOrchestratorFleet(project, [{ ...PLANNER, enabled: false }], 'planner-1');

            const binding = await svc.resolveOrchestrator(project);
            expect(binding.state).toBe('unresolvable');
            expect(binding.reason).toBe('member-disabled:planner-1');
            db.close();
        } finally {
            await cleanup();
        }
    });

    test('a non-planner role pointer is unresolvable (no role-vocabulary change, R2)', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const { svc, db } = await makeOrchestratorService(project);
            await writeOrchestratorFleet(
                project,
                [{ id: 'coder-1', role: 'coder', purpose: 'orchestrator' }],
                'coder-1',
            );

            const binding = await svc.resolveOrchestrator(project);
            expect(binding.state).toBe('unresolvable');
            expect(binding.reason).toContain('wrong-role:coder-1');
            db.close();
        } finally {
            await cleanup();
        }
    });

    test('a planner without purpose orchestrator is unresolvable (binding carrier, R2)', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const { svc, db } = await makeOrchestratorService(project);
            await writeOrchestratorFleet(project, [{ id: 'planner-1', role: 'planner' }], 'planner-1');

            const binding = await svc.resolveOrchestrator(project);
            expect(binding.state).toBe('unresolvable');
            expect(binding.reason).toContain('missing-purpose:planner-1');
            db.close();
        } finally {
            await cleanup();
        }
    });

    test('a valid pointer with no live claim is bound-offline — distinct from missing (R4)', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const { svc, db } = await makeOrchestratorService(project);
            await writeOrchestratorFleet(project, [PLANNER], 'planner-1');

            const binding = await svc.resolveOrchestrator(project);
            expect(binding.state).toBe('bound-offline');
            expect(binding.reason).toBe('no-live-claim');
            expect(binding.instanceId).toBe('proj-planner-1');
            db.close();
        } finally {
            await cleanup();
        }
    });

    test('an EXPIRED claim still reads bound-offline, not online (R4)', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const { svc, db } = await makeOrchestratorService(project);
            await writeOrchestratorFleet(project, [PLANNER], 'planner-1');
            const dao = new ProjectClaimDao(db);
            await dao.claim(normalizeProjectPath(project), 'orchestrator', 'proj-planner-1', 0);

            const binding = await svc.resolveOrchestrator(project);
            expect(binding.state).toBe('bound-offline');
            expect(binding.reason).toBe('no-live-claim');
            db.close();
        } finally {
            await cleanup();
        }
    });

    test('a live claim reads bound-online with the claim (R1: exactly one orchestrator)', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const { svc, db } = await makeOrchestratorService(project);
            await writeOrchestratorFleet(project, [PLANNER], 'planner-1');
            const dao = new ProjectClaimDao(db);
            const claimed = await dao.claim(normalizeProjectPath(project), 'orchestrator', 'proj-planner-1', 30_000);
            expect(claimed).not.toBeNull();

            const binding = await svc.resolveOrchestrator(project);
            expect(binding.state).toBe('bound-online');
            expect(binding.instanceId).toBe('proj-planner-1');
            expect(binding.holderId).toBe('proj-planner-1');
            expect(binding.claim?.ownerEpoch).toBe(1);
            expect(binding.claim?.expiresAt).toBeGreaterThan(Date.now());
            db.close();
        } finally {
            await cleanup();
        }
    });

    test('a live claim for a replaced binding does not make the configured orchestrator online', async () => {
        const { project, cleanup } = await makeProject();
        try {
            const { svc, db } = await makeOrchestratorService(project);
            await writeOrchestratorFleet(project, [PLANNER], 'planner-1');
            await new ProjectClaimDao(db).claim(normalizeProjectPath(project), 'orchestrator', 'proj-old', 30_000);
            const binding = await svc.resolveOrchestrator(project);
            expect(binding.state).toBe('bound-offline');
            expect(binding.instanceId).toBe('proj-planner-1');
            expect(binding.reason).toContain('claim-holder-mismatch');
            db.close();
        } finally {
            await cleanup();
        }
    });
});

describe('fleet registration and launch ground truth (G62)', () => {
    test('registration rejects a foreign filesystem root despite matching process cwd', async () => {
        const local = await makeProject();
        const foreign = await makeProject();
        const previous = process.cwd();
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            process.chdir(local.project);
            const team = new FleetService({
                cwd: local.project,
                fs: createNodeFileSystem(foreign.project),
                getDb: async () => db,
            });
            await expect(
                team.createAgentSpec({ id: 'proj-lead', type: 'pi', executor: 'pi', tags: ['fleet:generated'] }),
            ).rejects.toThrow('Ground-truth mismatch');
        } finally {
            process.chdir(previous);
            await db.close();
            await local.cleanup();
            await foreign.cleanup();
        }
    });

    test('the backing database must belong to the actual project storage root', async () => {
        const local = await makeProject();
        const foreign = await makeProject();
        const previous = process.cwd();
        const db = await createMigratedDb({ url: join(foreign.project, '.spur', 'spur.db') });
        try {
            process.chdir(local.project);
            const service = new FleetService({ fs: createNodeFileSystem(local.project), openDb: async () => db });
            await expect(service.assertLaunchGroundTruth(local.project)).rejects.toThrow('database root');
        } finally {
            process.chdir(previous);
            await db.close();
            await local.cleanup();
            await foreign.cleanup();
        }
    });

    test('a symlink to the project is accepted, but a storage symlink to another project is rejected', async () => {
        const local = await makeProject();
        const foreign = await makeProject();
        const previous = process.cwd();
        const alias = `${local.project}-alias`;
        try {
            await symlink(local.project, alias);
            process.chdir(alias);
            await expect(
                new FleetService({ fs: createNodeFileSystem(alias) }).assertLaunchGroundTruth(alias),
            ).resolves.toBeUndefined();
            await rm(join(local.project, '.spur'), { recursive: true });
            await symlink(join(foreign.project, '.spur'), join(local.project, '.spur'));
            await expect(
                new FleetService({ fs: createNodeFileSystem(alias) }).assertLaunchGroundTruth(alias),
            ).rejects.toThrow('Ground-truth mismatch');
        } finally {
            process.chdir(previous);
            await local.cleanup();
            await foreign.cleanup();
        }
    });
});

describe('G71 R4 — the legacy id rename guard is retired (ADR-126 A4, task 1389)', () => {
    function serviceWithDb(project: string, db: DbAdapter): FleetService {
        return new FleetService({
            spurConfig: configFor(parseConfig(EXECUTORS_YAML), project),
            reloadAgentConfig: async () => configFor(parseConfig(EXECUTORS_YAML), project),
            roles: ROLES,
            fs: createNodeFileSystem(project),
            registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
            openDb: async () => db,
        });
    }

    test('a member whose pre-1075 id has ledger rows now resolves to the role-first id, without failing', async () => {
        // 1389's preflight found no project whose changed legacy id carried history, so the guard
        // was retired. Rows under the OLD address are no longer a refusal reason — the member is
        // simply addressed by its current id.
        const { project, slug, cleanup } = await makeProject();
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            await recordMemberSession(db, `${slug}-writer`, { mode: 'resume', id: 'sess-1' });
            await writeFleet(project, { members: [{ role: 'coder', executor: 'writer' }] });
            const fleet = await serviceWithDb(project, db).resolve(project);
            expect(fleet.members[0]?.instanceId).toBe(`${slug}-coder-1`);
        } finally {
            await cleanup();
            await db.close();
        }
    });

    test('G83 1552 (F2): autoSynthesizeFromDoctor synthesizes local members from healthy enabled executors when members is empty', async () => {
        const { project, slug, cleanup } = await makeProject();
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            await writeFleet(project, { enabled: true, autoSynthesizeFromDoctor: true, members: [] });
            const svc = new FleetService({
                cwd: project,
                spurConfig: configFor(parseConfig(EXECUTORS_YAML), project),
                roles: ROLES,
                fs: createNodeFileSystem(project),
                registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
                openDb: async () => db,
                healthyExecutors: async () => ['writer'],
            });
            const fleet = await svc.resolve(project);
            expect(fleet.members).toHaveLength(1);
            expect(fleet.members[0]?.instanceId).toBe(`${slug}-writer`);
            expect(fleet.members[0]?.executor).toBe('writer');
            expect(fleet.members[0]?.role).toBe('coder');
        } finally {
            await cleanup();
            await db.close();
        }
    });

    test('a doctor refresh failure is visible on the resolved fleet with an actionable diagnosis', async () => {
        const { project, cleanup } = await makeProject();
        try {
            await writeFleet(project, { enabled: true, autoSynthesizeFromDoctor: true, members: [] });
            const svc = new FleetService({
                cwd: project,
                spurConfig: configFor(parseConfig(EXECUTORS_YAML), project),
                roles: ROLES,
                fs: createNodeFileSystem(project),
                healthyExecutors: async () => {
                    throw new Error('doctor binary missing: codex');
                },
            });
            const fleet = await svc.resolve(project);
            expect(fleet.members).toEqual([]);
            expect(fleet.diagnostics?.join(' ')).toContain('doctor refresh failed');
            expect(fleet.diagnostics?.join(' ')).toContain('doctor binary missing: codex');
        } finally {
            await cleanup();
        }
    });
});

// 1555 R2 (F2): the review found synthesis reaching `resolve` only — `memberAddresses` and the
// generated specs still projected the EMPTY declaration, so an advertised automatic roster had no
// servable addresses and no startable specs. All three read paths now share one effective roster.
describe('1555 R2: one effective roster across resolution, addresses and specs (F2)', () => {
    test('resolution, served addresses and generated specs agree on the synthesized roster', async () => {
        const { project, slug, cleanup } = await makeProject();
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            await writeFleet(project, { enabled: true, autoSynthesizeFromDoctor: true, members: [] });
            const svc = new FleetService({
                cwd: project,
                spurConfig: configFor(parseConfig(EXECUTORS_YAML), project),
                roles: ROLES,
                fs: createNodeFileSystem(project),
                registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
                openDb: async () => db,
                healthyExecutors: async () => ['writer', 'enforced-writer'],
            });
            const resolved = await svc.resolve(project);
            const addresses = await svc.memberAddresses(project);
            const specs = await svc.specs(project);
            const resolvedIds = resolved.members.map((member) => member.instanceId).sort();
            expect(resolvedIds).toEqual([`${slug}-enforced-writer`, `${slug}-writer`].sort());
            expect(addresses.map((row) => row.instanceId).sort()).toEqual(resolvedIds);
            expect(specs.map((spec) => spec.id).sort()).toEqual(resolvedIds);
        } finally {
            await cleanup();
            await db.close();
        }
    });

    test('an unhealthy enabled executor is never synthesized; explicit members are untouched', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            await writeFleet(project, { enabled: true, autoSynthesizeFromDoctor: true, members: [] });
            const svc = new FleetService({
                cwd: project,
                spurConfig: configFor(parseConfig(EXECUTORS_YAML), project),
                roles: ROLES,
                fs: createNodeFileSystem(project),
                registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
                healthyExecutors: async () => ['writer'],
            });
            expect((await svc.resolve(project)).members.map((member) => member.executor)).toEqual(['writer']);
            expect((await svc.memberAddresses(project)).map((row) => row.executor)).toEqual(['writer']);

            // An explicit roster ignores liveness entirely: the operator declared it.
            await writeFleet(project, {
                enabled: true,
                autoSynthesizeFromDoctor: true,
                members: [{ role: 'coder', executor: 'enforced-writer' }],
            });
            const explicit = new FleetService({
                cwd: project,
                spurConfig: configFor(parseConfig(EXECUTORS_YAML), project),
                roles: ROLES,
                fs: createNodeFileSystem(project),
                registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
                healthyExecutors: async () => [],
            });
            expect((await explicit.resolve(project)).members[0]?.instanceId).toBe(`${slug}-coder-1`);
            expect((await explicit.memberAddresses(project)).map((row) => row.executor)).toEqual(['enforced-writer']);
        } finally {
            await cleanup();
        }
    });
});

// G84 1581 R2: a member's `accepts` allowlist is declared config, so every read path that serves
// or resolves the member must carry it — and an entry that can never match is a load error.
describe('1581 R2: member accepts allowlist', () => {
    test('addresses and resolution carry the declared accepts', async () => {
        const { project, cleanup } = await makeProject();
        try {
            await writeFleet(project, {
                enabled: true,
                members: [{ role: 'coder', executor: 'writer', accepts: ['task.*'] }],
            });
            const svc = new FleetService({
                cwd: project,
                spurConfig: configFor(parseConfig(EXECUTORS_YAML), project),
                roles: ROLES,
                fs: createNodeFileSystem(project),
                registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
            });
            expect((await svc.memberAddresses(project))[0]?.accepts).toEqual(['task.*']);
            expect((await svc.resolve(project)).members[0]?.accepts).toEqual(['task.*']);
        } finally {
            await cleanup();
        }
    });

    test('an accepts glob that matches no registered row fails load naming the glob', async () => {
        const { project, cleanup } = await makeProject();
        try {
            await writeFleet(project, {
                enabled: true,
                members: [{ role: 'coder', executor: 'writer', accepts: ['nope.*'] }],
            });
            const svc = new FleetService({
                cwd: project,
                spurConfig: configFor(parseConfig(EXECUTORS_YAML), project),
                roles: ROLES,
                fs: createNodeFileSystem(project),
                registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
            });
            await expect(svc.memberAddresses(project)).rejects.toThrow(/nope\.\*/);
        } finally {
            await cleanup();
        }
    });
});

describe('a2aEnv preservation on enabled remote members', () => {
    test('resolve preserves a2aEnv alongside resolved a2a for enabled A2A peers', async () => {
        const { project, slug, cleanup } = await makeProject();
        const varName = 'SPUR_TEST_FLEET_MACMINI_A2A_URL';
        const prev = getEnvVar(varName);
        setEnvVar(varName, 'http://mac.lan:3070/spur/a2a/members/spur-coder-1');
        try {
            await writeFleet(project, {
                enabled: true,
                members: [
                    {
                        id: 'macmini-coder',
                        a2aEnv: varName,
                        authEnv: 'SPUR_A2A_TOKEN',
                    },
                ],
            });
            const svc = makeService(parseConfig(EXECUTORS_YAML), project);
            const fleet = await svc.resolve(project);
            expect(fleet.members).toEqual([
                {
                    instanceId: `${slug}-macmini-coder`,
                    localId: 'macmini-coder',
                    executor: '',
                    a2a: 'http://mac.lan:3070/spur/a2a/members/spur-coder-1',
                    a2aEnv: varName,
                    authEnv: 'SPUR_A2A_TOKEN',
                    enabled: true,
                    writeCapable: false,
                    capabilityState: 'unavailable',
                },
            ]);
        } finally {
            if (prev === undefined) removeEnvVar(varName);
            else setEnvVar(varName, prev);
            await cleanup();
        }
    });
});

// ---------------------------------------------------------------------------
// G95 1748 — managed fleet reconciliation (R1, R2)
// ---------------------------------------------------------------------------

describe('G95 1748 — managed fleet reconciliation (R1, R2)', () => {
    const BASE_CONFIG = `agent:
  executors:
    - name: writer
      agent: claude
  fleet:
    enabled: true
    members:
      # operator-owned reviewer
      - role: reviewer
        executor: writer
`;

    const CHIEFS: ManagedFleetMemberDesired[] = [
        { id: 'chief-a', logicalBotId: 'chief', role: 'coder', executor: 'writer' },
        { id: 'chief-b', logicalBotId: 'chief', role: 'coder', executor: 'writer' },
    ];
    const OPS: ManagedFleetMemberDesired = { id: 'ops', logicalBotId: 'ops', remote: 'pull' };

    async function writeConfig(project: string, content: string): Promise<void> {
        await writeFile(join(project, '.spur', 'config.yaml'), content, 'utf8');
    }

    async function readConfig(project: string): Promise<string> {
        return await readFile(join(project, '.spur', 'config.yaml'), 'utf8');
    }

    function managedService(project: string, db?: DbAdapter): FleetService {
        const ctx: FleetServiceContext = {
            reloadAgentConfig: async () => {
                try {
                    return spurConfigSchema.parse(yamlParse(await readConfig(project)));
                } catch {
                    return null;
                }
            },
            roles: ROLES,
            fs: createNodeFileSystem(project),
            registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
            ...(db === undefined ? {} : { getDb: async () => db }),
        };
        return new FleetService(ctx);
    }

    test('R1: reconciles a mixed roster twice with no second diff and keeps unmanaged ids', async () => {
        const { project, slug, cleanup } = await makeProject();
        try {
            await writeConfig(project, BASE_CONFIG);
            const svc = managedService(project);
            const before = await svc.memberAddresses(project);
            expect(before.map((member) => member.instanceId)).toEqual([`${slug}-reviewer-1`]);

            const firstPlan = await svc.planManagedFleet(project, { sourceOwner: 'botworkspace', desired: CHIEFS });
            expect(firstPlan.entries.map((entry) => [entry.id, entry.decision])).toEqual([
                ['chief-a', 'create'],
                ['chief-b', 'create'],
            ]);
            expect(firstPlan.hasChanges).toBe(true);

            const first = await svc.applyManagedFleet(project, {
                sourceOwner: 'botworkspace',
                expectedRevision: firstPlan.revision,
                desired: CHIEFS,
            });
            expect(first.written).toBe(true);
            const written = await readConfig(project);
            expect(written).toContain('# operator-owned reviewer');
            expect(written).toContain('      - role: reviewer\n        executor: writer\n');

            const secondPlan = await svc.planManagedFleet(project, {
                sourceOwner: 'botworkspace',
                expectedRevision: first.revision,
                desired: CHIEFS,
            });
            expect(secondPlan.entries.every((entry) => entry.decision === 'unchanged')).toBe(true);
            expect(secondPlan.hasChanges).toBe(false);

            const second = await svc.applyManagedFleet(project, {
                sourceOwner: 'botworkspace',
                expectedRevision: first.revision,
                desired: CHIEFS,
            });
            expect(second.written).toBe(false);
            expect(await readConfig(project)).toBe(written);

            const after = await svc.memberAddresses(project);
            expect(after.map((member) => member.instanceId)).toEqual([
                `${slug}-reviewer-1`,
                `${slug}-chief-a`,
                `${slug}-chief-b`,
            ]);
        } finally {
            await cleanup();
        }
    });

    test('R2: rejects a stale retirement plan, then drains the removed member and keeps its attempt', async () => {
        const { project, slug, cleanup } = await makeProject();
        const db = await createMigratedDb({ url: ':memory:' });
        try {
            await writeConfig(project, BASE_CONFIG);
            const svc = managedService(project, db);
            const desired = [...CHIEFS, OPS];
            const initial = await svc.planManagedFleet(project, { sourceOwner: 'botworkspace', desired });
            const applied = await svc.applyManagedFleet(project, {
                sourceOwner: 'botworkspace',
                expectedRevision: initial.revision,
                desired,
            });

            // An unrelated edit advances the config revision.
            await writeConfig(project, `${await readConfig(project)}# external note\n`);
            const omitOps = CHIEFS;
            await expect(
                svc.applyManagedFleet(project, {
                    sourceOwner: 'botworkspace',
                    expectedRevision: applied.revision,
                    desired: omitOps,
                }),
            ).rejects.toMatchObject({ code: 'STALE_REVISION' });
            expect(await readConfig(project)).not.toContain('draining');

            // A fresh removal request drains the member (still declared).
            const freshPlan = await svc.planManagedFleet(project, { sourceOwner: 'botworkspace', desired: omitOps });
            expect(freshPlan.entries.find((entry) => entry.id === 'ops')?.decision).toBe('drain');
            const drained = await svc.applyManagedFleet(project, {
                sourceOwner: 'botworkspace',
                expectedRevision: freshPlan.revision,
                desired: omitOps,
            });
            expect(drained.written).toBe(true);
            const drainedConfig = await readConfig(project);
            expect(drainedConfig).toContain('id: ops');
            expect(drainedConfig).toContain('draining: true');

            // The active attempt row survives the drain; the member stays resolvable but ineligible.
            const now = Date.now();
            const dao = new WorkerPullClaimDao(db);
            await dao.put({
                projectPath: normalizeProjectPath(project),
                taskId: 'task-1',
                memberId: `${slug}-ops`,
                ownerCallerId: 'pull-worker',
                attemptToken: 'token',
                attempts: 1,
                state: 'active',
                outcome: null,
                artifactsJson: null,
                messageJson: '{}',
                expiresAt: now + 60_000,
                createdAt: now,
                updatedAt: now,
            });
            const fleet = await svc.resolve(project);
            expect(fleet.members.find((member) => member.instanceId === `${slug}-ops`)?.draining).toBe(true);
            expect(await svc.memberClaimEligible(project, `${slug}-ops`)).toBe(false);
            expect(await svc.memberClaimEligible(project, `${slug}-chief-a`)).toBe(true);

            // Retirement is refused while the claim is active ...
            await expect(
                svc.retireManagedMember(project, {
                    sourceOwner: 'botworkspace',
                    expectedRevision: drained.revision,
                    id: 'ops',
                }),
            ).rejects.toMatchObject({ code: 'MEMBER_ACTIVE' });

            // ... and allowed once it has settled.
            const claimedRow = await dao.getByTask(normalizeProjectPath(project), 'task-1');
            if (claimedRow === undefined) throw new Error('claim row missing');
            await dao.put({ ...claimedRow, state: 'completed', outcome: 'completed' });
            const retired = await svc.retireManagedMember(project, {
                sourceOwner: 'botworkspace',
                expectedRevision: drained.revision,
                id: 'ops',
            });
            expect(retired.written).toBe(true);
            const finalConfig = await readConfig(project);
            expect(finalConfig).not.toContain('id: ops');
            expect(finalConfig).toContain('id: chief-a');
            expect(finalConfig).toContain('# operator-owned reviewer');
            expect(finalConfig).toContain('# external note');
        } finally {
            await db.close?.();
            await cleanup();
        }
    });

    test('rejects duplicate ids, ownership conflicts and invalid transports without writing', async () => {
        const { project, cleanup } = await makeProject();
        try {
            await writeConfig(project, BASE_CONFIG);
            const svc = managedService(project);
            const base = await svc.planManagedFleet(project, { sourceOwner: 'botworkspace', desired: CHIEFS });
            await expect(
                svc.planManagedFleet(project, { sourceOwner: 'botworkspace', desired: [...CHIEFS, ...CHIEFS] }),
            ).rejects.toMatchObject({ code: 'DUPLICATE_ID' });
            await expect(
                svc.planManagedFleet(project, {
                    sourceOwner: 'botworkspace',
                    desired: [{ id: 'bad', logicalBotId: 'bad', remote: 'pull', executor: 'writer' }],
                }),
            ).rejects.toMatchObject({ code: 'INVALID_TRANSPORT' });
            const conflict = await svc.planManagedFleet(project, {
                sourceOwner: 'botworkspace',
                desired: [{ id: 'reviewer-1', logicalBotId: 'reviewer', role: 'coder', executor: 'writer' }],
            });
            expect(conflict.entries[0]).toMatchObject({ id: 'reviewer-1', decision: 'conflict' });
            await expect(
                svc.applyManagedFleet(project, {
                    sourceOwner: 'botworkspace',
                    expectedRevision: base.revision,
                    desired: [{ id: 'reviewer-1', logicalBotId: 'reviewer', role: 'coder', executor: 'writer' }],
                }),
            ).rejects.toMatchObject({ code: 'OWNERSHIP_CONFLICT' });
            expect(await readConfig(project)).toBe(BASE_CONFIG);
        } finally {
            await cleanup();
        }
    });
});

// ---------------------------------------------------------------------------
// G95 1754 — deterministic managed logical-target ranking (R1)
// ---------------------------------------------------------------------------

describe('G95 1754 — resolveManagedTarget ranking', () => {
    const CONFIG = `agent:
  fleet:
    enabled: true
    members:
      - id: chief-a
        remote: pull
        managed: { sourceOwner: src, logicalBotId: chief, policyRef: p1 }
      - id: chief-b
        remote: pull
        managed: { sourceOwner: src, logicalBotId: chief, policyRef: p1 }
      - id: chief-c
        remote: pull
        managed: { sourceOwner: src, logicalBotId: chief, policyRef: p1 }
    policies:
      p1:
        callers: [caller-1]
        destinations: ['*']
        intents: [request]
        maxDepth: 1
`;

    test('pull-only rosters resolve without local agent specs or executors', async () => {
        const { svc, project, cleanup } = await harness([]);
        try {
            expect(await svc.specs(project)).toEqual([]);
            expect(await svc.memberAddresses(project)).toHaveLength(3);
        } finally {
            await cleanup();
        }
    });

    async function harness(observations: Array<Record<string, unknown>>) {
        const { project, slug, cleanup } = await makeProject();
        await writeFile(join(project, '.spur', 'config.yaml'), CONFIG, 'utf8');
        const db = await createMigratedDb({ url: ':memory:' });
        const svc = new FleetService({
            reloadAgentConfig: async () =>
                spurConfigSchema.parse(yamlParse(await readFile(join(project, '.spur', 'config.yaml'), 'utf8'))),
            fs: createNodeFileSystem(project),
            registry: new ProjectRegistry(join(project, '.spur', 'registry.json')),
            openDb: async () => db,
            capacityObservations: async () => observations as never,
        });
        return {
            project,
            slug,
            db,
            svc,
            setObservations: (next: Array<Record<string, unknown>>) => {
                observations.length = 0;
                observations.push(...next);
            },
            cleanup: async () => {
                await db.close?.();
                await cleanup();
            },
        };
    }

    const fresh = (member: string, slots: number, extra: Record<string, unknown> = {}) => ({
        member,
        observedAt: Date.now() - 1_000,
        validUntil: Date.now() + 60_000,
        availableSlots: slots,
        ...extra,
    });

    test('equal fresh capacity breaks by instanceId regardless of roster order; workspace and slots rank', async () => {
        const observations: Array<Record<string, unknown>> = [];
        const h = await harness(observations);
        try {
            const a = `${h.slug}-chief-a`;
            const b = `${h.slug}-chief-b`;
            const c = `${h.slug}-chief-c`;
            h.setObservations([
                fresh(a, 2, { workspace: 'ws-1' }),
                fresh(b, 2, { workspace: 'ws-2' }),
                fresh(c, 2, { workspace: 'ws-1' }),
            ]);
            const decision = await h.svc.resolveManagedTarget(h.project, {
                logicalTarget: 'chief',
                messageId: 'm-rank-1',
                callerId: 'caller-1',
            });
            // Ascending instanceId wins equal capacity and equal workspace preference.
            expect(decision.selected).toBe(a);
            expect(decision.reason).toBe('selected:fresh');
            expect(decision.availableSlots).toBe(2);
            expect(decision.replayed).toBe(false);

            // Descending available slots outranks instanceId.
            h.setObservations([fresh(a, 1), fresh(b, 3), fresh(c, 2)]);
            const bySlots = await h.svc.resolveManagedTarget(h.project, {
                logicalTarget: 'chief',
                messageId: 'm-rank-2',
                callerId: 'caller-1',
            });
            expect(bySlots.selected).toBe(b);

            // Workspace match outranks instanceId when slots tie.
            h.setObservations([fresh(a, 2, { workspace: 'ws-1' }), fresh(b, 2, { workspace: 'ws-2' })]);
            const byWorkspace = await h.svc.resolveManagedTarget(h.project, {
                logicalTarget: 'chief',
                messageId: 'm-rank-3',
                callerId: 'caller-1',
                intendedWorkspace: 'ws-2',
            });
            expect(byWorkspace.selected).toBe(b);
            expect(byWorkspace.candidates.find((entry) => entry.member === b)?.workspaceMatch).toBe(true);
        } finally {
            await h.cleanup();
        }
    });

    test('fresh before unknown; stale/future boundary; unknown-only keeps usage unknown (never zero)', async () => {
        const observations: Array<Record<string, unknown>> = [];
        const h = await harness(observations);
        try {
            const a = `${h.slug}-chief-a`;
            const b = `${h.slug}-chief-b`;
            const c = `${h.slug}-chief-c`;
            const now = Date.now();
            // b stale (validUntil <= now), c future observedAt → both unknown; a fresh wins.
            h.setObservations([
                { member: a, observedAt: now - 1_000, validUntil: now + 60_000, availableSlots: 1 },
                { member: b, observedAt: now - 10_000, validUntil: now - 1, availableSlots: 5 },
                { member: c, observedAt: now + 60_000, validUntil: now + 120_000, availableSlots: 9 },
            ]);
            const freshFirst = await h.svc.resolveManagedTarget(h.project, {
                logicalTarget: 'chief',
                messageId: 'm-unk-1',
                callerId: 'caller-1',
            });
            expect(freshFirst.selected).toBe(a);
            expect(freshFirst.candidates.find((entry) => entry.member === b)).toMatchObject({
                freshness: 'unknown',
                unknownReason: 'stale',
                availableSlots: null,
            });
            expect(freshFirst.candidates.find((entry) => entry.member === c)).toMatchObject({
                freshness: 'unknown',
                unknownReason: 'future',
                availableSlots: null,
            });

            // Unknown-only fallback: selected, usage reported unknown with a reason and observation age.
            h.setObservations([
                { member: a, observedAt: now - 10_000, validUntil: now - 1, availableSlots: 4 },
                { member: b, observedAt: now - 10_000, validUntil: now - 1, availableSlots: 7 },
                { member: c, observedAt: now - 10_000, validUntil: now - 1, availableSlots: 1 },
            ]);
            const unknownOnly = await h.svc.resolveManagedTarget(h.project, {
                logicalTarget: 'chief',
                messageId: 'm-unk-2',
                callerId: 'caller-1',
            });
            expect(unknownOnly.selected).toBe(a);
            expect(unknownOnly.reason).toBe('selected:unknown-capacity:stale');
            expect(unknownOnly.availableSlots).toBeNull();
            expect(unknownOnly.unknownReason).toBe('stale');
            expect(unknownOnly.observationAt).toBe(now - 10_000);
            expect(unknownOnly.ageMs).toBeGreaterThanOrEqual(9_000);
        } finally {
            await h.cleanup();
        }
    });

    test('pinned busy/denied member is rejected without fallback; replay after inversion keeps the recorded winner', async () => {
        const observations: Array<Record<string, unknown>> = [];
        const h = await harness(observations);
        try {
            const a = `${h.slug}-chief-a`;
            const b = `${h.slug}-chief-b`;
            h.setObservations([fresh(a, 3), fresh(b, 3)]);
            const winner = await h.svc.resolveManagedTarget(h.project, {
                logicalTarget: 'chief',
                messageId: 'm-replay-1',
                callerId: 'caller-1',
            });
            expect(winner.selected).toBe(a);

            // Capacity inverts, but the duplicate message id returns the recorded decision unchanged.
            h.setObservations([fresh(a, 0), fresh(b, 9)]);
            const replay = await h.svc.resolveManagedTarget(h.project, {
                logicalTarget: 'chief',
                messageId: 'm-replay-1',
                callerId: 'caller-1',
            });
            expect(replay.selected).toBe(a);
            expect(replay.replayed).toBe(true);
            const duplicate = { logicalTarget: 'chief', messageId: 'm-replay-1', callerId: 'caller-1' };
            for (const request of [
                { ...duplicate, callerId: 'caller-other' },
                { ...duplicate, pinnedMember: b },
                { ...duplicate, logicalTarget: 'unrelated', pinnedMember: b },
            ]) {
                const denied = await h.svc.resolveManagedTarget(h.project, request);
                expect(denied).toMatchObject({ selected: null, candidates: [], observationAt: null });
            }
            await writeFile(
                join(h.project, '.spur', 'config.yaml'),
                CONFIG.replace("destinations: ['*']", `destinations: [${a}]`),
            );
            const restricted = await h.svc.resolveManagedTarget(h.project, duplicate);
            expect(restricted.candidates.map((entry) => entry.member)).toEqual([a]);
            await writeFile(join(h.project, '.spur', 'config.yaml'), CONFIG);

            // A busy pin is rejected (no fallback to an idle member).
            const now = Date.now();
            await new WorkerPullClaimDao(h.db).put({
                projectPath: normalizeProjectPath(h.project),
                taskId: 'task-busy',
                memberId: b,
                ownerCallerId: 'worker',
                attemptToken: 't',
                attempts: 1,
                state: 'active',
                outcome: null,
                expiresAt: now + 60_000,
                artifactsJson: null,
                messageJson: '{}',
                createdAt: now,
                updatedAt: now,
            });
            const busyPin = await h.svc.resolveManagedTarget(h.project, {
                logicalTarget: 'chief',
                messageId: 'm-pin-1',
                callerId: 'caller-1',
                pinnedMember: b,
            });
            expect(busyPin.selected).toBeNull();
            expect(busyPin.reason).toBe('pinned-busy');

            // A denied caller gets a destination-denied pin, never a hidden candidate.
            const denied = await h.svc.resolveManagedTarget(h.project, {
                logicalTarget: 'chief',
                messageId: 'm-pin-2',
                callerId: 'caller-other',
                pinnedMember: a,
            });
            expect(denied.selected).toBeNull();
            expect(denied.reason).toBe('destination-denied');

            // An actively claimed member is excluded from the group ranking too.
            h.setObservations([fresh(a, 1), fresh(b, 9)]);
            const afterBusy = await h.svc.resolveManagedTarget(h.project, {
                logicalTarget: 'chief',
                messageId: 'm-busy-group',
                callerId: 'caller-1',
            });
            expect(afterBusy.selected).toBe(a);
        } finally {
            await h.cleanup();
        }
    });
});
