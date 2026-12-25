/**
 * delegate-workflow-e2e — task 1397: both delegation workflows run end to end across two installs.
 *
 * Only B's coding agent is a fixture: install A's workflow sends one `agent.run` to a fleet member, that
 * member's card is install B's `spur self serve` A2A surface, and B drives a native worker inside a real
 * linked worktree, which is what lets its card advertise write fencing (1576/1581). The worker creates a
 * tagged task and writes the typed `spur.delegation-result/v1` artifact (1547) that the workflow reads to
 * tag A's requesting task. Both fixture projects are real Spur homes with their own databases.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import {
    createStepRecorder,
    freePort,
    waitForHealth as healthy,
    runSubprocess as run,
    scaffoldMinimalProject as scaffoldProject,
} from '../lib/e2e-harness';

const REPO_ROOT = resolve(import.meta.dir, '../..');
const CLI = join(REPO_ROOT, 'apps/cli/src/index.ts');
const RECEIPT = join(REPO_ROOT, 'docs/reports/delegate-workflow-e2e-receipt.json');
const TOKEN = 'delegate-workflow-token-1234';
const TOKEN_ENV = 'DELEGATE_WORKFLOW_TOKEN';
const LISTENER_ENV = 'DELEGATE_WORKFLOW_LISTENER_TOKEN';

const { steps, record } = createStepRecorder();

export async function runDelegateWorkflowE2e(args: string[] = []): Promise<number> {
    const keep = args.includes('--keep');
    if ((await run(['a2a', 'version'], REPO_ROOT)).code !== 0) return 2;
    const scratch = join(tmpdir(), `delegate-e2e-${Math.random().toString(36).slice(2, 10)}`);
    const aHome = join(scratch, 'a');
    const bHome = join(scratch, 'b');
    const laneRoot = join(scratch, 'lanes');
    const bLane = join(laneRoot, 'b-0001-1');
    const bin = join(scratch, 'bin');
    // A private HOME keeps the global config out of the developer's real one.
    const home = join(scratch, 'home');
    mkdirSync(aHome, { recursive: true });
    for (const dir of [bHome, laneRoot, bin]) mkdirSync(dir, { recursive: true });
    mkdirSync(join(home, '.config', 'spur'), { recursive: true });
    const bPort = await freePort();
    const sharedEnv = { HOME: home, [TOKEN_ENV]: TOKEN, [LISTENER_ENV]: TOKEN };

    // Install B's deterministic coding agent. On a delegation request it creates a task in its lane, tags
    // it with the sender's sentinel, and writes the typed result into its own run directory.
    const agent = join(bin, 'claude');
    writeFileSync(
        agent,
        [
            '#!/bin/sh',
            "case \"$1\" in --version) echo 'claude-code 2.0.1'; exit 0 ;; --help) echo 'fixture'; exit 0 ;; esac",
            'input="$*"',
            'case "$input" in',
            "  *no-result-artifact*) printf '%s\\n' answered > no-result.txt; echo 'answered without the typed result' ;;",
            '  *delegated-from:*)',
            `    created=$(bun '${CLI}' task create "delegated request $$" --skip-ready --allow-duplicate-name --json --no-logo) || exit 1`,
            `    id=$(printf '%s' "$created" | sed -n 's/.*"wbs"[[:space:]]*:[[:space:]]*"\\([0-9]*\\)".*/\\1/p' | head -1)`,
            "    tag=$(printf '%s' \"$input\" | grep -o 'delegated-from:[^ `]*' | head -1)",
            `    bun '${CLI}' task update "$id" --add-tag "$tag" --no-lifecycle >/dev/null || exit 1`,
            `    out='${bHome}'/.spur/run/"$SPUR_RUN_ID"/artifacts`,
            '    mkdir -p "$out"',
            `    printf '{"schema":"spur.delegation-result/v1","wbs":"%s","delegatedFrom":"%s"}' "$id" "\${tag#delegated-from:}" > "$out/delegation-result.json"`,
            '    printf \'WBS: %s\\n\' "$id"',
            '    ;;',
            "  *) echo 'fixture completed' ;;",
            'esac',
            '',
        ].join('\n'),
    );
    chmodSync(agent, 0o755);

    let bServe: ReturnType<typeof Bun.spawn> | undefined;
    try {
        scaffoldProject(bHome, 'delegate-b', [
            'agent:',
            '  executors:',
            '    - { name: fixture-writer, agent: claude, tier: standard }',
            '  fleet:',
            '    enabled: true',
            '    strategy: rest',
            '    maxWriters: 1',
            `    laneRoot: ${JSON.stringify(laneRoot)}`,
            '    members:',
            '      - { id: worker, role: coder, executor: fixture-writer }',
        ]);
        const identity = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test'];
        for (const [dir, args] of [
            [aHome, ['init', '-b', 'sp/delegate-sender']],
            [bHome, ['init', '-b', 'main']],
            [bHome, ['add', '.']],
            [bHome, [...identity, 'commit', '-m', 'test: seed']],
            [bHome, ['worktree', 'add', '-b', 'lane/worker', bLane]],
        ] as const) {
            const result = await run(['git', ...args], dir);
            if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed in ${dir}: ${result.stderr}`);
        }
        bServe = Bun.spawn(
            [CLI, 'self', 'serve', '--port', String(bPort), '--host', '127.0.0.1', '--no-open', '--no-logo'],
            {
                cwd: bHome,
                stdout: 'pipe',
                stderr: 'pipe',
                env: {
                    ...getEnvVars(),
                    ...sharedEnv,
                    PATH: `${bin}:${getEnvVars().PATH ?? ''}`,
                    SPUR_SKIP_GLOBAL_CONFIG: 'true',
                    SPUR_A2A_ENABLED: '1',
                    SPUR_AUTH_TOKEN_ENV: LISTENER_ENV,
                },
            },
        );
        if (!(await healthy(bPort))) throw new Error('install B never became healthy');

        // A's member points at B's serve card, which advertises the write-fencing extension, so the
        // mutation-shaped request (`requireDiff`) is admitted. The project-addressed form (1395) is
        // covered by its own suite; here the point is the workflow contract.
        scaffoldProject(aHome, 'delegate-a', [
            'agent:',
            '  fleet:',
            '    enabled: true',
            '    strategy: rest',
            '    members:',
            '      - id: handler',
            `        a2a: http://127.0.0.1:${bPort}/a2a/members/b-worker/.well-known/agent-card.json`,
            `        authEnv: ${TOKEN_ENV}`,
        ]);

        // One requesting task per workflow, created through the CLI so the corpus rules apply.
        async function createRequestingTask(title: string): Promise<string> {
            const created = await run(
                [CLI, 'task', 'create', title, '--skip-ready', '--json', '--no-logo'],
                aHome,
                sharedEnv,
            );
            const parsed = JSON.parse(created.stdout || '{}') as { wbs?: string; data?: { wbs?: string } };
            return parsed.wbs ?? parsed.data?.wbs ?? '';
        }

        for (const [workflow, title] of [
            ['delegate-upstream-fix.yaml', 'upstream facade fix request'],
            ['delegate-install-sync.yaml', 'install sync request'],
        ] as const) {
            const wbs = await createRequestingTask(title);
            const workflowRun = await run(
                [
                    CLI,
                    'workflow',
                    'run',
                    join(REPO_ROOT, 'config/workflows', workflow),
                    '--vars',
                    JSON.stringify({ wbs, member: 'handler', summary: `e2e: ${title}` }),
                    '--json',
                    '--no-logo',
                ],
                aHome,
                sharedEnv,
            );
            const senderSlug = 'a';
            // Both ends carry a queryable tag: the target's created task and the requesting task's
            // frontmatter. `task list` has no tag filter, so the fixture reads the files.
            const targetTasks = join(bLane, 'docs', 'tasks');
            const targetFiles = existsSync(targetTasks) ? readdirSync(targetTasks) : [];
            const targetHit = targetFiles.find((file) =>
                readFileSync(join(targetTasks, file), 'utf8').includes(`delegated-from:${senderSlug}:${wbs}`),
            );
            const requestingFile = existsSync(join(aHome, 'docs', 'tasks'))
                ? readdirSync(join(aHome, 'docs', 'tasks')).find((file) => file.startsWith(`${wbs}_`))
                : undefined;
            const requesting = requestingFile ? readFileSync(join(aHome, 'docs', 'tasks', requestingFile), 'utf8') : '';
            const linkMatch = /delegated-to:handler:(\d+)/.exec(requesting);
            record(
                workflow === 'delegate-upstream-fix.yaml' ? 'delegate-upstream-fix' : 'delegate-install-sync',
                'R1/R2/R3/AC1',
                `spur workflow run ${workflow} --vars {wbs:${wbs}, member:handler}`,
                workflowRun.code === 0 &&
                    /"status"\s*:\s*"done"/.test(workflowRun.stdout) &&
                    targetHit !== undefined &&
                    linkMatch !== null,
                `exit=${workflowRun.code}; target task=${targetHit ?? '(none)'}; requesting tag=${linkMatch?.[0] ?? '(none)'}; workflow=${workflowRun.stdout.slice(0, 120).replace(/\n/g, ' ')}`,
            );
        }

        // R3's failure path: the member answers but writes no typed result artifact.
        const badWbs = await createRequestingTask('missing result artifact request');
        const badRun = await run(
            [
                CLI,
                'workflow',
                'run',
                join(REPO_ROOT, 'config/workflows/delegate-upstream-fix.yaml'),
                '--vars',
                JSON.stringify({ wbs: badWbs, member: 'handler', summary: 'no-result-artifact' }),
                '--json',
                '--no-logo',
            ],
            aHome,
            sharedEnv,
        );
        const badFile = existsSync(join(aHome, 'docs', 'tasks'))
            ? readdirSync(join(aHome, 'docs', 'tasks')).find((file) => file.startsWith(`${badWbs}_`))
            : undefined;
        const badBody = badFile ? readFileSync(join(aHome, 'docs', 'tasks', badFile), 'utf8') : '';
        record(
            'missing-result-fails-loudly',
            'R3',
            'spur workflow run against a turn without a spur.delegation-result/v1 artifact',
            // The request must succeed and the record step must fail the run and write no link; ending in
            // `request` would mean the member refused the work and this path was never exercised.
            badRun.code !== 0 &&
                /"status"\s*:\s*"failed"/.test(badRun.stdout) &&
                /"finalState"\s*:\s*"record"/.test(badRun.stdout) &&
                !/delegated-to:/.test(badBody),
            `exit=${badRun.code}; finalState=${/"finalState"\s*:\s*"([^"]+)"/.exec(badRun.stdout)?.[1] ?? '?'}; tag=${/delegated-to:/.test(badBody) ? 'unexpected' : 'absent'}`,
        );

        const receipt = {
            schemaVersion: 1,
            generatedAt: new Date().toISOString(),
            command: 'bun run delegate-workflow-e2e',
            a2aVersion: (await run(['a2a', 'version'], REPO_ROOT)).stdout.split('\n')[0],
            scratch,
            steps,
            passed: steps.every((step) => step.status === 'passed'),
        };
        mkdirSync(join(REPO_ROOT, 'docs/reports'), { recursive: true });
        writeFileSync(RECEIPT, `${JSON.stringify(receipt, null, 2)}\n`);
        for (const step of steps) console.log(`${step.status === 'passed' ? '✓' : '✗'} ${step.step}: ${step.evidence}`);
        return receipt.passed ? 0 : 1;
    } finally {
        for (const proc of [bServe]) {
            if (proc === undefined) continue;
            proc.kill('SIGTERM');
            await proc.exited;
        }
        if (keep) console.log(`kept scratch: ${scratch}`);
        else rmSync(scratch, { recursive: true, force: true });
    }
}

if (import.meta.main) {
    try {
        process.exitCode = await runDelegateWorkflowE2e(process.argv.slice(2));
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
