/**
 * In-process rule evaluators (task 1610) — `coverage-cert` and `transition-shims` run inside
 * RuleService's engine instead of spawning a nested `spur rule ...` child, so the missing-artifact
 * SKIP and the `SPUR_REQUIRE_COVERAGE_CERT=1` fail-closed override are exercised in isolation.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getEnvVar, SPUR_ENV_VARS, setEnvVar } from '@gobing-ai/spur-config';
import { type ConstraintRule, loadPresetRules, loadRuleFile } from '@gobing-ai/ts-rule-engine';
import { coverageCertEvaluator, transitionShimsEvaluator } from '../../src/rules/builtin-evaluators';
import {
    CANONICAL_RECOVERY,
    CERT_RELATIVE_PATH,
    certifyCanonicalRun,
    startCanonicalRun,
} from '../../src/rules/coverage-certification';
import { createRuleEngine } from '../../src/services/rule-service';

/** Repo root: packages/app/tests/rules → repo, for the tracked shipped rule files. */
const REPO_RULES_DIR = join(import.meta.dir, '..', '..', '..', '..', 'config', 'rules');
const LCOV_BODY = 'SF:app.ts\nDA:1,1\nLF:1\nLH:1\nend_of_record\n';

const fixtures: string[] = [];
afterAll(() => {
    for (const dir of fixtures) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    fixtures.push(dir);
    return dir;
}

/** Minimal git project — the certification tree digest fingerprints the tracked tree. */
function gitProject(): string {
    const dir = tempDir('builtin-eval-git-');
    writeFileSync(join(dir, '.gitignore'), '.coverage/\n');
    writeFileSync(join(dir, 'app.ts'), 'export const one = (): number => 1;\n');
    for (const args of [
        ['init', '-q', '-b', 'main'],
        ['add', '-A'],
        ['-c', 'user.email=f@f', '-c', 'user.name=f', 'commit', '-qm', 'init'],
    ]) {
        const proc = Bun.spawnSync(['git', ...args], { cwd: dir, stdout: 'ignore', stderr: 'ignore' });
        expect(proc.exitCode).toBe(0);
    }
    return dir;
}

/** Git project whose certification marker binds the current tree and lcov bytes. */
async function certifiedProject(): Promise<string> {
    const dir = gitProject();
    const start = await startCanonicalRun(dir);
    writeFileSync(join(start.coverageDir, 'lcov.info'), LCOV_BODY);
    expect((await certifyCanonicalRun(dir, start)).ok).toBe(true);
    return dir;
}

function ruleOf(type: string, config?: Record<string, unknown>): ConstraintRule {
    return {
        id: type,
        description: `${type} fixture`,
        enabled: true,
        severity: 'error',
        evaluator: { type, ...(config !== undefined ? { config } : {}) },
    };
}

describe('coverage-cert evaluator', () => {
    test('a registered engine evaluates certified evidence in-process with no findings', async () => {
        const dir = await certifiedProject();
        const result = await createRuleEngine().evaluate([ruleOf('coverage-cert')], dir);
        expect(result.findings).toEqual([]);
    });

    test('a pending marker yields one structured finding naming the recovery', async () => {
        const dir = gitProject();
        await startCanonicalRun(dir); // pending marker, never certified
        const rule = ruleOf('coverage-cert');
        const result = await coverageCertEvaluator.evaluate(rule, { workdir: dir, rule });
        expect(result.findings).toHaveLength(1);
        expect(result.findings[0]?.ruleId).toBe('coverage-cert');
        expect(result.findings[0]?.code).toBe('pending');
        expect(result.findings[0]?.filePath).toBe(CERT_RELATIVE_PATH);
        expect(result.findings[0]?.message).toContain(CANONICAL_RECOVERY);
    });

    test('a project that never produced a certification SKIPs', async () => {
        const dir = gitProject();
        const rule = ruleOf('coverage-cert');
        const result = await coverageCertEvaluator.evaluate(rule, { workdir: dir, rule });
        expect(result.findings).toEqual([]);
    });

    test('SPUR_REQUIRE_COVERAGE_CERT=1 turns a missing marker into a fail-closed finding', async () => {
        const dir = gitProject();
        const rule = ruleOf('coverage-cert');
        const previous = getEnvVar(SPUR_ENV_VARS.requireCoverageCert);
        setEnvVar(SPUR_ENV_VARS.requireCoverageCert, '1');
        try {
            const result = await coverageCertEvaluator.evaluate(rule, { workdir: dir, rule });
            expect(result.findings).toHaveLength(1);
            expect(result.findings[0]?.code).toBe('missing');
        } finally {
            setEnvVar(SPUR_ENV_VARS.requireCoverageCert, previous);
        }
    });

    test('skipIfMissing: false fails closed on a missing marker without the env override', async () => {
        const dir = gitProject();
        const rule = ruleOf('coverage-cert', { skipIfMissing: false });
        const previous = getEnvVar(SPUR_ENV_VARS.requireCoverageCert);
        setEnvVar(SPUR_ENV_VARS.requireCoverageCert, undefined);
        try {
            const result = await coverageCertEvaluator.evaluate(rule, { workdir: dir, rule });
            expect(result.findings).toHaveLength(1);
            expect(result.findings[0]?.code).toBe('missing');
        } finally {
            setEnvVar(SPUR_ENV_VARS.requireCoverageCert, previous);
        }
    });
});

const shimEntry = {
    id: 'ok-shim',
    wbs: '0536',
    file: 'apps/a.ts',
    keepsWorking: 'the legacy form still resolves',
    removalCondition: 'no marker remains',
};

function shimProject(entries: unknown[], source: Record<string, string> = {}): string {
    const dir = tempDir('builtin-eval-shims-');
    mkdirSync(join(dir, 'config'), { recursive: true });
    mkdirSync(join(dir, 'apps'), { recursive: true });
    writeFileSync(join(dir, 'config', 'transition-shims.json'), JSON.stringify({ entries }));
    for (const [file, text] of Object.entries(source)) writeFileSync(join(dir, 'apps', file), text);
    return dir;
}

describe('transition-shims evaluator', () => {
    test('a matching ledger passes with no findings', async () => {
        const dir = shimProject([shimEntry], { 'a.ts': '// @transition-shim(ok-shim) — keeps working\n' });
        const rule = ruleOf('transition-shims');
        const result = await transitionShimsEvaluator.evaluate(rule, { workdir: dir, rule });
        expect(result.findings).toEqual([]);
    });

    test('an unregistered marker yields an unregistered finding', async () => {
        const dir = shimProject([], { 'a.ts': '// @transition-shim(new-shim) — keeps working\n' });
        const rule = ruleOf('transition-shims');
        const result = await transitionShimsEvaluator.evaluate(rule, { workdir: dir, rule });
        expect(result.findings).toHaveLength(1);
        expect(result.findings[0]?.code).toBe('unregistered');
        expect(result.findings[0]?.filePath).toBe('config/transition-shims.json');
        expect(result.findings[0]?.message).toContain('new-shim');
    });

    test('a stale manifest entry yields a stale finding', async () => {
        const dir = shimProject([shimEntry]);
        const rule = ruleOf('transition-shims');
        const result = await transitionShimsEvaluator.evaluate(rule, { workdir: dir, rule });
        expect(result.findings).toHaveLength(1);
        expect(result.findings[0]?.code).toBe('stale');
        expect(result.findings[0]?.message).toContain('ok-shim');
    });

    test('an incomplete manifest entry yields an incomplete finding', async () => {
        const dir = shimProject([{ id: 'broken-shim', wbs: '0536', file: 'apps/a.ts', keepsWorking: 'x' }]);
        const rule = ruleOf('transition-shims');
        const result = await transitionShimsEvaluator.evaluate(rule, { workdir: dir, rule });
        expect(result.findings).toHaveLength(1);
        expect(result.findings[0]?.code).toBe('incomplete');
        expect(result.findings[0]?.message).toContain('removalCondition');
    });

    test('a project with no manifest SKIPs even when markers exist', async () => {
        const dir = tempDir('builtin-eval-noshims-');
        mkdirSync(join(dir, 'apps'), { recursive: true });
        writeFileSync(join(dir, 'apps', 'a.ts'), '// @transition-shim(orphan) — keeps working\n');
        const rule = ruleOf('transition-shims');
        const result = await transitionShimsEvaluator.evaluate(rule, { workdir: dir, rule });
        expect(result.findings).toEqual([]);
    });
});

describe('RuleService engine wiring (R1/R2/R3)', () => {
    test('createRuleEngine registers both in-process evaluator types', () => {
        const engine = createRuleEngine();
        expect(engine.host.evaluators.has('coverage-cert')).toBe(true);
        expect(engine.host.evaluators.has('transition-shims')).toBe(true);
        expect(SPUR_ENV_VARS.requireCoverageCert).toBe('SPUR_REQUIRE_COVERAGE_CERT');
    });

    test('the shipped presets declare the in-process evaluators and pin the post-check order', async () => {
        const cert = await loadRuleFile(join(REPO_RULES_DIR, 'quality', 'coverage-cert.yaml'));
        expect(cert.rules[0]?.evaluator.type).toBe('coverage-cert');
        expect(cert.rules[0]?.evaluator.config?.skipIfMissing).toBe(true);
        const shims = await loadRuleFile(join(REPO_RULES_DIR, 'boundary', 'transition-shims.yaml'));
        expect(shims.rules[0]?.evaluator.type).toBe('transition-shims');
        const preCheck = await loadPresetRules('recommended-pre-check', { roots: [REPO_RULES_DIR] });
        expect(preCheck.filter((rule) => rule.id === 'every-export-has-tsdoc')).toHaveLength(1);
        const postCheck = await loadPresetRules('recommended-post-check', { roots: [REPO_RULES_DIR] });
        expect(postCheck.map((rule) => rule.id)).toEqual(['coverage-cert', 'coverage-gate']);
    });
});
