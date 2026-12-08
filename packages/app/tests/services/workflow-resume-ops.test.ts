import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoordinationRunDao, createMigratedDb, RunDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { ValidationError } from '@gobing-ai/ts-utils';
import {
    createA2aContinuationReceiver,
    createA2aLocalContinuationReceiver,
} from '../../src/services/a2a-member-transport';
import { A2aTaskService } from '../../src/services/a2a-task-service';
import type { AgentService } from '../../src/services/agent-service';
import { InboxService } from '../../src/services/inbox-service';
import type { RuleService } from '../../src/services/rule-service';
import { WorkflowEngineFactory } from '../../src/services/workflow-engine-factory';
import { WorkflowResumeOps } from '../../src/services/workflow-resume-ops';
import { WorkflowRunOps } from '../../src/services/workflow-run-ops';
import type { WorkflowAppService, WorkflowAppServiceContext } from '../../src/services/workflow-service';
import { rowToTraceEntry } from '../../src/services/workflow-trace-projection';
import { readWorkItem, receiptPath, type WorkItemReceipt } from '../../src/workflow/receipt';
import { buildStepProfile } from '../../src/workflow/step-profile';

// WorkflowResumeOps holds `workflow continue` and the read-only pending-gate inspection. The
// answer-flag check goes back through the owning service's public `pendingGate`, so a host that
// forwards to this collaborator makes that routing observable.

let dir: string;
let wfPath: string;
let runOps: WorkflowRunOps;
let resume: WorkflowResumeOps;
let gateLookups: string[];
let getDb: WorkflowAppServiceContext['getDb'];

const CONFIRM_GATE = `name: confirm-gate
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: note
        options:
          message: go
  - id: gate
    pause: true
    onEnter:
      - kind: hitl.confirm
        options:
          prompt: "Approve?"
  - id: done
transitions:
  - from: start
    to: gate
    guard: { kind: always }
  - from: gate
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

const HOST_AGENT = `name: host-agent
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: agent.run
        options:
          role: coder
          input: implement the task
  - id: done
transitions:
  - from: start
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

const TWO_HOST_STAGES = `name: two-host-stages
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: agent.run
        options:
          role: coder
          input: implement the task
  - id: review
    onEnter:
      - kind: agent.run
        options:
          role: reviewer
          input: review the implementation
  - id: done
transitions:
  - from: start
    to: review
    guard: { kind: always }
  - from: review
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

const LOCAL_INPUT_GATE = `name: local-input-gate
kind: state-machine
initialState: ask
states:
  - id: ask
    pause: true
    onEnter:
      - kind: hitl.input
        options:
          prompt: "Which branch?"
  - id: done
transitions:
  - from: ask
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

const LOCAL_TWO_INPUT_GATES = `name: local-two-input-gates
kind: state-machine
initialState: first
states:
  - id: first
    pause: true
    onEnter:
      - kind: hitl.input
        options:
          prompt: "First answer?"
  - id: second
    pause: true
    onEnter:
      - kind: hitl.input
        options:
          prompt: "Second answer?"
  - id: done
transitions:
  - from: first
    to: second
    guard: { kind: always }
  - from: second
    to: done
    guard: { kind: always }
terminalStates:
  - done
`;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'spur-wf-resume-ops-'));
    const wfDir = join(dir, '.spur', 'workflows');
    mkdirSync(wfDir, { recursive: true });
    wfPath = join(wfDir, 'confirm-gate.yaml');
    writeFileSync(wfPath, CONFIRM_GATE);
    let db: ReturnType<typeof createMigratedDb> | undefined;
    const ctx = {
        cwd: dir,
        getDb: async () => {
            db ??= createMigratedDb({ url: ':memory:' });
            return db;
        },
        agentService: () => ({ run: async () => 0 }) as unknown as AgentService,
        ruleService: () => ({ evaluate: async () => ({ exitCode: 0, findings: [] }) }) as unknown as RuleService,
        hitlResponder: () => ({ respond: async () => ({ value: 'yes' }) }),
    } as WorkflowAppServiceContext;
    getDb = ctx.getDb;
    const engine = new WorkflowEngineFactory(ctx);
    runOps = new WorkflowRunOps(ctx, engine);
    gateLookups = [];
    const host = {
        pendingGate: (runId: string) => {
            gateLookups.push(runId);
            return resume.pendingGate(runId);
        },
    } as unknown as WorkflowAppService;
    resume = new WorkflowResumeOps(host, ctx, engine, runOps);
});

afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
});

describe('WorkflowResumeOps', () => {
    test('pendingGate names the paused confirm gate; unknown and terminal runs have none', async () => {
        expect((await runOps.run(wfPath, { runId: 'rs-1' })).status).toBe('paused');
        expect(await resume.pendingGate('rs-1')).toEqual({
            stateId: 'gate',
            kind: 'hitl.confirm',
            answerVar: '__hitlAnswer',
        });
        expect(await resume.pendingGate('no-such-run')).toBeNull();
    });

    test('continuePaused refuses a run that is not paused or interrupted', async () => {
        await expect(resume.continuePaused('no-such-run')).rejects.toThrow('is not resumable (status: missing)');
    });

    test('an answer flag mismatched to the gate kind is refused via host.pendingGate before resuming', async () => {
        await runOps.run(wfPath, { runId: 'rs-2' });
        await expect(resume.continuePaused('rs-2', { answerText: 'free text' })).rejects.toBeInstanceOf(
            ValidationError,
        );
        await expect(resume.continuePaused('rs-2', { answerText: 'x', hitlAnswer: 'yes' })).rejects.toThrow('not both');
        expect(gateLookups).toEqual(['rs-2']);
        // The run is still paused at the gate after the refusals.
        expect((await resume.pendingGate('rs-2'))?.stateId).toBe('gate');
    });

    // 1543 R3: a run waiting on a workflow-eval request is refused before any mutation until its
    // sealed request and bound receipt are valid.
    test('a pending workflow-eval measurement without a valid request/receipt is refused and stays paused', async () => {
        await runOps.run(wfPath, { runId: 'rs-m' });
        const stateDir = join(dir, '.spur', 'run', 'rs-m-measured-improvement');
        mkdirSync(stateDir, { recursive: true });
        writeFileSync(
            join(stateDir, 'state.json'),
            JSON.stringify({
                pendingMeasurement: {
                    kind: 'workflow-eval-measurement',
                    requestId: `wer_${'0'.repeat(32)}`,
                    requestHash: '0'.repeat(64),
                    requestPath: join(stateDir, 'measurements', '1', 'request.json'),
                },
            }),
        );
        await expect(resume.continuePaused('rs-m', { hitlAnswer: 'yes' })).rejects.toThrow(
            'Cannot resume run "rs-m" (request-missing)',
        );
        expect((await resume.pendingGate('rs-m'))?.stateId).toBe('gate');
    });

    test('a matching --answer resumes the paused run to its terminal state', async () => {
        await runOps.run(wfPath, { runId: 'rs-3' });
        const resumed = await resume.continuePaused('rs-3', { hitlAnswer: 'yes' });
        expect(resumed.status).toBe('done');
        expect(resumed.finalState).toBe('done');
        expect(gateLookups).toEqual(['rs-3']);
        expect(await resume.pendingGate('rs-3')).toBeNull();
    });

    // 1319 R8 on a real paused row (`runs.updated_at` is INTEGER epoch ms — the shape a string-only
    // parser silently dropped). Failure modes: a stale paused run goes unlabelled; a fresh or
    // terminal one gets labelled; the hint stops naming `workflow continue`; the profile misses
    // hostMs or grows it on a node that never paused.
    test('a paused run past its budget is labelled stalled with the resume hint; the label is derived', async () => {
        await runOps.run(wfPath, { runId: 'rs-4' });
        const before = await new RunDao(await getDb()).traceRowById('rs-4');
        if (before === undefined) throw new Error('run row missing');
        const pausedSince = Number(before.updated_at);
        expect(Number.isFinite(pausedSince)).toBe(true);

        const stale = rowToTraceEntry(before, dir, pausedSince + 2 * 60 * 60 * 1000);
        expect(stale.status).toBe('paused');
        expect(stale.stalled).toBe(true);
        expect(stale.stalledMs).toBe(2 * 60 * 60 * 1000);
        expect(stale.nextAction).toEqual({
            label: 'Resume stalled run',
            kind: 'command',
            value: 'spur workflow continue rs-4',
        });
        expect(rowToTraceEntry(before, dir, pausedSince + 1000).stalled).toBeUndefined();

        // The label never mutated the run: it still resumes, and a finished run is never stalled.
        expect((await resume.continuePaused('rs-4', { hitlAnswer: 'yes' })).status).toBe('done');
        const after = await new RunDao(await getDb()).traceRowById('rs-4');
        if (after === undefined) throw new Error('run row missing');
        expect(rowToTraceEntry(after, dir, pausedSince + 10 * 60 * 60 * 1000).stalled).toBeUndefined();
    });

    test('the step profile folds measured host pauses into hostMs on the paused action row only', () => {
        const profile = buildStepProfile({
            workflow: 'confirm-gate',
            windowSec: 3600,
            runs: [
                {
                    runId: 'rs-5',
                    events: [
                        { kind: 'action', node: 'gate', actionKind: 'hitl.confirm', durationMs: 2 },
                        { kind: 'action', node: 'gate', actionKind: 'agent.run', durationMs: 2 },
                        { kind: 'action', node: 'gate', actionKind: 'shell', durationMs: 3 },
                        { kind: 'action', node: 'start', actionKind: 'note', durationMs: 1 },
                    ],
                    hostPauses: [
                        { node: 'gate', action: 'hitl.confirm', hostDurationMs: 60_000 },
                        { node: 'gate', action: 'hitl.confirm', hostDurationMs: 5_000 },
                        // A legacy record without `action` was an agent.run pause.
                        { node: 'gate', hostDurationMs: 7_000 },
                    ],
                },
            ],
        });
        const gate = (kind: string) => profile.rows.find((row) => row.node === 'gate' && row.actionKind === kind);
        expect(gate('hitl.confirm')?.hostMs).toBe(65_000);
        // The sibling action of the same node never inherits another action's pause.
        expect(gate('agent.run')?.hostMs).toBe(7_000);
        expect(gate('shell')?.hostMs).toBeUndefined();
        expect(profile.rows.find((row) => row.node === 'start')?.hostMs).toBeUndefined();
    });
});

// 1555 R11: an inline receipt is the same evidence a receipt FILE carries, so it takes the same
// checks. Each refusal below must leave the paused run and the run directory untouched — a refused
// continue that still writes a receipt would leave completion evidence for work that never happened.
describe('inline work-item receipt at the resume boundary (1555 R11)', () => {
    const hostReceipt = (overrides: Partial<WorkItemReceipt> = {}): WorkItemReceipt => ({
        runId: 'rs-h',
        state: 'start',
        executor: 'host',
        outcome: 'done',
        startedAt: '2026-12-07T10:00:00.000Z',
        finishedAt: '2026-12-07T10:05:00.000Z',
        files: [],
        reason: null,
        ...overrides,
    });

    /** A run paused on a real host `agent.run` stage, with the work item the pause wrote. */
    async function pausedHostRun(runId: string): Promise<void> {
        const hostPath = join(dir, '.spur', 'workflows', 'host-agent.yaml');
        writeFileSync(hostPath, HOST_AGENT);
        const result = await runOps.run(hostPath, { runId, vars: { executor: 'host' } });
        expect(result.status).toBe('paused');
    }

    test('a valid inline receipt resumes the stage and persists the canonical receipt file', async () => {
        await pausedHostRun('rs-h');
        const resumed = await resume.continuePaused('rs-h', { receipt: hostReceipt() });
        expect(resumed.status).toBe('done');
        const persisted = receiptPath(dir, 'rs-h', 'start');
        expect(existsSync(persisted)).toBe(true);
        const body = JSON.parse(readFileSync(persisted, 'utf8')) as WorkItemReceipt;
        expect(body).toMatchObject({ runId: 'rs-h', state: 'start', executor: 'host', outcome: 'done' });
    });

    test('a real engine resume settles action-correlated evidence before the next host stage', async () => {
        const path = join(dir, '.spur', 'workflows', 'two-host-stages.yaml');
        writeFileSync(path, TWO_HOST_STAGES);
        const first = await runOps.run(path, { runId: 'rs-host-chain', vars: { executor: 'host' } });
        expect(first.status).toBe('paused');
        const evidence = join(dir, 'evidence', 'start-review.md');
        mkdirSync(join(dir, 'evidence'), { recursive: true });
        writeFileSync(evidence, 'Verdict: PASS\n');
        const resumed = await resume.continuePaused('rs-host-chain', {
            receipt: hostReceipt({ runId: 'rs-host-chain', files: ['evidence/start-review.md'] }),
        });
        expect(resumed.status).toBe('paused');
        const next = await readWorkItem(createNodeFileSystem(), dir, 'rs-host-chain');
        expect(next?.state).toBe('review');
        const handoffDir = join(dir, '.spur', 'run', 'rs-host-chain', 'handoffs');
        const settledName = readdirSync(handoffDir).find((name) => name.endsWith('.settled.json'));
        expect(settledName).toBeString();
        const settledPath = join(handoffDir, settledName as string);
        const settled = JSON.parse(readFileSync(settledPath, 'utf8')) as Record<string, unknown>;
        expect(settled).toMatchObject({ state: 'start', outcome: 'done', verdict: 'PASS' });
        expect(typeof settled.actionId).toBe('string');
        expect(next?.inputs.some((input) => input.path.endsWith(settledName as string))).toBe(true);
    });

    test('a local A2A answer resumes the real engine without card/HTTP transport', async () => {
        const path = join(dir, '.spur', 'workflows', 'local-input-gate.yaml');
        writeFileSync(path, LOCAL_INPUT_GATE);
        const first = await runOps.run(path, { runId: 'rs-local-engine' });
        expect(first.status).toBe('paused');
        const local = {
            instanceId: 'proj-local',
            localId: 'local',
            executor: 'codex',
            enabled: true,
            writeCapable: false,
            capabilityState: 'unavailable' as const,
        };
        const inbox = new InboxService({ getDb });
        const original = (
            await inbox.send({
                from: 'spur',
                to: local.instanceId,
                body: 'Which branch?',
                requestKey: 'local-engine/original',
            })
        ).message;
        const localContext = original.contextId;
        if (localContext === null) throw new Error('local protocol send did not create a context');
        const coordination = new CoordinationRunDao(await getDb());
        await coordination.insertStart({
            specId: local.instanceId,
            agentKind: 'local',
            processId: null,
            runId: 'local-coordination-run',
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [original.id],
        });
        await createNodeFileSystem(dir).writeFile(
            join(dir, '.spur', 'run', 'local-coordination-run', 'input-required.json'),
            JSON.stringify({
                prompt: 'Which branch?',
                contextId: localContext,
                taskId: original.id,
                memberId: local.instanceId,
                round: 1,
                runId: 'local-coordination-run',
                workflowRunId: 'rs-local-engine',
            }),
        );
        const answer = await inbox.reply(original.id, local.instanceId, 'main');
        const localReceiver = createA2aLocalContinuationReceiver({
            fs: createNodeFileSystem(dir),
            runDir: join(dir, '.spur', 'run'),
            getDb,
            workflow: {
                continuePaused: (workflowRunId, options) => resume.continuePaused(workflowRunId, options),
            },
        });
        const receiver = createA2aContinuationReceiver({
            getDb,
            members: async () => [local],
            transport: {
                resumeInputForMessage: async () => {
                    throw new Error('local path used HTTP');
                },
            },
            local: localReceiver,
        });
        await receiver({
            member: local,
            original,
            answer,
            answerText: answer.body,
            contextId: localContext,
            round: 1,
            handle: {
                prompt: 'Which branch?',
                contextId: localContext,
                taskId: original.id,
                memberId: local.instanceId,
                round: 1,
                runId: 'local-coordination-run',
                workflowRunId: 'rs-local-engine',
            },
        });
        expect((await coordination.getByRunId('local-coordination-run'))?.status).toBe('exited');
        expect(await resume.pendingGate('rs-local-engine')).toBeNull();
        expect((await inbox.get(answer.id))?.status).toBe('delivered');
        expect((await inbox.thread(original.id)).some((row) => row.fromId === local.instanceId)).toBe(true);
    });

    test('a local A2A answer keeps the same task/context across two engine questions and restart replay', async () => {
        const path = join(dir, '.spur', 'workflows', 'local-two-input-gates.yaml');
        writeFileSync(path, LOCAL_TWO_INPUT_GATES);
        const first = await runOps.run(path, { runId: 'rs-local-two' });
        expect(first.status).toBe('paused');
        const local = {
            instanceId: 'proj-local-two',
            localId: 'local-two',
            executor: 'codex',
            enabled: true,
            writeCapable: false,
            capabilityState: 'unavailable' as const,
        };
        const inbox = new InboxService({ getDb });
        const original = (
            await inbox.send({
                from: 'spur',
                to: local.instanceId,
                body: 'First answer?',
                requestKey: 'local-two/original',
            })
        ).message;
        const contextId = original.contextId;
        if (contextId === null) throw new Error('local protocol send did not create a context');
        const coordinationRunId = 'local-two-coordination';
        await new CoordinationRunDao(await getDb()).insertStart({
            specId: local.instanceId,
            agentKind: 'local',
            processId: null,
            runId: coordinationRunId,
            generation: 1,
            startedAt: new Date().toISOString(),
            messageIds: [original.id],
        });
        const handlePath = join(dir, '.spur', 'run', coordinationRunId, 'input-required.json');
        await createNodeFileSystem(dir).writeFile(
            handlePath,
            JSON.stringify({
                prompt: 'First answer?',
                contextId,
                taskId: original.id,
                memberId: local.instanceId,
                round: 1,
                runId: coordinationRunId,
                workflowRunId: 'rs-local-two',
            }),
        );
        const localReceiver = createA2aLocalContinuationReceiver({
            fs: createNodeFileSystem(dir),
            runDir: join(dir, '.spur', 'run'),
            getDb,
            workflow: {
                continuePaused: (workflowRunId, options) => resume.continuePaused(workflowRunId, options),
                pendingGate: (workflowRunId) => resume.pendingGate(workflowRunId),
            },
        });
        const tasks = new A2aTaskService({
            getDb,
            fs: createNodeFileSystem(dir),
            runDir: join(dir, '.spur', 'run'),
            cwd: dir,
            members: async () => [local],
            continueTask: localReceiver,
        });
        const firstAnswer = await tasks.send(local, {
            messageId: 'local-two/answer-one',
            from: 'spur',
            body: 'main',
            taskId: original.id,
            contextId,
        });
        expect(firstAnswer.state).toBe('TASK_STATE_INPUT_REQUIRED');
        expect(firstAnswer.task).toMatchObject({ id: original.id, contextId });
        expect(JSON.parse(readFileSync(handlePath, 'utf8'))).toMatchObject({
            round: 2,
            prompt: 'the member needs input',
        });

        const restarted = new A2aTaskService({
            getDb,
            fs: createNodeFileSystem(dir),
            runDir: join(dir, '.spur', 'run'),
            cwd: dir,
            members: async () => [local],
            continueTask: localReceiver,
        });
        const duplicate = await restarted.send(local, {
            messageId: 'local-two/answer-one',
            from: 'spur',
            body: 'main',
            taskId: original.id,
            contextId,
        });
        expect(duplicate.state).toBe('TASK_STATE_INPUT_REQUIRED');
        expect(JSON.parse(readFileSync(handlePath, 'utf8'))).toMatchObject({ round: 2 });

        const secondAnswer = await restarted.send(local, {
            messageId: 'local-two/answer-two',
            from: 'spur',
            body: 'release',
            taskId: original.id,
            contextId,
        });
        expect(secondAnswer.state).toBe('TASK_STATE_COMPLETED');
        expect(secondAnswer.task).toMatchObject({ id: original.id, contextId });
        expect(await new InboxService({ getDb }).thread(original.id)).toHaveLength(4);
    });

    test('a receipt file outside the pinned launch workspace is refused before it is read or persisted', async () => {
        await pausedHostRun('rs-foreign');
        const foreign = mkdtempSync(join(tmpdir(), 'spur-foreign-receipt-'));
        try {
            const path = join(foreign, 'receipt.json');
            writeFileSync(path, JSON.stringify(hostReceipt({ runId: 'rs-foreign' })));
            await expect(resume.continuePaused('rs-foreign', { answerText: path })).rejects.toThrow(
                /outside the pinned launch workspace/,
            );
            expect(existsSync(receiptPath(dir, 'rs-foreign', 'start'))).toBe(false);
            expect((await resume.pendingGate('rs-foreign'))?.stateId).toBe('start');
        } finally {
            rmSync(foreign, { recursive: true, force: true });
        }
    });

    test('an inline receipt artifact outside the pinned launch workspace is refused before CAS', async () => {
        await pausedHostRun('rs-inline-foreign');
        const before = await new RunDao(await getDb()).traceRowById('rs-inline-foreign');
        if (before === undefined) throw new Error('run row missing');
        await expect(
            resume.continuePaused('rs-inline-foreign', {
                receipt: hostReceipt({ runId: 'rs-inline-foreign', files: ['../outside'] }),
            }),
        ).rejects.toThrow(/receipt artifact.*outside the pinned launch workspace/);
        expect(existsSync(receiptPath(dir, 'rs-inline-foreign', 'start'))).toBe(false);
        expect((await resume.pendingGate('rs-inline-foreign'))?.stateId).toBe('start');
        const after = await new RunDao(await getDb()).traceRowById('rs-inline-foreign');
        expect(after?.status).toBe(before.status);
        expect(after?.metadata_json).toBe(before.metadata_json);
    });

    test('concurrent inline continuations persist receipt metadata only for the CAS winner', async () => {
        await pausedHostRun('rs-race');
        const receipt = hostReceipt({ runId: 'rs-race' });
        const results = await Promise.allSettled([
            resume.continuePaused('rs-race', { receipt }),
            resume.continuePaused('rs-race', { receipt }),
        ]);
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
        expect(existsSync(receiptPath(dir, 'rs-race', 'start'))).toBe(true);
        const row = await new RunDao(await getDb()).traceRowById('rs-race');
        if (row === undefined) throw new Error('run row missing');
        const metadata = JSON.parse(row.metadata_json) as { hostPauses?: unknown[] };
        expect(metadata.hostPauses).toHaveLength(1);
    });

    test('receipt and answerText together are refused before any write', async () => {
        await pausedHostRun('rs-h2');
        await expect(
            resume.continuePaused('rs-h2', { receipt: hostReceipt({ runId: 'rs-h2' }), answerText: 'x' }),
        ).rejects.toThrow('not both');
        expect((await resume.pendingGate('rs-h2'))?.stateId).toBe('start');
        expect(existsSync(receiptPath(dir, 'rs-h2', 'start'))).toBe(false);
    });

    test('malformed inline evidence is refused before persisting a receipt', async () => {
        await pausedHostRun('rs-invalid');
        await expect(
            resume.continuePaused('rs-invalid', {
                receipt: hostReceipt({ runId: 'rs-invalid', startedAt: '1' }),
            }),
        ).rejects.toThrow(/malformed/);
        expect((await resume.pendingGate('rs-invalid'))?.stateId).toBe('start');
        expect(existsSync(receiptPath(dir, 'rs-invalid', 'start'))).toBe(false);
    });

    test('receipt and operator answer together are refused before any write', async () => {
        await pausedHostRun('rs-conflict');
        await expect(
            resume.continuePaused('rs-conflict', {
                receipt: hostReceipt({ runId: 'rs-conflict' }),
                hitlAnswer: 'yes',
            }),
        ).rejects.toThrow(/not both/);
        expect(existsSync(receiptPath(dir, 'rs-conflict', 'start'))).toBe(false);
    });

    test('a receipt for another state is refused and writes no receipt', async () => {
        await pausedHostRun('rs-h3');
        await expect(
            resume.continuePaused('rs-h3', { receipt: hostReceipt({ runId: 'rs-h3', state: 'done' }) }),
        ).rejects.toThrow(/state 'done' does not match paused state 'start'/);
        expect((await resume.pendingGate('rs-h3'))?.stateId).toBe('start');
        expect(existsSync(receiptPath(dir, 'rs-h3', 'done'))).toBe(false);
    });

    test('a non-host executor receipt cannot complete a host pause', async () => {
        await pausedHostRun('rs-h4');
        await expect(
            resume.continuePaused('rs-h4', { receipt: hostReceipt({ runId: 'rs-h4', executor: 'subprocess' }) }),
        ).rejects.toThrow(/executor 'subprocess' does not complete a host work item/);
        expect((await resume.pendingGate('rs-h4'))?.stateId).toBe('start');
        expect(existsSync(receiptPath(dir, 'rs-h4', 'start'))).toBe(false);
    });

    test('a non-done outcome is refused even when the receipt is otherwise valid', async () => {
        await pausedHostRun('rs-h5');
        await expect(
            resume.continuePaused('rs-h5', { receipt: hostReceipt({ runId: 'rs-h5', outcome: 'outcome-unknown' }) }),
        ).rejects.toThrow(/only 'done' resumes the run/);
        expect((await resume.pendingGate('rs-h5'))?.stateId).toBe('start');
    });

    test('the pause the run waits on is still the pause the work item names', async () => {
        await pausedHostRun('rs-h6');
        const item = await readWorkItem(createNodeFileSystem(), dir, 'rs-h6');
        expect(item?.state).toBe('start');
        expect((await resume.pendingGate('rs-h6'))?.stateId).toBe('start');
    });
});
