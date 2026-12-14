import { describe, expect, test } from 'bun:test';
import { Help } from 'commander';
import { createCliContext } from '../../src/context';
import { buildProgram } from '../../src/index';
import type { CommandOutput } from '../../src/output';

const PLUMBING_BY_NOUN: Record<string, readonly string[]> = {
    // A372 1595 (consent row (d)): `task record` and `task verdict` are visible now — the two
    // verbs workflow YAMLs actually call — so they no longer sit in the hidden set.
    task: [
        'verifyall-aggregate',
        'wrapup',
        'run-link',
        'diffstat',
        'batch-plan-children',
        'refresh-roster',
        'scaffold-tests',
        'migrate',
    ],
    workflow: [
        // A372 1593 (consent row (a)): `progress` became a hidden alias of
        // `trace <run-id> --view progress`, so it joins the hidden set.
        'progress',
        'commit-guard-start',
        'commit-guard-stage',
        'commit-guard-check',
        'persist-out',
        'persist-check',
        'promote-check',
        'promote-evaluate',
        'promote-resolve',
        'proposals',
        'proposal-ingest',
        'memory',
        'trial-record',
    ],
    history: [
        'anatomy-digest',
        'anatomy-check',
        'anatomy-paths',
        'anatomy-assert-clean',
        'anatomy-probe',
        'anatomy-stamp',
        'anatomy-refresh',
        'anatomy-publish',
    ],
    agent: ['dogfood-gate', 'dogfood-validate-report', 'doctor-hosts'],
    rule: ['check-shims', 'certify-coverage', 'check-coverage-cert'],
    feature: ['verify'],
    builder: [
        'build-cli',
        'build-server',
        'build-binaries',
        'bundle-config',
        'bundle-web',
        'bundle-plugins',
        'emit-board-types',
        'emit-migration-sql',
        'verify-pack',
    ],
};

const KEPT_VISIBLE_BY_NOUN: Record<string, readonly string[]> = {
    task: ['gate', 'preflight', 'batch-plan', 'record', 'verdict'],
    workflow: ['trace', 'summary', 'cost', 'profile', 'eval'],
    builder: ['check-deps'],
};

interface CmdLike {
    name(): string;
    helpInformation(): string;
    commands: CmdLike[];
}

function buildTestProgram(): CmdLike {
    const output: CommandOutput = { write: () => {}, error: () => {} };
    return buildProgram(createCliContext({ output }), output) as unknown as CmdLike;
}

describe('A37 1517 R1/R2 — plumbing verb visibility', () => {
    test('plumbing verbs are omitted from visibleCommands and kept-visible verbs remain visible', () => {
        const program = buildTestProgram();
        const help = new Help();
        for (const [nounName, plumbingVerbs] of Object.entries(PLUMBING_BY_NOUN)) {
            const noun = program.commands.find((c) => c.name() === nounName);
            expect(noun, `missing noun ${nounName}`).toBeDefined();
            // biome-ignore lint/suspicious/noExplicitAny: commander's Help type is not exported structurally.
            const visible = help.visibleCommands(noun as any).map((c) => c.name());
            for (const verb of plumbingVerbs) {
                expect(visible).not.toContain(verb);
                const sub = noun?.commands.find((c) => c.name() === verb);
                expect(sub, `${nounName} ${verb} must stay registered`).toBeDefined();
                expect(sub?.helpInformation()).toContain('Usage:');
            }
        }
        for (const [nounName, keptVerbs] of Object.entries(KEPT_VISIBLE_BY_NOUN)) {
            const noun = program.commands.find((c) => c.name() === nounName);
            // biome-ignore lint/suspicious/noExplicitAny: commander's Help type is not exported structurally.
            const visible = help.visibleCommands(noun as any).map((c) => c.name());
            for (const verb of keptVerbs) {
                expect(visible).toContain(verb);
            }
        }
    });
});
