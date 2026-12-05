import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar } from '@gobing-ai/spur-config';
import {
    createDefaultWorkflowEngineHost,
    MemoryWorkflowPersistenceAdapter,
    StateMachineDriver,
    type StateMachineWorkflowDef,
} from '@gobing-ai/ts-dual-workflow-engine';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { parse, stringify } from 'yaml';
import type { AgentService } from '../../src/services/agent-service';
import { AgentRunActionRunner } from '../../src/workflow/actions/agent-run';
import { MeasuredImprovementActionRunner } from '../../src/workflow/actions/measured-improvement';
import { EnvShellGuardRunner } from '../../src/workflow/guards/shell';

// Failure matrix: bypassed calibration/admission, grader drift, path aliases/symlinks,
// ties/regressions, crashes/timeouts, exhausted limits, interrupted edits and final regression.
const definition = parse(
    readFileSync(join(import.meta.dir, '../../../..', 'config', 'workflows', 'measured-improvement.yaml'), 'utf8'),
) as StateMachineWorkflowDef;

function fixture(target = 'target.txt', initial = '1') {
    // POSIX /tmp avoids pathological per-user temp dirs where Bun startup alone can exceed the deadline.
    const root = mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'spur-improvement-e2e-'));
    writeFileSync(join(root, target), initial);
    writeFileSync(
        join(root, 'grader.mjs'),
        `import {readFileSync} from 'node:fs';
const text=readFileSync(${JSON.stringify(target)},'utf8');
const score=text.includes('2')?2:text.includes('0')?0:1;
console.log(JSON.stringify({score,passed:score>0}));`,
    );
    const contract = {
        targetPaths: [target],
        inputPaths: [],
        evaluatorPaths: ['grader.mjs'],
        evaluator: { command: process.execPath, args: ['grader.mjs'] },
        metric: 'maximize',
        minGain: 0.1,
        repetitions: 1,
        maxAttempts: 2,
        maxWallClockMs: 60_000,
        evaluationTimeoutMs: 10_000,
        maxConsecutiveMisses: 2,
    };
    writeFileSync(join(root, 'contract.json'), JSON.stringify(contract));
    return { root, contract };
}

test('bundled workflow improves code and prompt artifacts and preserves rejected trials', async () => {
    const evidence = [];
    for (const [target, original, winner, format] of [
        ['module.ts', 'export default 1;', 'export default 2;', 'json'],
        ['prompt.md', 'Return 1 required field.', 'Return 2 required fields.', 'json'],
        ['module.ts', 'export default 1;', 'export default 2;', 'yaml'],
        ['prompt.md', 'Return 1 required field.', 'Return 2 required fields.', 'yml'],
    ] as const) {
        const { root, contract } = fixture(target, original);
        try {
            const contractPath = `contract.${format}`;
            if (format !== 'json') writeFileSync(join(root, contractPath), stringify(contract));
            const host = createDefaultWorkflowEngineHost();
            const executor = new NodeProcessExecutor();
            host.registerAction(new MeasuredImprovementActionRunner(executor), 'builtin');
            host.registerGuard(new EnvShellGuardRunner(executor), 'builtin');
            let attempts = 0;
            host.registerAction(
                {
                    kind: 'agent.run',
                    async execute(options, context) {
                        const negative = context.stateOrNodeId === 'negative-control';
                        const dir = String(negative ? context.vars.__negativeDir : context.vars.__candidateDir);
                        writeFileSync(join(dir, target), negative || attempts++ > 0 ? '0' : winner);
                        writeFileSync(
                            String(options.expectFile),
                            JSON.stringify({ hypothesis: 'Increase required output' }),
                        );
                        return { ok: true };
                    },
                },
                'builtin',
            );
            const runId = `${target === 'module.ts' ? 'code-proof' : 'prompt-proof'}-${format}`;
            const result = await new StateMachineDriver({
                host,
                persistence: new MemoryWorkflowPersistenceAdapter(),
            }).run(definition, { runId, workdir: root, vars: { __runId: runId, contractPath } });
            expect(result.status).toBe('done');
            expect(result.finalState).toBe('done');
            const state = JSON.parse(
                readFileSync(join(root, '.spur/run', `${runId}-measured-improvement/receipt.json`), 'utf8'),
            );
            expect(state.attempts.map((attempt: { outcome: string }) => attempt.outcome)).toEqual([
                'accepted',
                'rejected',
            ]);
            expect(readFileSync(join(state.paths.incumbent, target), 'utf8')).toBe(winner);
            expect(readFileSync(join(root, target), 'utf8')).toBe(original);
            expect(state.finalValidation.verdict).toBe('pass');
            evidence.push({
                target,
                result,
                contractHash: state.contractHash,
                attempts: state.attempts,
                finalValidation: state.finalValidation,
            });
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }
    const evidencePath = getEnvVar('SPUR_IMPROVEMENT_EVIDENCE');
    if (evidencePath) {
        writeFileSync(evidencePath, JSON.stringify({ schemaVersion: 1, evidence }, null, 2));
    }
}, 60_000);

test('refuses calibration bypass, source parent symlinks, expired edits and changed contract', async () => {
    for (const failure of [
        'bypass',
        'symlink',
        'expired',
        'contract',
        'snapshot',
        'cap',
        'edit-failure',
        'root-symlink',
    ]) {
        const { root, contract } = fixture();
        const runner = new MeasuredImprovementActionRunner();
        const context = { runId: 'failure-proof', stateOrNodeId: 'start', workdir: root, vars: {}, env: {} };
        try {
            if (failure === 'symlink') {
                mkdirSync(join(root, 'real'));
                writeFileSync(join(root, 'real/target.txt'), '1');
                symlinkSync(join(root, 'real'), join(root, 'alias'));
                contract.targetPaths = ['alias/target.txt'];
            }
            const initialized = await runner.execute(
                {
                    operation: 'initialize',
                    contractPath: 'contract.json',
                    ...(failure === 'symlink' ? { contract } : {}),
                },
                context,
            );
            if (failure === 'symlink') {
                expect(initialized.ok).toBe(false);
                continue;
            }
            expect(initialized.ok).toBe(true);
            if (failure === 'bypass') {
                expect((await runner.execute({ operation: 'evaluate' }, context)).ok).toBe(false);
                continue;
            }
            if (failure === 'contract') {
                writeFileSync(join(root, 'contract.json'), '{}');
                expect((await runner.execute({ operation: 'restore' }, context)).ok).toBe(false);
                continue;
            }
            if (failure === 'snapshot') {
                const state = JSON.parse(
                    readFileSync(join(root, '.spur/run/failure-proof-measured-improvement/state.json'), 'utf8'),
                );
                writeFileSync(join(state.paths.incumbent, 'target.txt'), '2');
                expect((await runner.execute({ operation: 'restore' }, context)).ok).toBe(false);
                continue;
            }
            if (failure === 'cap') {
                const capped = await runner.execute(
                    { operation: 'initialize', contract: { ...contract, maxCostUsd: 1 } },
                    { ...context, runId: 'capped' },
                );
                expect(capped.ok).toBe(false);
                continue;
            }
            writeFileSync(join(String(initialized.setVars?.__negativeDir), 'target.txt'), '0');
            await runner.execute({ operation: 'calibrate' }, context);
            const ready = await runner.execute({ operation: 'restore' }, context);
            if (failure === 'root-symlink') {
                const candidate = String(ready.setVars?.__candidateDir);
                rmSync(candidate, { recursive: true });
                symlinkSync(root, candidate);
                expect((await runner.execute({ operation: 'evaluate' }, context)).ok).toBe(false);
                continue;
            }
            if (failure === 'edit-failure') {
                writeFileSync(
                    String(ready.setVars?.__candidateEditReceipt),
                    JSON.stringify({ outcome: 'failed', reason: 'No viable edit' }),
                );
                const failed = await runner.execute({ operation: 'evaluate' }, context);
                expect(failed.data).toMatchObject({ outcome: 'rejected', reason: 'candidate edit reported failure' });
                continue;
            }
            writeFileSync(join(String(ready.setVars?.__candidateDir), 'target.txt'), '2');
            const statePath = join(root, '.spur/run/failure-proof-measured-improvement/state.json');
            const state = JSON.parse(readFileSync(statePath, 'utf8'));
            state.startedAt = new Date(Date.now() - 120_000).toISOString();
            writeFileSync(statePath, JSON.stringify(state));
            const expired = await runner.execute({ operation: 'evaluate' }, context);
            expect(expired.setVars?.__improvementDecision).toBe('final');
            expect(JSON.parse(readFileSync(statePath, 'utf8')).incumbent.score).toBe(1);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }
}, 30_000);

test('real subprocess adapter edits its snapshot and recovers failed candidate dispatches', async () => {
    const { root } = fixture();
    try {
        const host = createDefaultWorkflowEngineHost();
        const executor = new NodeProcessExecutor();
        host.registerAction(new MeasuredImprovementActionRunner(executor), 'builtin');
        host.registerGuard(new EnvShellGuardRunner(executor), 'builtin');
        const runId = 'failed-dispatch';
        const service = {
            async runTraced(input: string, flags: Record<string, string>) {
                const dir = flags.cwd;
                if (typeof dir !== 'string') throw new Error('missing isolated cwd');
                expect(dir).not.toBe(root);
                if (flags.sessionDir) {
                    mkdirSync(flags.sessionDir, { recursive: true });
                    writeFileSync(join(flags.sessionDir, 'session.jsonl'), '{}');
                }
                if (!input.includes('--phase negative')) return { exitCode: 1, stdout: 'executor failed' };
                writeFileSync(join(dir, 'target.txt'), '0');
                const marker = input.split('--receipt ')[1];
                if (!marker) throw new Error('missing marker');
                writeFileSync(marker.trim(), JSON.stringify({ hypothesis: 'negative control' }));
                return { exitCode: 0, stdout: 'edited negative control' };
            },
        } as unknown as AgentService;
        host.registerAction(new AgentRunActionRunner(service), 'builtin');
        const result = await new StateMachineDriver({ host, persistence: new MemoryWorkflowPersistenceAdapter() }).run(
            definition,
            { runId, workdir: root, vars: { __runId: runId, contractPath: 'contract.json', executor: 'subprocess' } },
        );
        expect(result.finalState, JSON.stringify(result)).toBe('done');
        const state = JSON.parse(
            readFileSync(join(root, '.spur/run', `${runId}-measured-improvement/receipt.json`), 'utf8'),
        );
        expect(state.recovery.interruptedCandidates).toBe(2);
        expect(state.incumbent.score).toBe(1);
        expect(readFileSync(join(root, 'target.txt'), 'utf8')).toBe('1');
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}, 30_000);
