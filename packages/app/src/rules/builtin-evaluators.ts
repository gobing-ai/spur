/**
 * In-process rule evaluators for the shipped catalog (task 1610).
 *
 * `coverage-cert` and `transition-shims` used to run through the `exit-code` evaluator, which
 * spawned `sh -c` and a nested `bun run apps/cli/src/index.ts rule ...` child from inside an
 * already-running `spur rule run`. They now delegate to the domain checks in this directory, so a
 * preset run pays no child-CLI boot cost and emits structured findings.
 */
import { resolve } from 'node:path';
import { getEnvVar, SPUR_ENV_VARS } from '@gobing-ai/spur-config';
import { createFinding, type RuleEvaluationResult, type RuleEvaluator } from '@gobing-ai/ts-rule-engine';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { CANONICAL_RECOVERY, CERT_RELATIVE_PATH, validateCoverageCertification } from './coverage-certification';
import { checkShims, DEFAULT_SHIM_MANIFEST } from './transition-shims';

/**
 * `coverage-cert` evaluator — refuses uncertified coverage evidence while preserving the
 * downstream SKIP for a project that never produced a certification. `skipIfMissing: false` or
 * `SPUR_REQUIRE_COVERAGE_CERT=1` (Spur's own post-check) switches to fail-closed on a missing marker.
 */
export const coverageCertEvaluator: RuleEvaluator = {
    async evaluate(rule, context): Promise<RuleEvaluationResult> {
        const fs = context.fileSystem ?? createNodeFileSystem();
        const skipIfMissing = rule.evaluator.config?.skipIfMissing !== false;
        const requiresCertification = getEnvVar(SPUR_ENV_VARS.requireCoverageCert) === '1';
        const missing = !(await fs.exists(resolve(context.workdir, CERT_RELATIVE_PATH)));
        if (skipIfMissing && !requiresCertification && missing) {
            return { findings: [], fixes: [] };
        }
        const verdict = await validateCoverageCertification(context.workdir);
        if (verdict.ok) return { findings: [], fixes: [] };
        return {
            findings: [
                createFinding(
                    rule,
                    `${verdict.message} (${verdict.reason}). ${CANONICAL_RECOVERY}`,
                    CERT_RELATIVE_PATH,
                    { code: verdict.reason },
                ),
            ],
            fixes: [],
        };
    },
};

/**
 * `transition-shims` evaluator — runs the two-sided shim-ledger check in-process. A project with no
 * manifest declares no shims, so the rule SKIPs instead of failing every downstream project.
 */
export const transitionShimsEvaluator: RuleEvaluator = {
    async evaluate(rule, context): Promise<RuleEvaluationResult> {
        const fs = context.fileSystem ?? createNodeFileSystem();
        const configured = rule.evaluator.config?.manifest;
        const manifest = typeof configured === 'string' && configured.length > 0 ? configured : DEFAULT_SHIM_MANIFEST;
        if (!(await fs.exists(resolve(context.workdir, manifest)))) return { findings: [], fixes: [] };
        const ledger = checkShims({ cwd: context.workdir, manifest });
        return {
            findings: ledger.violations.map((violation) =>
                createFinding(rule, violation.message, manifest, { code: violation.kind }),
            ),
            fixes: [],
        };
    },
};
