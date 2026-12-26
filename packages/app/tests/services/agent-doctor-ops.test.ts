import { describe, expect, mock, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DoctorRunner } from '@gobing-ai/ts-ai-runner';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { AgentDoctorOps, parseAgyModels } from '../../src/services/agent-doctor-ops';
import { AgentResolver } from '../../src/services/agent-resolver';
import type { AgentRoleDefinition, AgentRunDeps, AgentServiceContext } from '../../src/services/agent-service';

// AgentDoctorOps holds `spur agent doctor`. agent-service.test.ts covers the report rendering in
// depth; these tests pin the collaborator's own routing: disabled-only rosters never probe, a
// role selector is elected through the shared AgentResolver, and the roles-fallback notice.

const ROLES = new Map<string, AgentRoleDefinition>([['coder', { tier: 'standard', stages: ['implement'] }]]);

function row(agent: string) {
    return {
        agent,
        installed: true,
        version: '1.0.0',
        authenticated: 'authenticated',
        usable: true,
        tier: 1,
        channels: [],
        error: null,
    };
}

function harness(ctxOverrides: Partial<AgentServiceContext> = {}) {
    const lines: string[] = [];
    const errors: string[] = [];
    const ctx: AgentServiceContext = {
        cwd: process.cwd(),
        env: {},
        output: { write: (m: string) => lines.push(m), error: (m: string) => errors.push(m) },
        ...ctxOverrides,
    };
    const resolver = new AgentResolver(ctx);
    return { ops: new AgentDoctorOps(ctx, resolver), resolver, lines, errors };
}

function doctorDeps(names: string[]): { deps: AgentRunDeps; runAll: ReturnType<typeof mock> } {
    const runAll = mock(async () => names.map(row));
    const doctorRunner = { runAll, runOne: mock(async (a: string) => row(a)) } as unknown as DoctorRunner;
    return { deps: { doctorRunner }, runAll };
}

describe('AgentDoctorOps.doctor', () => {
    test('a roster whose executors are all disabled probes nothing and still reports them', async () => {
        const { ops, lines } = harness({
            agentConfig: { executors: [{ name: 'off', agent: 'omp', disabled: true }] },
        });
        const { deps, runAll } = doctorDeps([]);
        expect(await ops.doctor({ json: true }, deps)).toBe(0);
        expect(runAll).not.toHaveBeenCalled();
        expect(lines.join('\n')).toContain('off');
    });

    test('a role selector elects its executor through AgentResolver.resolveRole', async () => {
        const { ops, resolver, lines } = harness({
            roles: ROLES,
            agentConfig: { executors: [{ name: 'c1', agent: 'omp', tier: 'standard', disabled: false }] },
        });
        const resolveRole = mock(resolver.resolveRole.bind(resolver));
        (resolver as unknown as { resolveRole: typeof resolveRole }).resolveRole = resolveRole;
        const { deps } = doctorDeps(['c1']);
        expect(await ops.doctor({ json: true, agent: 'coder' }, deps)).toBe(0);
        expect(resolveRole.mock.calls[0]?.[0]).toBe('coder');
        const parsed = JSON.parse(lines.join('')) as { agents?: Array<{ agent: string; elected?: string[] }> };
        const agents = parsed.agents ?? (parsed as unknown as { data: { agents: typeof parsed.agents } }).data.agents;
        expect(agents?.[0]?.agent).toBe('c1');
        expect(agents?.[0]?.elected).toEqual(['coder']);
    });

    test('the built-in roles fallback is announced on the text surface only', async () => {
        const text = harness({ rolesSource: 'fallback' });
        await text.ops.doctor({ json: false }, doctorDeps(['claude']).deps);
        expect(text.errors.some((e) => e.includes('DEFAULT_AGENT_ROLES fallback'))).toBe(true);
        const json = harness({ rolesSource: 'fallback' });
        await json.ops.doctor({ json: true }, doctorDeps(['claude']).deps);
        expect(json.errors.some((e) => e.includes('DEFAULT_AGENT_ROLES fallback'))).toBe(false);
    });
});

describe('1419 unmeasured executors (AC3)', () => {
    test('the footer intersects the persisted list with executors enabled NOW', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-doctor-usage-'));
        try {
            const snapshot = join(dir, 'agent-usage.json');
            writeFileSync(
                snapshot,
                JSON.stringify({
                    captured_at: '2026-10-14T00:00:00Z',
                    source: 'codexbar',
                    providers: [],
                    unreported_executors: ['live', 'retired'],
                }),
            );
            const { ops, lines } = harness({
                cwd: dir,
                agentConfig: {
                    executors: [
                        { name: 'live', agent: 'pi', disabled: false },
                        { name: 'retired', agent: 'pi', disabled: true },
                    ],
                },
            });
            const { deps } = doctorDeps(['live']);
            await ops.doctor(
                { json: false, usageSnapshotPath: snapshot },
                { ...deps, fileSystem: createNodeFileSystem(dir), now: () => Date.parse('2026-10-14T00:00:00Z') },
            );
            const footer = lines.join('\n');
            expect(footer).toContain('; unmeasured: live');
            // `retired` is disabled now, so it is not outstanding work.
            expect(footer).not.toContain('retired,');
            expect(footer).not.toContain('unmeasured: retired');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('--json carries the same intersected list, and an absent field adds nothing', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-doctor-usage-'));
        try {
            const snapshot = join(dir, 'agent-usage.json');
            writeFileSync(
                snapshot,
                JSON.stringify({ captured_at: '2026-10-14T00:00:00Z', source: 'codexbar', providers: [] }),
            );
            const { ops, lines } = harness({
                cwd: dir,
                agentConfig: { executors: [{ name: 'live', agent: 'pi', disabled: false }] },
            });
            const { deps } = doctorDeps(['live']);
            await ops.doctor(
                { json: true, usageSnapshotPath: snapshot },
                { ...deps, fileSystem: createNodeFileSystem(dir), now: () => Date.parse('2026-10-14T00:00:00Z') },
            );
            const parsed = JSON.parse(lines.find((line) => line.includes('"agents"')) ?? '');
            expect(parsed.usage.unreportedExecutors).toEqual([]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('configured agy model missing from the agy catalog (1724 R1)', () => {
    const executors = [
        { name: 'agy-gone', agent: 'agy', model: 'gemini-gone', tier: 'standard' as const, disabled: false },
        { name: 'agy-live', agent: 'antigravity', model: 'gemini-live', tier: 'standard' as const, disabled: false },
        { name: 'omp-any', agent: 'omp', model: 'not-an-agy-model', tier: 'standard' as const, disabled: false },
    ];
    const names = executors.map((e) => e.name);
    interface Row {
        agent: string;
        usable: boolean;
        error: string | null;
    }
    const agentsOf = (lines: string[]): Row[] => {
        const parsed = JSON.parse(lines.join('')) as { agents?: Row[]; data?: { agents: Row[] } };
        return parsed.agents ?? parsed.data?.agents ?? [];
    };

    test('only the executor whose model is not listed is unusable, and the error names the model', async () => {
        const { ops, lines } = harness({ agentConfig: { executors } });
        const listAgyModels = mock(async () => new Set(['gemini-live']));
        await ops.doctor({ json: true }, { ...doctorDeps(names).deps, listAgyModels });
        const rows = agentsOf(lines);
        expect(rows.map((r) => [r.agent, r.usable])).toEqual([
            ['agy-gone', false],
            ['agy-live', true],
            ['omp-any', true],
        ]);
        expect(rows[0]?.error).toContain('gemini-gone');
        expect(listAgyModels).toHaveBeenCalledTimes(1);
    });

    test('a targeted check reports the same verdict', async () => {
        const { ops, lines } = harness({ agentConfig: { executors } });
        const listAgyModels = async () => new Set(['gemini-live']);
        await ops.doctor({ json: true, agent: 'agy-gone' }, { ...doctorDeps(names).deps, listAgyModels });
        expect(agentsOf(lines)[0]).toMatchObject({ agent: 'agy-gone', usable: false });
    });

    test('a role elects the next executor, as dispatch does after the rejected model', async () => {
        const { ops, lines } = harness({ roles: ROLES, agentConfig: { executors } });
        const listAgyModels = async () => new Set(['gemini-live']);
        expect(await ops.doctor({ json: true, agent: 'coder' }, { ...doctorDeps(names).deps, listAgyModels })).toBe(0);
        expect(agentsOf(lines)[0]).toMatchObject({ agent: 'agy-live', usable: true });
    });

    test('an unavailable catalog is unknown, not a failure', async () => {
        const { ops, lines } = harness({ agentConfig: { executors } });
        await ops.doctor({ json: true }, { ...doctorDeps(names).deps, listAgyModels: async () => new Set<string>() });
        const rows = agentsOf(lines) as Array<Row & { modelStatus?: { status: string } | null }>;
        expect(rows.map((r) => [r.usable, r.modelStatus?.status])).toEqual([
            [true, 'unknown'],
            [true, 'unknown'],
            [true, undefined],
        ]);
    });

    test('the catalog is not read when no enabled agy executor pins a model', async () => {
        const { ops } = harness({
            agentConfig: { executors: [{ ...executors[0], disabled: true }, executors[2]] } as never,
        });
        const listAgyModels = mock(async () => new Set(['gemini-live']));
        await ops.doctor({ json: true }, { ...doctorDeps(['omp-any']).deps, listAgyModels });
        expect(listAgyModels).not.toHaveBeenCalled();
    });

    test('the catalog parser accepts ids and display names and ignores the progress line', () => {
        const models = parseAgyModels('Fetching available models...\ngemini-live\tGemini Live (Medium)\n\n');
        expect([...models]).toEqual(['gemini-live', 'Gemini Live (Medium)']);
        expect(parseAgyModels('error: not signed in\n').size).toBe(0);
    });
});
