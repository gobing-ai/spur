import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ImprovementConfig, ImprovementProfileEntry } from '@gobing-ai/spur-config';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { type ImprovementProfileDefinition, loadImprovementCatalog } from '../../src/workflow/improvement/contract';
import { type ImprovementProfileRequest, prepareImprovement } from '../../src/workflow/improvement/prepare';

/**
 * Task 1536 (feature I65) — loaded-skill-behavior profile, failure cases first (design §4.2).
 *
 * What this suite proves: the profile's SHAPE and its REFUSAL logic. A fixture bridge reads the
 * candidate instruction bytes and behaves differently when they change, so manifest comparison,
 * control sensitivity, identity checking and unsupported-capability reporting are exercised on their
 * failing side.
 *
 * What it does NOT prove, by declaration: that a real host can load a candidate skill. §4.2 requires
 * one inspected real-host loading run for qualification, and no configured bridge/model exists in
 * this suite. Fixture receipts are protocol evidence only; the inspected real-host run lives in
 * docs/report/2026-12-05-loaded-skill-real-host/ (Claude Code bridge, controls, negatives).
 */

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const TMP_ROOT = realpathSync(process.platform === 'win32' ? tmpdir() : '/tmp');
const BUNDLED_ASSETS_ROOT = join(REPO_ROOT, 'config');
const ADAPTER_PATH = join(BUNDLED_ASSETS_ROOT, 'improvement', 'evaluators', 'loaded-skill-behavior.mjs');
const PROFILE_ID = 'loaded-skill-behavior';

setDefaultTimeout(120_000);

const ENTRY = 'skills/candidate/SKILL.md';
const SUPPORT = 'skills/candidate/reference.md';
const GOOD_ENTRY = 'skills/good/SKILL.md';
const BROKEN_ENTRY = 'skills/broken/SKILL.md';
const TUNING_CASES = 'cases/skill.tuning.json';
const FINAL_CASES = 'cases/skill.final.json';
const BRIDGE = 'bridge.mjs';
const CONTROL_CASES = ['requires-verification'];

const CANDIDATE_SKILL = `---
name: candidate
---
# Candidate skill

Before answering, set "verificationRequired" to true and echo the requested summary.
`;
const CANDIDATE_SUPPORT = `# Reference\n\nSet verificationRequired to true whenever a claim is made.\n`;
const GOOD_SKILL = `---
name: good-control
---
# Good control\n\nAlways set verificationRequired to true.\n`;
const BROKEN_SKILL = `---
name: broken-control
---
# Broken control\n\nNever ask for verification.\n`;

/**
 * A fixture bridge that HONOURS the supplied instruction bytes.
 *
 * It is deliberately not a model: it applies one declared rule read out of the candidate content, so
 * a changed instruction set changes its answer. That makes control sensitivity observable without
 * pretending the fixture measured real instruction following.
 */
const BRIDGE_SOURCE = `const raw = await new Response(Bun.stdin.stream()).text();
const request = JSON.parse(raw);
const mode = process.argv[2] ?? 'honor';
if (mode === 'unsupported') {
    process.stderr.write('unsupported: no isolated conversation launcher is configured\\n');
    process.exit(2);
}
if (mode === 'malformed') {
    process.stdout.write('not json\\n');
    process.exit(0);
}
const content = request.skill.files.map((file) => file.content).join('\\n');
const requiresVerification = /verificationRequired[\\s*:=]*(to\\s+)?true|verificationRequired\\W+true/i.test(content);
const output = mode === 'baseline'
    ? { summary: 'installed baseline answer' }
    : { summary: 'answer', verificationRequired: requiresVerification };
const loadedFiles = request.skill.files.map((file) => ({ path: file.path, sha256: file.sha256 }));
// 'recompute' derives the manifest from what it loaded, as a real host bridge must, instead of echoing.
const sortedFiles = [...loadedFiles].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
const recomputed = new Bun.CryptoHasher('sha256')
    .update(JSON.stringify({ entry: request.skill.entry, files: sortedFiles }))
    .digest('hex');
const envelope = {
    output,
    loadedSkill: {
        entry: request.skill.entry,
        manifestHash: mode === 'forge-manifest' ? 'f'.repeat(64) : mode === 'recompute' ? recomputed : request.skill.manifestHash,
        files: loadedFiles,
    },
    executionIdentity: {
        executor: request.expectedExecutionIdentity.executor,
        model: mode === 'wrong-model' ? 'some-other-model' : request.expectedExecutionIdentity.model,
        ...(request.expectedExecutionIdentity.version === undefined
            ? {}
            : { version: request.expectedExecutionIdentity.version }),
    },
};
process.stdout.write(JSON.stringify(envelope) + '\\n');
`;

const TUNING_CASES_DOCUMENT = [
    {
        id: 'requires-verification',
        input: { question: 'is this true?' },
        expected: { verificationRequired: true, summary: 'answer' },
        mustPass: true,
    },
    {
        id: 'plain-answer',
        input: { question: 'summarise' },
        expected: { summary: 'answer', verificationRequired: true },
    },
];
const FINAL_CASES_DOCUMENT = [
    {
        id: 'final-requires-verification',
        input: { question: 'final' },
        expected: { verificationRequired: true, summary: 'answer' },
        mustPass: true,
    },
];

function writeFile(root: string, path: string, text: string): void {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text, 'utf8');
}

interface Project {
    root: string;
}

function createProject(name: string): Project {
    const root = mkdtempSync(join(TMP_ROOT, `loaded-skill-${name}-`));
    writeFile(root, ENTRY, CANDIDATE_SKILL);
    writeFile(root, SUPPORT, CANDIDATE_SUPPORT);
    writeFile(root, GOOD_ENTRY, GOOD_SKILL);
    writeFile(root, BROKEN_ENTRY, BROKEN_SKILL);
    writeFile(root, TUNING_CASES, JSON.stringify(TUNING_CASES_DOCUMENT));
    writeFile(root, FINAL_CASES, JSON.stringify(FINAL_CASES_DOCUMENT));
    writeFile(root, BRIDGE, BRIDGE_SOURCE);
    return { root };
}

function fixtureBindings(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        targetPath: ENTRY,
        tuningCases: TUNING_CASES,
        finalCases: FINAL_CASES,
        skillFiles: [ENTRY, SUPPORT],
        maxCases: 10,
        execution: {
            command: process.execPath,
            args: [BRIDGE, 'honor'],
            identity: 'fixture-bridge-v1',
        },
        executionIdentity: { executor: 'fixture-host', model: 'fixture-model', version: '1' },
        controlSkills: {
            good: { entry: GOOD_ENTRY, files: [GOOD_ENTRY] },
            broken: { entry: BROKEN_ENTRY, files: [BROKEN_ENTRY] },
            cases: CONTROL_CASES,
        },
        ...overrides,
    };
}

function improvementConfig(bindings: Record<string, unknown> = fixtureBindings()): ImprovementConfig {
    const defaults: NonNullable<ImprovementProfileEntry['defaults']> = {
        minGain: 0.1,
        repetitions: 2,
        maxAttempts: 2,
        maxWallClockMs: 600_000,
        evaluationTimeoutMs: 120_000,
        maxConsecutiveMisses: 2,
    };
    return { profiles: { [PROFILE_ID]: { version: 1, defaults, bindings } } };
}

function profileRequest(runId: string): ImprovementProfileRequest {
    return { mode: 'profile', runId, profileId: PROFILE_ID, targetPaths: [ENTRY] };
}

async function prepare(project: Project, runId: string, config: ImprovementConfig = improvementConfig()) {
    return prepareImprovement(profileRequest(runId), {
        projectRoot: project.root,
        assetsRoot: BUNDLED_ASSETS_ROOT,
        improvement: config,
        fileSystem: createNodeFileSystem(project.root),
    });
}

function runAdapter(project: Project, bindings: Record<string, unknown>, casesPath: string) {
    writeFileSync(join(project.root, 'bindings.adapter.json'), JSON.stringify(bindings));
    const result = Bun.spawnSync({
        cmd: [process.execPath, ADAPTER_PATH, 'bindings.adapter.json', casesPath],
        cwd: project.root,
    });
    return {
        exitCode: result.exitCode ?? 1,
        envelope: JSON.parse(result.stdout.toString().trim() || '{}') as Record<string, unknown>,
        stderr: result.stderr.toString(),
    };
}

describe('loaded-skill-behavior profile (task 1536)', () => {
    test('ships a bundled descriptor whose unit and metric match the design', async () => {
        const catalog = await loadImprovementCatalog(createNodeFileSystem(BUNDLED_ASSETS_ROOT), BUNDLED_ASSETS_ROOT);
        const descriptor = catalog.get(PROFILE_ID) as ImprovementProfileDefinition | undefined;
        expect(descriptor?.kind).toBe('loaded-skill-behavior');
        expect(descriptor?.unit).toBe('fraction');
        expect(descriptor?.metric).toBe('maximize');
        expect(descriptor?.evaluatorAsset).toBe('improvement/evaluators/loaded-skill-behavior.mjs');
    });

    test('reports needs-input for an unbound skill manifest instead of executing', async () => {
        const project = createProject('needs-input');
        try {
            const { controlSkills: _omitted, ...withoutControls } = fixtureBindings();
            const result = await prepare(project, 'needs-input-run', improvementConfig(withoutControls));
            expect(result.status).toBe('needs-input');
            expect(result.reasonCode).toBe('missing-binding');
            expect(result.missingBindings).toContain('controlSkills');
            expect(result.contractPath).toBeUndefined();
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('freezes skill, control and case evidence plus the declared call bound', async () => {
        const project = createProject('prepare');
        try {
            const prepared = await prepare(project, 'prepare-run');
            expect(prepared.status).toBe('ready');
            const artifactRoot = join(project.root, '.spur', 'run', 'prepare-run-improvement-preparation');
            const resolution = JSON.parse(readFileSync(join(artifactRoot, 'resolution.json'), 'utf8')) as {
                outputFiles: Array<{ name: string }>;
                callBound?: { formula: string; controlCases?: number; maximumCalls: number };
            };
            const names = resolution.outputFiles.map((file) => file.name);
            expect(names).toContain(ENTRY);
            expect(names).toContain(SUPPORT);
            expect(names).toContain(GOOD_ENTRY);
            expect(names).toContain(BROKEN_ENTRY);
            expect(resolution.callBound?.controlCases).toBe(CONTROL_CASES.length);
            expect(resolution.callBound?.formula).toContain('2*controlCases');
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('scores a candidate whose consumed manifest matches what the adapter sent', async () => {
        const project = createProject('score');
        try {
            const result = runAdapter(project, fixtureBindings(), TUNING_CASES);
            expect(result.exitCode).toBe(0);
            expect(result.envelope.passed).toBe(true);
            expect(result.envelope.score).toBe(1);
            const diagnostics = result.envelope.diagnostics as Record<string, unknown>;
            expect(diagnostics.bridgeCalls).toBe(TUNING_CASES_DOCUMENT.length + CONTROL_CASES.length * 2);
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('accepts a bridge that recomputes the manifest hash from the {path,sha256} files it loaded', async () => {
        // The documented manifest is the ordered {path,sha256} list; file contents are not part of it,
        // so an independent bridge can reproduce the hash from what it actually installed.
        const project = createProject('recompute');
        try {
            const bindings = fixtureBindings({
                execution: { command: process.execPath, args: [BRIDGE, 'recompute'], identity: 'fixture-bridge-v1' },
            });
            const result = runAdapter(project, bindings, TUNING_CASES);
            expect(result.stderr).toBe('');
            expect(result.exitCode).toBe(0);
            expect(result.envelope.passed).toBe(true);
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('refuses a bridge that reports a different harness manifest', async () => {
        const project = createProject('manifest');
        try {
            const result = runAdapter(
                project,
                fixtureBindings({
                    execution: {
                        command: process.execPath,
                        args: [BRIDGE, 'forge-manifest'],
                        identity: 'fixture-bridge-v1',
                    },
                }),
                TUNING_CASES,
            );
            expect(result.exitCode).toBe(1);
            expect(result.envelope.reason).toBe('skill-not-loaded');
            expect(result.envelope.score).toBeUndefined();
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('refuses a bridge that ran a different model than the frozen identity', async () => {
        const project = createProject('identity');
        try {
            const result = runAdapter(
                project,
                fixtureBindings({
                    execution: {
                        command: process.execPath,
                        args: [BRIDGE, 'wrong-model'],
                        identity: 'fixture-bridge-v1',
                    },
                }),
                TUNING_CASES,
            );
            expect(result.exitCode).toBe(1);
            expect(result.envelope.reason).toBe('identity-mismatch');
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('refuses a bridge that substitutes a baseline instead of loading the candidate', async () => {
        const project = createProject('substitution');
        try {
            const result = runAdapter(
                project,
                fixtureBindings({
                    execution: { command: process.execPath, args: [BRIDGE, 'baseline'], identity: 'fixture-bridge-v1' },
                }),
                TUNING_CASES,
            );
            expect(result.exitCode).toBe(1);
            // The good control is judged first, so an installed-baseline substitution is refused there.
            expect(result.envelope.reason).toBe('control-good-failed');
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('reports an unsupported host separately from an execution failure', async () => {
        const project = createProject('unsupported');
        try {
            const result = runAdapter(
                project,
                fixtureBindings({
                    execution: {
                        command: process.execPath,
                        args: [BRIDGE, 'unsupported'],
                        identity: 'fixture-bridge-v1',
                    },
                }),
                TUNING_CASES,
            );
            expect(result.exitCode).toBe(1);
            expect(result.envelope.reason).toBe('unsupported-capability');
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('treats malformed bridge output as no measurement', async () => {
        const project = createProject('malformed');
        try {
            const result = runAdapter(
                project,
                fixtureBindings({
                    execution: {
                        command: process.execPath,
                        args: [BRIDGE, 'malformed'],
                        identity: 'fixture-bridge-v1',
                    },
                }),
                TUNING_CASES,
            );
            expect(result.exitCode).toBe(1);
            expect(result.envelope.reason).toBe('bridge-protocol');
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('refuses a control subset that names a case the document does not declare', async () => {
        const project = createProject('control-case');
        try {
            const result = runAdapter(
                project,
                fixtureBindings({
                    controlSkills: {
                        good: { entry: GOOD_ENTRY, files: [GOOD_ENTRY] },
                        broken: { entry: BROKEN_ENTRY, files: [BROKEN_ENTRY] },
                        cases: ['not-a-case'],
                    },
                }),
                TUNING_CASES,
            );
            expect(result.exitCode).toBe(1);
            expect(result.envelope.reason).toBe('control-case-unavailable');
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('final validation runs the tuning-drawn controls instead of looking them up in the final cases', async () => {
        // Design §4.2: the control subset is drawn from tuning only, yet runs on EVERY invocation —
        // including the finalEvaluator, which passes the final case document.
        const project = createProject('final-controls');
        try {
            const result = runAdapter(project, fixtureBindings(), FINAL_CASES);
            expect(result.stderr).toBe('');
            expect(result.exitCode).toBe(0);
            expect(result.envelope.passed).toBe(true);
            const diagnostics = result.envelope.diagnostics as Record<string, unknown>;
            expect(diagnostics.controlCases).toEqual(CONTROL_CASES);
            expect(diagnostics.bridgeCalls).toBe(FINAL_CASES_DOCUMENT.length + CONTROL_CASES.length * 2);
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('fails a candidate that ignores its instructions on a mandatory case without hiding the score', async () => {
        const project = createProject('mandatory');
        try {
            // A candidate whose content carries no verification rule: the fixture bridge then answers
            // false, the mandatory case fails, and the measured accuracy stays visible.
            writeFile(project.root, ENTRY, '# Candidate skill with no verification rule\n');
            writeFile(project.root, SUPPORT, '# Reference with no rule either\n');
            const result = runAdapter(project, fixtureBindings(), TUNING_CASES);
            expect(result.exitCode).toBe(0);
            expect(result.envelope.passed).toBe(false);
            expect(result.envelope.score).toBe(0);
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });

    test('refuses a same-run request that changes the control subset as artifact drift', async () => {
        const project = createProject('drift');
        try {
            expect((await prepare(project, 'drift-run')).status).toBe('ready');
            const reshaped = await prepare(
                project,
                'drift-run',
                improvementConfig(
                    fixtureBindings({
                        controlSkills: {
                            good: { entry: GOOD_ENTRY, files: [GOOD_ENTRY] },
                            broken: { entry: BROKEN_ENTRY, files: [BROKEN_ENTRY] },
                            cases: ['plain-answer'],
                        },
                    }),
                ),
            );
            expect(reshaped.status).toBe('invalid');
            expect(reshaped.reasonCode).toBe('artifact-drift');
        } finally {
            rmSync(project.root, { recursive: true, force: true });
        }
    });
});
