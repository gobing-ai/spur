/**
 * Shared temp-project fixture for workflow-eval request/receipt tests (tasks 1542/1543).
 *
 * The "installed" comparator is a real `node_modules/@gobing-ai/spur/spur.js` entry whose body
 * imports this checkout's CLI source: it qualifies the installed-path check while executing current
 * source. The real installed-package proof uses a packed tarball instead (see the task Solution).
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { WorkflowEvalBindings } from '@gobing-ai/spur-config';
import { NodeSyncProcessExecutor } from '@gobing-ai/ts-runtime';

export interface WorkflowEvalProject {
    tempParent: string;
    root: string;
    bindings: WorkflowEvalBindings;
    installedEntry: string;
    installedArgv: string[];
    sourceLocalArgv: string[];
}

const REPO_ROOT = resolve(import.meta.dir, '../../../..');
const CLI_SOURCE = join(REPO_ROOT, 'apps/cli/src/index.ts');

/** Deterministic shell pipeline: writes the gate status, a PASS answer and derives the verdict. */
export function shellPipeline(opts: { verdict?: 'PASS' | 'FAIL'; sleepSeconds?: number } = {}): string {
    const verdict = opts.verdict ?? 'PASS';
    const sleep = opts.sleepSeconds ? `sleep ${opts.sleepSeconds} && ` : '';
    return [
        'name: wf-eval-proof',
        'kind: state-machine',
        'version: "1"',
        'vars:',
        '  wbs: ""',
        '  spurBin: spur',
        '  profile: auto',
        'initialState: run',
        'terminalStates: [done]',
        'states:',
        '  - id: run',
        '    onEnter:',
        '      - kind: shell',
        '        options:',
        '          command: >-',
        `            ${sleep}mkdir -p .spur/run && printf 'PASS\\n' > ".spur/run/$wbs-test-gate.status" &&`,
        `            printf 'Verdict: ${verdict}\\n\\n| Req | Status | Evidence |\\n| --- | --- | --- |\\n| R1 | ${verdict === 'PASS' ? 'MET' : 'UNMET'} | proof |\\n' > ".spur/run/$wbs-verify-answer.txt" &&`,
        '            $spurBin task verdict "$wbs" --json > /dev/null || true',
        '  - id: done',
        'transitions:',
        '  - from: run',
        '    to: done',
        '    guard: {kind: always}',
        '',
    ].join('\n');
}

const FIXTURE = '### Background\n\nworkflow-eval proof fixture.\n';

const CONFIG = [
    'tasks:',
    '  active_folder: docs/tasks',
    '  folders:',
    '    docs/tasks:',
    '      baseCounter: 1',
    '      label: Tasks',
    '',
    'features:',
    '  folder: docs/features',
    '',
].join('\n');

function git(args: string[], cwd: string): void {
    const r = new NodeSyncProcessExecutor().runSync({ command: 'git', args, cwd });
    if ((r.exitCode ?? 1) !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
}

export async function makeWorkflowEvalProject(
    opts: { pipeline?: string; samples?: number } = {},
): Promise<WorkflowEvalProject> {
    const tempParent = await mkdtemp(join(tmpdir(), 'spur-wf-eval-'));
    const root = join(tempParent, 'project');
    await mkdir(join(root, '.spur/run'), { recursive: true });
    await mkdir(join(root, 'workflows'), { recursive: true });
    await mkdir(join(root, 'fixtures'), { recursive: true });
    await mkdir(join(root, 'docs/tasks'), { recursive: true });
    await writeFile(join(root, '.spur/config.yaml'), CONFIG);
    await writeFile(join(root, 'workflows/pipeline.yaml'), opts.pipeline ?? shellPipeline());
    await writeFile(join(root, 'fixtures/good-tune.md'), FIXTURE);
    await writeFile(join(root, 'fixtures/good-hold.md'), FIXTURE);
    await writeFile(join(root, '.gitignore'), '.spur/\nnode_modules/\n');
    git(['init', '-q', '-b', 'main'], root);
    git(['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'add', '-A'], root);
    git(['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '-m', 'init'], root);
    const head = new NodeSyncProcessExecutor().runSync({ command: 'git', args: ['rev-parse', 'HEAD'], cwd: root });

    const installedDir = join(tempParent, 'host/node_modules/@gobing-ai/spur');
    await mkdir(installedDir, { recursive: true });
    const installedEntry = join(installedDir, 'spur.js');
    await writeFile(
        installedEntry,
        `const { runCli } = await import(${JSON.stringify(CLI_SOURCE)});\nprocess.exitCode = await runCli();\n`,
    );
    const entryHash = createHash('sha256')
        .update(await readFile(installedEntry))
        .digest('hex');

    const bindings: WorkflowEvalBindings = {
        schemaVersion: 1,
        metric: 'workflow_fixture_wall_ms',
        sourceCommit: (head.stdout ?? '').trim(),
        workflowPath: 'workflows/pipeline.yaml',
        fixtures: [
            { name: 'good-tune', split: 'tuning', path: 'fixtures/good-tune.md' },
            { name: 'good-hold', split: 'holdout', path: 'fixtures/good-hold.md' },
        ],
        fixtureConfigPath: '.spur/config.yaml',
        supportPaths: [],
        requiredGates: ['test-gate', 'verdict'],
        samples: opts.samples ?? 3,
        maxRelativeSpread: 0.9,
        comparator: {
            entry: installedEntry,
            entryHash,
            version: 'test',
            runtime: process.execPath,
            runtimeVersion: Bun.version,
        },
    };
    return {
        tempParent,
        root,
        bindings,
        installedEntry,
        installedArgv: [process.execPath, installedEntry],
        sourceLocalArgv: [process.execPath, CLI_SOURCE],
    };
}
