/**
 * Delegate workflow hardening (task 1607): both delegation workflows declare failure states with
 * canonical terminal reasons, probe the executor before spending a member turn, carry capability
 * requirements on the dispatch, and write the requesting task's tag through a bounded gate.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

const REPO_ROOT = join(import.meta.dir, '../../../..');
// Assembled so the boundary rule about literal build-time config paths stays meaningful.
const WORKFLOWS_DIR = ['config', 'workflows'].join('/');

interface Action {
    kind: string;
    onError?: string;
    options?: Record<string, unknown>;
}

interface Transition {
    from: string;
    to: string;
    terminalReason?: string;
    guard?: { kind: string; options?: { command?: string } };
}

interface Workflow {
    initialState?: string;
    terminalStates?: string[];
    failureStates?: string[];
    vars?: Record<string, string>;
    states?: Array<{ id: string; onEnter?: Action[] }>;
    transitions?: Transition[];
}

const load = (name: string): Workflow =>
    parseYaml(readFileSync(join(REPO_ROOT, WORKFLOWS_DIR, `${name}.yaml`), 'utf-8')) as Workflow;

const actions = (w: Workflow, stateId: string): Action[] => w.states?.find((s) => s.id === stateId)?.onEnter ?? [];
const edges = (w: Workflow, from: string): Transition[] =>
    (w.transitions ?? []).filter((transition) => transition.from === from);

for (const name of ['delegate-install-sync', 'delegate-upstream-fix']) {
    describe(`${name} hardening (1607)`, () => {
        const w = load(name);

        test('R1: declares the failure state and gives every edge into it a canonical reason', () => {
            expect(w.failureStates).toEqual(['failed']);
            const intoFailed = (w.transitions ?? []).filter((transition) => transition.to === 'failed');
            expect(intoFailed.length).toBeGreaterThan(0);
            for (const transition of intoFailed) {
                expect(['failed-check', 'failed-agent']).toContain(transition.terminalReason ?? '');
            }
        });

        test('R2: precheck probes the executor read-only and routes on its typed status', () => {
            expect(w.initialState).toBe('precheck');
            const probes = actions(w, 'precheck').filter((action) => action.kind === 'doctor.probe');
            expect(probes).toHaveLength(1);
            expect(probes[0]?.options).toMatchObject({
                resultFile: `.spur/run/\${vars.__runId}-delegate-precheck.status`,
                agent: `\${vars.member}`,
                role: 'coder',
            });
            // Only a read-only probe runs before the request: no shell side effects at entry.
            expect(actions(w, 'precheck').every((action) => action.kind === 'doctor.probe')).toBe(true);
            expect(edges(w, 'precheck').map((transition) => transition.to)).toEqual(['request', 'failed']);
            expect(edges(w, 'precheck')[0]?.guard?.options?.command).toContain('-delegate-precheck.status');
            expect(edges(w, 'precheck')[1]).toMatchObject({
                terminalReason: 'failed-check',
                guard: { kind: 'always' },
            });
        });

        test('R2: the dispatch declares its capability requirement and routes a failed turn to failed-agent', () => {
            const dispatch = actions(w, 'request').find((action) => action.kind === 'agent.run');
            expect(dispatch?.onError).toBe('continue');
            expect(dispatch?.options?.requiresCapabilities).toEqual({
                fsWrite: 'available',
                processSpawn: 'available',
            });
            expect(edges(w, 'request').map((transition) => transition.to)).toEqual(['record', 'failed']);
            expect(edges(w, 'request')[0]?.guard?.kind).toBe('action-ok');
            expect(edges(w, 'request')[1]?.terminalReason).toBe('failed-agent');
        });

        test('R3: the tag write is a bounded retried gate fed by a declared var, not a raw shell', () => {
            expect(w.vars?.targetWbs).toBe('');
            const record = actions(w, 'record');
            expect(
                record.some(
                    (action) => action.kind === 'shell' && (action.options?.command as string)?.includes('task update'),
                ),
            ).toBe(false);
            expect(
                record.some((action) => action.kind === 'file.read.into-var' && action.options?.var === 'targetWbs'),
            ).toBe(true);
            const gate = record.find((action) => action.kind === 'command.gate');
            expect(gate?.options).toMatchObject({
                id: 'record-tag',
                executable: `\${vars.spurBin}`,
                softFail: true,
                timeoutMs: 120000,
                resultFile: `.spur/run/\${vars.__runId}-record-tag.status`,
                retry: { maxAttempts: 2, delayMs: 2000, on: ['sqlite-busy', 'ENOENT', 'EBUSY', 'ENOTEMPTY'] },
            });
            expect((gate?.options?.args as string[]) ?? []).toContain(
                `delegated-to:\${vars.member}:\${vars.targetWbs}`,
            );
            expect(edges(w, 'record').map((transition) => transition.to)).toEqual(['done', 'failed']);
            expect(edges(w, 'record')[0]?.guard?.options?.command).toContain('-record-tag.status');
            expect(edges(w, 'record')[1]?.terminalReason).toBe('failed-check');
        });
    });
}
