import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SystemEventCatalogEntry } from '../../src/services/event-names';
import {
    PLANNING_EVENT_NAMES,
    SYSTEM_EVENT_CATALOG,
    SYSTEM_EVENT_CATALOG_METADATA,
    SYSTEM_EVENT_DEFAULT_NAMES,
    SYSTEM_EVENT_DIAGNOSTIC_NAMES,
    SYSTEM_EVENT_NAMES,
    SYSTEM_EVENT_PERSISTED_NAMES,
    SYSTEM_EVENT_PREFIXES,
    SYSTEM_EVENT_PRESENTERS,
    SYSTEM_EVENT_STREAMED_NAMES,
    systemEventCatalogEntry,
} from '../../src/services/event-names';
import { normalizeSystemEventPayload } from '../../src/services/system-event-envelope';

/** Fail-loud catalog lookup so tests get a definite entry without the non-null assertion
 * (forbidden by biome lint/style/noNonNullAssertion under --error-on-warnings). */
function requireEntry(name: string): SystemEventCatalogEntry {
    const entry = systemEventCatalogEntry(name);
    if (!entry) throw new Error(`catalog entry missing: ${name}`);
    return entry;
}

describe('SYSTEM_EVENT_CATALOG', () => {
    test('includes the core task lifecycle events', () => {
        expect(SYSTEM_EVENT_NAMES).toContain('task.created');
        expect(SYSTEM_EVENT_NAMES).toContain('task.updated');
        expect(SYSTEM_EVENT_NAMES).toContain('task.transitioned');
    });

    test('includes the core feature lifecycle events', () => {
        expect(SYSTEM_EVENT_NAMES).toContain('feature.created');
        expect(SYSTEM_EVENT_NAMES).toContain('feature.updated');
        expect(SYSTEM_EVENT_NAMES).toContain('feature.transitioned');
    });

    test('includes queue and scheduler lifecycle events', () => {
        expect(SYSTEM_EVENT_NAMES).toContain('queue.job.enqueued');
        expect(SYSTEM_EVENT_NAMES).toContain('queue.job.completed');
        expect(SYSTEM_EVENT_NAMES).toContain('queue.job.failed');
        expect(SYSTEM_EVENT_NAMES).toContain('scheduler.job.executed');
    });

    test('includes message lifecycle events (task 0193/0204 — inbox IPC)', () => {
        // Adding these here flows to BOTH the system_events tap (persistence) and the
        // SSE stream (live board) — one source for both consumers.
        expect(SYSTEM_EVENT_NAMES).toContain('message.sent');
        expect(SYSTEM_EVENT_NAMES).toContain('message.replied');
        expect(SYSTEM_EVENT_NAMES).toContain('message.read');
    });

    test('includes workflow and HITL lifecycle events', () => {
        expect(SYSTEM_EVENT_NAMES).toContain('workflow.run.started');
        expect(SYSTEM_EVENT_NAMES).toContain('workflow.run.finalized');
        expect(SYSTEM_EVENT_NAMES).toContain('workflow.phase');
        expect(SYSTEM_EVENT_NAMES).toContain('workflow.transition');
        expect(SYSTEM_EVENT_NAMES).toContain('workflow.action.started');
        expect(SYSTEM_EVENT_NAMES).toContain('workflow.action.finished');
        expect(SYSTEM_EVENT_NAMES).toContain('workflow.hitl.ask');
        expect(SYSTEM_EVENT_NAMES).toContain('workflow.hitl.response');
    });

    test('has unique names and exposes DEFAULT/DIAGNOSTIC partition from the catalog', () => {
        expect(SYSTEM_EVENT_CATALOG.length).toBeGreaterThan(0);
        expect(new Set(SYSTEM_EVENT_NAMES).size).toBe(SYSTEM_EVENT_NAMES.length);
        // Diagnostic events are excluded from the persisted/streamed sets so the
        // tap and SSE filter them out by default (R5).
        expect(SYSTEM_EVENT_PERSISTED_NAMES.length).toBeLessThan(SYSTEM_EVENT_NAMES.length);
        expect(SYSTEM_EVENT_STREAMED_NAMES).toEqual(SYSTEM_EVENT_PERSISTED_NAMES);
        expect(PLANNING_EVENT_NAMES).toEqual(SYSTEM_EVENT_NAMES);
        // Diagnostic tier names are non-empty and disjoint from defaults.
        expect(SYSTEM_EVENT_DIAGNOSTIC_NAMES.length).toBeGreaterThan(0);
        const defaultSet = new Set(SYSTEM_EVENT_DEFAULT_NAMES);
        for (const name of SYSTEM_EVENT_DIAGNOSTIC_NAMES) expect(defaultSet.has(name)).toBe(false);
    });

    test('exposes prefix / renderer / tier metadata for the board', () => {
        expect(SYSTEM_EVENT_PREFIXES).toContain('task');
        expect(SYSTEM_EVENT_PREFIXES).toContain('workflow');
        expect(SYSTEM_EVENT_PREFIXES).toContain('rule');
        expect(SYSTEM_EVENT_PREFIXES).toContain('agent');
        expect(SYSTEM_EVENT_PREFIXES).toContain('bus');
        expect(SYSTEM_EVENT_CATALOG_METADATA).toContainEqual(
            expect.objectContaining({
                name: 'workflow.action.started',
                prefix: 'workflow',
                source: 'workflow',
                tier: 'default',
                renderer: 'workflow-action',
            }),
        );
        expect(SYSTEM_EVENT_CATALOG_METADATA).toContainEqual(
            expect.objectContaining({
                name: 'bus.handler.error',
                prefix: 'bus',
                source: 'bus',
                tier: 'diagnostic',
                renderer: 'bus',
            }),
        );
        for (const entry of SYSTEM_EVENT_CATALOG) {
            expect(entry.prefix.length).toBeGreaterThan(0);
            expect(entry.renderer.length).toBeGreaterThan(0);
            expect(entry.tier === 'default' || entry.tier === 'diagnostic').toBe(true);
            // `persisted` and `streamed` flags now describe catalog capability
            // (true for any tier that the runtime *can* persist or stream when
            // its tier gate is on). Tier is the runtime switch — diagnostic
            // entries' flags stay `true` so the tap can subscribe when the
            // `SPUR_DIAGNOSTIC_EVENTS` toggle fires.
            expect(entry.persisted).toBe(true);
            expect(entry.streamed).toBe(true);
            expect(entry.producerPackage.length).toBeGreaterThan(0);
            expect(entry.subsystem.length).toBeGreaterThan(0);
            expect(entry.description.length).toBeGreaterThan(0);
            expect(entry.metadataFields.length).toBeGreaterThan(0);
            expect(entry.remediationKind.length).toBeGreaterThan(0);
        }
    });

    test('covers the new agent / rule / workflow engine / diagnostic families (task 0221)', () => {
        // agent.* (R3 producer wiring)
        for (const name of [
            'agent.invoke.start',
            'agent.invoke.exit',
            'agent.started',
            'agent.stopped',
            'agent.message.sent',
        ]) {
            expect(SYSTEM_EVENT_NAMES).toContain(name);
        }
        // rule.* (R3 producer wiring)
        for (const name of [
            'rule.run.start',
            'rule.eval.start',
            'rule.eval.done',
            'rule.eval.error',
            'rule.run.done',
        ]) {
            expect(SYSTEM_EVENT_NAMES).toContain(name);
        }
        // workflow.* native engine names (R4 alias policy; the action-boundary
        // aliases collapsed to verb-form in 0869 — see the retired-names test).
        for (const name of [
            'workflow.run.started',
            'workflow.run.done',
            'workflow.run.failed',
            'workflow.run.paused',
            'workflow.run.resumed',
            'workflow.run.reseeded',
            'workflow.node.enter',
            'workflow.node.transition',
            'workflow.action.failed_continue',
            'workflow.guard.evaluated',
            'workflow.transition.requested',
            'workflow.transition.denied',
            'workflow.hitl.note',
            'workflow.custom',
        ]) {
            expect(SYSTEM_EVENT_NAMES).toContain(name);
        }
        // process.started via runtime executor (R3 process wiring)
        expect(SYSTEM_EVENT_NAMES).toContain('process.started');
        // api + bus diagnostic entries
        expect(SYSTEM_EVENT_NAMES).toContain('api.request.error');
        expect(SYSTEM_EVENT_DIAGNOSTIC_NAMES).toContain('bus.handler.error');
        expect(SYSTEM_EVENT_DIAGNOSTIC_NAMES).toContain('bus.emit.done');
        expect(SYSTEM_EVENT_DIAGNOSTIC_NAMES).toContain('bus.emit.noop');
        // Streamed shell chunks (shell.ts) — uncataloged, they hit the catch-all warn on every run.
        expect(SYSTEM_EVENT_DIAGNOSTIC_NAMES).toContain('workflow.action.output');
        expect(SYSTEM_EVENT_DIAGNOSTIC_NAMES).toContain('bus.handler.async.enqueued');
    });

    test('registers workflow.agent and workflow.steering catalog entries (task 0367 R1/R2)', () => {
        // R1: unified agent execution lifecycle — single entry, kind-discriminated
        const agentEntry = SYSTEM_EVENT_CATALOG.find((e) => e.name === 'workflow.agent');
        expect(agentEntry).toBeDefined();
        expect(agentEntry?.source).toBe('workflow');
        expect(agentEntry?.renderer).toBe('workflow-agent');
        expect(agentEntry?.payloadPolicy).toBe('redacted');
        // R5: diagnostic tier — output/heartbeat are high-volume
        expect(agentEntry?.tier).toBe('diagnostic');
        expect(SYSTEM_EVENT_DIAGNOSTIC_NAMES).toContain('workflow.agent');

        // R2: steering acknowledgements — default tier, redacted
        const steeringEntry = SYSTEM_EVENT_CATALOG.find((e) => e.name === 'workflow.steering');
        expect(steeringEntry).toBeDefined();
        expect(steeringEntry?.source).toBe('workflow');
        expect(steeringEntry?.renderer).toBe('workflow-steering');
        expect(steeringEntry?.payloadPolicy).toBe('redacted');
        expect(steeringEntry?.tier).toBe('default');
        expect(SYSTEM_EVENT_DEFAULT_NAMES).toContain('workflow.steering');
    });

    test('retired action-boundary aliases are absent from the catalog (task 0869 R2)', () => {
        // The engine-native `workflow.action.start`/`.done` double-named the same
        // boundary as the observability adapter's verb-form `started`/`finished`.
        // The retired aliases are deleted, not aliased — the surviving pair stays,
        // the engine-native pair must not exist in the catalog at all.
        expect(SYSTEM_EVENT_NAMES).toContain('workflow.action.started');
        expect(SYSTEM_EVENT_NAMES).toContain('workflow.action.finished');
        expect(SYSTEM_EVENT_NAMES).not.toContain('workflow.action.start');
        expect(SYSTEM_EVENT_NAMES).not.toContain('workflow.action.done');
        const presenters = SYSTEM_EVENT_PRESENTERS as Record<string, unknown>;
        expect(presenters['workflow.action.start']).toBeUndefined();
        expect(presenters['workflow.action.done']).toBeUndefined();
    });

    test('registers the task.assigned catalog entry (task 0371 R1; 0860 R2)', () => {
        // 0857 removed the up/down pair with the `agent.team` roster runtime; 0860
        // renamed assignment to the task noun and DELETED the member-scoped
        // lifecycle pair (it duplicated agent.started|stopped) — so the retired
        // names must be absent from the catalog, not merely unreferenced.
        const entry = requireEntry('task.assigned');
        expect(entry.source).toBe('planning');
        expect(entry.renderer).toBe('planning');
        expect(entry.payloadPolicy).toBe('metadata-only');
        expect(entry.tier).toBe('default');
        expect(SYSTEM_EVENT_DEFAULT_NAMES).toContain('task.assigned');
        // No name under the retired family prefix survives in the catalog.
        expect(SYSTEM_EVENT_NAMES.filter((name) => name.startsWith('team.'))).toEqual([]);
        expect(SYSTEM_EVENT_PREFIXES as readonly string[]).not.toContain('team');
    });

    test('classifies lifecycle stop as info and reserves warning for degraded names', () => {
        for (const name of [
            'queue.consumer.started',
            'queue.consumer.stopped',
            'process.started',
            'process.stopped',
            'process.exited',
            'agent.started',
            'agent.stopped',
        ]) {
            expect(requireEntry(name).severity).toBe('info');
        }
        expect(requireEntry('queue.job.retrying').severity).toBe('warning');
        expect(requireEntry('workflow.run.paused').severity).toBe('warning');
        expect(requireEntry('queue.job.failed').severity).toBe('error');
        expect(requireEntry('rule.eval.error').severity).toBe('error');
        expect(requireEntry('workflow.transition.denied').severity).toBe('error');
        expect(requireEntry('api.request.error').severity).toBe('error');
    });

    test('registers history.* catalog entries (task 0471 R1, 0549 R3)', () => {
        const cases = [
            { name: 'history.import.completed', renderer: 'history-import' },
            { name: 'history.analyze.completed', renderer: 'history-analyze' },
            { name: 'history.daily.failed', renderer: 'history-daily' },
            { name: 'history.refresh.enqueued', renderer: 'history-refresh' },
        ] as const;
        for (const { name, renderer } of cases) {
            const entry = requireEntry(name);
            expect(entry.source).toBe('history');
            expect(entry.renderer).toBe(renderer);
            // R1 + Design: metadata-only, never raw-safe (history payloads quote source paths).
            expect(entry.payloadPolicy).toBe('metadata-only');
            expect(entry.tier).toBe('default');
            expect(SYSTEM_EVENT_DEFAULT_NAMES).toContain(name);
            expect(SYSTEM_EVENT_PERSISTED_NAMES).toContain(name);
            expect(SYSTEM_EVENT_STREAMED_NAMES).toContain(name);
            expect(SYSTEM_EVENT_PREFIXES).toContain('history');
        }
    });

    test('registers agent.invoke.escalated as its own default-tier record (task 0545 R2)', () => {
        const entry = requireEntry('agent.invoke.escalated');
        expect(entry.source).toBe('agent');
        expect(entry.renderer).toBe('agent');
        expect(entry.payloadPolicy).toBe('metadata-only');
        // The escalation is a low-volume, operator-actionable record — default tier
        // so it persists and streams without the diagnostic toggle.
        expect(entry.tier).toBe('default');
        expect(SYSTEM_EVENT_DEFAULT_NAMES).toContain('agent.invoke.escalated');
        // Emitted by the Spur agent-service bridge, not by ts-ai-runner — producer
        // attribution names the actual emitter (R2).
        expect(entry.producerPackage).toBe('spur');
        expect(entry.subsystem).toBe('agent-runner');
        for (const path of ['fromTier', 'toTier', 'trigger', 'fromExecutor', 'toExecutor']) {
            expect(entry.metadataFields.some((field) => field.path === path)).toBe(true);
        }
    });

    test('agent.invoke.* entries admit routing decision metadata (task 0545 R1)', () => {
        // The routing decision rides invoke.start/exit payloads (the bridge
        // stamps it only on those two names). escalated/exhausted carry
        // from/to executor+tier escalation facts instead — per the §11 matrix.
        for (const name of ['agent.invoke.start', 'agent.invoke.exit']) {
            const entry = requireEntry(name);
            for (const path of ['routing.role', 'routing.tier', 'routing.executor', 'routing.source']) {
                expect(
                    entry.metadataFields.some((field) => field.path === path),
                    `${name} ${path}`,
                ).toBe(true);
            }
        }
    });
});

describe('normalizeSystemEventPayload (task 0367 R3/R4)', () => {
    test('preserves 0365 envelope correlation fields under redacted policy (R3)', () => {
        const entry = requireEntry('workflow.agent');
        const payload = {
            schemaVersion: 1,
            eventId: 'evt-001',
            sequence: 42,
            runId: 'run-001',
            executionId: 'exec-001',
            actionId: 'act-001',
            node: 'step-3',
            kind: 'started',
            metadata: { correlationId: 'corr-1' },
            durationMs: 1500,
            usage: { availability: 'unavailable', unavailabilityReason: 'test' },
            outcome: 'success',
            reason: 'completed',
            body: 'agent output text',
        };
        const result = normalizeSystemEventPayload(entry, payload);
        expect(result).not.toBeNull();
        // Envelope fields survive (R3)
        expect(result?.schemaVersion).toBe(1);
        expect(result?.eventId).toBe('evt-001');
        expect(result?.sequence).toBe(42);
        expect(result?.runId).toBe('run-001');
        expect(result?.executionId).toBe('exec-001');
        expect(result?.actionId).toBe('act-001');
        expect(result?.kind).toBe('started');
        expect(result?.metadata).toEqual({ correlationId: 'corr-1' });
        expect(result?.durationMs).toBe(1500);
        expect(result?.usage).toEqual({ availability: 'unavailable', unavailabilityReason: 'test' });
        expect(result?.outcome).toBe('success');
        expect(result?.reason).toBe('completed');
        // High-risk bodies are omitted rather than retained in the envelope.
        expect(result?.body).toBeUndefined();
    });

    test('preserves 0365 envelope fields under raw-safe policy (R3)', () => {
        const entry = requireEntry('workflow.steering');
        // raw-safe is not used by these entries, but test the path anyway
        const rawSafeEntry = { ...entry, payloadPolicy: 'raw-safe' as const };
        const payload = {
            schemaVersion: 1,
            commandId: 'cmd-1',
            runId: 'run-001',
            actionId: 'act-001',
            operation: 'continue',
            actor: 'operator',
            accepted: true,
            state: 'running',
            version: 2,
            note: 'proceed with caution',
        };
        const result = normalizeSystemEventPayload(rawSafeEntry, payload);
        expect(result).not.toBeNull();
        expect(result?.schemaVersion).toBe(1);
        expect(result?.commandId).toBe('cmd-1');
        expect(result?.runId).toBe('run-001');
        expect(result?.actionId).toBe('act-001');
        expect(result?.operation).toBe('continue');
        expect(result?.actor).toBe('operator');
        expect(result?.accepted).toBe(true);
        expect(result?.state).toBe('running');
        expect(result?.version).toBe(2);
        expect(result?.note).toBe('proceed with caution');
    });

    test('redacts 0365 SECRET_PATTERN matches in string values (R4)', () => {
        const entry = requireEntry('workflow.agent');
        const payload = {
            kind: 'output',
            runId: 'run-001',
            body: 'the api_key=sk-live-abc1234567890 was leaked',
            reason: 'bearer token=abc123 in stderr',
            arbitraryCustomerRecord: { account: 'must not persist' },
        };
        const result = normalizeSystemEventPayload(entry, payload);
        expect(result).not.toBeNull();
        // body is excluded entirely.
        expect(result?.body).toBeUndefined();
        expect(result?.arbitraryCustomerRecord).toBeUndefined();
        // reason is not in the fixed-key list → secret scan applies
        expect(result?.reason).not.toContain('bearer');
        expect(result?.reason).not.toContain('abc123');
        expect(result?.reason).toContain('[REDACTED]');
    });

    test('redacts secrets in nested objects under raw-safe policy (R4)', () => {
        const entry = requireEntry('workflow.agent');
        const rawSafeEntry = { ...entry, payloadPolicy: 'raw-safe' as const };
        const payload = {
            kind: 'output',
            metadata: {
                correlationId: 'corr-1',
                secret: 'password=hunter2',
            },
        };
        const result = normalizeSystemEventPayload(rawSafeEntry, payload);
        expect(result).not.toBeNull();
        const metadata = result?.metadata as { correlationId: string; secret: string };
        expect(metadata.correlationId).toBe('corr-1');
        expect(metadata.secret).toContain('[REDACTED]');
        expect(metadata.secret).not.toContain('hunter2');
    });

    test('redacts configured secrets in primitive payloads and nested arrays (R4)', () => {
        const entry = requireEntry('workflow.agent');
        const configuredSecret = 'local-config-secret';

        const primitive = normalizeSystemEventPayload(entry, configuredSecret, [configuredSecret]);
        expect(primitive).toEqual({ value: '[REDACTED]' });

        const rawSafeEntry = { ...entry, payloadPolicy: 'raw-safe' as const };
        const nested = normalizeSystemEventPayload(
            rawSafeEntry,
            { metadata: { values: ['plain', `prefix:${configuredSecret}:suffix`] } },
            [configuredSecret],
        );
        expect(JSON.stringify(nested)).toContain('[REDACTED]');
        expect(JSON.stringify(nested)).not.toContain(configuredSecret);
    });

    test('bounds long string values to prevent truncation exposing redacted material (R4)', () => {
        const entry = requireEntry('workflow.agent');
        const rawSafeEntry = { ...entry, payloadPolicy: 'raw-safe' as const };
        const longText = 'x'.repeat(500);
        const payload = { kind: 'output', reason: longText };
        const result = normalizeSystemEventPayload(rawSafeEntry, payload);
        expect(result).not.toBeNull();
        expect(String(result?.reason ?? '').length).toBeLessThanOrEqual(257); // 256 + ellipsis
    });

    test('returns null for null/undefined payloads', () => {
        const entry = requireEntry('workflow.agent');
        expect(normalizeSystemEventPayload(entry, null)).toBeNull();
        expect(normalizeSystemEventPayload(entry, undefined)).toBeNull();
    });

    test('wraps primitive payloads in { value }', () => {
        const entry = requireEntry('workflow.agent');
        const result = normalizeSystemEventPayload(entry, 42);
        expect(result).toEqual({ value: 42 });
    });

    test('projects routing decision metadata on agent.invoke.start (task 0545 R1)', () => {
        const entry = requireEntry('agent.invoke.start');
        const result = normalizeSystemEventPayload(entry, {
            agent: 'pi',
            operation: 'prompt',
            label: 'ai-runner.pi.prompt',
            correlation: { runId: 'run-42', executionId: 'exec-7' },
            routing: { role: 'scribe', tier: 'cheap', executor: 'cheap-exec', source: 'role' },
        });
        expect(result).not.toBeNull();
        expect(result?.routing).toEqual({ role: 'scribe', tier: 'cheap', executor: 'cheap-exec', source: 'role' });
        expect(result?.agent).toBe('pi');
        expect(result?.operation).toBe('prompt');
    });

    test('projects escalation fields on agent.invoke.escalated (task 0545 R2)', () => {
        const entry = requireEntry('agent.invoke.escalated');
        const result = normalizeSystemEventPayload(entry, {
            runId: 'run-42',
            executionId: 'exec-7',
            fromExecutor: 'std-exec',
            fromTier: 'standard',
            toExecutor: 'capable-exec',
            toTier: 'capable-1',
            trigger: 'gate-fail',
            severity: 'warning',
        });
        expect(result).not.toBeNull();
        expect(result?.fromTier).toBe('standard');
        expect(result?.toTier).toBe('capable-1');
        expect(result?.trigger).toBe('gate-fail');
        expect(result?.fromExecutor).toBe('std-exec');
        expect(result?.toExecutor).toBe('capable-exec');
        expect(result?.runId).toBe('run-42');
    });

    test('redacts a configured secret in routing attribution before persistence (task 0545 R4)', () => {
        const entry = requireEntry('agent.invoke.start');
        const configuredSecret = 'super-secret-configured-token';
        const result = normalizeSystemEventPayload(
            entry,
            {
                agent: 'pi',
                operation: 'prompt',
                label: 'ai-runner.pi.prompt',
                routing: { role: configuredSecret, tier: 'cheap', executor: 'cheap-exec', source: 'role' },
            },
            [configuredSecret],
        );
        expect(result).not.toBeNull();
        expect(JSON.stringify(result)).not.toContain(configuredSecret);
    });

    test('attribution carries identifiers, tiers, and counts only — no prompt or command bodies (task 0545 R4)', () => {
        const entry = requireEntry('agent.invoke.start');
        const result = normalizeSystemEventPayload(entry, {
            agent: 'pi',
            operation: 'prompt',
            label: 'ai-runner.pi.prompt',
            invocation: 'pi --dangerous -p "secret prompt body"',
            prompt: 'secret prompt body',
            command: 'pi --dangerous',
            routing: { role: 'scribe', tier: 'cheap', executor: 'cheap-exec', source: 'role' },
        });
        expect(result).not.toBeNull();
        expect(result?.invocation).toBeUndefined();
        expect(result?.prompt).toBeUndefined();
        expect(result?.command).toBeUndefined();
        // The routing block survives untouched — it is identifiers only.
        expect(result?.routing).toEqual({ role: 'scribe', tier: 'cheap', executor: 'cheap-exec', source: 'role' });
    });
});

describe('normalizeSystemEventPayload — history.* (task 0471 R1/R2)', () => {
    test('metadata-only strips text fields and redacts secrets from history payloads', () => {
        const entry = requireEntry('history.import.completed');
        const configuredSecret = 'sk-ant-supersecret-9876543210';
        const payload = {
            sources: 10,
            files: 42,
            messages: 1337,
            durationMs: 52_400,
            // High-risk text fields must be stripped to [redacted].
            message: 'imported from /Users/robin/.claude/projects',
            content: `raw body quoting secret ${configuredSecret}`,
            // Safe metadata survives.
            cwd: '/Users/robin/xprojects/spur-new',
            artifactPath: '/tmp/x/analyze.json',
        };
        const result = normalizeSystemEventPayload(entry, payload, [configuredSecret]);
        expect(result).not.toBeNull();
        expect(result?.sources).toBe(10);
        expect(result?.files).toBe(42);
        expect(result?.messages).toBe(1337);
        expect(result?.durationMs).toBe(52_400);
        expect(result?.message).toBeUndefined();
        expect(result?.content).toBeUndefined();
        expect(JSON.stringify(result)).not.toContain(configuredSecret);
        expect(result?.cwd).toBe('/Users/robin/xprojects/spur-new');
    });

    test('history.daily.failed keeps detail (bounded) and outcome, strips message', () => {
        const entry = requireEntry('history.daily.failed');
        const payload = {
            exitCode: 2,
            detail: 'codex import timed out after 600000ms',
            message: 'Error: ECONNREFUSED redis://localhost:6379',
        };
        const result = normalizeSystemEventPayload(entry, payload);
        expect(result).not.toBeNull();
        expect(result?.exitCode).toBe(2);
        expect(result?.detail).toBe('codex import timed out after 600000ms');
        expect(result?.message).toBeUndefined();
    });

    test('queued refresh metadata survives every child-owned history outcome', () => {
        for (const name of ['history.import.completed', 'history.analyze.completed', 'history.daily.failed']) {
            const result = normalizeSystemEventPayload(requireEntry(name), {
                trigger: 'manual',
                windowStart: 10,
                windowEnd: 20,
                importMode: 'full',
            });
            expect(result).toMatchObject({ trigger: 'manual', windowStart: 10, windowEnd: 20, importMode: 'full' });
        }
    });
});

describe('scheduler.job.misfire catalog entry (task 1616)', () => {
    test('is a live catalog name with a presenter exposing the misfire fields', () => {
        expect(SYSTEM_EVENT_NAMES).toContain('scheduler.job.misfire');
        expect(SYSTEM_EVENT_PRESENTERS['scheduler.job.misfire' as keyof typeof SYSTEM_EVENT_PRESENTERS]).toBeDefined();
    });
});

describe('a2a.request.completed catalog entry (task 1667 R1/R2/R4)', () => {
    test('is a live metadata-only catalog name with a bounded directional presenter', () => {
        expect(SYSTEM_EVENT_NAMES).toContain('a2a.request.completed');
        const entry = requireEntry('a2a.request.completed');
        expect(entry.source).toBe('a2a');
        expect(entry.tier).toBe('default');
        expect(entry.payloadPolicy).toBe('metadata-only');
        expect(entry.metadataFields.map((meta) => meta.path)).toEqual([
            'direction',
            'operation',
            'outcome',
            'durationMs',
            'member',
            'statusCode',
            'reason',
        ]);
        const presenter = SYSTEM_EVENT_PRESENTERS['a2a.request.completed' as keyof typeof SYSTEM_EVENT_PRESENTERS];
        expect(
            presenter.summary({
                data: { direction: 'inbound', operation: 'send', outcome: 'success', durationMs: 42 },
                correlation: {},
            }),
        ).toBe('[a2a] inbound send ok 42ms');
        if (presenter.outcome.support !== 'derived') throw new Error('expected a derived outcome');
        expect(presenter.outcome.derive({ data: { outcome: 'refused' }, correlation: {} })).toBe('refused');
    });

    test('metadata-only projection keeps structural fields and drops body, token and URL keys', () => {
        const normalized = normalizeSystemEventPayload(requireEntry('a2a.request.completed'), {
            direction: 'outbound',
            operation: 'send',
            outcome: 'failed',
            durationMs: 12,
            member: 'proj-remote',
            statusCode: 500,
            body: 'secret message body',
            url: 'http://remote.example/a2a',
            token: 'bearer-secret',
        });
        expect(normalized).toEqual({
            direction: 'outbound',
            operation: 'send',
            outcome: 'failed',
            durationMs: 12,
            member: 'proj-remote',
            statusCode: 500,
        });
    });
});

describe('SYSTEM_EVENT_PRESENTERS two-sided semantic gate (R1/R8/R10)', () => {
    const docPath = join(import.meta.dir, '..', '..', '..', '..', 'docs', 'design', 'event-tracking.md');
    const doc = readFileSync(docPath, 'utf8');

    /** Isolate the §11 presenter-matrix table and extract its backticked first-column event names. */
    function section11EventNames(markdown: string): string[] {
        const start = markdown.indexOf('## 11.');
        expect(start).toBeGreaterThanOrEqual(0);
        const rest = markdown.slice(start);
        const nextSection = rest.indexOf('\n## ', 6);
        const section = nextSection === -1 ? rest : rest.slice(0, nextSection);
        const names: string[] = [];
        for (const line of section.split('\n')) {
            const match = line.match(/^\| `([^`]+)` \|/);
            if (match !== null && match[1] !== undefined) names.push(match[1]);
        }
        return names;
    }

    test('every §11 matrix event resolves to a live catalog name and vice versa', () => {
        const matrixNames = section11EventNames(doc);
        expect(matrixNames.length).toBeGreaterThan(0);
        const matrixSet = new Set(matrixNames);
        const catalogSet = new Set(SYSTEM_EVENT_NAMES);
        // Both directions — the doc cannot rot into a silent list and the catalog
        // cannot drift beyond the accepted matrix (no hard-coded count).
        const missingFromCatalog = matrixNames.filter((name) => !catalogSet.has(name));
        const missingFromMatrix = SYSTEM_EVENT_NAMES.filter((name) => !matrixSet.has(name));
        expect(missingFromCatalog).toEqual([]);
        expect(missingFromMatrix).toEqual([]);
    });

    test('agent.execution is cataloged as a diagnostic redacted entry (1505 R3)', () => {
        const entry = SYSTEM_EVENT_CATALOG.find((candidate) => candidate.name === 'agent.execution');
        expect(entry).toBeDefined();
        expect(entry?.tier).toBe('diagnostic');
        expect(entry?.payloadPolicy).toBe('redacted');
        expect(entry?.source).toBe('agent');
        // Diagnostic tier is what keeps a per-chunk event family out of the ledger by default.
        expect(SYSTEM_EVENT_DIAGNOSTIC_NAMES).toContain('agent.execution');
        expect(SYSTEM_EVENT_DEFAULT_NAMES).not.toContain('agent.execution');
    });

    test('every catalog entry resolves to a fully authored, bounded, single-outcome presenter', () => {
        for (const entry of SYSTEM_EVENT_CATALOG) {
            const presenter = SYSTEM_EVENT_PRESENTERS[entry.name as keyof typeof SYSTEM_EVENT_PRESENTERS];
            expect(presenter, entry.name).toBeDefined();
            // Authored description — never the generated `describeEvent` mangle.
            expect(presenter.description.length).toBeGreaterThan(10);
            expect(presenter.description).not.toMatch(/ lifecycle event\.$/);
            // Explicit event-specific field list, at most eight entries.
            expect(Array.isArray(presenter.fields), entry.name).toBe(true);
            expect(presenter.fields.length, entry.name).toBeLessThanOrEqual(8);
            expect(presenter.fields.length, entry.name).toBeGreaterThan(0);
            // A callable summary bound to the presenter contract.
            expect(typeof presenter.summary, entry.name).toBe('function');
            // Exactly one valid outcome branch.
            expect(presenter.outcome.support === 'derived' || presenter.outcome.support === 'unsupported').toBe(true);
            if (presenter.outcome.support === 'derived') {
                expect(typeof presenter.outcome.derive, entry.name).toBe('function');
            }
            // Invoke the summary (populated + empty data) and any derived outcome so
            // presenter bodies are exercised and cannot crash on either shape (R1).
            const input = {
                data: Object.fromEntries(presenter.fields.map((f) => [f.path, 'value'])),
                correlation: {},
            };
            expect(typeof presenter.summary(input), entry.name).toBe('string');
            expect(typeof presenter.summary({ data: null, correlation: {} }), entry.name).toBe('string');
            if (presenter.outcome.support === 'derived') {
                const derived = presenter.outcome.derive(input);
                expect(derived === undefined || typeof derived === 'string', entry.name).toBe(true);
            }
        }
    });

    test('catalog description and metadata fields come from the presenter, not a source family', () => {
        for (const entry of SYSTEM_EVENT_CATALOG) {
            const presenter = SYSTEM_EVENT_PRESENTERS[entry.name as keyof typeof SYSTEM_EVENT_PRESENTERS];
            expect(entry.description).toBe(presenter.description);
            const expectedFields = [...presenter.fields];
            for (const retainField of presenter.retain ?? []) {
                if (!expectedFields.some((f) => f.path === retainField.path)) {
                    expectedFields.push(retainField);
                }
            }
            expect(entry.metadataFields).toEqual(expectedFields);
        }
    });

    test('looksLikeOpaqueId identifies UUIDs, live- tokens, and exact identifier labels', async () => {
        const { looksLikeOpaqueId } = await import('../../src/services/event-names');
        expect(looksLikeOpaqueId('123e4567-e89b-12d3-a456-426614174000')).toBe(true);
        expect(looksLikeOpaqueId('live-abc-123')).toBe(true);
        expect(looksLikeOpaqueId('live_abc_123')).toBe(true);
        expect(looksLikeOpaqueId('eventId')).toBe(true);
        expect(looksLikeOpaqueId('rowId')).toBe(true);
        expect(looksLikeOpaqueId('runId')).toBe(true);
        expect(looksLikeOpaqueId('executionId')).toBe(true);
        expect(looksLikeOpaqueId('actionId')).toBe(true);
        expect(looksLikeOpaqueId('task-pipeline')).toBe(false);
        expect(looksLikeOpaqueId('sp:super-coder')).toBe(false);
        expect(looksLikeOpaqueId('precheck')).toBe(false);
        expect(looksLikeOpaqueId('')).toBe(false);
    });

    test('humanWorkflowTitle cleans filenames, extensions, and omits opaque identifiers', async () => {
        const { humanWorkflowTitle } = await import('../../src/services/event-names');
        expect(
            humanWorkflowTitle({ data: { workflowName: '.spur/workflows/task-pipeline.yaml' }, correlation: {} }),
        ).toBe('task-pipeline');
        expect(humanWorkflowTitle({ data: { workflowName: 'dev-plan.yml' }, correlation: {} })).toBe('dev-plan');
        expect(
            humanWorkflowTitle({ data: { workflowName: '123e4567-e89b-12d3-a456-426614174000' }, correlation: {} }),
        ).toBe('');
        expect(humanWorkflowTitle({ data: null, correlation: {} })).toBe('');
    });

    test('humanStepLabel extracts clean step names and node labels without opaque IDs', async () => {
        const { humanStepLabel } = await import('../../src/services/event-names');
        expect(humanStepLabel({ nodeLabel: 'Implement Task' })).toBe('Implement Task');
        expect(humanStepLabel({ stepName: 'verify' })).toBe('verify');
        expect(humanStepLabel({ node: '123e4567-e89b-12d3-a456-426614174000' })).toBeUndefined();
        expect(humanStepLabel(null)).toBeUndefined();
    });
});
