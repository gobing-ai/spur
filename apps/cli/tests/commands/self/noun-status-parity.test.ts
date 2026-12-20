import { describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { nounStatusSchema } from '@gobing-ai/spur-contracts';
import { runMain as runCli } from '../../helpers';

interface SelfStatusJson {
    ok: boolean;
    packageJson: boolean;
    spurConfig: boolean;
    git: { root: string | null; branch: string | null; dirty: boolean };
    agentSpecs: string[];
    schemaVersion: number;
    overallState: string;
    sections: Record<string, unknown>;
    nounStatuses: unknown[];
}

describe('self status nounStatuses parity (1626 R5)', () => {
    test('--json carries nounStatuses envelopes and keeps the legacy keys', async () => {
        const root = await realpath(await mkdtemp(join(tmpdir(), 'spur-self-noun-')));
        const cwd = join(root, 'project');
        const home = join(root, 'home');
        await mkdir(cwd, { recursive: true });
        await mkdir(join(cwd, '.spur'), { recursive: true });
        await mkdir(home, { recursive: true });
        await writeFile(join(cwd, '.spur', 'config.yaml'), 'project: fixture\n');
        const env = {
            HOME: home,
            PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
            SPUR_GLOBAL_RULES_DIR: join(home, 'rules'),
            SPUR_PROJECTS_FILE: join(home, 'projects.json'),
        };
        try {
            // Seed the project DB the way an operator would; self status itself never creates it.
            // Default status commands are read-only (feature A861), so migration is the explicit seed.
            await runCli(['self', 'migrate'], cwd, env);
            const result = await runCli(['self', 'status', '--json'], cwd, env);
            const json = result.json as SelfStatusJson;
            expect(json.schemaVersion).toBe(1);
            expect(Array.isArray(json.agentSpecs)).toBe(true);
            expect(typeof json.overallState).toBe('string');
            expect(Object.keys(json.sections)).toContain('installation');
            expect(Array.isArray(json.nounStatuses)).toBe(true);
            const cards = json.nounStatuses.map((card) => nounStatusSchema.parse(card));
            expect(cards.map((card) => card.noun)).toContain('self.installation');
            expect(cards.map((card) => card.noun)).toContain('agent');
            expect(cards.map((card) => card.noun)).toContain('decision');
            expect(cards.map((card) => card.noun)).not.toContain('self.agents');
            expect(cards.map((card) => card.noun)).not.toContain('self.decisions');
            // Session review: the decision card reads the same ledger readiness as the Board,
            // never a hard-wired "unavailable" placeholder.
            const decision = cards.find((card) => card.noun === 'decision');
            expect(decision?.state).not.toBe('unavailable');
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });
});
