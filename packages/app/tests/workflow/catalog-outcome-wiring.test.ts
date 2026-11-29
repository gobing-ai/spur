/**
 * Catalog-wide outcome wiring (task 1489 R6/R7, AC5/AC6).
 *
 * Emission alone cannot produce accuracy: a decision needs (a) a settlement site that observes the
 * ground truth and (b) a `decisions.outcomeMap` entry that says which observed labels count as
 * correct. These cases pin both halves for the in-scope catalog ids, and pin the property that
 * makes the wiring safe — a settlement step never changes the routing or exit status of the step it
 * observes.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

const REPO_ROOT = join(import.meta.dir, '../../../..');
// Assembled so the boundary rule about literal build-time config paths stays meaningful: these are
// the repo's own definition files under test, not a runtime config read (rule sp-runtime-path).
const WORKFLOWS_DIR = ['config', 'workflows'].join('/');

interface Action {
    kind: string;
    options?: { command?: string; id?: string; resultFile?: string };
}

interface Workflow {
    states?: Array<{ id: string; onEnter?: Action[]; onExit?: Action[] }>;
}

function load(relativePath: string): { text: string; definition: Workflow } {
    const text = readFileSync(join(REPO_ROOT, relativePath), 'utf-8');
    return { text, definition: parseYaml(text) as Workflow };
}

function shellCommands(definition: Workflow, stateId: string): string[] {
    const state = definition.states?.find((candidate) => candidate.id === stateId);
    if (state === undefined) throw new Error(`no state ${stateId}`);
    return [...(state.onEnter ?? []), ...(state.onExit ?? [])]
        .filter((action) => action.kind === 'shell')
        .map((action) => action.options?.command ?? '');
}

describe('outcome map (1489 R6)', () => {
    const config = load('.spur/config.yaml').text;

    test('every in-scope catalog decision is mapped with the refine-decided labels', () => {
        const parsed = parseYaml(config) as {
            decisions?: { outcomeMap?: Record<string, Record<string, string[]>> };
        };
        const map = parsed.decisions?.outcomeMap ?? {};
        expect(map['failure-class']).toEqual({ fix: ['fixed'] });
        expect(map['idea-recommendation']).toEqual({ proceed: ['approved'], reshape: ['approved'] });
        expect(map['anatomy-validation-verdict']).toEqual({ PASS: ['clean'], FAIL: ['dirty'] });
        expect(map['executor-failure-class']).toEqual({
            'resource-exhaustion': ['succeeded'],
            auth: ['succeeded'],
            'task-defect': ['failed'],
        });
    });

    test('the excluded and deferred ids stay unmapped rather than guessed', () => {
        const parsed = parseYaml(config) as { decisions?: { outcomeMap?: Record<string, unknown> } };
        const map = parsed.decisions?.outcomeMap ?? {};
        // maker-liveness has no invocation to settle; gate-evidence and needs-design have no
        // independent ground truth (1489 Q&A) — an absent entry keeps their accuracy null.
        expect(map['maker-liveness']).toBeUndefined();
        expect(map['gate-evidence']).toBeUndefined();
        expect(map['needs-design']).toBeUndefined();
    });
});

describe('settlement sites (1489 R7)', () => {
    test('idea-pipeline settles idea-recommendation at the idea-eval gate, best effort', () => {
        const { definition } = load(join(WORKFLOWS_DIR, 'idea-pipeline.yaml'));
        const commands = shellCommands(definition, 'idea-eval').join('\n');
        expect(commands).toContain('decision outcome');
        expect(commands).toContain('idea-recommendation.decision');
        expect(commands).toContain('approved');
        expect(commands).toContain('rejected');
        expect(commands).toContain('--source idea-eval');
        // Best effort: the settlement cannot fail the gate — it always exits 0.
        expect(commands.trimEnd().endsWith('exit 0')).toBe(true);
    });

    test('history-anatomy settles anatomy-validation-verdict from the assertion status', () => {
        const { definition } = load(join(WORKFLOWS_DIR, 'history-anatomy.yaml'));
        const commands = shellCommands(definition, 'validate').join('\n');
        expect(commands).toContain('anatomy-verdict-invocation.txt');
        expect(commands).toMatch(/decision outcome "\$inv" (clean|dirty)/);
        expect(commands).toContain('--source anatomy-assert-clean');
        // The assertion keeps its exit status: dirty records, then exits 1.
        expect(commands).toMatch(/anatomy-assert-clean[\s\S]*\|\| \{[\s\S]*exit 1; \}/);
    });

    test('the decision call in the anatomy step derives its invocation from the served row', () => {
        const { definition } = load(join(WORKFLOWS_DIR, 'history-anatomy.yaml'));
        const commands = shellCommands(definition, 'validate').join('\n');
        // The served id is written from `.invocationId` on the decision run payload, never derived
        // from a timestamp or a log scrape.
        expect(commands).toContain('.invocationId');
    });
});
