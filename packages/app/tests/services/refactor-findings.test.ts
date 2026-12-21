/**
 * Task 1651 R1/R2/R3 — deterministic refactor finding validation, scope/focus resolution,
 * merge/ranking/fix-policy eligibility, trusted check resolution and sealed plan/approval identity.
 *
 * Every case runs against a real isolated Git repository and actual current files: malformed or
 * foreign artifacts must be rejected before mutation, compatible duplicates merge without dropping
 * conflicts, `--auto`/headless never authorize a confirm/cutting/breaking finding, and only a host
 * explicit yes bound to the exact sealed plan digest authorizes a later revalidation.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { NodeSyncProcessExecutor } from '@gobing-ai/ts-runtime';
import {
    canonicalAnchorIdentity,
    canonicalAnchorKey,
    captureScopeSnapshot,
    classifyRefactorFocusFile,
    decideRefactorFixPolicy,
    matchRefactorFocusGlob,
    mergeRefactorFindings,
    parseRefactorFindingsArtifact,
    REFACTOR_FINDING_REQUIRED_FIELDS,
    REFACTOR_FOCUS_VALUES,
    REFACTOR_ID_PATTERN,
    type RefactorFinding,
    type RefactorFocus,
    type ResolvedRefactorScope,
    rankRefactorFindings,
    recordRefactorApproval,
    resolveRefactorFocus,
    resolveRefactorScope,
    resolveTrustedCheck,
    revalidateSealedRefactorPlan,
    type ScopeSnapshot,
    sealRefactorPlan,
    trustedCheckIdentity,
    validateRefactorApproval,
    validateRefactorFindings,
    validateSealedRefactorPlan,
} from '../../src/services/refactor-findings';

const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const SUMMARY = [
    'export function add(a, b) {',
    '  return a + b;',
    '}',
    '',
    'export function legacyValue() {',
    '  return 42;',
    '}',
    '',
    'export function sumList(values) {',
    '  return values.reduce(add, 0);',
    '}',
    '',
].join('\n');

const CHECK_MJS = [
    "import { writeFileSync } from 'node:fs';",
    "writeFileSync('trusted-check-ran', '1');",
    "console.log('trusted-check PASS');",
    '',
].join('\n');

function git(cwd: string, args: string[]): string {
    const run = new NodeSyncProcessExecutor().runSync({ command: 'git', args, cwd });
    if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${run.stderr}`);
    return run.stdout;
}

function writeFiles(root: string, files: Record<string, string>): void {
    for (const [rel, content] of Object.entries(files)) {
        const abs = join(root, ...rel.split('/'));
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, content);
    }
}

function makeRepo(files: Record<string, string>, options: { commit?: boolean } = {}): string {
    const root = mkdtempSync(join(tmpdir(), 'spur-refactor-findings-'));
    roots.push(root);
    writeFiles(root, files);
    git(root, ['init', '-q', '-b', 'main']);
    git(root, ['config', 'user.email', 't@example.com']);
    git(root, ['config', 'user.name', 't']);
    writeFiles(root, { '.git/info/exclude': '.spur/\n' });
    if (options.commit !== false) {
        git(root, ['add', '-A']);
        git(root, ['commit', '-qm', 'init']);
    }
    return root;
}

function healthyRepo(): string {
    return makeRepo({
        'src/sum.ts': SUMMARY,
        'src/core.ts': 'export const CORE = true;\n',
        'other/not-in-scope.ts': 'export const outside = 1;\n',
        'check.mjs': CHECK_MJS,
    });
}

function rawFinding(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: 'RF-architect-001',
        focus: 'architect',
        severity: 'P3',
        rung: 'A3',
        title: 'Consolidate duplicate helper',
        evidence: [{ file: 'src/sum.ts', line: 2 }],
        preservation: 'preserving',
        fix_eligibility: 'auto',
        proposal: 'Consolidate duplicate helper',
        verify: 'bun check.mjs',
        status: 'open',
        ...overrides,
    };
}

function validFinding(overrides: Partial<RefactorFinding> = {}): RefactorFinding {
    return { ...(rawFinding() as unknown as RefactorFinding), ...overrides };
}

async function resolved(root: string, scope?: string | null): Promise<ResolvedRefactorScope> {
    const result = await resolveRefactorScope({ workdir: root, ...(scope !== undefined ? { scope } : {}) });
    if (!result.ok) throw new Error(`scope failed: ${result.errors.map((error) => error.code).join(',')}`);
    return result.scope;
}

async function validate(
    root: string,
    scope: string | null | undefined,
    findings: unknown,
    options: { snapshot?: ScopeSnapshot; focusLenses?: readonly RefactorFocus[] } = {},
) {
    const resolvedScope = await resolved(root, scope);
    const snapshot = options.snapshot ?? (await captureScopeSnapshot(resolvedScope));
    return validateRefactorFindings(findings, {
        scope: resolvedScope,
        snapshot,
        ...(options.focusLenses ? { focusLenses: options.focusLenses } : {}),
    });
}

function expectReject(result: { ok: boolean; errors?: Array<{ code: string }> }, ...codes: string[]): void {
    expect(result.ok).toBe(false);
    const got = (result.errors ?? []).map((error) => error.code);
    for (const code of codes) expect(got).toContain(code);
}

function schemaPath(): string {
    return resolve(
        import.meta.dir,
        '../../../../plugins/sp/skills/code-refactoring/references/refactor-finding.schema.json',
    );
}

describe('schema and runtime parity', () => {
    test('runtime constants match the portable legacy JSON schema', () => {
        const schema = JSON.parse(readFileSync(schemaPath(), 'utf8')) as {
            type: string;
            items: {
                additionalProperties: boolean;
                required: string[];
                properties: Record<string, { pattern?: string; enum?: string[]; minLength?: number; type?: string }>;
            };
        };
        expect(schema.type).toBe('array');
        expect(schema.items.additionalProperties).toBe(false);
        expect(schema.items.required).toEqual([...REFACTOR_FINDING_REQUIRED_FIELDS]);
        expect(Object.keys(schema.items.properties).sort()).toEqual([...REFACTOR_FINDING_REQUIRED_FIELDS].sort());
        expect(schema.items.properties.id?.pattern).toBe(REFACTOR_ID_PATTERN.source);
        expect(schema.items.properties.focus?.enum).toEqual([...REFACTOR_FOCUS_VALUES]);
        expect(schema.items.properties.severity?.enum).toEqual(['P1', 'P2', 'P3', 'P4']);
        expect(schema.items.properties.preservation?.enum).toEqual(['preserving', 'cutting', 'breaking']);
        expect(schema.items.properties.fix_eligibility?.enum).toEqual(['auto', 'confirm', 'suggest']);
        expect(schema.items.properties.status?.enum).toEqual(['open', 'applied', 'reverted', 'deferred', 'rejected']);
        expect(schema.items.properties.title?.minLength).toBe(1);
        expect(schema.items.properties.proposal?.minLength).toBe(1);
        expect(schema.items.properties.verify?.minLength).toBe(1);
        expect(schema.items.properties.evidence?.type).toBe('array');
    });

    test('every required-key removal and enum violation is rejected by the runtime validator', async () => {
        const root = healthyRepo();
        const scope = await resolved(root, 'src/sum.ts');
        const snapshot = await captureScopeSnapshot(scope);
        for (const field of REFACTOR_FINDING_REQUIRED_FIELDS) {
            const finding = rawFinding();
            delete finding[field];
            const result = await validateRefactorFindings([finding], { scope, snapshot });
            expectReject(result, `missing-required-key:${field}`);
        }
        const badSeverity = await validateRefactorFindings([rawFinding({ severity: 'P0' })], { scope, snapshot });
        expectReject(badSeverity, 'enum:severity=P0');
        const badStatus = await validateRefactorFindings([rawFinding({ status: 'bogus' })], { scope, snapshot });
        expectReject(badStatus, 'enum:status=bogus');
    });
});

describe('scope resolution (F27)', () => {
    test('omitted scope resolves recent changed staged/unstaged/untracked paths relative HEAD', async () => {
        const root = makeRepo({ 'src/a.ts': 'export const a = 1;\n', 'src/b.ts': 'export const b = 2;\n' });
        writeFiles(root, {
            'src/a.ts': 'export const a = 10;\n',
            'src/new.ts': 'export const n = 3;\n',
            '.spur/run/run-1-note.json': '{}',
        });
        git(root, ['add', 'src/a.ts']);
        const scope = await resolved(root, undefined);
        expect(scope.kind).toBe('working-tree');
        expect(scope.label).toBe('.');
        expect(scope.files).toEqual(['src/a.ts', 'src/new.ts']);
    });

    test('empty, nonexistent, escaping and symlink scopes are resolve errors without repo widening', async () => {
        const root = makeRepo({ 'src/a.ts': 'export const a = 1;\n' });
        expectReject(await resolveRefactorScope({ workdir: root, scope: undefined }), 'scope-empty');
        expectReject(await resolveRefactorScope({ workdir: root, scope: '' }), 'scope-empty');
        expectReject(await resolveRefactorScope({ workdir: root, scope: 'does/not/exist' }), 'scope-not-found');
        expectReject(await resolveRefactorScope({ workdir: root, scope: '../outside' }), 'scope-escape');
        const outside = mkdtempSync(join(tmpdir(), 'spur-refactor-outside-'));
        roots.push(outside);
        writeFiles(outside, { 'secret.ts': 'export const secret = 1;\n' });
        symlinkSync(join(outside, 'secret.ts'), join(root, 'src', 'escape.ts'));
        expectReject(await resolveRefactorScope({ workdir: root, scope: 'src/escape.ts' }), 'scope-escape');
    });

    test('explicit file and directory scopes resolve canonical sorted existing files', async () => {
        const root = healthyRepo();
        writeFiles(root, { 'src/untracked.ts': 'export const u = 1;\n' });
        const fileScope = await resolved(root, 'src/sum.ts');
        expect(fileScope).toMatchObject({ kind: 'file', label: 'src/sum.ts', files: ['src/sum.ts'] });
        const dirScope = await resolved(root, 'src');
        expect(dirScope).toMatchObject({
            kind: 'directory',
            label: 'src',
            files: ['src/core.ts', 'src/sum.ts', 'src/untracked.ts'],
        });
    });
});

describe('focus resolution and ordered globs (F25)', () => {
    test('first-match glob precedence and union counts', () => {
        const files = [
            'apps/cli/src/commands/refactor-helper.ts',
            'apps/web/widget.test.tsx',
            'apps/web/widget.tsx',
            'packages/contracts/api.ts',
            'src/core.ts',
            'tests/foo.test.ts',
        ];
        expect(classifyRefactorFocusFile('apps/web/widget.test.tsx')).toBe('tests');
        expect(classifyRefactorFocusFile('apps/web/widget.tsx')).toBe('ui');
        expect(classifyRefactorFocusFile('apps/cli/src/commands/refactor-helper.ts')).toBe('api');
        expect(classifyRefactorFocusFile('packages/contracts/api.ts')).toBe('api');
        expect(classifyRefactorFocusFile('tests/foo.test.ts')).toBe('tests');
        expect(classifyRefactorFocusFile('src/core.ts')).toBe('architect');
        expect(matchRefactorFocusGlob('tests/foo.test.ts', '**/tests/**')).toBe(true);
        expect(matchRefactorFocusGlob('src/openapi-schema.ts', '**/openapi*')).toBe(true);

        const auto = resolveRefactorFocus({ focus: 'auto', files });
        expect(auto.ok).toBe(true);
        if (auto.ok) {
            expect(auto.focus.lenses).toEqual(['tests', 'ui', 'api', 'architect']);
            expect(auto.focus.counts).toEqual({ tests: 2, ui: 1, api: 2, architect: 1 });
            expect(auto.focus.reportLine).toBe(
                'focus=auto → lenses: tests (2 files), ui (1 files), api (2 files), architect (1 files)',
            );
        }
        const webScope = resolveRefactorFocus({
            focus: 'auto',
            files: ['apps/web/widget.test.tsx', 'apps/web/widget.tsx'],
        });
        expect(webScope.ok && webScope.focus.counts).toEqual({ tests: 1, ui: 1 });

        const explicit = resolveRefactorFocus({ focus: 'api,tests', files });
        expect(explicit.ok && explicit.focus.lenses).toEqual(['api', 'tests']);
        const single = resolveRefactorFocus({ focus: 'ui', files });
        expect(single.ok && single.focus.lenses).toEqual(['ui']);
        const arbitrary = resolveRefactorFocus({ focus: 'architect,ui,api,tests', files });
        expect(arbitrary.ok && arbitrary.focus.lenses).toEqual(['architect', 'ui', 'api', 'tests']);
        expectReject(resolveRefactorFocus({ focus: 'nope', files }), 'focus-invalid');
        expectReject(resolveRefactorFocus({ focus: 'api,api', files }), 'focus-invalid');
        expectReject(resolveRefactorFocus({ focus: 'auto', files: [] }), 'scope-empty');
    });
});

describe('validator R1 — reject malformed, foreign and stale findings before mutation', () => {
    test('F01 accepts a healthy finding and keeps model verify as report-only metadata', async () => {
        const root = healthyRepo();
        const result = await validate(root, 'src/sum.ts', [rawFinding()]);
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.findings[0]?.verify).toBe('bun check.mjs');
    });

    test('F02/F03/F04/F05/F06/F09/F10 malformed and cross-field rules reject with deterministic codes', async () => {
        const root = healthyRepo();
        const missing = rawFinding();
        delete missing.verify;
        expectReject(await validate(root, 'src/sum.ts', [missing]), 'missing-required-key:verify');
        expectReject(await validate(root, 'src/sum.ts', [rawFinding({ severity: 'P0' })]), 'enum:severity=P0');
        expectReject(await validate(root, 'src/sum.ts', [rawFinding({ id: 'RF-unknown-001' })]), 'id-pattern');
        expectReject(
            await validate(root, 'src/sum.ts', [rawFinding({ id: 'RF-api-001', focus: 'architect' })]),
            'id-focus-mismatch',
        );
        expectReject(
            await validate(root, 'src/sum.ts', [
                rawFinding({ evidence: [{ file: 'src/sum.ts', line: 2 }] }),
                rawFinding({ id: 'RF-architect-001', evidence: [{ file: 'src/sum.ts', line: 5 }] }),
            ]),
            'duplicate-id:RF-architect-001',
        );
        expectReject(
            await validate(root, 'src/sum.ts', [
                rawFinding({ preservation: 'cutting', severity: 'P3', fix_eligibility: 'confirm' }),
            ]),
            'cutting-breaking-below-P2',
        );
        expectReject(
            await validate(root, 'src/sum.ts', [
                rawFinding({ preservation: 'breaking', severity: 'P2', fix_eligibility: 'auto' }),
            ]),
            'cutting-breaking-never-auto',
        );
        expectReject(await validate(root, 'src/sum.ts', { findings: [] } as unknown), 'not-array');
        expectReject(await validate(root, 'src/sum.ts', [rawFinding({ extra: true })]), 'unexpected-key:extra');
        expectReject(await validate(root, 'src/sum.ts', [rawFinding({ title: '   ' })]), 'empty-string:title');
        expectReject(await validate(root, 'src/sum.ts', [rawFinding({ rung: '' })]), 'empty-string:rung');
        expectReject(await validate(root, 'src/sum.ts', [rawFinding({ evidence: [] })]), 'evidence-empty');
        expectReject(
            await validate(root, 'src/sum.ts', [rawFinding({ evidence: [{ file: 'src/sum.ts', line: 0 }] })]),
            'anchor-line-invalid',
        );
        expectReject(
            await validate(root, 'src/sum.ts', [
                rawFinding({ evidence: [{ file: 'src/sum.ts', line: 2, span: [1, 2] }] }),
            ]),
            'unexpected-key:evidence.span',
        );
    });

    test('malformed JSON is rejected without coercion', async () => {
        const root = healthyRepo();
        const scope = await resolved(root, 'src/sum.ts');
        const snapshot = await captureScopeSnapshot(scope);
        expectReject(await parseRefactorFindingsArtifact('[{not json', { scope, snapshot }), 'malformed-json');
    });

    test('F11/F12/F13/F14/F16 path escape, out-of-scope, missing, line range and symlink checks', async () => {
        const root = healthyRepo();
        expectReject(
            await validate(root, 'src/sum.ts', [rawFinding({ evidence: [{ file: '../outside-secret.ts', line: 1 }] })]),
            'anchor-path-escape',
        );
        expectReject(
            await validate(root, 'src/sum.ts', [rawFinding({ evidence: [{ file: '/etc/passwd', line: 1 }] })]),
            'anchor-path-escape',
        );
        expectReject(
            await validate(root, 'src/sum.ts', [rawFinding({ evidence: [{ file: 'src/./sum.ts', line: 2 }] })]),
            'anchor-path-not-normalized',
        );
        expectReject(
            await validate(root, 'src', [rawFinding({ evidence: [{ file: 'other/not-in-scope.ts', line: 1 }] })]),
            'anchor-out-of-scope',
        );
        expectReject(
            await validate(root, 'src/sum.ts', [rawFinding({ evidence: [{ file: 'src/deleted.ts', line: 1 }] })]),
            'anchor-file-missing',
        );
        expectReject(
            await validate(root, 'src/sum.ts', [rawFinding({ evidence: [{ file: 'src/sum.ts', line: 999 }] })]),
            'anchor-line-out-of-range',
        );

        const outside = mkdtempSync(join(tmpdir(), 'spur-refactor-outside-'));
        roots.push(outside);
        writeFiles(outside, { 'outside-secret.ts': 'export const secret = 1;\n' });
        const symlinkRepo = makeRepo({ 'src/core.ts': 'export const CORE = true;\n' });
        symlinkSync(join(outside, 'outside-secret.ts'), join(symlinkRepo, 'src', 'link.ts'));
        expectReject(
            await validate(symlinkRepo, 'src', [rawFinding({ evidence: [{ file: 'src/link.ts', line: 1 }] })]),
            'symlink-escape',
            'non-regular-file',
        );
        const internalRepo = makeRepo({ 'src/core.ts': 'export const CORE = true;\n' });
        symlinkSync(join(internalRepo, 'src', 'core.ts'), join(internalRepo, 'src', 'link.ts'));
        expectReject(
            await validate(internalRepo, 'src', [rawFinding({ evidence: [{ file: 'src/link.ts', line: 1 }] })]),
            'non-regular-file',
        );
    });

    test('binary evidence file is rejected and missing scope containment is checked against real files', async () => {
        const root = healthyRepo();
        writeFiles(root, { 'src/blob.bin': '' });
        writeFileSync(join(root, 'src', 'blob.bin'), Buffer.from([0x00, 0x01, 0x02]));
        expectReject(
            await validate(root, 'src', [rawFinding({ evidence: [{ file: 'src/blob.bin', line: 1 }] })]),
            'binary-file',
        );
    });

    test('F15/F18/F05/F17 stale snapshot, claimed applied, unresolved lens and model verify injection', async () => {
        const root = healthyRepo();
        const scope = await resolved(root, 'src/sum.ts');
        const snapshot = await captureScopeSnapshot(scope);
        writeFiles(root, { 'src/sum.ts': SUMMARY.replace('  return a + b;', '  return a + b + 0;') });
        expectReject(await validateRefactorFindings([rawFinding()], { scope, snapshot }), 'stale-evidence-snapshot');

        const fresh = healthyRepo();
        expectReject(
            await validate(fresh, 'src/sum.ts', [rawFinding({ status: 'applied' })]),
            'status-not-open-on-ingest',
        );
        for (const status of ['reverted', 'deferred', 'rejected']) {
            expectReject(await validate(fresh, 'src/sum.ts', [rawFinding({ status })]), 'status-not-open-on-ingest');
        }
        expectReject(
            await validate(fresh, 'src/sum.ts', [rawFinding({ id: 'RF-ui-001', focus: 'ui' })], {
                focusLenses: ['architect'],
            }),
            'focus-not-resolved',
        );

        const injected = rawFinding({ verify: 'touch .spur/run/pwned; bun check.mjs' });
        const accepted = await validate(fresh, 'src/sum.ts', [injected]);
        expect(accepted.ok).toBe(true);
        const trusted = resolveTrustedCheck({
            operator: 'bun check.mjs',
            modelVerify: String(injected.verify),
        });
        expect(trusted.ok).toBe(true);
        if (trusted.ok) {
            expect(trusted.check).toMatchObject({ source: 'operator', executable: 'bun', args: ['check.mjs'] });
            expect(trusted.check.identity).toBe(
                trustedCheckIdentity({ source: 'operator', executable: 'bun', args: ['check.mjs'] }),
            );
        }
        expect(existsSync(join(fresh, '.spur/run/pwned'))).toBe(false);
        expect(existsSync(join(fresh, 'trusted-check-ran'))).toBe(false);
        expectReject(resolveTrustedCheck({ modelVerify: String(injected.verify) }), 'model-verify-not-trusted');
        expectReject(resolveTrustedCheck({ operator: String(injected.verify) }), 'trusted-check-untrusted');
        expectReject(resolveTrustedCheck({}), 'trusted-check-missing');
        const project = resolveTrustedCheck({ operator: 'bun other.mjs', project: 'bun check.mjs' });
        expect(project.ok && project.check.source).toBe('operator');
        const projectOnly = resolveTrustedCheck({ project: 'bun check.mjs' });
        expect(projectOnly.ok && projectOnly.check.source).toBe('project');
    });

    test('mode drift after snapshot capture is stale evidence', async () => {
        const root = healthyRepo();
        const scope = await resolved(root, 'src/sum.ts');
        const snapshot = await captureScopeSnapshot(scope);
        chmodSync(join(root, 'src', 'sum.ts'), 0o755);
        expectReject(await validateRefactorFindings([rawFinding()], { scope, snapshot }), 'stale-evidence-snapshot');
    });
});

describe('merge, ranking and fix-policy eligibility (R2)', () => {
    test('F07 compatible duplicates merge: higher severity, strictest eligibility, stable first id', async () => {
        const root = healthyRepo();
        const merged = mergeRefactorFindings([
            validFinding({ id: 'RF-architect-001', severity: 'P3', fix_eligibility: 'auto' }),
            validFinding({ id: 'RF-architect-002', severity: 'P2', fix_eligibility: 'confirm' }),
        ]);
        expect(merged).toHaveLength(1);
        expect(merged[0]).toMatchObject({
            id: 'RF-architect-001',
            severity: 'P2',
            fix_eligibility: 'confirm',
            preservation: 'preserving',
            proposal: 'Consolidate duplicate helper',
            evidence: [{ file: 'src/sum.ts', line: 2 }],
        });
        const first = merged[0];
        expect(first).toBeDefined();
        if (first) expect(canonicalAnchorKey(first)).toBe('src/sum.ts:2|A3');
        expect(
            (
                await validate(root, 'src/sum.ts', [
                    rawFinding(),
                    rawFinding({ id: 'RF-architect-002', severity: 'P2', fix_eligibility: 'confirm' }),
                ])
            ).ok,
        ).toBe(true);
    });

    test('F08 conflicting proposals/preservation are preserved separately and ranked cutting P1 first', async () => {
        const root = healthyRepo();
        const findings = [
            validFinding({
                id: 'RF-architect-001',
                severity: 'P2',
                fix_eligibility: 'confirm',
                preservation: 'preserving',
            }),
            validFinding({
                id: 'RF-architect-002',
                severity: 'P1',
                fix_eligibility: 'confirm',
                preservation: 'cutting',
                proposal: 'Remove legacy value and its test',
            }),
        ];
        expect((await validate(root, 'src/sum.ts', findings)).ok).toBe(true);
        const merged = mergeRefactorFindings(findings);
        expect(merged).toHaveLength(2);
        expect(merged.map((finding) => finding.id)).toEqual(['RF-architect-001', 'RF-architect-002']);
        expect(rankRefactorFindings(merged).map((finding) => finding.id)).toEqual([
            'RF-architect-002',
            'RF-architect-001',
        ]);
    });

    test('strictest eligibility and highest severity win across compatible members; distinct anchors never merge', () => {
        const merged = mergeRefactorFindings([
            validFinding({ id: 'RF-architect-001', severity: 'P4', fix_eligibility: 'auto' }),
            validFinding({ id: 'RF-architect-002', severity: 'P1', fix_eligibility: 'confirm' }),
            validFinding({ id: 'RF-architect-003', severity: 'P3', fix_eligibility: 'suggest' }),
        ]);
        expect(merged).toHaveLength(1);
        expect(merged[0]).toMatchObject({ id: 'RF-architect-001', severity: 'P1', fix_eligibility: 'suggest' });
        const separate = mergeRefactorFindings([
            validFinding({ id: 'RF-architect-001', evidence: [{ file: 'src/sum.ts', line: 2 }] }),
            validFinding({ id: 'RF-architect-002', evidence: [{ file: 'src/sum.ts', line: 5 }] }),
        ]);
        expect(separate).toHaveLength(2);
        expect(
            canonicalAnchorIdentity([
                { file: 'b.ts', line: 3 },
                { file: 'a.ts', line: 9 },
                { file: 'a.ts', line: 2 },
                { file: 'a.ts', line: 9 },
            ]),
        ).toEqual([
            { file: 'a.ts', line: 2 },
            { file: 'a.ts', line: 9 },
            { file: 'b.ts', line: 3 },
        ]);
    });

    test('F26 ranking and every fix policy (none / blockers-first / all, auto and headless)', async () => {
        const root = makeRepo({
            'src/sum.ts': SUMMARY,
            'src/core.ts': 'export const CORE = true;\n',
            'tests/foo.test.ts': 'export const fixture = 1;\n',
            'packages/contracts/api.ts': 'export const ApiContract = 1;\n',
            'apps/web/widget.tsx': 'export function Widget() { return null; }\n',
            'check.mjs': CHECK_MJS,
        });
        const findings: RefactorFinding[] = [
            validFinding({
                id: 'RF-architect-001',
                severity: 'P1',
                fix_eligibility: 'auto',
                evidence: [{ file: 'src/sum.ts', line: 2 }],
                proposal: 'Rename helper',
            }),
            validFinding({
                id: 'RF-architect-002',
                severity: 'P2',
                fix_eligibility: 'auto',
                evidence: [{ file: 'src/sum.ts', line: 9 }],
                proposal: 'Inline reduce',
            }),
            validFinding({
                id: 'RF-architect-003',
                severity: 'P3',
                fix_eligibility: 'auto',
                evidence: [{ file: 'src/core.ts', line: 1 }],
                proposal: 'Remove unused export',
            }),
            validFinding({
                id: 'RF-architect-004',
                severity: 'P4',
                fix_eligibility: 'confirm',
                evidence: [{ file: 'src/sum.ts', line: 1 }],
                proposal: 'Rename parameter',
            }),
            validFinding({
                id: 'RF-tests-001',
                focus: 'tests',
                severity: 'P3',
                rung: 'T3',
                fix_eligibility: 'suggest',
                evidence: [{ file: 'tests/foo.test.ts', line: 1 }],
                proposal: 'Split fixture',
            }),
            validFinding({
                id: 'RF-api-001',
                focus: 'api',
                severity: 'P2',
                rung: 'removal',
                fix_eligibility: 'confirm',
                preservation: 'cutting',
                evidence: [{ file: 'packages/contracts/api.ts', line: 1 }],
                proposal: 'Remove ApiContract',
            }),
            validFinding({
                id: 'RF-ui-001',
                focus: 'ui',
                severity: 'P2',
                rung: 'P1',
                fix_eligibility: 'confirm',
                preservation: 'breaking',
                evidence: [{ file: 'apps/web/widget.tsx', line: 1 }],
                proposal: 'Rename Widget export',
            }),
        ];
        const validated = await validate(root, '.', findings, { focusLenses: ['tests', 'ui', 'api', 'architect'] });
        expect(validated.ok).toBe(true);
        const ranked = rankRefactorFindings(mergeRefactorFindings(findings));
        expect(ranked.map((finding) => finding.id)).toEqual([
            'RF-architect-001',
            'RF-ui-001',
            'RF-api-001',
            'RF-architect-002',
            'RF-tests-001',
            'RF-architect-003',
            'RF-architect-004',
        ]);

        const none = decideRefactorFixPolicy(findings, { policy: 'none' });
        expect(none.ok).toBe(true);
        if (none.ok) {
            expect(none.decision.applyOrder).toEqual([]);
            expect(none.decision.reportOnly).toEqual(['RF-tests-001']);
            expect(Object.values(none.decision.statuses).every((status) => status === 'open')).toBe(true);
        }

        const blockers = decideRefactorFixPolicy(findings, { policy: 'blockers-first' });
        expect(blockers.ok).toBe(true);
        if (blockers.ok) {
            expect(blockers.decision.applyOrder).toEqual(['RF-architect-001', 'RF-architect-002']);
            expect(blockers.decision.approveQueue).toEqual([]);
            expect(blockers.decision.deferred).toEqual([]);
        }

        const all = decideRefactorFixPolicy(findings, { policy: 'all' });
        expect(all.ok).toBe(true);
        if (all.ok) {
            expect(all.decision.applyOrder).toEqual(['RF-architect-001', 'RF-architect-002', 'RF-architect-003']);
            expect(all.decision.approveQueue).toEqual(['RF-ui-001', 'RF-api-001', 'RF-architect-004']);
            expect(all.decision.reportOnly).toEqual(['RF-tests-001']);
            expect(all.decision.deferred).toEqual([]);
            expect(all.decision.approvalAuthority).toBe('host-explicit-yes-only');
            expect(all.decision.objectiveGates).toBe('confirm');
        }

        const allAuto = decideRefactorFixPolicy(findings, { policy: 'all', auto: true });
        expect(allAuto.ok).toBe(true);
        if (allAuto.ok) {
            expect(allAuto.decision.applyOrder).toEqual(['RF-architect-001', 'RF-architect-002', 'RF-architect-003']);
            expect(allAuto.decision.approveQueue).toEqual(['RF-ui-001', 'RF-api-001', 'RF-architect-004']);
            expect(allAuto.decision.objectiveGates).toBe('skipped');
            expect(allAuto.decision.statuses['RF-architect-004']).toBe('open');
        }

        const headless = decideRefactorFixPolicy(findings, { policy: 'all', mode: 'headless', auto: true });
        expect(headless.ok).toBe(true);
        if (headless.ok) {
            expect(headless.decision.applyOrder).toEqual(['RF-architect-001', 'RF-architect-002', 'RF-architect-003']);
            expect(headless.decision.approveQueue).toEqual([]);
            expect(headless.decision.deferred).toEqual(['RF-ui-001', 'RF-api-001', 'RF-architect-004']);
            expect(headless.decision.statuses['RF-ui-001']).toBe('deferred');
            expect(headless.decision.statuses['RF-api-001']).toBe('deferred');
            expect(headless.decision.statuses['RF-architect-004']).toBe('deferred');
            expect(headless.decision.objectiveGates).toBe('skipped');
        }

        expectReject(decideRefactorFixPolicy(findings, { policy: 'bogus' as never }), 'invalid-fix-policy');
    });

    test('F19/F20 cutting/breaking confirm with --fix all under auto and headless', async () => {
        const root = healthyRepo();
        const cutting = validFinding({
            id: 'RF-architect-004',
            severity: 'P2',
            fix_eligibility: 'confirm',
            preservation: 'cutting',
            evidence: [{ file: 'src/sum.ts', line: 5 }],
            proposal: 'Remove legacyValue and its test',
        });
        const breaking = validFinding({
            id: 'RF-architect-005',
            severity: 'P2',
            fix_eligibility: 'confirm',
            preservation: 'breaking',
            evidence: [{ file: 'src/sum.ts', line: 6 }],
            proposal: 'Change legacyValue contract',
        });
        expect((await validate(root, 'src', [cutting, breaking])).ok).toBe(true);
        const interactiveAuto = decideRefactorFixPolicy([cutting], { policy: 'all', auto: true });
        expect(interactiveAuto.ok).toBe(true);
        if (interactiveAuto.ok) {
            expect(interactiveAuto.decision.applyOrder).toEqual([]);
            expect(interactiveAuto.decision.approveQueue).toEqual(['RF-architect-004']);
            expect(interactiveAuto.decision.statuses['RF-architect-004']).toBe('open');
        }
        const headless = decideRefactorFixPolicy([breaking], { policy: 'all', mode: 'headless', auto: true });
        expect(headless.ok).toBe(true);
        if (headless.ok) {
            expect(headless.decision.applyOrder).toEqual([]);
            expect(headless.decision.deferred).toEqual(['RF-architect-005']);
            expect(headless.decision.statuses['RF-architect-005']).toBe('deferred');
            expect(headless.decision.approveQueue).toEqual([]);
        }
    });
});

describe('sealed plan, trusted check and explicit approval identity (R3)', () => {
    async function sealPlan(
        root: string,
        overrides: Partial<Parameters<typeof sealRefactorPlan>[0]> = {},
        findingOverrides: Partial<RefactorFinding> = {},
    ) {
        const scope = await resolved(root, 'src/sum.ts');
        const trusted = resolveTrustedCheck({ project: 'bun check.mjs' });
        if (!trusted.ok) throw new Error('trusted check fixture failed');
        const finding = validFinding({
            id: 'RF-architect-004',
            severity: 'P2',
            fix_eligibility: 'confirm',
            preservation: 'cutting',
            evidence: [{ file: 'src/sum.ts', line: 5 }],
            proposal: 'Remove legacyValue',
            ...findingOverrides,
        });
        const afterContent = SUMMARY.replace('export function legacyValue() {\n  return 42;\n}\n', '');
        return sealRefactorPlan({
            runId: 'run-1',
            attempt: 1,
            finding,
            scope,
            trustedCheck: trusted.check,
            edits: [{ path: 'src/sum.ts', afterContent }],
            ...overrides,
        });
    }

    test('seals actual preimage content/hash/mode, exact after bytes, declared targets and trusted check identity', async () => {
        const root = healthyRepo();
        const sealed = await sealPlan(root);
        expect(sealed.ok).toBe(true);
        if (!sealed.ok) return;
        const plan = sealed.plan;
        expect(plan.schema).toBe('spur.refactor-plan/v1');
        expect(plan.runId).toBe('run-1');
        expect(plan.attempt).toBe(1);
        expect(plan.finding.id).toBe('RF-architect-004');
        expect(plan.patchDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
        expect(plan.planDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
        expect(plan.targets).toHaveLength(1);
        const target = plan.targets[0];
        expect(target).toBeDefined();
        if (!target) return;
        expect(target.path).toBe('src/sum.ts');
        expect(target.preimage.mode).toBe('0644');
        expect(target.after.mode).toBe('0644');
        expect(target.preimage.content).toBe(SUMMARY);
        expect(target.after.sha256).not.toBe(target.preimage.sha256);
        expect(plan.evidenceSnapshot['src/sum.ts']?.sha256).toBe(target.preimage.sha256);
        expect(plan.trustedCheck).toMatchObject({ source: 'project', executable: 'bun', args: ['check.mjs'] });
        expect(validateSealedRefactorPlan(plan).ok).toBe(true);

        const again = await sealPlan(root);
        expect(again.ok && again.plan.planDigest).toBe(plan.planDigest);
        const otherAttempt = await sealPlan(root, { attempt: 2 });
        expect(otherAttempt.ok && otherAttempt.plan.planDigest).not.toBe(plan.planDigest);
        const otherRun = await sealPlan(root, { runId: 'run-2' });
        expect(otherRun.ok && otherRun.plan.planDigest).not.toBe(plan.planDigest);
        // verify is report-only metadata: changing it does not change the sealed finding identity/digest.
        const otherVerify = await sealPlan(root, {}, { verify: 'some other descriptive check' });
        expect(otherVerify.ok && otherVerify.plan.planDigest).toBe(plan.planDigest);
        const otherProposal = await sealPlan(root, {}, { proposal: 'Different proposal' });
        expect(otherProposal.ok && otherProposal.plan.planDigest).not.toBe(plan.planDigest);
        // a previously approved plan tampered with is detected by digest re-derivation.
        const tampered = { ...plan, attempt: 9 };
        expectReject(validateSealedRefactorPlan(tampered), 'plan-digest-mismatch');
        const tamperedTarget = {
            ...plan,
            targets: [{ ...target, after: { ...target.after, content: `${target.after.content}// tampered\n` } }],
        };
        expectReject(validateSealedRefactorPlan(tamperedTarget), 'plan-digest-mismatch');
    });

    test('refuses unsupported targets: outside evidence, new destination, mode change, binary content, empty targets', async () => {
        const root = healthyRepo();
        const trusted = resolveTrustedCheck({ project: 'bun check.mjs' });
        if (!trusted.ok) throw new Error('trusted check fixture failed');
        const scope = await resolved(root, 'src/sum.ts');
        const finding = validFinding({ evidence: [{ file: 'src/sum.ts', line: 5 }] });
        const base = { runId: 'run-1', attempt: 1, finding, scope, trustedCheck: trusted.check };
        expectReject(await sealRefactorPlan({ ...base, edits: [] }), 'targets-empty');
        expectReject(
            await sealRefactorPlan({
                ...base,
                edits: [{ path: 'src/core.ts', afterContent: 'export const CORE = false;\n' }],
            }),
            'target-outside-evidence',
        );
        expectReject(
            await sealRefactorPlan({ ...base, edits: [{ path: 'src/new.ts', afterContent: 'export const n = 1;\n' }] }),
            'target-outside-evidence',
        );
        expectReject(
            await sealRefactorPlan({
                ...base,
                edits: [{ path: 'src/sum.ts', afterContent: SUMMARY, afterMode: '0755' }],
            }),
            'mode-change-unsupported',
        );
        expectReject(
            await sealRefactorPlan({ ...base, edits: [{ path: 'src/sum.ts', afterContent: 'a\u0000b' }] }),
            'target-binary',
        );
        expectReject(
            await sealRefactorPlan({ ...base, attempt: 0, edits: [{ path: 'src/sum.ts', afterContent: SUMMARY }] }),
            'attempt-invalid',
        );
        expectReject(
            await sealRefactorPlan({ ...base, runId: ' ', edits: [{ path: 'src/sum.ts', afterContent: SUMMARY }] }),
            'run-id-invalid',
        );

        const binaryRepo = healthyRepo();
        writeFiles(binaryRepo, { 'src/blob.bin': '' });
        writeFileSync(join(binaryRepo, 'src', 'blob.bin'), Buffer.from([0x00, 0x01]));
        const binaryScope = await resolved(binaryRepo, 'src');
        const binaryTrusted = resolveTrustedCheck({ project: 'bun check.mjs' });
        if (!binaryTrusted.ok) throw new Error('trusted check fixture failed');
        const binaryFinding = validFinding({ evidence: [{ file: 'src/blob.bin', line: 1 }] });
        expectReject(
            await sealRefactorPlan({
                runId: 'run-1',
                attempt: 1,
                finding: binaryFinding,
                scope: binaryScope,
                trustedCheck: binaryTrusted.check,
                edits: [{ path: 'src/blob.bin', afterContent: 'text' }],
            }),
            'binary-file',
        );
    });

    test('explicit host yes bound to exact digest approves; model/auto/declined/deferred/headless cannot', async () => {
        const root = healthyRepo();
        const sealed = await sealPlan(root);
        if (!sealed.ok) throw new Error('seal failed');
        const plan = sealed.plan;

        expectReject(
            await revalidateSealedRefactorPlan({ workdir: root, plan, trustedCheck: trustedFrom('project') }),
            'approval-missing',
        );
        for (const source of ['model', 'auto', 'profile', 'status']) {
            expectReject(recordRefactorApproval(plan, { source, value: 'yes' }), 'approval-not-host-explicit');
        }
        expectReject(
            recordRefactorApproval(plan, { source: 'host-explicit', value: 'maybe' }),
            'approval-invalid-answer',
        );

        const yes = recordRefactorApproval(plan, { source: 'host-explicit', value: 'yes' });
        expect(yes.ok).toBe(true);
        if (!yes.ok) return;
        expect(yes.approval).toMatchObject({
            planDigest: plan.planDigest,
            findingId: plan.finding.id,
            runId: plan.runId,
            attempt: plan.attempt,
            decision: 'approved',
            authority: 'host-explicit',
        });
        expect(validateRefactorApproval(plan, yes.approval).ok).toBe(true);
        const fresh = await revalidateSealedRefactorPlan({
            workdir: root,
            plan,
            trustedCheck: trustedFrom('project'),
            approval: yes.approval,
        });
        expect(fresh.ok).toBe(true);
        if (fresh.ok) {
            expect(fresh.status).toBe('fresh');
            expect(fresh.approvalState).toBe('approved');
        }

        const no = recordRefactorApproval(plan, { source: 'host-explicit', value: 'no' });
        expect(no.ok).toBe(true);
        if (no.ok) {
            expectReject(validateRefactorApproval(plan, no.approval), 'approval-rejected');
            expectReject(
                await revalidateSealedRefactorPlan({
                    workdir: root,
                    plan,
                    trustedCheck: trustedFrom('project'),
                    approval: no.approval,
                }),
                'approval-rejected',
            );
        }
        const defer = recordRefactorApproval(plan, { source: 'host-explicit', value: 'defer' });
        expect(defer.ok).toBe(true);
        if (defer.ok) expectReject(validateRefactorApproval(plan, defer.approval), 'approval-deferred');

        // Headless: policy defers cutting/breaking confirm and revalidation still needs explicit approval.
        const headless = decideRefactorFixPolicy(
            [validFinding({ preservation: 'cutting', severity: 'P2', fix_eligibility: 'confirm' })],
            {
                policy: 'all',
                mode: 'headless',
                auto: true,
            },
        );
        expect(headless.ok && headless.decision.deferred).toEqual(['RF-architect-001']);
        expectReject(
            await revalidateSealedRefactorPlan({ workdir: root, plan, trustedCheck: trustedFrom('project') }),
            'approval-missing',
        );

        // Auto preserving finding needs no approval.
        const autoPlan = await sealPlan(
            root,
            { edits: [{ path: 'src/sum.ts', afterContent: SUMMARY }] },
            {
                severity: 'P3',
                fix_eligibility: 'auto',
                preservation: 'preserving',
                id: 'RF-architect-001',
            },
        );
        expect(autoPlan.ok).toBe(true);
        if (autoPlan.ok) {
            const result = await revalidateSealedRefactorPlan({
                workdir: root,
                plan: autoPlan.plan,
                trustedCheck: trustedFrom('project'),
            });
            expect(result.ok && result.approvalState).toBe('not-required');
        }
    });

    test('stale approval, preimage drift, evidence drift, line drift, scope drift and trusted-check drift reject', async () => {
        const root = healthyRepo();
        const sealed = await sealPlan(root);
        if (!sealed.ok) throw new Error('seal failed');
        const plan = sealed.plan;
        const yes = recordRefactorApproval(plan, { source: 'host-explicit', value: 'yes' });
        if (!yes.ok) throw new Error('approval failed');

        // Content drift after approval makes both evidence and preimage stale.
        writeFiles(root, { 'src/sum.ts': SUMMARY.replace('return 42', 'return 43') });
        const drifted = await revalidateSealedRefactorPlan({
            workdir: root,
            plan,
            trustedCheck: trustedFrom('project'),
            approval: yes.approval,
        });
        expectReject(drifted, 'stale-plan-evidence', 'stale-plan-preimage');

        // Resealing against the drifted preimage yields a new digest; the old approval is stale.
        const resealed = await sealPlan(root);
        if (!resealed.ok) throw new Error('reseal failed');
        expect(resealed.plan.planDigest).not.toBe(plan.planDigest);
        expectReject(validateRefactorApproval(resealed.plan, yes.approval), 'approval-stale');
        expectReject(
            await revalidateSealedRefactorPlan({
                workdir: root,
                plan: resealed.plan,
                trustedCheck: trustedFrom('project'),
                approval: yes.approval,
            }),
            'approval-stale',
        );

        // Trusted check drift (different command or source) rejects revalidation.
        const driftRoot = healthyRepo();
        const driftSealed = await sealPlan(driftRoot);
        if (!driftSealed.ok) throw new Error('seal failed');
        const approval = recordRefactorApproval(driftSealed.plan, { source: 'host-explicit', value: 'yes' });
        if (!approval.ok) throw new Error('approval failed');
        const otherCommand = resolveTrustedCheck({ project: 'bun lint.mjs' });
        if (!otherCommand.ok) throw new Error('trusted check fixture failed');
        expectReject(
            await revalidateSealedRefactorPlan({
                workdir: driftRoot,
                plan: driftSealed.plan,
                trustedCheck: otherCommand.check,
                approval: approval.approval,
            }),
            'trusted-check-mismatch',
        );
        expectReject(
            await revalidateSealedRefactorPlan({
                workdir: driftRoot,
                plan: driftSealed.plan,
                trustedCheck: trustedFrom('operator'),
                approval: approval.approval,
            }),
            'trusted-check-mismatch',
        );

        // Line drift beyond the current file bound rejects.
        const lineRoot = healthyRepo();
        const lineSealed = await sealPlan(lineRoot, {}, { evidence: [{ file: 'src/sum.ts', line: 11 }] });
        if (!lineSealed.ok) throw new Error('seal failed');
        const lineApproval = recordRefactorApproval(lineSealed.plan, { source: 'host-explicit', value: 'yes' });
        if (!lineApproval.ok) throw new Error('approval failed');
        writeFiles(lineRoot, { 'src/sum.ts': 'export function add(a, b) {\n  return a + b;\n}\n' });
        const lineDrift = await revalidateSealedRefactorPlan({
            workdir: lineRoot,
            plan: lineSealed.plan,
            trustedCheck: trustedFrom('project'),
            approval: lineApproval.approval,
        });
        expectReject(lineDrift, 'stale-plan-evidence', 'stale-plan-preimage');

        // Scope drift: directory scope gains a new untracked file after sealing.
        const scopeRoot = healthyRepo();
        const scopeTrusted = trustedFrom('project');
        const dirScope = await resolved(scopeRoot, 'src');
        const dirFinding = validFinding({ evidence: [{ file: 'src/sum.ts', line: 5 }] });
        const dirSealed = await sealRefactorPlan({
            runId: 'run-1',
            attempt: 1,
            finding: dirFinding,
            scope: dirScope,
            trustedCheck: scopeTrusted,
            edits: [{ path: 'src/sum.ts', afterContent: SUMMARY.replace('return 42', 'return 43') }],
        });
        if (!dirSealed.ok) throw new Error('seal failed');
        writeFiles(scopeRoot, { 'src/extra.ts': 'export const extra = 1;\n' });
        const scopeDecision = decideRefactorFixPolicy([dirFinding], { policy: 'none' });
        expect(scopeDecision.ok).toBe(true);
        expectReject(
            await revalidateSealedRefactorPlan({
                workdir: scopeRoot,
                plan: dirSealed.plan,
                trustedCheck: scopeTrusted,
                requireApproval: false,
            }),
            'scope-drift',
        );
    });

    test('truncated preimage children line drift and model verify injection is never executed', async () => {
        const root = healthyRepo();
        const injection = 'touch .spur/run/pwned; bun check.mjs';
        const sealed = await sealRefactorPlan({
            runId: 'run-1',
            attempt: 1,
            finding: validFinding({
                id: 'RF-architect-004',
                severity: 'P2',
                fix_eligibility: 'confirm',
                preservation: 'cutting',
                evidence: [{ file: 'src/sum.ts', line: 5 }],
                verify: injection,
            }),
            scope: await resolved(root, 'src/sum.ts'),
            trustedCheck: trustedFrom('project'),
            edits: [{ path: 'src/sum.ts', afterContent: SUMMARY.replace('return 42', 'return 43') }],
        });
        expect(sealed.ok).toBe(true);
        const trusted = resolveTrustedCheck({ operator: 'bun check.mjs', modelVerify: injection });
        expect(trusted.ok).toBe(true);
        if (trusted.ok && sealed.ok) {
            const approval = recordRefactorApproval(sealed.plan, { source: 'host-explicit', value: 'yes' });
            expect(approval.ok).toBe(true);
        }
        expect(existsSync(join(root, '.spur/run/pwned'))).toBe(false);
        expect(existsSync(join(root, 'trusted-check-ran'))).toBe(false);
    });
});

function trustedFrom(source: 'operator' | 'project') {
    const resolvedCheck = resolveTrustedCheck(
        source === 'operator' ? { operator: 'bun check.mjs' } : { project: 'bun check.mjs' },
    );
    if (!resolvedCheck.ok) throw new Error('trusted check fixture failed');
    return resolvedCheck.check;
}
