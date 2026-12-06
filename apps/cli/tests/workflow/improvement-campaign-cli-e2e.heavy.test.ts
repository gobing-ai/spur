import { Database } from 'bun:sqlite';
import { expect, setDefaultTimeout, test } from 'bun:test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createTempProject, runCli } from '../helpers';

/**
 * Tasks 1540/1541 — installed-path proof for an improvement campaign driven only through the real CLI.
 *
 * Every leg is a real `spur workflow run improvement-campaign.yaml` subprocess against a temp project:
 * activate, two concurrent ticks, a monitoring tick after the child settles, stop, and a cleanup tick.
 * PATH carries no `spur`, so the child launch must use the invoking CLI (vars.spurBin), and the tick
 * runs inside its own workflow, so the `--async` child must start as a top-level run rather than trip
 * the nested-run refusal. The child's executor is absent on purpose: the child fails before any model
 * work, which is the cheapest real terminal state for the monitor to observe.
 * Receipt: .spur/run/improvement-campaign-cli-e2e-receipt.json.
 */
setDefaultTimeout(240_000);

const REPO_ROOT = join(import.meta.dir, '..', '..', '..', '..');
const RECEIPT_PATH = join(REPO_ROOT, '.spur', 'run', 'improvement-campaign-cli-e2e-receipt.json');
const TERMINAL = new Set(['done', 'failed', 'cancelled', 'paused']);

interface ExperimentRow {
    id: string;
    state: string;
    child_run_id: string;
    proposal_id: string;
}

async function seedProject(dir: string): Promise<void> {
    await mkdir(join(dir, 'src'), { recursive: true });
    await mkdir(join(dir, 'contracts'), { recursive: true });
    await writeFile(join(dir, 'src', 'a.ts'), 'export default 1;\n');
    await writeFile(join(dir, 'grader.mjs'), 'console.log(JSON.stringify({ score: 1, passed: true }));\n');
    await writeFile(
        join(dir, 'contracts', 'a.json'),
        JSON.stringify({
            targetPaths: ['src/a.ts'],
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
        }),
    );
    await writeFile(
        join(dir, 'campaign.json'),
        JSON.stringify({
            schemaVersion: 1,
            campaignKey: 'cli-e2e',
            targetAllowlist: ['src/a.ts'],
            proposalFilter: { targetSurfaces: ['code'] },
            bindingsByTarget: { 'src/a.ts': { contractPath: 'contracts/a.json' } },
            limits: { maxExperiments: 2, maxCandidateAttempts: 10, maxReservedWallMs: 200_000, lifetimeMs: 3_600_000 },
            child: { executor: 'e2e-absent-agent', maxAttempts: 2, maxWallClockMs: 60_000 },
        }),
    );
}

test('a campaign admits once, launches a real child through the invoking CLI, monitors it and stops cleanly', async () => {
    const dir = await createTempProject();
    await seedProject(dir);
    // No `spur` on PATH: only the runtime's own directory and the system tools.
    const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, SPUR_WORKFLOW_RUN_ACTIVE: undefined };
    const run = (vars: Record<string, string>) =>
        runCli(['workflow', 'run', 'improvement-campaign.yaml', '--vars', JSON.stringify(vars), '--json'], dir, env);

    const activated = await run({ operation: 'activate', campaignPath: 'campaign.json' });
    expect(activated.code).toBe(0);
    const db = new Database(join(dir, '.spur', 'spur.db'));
    try {
        const activationId = (db.query('SELECT id FROM improvement_campaigns').get() as { id: string }).id;
        const now = new Date().toISOString();
        db.run(
            `INSERT INTO evolution_proposals VALUES ('prop-1','e2e','fk-1','code','src/a.ts',1,'raise score','{}','queued',NULL,NULL,?,?)`,
            [now, now],
        );
        const proposalBefore = db.query("SELECT * FROM evolution_proposals WHERE id = 'prop-1'").get();

        const ticks = await Promise.all([
            run({ operation: 'tick', activationId }),
            run({ operation: 'tick', activationId }),
        ]);
        const experiments = () =>
            db
                .query('SELECT id, state, child_run_id, proposal_id FROM improvement_campaign_experiments')
                .all() as ExperimentRow[];
        const admitted = experiments();
        expect(admitted).toHaveLength(1);
        const [admission] = admitted;
        const counters = db
            .query('SELECT reserved_experiments AS e, reserved_attempts AS a FROM improvement_campaigns WHERE id = ?')
            .get(activationId) as { e: number; a: number };
        expect(counters).toEqual({ e: 1, a: 2 });

        // The child is a real native run under the reserved id — the launch was not refused.
        let childStatus: string | null = null;
        for (let i = 0; i < 60 && (childStatus === null || !TERMINAL.has(childStatus)); i++) {
            await Bun.sleep(1_000);
            const row = db.query('SELECT status FROM runs WHERE id = ?').get(String(admission?.child_run_id)) as {
                status: string;
            } | null;
            childStatus = row?.status ?? null;
        }
        expect(childStatus).not.toBeNull();
        expect(TERMINAL.has(String(childStatus))).toBe(true);

        const monitorTick = await run({ operation: 'tick', activationId });
        expect(monitorTick.code).toBe(0);
        expect(experiments()).toHaveLength(1);
        expect(experiments()[0]?.child_run_id).toBe(String(admission?.child_run_id));

        const stopped = await run({ operation: 'stop', activationId });
        expect(stopped.code).toBe(0);
        const cleanupTick = await run({ operation: 'tick', activationId });
        const finalState = experiments()[0]?.state ?? null;
        expect(experiments()).toHaveLength(1);

        // The campaign never edits the target or settles the proposal on its own.
        expect(await readFile(join(dir, 'src', 'a.ts'), 'utf8')).toBe('export default 1;\n');
        expect(db.query("SELECT * FROM evolution_proposals WHERE id = 'prop-1'").get()).toEqual(proposalBefore);

        await mkdir(dirname(RECEIPT_PATH), { recursive: true });
        await writeFile(
            RECEIPT_PATH,
            `${JSON.stringify(
                {
                    generatedAt: new Date().toISOString(),
                    activationId,
                    concurrentTickExitCodes: ticks.map((t) => t.code),
                    admissions: admitted.length,
                    childRunId: admission?.child_run_id ?? null,
                    childStatus,
                    counters,
                    monitorTickExit: monitorTick.code,
                    cleanupTickExit: cleanupTick.code,
                    finalExperimentState: finalState,
                    targetUnchanged: true,
                },
                null,
                2,
            )}\n`,
        );
    } finally {
        db.close();
    }
});
