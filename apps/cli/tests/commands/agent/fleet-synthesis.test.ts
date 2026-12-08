import { expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DoctorResult, DoctorRunner } from '@gobing-ai/ts-ai-runner';
import { main } from '../../../src/index';

for (const fails of [false, true]) {
    test(`1555 R3: real CLI roster synthesis ${fails ? 'reports a failed probe' : 'retains usable unknown-auth identities'}`, async () => {
        const temporary = mkdtempSync(join(tmpdir(), 'spur-cli-synthesis-'));
        const dir = join(temporary, 'fixture-project');
        const output: string[] = [];
        const errors: string[] = [];
        const probe = spyOn(DoctorRunner.prototype, 'runAll');
        const row = (agent: string): DoctorResult => ({
            agent,
            installed: true,
            version: 'fixture',
            authenticated: 'unknown',
            usable: true,
            tier: 1,
            channels: [],
            error: null,
        });
        if (fails) probe.mockRejectedValue(new Error('fixture doctor offline'));
        else probe.mockResolvedValue([row('claude-code'), row('codex')]);
        try {
            mkdirSync(join(dir, '.spur'), { recursive: true });
            writeFileSync(
                join(dir, '.spur/config.yaml'),
                `agent:
  executors:
    - name: fixture-writer
      agent: claude-code
      disabled: false
    - name: fixture-disabled
      agent: codex
      disabled: true
  fleet:
    enabled: true
    autoSynthesizeFromDoctor: true
    members: []
`,
            );
            const invoke = async () => {
                output.length = 0;
                const code = await main(['agent', 'list', '--specs', '--json', '--server', 'http://127.0.0.1:1'], {
                    cwd: dir,
                    output: {
                        write: (message) => {
                            output.push(message);
                        },
                        error: (message) => {
                            errors.push(message);
                        },
                    },
                });
                expect({ code, errors }).toMatchObject({ code: 0 });
                return JSON.parse(output.join('\n')) as { specs: Array<{ id: string; executor?: string }> };
            };
            const first = await invoke();
            expect(probe).toHaveBeenCalled();
            if (fails) {
                expect(first.specs).toEqual([]);
                expect(errors.some((message) => message.includes('fixture doctor offline'))).toBe(true);
            } else {
                const synthesized = first.specs.filter((spec) => spec.executor === 'fixture-writer');
                expect(synthesized).toHaveLength(1);
                expect(first.specs.some((spec) => spec.executor === 'fixture-disabled')).toBe(false);
                expect((await invoke()).specs.filter((spec) => spec.executor === 'fixture-writer')).toEqual(
                    synthesized,
                );
            }
        } finally {
            probe.mockRestore();
            rmSync(temporary, { recursive: true, force: true });
        }
    }, 30_000);
}
