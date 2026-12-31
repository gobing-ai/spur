import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MarkdownDocument } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { defaultVerdictRunDir } from '../../src/services/feature-check';
import { FeatureService } from '../../src/services/feature-service';
import type { SectionMatrix } from '../../src/services/planning-check-base';
import { PlanningWriteService } from '../../src/services/planning-write-service';
import { TaskService } from '../../src/services/task-service';
import {
    captureFeatureReceiptDigest,
    completeFeatureVerificationReceipt,
    DEFAULT_FEATURE_VERIFICATION_CMD,
    startFeatureVerificationReceipt,
} from '../../src/workflow/feature-verification-receipt';
import { resolveWorkflowDefinition } from '../../src/workflow/workflow-resolver';

let featuresDir: string;
let tasksDir: string;
let root: string;
const F_SECTION_MATRIX: SectionMatrix = {
    variants: {
        standard: {
            backlog: {
                required: ['Background'],
                optional: ['Requirements', 'Acceptance Criteria', 'Design', 'Plan', 'Solution', 'Testing', 'Review'],
            },
            todo: { required: ['Background', 'Acceptance Criteria', 'Design', 'Plan'] },
            wip: { required: ['Background', 'Acceptance Criteria', 'Design', 'Plan'] },
            testing: { required: ['Solution', 'Testing'] },
            done: { required: ['Solution', 'Testing', 'Review'], gate: true },
        },
    },
};

let svc: FeatureService;

/** Filesystem for receipt fixtures (1119) — absolute paths, independent of the suite root fs. */
const receiptFs = createNodeFileSystem();

/**
 * 1119: record a valid feature-verification receipt (run-scoped + feature-latest copies)
 * bound to the feature's current on-disk content, the way the feature-verification pass
 * does. Validation inside `deriveFeatureStatus` re-captures the same digest, so this makes
 * the completion boundary see PASS evidence instead of `L4.feature-receipt-missing`.
 * 1247: `status` lets a case fixture the FAIL pass the verifying onEnter records.
 */
async function recordVerificationReceipt(featureId: string, status: 'PASS' | 'FAIL' = 'PASS'): Promise<void> {
    const feature = await svc.show(featureId);
    if (!feature) throw new Error(`feature ${featureId} not found`);
    const selected = await resolveWorkflowDefinition(root, 'feature-lifecycle');
    const cmd = DEFAULT_FEATURE_VERIFICATION_CMD;
    const runDir = defaultVerdictRunDir(tasksDir);
    const learningsPath = join(root, '.spur', 'context', 'learnings.md');
    const learnings = existsSync(learningsPath) ? readFileSync(learningsPath, 'utf8') : undefined;
    const inputDigest = await captureFeatureReceiptDigest(root, feature.content, learnings);
    const running = await startFeatureVerificationReceipt(receiptFs, runDir, {
        featureId,
        runId: `receipt-${featureId.toLowerCase()}`,
        workdir: root,
        verifier: {
            name: 'feature-lifecycle',
            sourcePath: selected.path,
            layer: selected.layer,
            definitionDigest: selected.digest,
        },
        verificationCmd: cmd,
        inputDigest,
    });
    await completeFeatureVerificationReceipt(receiptFs, runDir, running, {
        status,
        inputDigest,
    });
}

/**
 * 1247: a FeatureService whose lifecycle port simulates the `verifying` onEnter (1246) by
 * running `onEnter` when that hop is requested — the real adapter's shell step records the
 * feature-verification receipt there, before the hop's own status write lands.
 */
function makeOnEnterService(onEnter: () => Promise<void>): FeatureService {
    const fs = createNodeFileSystem(root);
    return new FeatureService({
        fs,
        featuresDir,
        tasksDir,
        writeService: new PlanningWriteService({
            fs,
            lifecycle: {
                async requestTransition(_ref, currentStatus, to) {
                    if (to === 'verifying') await onEnter();
                    return { allowed: true, from: currentStatus, to };
                },
            },
        }),
    });
}

/**
 * 1191 R1: write one linked task directly into the fixture corpus with an explicit
 * status — the raw-frontmatter shape `collectTasksByFeature` reads (`feature_id` edge).
 * Returns the written path so the caller can release it again.
 */
function writeLinkedTask(wbs: string, name: string, status: string, featureId: string): string {
    const filePath = join(tasksDir, `${wbs}_${name.toLowerCase().replace(/\s+/g, '-')}.md`);
    writeFileSync(
        filePath,
        `---
schema_version: 1
wbs: "${wbs}"
name: "${name}"
status: "${status}"
feature_id: "${featureId}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# ${wbs}: ${name}
`,
    );
    return filePath;
}

/**
 * 1191 R1: one derivation scenario on a throwaway feature. The suite shares a single
 * `featuresDir` and `svc.create` allocates the first free letter A–Z, so the feature file
 * and every linked task file it introduced are released afterwards — a leaked fixture both
 * exhausts the letter range and lets a later re-allocated id inherit the old roster.
 */
async function withDerivationFixture<T>(
    title: string,
    roster: ReadonlyArray<{ wbs: string; name: string; status: string }>,
    scenario: (featureId: string) => Promise<T>,
): Promise<T> {
    const created = await svc.create(title);
    const featureId = created.ref.id;
    const taskPaths: string[] = [];
    try {
        for (const t of roster) taskPaths.push(writeLinkedTask(t.wbs, t.name, t.status, featureId));
        return await scenario(featureId);
    } finally {
        for (const p of taskPaths) rmSync(p, { force: true });
        rmSync(created.ref.filePath, { force: true });
    }
}

beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'spur-feature-svc-'));
    featuresDir = join(root, 'docs', 'features');
    tasksDir = join(root, 'docs', 'tasks');
    const fs = createNodeFileSystem(root);
    await fs.ensureDir(featuresDir);
    await fs.ensureDir(tasksDir);
    writeFileSync(join(root, '.gitignore'), '.spur/\n');
    for (const args of [
        ['init', '-q'],
        ['add', '.gitignore'],
        [
            '-c',
            'user.name=Fixture',
            '-c',
            'user.email=fixture@example.invalid',
            'commit',
            '-q',
            '--allow-empty',
            '-m',
            'fixture',
        ],
    ]) {
        const result = Bun.spawnSync(['git', ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe' });
        if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    }
    const writeService = new PlanningWriteService({ fs });
    svc = new FeatureService({ fs, featuresDir, tasksDir, writeService });
});

afterAll(() => {
    rmSync(root, { recursive: true, force: true });
});

describe('FeatureService', () => {
    describe('ID helpers', () => {
        test('parentOf returns null for top-level IDs', () => {
            expect(svc.parentOf('A')).toBeNull();
        });

        test('parentOf returns parent for child IDs', () => {
            expect(svc.parentOf('A1')).toBe('A');
            expect(svc.parentOf('B23')).toBe('B2');
        });

        test('depthOf returns correct depth', () => {
            expect(svc.depthOf('A')).toBe(1);
            expect(svc.depthOf('A1')).toBe(2);
            expect(svc.depthOf('A12')).toBe(3);
        });

        test('isValidId validates DD-14 pattern', () => {
            expect(svc.isValidId('A')).toBe(true);
            expect(svc.isValidId('A1')).toBe(true);
            expect(svc.isValidId('B9')).toBe(true);
            expect(svc.isValidId('1')).toBe(false);
            expect(svc.isValidId('a')).toBe(false);
            expect(svc.isValidId('A0')).toBe(false);
            expect(svc.isValidId('')).toBe(false);
        });
    });

    describe('create', () => {
        test('creates a top-level feature file', async () => {
            const result = await svc.create('Test Feature');
            expect(result.eventName).toBe('feature.created');
            expect(result.ref.id).toMatch(/^[A-Z]$/);
        });

        test('creates a child feature under a parent', async () => {
            const parentResult = await svc.create('Parent Feature');
            const childResult = await svc.create('Child Feature', parentResult.ref.id);
            expect(childResult.ref.id).toMatch(new RegExp(`^${parentResult.ref.id}[1-9]$`));
        });

        // F98: FeatureService.create renders the feature template — project override first,
        // then the bundled config asset — and fails loudly when neither exists.
        describe('feature template (F98)', () => {
            const TEMPLATE = [
                '---',
                'schema_version: 1',
                'id: "{{ ID }}"',
                'name: "{{ NAME }}"',
                'status: backlog',
                'priority: P2',
                'tags: []',
                'created_at: "{{ CREATED_AT }}"',
                'updated_at: "{{ CREATED_AT }}"',
                '---',
                '',
                '# {{ ID }}: {{ NAME }}',
                '',
                '## Goal',
                '',
                '{{ GOAL }}',
                '',
                '## Scope',
                '',
            ].join('\n');

            function templateFixture(bundledTemplate: string | null): { projectRoot: string; bundledDir: string } {
                const projectRoot = mkdtempSync(join(tmpdir(), 'spur-feature-template-'));
                const bundledDir = join(projectRoot, 'bundled-config');
                if (bundledTemplate !== null) {
                    mkdirSync(join(bundledDir, 'templates', 'feature'), { recursive: true });
                    writeFileSync(join(bundledDir, 'templates', 'feature', 'default.md'), bundledTemplate);
                }
                return { projectRoot, bundledDir };
            }

            function templateService(projectRoot: string, bundledDir: string): FeatureService {
                const fs = createNodeFileSystem(projectRoot);
                return new FeatureService({
                    fs,
                    featuresDir: join(projectRoot, 'docs', 'features'),
                    tasksDir: join(projectRoot, 'docs', 'tasks'),
                    writeService: new PlanningWriteService({ fs }),
                    bundledRoot: () => bundledDir,
                });
            }

            test('renders the bundled template and collapses the empty goal block', async () => {
                const { projectRoot, bundledDir } = templateFixture(TEMPLATE);
                try {
                    const result = await templateService(projectRoot, bundledDir).create('Template Feature');
                    const content = readFileSync(result.ref.filePath, 'utf-8');
                    expect(content).toContain('name: "Template Feature"');
                    expect(content).toContain(`# ${result.ref.id}: Template Feature`);
                    expect(content).toContain('## Goal\n\n## Scope');
                    expect(content).not.toContain('{{');
                } finally {
                    rmSync(projectRoot, { recursive: true, force: true });
                }
            });

            test('prefers the project override over the bundled template', async () => {
                const { projectRoot, bundledDir } = templateFixture(TEMPLATE);
                try {
                    mkdirSync(join(projectRoot, '.spur', 'templates', 'feature'), { recursive: true });
                    writeFileSync(
                        join(projectRoot, '.spur', 'templates', 'feature', 'default.md'),
                        TEMPLATE.replace('# {{ ID }}: {{ NAME }}', '# OVERRIDE {{ ID }}: {{ NAME }}'),
                    );
                    const result = await templateService(projectRoot, bundledDir).create('Override Feature');
                    const content = readFileSync(result.ref.filePath, 'utf-8');
                    expect(content).toContain(`# OVERRIDE ${result.ref.id}: Override Feature`);
                    expect(content).toContain('## Goal\n\n## Scope');
                } finally {
                    rmSync(projectRoot, { recursive: true, force: true });
                }
            });

            test('YAML-escapes the name in frontmatter and keeps it raw elsewhere', async () => {
                const { projectRoot, bundledDir } = templateFixture(TEMPLATE);
                const name = 'He said "hi" \\ there';
                try {
                    const result = await templateService(projectRoot, bundledDir).create(name);
                    const content = readFileSync(result.ref.filePath, 'utf-8');
                    expect(content).toContain('name: "He said \\"hi\\" \\\\ there"');
                    expect(content).toContain(`# ${result.ref.id}: He said "hi" \\ there`);
                } finally {
                    rmSync(projectRoot, { recursive: true, force: true });
                }
            });

            test('keeps literal override markers and token-like names intact', async () => {
                const { projectRoot, bundledDir } = templateFixture(TEMPLATE);
                const marker = '__SPUR_FEATURE_NAME_ESCAPED__';
                const name = 'Feature $& {{ ID }} "quoted"';
                try {
                    const overrideDir = join(projectRoot, '.spur', 'templates', 'feature');
                    mkdirSync(overrideDir, { recursive: true });
                    writeFileSync(
                        join(overrideDir, 'default.md'),
                        TEMPLATE.replace('schema_version: 1', `# ${marker}\nschema_version: 1`),
                    );
                    const result = await templateService(projectRoot, bundledDir).create(name);
                    const content = readFileSync(result.ref.filePath, 'utf8');
                    expect(content).toContain(`# ${marker}\n`);
                    expect(content).toContain(`name: ${JSON.stringify(name)}`);
                    expect(content).toContain(`# ${result.ref.id}: ${name}`);
                } finally {
                    rmSync(projectRoot, { recursive: true, force: true });
                }
            });

            test('fails loudly with the tried paths when no template exists', async () => {
                const { projectRoot, bundledDir } = templateFixture(null);
                try {
                    const svcT = templateService(projectRoot, bundledDir);
                    await expect(svcT.create('No Template Feature')).rejects.toThrow(/no feature template found/);
                    await expect(svcT.create('No Template Feature')).rejects.toThrow(
                        join(projectRoot, '.spur', 'templates', 'feature', 'default.md'),
                    );
                } finally {
                    rmSync(projectRoot, { recursive: true, force: true });
                }
            });
        });
    });

    describe('list', () => {
        test('returns features from the features directory', async () => {
            const result = await svc.list();
            expect(result.length).toBeGreaterThanOrEqual(2);
            const ids = result.map((f) => f.id);
            expect(ids.length).toBeGreaterThan(0);
        });

        test('an unreadable feature file fails with PlanningReadError instead of disappearing', async () => {
            const created = await svc.create('Unreadable feature');
            const fs = createNodeFileSystem(root);
            const readFile = fs.readFile.bind(fs);
            fs.readFile = async (path) => {
                if (path === created.ref.filePath)
                    throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
                return readFile(path);
            };
            const failing = new FeatureService({
                fs,
                featuresDir,
                tasksDir,
                writeService: new PlanningWriteService({ fs }),
            });
            await expect(failing.list()).rejects.toMatchObject({
                name: 'PlanningReadError',
                path: created.ref.filePath,
            });
            rmSync(created.ref.filePath, { force: true });
        });
    });

    describe('planning read containment', () => {
        test('an unreadable linked todo aborts sync before any status write', async () => {
            const created = await svc.create('Unreadable linked');
            await svc.transition(created.ref.id, 'active');
            const done = writeLinkedTask('9876', 'Readable done', 'done', created.ref.id);
            const unreadable = writeLinkedTask('9877', 'Unreadable todo', 'todo', created.ref.id);
            const fs = createNodeFileSystem(root);
            const readFile = fs.readFile.bind(fs);
            fs.readFile = async (path) => {
                if (path === unreadable) throw Object.assign(new Error('I/O failure'), { code: 'EIO' });
                return readFile(path);
            };
            const failing = new FeatureService({
                fs,
                featuresDir,
                tasksDir,
                writeService: new PlanningWriteService({ fs }),
            });
            const before = readFileSync(created.ref.filePath, 'utf8');
            await expect(failing.syncFeature(created.ref.id)).rejects.toMatchObject({
                name: 'PlanningReadError',
                path: unreadable,
            });
            expect(readFileSync(created.ref.filePath, 'utf8')).toBe(before);
            for (const path of [created.ref.filePath, done, unreadable]) rmSync(path, { force: true });
        });
        test('syncAllFeatures parses each selected file once', async () => {
            const first = await svc.create('Snapshot First');
            await svc.transition(first.ref.id, 'active');
            const second = await svc.create('Snapshot Second');
            await svc.transition(second.ref.id, 'active');
            const firstTask = writeLinkedTask('9880', 'Snapshot Done First', 'done', first.ref.id);
            const secondTask = writeLinkedTask('9881', 'Snapshot Done Second', 'done', second.ref.id);
            const fs = createNodeFileSystem(root);
            const reads: string[] = [];
            const original = fs.readFile.bind(fs);
            fs.readFile = async (path) => {
                reads.push(path);
                return original(path);
            };
            const instrumented = new FeatureService({
                fs,
                featuresDir,
                tasksDir,
                writeService: new PlanningWriteService({ fs }),
            });
            await instrumented.syncAllFeatures({ dryRun: true });
            const owned = new Set([first.ref.filePath, second.ref.filePath, firstTask, secondTask]);
            const corpusReads = reads.filter((path) => owned.has(path));
            expect(corpusReads).toHaveLength(4);
            expect(new Set(corpusReads).size).toBe(corpusReads.length);
            for (const path of [first.ref.filePath, second.ref.filePath, firstTask, secondTask]) {
                rmSync(path, { force: true });
            }
        });
    });

    describe('show', () => {
        test('returns a feature by ID', async () => {
            const list = await svc.list();
            const first = list[0];
            if (!first) return;
            const shown = await svc.show(first.id);
            expect(shown).not.toBeNull();
            if (shown) {
                expect(shown.id).toBe(first.id);
                expect(shown.content).toBeTruthy();
            }
        });

        test('returns null for unknown ID', async () => {
            const shown = await svc.show('ZZZZZ');
            expect(shown).toBeNull();
        });
    });

    describe('update', () => {
        test('sets a scalar frontmatter field via the write path', async () => {
            const created = await svc.create('Updatable Feature');
            const result = await svc.update(created.ref.id, 'priority', 'P0');
            expect(result.ref.id).toBe(created.ref.id);
            const shown = await svc.show(created.ref.id);
            expect(shown?.frontmatter.priority).toBe('P0');
        });

        test('update throws for an unknown feature ID', async () => {
            await expect(svc.update('ZZZZZ', 'priority', 'P0')).rejects.toThrow(/not found/);
        });

        test('rejects status via --field so the lifecycle guard cannot be bypassed', async () => {
            const created = await svc.create('Guarded Feature');
            // A status write through updateFrontmatter would skip the FSM guard,
            // the History append, and the feature.transitioned event.
            await expect(svc.update(created.ref.id, 'status', 'done')).rejects.toThrow(/not settable via update/);
            const shown = await svc.show(created.ref.id);
            expect(shown?.status).toBe('backlog');
        });

        test('rejects machine-owned keys (id, timestamps, schema_version)', async () => {
            const created = await svc.create('Machine Keys Feature');
            for (const key of ['id', 'schema_version', 'created_at', 'updated_at']) {
                await expect(svc.update(created.ref.id, key, 'x')).rejects.toThrow(/not settable via update/);
            }
        });
    });

    describe('updateSection', () => {
        test('replaces an existing feature section body from a file', async () => {
            const created = await svc.create('Section Feature');
            const source = join(root, 'feature-goal.md');
            writeFileSync(source, 'A sharper goal.\n');

            const result = await svc.updateSection(created.ref.id, 'Goal', source);

            expect(result.ref.id).toBe(created.ref.id);
            const shown = await svc.show(created.ref.id);
            expect(shown?.content).toContain('## Goal\n\nA sharper goal.\n');
        });

        test('strips a duplicate leading section heading from the source file', async () => {
            const created = await svc.create('Heading Strip Feature');
            const source = join(root, 'feature-ac.md');
            writeFileSync(source, '## Acceptance Criteria\n\n```gherkin\nFeature: X\n```\n');

            await svc.updateSection(created.ref.id, 'Acceptance Criteria', source);

            const shown = await svc.show(created.ref.id);
            expect(shown?.content).toContain('## Acceptance Criteria\n\n```gherkin\nFeature: X\n```\n');
            expect(shown?.content).not.toContain('## Acceptance Criteria\n## Acceptance Criteria');
        });

        test('warns at write time when Gherkin AC lacks a Feature: line', async () => {
            const created = await svc.create('BDD Warn Feature');
            const source = join(root, 'feature-ac-nofeature.md');
            writeFileSync(source, '```gherkin\n  Scenario: Alpha\n    Given x\n    Then y\n```\n');

            const result = await svc.updateSection(created.ref.id, 'Acceptance Criteria', source);

            expect((result.warnings ?? []).join('\n')).toContain('L3.ac-bdd-error');
        });

        test('stays silent for a checklist-tier AC', async () => {
            const created = await svc.create('Checklist AC Feature');
            const source = join(root, 'feature-ac-checklist.md');
            writeFileSync(source, '- [ ] R1 — Alpha\n- [ ] R2 — Beta\n');

            const result = await svc.updateSection(created.ref.id, 'Acceptance Criteria', source);

            expect((result.warnings ?? []).join('\n')).not.toContain('L3.ac-bdd-error');
        });

        test('R3 (1180): a deprecated feature still accepts the section write but warns it is frozen', async () => {
            const created = await svc.create('Frozen Section Feature');
            await svc.transition(created.ref.id, 'deprecated');
            const source = join(root, 'feature-goal-frozen.md');
            writeFileSync(source, 'Removal-scoped goal rewrite.\n');

            const result = await svc.updateSection(created.ref.id, 'Goal', source);

            // The write lands (no error, exit code would stay 0); the freeze note rides warnings[].
            expect(result.warnings ?? []).toContain(
                `Feature ${created.ref.id} is deprecated (frozen); change it only as part of removal`,
            );
            const shown = await svc.show(created.ref.id);
            expect(shown?.content).toContain('## Goal\n\nRemoval-scoped goal rewrite.\n');
            expect(shown?.status).toBe('deprecated');
        });

        test('throws with available sections when the section is absent', async () => {
            const created = await svc.create('Missing Section Feature');
            const source = join(root, 'feature-missing.md');
            writeFileSync(source, 'body\n');

            await expect(svc.updateSection(created.ref.id, 'Background', source)).rejects.toThrow(
                /Available sections: Goal, Scope, Acceptance Criteria, Tasks, Notes, History.*spur task sections <wbs> list/,
            );
        });
    });

    describe('transition — actor attribution', () => {
        // Why: the API caller's identity must reach the History audit line, not be
        // silently replaced by 'system'. A regression here (dropping the actor arg)
        // would make every feature transition look system-initiated.
        test('per-call actor is recorded in the History line', async () => {
            const created = await svc.create('Attributed Feature');
            await svc.transition(created.ref.id, 'active', 'alice@example.com');
            const shown = await svc.show(created.ref.id);
            expect(shown?.content).toMatch(/backlog → active \(alice@example\.com\)/);
        });

        test('falls back to "system" when no actor is given', async () => {
            const created = await svc.create('Unattributed Feature');
            await svc.transition(created.ref.id, 'active');
            const shown = await svc.show(created.ref.id);
            expect(shown?.content).toMatch(/backlog → active \(system\)/);
        });
    });

    describe('create allocation is race-safe (R1, DD-14)', () => {
        test('sequential child creates allocate distinct digits (A1, A2, A3)', async () => {
            const fs = createNodeFileSystem(root);
            const dir = join(root, 'seq-features');
            await fs.ensureDir(dir);
            const seqSvc = new FeatureService({
                fs,
                featuresDir: dir,
                tasksDir,
                writeService: new PlanningWriteService({ fs }),
            });
            const parent = await seqSvc.create('Seq Parent'); // → 'A'
            const c1 = await seqSvc.create('Child 1', parent.ref.id);
            const c2 = await seqSvc.create('Child 2', parent.ref.id);
            const c3 = await seqSvc.create('Child 3', parent.ref.id);
            expect([c1.ref.id, c2.ref.id, c3.ref.id]).toEqual([
                `${parent.ref.id}1`,
                `${parent.ref.id}2`,
                `${parent.ref.id}3`,
            ]);
        });

        test('depth-3 allocation: A1 → A11, A12 (length = depth, parent = drop last char)', async () => {
            const fs = createNodeFileSystem(root);
            const dir = join(root, 'deep-features');
            await fs.ensureDir(dir);
            const deepSvc = new FeatureService({
                fs,
                featuresDir: dir,
                tasksDir,
                writeService: new PlanningWriteService({ fs }),
            });
            const a = await deepSvc.create('Group'); // → 'A'
            const a1 = await deepSvc.create('Child', a.ref.id); // → 'A1'
            const a11 = await deepSvc.create('Grandchild 1', a1.ref.id); // → 'A11'
            const a12 = await deepSvc.create('Grandchild 2', a1.ref.id); // → 'A12'
            expect(a1.ref.id).toBe(`${a.ref.id}1`);
            expect(a11.ref.id).toBe(`${a1.ref.id}1`);
            expect(a12.ref.id).toBe(`${a1.ref.id}2`);
            expect(deepSvc.depthOf(a11.ref.id)).toBe(3);
            expect(deepSvc.parentOf(a11.ref.id)).toBe(a1.ref.id);
        });

        // F3 "Hierarchical ID allocation", pinned exactly: next child digit + its file name, and
        // the next free group letter for a parentless create.
        test('given A with A1 and A2, --parent A allocates A3_x.md and no parent allocates B', async () => {
            const fs = createNodeFileSystem(root);
            const dir = join(root, 'f3-features');
            await fs.ensureDir(dir);
            const s = new FeatureService({
                fs,
                featuresDir: dir,
                tasksDir,
                writeService: new PlanningWriteService({ fs }),
            });
            await s.create('Group');
            await s.create('One', 'A');
            await s.create('Two', 'A');
            const a3 = await s.create('X', 'A');
            expect(a3.ref.id).toBe('A3');
            expect(await fs.exists(join(dir, 'A3_x.md'))).toBe(true);
            expect((await s.create('Next group')).ref.id).toBe('B');
        });

        test('concurrent creates never produce duplicate IDs — the loser fails loudly, not silently', async () => {
            // The create-lock makes allocation+write one critical section. Under
            // concurrency the lock holder wins; contenders throw a lock error
            // (fail-loud) rather than allocating the same ID and clobbering.
            const fs = createNodeFileSystem(root);
            const dir = join(root, 'race-features');
            await fs.ensureDir(dir);
            const raceSvc = new FeatureService({
                fs,
                featuresDir: dir,
                tasksDir,
                writeService: new PlanningWriteService({ fs }),
            });
            const parent = await raceSvc.create('Race Parent'); // → 'A'
            const settled = await Promise.allSettled([
                raceSvc.create('Child 1', parent.ref.id),
                raceSvc.create('Child 2', parent.ref.id),
                raceSvc.create('Child 3', parent.ref.id),
            ]);
            const succeeded = settled
                .filter(
                    (s): s is PromiseFulfilledResult<Awaited<ReturnType<typeof raceSvc.create>>> =>
                        s.status === 'fulfilled',
                )
                .map((s) => s.value.ref.id);
            // Invariant: every successful create has a distinct ID (no clobbering).
            expect(new Set(succeeded).size).toBe(succeeded.length);
            for (const id of succeeded) {
                expect(id).toMatch(new RegExp(`^${parent.ref.id}[1-9]$`));
            }
            // And the corpus on disk has no duplicate child IDs either.
            const onDisk = (await raceSvc.list()).map((f) => f.id).filter((id) => id.length === 2);
            expect(new Set(onDisk).size).toBe(onDisk.length);
        });
    });

    describe('refresh — INDEX tree + Tasks auto-population (R1/R2/R3)', () => {
        // Build an isolated corpus: A, A1 (child), B + one task linked to A.
        async function seedRefreshCorpus(): Promise<{
            svc: FeatureService;
            featuresDir: string;
            tasksDir: string;
            cleanup(): void;
        }> {
            const r = mkdtempSync(join(tmpdir(), 'spur-fs-refresh-'));
            const fdir = join(r, 'features');
            const tdir = join(r, 'tasks');
            const fs = createNodeFileSystem(r);
            await fs.ensureDir(fdir);
            await fs.ensureDir(tdir);
            const write = new PlanningWriteService({ fs });
            const s = new FeatureService({ fs, featuresDir: fdir, tasksDir: tdir, writeService: write });
            await s.create('Foundation'); // A
            await s.create('Sub', 'A'); // A1
            await s.create('Agents'); // B
            // A task linked to feature A.
            await new TaskService({ fs, tasksDir: tdir, writeService: write, sectionMatrix: F_SECTION_MATRIX }).create({
                title: 'Impl foundation',
                featureId: 'A',
                status: 'backlog',
            });
            return {
                svc: s,
                featuresDir: fdir,
                tasksDir: tdir,
                cleanup: () => rmSync(r, { recursive: true, force: true }),
            };
        }

        // Task 1009 R1: skip reasons are classified, not collapsed into
        // `missing-tasks-section`. Fence corruption outranks the missing-section
        // look because an unclosed fence is the *cause* of the hidden heading.
        async function corruptA(s: FeatureService, mutate: (raw: string) => string): Promise<void> {
            const features = await s.list();
            const a = features.find((f) => f.id === 'A');
            if (!a) throw new Error('feature A not found in seed corpus');
            await Bun.write(a.filePath, mutate(await Bun.file(a.filePath).text()));
        }

        test('skip reason: unclosed fence above the Tasks heading → unclosed-code-fence (task 1008 R4, 1009 R1)', async () => {
            const { svc: s, cleanup } = await seedRefreshCorpus();
            // Corrupt feature A: an unclosed ``` fence right after the frontmatter
            // hides every section — including ## Tasks — from the parser.
            await corruptA(s, (raw) =>
                raw.replace(/^(---\r?\n[\s\S]*?\r?\n---\r?\n)/, `$1\`\`\`text\nnever closed\n\n`),
            );

            const { skipped } = await s.refresh();
            cleanup();
            expect(skipped).toContainEqual({ id: 'A', reason: 'unclosed-code-fence' });
            // Healthy siblings still populate — only the corrupted one is skipped.
            expect(skipped.find((x) => x.id === 'A1')).toBeUndefined();
        });

        test('skip reason: fence opened after the Tasks region → unclosed-code-fence, not a write', async () => {
            const { svc: s, cleanup } = await seedRefreshCorpus();
            // The Tasks section is visible here — the fence opens at EOF — proving
            // the fence check runs before refresh attempts the marker-region write.
            await corruptA(s, (raw) => `${raw}\n\`\`\`text\nnever closed\n`);

            const { skipped } = await s.refresh();
            cleanup();
            expect(skipped).toContainEqual({ id: 'A', reason: 'unclosed-code-fence' });
        });

        test('skip reason: duplicate top-level section → duplicate-sections', async () => {
            const { svc: s, cleanup } = await seedRefreshCorpus();
            // A second ## Notes at EOF is dropped at parse time; a write would
            // serialize fewer sections than the input, so refresh must skip.
            await corruptA(s, (raw) => `${raw}\n## Notes\n\ndup body\n`);

            const { skipped } = await s.refresh();
            cleanup();
            expect(skipped).toContainEqual({ id: 'A', reason: 'duplicate-sections' });
        });

        test('skip reason: Tasks section without the auto-gen markers → no-tasks-marker-region', async () => {
            const { svc: s, cleanup } = await seedRefreshCorpus();
            await corruptA(s, (raw) =>
                raw
                    .replace('<!-- AUTO-GENERATED by spur feature refresh -->\n', '')
                    .replace('<!-- END AUTO-GENERATED -->\n', ''),
            );

            const { skipped } = await s.refresh();
            cleanup();
            expect(skipped).toContainEqual({ id: 'A', reason: 'no-tasks-marker-region' });
        });

        test('an unexpected replaceMarkerRegion error surfaces instead of mislabeling as no-tasks-marker-region', async () => {
            const { svc: s, cleanup } = await seedRefreshCorpus();
            const spy = spyOn(MarkdownDocument.prototype, 'replaceMarkerRegion').mockImplementation(() => {
                throw new Error('some future domain guard');
            });
            try {
                await expect(s.refresh()).rejects.toThrow('some future domain guard');
            } finally {
                spy.mockRestore();
                cleanup();
            }
        });

        test('skip reason: balanced doc with no Tasks heading → missing-tasks-section', async () => {
            const { svc: s, cleanup } = await seedRefreshCorpus();
            await corruptA(s, (raw) => raw.replace(/## Tasks[\s\S]*?(?=## Notes)/, ''));

            const { skipped } = await s.refresh();
            cleanup();
            expect(skipped).toContainEqual({ id: 'A', reason: 'missing-tasks-section' });
        });

        test('R1: INDEX.md renders a deterministic ID-encoded tree with status + links', async () => {
            const { svc: s, featuresDir, cleanup } = await seedRefreshCorpus();
            const { index } = await s.refresh();
            const onDisk = await createNodeFileSystem().readFile(`${featuresDir}/INDEX.md`);
            cleanup();

            // Golden shape: header, marker region, A then its child A1 (indented, └──), then B.
            expect(index).toBe(onDisk); // returned value === written file
            const lines = index.split('\n');
            expect(lines[0]).toBe('# Feature Index');
            expect(index).toContain('<!-- AUTO-GENERATED by spur feature refresh -->');
            const aLine = lines.findIndex((l) => l.includes('**A**:'));
            const a1Line = lines.findIndex((l) => l.includes('**A1**:'));
            const bLine = lines.findIndex((l) => l.includes('**B**:'));
            expect(aLine).toBeLessThan(a1Line); // parent before child
            expect(a1Line).toBeLessThan(bLine); // A subtree before B
            expect(lines[a1Line]).toContain('└── '); // last (only) child connector
            expect(lines[a1Line]?.startsWith('    ')).toBe(true); // indented (depth 1)
            expect(index).toContain('[A_foundation.md](./A_foundation.md)'); // relative link
            expect(index).toContain('[backlog] **A**'); // status badge
        });

        test('R1: INDEX render is deterministic — two refreshes produce identical output', async () => {
            const { svc: s, cleanup } = await seedRefreshCorpus();
            const first = (await s.refresh()).index;
            const second = (await s.refresh()).index;
            cleanup();
            expect(second).toBe(first);
        });

        test('R2: ## Tasks rewritten only between markers; content outside markers byte-preserved', async () => {
            const { svc: s, featuresDir, cleanup } = await seedRefreshCorpus();
            const fs = createNodeFileSystem();
            const before = await fs.readFile(`${featuresDir}/A_foundation.md`);
            await s.refresh();
            const after = await fs.readFile(`${featuresDir}/A_foundation.md`);
            cleanup();

            // The linked task appears inside the Tasks marker region.
            expect(after).toContain('| 0001 | Impl foundation | backlog |');
            // Everything BEFORE the Tasks section is byte-identical.
            const cut = (s2: string) => s2.slice(0, s2.indexOf('## Tasks'));
            expect(cut(after)).toBe(cut(before));
            // The Goal/Scope/AC/Notes/History headings are all still present.
            for (const h of ['## Goal', '## Scope', '## Acceptance Criteria', '## Notes', '## History']) {
                expect(after).toContain(h);
            }
        });

        test('R2: task files are never modified by refresh', async () => {
            const { svc: s, tasksDir, cleanup } = await seedRefreshCorpus();
            const fs = createNodeFileSystem();
            const taskFile = `${tasksDir}/0001_impl-foundation.md`;
            const before = await fs.readFile(taskFile);
            await s.refresh();
            const after = await fs.readFile(taskFile);
            cleanup();
            expect(after).toBe(before); // byte-identical — task untouched
        });

        // A refresh whose rosters are already current must not rewrite anything: an
        // unconditional write made `tasksUpdated` count writes rather than changes, which
        // hid real roster drift among a pile of no-op touches.
        test('R2: a second refresh changes nothing and reports zero updates', async () => {
            const { svc: s, featuresDir, cleanup } = await seedRefreshCorpus();
            const fs = createNodeFileSystem();
            const first = await s.refresh();
            const afterFirst = await fs.readFile(`${featuresDir}/A_foundation.md`);
            const second = await s.refresh();
            const afterSecond = await fs.readFile(`${featuresDir}/A_foundation.md`);
            cleanup();

            expect(first.tasksUpdated).toBeGreaterThan(0); // first pass populates rosters
            expect(second.tasksUpdated).toBe(0); // nothing drifted → nothing written
            expect(afterSecond).toBe(afterFirst); // byte-identical
        });

        // Scoping keeps a refresh from sweeping unrelated features into the working tree
        // alongside scoped work.
        test('R5 (0625): --feature restricts the Tasks rewrite to the named feature', async () => {
            const { svc: s, featuresDir, cleanup } = await seedRefreshCorpus();
            const fs = createNodeFileSystem();
            const bBefore = await fs.readFile(`${featuresDir}/B_agents.md`);
            const result = await s.refresh({ featureId: 'A' });
            const aAfter = await fs.readFile(`${featuresDir}/A_foundation.md`);
            const bAfter = await fs.readFile(`${featuresDir}/B_agents.md`);
            cleanup();

            expect(result.tasksUpdated).toBe(1); // only A
            expect(aAfter).toContain('| 0001 | Impl foundation | backlog |'); // A populated
            expect(bAfter).toBe(bBefore); // unrelated feature untouched
        });

        test('R2: a feature with no linked tasks gets a "no tasks" placeholder', async () => {
            const { svc: s, featuresDir, cleanup } = await seedRefreshCorpus();
            await s.refresh();
            const bFile = await createNodeFileSystem().readFile(`${featuresDir}/B_agents.md`);
            cleanup();
            expect(bFile).toContain('_No linked tasks._');
        });

        test('R3 dogfood: refresh against a COPY of the real docs/features corpus renders every node + preserves files', async () => {
            // Operate on a COPY — never the live repo. The real corpus is the
            // multi-depth fixture the Solution requires (A, B/B1, F/F1..F6, H/H1..H3).
            const repoRoot = join(import.meta.dir, '..', '..', '..', '..');
            const realFeatures = join(repoRoot, 'docs', 'features');
            const tmp = mkdtempSync(join(tmpdir(), 'spur-fs-corpus-'));
            const fdir = join(tmp, 'features');
            const tdir = join(tmp, 'tasks');
            const rfs = createNodeFileSystem();
            await rfs.ensureDir(fdir);
            await rfs.ensureDir(tdir);
            const realNames = (await rfs.readDir(realFeatures)).filter((n) => /^[A-Z][1-9]*_.+\.md$/.test(n));
            for (const name of realNames) {
                writeFileSync(join(fdir, name), await rfs.readFile(join(realFeatures, name)));
            }

            const s = new FeatureService({
                fs: createNodeFileSystem(),
                featuresDir: fdir,
                tasksDir: tdir,
                writeService: new PlanningWriteService({ fs: createNodeFileSystem() }),
            });
            const { index, tasksUpdated } = await s.refresh();
            // INDEX lists every corpus feature, in deterministic ID order.
            for (const name of realNames) {
                const id = name.match(/^([A-Z][1-9]*)_/)?.[1];
                if (id) expect(index).toContain(`**${id}**`);
            }
            // Every feature has a Tasks marker region → none is skipped for a missing region.
            // `tasksUpdated` counts features whose roster actually CHANGED, so it is bounded by
            // the corpus size rather than equal to it: this fixture copies no tasks, so any
            // feature already showing the empty-roster placeholder needs no write.
            expect(tasksUpdated).toBeLessThanOrEqual(realNames.length);
            // …and the repopulation itself is proven directly: with an empty tasks dir every
            // feature must end up carrying the placeholder, written this pass or already correct.
            for (const name of realNames) {
                const content = await createNodeFileSystem().readFile(join(fdir, name));
                expect(content).toContain('_No linked tasks._');
            }
            // A second pass is a no-op — nothing drifted, so nothing is rewritten.
            expect((await s.refresh()).tasksUpdated).toBe(0);
            // Each rewritten feature still parses (no corruption) and keeps its Goal.
            for (const name of realNames) {
                const content = await createNodeFileSystem().readFile(join(fdir, name));
                expect(content).toContain('AUTO-GENERATED');
                expect(content).toContain('END AUTO-GENERATED');
            }
            rmSync(tmp, { recursive: true, force: true });
        });
    });

    describe('move — cascade rename (R1/R2/R3, DD-14)', () => {
        // Isolated corpus: A, A1 (child), A11 (grandchild), B + a task linked to A1.
        async function seedMoveCorpus(): Promise<{
            svc: FeatureService;
            featuresDir: string;
            tasksDir: string;
            fs: ReturnType<typeof createNodeFileSystem>;
            cleanup(): void;
        }> {
            const r = mkdtempSync(join(tmpdir(), 'spur-fs-move-'));
            const fdir = join(r, 'features');
            const tdir = join(r, 'tasks');
            const fs = createNodeFileSystem(r);
            await fs.ensureDir(fdir);
            await fs.ensureDir(tdir);
            const write = new PlanningWriteService({ fs });
            const s = new FeatureService({ fs, featuresDir: fdir, tasksDir: tdir, writeService: write });
            await s.create('Foundation'); // A
            await s.create('Sub', 'A'); // A1
            await s.create('Deep', 'A1'); // A11
            await s.create('Other'); // B
            await new TaskService({ fs, tasksDir: tdir, writeService: write, sectionMatrix: F_SECTION_MATRIX }).create({
                title: 'impl sub',
                featureId: 'A1',
            });
            return {
                svc: s,
                featuresDir: fdir,
                tasksDir: tdir,
                fs,
                cleanup: () => rmSync(r, { recursive: true, force: true }),
            };
        }

        test('R1: cascades the subtree (A1→B1, A11→B11); files renamed, others untouched', async () => {
            const { svc: s, featuresDir, fs, cleanup } = await seedMoveCorpus();
            const result = await s.move('A1', 'B');
            expect(result.movedCount).toBe(2);
            expect(result.mapping).toEqual({ A1: 'B1', A11: 'B11' });
            // New files exist, old gone; A and B untouched.
            expect(await fs.exists(join(featuresDir, 'B1_sub.md'))).toBe(true);
            expect(await fs.exists(join(featuresDir, 'B11_deep.md'))).toBe(true);
            expect(await fs.exists(join(featuresDir, 'A1_sub.md'))).toBe(false);
            expect(await fs.exists(join(featuresDir, 'A11_deep.md'))).toBe(false);
            expect(await fs.exists(join(featuresDir, 'A_foundation.md'))).toBe(true);
            // The moved file's id frontmatter is rewritten + a move History line appended.
            const b1 = await fs.readFile(join(featuresDir, 'B1_sub.md'));
            expect(b1).toContain('id: "B1"');
            expect(b1).toContain('# B1: Sub');
            expect(b1).toContain('moved A1 → B1');
            expect(await fs.readFile(join(featuresDir, 'B11_deep.md'))).toContain('# B11: Deep');
            cleanup();
        });

        test('a batch mid-wave failure rolls back the earlier complete subtree', async () => {
            const { svc, featuresDir, tasksDir, fs: realFs, cleanup } = await seedMoveCorpus();
            try {
                await svc.create('Third');
                const rows = [
                    { id: 'A1', parent: 'B' },
                    { id: 'C', parent: 'B' },
                ];
                const plan = await svc.moveBatch(rows, { dryRun: true });
                let writes = 0;
                const failingFs = {
                    ...realFs,
                    writeFile: async (path: string, content: string) => {
                        if (path.startsWith(featuresDir) && path.includes('.tmp') && ++writes === 3) {
                            throw new Error('injected second-subtree failure');
                        }
                        return realFs.writeFile(path, content);
                    },
                } as ReturnType<typeof createNodeFileSystem>;
                const failing = new FeatureService({
                    fs: failingFs,
                    featuresDir,
                    tasksDir,
                    writeService: new PlanningWriteService({ fs: failingFs }),
                });
                await expect(failing.moveBatch(rows, { expectedDigest: plan.planDigest })).rejects.toThrow(
                    /rolled back/,
                );
                expect(await realFs.exists(join(featuresDir, 'A1_sub.md'))).toBe(true);
                expect(await realFs.exists(join(featuresDir, 'A11_deep.md'))).toBe(true);
                expect(await realFs.exists(join(featuresDir, 'C_third.md'))).toBe(true);
                expect(await realFs.exists(join(featuresDir, 'B1_sub.md'))).toBe(false);
                expect(await realFs.exists(join(featuresDir, 'B11_deep.md'))).toBe(false);
            } finally {
                cleanup();
            }
        });

        test('a failed restoration is reported as incomplete rollback', async () => {
            const { featuresDir, tasksDir, fs: realFs, cleanup } = await seedMoveCorpus();
            try {
                let writes = 0;
                const failingFs = {
                    ...realFs,
                    writeFile: async (path: string, content: string) => {
                        if (path.startsWith(featuresDir) && path.includes('.tmp') && ++writes >= 2) {
                            throw new Error('injected persistent write failure');
                        }
                        return realFs.writeFile(path, content);
                    },
                } as ReturnType<typeof createNodeFileSystem>;
                const failing = new FeatureService({
                    fs: failingFs,
                    featuresDir,
                    tasksDir,
                    writeService: new PlanningWriteService({ fs: failingFs }),
                });
                await expect(failing.move('A1', 'B')).rejects.toThrow(/rollback incomplete/);
            } finally {
                cleanup();
            }
        });

        test('R2: every linked task feature_id edge is updated', async () => {
            const { svc: s, tasksDir, fs, cleanup } = await seedMoveCorpus();
            const result = await s.move('A1', 'B');
            expect(result.tasksUpdated).toEqual(['0001']);
            const task = await fs.readFile(join(tasksDir, '0001_impl-sub.md'));
            expect(task).toContain('feature_id: B1');
            expect(task).toContain('- Feature: B1');
            // F3 "Moves cascade": the edge rewrite is audited in the task's History too.
            expect(task).toMatch(/^- \S+ feature_id A1 → B1 \(system\)$/m);
            cleanup();
        });

        test('R2b: multi-folder corpus — feature_id edges outside active tasksDir are updated', async () => {
            // Dogfood 2026-07-28: move reported tasksUpdated:[] when tasks lived in
            // docs/tasks2/tasks3 while FeatureService only scanned active tasksDir.
            const r = mkdtempSync(join(tmpdir(), 'spur-fs-move-mf-'));
            const fdir = join(r, 'features');
            const tdir = join(r, 'tasks');
            const tdir2 = join(r, 'tasks2');
            const fs = createNodeFileSystem(r);
            await fs.ensureDir(fdir);
            await fs.ensureDir(tdir);
            await fs.ensureDir(tdir2);
            const write = new PlanningWriteService({ fs });
            // Seed features + a task in the secondary folder only.
            const s = new FeatureService({
                fs,
                featuresDir: fdir,
                tasksDir: tdir,
                foldersConfig: {
                    folders: {
                        tasks: { baseCounter: 0 },
                        tasks2: { baseCounter: 100 },
                    },
                },
                writeService: write,
            });
            await s.create('Foundation'); // A
            await s.create('Sub', 'A'); // A1
            await s.create('Other'); // B
            // Hand-write a task in tasks2 linked to A1 (not in active tasksDir).
            writeFileSync(
                join(tdir2, '0100_secondary.md'),
                [
                    '---',
                    'schema_version: 1',
                    'name: "secondary"',
                    'status: backlog',
                    'feature_id: A1',
                    'created_at: 2026-07-28T00:00:00.000Z',
                    'updated_at: 2026-07-28T00:00:00.000Z',
                    '---',
                    '',
                    '# 0100 secondary',
                ].join('\n'),
            );
            const result = await s.move('A1', 'B');
            expect(result.mapping.A1).toBe('B1');
            expect(result.tasksUpdated).toContain('0100');
            const task = await fs.readFile(join(tdir2, '0100_secondary.md'));
            expect(task).toContain('feature_id: B1');
            rmSync(r, { recursive: true, force: true });
        });

        test('R3: --dry-run reports the plan with ZERO writes', async () => {
            const { svc: s, featuresDir, tasksDir, fs, cleanup } = await seedMoveCorpus();
            const result = await s.move('A1', 'B', { dryRun: true });
            expect(result.dryRun).toBe(true);
            expect(result.mapping).toEqual({ A1: 'B1', A11: 'B11' });
            expect(result.tasksUpdated).toEqual(['0001']);
            // Nothing changed on disk.
            expect(await fs.exists(join(featuresDir, 'A1_sub.md'))).toBe(true);
            expect(await fs.exists(join(featuresDir, 'B1_sub.md'))).toBe(false);
            expect(await fs.readFile(join(tasksDir, '0001_impl-sub.md'))).toContain('feature_id: A1');
            cleanup();
        });

        test('R1: rejects moving a feature into its own subtree', async () => {
            const { svc: s, cleanup } = await seedMoveCorpus();
            await expect(s.move('A', 'A1')).rejects.toThrow(/into itself or its own subtree/);
            cleanup();
        });

        test('R1: allocation skips taken sibling digits (B1 taken → A1 moves to B2)', async () => {
            const { svc: s, featuresDir, fs, cleanup } = await seedMoveCorpus();
            await s.create('Occupant', 'B'); // B1 now taken
            const result = await s.move('A1', 'B');
            // A1 maps to the next FREE digit under B (B1 taken → B2); cascade ok.
            expect(result.mapping.A1).toBe('B2');
            expect(result.mapping.A11).toBe('B21');
            expect(await fs.exists(join(featuresDir, 'B2_sub.md'))).toBe(true);
            cleanup();
        });

        test('R3: a mid-cascade write failure rolls back (best-effort) — originals restored', async () => {
            const { svc: _s, featuresDir, tasksDir, fs: realFs, cleanup } = await seedMoveCorpus();
            // Wrap fs so the SECOND real feature-file write (the B11 grandchild) throws,
            // after B1 was already written — exercising the rollback path.
            let featureWrites = 0;
            const failingFs = {
                ...realFs,
                writeFile: async (p: string, c: string) => {
                    // atomicWriteAsync writes a temp file in the features dir; count those.
                    if (p.startsWith(featuresDir) && p.includes('.tmp')) {
                        featureWrites += 1;
                        if (featureWrites === 2) throw new Error('injected mid-cascade failure');
                    }
                    return realFs.writeFile(p, c);
                },
            } as ReturnType<typeof createNodeFileSystem>;
            const s = new FeatureService({
                fs: failingFs,
                featuresDir,
                tasksDir,
                writeService: new PlanningWriteService({ fs: failingFs }),
            });
            await expect(s.move('A1', 'B')).rejects.toThrow(/rolled back/);
            // Best-effort rollback: the first-written B1 is removed, originals restored.
            expect(await realFs.exists(join(featuresDir, 'B1_sub.md'))).toBe(false);
            expect(await realFs.exists(join(featuresDir, 'A1_sub.md'))).toBe(true);
            expect(await realFs.exists(join(featuresDir, 'A11_deep.md'))).toBe(true);
            cleanup();
        });

        test('R3: a genuine deep-id collision is rejected before ANY write', async () => {
            // Set up so the cascade WOULD map a grandchild onto an existing id:
            // B1 is free (so A1→B1, A11→B11), but B11 already exists → collision.
            const { svc: s, featuresDir, fs, cleanup } = await seedMoveCorpus();
            // Hand-seed a stray B11 (occupies the grandchild target) without taking B1.
            writeFileSync(
                join(featuresDir, 'B11_stray.md'),
                [
                    '---',
                    'schema_version: 1',
                    'id: "B11"',
                    'name: "Stray"',
                    'status: backlog',
                    'priority: P2',
                    'created_at: 2026-06-14T00:00:00.000Z',
                    'updated_at: 2026-06-14T00:00:00.000Z',
                    '---',
                    '',
                    '# B11: Stray',
                ].join('\n'),
            );
            await expect(s.move('A1', 'B')).rejects.toThrow(/collision/);
            // Zero writes: A1/A11 still in place, no B1 created.
            expect(await fs.exists(join(featuresDir, 'A1_sub.md'))).toBe(true);
            cleanup();
        });
    });

    describe('feature status sync', () => {
        test('deriveFeatureStatus returns no-op when no linked tasks exist', async () => {
            const feat = await svc.create('Sync Test Empty');
            const prop = await svc.deriveFeatureStatus(feat.ref.id);
            expect(prop.from).toBe('backlog');
            expect(prop.to).toBe('backlog');
            expect(prop.reason).toBe('No linked tasks found');
        });

        test('R4 (1180): deriveFeatureStatus keeps a deprecated feature deprecated despite a live task', async () => {
            const feat = await svc.create('Sync Test Deprecated');
            await svc.transition(feat.ref.id, 'deprecated');
            writeFileSync(
                join(tasksDir, '9920_dep-live.md'),
                `---
schema_version: 1
wbs: "9920"
name: "Dep Live"
status: "wip"
feature_id: "${feat.ref.id}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# 9920: Dep Live
`,
            );
            const prop = await svc.deriveFeatureStatus(feat.ref.id);
            expect(prop).toMatchObject({
                from: 'deprecated',
                to: 'deprecated',
                reason: 'Feature is deprecated (frozen)',
            });
            // sync must not move it, with or without --force.
            expect((await svc.syncFeature(feat.ref.id)).applied).toBe(false);
            expect((await svc.syncFeature(feat.ref.id, { force: true })).applied).toBe(false);
            expect((await svc.show(feat.ref.id))?.status).toBe('deprecated');
        });

        test('R4 (1180): deprecated stays sticky for a terminal task too (no reopen, no done proposal)', async () => {
            const feat = await svc.create('Sync Test Deprecated Terminal');
            await svc.transition(feat.ref.id, 'deprecated');
            writeFileSync(
                join(tasksDir, '9921_dep-done.md'),
                `---
schema_version: 1
wbs: "9921"
name: "Dep Done"
status: "done"
feature_id: "${feat.ref.id}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# 9921: Dep Done
`,
            );
            const prop = await svc.deriveFeatureStatus(feat.ref.id);
            expect(prop.to).toBe('deprecated');
            const res = await svc.syncFeature(feat.ref.id, { force: true });
            expect(res.applied).toBe(false);
            expect((await svc.show(feat.ref.id))?.status).toBe('deprecated');
        });

        // ── 1191 R1 / AC6: `deprecated` is terminal-linked in derivation ──

        test('R1 (1191): a feature whose only remaining linked task is deprecated still leaves verifying', async () => {
            await withDerivationFixture(
                'Sync Deprecated Terminal Linked',
                [
                    { wbs: '9930', name: 'Frozen', status: 'deprecated' },
                    { wbs: '9931', name: 'Landed', status: 'done' },
                ],
                async (featureId) => {
                    await svc.transition(featureId, 'active');
                    await svc.transition(featureId, 'verifying');
                    // 1119: completion needs the feature-verification receipt — fixture it.
                    await recordVerificationReceipt(featureId);

                    const prop = await svc.deriveFeatureStatus(featureId);
                    expect(prop.from).toBe('verifying');
                    expect(prop.to).toBe('done');
                    expect(prop.reason).toContain('All linked tasks are terminal');
                    expect(prop.hops).toEqual(['done']);

                    const res = await svc.syncFeature(featureId);
                    expect(res.applied).toBe(true);
                    expect((await svc.show(featureId))?.status).toBe('done');
                },
            );
        });

        test('R1 (1191): a deprecated task does not reopen a closed feature', async () => {
            await withDerivationFixture(
                'Sync Deprecated Closed',
                [{ wbs: '9932', name: 'Frozen After Landing', status: 'deprecated' }],
                async (featureId) => {
                    await svc.transition(featureId, 'active');
                    await svc.transition(featureId, 'verifying');
                    await svc.transition(featureId, 'done');

                    const prop = await svc.deriveFeatureStatus(featureId);
                    expect(prop.from).toBe('done');
                    expect(prop.to).toBe('done');
                    expect(prop.reason).toBe('All linked tasks are terminal and feature is closed');
                    expect(prop.requiresConfirm).toBeUndefined();

                    expect((await svc.syncFeature(featureId, { force: true })).applied).toBe(false);
                    expect((await svc.show(featureId))?.status).toBe('done');
                },
            );
        });

        test('R1 (1191): deprecated is never active work but still yields a blocked proposal', async () => {
            // Neighbour pin: `activeTasks` keeps reading wip/testing only, so a live
            // `wip` still decides the active proposal beside a frozen sibling.
            await withDerivationFixture(
                'Sync Deprecated Plus Wip',
                [
                    { wbs: '9934', name: 'Frozen', status: 'deprecated' },
                    { wbs: '9935', name: 'Live', status: 'wip' },
                ],
                async (featureId) => {
                    const prop = await svc.deriveFeatureStatus(featureId);
                    expect(prop.from).toBe('backlog');
                    expect(prop.to).toBe('active');
                    expect(prop.reason).toContain('active work');
                },
            );

            // Consumer at the blocked branch: once the frozen task stops counting as
            // non-terminal, the remaining live task's state is what the feature reads.
            await withDerivationFixture(
                'Sync Deprecated Plus Blocked',
                [
                    { wbs: '9936', name: 'Frozen', status: 'deprecated' },
                    { wbs: '9937', name: 'Impeded', status: 'blocked' },
                ],
                async (featureId) => {
                    const prop = await svc.deriveFeatureStatus(featureId);
                    expect(prop.from).toBe('backlog');
                    expect(prop.to).toBe('blocked');
                    expect(prop.hops).toEqual(['blocked']);
                },
            );
        });

        test('R1 (1191): the at-least-one-done rule still holds for a deprecated-only roster', async () => {
            await withDerivationFixture(
                'Sync Deprecated Only',
                [{ wbs: '9933', name: 'Only Frozen', status: 'deprecated' }],
                async (featureId) => {
                    await svc.transition(featureId, 'active');
                    await svc.transition(featureId, 'verifying');

                    // `doneTasks` keeps reading `done` only: a frozen task is terminal-linked
                    // but never a completion, so the feature is neither advanced nor blocked.
                    const prop = await svc.deriveFeatureStatus(featureId);
                    expect(prop.from).toBe('verifying');
                    expect(prop.to).toBe('verifying');
                    expect(prop.reason).toBe('Linked tasks state does not trigger status transition');
                },
            );
        });

        test('deriveFeatureStatus proposes active when linked task is wip', async () => {
            const feat = await svc.create('Sync Test Active');
            const tPath = join(tasksDir, '9901_task-for-sync.md');
            writeFileSync(
                tPath,
                `---
schema_version: 1
wbs: "9901"
name: "Task for Sync"
status: "wip"
feature_id: "${feat.ref.id}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# 9901: Task for Sync
`,
            );

            const prop = await svc.deriveFeatureStatus(feat.ref.id);
            expect(prop.from).toBe('backlog');
            expect(prop.to).toBe('active');
            expect(prop.reason).toContain('active work');
            expect(prop.hops).toEqual(['active']);
        });

        test('deriveFeatureStatus proposes blocked when all non-terminal tasks are blocked', async () => {
            const feat = await svc.create('Sync Test Blocked');
            writeFileSync(
                join(tasksDir, '9902_blocked-task.md'),
                `---
schema_version: 1
wbs: "9902"
name: "Blocked Task"
status: "blocked"
feature_id: "${feat.ref.id}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# 9902: Blocked Task
`,
            );

            const prop = await svc.deriveFeatureStatus(feat.ref.id);
            expect(prop.from).toBe('backlog');
            expect(prop.to).toBe('blocked');
            expect(prop.reason).toContain('blocked');
        });

        test('deriveFeatureStatus proposes reopen (active) with requiresConfirm on a done feature', async () => {
            const feat = await svc.create('Sync Test Reopen');
            await svc.transition(feat.ref.id, 'active');
            await svc.transition(feat.ref.id, 'verifying');
            await svc.transition(feat.ref.id, 'done');

            writeFileSync(
                join(tasksDir, '9903_reopen-task.md'),
                `---
schema_version: 1
wbs: "9903"
name: "Reopen Task"
status: "wip"
feature_id: "${feat.ref.id}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# 9903: Reopen Task
`,
            );

            const prop = await svc.deriveFeatureStatus(feat.ref.id);
            expect(prop.from).toBe('done');
            expect(prop.to).toBe('active');
            expect(prop.requiresConfirm).toBe(true);

            // syncFeature without forceConfirm skips reopening
            const res = await svc.syncFeature(feat.ref.id);
            expect(res.applied).toBe(false);

            // syncFeature with forceConfirm applies reopening
            const resForce = await svc.syncFeature(feat.ref.id, { forceConfirm: true });
            expect(resForce.applied).toBe(true);
            expect(resForce.appliedHops).toEqual(['active']);
            const updated = await svc.show(feat.ref.id);
            expect(updated?.status).toBe('active');
        });

        test('syncFeature applies reopening and leaves a stale Tasks table (F81/A3 recurrence) — R2 converged', async () => {
            // Regression for 0625 R2: `syncFeature` previously wrote only the status
            // hop; the `## Tasks` projection was rewritten by a DIFFERENT verb, so a
            // bare `spur feature sync` left the roster contradicting the task edges it
            // just derived from (the A3/F81 recurrence). After the fix, an applied sync
            // refreshes the touched feature's Tasks region in the same call.
            const feat = await svc.create('Sync Converge');
            // Feature file starts with an empty AUTO-GENERATED Tasks marker region.
            const filePath = join(featuresDir, `${feat.ref.id}_sync-converge.md`);
            const raw = readFileSync(filePath, 'utf8');
            const withMarker = raw.replace(
                '<!-- AUTO-GENERATED by spur feature refresh -->',
                '<!-- AUTO-GENERATED by spur feature refresh -->\n<!-- END AUTO-GENERATED -->',
            );
            writeFileSync(filePath, withMarker);

            // A linked done task exists.
            writeFileSync(
                join(tasksDir, '9906_converge-task.md'),
                `---
schema_version: 1
wbs: "9906"
name: "Converge Task"
status: "done"
feature_id: "${feat.ref.id}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# 9906: Converge Task
`,
            );

            // Force the feature from backlog → done so a sync actually applies hops.
            await svc.transition(feat.ref.id, 'active');
            await svc.transition(feat.ref.id, 'verifying');
            // 1119: completion needs the feature-verification receipt — fixture it.
            await recordVerificationReceipt(feat.ref.id);

            const res = await svc.syncFeature(feat.ref.id, { forceConfirm: true });
            expect(res.applied).toBe(true);
            expect(res.appliedHops).toEqual(['done']);

            // The touched feature's Tasks region now reflects the linked done task
            // WITHOUT a separate `spur feature refresh` call (R2 convergence).
            const after = readFileSync(filePath, 'utf8');
            expect(after).toContain('9906');
            expect(after).toContain('done');
            expect(after).toMatch(/AUTO-GENERATED[\s\S]*END AUTO-GENERATED/);

            rmSync(filePath, { force: true });
            rmSync(join(tasksDir, '9906_converge-task.md'), { force: true });
        });

        test('syncFeature refreshes the roster when a later hop is rejected after an earlier hop landed (0625 R1/R2)', async () => {
            const feat = await svc.create('Sync Partial Converge');
            const filePath = join(featuresDir, `${feat.ref.id}_sync-partial-converge.md`);
            const raw = readFileSync(filePath, 'utf8');
            writeFileSync(
                filePath,
                raw.replace(
                    '<!-- AUTO-GENERATED by spur feature refresh -->',
                    '<!-- AUTO-GENERATED by spur feature refresh -->\n<!-- END AUTO-GENERATED -->',
                ),
            );
            const taskPath = join(tasksDir, '9907_partial-converge-task.md');
            writeFileSync(
                taskPath,
                `---
schema_version: 1
wbs: "9907"
name: "Partial Converge Task"
status: "done"
feature_id: "${feat.ref.id}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# 9907: Partial Converge Task
`,
            );
            await svc.transition(feat.ref.id, 'active');
            // 1119: the derivation must still propose `done` so the lifecycle guard is what
            // rejects the later hop — fixture the feature-verification receipt.
            await recordVerificationReceipt(feat.ref.id);

            const fs = createNodeFileSystem(root);
            const partialSvc = new FeatureService({
                fs,
                featuresDir,
                tasksDir,
                writeService: new PlanningWriteService({
                    fs,
                    lifecycle: {
                        requestTransition(_ref, currentStatus, to) {
                            return to === 'done'
                                ? { allowed: false, from: currentStatus, to, report: 'blocked after verifying' }
                                : { allowed: true, from: currentStatus, to };
                        },
                    },
                }),
            });

            await expect(partialSvc.syncFeature(feat.ref.id)).rejects.toThrow('blocked after verifying');
            expect((await partialSvc.show(feat.ref.id))?.status).toBe('verifying');
            expect(readFileSync(filePath, 'utf8')).toContain('| 9907 | Partial Converge Task | done |');

            rmSync(filePath, { force: true });
            rmSync(taskPath, { force: true });
        });

        test('syncFeature stops at verifying with receiptPending when the feature-verification receipt is missing, then completes once it lands (1119)', async () => {
            const feat = await svc.create('Sync Receipt Pending');
            const filePath = join(featuresDir, `${feat.ref.id}_sync-receipt-pending.md`);
            const taskPath = join(tasksDir, '9911_receipt-pending-task.md');
            writeFileSync(
                taskPath,
                `---
schema_version: 1
wbs: "9911"
name: "Receipt Pending Task"
status: "done"
feature_id: "${feat.ref.id}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# 9911: Receipt Pending Task
`,
            );
            await svc.transition(feat.ref.id, 'active');
            // The suite shares one tmp root and feature ids recycle after cleanup; a leftover
            // feature-latest receipt from an earlier id holder would surface as `stale` —
            // start this scenario from a clean evidence plane.
            rmSync(join(root, '.spur'), { recursive: true, force: true });

            // No receipt: the all-terminal derivation stops at verifying and reports the finding.
            const res = await svc.syncFeature(feat.ref.id);
            expect(res.applied).toBe(true);
            expect(res.appliedHops).toEqual(['verifying']);
            expect(res.proposal.from).toBe('active');
            expect(res.proposal.to).toBe('verifying');
            expect(res.proposal.receiptPending).toBe(true);
            expect(res.proposal.gateFindings?.map((f) => f.code)).toContain('L4.feature-receipt-missing');
            expect((await svc.show(feat.ref.id))?.status).toBe('verifying');

            // R2: a receipt-only stop is never persisted as a repeated BLOCKED state.
            expect(existsSync(join(root, '.spur', 'run', `feature-sync-blocked-${feat.ref.id}.json`))).toBe(false);

            // Once the receipt lands, the next sync (no --force) completes the feature.
            await recordVerificationReceipt(feat.ref.id);
            const second = await svc.syncFeature(feat.ref.id);
            expect(second.suppressed).toBeUndefined();
            expect(second.applied).toBe(true);
            expect(second.appliedHops).toEqual(['done']);
            expect((await svc.show(feat.ref.id))?.status).toBe('done');

            rmSync(filePath, { force: true });
            rmSync(taskPath, { force: true });
        });

        test('syncFeature re-derives once after the verifying hop and applies done when the onEnter pass recorded a PASS (1247 R1)', async () => {
            await withDerivationFixture(
                'Sync ReDerive Pass',
                [
                    { wbs: '9951', name: 'Derive Pass Done', status: 'done' },
                    { wbs: '9952', name: 'Derive Pass Cancelled', status: 'cancelled' },
                ],
                async (featureId) => {
                    await svc.transition(featureId, 'active');
                    const onEnterSvc = makeOnEnterService(async () => recordVerificationReceipt(featureId));

                    const res = await onEnterSvc.syncFeature(featureId);
                    expect(res.applied).toBe(true);
                    // Both hops in ONE call: the receipt the onEnter just wrote released done.
                    expect(res.appliedHops).toEqual(['verifying', 'done']);
                    expect(res.proposal.from).toBe('active');
                    expect(res.proposal.to).toBe('done');
                    expect(res.proposal.receiptPending).toBeUndefined();
                    expect((await onEnterSvc.show(featureId))?.status).toBe('done');
                },
            );
        });

        test('syncFeature keeps the feature in verifying and names the rework edge when the onEnter pass FAILed (1247 R2)', async () => {
            await withDerivationFixture(
                'Sync ReDerive Fail',
                [
                    { wbs: '9953', name: 'Derive Fail Done', status: 'done' },
                    { wbs: '9954', name: 'Derive Fail Cancelled', status: 'cancelled' },
                ],
                async (featureId) => {
                    await svc.transition(featureId, 'active');
                    const onEnterSvc = makeOnEnterService(async () => recordVerificationReceipt(featureId, 'FAIL'));

                    const res = await onEnterSvc.syncFeature(featureId);
                    expect(res.applied).toBe(true);
                    expect(res.appliedHops).toEqual(['verifying']);
                    expect(res.proposal.to).toBe('verifying');
                    expect(res.proposal.receiptPending).toBe(true);
                    // R2: the reason names the receipt finding AND the rework edge.
                    expect(res.proposal.reason).toContain('L4.feature-receipt-failed');
                    expect(res.proposal.reason).toContain(`spur feature update ${featureId} active`);
                    expect((await onEnterSvc.show(featureId))?.status).toBe('verifying');
                },
            );
        });

        test('syncFeature never re-derives when the verifying hop was not applied (1247 R3)', async () => {
            await withDerivationFixture(
                'Sync No ReDerive',
                [{ wbs: '9955', name: 'No Rederive Done', status: 'done' }],
                async (featureId) => {
                    await svc.transition(featureId, 'active');
                    const fs2 = createNodeFileSystem(root);
                    const deniedSvc = new FeatureService({
                        fs: fs2,
                        featuresDir,
                        tasksDir,
                        writeService: new PlanningWriteService({
                            fs: fs2,
                            lifecycle: {
                                requestTransition(_ref, currentStatus, to) {
                                    return to === 'verifying'
                                        ? { allowed: false, from: currentStatus, to, report: 'verifying denied' }
                                        : { allowed: true, from: currentStatus, to };
                                },
                            },
                        }),
                    });
                    const proto = FeatureService.prototype as unknown as {
                        deriveFeatureStatus: (...args: unknown[]) => Promise<unknown>;
                    };
                    const spy = spyOn(proto, 'deriveFeatureStatus');
                    try {
                        await expect(deniedSvc.syncFeature(featureId)).rejects.toThrow('verifying denied');
                        // A denied hop applied nothing, so the single initial derivation stands.
                        expect(spy).toHaveBeenCalledTimes(1);

                        // Dry-run applies no hop either — its one derivation is the initial one.
                        const dry = await deniedSvc.syncFeature(featureId, { dryRun: true });
                        expect(dry.appliedHops).toEqual([]);
                        expect(spy).toHaveBeenCalledTimes(2);
                    } finally {
                        spy.mockRestore();
                    }
                },
            );
        });

        test('syncAllFeatures evaluates features with linked tasks', async () => {
            const feat = await svc.create('Sync All Feat');
            writeFileSync(
                join(tasksDir, '9904_task.md'),
                `---
schema_version: 1
wbs: "9904"
name: "Task 9904"
status: "wip"
feature_id: "${feat.ref.id}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# 9904: Task 9904
`,
            );

            const res = await svc.syncAllFeatures({ dryRun: true });
            expect(res.evaluated).toBeGreaterThan(0);
            expect(res.results.some((r) => r.proposal.featureId === feat.ref.id)).toBe(true);
        });

        test('syncFeature refuses a P0 auto-activation while another P0 is active, then allows it once the goal slot frees (0418 R3)', async () => {
            // Self-contained fixture (the suite shares one features dir): create the
            // blocking P0 goal and the contender, then clean both files up so no
            // other test inherits an active P0.
            const goal = await svc.create('Sync Goal Blocker');
            await svc.update(goal.ref.id, 'priority', 'P0');
            await svc.transition(goal.ref.id, 'active');

            const contender = await svc.create('Sync Contender');
            await svc.update(contender.ref.id, 'priority', 'P0');
            writeFileSync(
                join(tasksDir, '9905_contender-task.md'),
                `---
schema_version: 1
wbs: "9905"
name: "Contender Task"
status: "done"
feature_id: "${contender.ref.id}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# 9905: Contender Task
`,
            );

            // Auto-activation would create a second active P0 — refused and surfaced.
            const blocked = await svc.syncFeature(contender.ref.id);
            expect(blocked.applied).toBe(false);
            expect(blocked.appliedHops).toEqual([]);
            expect(blocked.goalConflict?.featureId).toBe(goal.ref.id);
            expect(blocked.proposal.reason).toContain('one-active-goal');
            const stillBacklog = await svc.show(contender.ref.id);
            expect(stillBacklog?.status).toBe('backlog');

            // Once the goal leaves active (operator advances it), the same sync applies.
            await svc.transition(goal.ref.id, 'verifying');
            await svc.transition(goal.ref.id, 'done');
            // 1119: completion needs the feature-verification receipt — fixture it.
            await recordVerificationReceipt(contender.ref.id);
            const applied = await svc.syncFeature(contender.ref.id);
            expect(applied.applied).toBe(true);
            expect(applied.appliedHops).toEqual(['active', 'verifying', 'done']);
            expect(applied.goalConflict).toBeUndefined();
            const updated = await svc.show(contender.ref.id);
            expect(updated?.status).toBe('done');

            // Cleanup: drop both fixture files so the shared dir stays neutral.
            const goalFile = join(featuresDir, `${goal.ref.id}_sync-goal-blocker.md`);
            const contenderFile = join(featuresDir, `${contender.ref.id}_sync-contender.md`);
            rmSync(goalFile, { force: true });
            rmSync(contenderFile, { force: true });
        });

        test('syncFeature activates a P0 feature when no other P0 is active (0418 R3 control)', async () => {
            const feat = await svc.create('Sync Goal Open');
            await svc.update(feat.ref.id, 'priority', 'P0');
            writeFileSync(
                join(tasksDir, '9906_open-task.md'),
                `---
schema_version: 1
wbs: "9906"
name: "Open Task"
status: "wip"
feature_id: "${feat.ref.id}"
created_at: "${new Date().toISOString()}"
updated_at: "${new Date().toISOString()}"
---
# 9906: Open Task
`,
            );

            const res = await svc.syncFeature(feat.ref.id);
            expect(res.applied).toBe(true);
            expect(res.appliedHops).toEqual(['active']);
            expect(res.goalConflict).toBeUndefined();
            const updated = await svc.show(feat.ref.id);
            expect(updated?.status).toBe('active');

            rmSync(join(featuresDir, `${feat.ref.id}_sync-goal-open.md`), { force: true });
        });
    });

    describe('fulfillAction', () => {
        test.each([
            ['brainstorm', (id: string) => `/sp:dev-brainstorm "Improve existing feature ${id}" --skip-discovery`],
            ['plan', (id: string) => `/sp:dev-plan "Plan existing feature ${id}" --feature ${id} --auto`],
        ])('enqueues %s for the selected existing feature', async (action, command) => {
            const feat = await svc.create('Action Test Feat');
            let enqueuedJob: unknown;

            const res = await svc.fulfillAction(
                feat.ref.id,
                action,
                async (job) => {
                    enqueuedJob = job;
                    return 'job-123';
                },
                { channel: 'claude', skipDeps: true },
            );

            expect(res).toEqual({
                runId: 'job-123',
                action,
                status: 'queued',
            });
            expect(enqueuedJob).toEqual({
                featureId: feat.ref.id,
                action,
                command: command(feat.ref.id),
                channel: 'claude',
                skipDeps: true,
            });
        });

        test('throws error when feature does not exist', async () => {
            await expect(svc.fulfillAction('Z999', 'brainstorm', async () => 'job-999')).rejects.toThrow();
        });

        test('throws error for unsupported action name', async () => {
            const feat = await svc.create('Invalid Action Feat');
            await expect(svc.fulfillAction(feat.ref.id, 'unsupported_action', async () => 'job-123')).rejects.toThrow(
                'Unsupported feature action: unsupported_action',
            );
        });
    });
});
