/**
 * 1555 R6 (F6): the escalation edges.
 *
 * A member's question is a pause, so the pipeline needs a route from EVERY stage that can ask one
 * (implement, remediate, review) into `escalate`, and the answered pause must return to the stage
 * that asked — not always to implement. Routing is proven against the LIVE definition: its own
 * onEnter shell commands and transition guards run in a staged directory, in declaration order,
 * exactly as the engine evaluates them.
 */
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { parse as parseYaml } from 'yaml';

const WORKFLOWS_DIR = join(import.meta.dir, '../../../../config', 'workflows');
const WBS = '1555';

interface ActionDef {
    kind: string;
    options?: { command?: string; path?: string; var?: string; prompt?: string };
}
interface TransitionDef {
    from: string;
    to: string;
    terminalReason?: string;
    guard?: { kind?: string; options?: { command?: string } };
}
interface TaskPipelineDef {
    vars?: Record<string, string>;
    states: { id: string; onEnter?: ActionDef[]; onExit?: ActionDef[] }[];
    transitions: TransitionDef[];
}

const DEF = parseYaml(readFileSync(join(WORKFLOWS_DIR, 'task-pipeline.yaml'), 'utf8')) as TaskPipelineDef;

const dirs: string[] = [];
function stage(
    question: string | null,
    vars: Record<string, string> = {},
): { cwd: string; vars: Record<string, string> } {
    const cwd = mkdtempSync(join(tmpdir(), 'task-escalation-'));
    dirs.push(cwd);
    mkdirSync(join(cwd, '.spur', 'run'), { recursive: true });
    if (question !== null) writeFileSync(join(cwd, '.spur', 'run', `${WBS}-question.md`), `${question}\n`);
    return { cwd, vars: { wbs: WBS, maxEscalations: '2', ...vars } };
}

function firstPassingEdge(from: string, cwd: string, vars: Record<string, string>): TransitionDef {
    for (const edge of DEF.transitions.filter((t) => t.from === from)) {
        if (edge.guard?.kind === 'always') return edge;
        if (edge.guard?.kind !== 'shell') continue;
        const run = spawnSync('/bin/sh', ['-c', edge.guard.options?.command ?? ''], {
            cwd,
            env: { ...getEnvVars(), ...vars },
            encoding: 'utf8',
        });
        if (run.status === 0) return edge;
    }
    throw new Error(`no passing edge out of ${from}`);
}

function onEnter(stateId: string): ActionDef[] {
    return DEF.states.find((s) => s.id === stateId)?.onEnter ?? [];
}

describe('1555 R6: every stage that can ask a question escalates', () => {
    test('implement, remediate and review each route to escalate on a question file', () => {
        for (const stageId of ['implement', 'remediate', 'review']) {
            const staged = stage('which branch should I target?');
            // The escalate edge must come BEFORE the stage's normal route: the engine takes the first
            // passing edge, so a later `always`/certification edge would swallow the pause. Implement
            // keeps its retry-exhausted bound first (0933 R30) — the bound is not a normal route.
            if (stageId !== 'implement') {
                expect(DEF.transitions.filter((edge) => edge.from === stageId)[0]?.to).toBe('escalate');
            }
            expect(firstPassingEdge(stageId, staged.cwd, staged.vars).to).toBe('escalate');
        }
    });

    test('no question file leaves every stage on its normal route', () => {
        const staged = stage(null);
        // implement: linear body; remediate: back to the gate. Review needs its own tokens, so it is
        // asserted by absence of the escalate edge rather than by reaching `done`.
        expect(firstPassingEdge('implement', staged.cwd, staged.vars).to).toBe('gate');
        expect(firstPassingEdge('remediate', staged.cwd, staged.vars).to).toBe('gate');
        const reviewEdges = DEF.transitions.filter((edge) => edge.from === 'review' && edge.to === 'escalate');
        expect(reviewEdges).toHaveLength(1);
        expect(reviewEdges[0]?.guard?.options?.command).toContain('$wbs-question.md');
    });

    test('an answered pause returns to the stage that asked, not always to implement', () => {
        for (const from of ['review', 'remediate']) {
            const staged = stage('answered', { __hitlInput: 'use main', __escalateReturn: from });
            expect(firstPassingEdge('escalate', staged.cwd, staged.vars).to).toBe(from);
        }
        const legacy = stage('answered', { __hitlInput: 'use main', __escalateReturn: 'implement' });
        expect(firstPassingEdge('escalate', legacy.cwd, legacy.vars).to).toBe('implement');
    });

    test('an empty answer still gives up, whatever stage asked', () => {
        for (const from of ['implement', 'remediate', 'review']) {
            const staged = stage('unanswered', { __escalateReturn: from });
            const edge = firstPassingEdge('escalate', staged.cwd, staged.vars);
            expect(edge.to).toBe('failed');
            expect(edge.terminalReason).toBe('cancelled');
        }
    });

    test('the escalate state records which stage asked, defaulting a legacy escalation to implement', () => {
        // The onEnter shell creates the origin file when the action did not write one (a subprocess
        // escalation predates the R6 contract), so the read below can never fail the state.
        const counter = onEnter('escalate').find(
            (action) => action.kind === 'shell' && (action.options?.command ?? '').includes('escalation-count'),
        );
        expect(counter?.options?.command).toContain('$wbs-question-from');
        expect(counter?.options?.command).toContain('echo implement');
        const reader = onEnter('escalate').find((action) => action.kind === 'file.read.into-var');
        expect(reader?.options?.path).toContain('question-from');
        expect(reader?.options?.var).toBe('__escalateReturn');

        const staged = stage(null);
        const command = counter?.options?.command?.replaceAll('$wbs', WBS).replaceAll('$((n + 1))', '1') ?? '';
        const run = spawnSync('/bin/sh', ['-c', command], {
            cwd: staged.cwd,
            env: { ...getEnvVars(), wbs: WBS },
            encoding: 'utf8',
        });
        expect(run.status).toBe(0);
        expect(readFileSync(join(staged.cwd, '.spur', 'run', `${WBS}-question-from`), 'utf8').trim()).toBe('implement');
    });

    test('the pipeline declares the escalation-return var', () => {
        expect(DEF.vars?.__escalateReturn).toBe('');
    });

    test('cleanup', () => {
        for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    });
});

// 1555 R6 follow-up: consuming the question is what stops a returning stage from re-matching its
// own question edge. It used to live in implement's onEnter, so a review or remediation answer
// re-escalated until the iteration bound (there is no per-stage escalation bound outside implement).
describe('1555 R6: one consumption point for an answered question', () => {
    const exits = (id: string): ActionDef[] =>
        (DEF.states.find((s) => s.id === id) as { onExit?: ActionDef[] } | undefined)?.onExit ?? [];

    test('escalate consumes the question, its origin marker and records the Q/A pair', () => {
        const shell = exits('escalate').find((a) => a.kind === 'shell');
        expect(shell).toBeDefined();
        const command = shell?.options?.command ?? '';
        expect(command).toContain('$wbs-escalation.md');
        expect(command).toContain('rm -f .spur/run/$wbs-question.md');
        expect(command).toContain('$wbs-question-from');
    });

    test('no stage other than escalate consumes it, so the hop owns exactly one writer', () => {
        for (const stageId of ['implement', 'remediate', 'review']) {
            const stages = DEF.states.find((s) => s.id === stageId) as { onEnter?: ActionDef[] } | undefined;
            const consumers = (stages?.onEnter ?? []).filter((a) =>
                String(a.options?.command ?? '').includes('rm -f .spur/run/$wbs-question.md'),
            );
            expect(consumers).toHaveLength(0);
        }
    });

    test('after the hop consumes it, no stage routes to escalate again', () => {
        const staged = stage('which branch should I target?', { __hitlInput: 'use main', __escalateReturn: 'review' });
        const shell = exits('escalate').find((a) => a.kind === 'shell');
        const run = spawnSync('/bin/sh', ['-c', shell?.options?.command ?? ''], {
            cwd: staged.cwd,
            env: { ...getEnvVars(), ...staged.vars },
            encoding: 'utf8',
        });
        expect(run.status).toBe(0);
        // The question is gone, so review's first edge is no longer the escalation edge.
        expect(firstPassingEdge('review', staged.cwd, staged.vars).to).not.toBe('escalate');
    });
});
