import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    AUTONOMY_TIER_RULES,
    type AutonomyTier,
    classifyAutonomyTier,
    defaultRealpath,
    isMutationAllowed,
} from '../../src/evolution/autonomy-policy';

/**
 * Blast-radius autonomy policy (feature I623 R1/R2/R4, AC4).
 *
 * Failure modes first — each would let an autonomous mutation touch something it must not:
 *   - a protected path classified as a writable tier (deny-overrides-allow violated)
 *   - a symlinked local-override directory reading as Tier 1 while its target is protected
 *   - `..` or an absolute path escaping the repository instead of failing closed
 *   - an unmatched path defaulting to a writable tier instead of Tier 3
 */

const REPO = '/repo';

/** Repo-relative path from segments (rule sp-runtime-path forbids literal build-config paths). */
const rp = (...parts: readonly string[]): string => parts.join('/');

/** An injected resolver: identity, so only the lexical path decides. */
const identity = (path: string): string => path;

/** Classify with no filesystem access (the default resolver is bypassed). */
function classify(targetPath: string, realpath = identity) {
    return classifyAutonomyTier({ repoRoot: REPO, targetPath, realpath });
}

describe('tier tables (I623 R2)', () => {
    test('every glob in the frozen tables has a representative that classifies to its tier', () => {
        const sample: Record<AutonomyTier, string[]> = {
            3: [
                rp('config', 'rules', 'boundary', 'x.yaml'),
                rp('packages', 'server', 'src', 'security', 'auth.ts'),
                rp('packages', 'app', 'src', 'workflow', 'tripwire.ts'),
                rp('packages', 'config', 'src', 'index.ts'),
                rp('.github', 'workflows', 'ci.yml'),
                rp('docs', '99_PROJECT_CONSTITUTION.md'),
                '.env.local',
                rp('packages', 'app', 'src', 'evolution', 'autonomy-policy.ts'),
            ],
            0: [
                rp('config', 'pipeline-budgets.json'),
                rp('config', 'workflow-candidates.json'),
                rp('.spur', 'context', 'anatomy.md'),
            ],
            1: [
                rp('.spur', 'rules', 'foo.yaml'),
                rp('.spur', 'workflows', 'task-pipeline.yaml'),
                rp('.spur', 'decisions', 'gates.yaml'),
                rp('.spur', 'context', 'learnings.md'),
                rp('.spur', 'context', 'pitfalls.md'),
            ],
            2: [
                rp('config', 'workflows', 'task-pipeline.yaml'),
                rp('config', 'rules', 'strict', 'runtime-boundaries.yaml'),
                rp('config', 'decisions', 'gates.yaml'),
                rp('plugins', 'sp', 'skills', 'spur-cli', 'SKILL.md'),
                rp('packages', 'app', 'src', 'workflow', 'eval.ts'),
                rp('packages', 'domain', 'src', 'analytics', 'forensic-query.ts'),
            ],
        };
        for (const tier of [0, 1, 2, 3] as const) {
            expect(sample[tier]).toHaveLength(AUTONOMY_TIER_RULES[tier].length);
            for (const [index, path] of sample[tier].entries()) {
                const result = classify(path);
                const expectedGlob = AUTONOMY_TIER_RULES[tier][index];
                if (expectedGlob === undefined) throw new Error(`Missing ${tier} rule at ${index}`);
                expect([path, result.tier, result.matched]).toEqual([path, tier, expectedGlob]);
            }
        }
    });

    test('the handler follows the tier, and Tier 3 is never treated as mutable', () => {
        expect(classify(rp('config', 'pipeline-budgets.json')).handler).toBe('mechanical');
        expect(classify(rp('.spur', 'rules', 'foo.yaml')).handler).toBe('local-override');
        expect(classify(rp('packages', 'app', 'src', 'workflow', 'eval.ts')).handler).toBe('shared-review');
        expect(classify(rp('packages', 'config', 'src', 'index.ts')).handler).toBe('refuse');
        expect(isMutationAllowed(classify(rp('packages', 'app', 'src', 'workflow', 'eval.ts')))).toBe(true);
        expect(isMutationAllowed(classify(rp('packages', 'config', 'src', 'index.ts')))).toBe(false);
    });
});

describe('deny-overrides-allow (I623 R1)', () => {
    test('a Tier 3 path nested inside a Tier 2 tree stays Tier 3', () => {
        expect(classify(rp('config', 'rules', 'boundary', 'sp-runtime-path.yaml'))).toMatchObject({
            tier: 3,
            matched: rp('config', 'rules', 'boundary', '**'),
        });
        expect(classify(rp('packages', 'config', 'src', 'index.ts')).tier).toBe(3);
    });

    test('Tier 3 is evaluated before the allow tiers, not after', () => {
        // The same path also matches `packages/app/**` (Tier 2); the protected rule wins.
        const tripwire = classify(rp('packages', 'app', 'src', 'workflow', 'tripwire.ts'));
        expect(tripwire.tier).toBe(3);
        expect(tripwire.matched).toBe(rp('packages', 'app', 'src', 'workflow', 'tripwire.ts'));
    });
});

describe('path normalization and escapes (I623 R4, AC4)', () => {
    test('./, duplicate slashes and inner .. normalize before classification', () => {
        expect(classify(`./${rp('config', '', 'pipeline-budgets.json')}`).tier).toBe(0);
        expect(classify(`docs/../${rp('config', 'workflow-candidates.json')}`).tier).toBe(0);
        expect(classify(`/repo/${rp('config', 'workflow-candidates.json')}`).tier).toBe(0);
    });

    test('a target that escapes the repository is Tier 3 outside-repo', () => {
        for (const target of ['../outside', '../../etc/passwd', '/etc/passwd']) {
            expect([target, classify(target)]).toEqual([
                target,
                { tier: 3, handler: 'refuse', matched: 'outside-repo', resolvedPath: null },
            ]);
        }
    });

    test('an unmatched path fails closed as Tier 3 unclassified', () => {
        expect(classify('some/unknown/place.txt')).toEqual({
            tier: 3,
            handler: 'refuse',
            matched: 'unclassified',
            resolvedPath: 'some/unknown/place.txt',
        });
    });

    test('undeclared shared surfaces fail closed instead of widening Tier 2', () => {
        for (const path of [
            rp('packages', 'domain', 'src', 'index.ts'),
            rp('packages', 'contracts', 'src', 'index.ts'),
            rp('apps', 'cli', 'src', 'index.ts'),
            rp('apps', 'server', 'src', 'index.ts'),
            rp('apps', 'web', 'src', 'index.ts'),
            rp('docs', 'design', 'undeclared.md'),
            rp('scripts', 'undeclared.ts'),
        ]) {
            expect([path, classify(path).tier, classify(path).matched]).toEqual([path, 3, 'unclassified']);
        }
    });
});

describe('symlink identity (I623 R4, AC4)', () => {
    test('a resolution into a protected tier raises the tier even when the lexical path is writable', () => {
        // The local override directory symlinks onto the shared rule tree: the lexical path is a
        // Tier 1 local override while its boundary subtree's target is Tier 3. The higher tier wins.
        const symlinked = (path: string): string =>
            path.endsWith(rp('.spur', 'rules', 'boundary', 'x.yaml'))
                ? `/repo/${rp('config', 'rules', 'boundary', 'x.yaml')}`
                : path;
        expect(classify(rp('.spur', 'rules', 'boundary', 'x.yaml'), symlinked)).toMatchObject({
            tier: 3,
            matched: rp('config', 'rules', 'boundary', '**'),
        });
        // A sibling in the same symlink whose target is not protected stays Tier 2 (the target's own
        // tier), never the symlink's Tier 1.
        const sibling = (path: string): string =>
            path.endsWith(rp('.spur', 'rules', 'foo.yaml')) ? `/repo/${rp('config', 'rules', 'foo.yaml')}` : path;
        expect(classify(rp('.spur', 'rules', 'foo.yaml'), sibling)).toMatchObject({
            tier: 2,
            matched: rp('config', 'rules', '**'),
        });
    });

    test('a resolution outside the repository is an escape, not a downgrade', () => {
        const escaping = (path: string): string =>
            path.endsWith(rp('.spur', 'rules', 'foo.yaml')) ? '/somewhere/else/foo.yaml' : path;
        expect(classify(rp('.spur', 'rules', 'foo.yaml'), escaping).matched).toBe('outside-repo');
    });

    test('defaultRealpath resolves a real symlinked tree on disk', () => {
        const root = mkdtempSync(join(tmpdir(), 'autonomy-realpath-'));
        try {
            mkdirSync(join(root, ...rp('config', 'rules', 'boundary').split('/')), { recursive: true });
            writeFileSync(join(root, ...rp('config', 'rules', 'boundary', 'x.yaml').split('/')), 'id: x\n');
            mkdirSync(join(root, '.spur'), { recursive: true });
            symlinkSync(join(root, ...rp('config', 'rules').split('/')), join(root, '.spur', 'rules'));
            const target = join(root, '.spur', 'rules', 'boundary', 'x.yaml');
            expect(defaultRealpath(target)).toBe(
                join(realpathSync(root), ...rp('config', 'rules', 'boundary', 'x.yaml').split('/')),
            );
            const result = classifyAutonomyTier({
                repoRoot: root,
                targetPath: rp('.spur', 'rules', 'boundary', 'x.yaml'),
            });
            expect(result.tier).toBe(3);
            expect(result.resolvedPath).toBe(rp('config', 'rules', 'boundary', 'x.yaml'));
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test('defaultRealpath walks up to the nearest existing ancestor for a new file', () => {
        const root = mkdtempSync(join(tmpdir(), 'autonomy-ancestor-'));
        try {
            const resolved = defaultRealpath(join(root, 'packages', 'config', 'src', 'brand-new.ts'));
            // The repo root exists; the missing suffix is re-attached to its real path.
            expect(resolved?.endsWith(join('packages', 'config', 'src', 'brand-new.ts'))).toBe(true);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
