import { describe, expect, test } from 'bun:test';
import type {
    CreateSystemEventInput,
    SystemEventDao,
    SystemEventRetentionQuota,
    SystemEventRow,
} from '@gobing-ai/spur-domain';
import { EventBus } from '@gobing-ai/ts-infra';
import { systemEventCatalogEntry } from '../../src/services/event-names';
import { normalizeSystemEventPayload } from '../../src/services/system-event-envelope';
import { extractSystemEventCorrelation, registerSystemEventTap } from '../../src/services/system-event-tap';

/** In-memory fake DAO recording every insert and pruneQuotas call. */
class FakeSystemEventDao {
    readonly inserted: CreateSystemEventInput[] = [];
    readonly pruneCalls: Array<{ quotas: SystemEventRetentionQuota[]; prefix?: string }> = [];
    private readonly failOn?: number;
    private attempts = 0;

    constructor(opts: { failOn?: number } = {}) {
        this.failOn = opts.failOn;
    }

    async insert(input: CreateSystemEventInput): Promise<void> {
        this.attempts += 1;
        if (this.failOn !== undefined && this.attempts === this.failOn) {
            throw new Error(`synthetic failure on attempt ${this.attempts}`);
        }
        this.inserted.push(input);
    }

    async pruneQuotas(quotas: SystemEventRetentionQuota[], prefix?: string): Promise<number> {
        this.pruneCalls.push({ quotas, prefix });
        return 0;
    }

    async query(): Promise<SystemEventRow[]> {
        return [];
    }

    async deleteAll(): Promise<void> {}
}

/** Minimal logger capturing warn calls for assertion. */
class CapturingLogger {
    readonly warns: Array<{ msg: string; data?: Record<string, unknown> }> = [];
    warn(msg: string, data?: Record<string, unknown>): void {
        this.warns.push({ msg, data });
    }
    debug(): void {}
}

function fakeDao(opts?: { failOn?: number }): SystemEventDao {
    return new FakeSystemEventDao(opts) as unknown as SystemEventDao;
}

function requireEntry(name: string) {
    const entry = systemEventCatalogEntry(name);
    if (!entry) throw new Error(`catalog entry missing: ${name}`);
    return entry;
}

describe('registerSystemEventTap', () => {
    test('persists native warm-turn timing and identity without retaining prompt content', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());
        const evidence = {
            acceptedAt: '2026-12-08T16:28:17.325Z',
            terminalAt: '2026-12-08T16:29:17.325Z',
            nativeSessionId: 'session-1555',
            nativeTurnId: 'turn-1555',
            policyDigest: 'sha256:policy',
            memberId: 'writer',
            ownerEpoch: 2,
            occupantGeneration: 3,
        };
        await bus.emit('fleet.phase.turn-settled', {
            runId: 'run-1555',
            executionId: 'execution-1555',
            turn: { mode: 'warm', nativeOutcome: 'success', ...evidence, prompt: 'private prompt' },
        });
        await tap.flush();
        const saved = JSON.parse((dao as unknown as FakeSystemEventDao).inserted[0]?.payload_json ?? '{}');
        expect(saved.data.turn).toMatchObject(evidence);
        expect(JSON.stringify(saved)).not.toContain('private prompt');
        tap.unsubscribe();
    });

    test('persists emitted planning events to the DAO', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const logger = new CapturingLogger();

        const tap = registerSystemEventTap(bus, dao, logger);
        await bus.emit('task.created', { entityId: '0001', actor: 'operator' });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        expect(fake.inserted).toHaveLength(1);
        expect(fake.inserted[0]?.event_name).toBe('task.created');
        expect(fake.inserted[0]?.actor).toBe('operator');
        expect(logger.warns).toHaveLength(0);

        tap.unsubscribe();
    });

    test('extracts actor from a nested payload object', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());

        await bus.emit('task.updated', { change: { field: 'status' }, actor: 'agent-7' });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        expect(fake.inserted[0]?.actor).toBe('agent-7');

        tap.unsubscribe();
    });

    test('redacts sensitive workflow payload fields before persistence', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());

        await bus.emit('workflow.hitl.ask', {
            runId: 'run-1',
            query: 'secret approval prompt',
            message: 'secret message',
            actor: 'operator',
        });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        const payload = JSON.parse(fake.inserted[0]?.payload_json ?? '{}') as Record<string, unknown>;
        expect(payload.schemaVersion).toBe(2);
        const data = payload.data as Record<string, unknown>;
        expect(data.query).toBeUndefined();
        expect(data.message).toBeUndefined();
        expect(data.runId).toBe('run-1');

        tap.unsubscribe();
    });

    test('normalizes primitive payloads for generic persistence', () => {
        const payload = normalizeSystemEventPayload(requireEntry('task.updated'), 'ok');
        expect(payload).toEqual({ value: 'ok' });
    });

    test('redacts sensitive fields for the redacted payload policy', () => {
        const payload = normalizeSystemEventPayload(requireEntry('workflow.hitl.ask'), {
            runId: 'run-1',
            message: 'secret prompt text',
            node: 'review',
        });
        expect(payload).toEqual({ runId: 'run-1', node: 'review' });
    });

    test('persists run correlation from the 0365 envelope into the indexed columns', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());

        await bus.emit('workflow.phase', {
            schemaVersion: 1,
            eventId: 'evt_1',
            sequence: 3,
            runId: 'run_abc',
            at: '2026-07-04T01:00:00.000Z',
            phase: 'implement',
            status: 'running',
        });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        const row = fake.inserted[0];
        expect(row?.run_id).toBe('run_abc');
        expect(row?.sequence).toBe(3);
        expect(row?.entity_kind).toBeNull();
        expect(row?.entity_id).toBeNull();

        tap.unsubscribe();
    });

    test('0557 premise — agent.invoke payloads carry the minted runId via nested correlation', async () => {
        // The 0557 premise gap (agent.invoke.* rows with run_id NULL) is closed
        // by the AiRunner emitting `correlation: { runId, executionId }` on the
        // invoke events; the tap's `nested.runId` lookup must extract it. This
        // pins the exact event shape ts-ai-runner produces.
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());

        await bus.emit('agent.invoke.start', {
            agent: 'pi',
            operation: 'prompt',
            label: 'ai-runner.pi.prompt',
            correlation: { runId: 'minted-run-0557', executionId: 'exec-1' },
            severity: 'info',
        });
        await bus.emit('agent.invoke.exit', {
            agent: 'pi',
            operation: 'prompt',
            label: 'ai-runner.pi.prompt',
            exitCode: 0,
            durationMs: 42,
            correlation: { runId: 'minted-run-0557', executionId: 'exec-1' },
            severity: 'info',
        });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        const rows = fake.inserted.filter(
            (r) => r.event_name === 'agent.invoke.start' || r.event_name === 'agent.invoke.exit',
        );
        expect(rows).toHaveLength(2);
        for (const row of rows) {
            expect(row?.run_id).toBe('minted-run-0557');
        }

        tap.unsubscribe();
    });

    test('0545 R1 — agent.invoke rows persist the routing decision in the envelope with run_id', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());

        // Shape the per-run invoke bridge produces: AiRunner payload plus the
        // resolution funnel's routing attribution merged at emit time (0545).
        await bus.emit('agent.invoke.start', {
            agent: 'pi',
            operation: 'prompt',
            label: 'ai-runner.pi.prompt',
            correlation: { runId: 'run-routed-9', executionId: 'exec-7' },
            routing: { role: 'scribe', tier: 'cheap', executor: 'cheap-exec', source: 'role' },
            severity: 'info',
        });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        const row = fake.inserted.find((r) => r.event_name === 'agent.invoke.start');
        expect(row).toBeDefined();
        expect(row?.run_id).toBe('run-routed-9');
        const payload = JSON.parse(row?.payload_json ?? '{}') as Record<string, unknown>;
        expect(payload.schemaVersion).toBe(2);
        const data = payload.data as Record<string, unknown>;
        expect(data.routing).toEqual({ role: 'scribe', tier: 'cheap', executor: 'cheap-exec', source: 'role' });

        tap.unsubscribe();
    });

    test('0545 R2 — agent.invoke.escalated persists with tiers, trigger, and run_id', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());

        await bus.emit('agent.invoke.escalated', {
            runId: 'run-escalated-3',
            executionId: 'exec-7',
            fromExecutor: 'std-exec',
            fromTier: 'standard',
            toExecutor: 'capable-exec',
            toTier: 'capable-1',
            trigger: 'gate-fail',
            severity: 'warning',
        });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        const row = fake.inserted.find((r) => r.event_name === 'agent.invoke.escalated');
        expect(row).toBeDefined();
        expect(row?.run_id).toBe('run-escalated-3');
        const payload = JSON.parse(row?.payload_json ?? '{}') as Record<string, unknown>;
        const data = payload.data as Record<string, unknown>;
        expect(data.fromTier).toBe('standard');
        expect(data.toTier).toBe('capable-1');
        expect(data.trigger).toBe('gate-fail');

        tap.unsubscribe();
    });

    test('persists entity correlation from a planning event into the indexed columns', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());

        // BusPlanningEventEmitter publishes the whole PlanningEvent, so the
        // bus payload carries `entity: { kind, id }`.
        await bus.emit('task.updated', {
            event: 'task.updated',
            entity: { kind: 'task', id: '0369' },
            at: '2026-07-04T01:00:00.000Z',
        });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        const row = fake.inserted[0];
        expect(row?.entity_kind).toBe('task');
        expect(row?.entity_id).toBe('0369');
        expect(row?.run_id).toBeNull();

        tap.unsubscribe();
    });

    test('normalizes direct entity identity into indexed correlation columns', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());

        await bus.emit('task.created', { entityId: '0001' });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        expect(fake.inserted).toHaveLength(1);
        expect(fake.inserted[0]?.run_id).toBeNull();
        expect(fake.inserted[0]?.entity_kind).toBeNull();
        expect(fake.inserted[0]?.entity_id).toBe('0001');
        expect(fake.inserted[0]?.sequence).toBeNull();

        tap.unsubscribe();
    });

    test('persist failure is logged and does not reject bus.emit', async () => {
        const dao = fakeDao({ failOn: 1 });
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const logger = new CapturingLogger();

        const tap = registerSystemEventTap(bus, dao, logger);
        // emit must not throw — failure is isolated inside the tap.
        await bus.emit('task.updated', { entityId: '0002' });
        await tap.flush();

        expect(logger.warns).toHaveLength(1);
        const warn = logger.warns[0];
        expect(warn?.msg).toContain('system_events tap');
        expect(warn?.data?.name).toBe('task.updated');

        tap.unsubscribe();
    });

    test('persist failure on one event does not stop later events being attempted', async () => {
        const dao = fakeDao({ failOn: 1 });
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const logger = new CapturingLogger();
        const tap = registerSystemEventTap(bus, dao, logger);

        await bus.emit('task.created', {});
        await tap.flush();
        await bus.emit('task.created', {});
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        expect(fake.inserted).toHaveLength(1);
        expect(logger.warns).toHaveLength(1);

        tap.unsubscribe();
    });

    test('unsubscribe detaches handlers — no further events are persisted', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());

        tap.unsubscribe();
        await bus.emit('task.created', { entityId: '0009' });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        expect(fake.inserted).toHaveLength(0);
    });

    test('flush resolves immediately when no persists are in flight', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());

        await tap.flush(); // no emit — nothing in flight
        tap.unsubscribe();
    });

    test('a second subscriber still receives events when the tap throws', async () => {
        const dao = fakeDao({ failOn: 1 });
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const logger = new CapturingLogger();

        const { promise, resolve } = Promise.withResolvers<unknown>();
        bus.on('task.created', () => resolve('second-subscriber-saw-it'));

        const tap = registerSystemEventTap(bus, dao, logger);
        await bus.emit('task.created', { entityId: '0003' });
        // Second subscriber resolved synchronously during emit; assert its signal.
        expect(await promise).toBe('second-subscriber-saw-it');
        await tap.flush();

        tap.unsubscribe();
        expect(logger.warns).toHaveLength(1);
    });

    test('persist prunes per-prefix — only the just-written prefix is pruned (R5)', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const logger = new CapturingLogger();

        const tap = registerSystemEventTap(bus, dao, logger);
        await bus.emit('task.created', { entityId: '0001' });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        expect(fake.pruneCalls).toHaveLength(1);
        // The just-written prefix is passed for scoped eviction.
        expect(fake.pruneCalls[0]?.prefix).toBe('task');
        // Quotas resolved from defaults cover the catalog prefixes.
        expect(fake.pruneCalls[0]?.quotas.length).toBeGreaterThan(0);
        expect(fake.pruneCalls[0]?.quotas.some((q) => q.prefix === 'task')).toBe(true);

        tap.unsubscribe();
    });
    test('R1 — diagnostic heartbeat events skip persistence when diagnostic toggle is off', async () => {
        const dao = fakeDao();
        const bus = new EventBus<Record<string, (event: unknown) => void>>();
        const tap = registerSystemEventTap(bus, dao, new CapturingLogger());

        // The bus self-observation heartbeat events stay diagnostic-tier;
        // without the toggle they must not persist. (queue/scheduler job
        // lifecycle events were promoted to the default tier by D62.)
        await bus.emit('bus.emit.done', { event: 'queue.job.enqueued' });
        await bus.emit('bus.emit.noop', { event: 'queue.job.completed' });
        await bus.emit('workflow.transition.requested', { from: 'a', to: 'b' });
        // A default-tier event still persists, proving the tap is wired.
        await bus.emit('task.created', { entityId: '0001' });
        await tap.flush();

        const fake = dao as unknown as FakeSystemEventDao;
        expect(fake.inserted.map((r) => r.event_name)).toEqual(['task.created']);

        tap.unsubscribe();
    });
});

describe('extractSystemEventCorrelation', () => {
    const empty = { run_id: null, entity_kind: null, entity_id: null, sequence: null };

    test('returns all-null for non-object events', () => {
        expect(extractSystemEventCorrelation(null)).toEqual(empty);
        expect(extractSystemEventCorrelation(undefined)).toEqual(empty);
        expect(extractSystemEventCorrelation('task.created')).toEqual(empty);
    });

    test('ignores empty-string identities rather than persisting blanks', () => {
        expect(extractSystemEventCorrelation({ runId: '', entity: { kind: '', id: '' } })).toEqual(empty);
    });

    test('rejects a non-finite sequence rather than writing NaN to an INTEGER column', () => {
        expect(extractSystemEventCorrelation({ sequence: Number.NaN }).sequence).toBeNull();
        expect(extractSystemEventCorrelation({ sequence: '3' }).sequence).toBeNull();
        // Zero is a legitimate sequence and must survive.
        expect(extractSystemEventCorrelation({ sequence: 0 }).sequence).toBe(0);
    });

    test('ignores a non-object entity field', () => {
        expect(extractSystemEventCorrelation({ entity: 'task' })).toEqual(empty);
    });

    test('an event carrying both run and entity identity persists both', () => {
        expect(
            extractSystemEventCorrelation({ runId: 'run_1', sequence: 2, entity: { kind: 'task', id: '0369' } }),
        ).toEqual({
            run_id: 'run_1',
            entity_kind: 'task',
            entity_id: '0369',
            sequence: 2,
        });
    });
});
