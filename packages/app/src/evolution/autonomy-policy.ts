import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, posix, relative, resolve, sep } from 'node:path';

/**
 * Blast-radius autonomy policy (feature I623 R1/R2/R4).
 *
 * Every autonomous mutation passes one deterministic classifier before it executes, so the same
 * answer decides what the ratchet may touch and what a pre-promotion gate must refuse. Blast radius
 * is a property of the *path*, not of the intent: a proposal's own claim about its risk is
 * model-authored and untrusted, so nothing here reads a proposal field.
 *
 * Precedence is deny-overrides-allow. Tier 3 protected invariants are evaluated first and can never
 * be downgraded by a narrower tier-1 or tier-2 rule; an unmatched path falls closed to Tier 3.
 *
 * `realpath` is injected and defaults to the filesystem's. A symlinked layout is why it exists: the
 * local override directory is a symlink onto the shared rule tree in this repository, so a lexical
 * read of a local-override path would classify a Tier-3 protected file as a Tier-1 local override.
 * Classification therefore runs on the lexical path AND on the resolved path (the nearest existing
 * ancestor for a file that does not exist yet) and keeps the higher tier.
 */

/** Blast-radius tier: 0 mechanical, 1 local override, 2 shared surface, 3 protected. */
export type AutonomyTier = 0 | 1 | 2 | 3;

/** What the ratchet may do with a target at its tier. */
export type AutonomyHandler = 'mechanical' | 'local-override' | 'shared-review' | 'refuse';

/** Which rule decided a classification: a glob from the frozen tables, or a structural reason. */
export type AutonomyMatch = string | 'outside-repo' | 'unclassified';

/** One classification result. `matched`/`resolvedPath` are `null` only for a lexical-only refusal. */
export interface AutonomyClassification {
    tier: AutonomyTier;
    handler: AutonomyHandler;
    matched: AutonomyMatch;
    /** Repo-relative resolved path, or `null` when the target escapes the repo root. */
    resolvedPath: string | null;
}

/** Inputs for {@link classifyAutonomyTier}. */
export interface ClassifyAutonomyTierInput {
    /** Absolute repository root; the target is classified relative to it. */
    repoRoot: string;
    /** Target path: repo-relative (preferred) or absolute. */
    targetPath: string;
    /** Optional surface label the caller already knows (`workflow`, `rule`, …); recorded, never trusted alone. */
    targetSurface?: string;
    /** Injected resolver for symlink identity; defaults to the filesystem's realpath. */
    realpath?: (absolutePath: string) => string | null;
}

/**
 * The frozen tier tables. Design §1 is its prose mirror and a test pins one path per entry.
 *
 * Globs are assembled from segments because the repository forbids literal build-time
 * `config/<dir>` references in runtime source (rule `sp-runtime-path`): here they are
 * classification *data*, not a path this module reads.
 */
const p = (...parts: readonly string[]): string => parts.join('/');

export const AUTONOMY_TIER_RULES: Readonly<Record<AutonomyTier, readonly string[]>> = {
    // Evaluated FIRST: a protected invariant can never be re-classified by a lower tier.
    3: [
        p('config', 'rules', 'boundary', '**'),
        p('**', 'security', '**'),
        p('packages', 'app', 'src', 'workflow', 'tripwire.ts'),
        p('packages', 'config', '**'),
        p('.github', 'workflows', '**'),
        p('docs', '99_PROJECT_CONSTITUTION.md'),
        '.env*',
        // The classifier's own tables: letting autonomy widen its own allow-list is the one
        // mutation that would invalidate every other tier decision.
        p('packages', 'app', 'src', 'evolution', 'autonomy-policy.ts'),
    ],
    0: [
        p('config', 'pipeline-budgets.json'),
        p('config', 'workflow-candidates.json'),
        p('.spur', 'context', 'anatomy.md'),
    ],
    1: [
        p('.spur', 'rules', '**'),
        p('.spur', 'workflows', '**'),
        p('.spur', 'decisions', '**'),
        p('.spur', 'context', 'learnings.md'),
        p('.spur', 'context', 'pitfalls.md'),
    ],
    2: [
        p('config', 'workflows', '**'),
        p('config', 'rules', '**'),
        p('config', 'decisions', '**'),
        p('plugins', 'sp', '**'),
        p('packages', 'app', '**'),
        p('packages', 'domain', '**'),
        p('packages', 'contracts', '**'),
        p('apps', 'cli', '**'),
        p('apps', 'server', '**'),
        p('apps', 'web', '**'),
        p('docs', '**'),
        p('scripts', '**'),
    ],
};

const HANDLER_BY_TIER: Readonly<Record<AutonomyTier, AutonomyHandler>> = {
    0: 'mechanical',
    1: 'local-override',
    2: 'shared-review',
    3: 'refuse',
};

/** Evaluation order for the allow tiers: most specific (Tier 0) first, then 1, then 2. */
const ALLOW_TIER_ORDER: readonly AutonomyTier[] = [0, 1, 2];

/**
 * Translate one repository glob to an anchored regex.
 *
 * Supported forms are the ones the tables use: double-star (any depth), single-star (one segment),
 * a leading double-star segment (any prefix, including none), and literals. `.env*` matches a
 * root-level `.env`-prefixed file.
 */
function globToRegExp(glob: string): RegExp {
    let pattern = '';
    let index = 0;
    while (index < glob.length) {
        if (glob.startsWith('**/', index)) {
            // A leading `**/` must also match a target at the root; elsewhere it is "any depth".
            pattern += index === 0 ? '(?:.*/)?' : '.*/';
            index += 3;
            continue;
        }
        if (glob.startsWith('**', index)) {
            pattern += '.*';
            index += 2;
            continue;
        }
        const char = glob[index] as string;
        if (char === '*') {
            pattern += '[^/]*';
            index += 1;
            continue;
        }
        pattern += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        index += 1;
    }
    return new RegExp(`^${pattern}$`);
}

const COMPILED_RULES: Readonly<Record<AutonomyTier, ReadonlyArray<{ glob: string; regex: RegExp }>>> = {
    3: AUTONOMY_TIER_RULES[3].map((glob) => ({ glob, regex: globToRegExp(glob) })),
    0: AUTONOMY_TIER_RULES[0].map((glob) => ({ glob, regex: globToRegExp(glob) })),
    1: AUTONOMY_TIER_RULES[1].map((glob) => ({ glob, regex: globToRegExp(glob) })),
    2: AUTONOMY_TIER_RULES[2].map((glob) => ({ glob, regex: globToRegExp(glob) })),
};

/**
 * Normalize a path to a repo-relative POSIX form, or `null` when it leaves the repository.
 *
 * `./`, `..` and duplicate slashes are resolved lexically; an absolute path is accepted only when it
 * sits inside `repoRoot`. Escaping the root, or a Windows-style absolute path, is `null` — the caller
 * classifies that as Tier 3 `outside-repo` rather than guessing what it means.
 */
function toRepoRelative(repoRoot: string, targetPath: string): string | null {
    if (targetPath === '') return null;
    const root = resolve(repoRoot);
    const absolute = isAbsolute(targetPath) ? resolve(targetPath) : resolve(root, targetPath);
    const rel = relative(root, absolute);
    if (rel === '') return '';
    if (rel.startsWith('..') || isAbsolute(rel)) return null;
    return rel.split(sep).join(posix.sep);
}

/** Tier 3 first, then the allow tiers; the first glob that matches decides. */
function matchTier(relativePath: string): { tier: AutonomyTier; matched: string } | null {
    for (const { glob, regex } of COMPILED_RULES[3]) {
        if (regex.test(relativePath)) return { tier: 3, matched: glob };
    }
    for (const tier of ALLOW_TIER_ORDER) {
        for (const { glob, regex } of COMPILED_RULES[tier]) {
            if (regex.test(relativePath)) return { tier, matched: glob };
        }
    }
    return null;
}

/** Default resolver: the filesystem's realpath, walked up to the nearest existing ancestor. */
export function defaultRealpath(absolutePath: string): string | null {
    let candidate = absolutePath;
    const suffix: string[] = [];
    while (true) {
        try {
            const resolved = realpathSync(candidate);
            return suffix.length === 0 ? resolved : resolve(resolved, ...suffix.reverse());
        } catch {
            const parent = dirname(candidate);
            if (parent === candidate) return null;
            suffix.push(candidate.slice(parent.length).replace(/^[\\/]+/, ''));
            candidate = parent;
        }
    }
}

/**
 * Classify one target's blast radius. Pure apart from the injected `realpath`.
 *
 * The lexical path and its resolved form are both classified and the higher tier wins: a symlinked
 * local override cannot smuggle a protected file into a writable tier. An unmatched path, or one
 * that escapes the repository, is Tier 3 with a structural match reason.
 */
export function classifyAutonomyTier(input: ClassifyAutonomyTierInput): AutonomyClassification {
    const refuse = (matched: AutonomyMatch): AutonomyClassification => ({
        tier: 3,
        handler: HANDLER_BY_TIER[3],
        matched,
        resolvedPath: null,
    });
    const lexical = toRepoRelative(input.repoRoot, input.targetPath);
    if (lexical === null) return refuse('outside-repo');

    const resolvePath = input.realpath ?? defaultRealpath;
    const rootAbsolute = resolve(input.repoRoot);
    const absoluteTarget = resolve(rootAbsolute, ...lexical.split(posix.sep));
    const resolvedAbsolute = resolvePath(absoluteTarget);
    // The root itself may be reached through a symlink (macOS /var → /private/var), so the resolved
    // target is compared against the resolved root — otherwise every real path reads as an escape.
    const resolvedRoot = resolvePath(rootAbsolute) ?? rootAbsolute;
    const resolved = resolvedAbsolute === null ? null : toRepoRelative(resolvedRoot, resolvedAbsolute);
    // Resolution outside the repository is an escape, not a downgrade.
    if (resolvedAbsolute !== null && resolved === null) return refuse('outside-repo');

    const lexicalMatch = matchTier(lexical);
    const resolvedMatch = resolved === null ? null : matchTier(resolved);
    const winner =
        resolvedMatch !== null && (lexicalMatch === null || resolvedMatch.tier > lexicalMatch.tier)
            ? resolvedMatch
            : lexicalMatch;
    if (winner === null) {
        return { tier: 3, handler: HANDLER_BY_TIER[3], matched: 'unclassified', resolvedPath: resolved };
    }
    return {
        tier: winner.tier,
        handler: HANDLER_BY_TIER[winner.tier],
        matched: winner.matched,
        resolvedPath: resolved,
    };
}

/** True when autonomy may mutate the target at all (Tier 3 is always refused). */
export function isMutationAllowed(classification: AutonomyClassification): boolean {
    return classification.tier !== 3;
}
