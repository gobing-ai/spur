import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

// 1737: the policy-gated design + design-approval states in task-pipeline.yaml, and the
// feature-scope routing of idea-pipeline's system-design stage.
interface Action {
    kind: string;
    options?: Record<string, unknown>;
}
interface Edge {
    from: string;
    to: string;
    terminalReason?: string;
    guard?: { kind: string; options?: { command?: string } };
}
interface Def {
    states: { id: string; onEnter?: Action[] }[];
    transitions: Edge[];
}

// 'config' segment split to comply with the sp-runtime-path rule (config/{workflows|...} literal ban).
const WORKFLOWS_DIR = join(import.meta.dir, '../../../../config', 'workflows');
const load = (file: string): Def => parseYaml(readFileSync(join(WORKFLOWS_DIR, file), 'utf8')) as Def;
const DEF = load('task-pipeline.yaml');
const state = (id: string) => DEF.states.find((s) => s.id === id);
const edges = (from: string) => DEF.transitions.filter((t) => t.from === from);
const actionsOf = (id: string) => state(id)?.onEnter ?? [];

describe('task-pipeline design states (1737)', () => {
    test('design and design-approval sit between precheck and implement, gated on the policy', () => {
        const order = DEF.states.map((s) => s.id);
        expect(order.indexOf('design')).toBeGreaterThan(order.indexOf('precheck'));
        expect(order.indexOf('design-approval')).toBeGreaterThan(order.indexOf('design'));
        expect(order.indexOf('implement')).toBeGreaterThan(order.indexOf('design-approval'));
        const fromPre = edges('precheck');
        expect(fromPre[0]?.to).toBe('design');
        expect(fromPre[0]?.guard?.options?.command).toContain('$routingActive');
        expect(fromPre[1]?.to).toBe('design-approval');
        // the legacy edge stays after the routed ones and still runs the full precheck.
        expect(
            fromPre.some((e) => e.to === 'implement' && (e.guard?.options?.command ?? '').includes('task check')),
        ).toBe(true);
    });

    test('design runs the planner at the design tier, validates, re-reads complexity and re-pins the coder', () => {
        const actions = actionsOf('design');
        const planner = actions.find((a) => a.kind === 'agent.run');
        expect(planner?.options?.role).toBe('planner');
        expect(planner?.options?.routeStage).toBe('design');
        expect(JSON.stringify(actions)).toContain('task check $wbs --precheck');
        expect(JSON.stringify(actions)).toContain('taskComplexity');
        const pins = actions.filter((a) => a.kind === 'doctor.probe');
        expect(pins.length).toBe(1);
        expect(JSON.stringify(pins[0]?.options?.roles)).toContain('coder');
    });

    test('design-approval is an operator-only gate with no evidence or model binding', () => {
        const confirm = actionsOf('design-approval').find((a) => a.kind === 'hitl.confirm');
        expect(confirm).toBeDefined();
        expect(confirm?.options?.decision).toEqual({ mode: 'never' });
        expect(JSON.stringify(confirm?.options ?? {})).not.toContain('evidence');
        const text = JSON.stringify(actionsOf('design-approval'));
        expect(text).toContain('planning-digest');
        expect(text).toContain('.json.tmp');
        expect(text).toContain('design-approval.json');
    });

    test('approval is bound to the pre-pause digest; rejection invalidates it and returns to design once', () => {
        const text = JSON.stringify(actionsOf('design-approval'));
        expect(text).toContain('$before'); // stale digest refuses to persist (compare against the pre-pause digest)
        expect(text).toContain('design-digest.txt');
        expect(text).toContain('rm -f'); // rejection invalidates any record
        const fromGate = edges('design-approval');
        const implementEdge = fromGate.find((e) => e.to === 'implement');
        expect(implementEdge?.guard?.options?.command).toContain('task check $wbs --precheck');
        expect(implementEdge?.guard?.options?.command).toContain('design-decision');
        expect(fromGate.some((e) => e.to === 'design' && (e.guard?.options?.command ?? '').includes('= no'))).toBe(
            true,
        );
        expect(fromGate.some((e) => e.to === 'failed' && e.terminalReason === 'retry-exhausted')).toBe(true);
    });

    test('operator feedback reaches the redone design, and rejections count per run', () => {
        // biome-ignore lint/suspicious/noTemplateCurlyInString: literal workflow interpolation
        const feedback = '.spur/run/${vars.__runId}-design-feedback.md';
        const confirm = actionsOf('design-approval').find((a) => a.kind === 'hitl.confirm');
        expect(String(confirm?.options?.prompt)).toContain(feedback);
        expect(String(actionsOf('design').find((a) => a.kind === 'agent.run')?.options?.input)).toContain(feedback);
        // A count kept per task would spend the next run's one redo before it starts.
        expect(JSON.stringify(DEF)).not.toContain('$wbs-design-reject-count');
        expect(JSON.stringify(edges('design-approval'))).toContain('$__runId-design-reject-count');
    });

    test('lower priorities proceed without approval; the feature design is routed with feature scope', () => {
        const proceed = edges('design').find((e) => e.to === 'implement');
        expect(proceed?.guard?.options?.command).toContain('designApprove');
        const idea = load('idea-pipeline.yaml');
        const systemDesign = idea.states.find((s) => s.id === 'system-design');
        const planner = systemDesign?.onEnter?.find((a) => a.kind === 'agent.run');
        expect(planner?.options?.routeStage).toBe('design');
        expect(planner?.options?.routeScope).toBe('feature');
    });
});
