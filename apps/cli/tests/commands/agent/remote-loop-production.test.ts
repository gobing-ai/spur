import { afterEach, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatchToNamedMember, FleetService, InboxService } from '@gobing-ai/spur-app';
import { spurConfigSchema } from '@gobing-ai/spur-config';
import { createMigratedDb } from '@gobing-ai/spur-domain';
import {
    memberDispatchDeps,
    resetAgentServerFetchForTesting,
    runAgentLifecycle,
    runAgentLoop,
    setAgentServerFetchForTesting,
} from '../../../src/commands/agent/shared';
import { createCliContext } from '../../../src/context';
import { createCapturedOutput } from '../../helpers';

const cleanups: Array<() => void> = [];
afterEach(() => {
    resetAgentServerFetchForTesting();
    for (const cleanup of cleanups.splice(0)) cleanup();
});

// Failure modes: the supervised remote loop must use its declared card and settle the original
// Inbox request; direct named dispatch must return the same native output without a local model.
test('supervised and direct CLI remote dispatch use native HTTP and settle correlated evidence', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'spur-cli-remote-loop-'));
    const root = join(parent, 'project');
    mkdirSync(root);
    cleanups.push(() => rmSync(parent, { recursive: true, force: true }));
    let sends = 0;
    const requests: unknown[] = [];
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(request) {
            const path = new URL(request.url).pathname;
            if (path === '/.well-known/agent-card.json')
                return Response.json({ supportedInterfaces: [{ protocolVersion: '1.0' }] });
            if (path === '/message:send') {
                requests.push(await request.json());
                sends += 1;
                return Response.json({ task: { id: `remote-${sends}`, contextId: `context-${sends}` } });
            }
            if (path.startsWith('/agents/'))
                return Response.json(
                    { error: { message: 'remote fixture is stopped', stack: '/private/fixture-stack' } },
                    { status: 409 },
                );
            if (path.startsWith('/tasks/')) {
                const id = path.split('/').at(-1) ?? '';
                return Response.json({
                    id,
                    contextId: `context-${id.slice('remote-'.length)}`,
                    status: { state: 'TASK_STATE_COMPLETED' },
                    artifacts: [{ parts: [{ text: `completed ${id}` }] }],
                });
            }
            return new Response('not found', { status: 404 });
        },
    });
    cleanups.push(() => server.stop(true));
    // The daemon process-list boundary is offline; A2A itself uses real loopback HTTP.
    setAgentServerFetchForTesting(
        Object.assign(async () => new Response('offline', { status: 503 }), { preconnect: fetch.preconnect }),
    );
    const config = spurConfigSchema.parse({
        agent: {
            fleet: {
                enabled: true,
                members: [{ id: 'remote', role: 'coder', a2a: `http://127.0.0.1:${server.port}` }],
            },
        },
    });
    const db = await createMigratedDb({ url: ':memory:' });
    const output = createCapturedOutput();
    const context = createCliContext({ cwd: root, db, output, spurConfig: config, env: { NODE_ENV: 'test' } });
    const fleet = new FleetService({ ...context, openDb: () => context.getDb() });
    const member = (await fleet.listFleetMembers())[0];
    if (member === undefined) throw new Error('remote member is missing');
    const inbox = new InboxService({ getDb: async () => db });
    const original = (await inbox.send({ from: 'operator', to: member.instanceId, body: 'Supervised remote work' }))
        .message;
    expect(await runAgentLoop(context, { spec: member.instanceId, poll: '100' }, { maxIterations: 1 })).toBe(0);
    expect(sends).toBe(1);
    expect(await inbox.countPending(member.instanceId)).toBe(0);
    expect(output.messages.join('\n')).toContain('completed remote-1');
    expect((await inbox.thread(original.id)).some((message) => message.inReplyTo === original.id)).toBe(true);
    const direct = await dispatchToNamedMember('remote', 'Direct remote work', await memberDispatchDeps(context), {
        timeoutMs: 3000,
    });
    expect(direct.route).toBe('remote');
    if (direct.route === 'unavailable') throw new Error(direct.reason);
    expect(direct.output).toBe('completed remote-2');
    expect(sends).toBe(2);
    expect(requests).toHaveLength(2);
    setAgentServerFetchForTesting(
        Object.assign(
            async () => Response.json({ processes: [{ agentId: member.instanceId, status: 'running', pid: 1 }] }),
            { preconnect: fetch.preconnect },
        ),
    );
    const liveDispatch = dispatchToNamedMember('remote', 'Live remote work', await memberDispatchDeps(context), {
        timeoutMs: 3000,
    });
    const deadline = Date.now() + 2000;
    while ((await inbox.countPending(member.instanceId)) === 0 && Date.now() < deadline) await Bun.sleep(5);
    expect(await inbox.countPending(member.instanceId)).toBe(1);
    expect(await runAgentLoop(context, { spec: member.instanceId, poll: '100' }, { maxIterations: 1 })).toBe(0);
    const live = await liveDispatch;
    if (live.route === 'unavailable') throw new Error(live.reason);
    expect(live.output).toBe('completed remote-3');
    expect(sends).toBe(3);
    resetAgentServerFetchForTesting();
    expect(
        await runAgentLifecycle(
            'start',
            member.instanceId,
            { server: `http://127.0.0.1:${server.port}`, json: true },
            context,
        ),
    ).toBe(1);
    expect(output.messages.join('\n')).not.toContain('/private/fixture-stack');
    expect([...output.messages, ...output.errors].join('\n')).toContain('remote fixture is stopped');
});

// A stale materialized remote spec must fail its queued work when its declaration disappeared.
test('supervised remote spec without a declaration never starts a local agent', async () => {
    const root = mkdtempSync(join(tmpdir(), 'spur-cli-removed-remote-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const db = await createMigratedDb({ url: ':memory:' });
    const context = createCliContext({
        cwd: root,
        db,
        output: createCapturedOutput(),
        spurConfig: spurConfigSchema.parse({}),
        env: { NODE_ENV: 'test' },
    });
    await new FleetService({ ...context, openDb: () => context.getDb() }).createAgentSpec({
        id: 'removed-remote',
        type: 'a2a',
    });
    const inbox = new InboxService({ getDb: async () => db });
    const original = (
        await inbox.send({ from: 'operator', to: 'removed-remote', body: 'queued before reconfiguration' })
    ).message;
    const agent = context.agentService();
    const run = spyOn(agent, 'run').mockRejectedValue(new Error('local fallback must not execute'));
    const traced = spyOn(agent, 'runTraced').mockRejectedValue(new Error('local fallback must not execute'));
    cleanups.push(() => {
        run.mockRestore();
        traced.mockRestore();
    });
    expect(
        await runAgentLoop(
            { ...context, agentService: () => agent },
            { spec: 'removed-remote', poll: '100' },
            { maxIterations: 1 },
        ),
    ).toBe(0);
    expect((await inbox.get(original.id))?.status).toBe('delivered');
    expect(run).not.toHaveBeenCalled();
    expect(traced).not.toHaveBeenCalled();
});
