/**
 * 0777 R4 (F4): run-start capability preflight. A workflow whose agent.run step
 * pins an executor with requiresCapabilities that its attestation cannot satisfy
 * must warn on stderr before any dispatch — advisory only; the fail-closed
 * pre-spawn gate (0706 R5) still refuses the run.
 */
import { describe, expect, test } from 'bun:test';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { main } from '../../src/index';
import { createCapturedOutput, createTempProject } from '../helpers';

const PINNED_WORKFLOW_YAML = `name: preflight-flow
kind: state-machine
initialState: start
states:
  - id: start
    onEnter:
      - kind: agent.run
        options:
          agent: attested-exec
          prompt: hi
          requiresCapabilities:
            fsWrite: available
  - id: done
transitions:
  - from: start
    to: done
terminalStates:
  - done
`;

const PINNED_TRANSITION_FLOW_YAML = `name: preflight-flow-tf
kind: transition-flow
initialNode: a
nodes:
  - id: a
    action:
      kind: agent.run
      options:
        agent: attested-exec
        prompt: hi
        requiresCapabilities:
          fsWrite: available
  - id: b
edges:
  - from: a
    to: b
`;

const ATTESTED_CONFIG_YAML = `agent:
  executors:
    - name: attested-exec
      agent: echo-agent
      executionCapabilities:
        version: 1
        axes:
          fsWrite:
            state: enforced
            provenance: operator-configured
`;

/** 1505 R2: the selector lives ONLY in the definition's `vars` — the 0777 R4 gap. */
const DEFINITION_DEFAULT_AUTO_YAML = `name: preflight-default-vars
kind: state-machine
initialState: start
vars:
  implementAgent: auto
states:
  - id: start
    onEnter:
      - kind: agent.run
        options:
          agent: \${vars.implementAgent}
          prompt: hi
          requiresCapabilities:
            fsWrite: available
  - id: done
transitions:
  - from: start
    to: done
terminalStates:
  - done
`;

/** The same workflow without the requirement: the control for "exit code unchanged". */
const DEFINITION_DEFAULT_AUTO_WITHOUT_REQUIRES_YAML = DEFINITION_DEFAULT_AUTO_YAML.replace(
    '          requiresCapabilities:\n            fsWrite: available\n',
    '',
);

describe('workflow run capability preflight (0777 R4 / 1505 R2)', () => {
    test('warns naming the executor and missing axis when the pin is unattested', async () => {
        const dir = await createTempProject();
        const workflowFile = join(dir, 'workflow.yaml');
        await Bun.write(workflowFile, PINNED_WORKFLOW_YAML);
        const output = createCapturedOutput();
        try {
            // No executors entry → every axis unknown/unattested → fsWrite: available unsatisfied.
            await main(['workflow', 'run', workflowFile], { output, cwd: dir, dbUrl: ':memory:' });
            const stderr = output.errors.join('\n');
            expect(stderr).toContain('capability preflight (0706 R5)');
            expect(stderr).toContain("'attested-exec'");
            expect(stderr).toContain('fsWrite');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('walks transition-flow nodes too (unattested pin warns)', async () => {
        const dir = await createTempProject();
        const workflowFile = join(dir, 'workflow.yaml');
        await Bun.write(workflowFile, PINNED_TRANSITION_FLOW_YAML);
        const output = createCapturedOutput();
        try {
            await main(['workflow', 'run', workflowFile], { output, cwd: dir, dbUrl: ':memory:' });
            const stderr = output.errors.join('\n');
            expect(stderr).toContain('capability preflight (0706 R5)');
            expect(stderr).toContain("'attested-exec'");
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('sees a selector that only the definition-default vars resolve, and never touches the exit code', async () => {
        const dir = await createTempProject();
        const withRequires = join(dir, 'with-requires.yaml');
        const control = join(dir, 'control.yaml');
        await Bun.write(withRequires, DEFINITION_DEFAULT_AUTO_YAML);
        await Bun.write(control, DEFINITION_DEFAULT_AUTO_WITHOUT_REQUIRES_YAML);
        try {
            const warned = createCapturedOutput();
            const warnedCode = await main(['workflow', 'run', withRequires], {
                output: warned,
                cwd: dir,
                dbUrl: ':memory:',
            });
            // No --vars: the pin exists only as the definition default, which the preflight now reads.
            expect(warned.errors.join('\n')).toContain("stage 'start'");
            expect(warned.errors.join('\n')).toContain("selector 'auto'");
            // Advisory only: the warning is on stderr and the outcome matches the requirement-free control.
            expect(warned.messages.join('\n')).not.toContain('capability preflight');
            const plain = createCapturedOutput();
            const plainCode = await main(['workflow', 'run', control], { output: plain, cwd: dir, dbUrl: ':memory:' });
            expect(warnedCode).toBe(plainCode);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('stays silent when the pinned executor attests the required axis', async () => {
        const dir = await createTempProject();
        const workflowFile = join(dir, 'workflow.yaml');
        await Bun.write(workflowFile, PINNED_WORKFLOW_YAML);
        await mkdir(join(dir, '.spur'), { recursive: true });
        await Bun.write(join(dir, '.spur', 'config.yaml'), ATTESTED_CONFIG_YAML);
        const output = createCapturedOutput();
        try {
            // Dispatch itself fails fast (echo-agent is not a canonical agent);
            // the assertion is only that the preflight produced no warning.
            await main(['workflow', 'run', workflowFile], { output, cwd: dir, dbUrl: ':memory:' });
            expect(output.errors.join('\n')).not.toContain('capability preflight');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    test('stays silent for executor=host runs (host session owns agent.run stages)', async () => {
        const dir = await createTempProject();
        const workflowFile = join(dir, 'workflow.yaml');
        await Bun.write(workflowFile, PINNED_WORKFLOW_YAML);
        const output = createCapturedOutput();
        try {
            await main(['workflow', 'run', workflowFile, '--vars', '{"executor":"host"}'], {
                output,
                cwd: dir,
                dbUrl: ':memory:',
            });
            expect(output.errors.join('\n')).not.toContain('capability preflight');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
