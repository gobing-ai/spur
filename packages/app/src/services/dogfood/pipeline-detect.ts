/**
 * dogfood pipeline-driving detector.
 *
 * Absorbed from plugins/sp/lib/dogfood-pipeline.ts (script-absorption PR-7).
 */

/**
 * Tokens whose presence makes a testee pipeline-driving. Ordered for stable
 * diagnostics. Two shapes per the contract above: complete `dev-*` / `--next`
 * tokens first, then bare nouns.
 */
const PIPELINE_TOKENS = [
    '--next',
    'dev-runall',
    'dev-wrapall',
    'dev-refineall',
    'dev-verifyall',
    'dev-run',
    'dev-wrap',
    'dev-idea',
    'refineall',
    'verifyall',
    'runall',
    'wrapall',
    'run',
    'wrap',
    'idea',
] as const;

/** Refuse message when pipeline-driving and `--max-retry` was not passed (exact string). */
export const PIPELINE_DRIVING_REFUSE_MESSAGE =
    '⚠ pipeline-driving testee detected; pass --max-retry 0 (observe-only) or --max-retry N (fix mode, tree mutation acknowledged)';

/**
 * Refuse message when the testee carries a mutating `--fix` mode (`--fix all` /
 * `--fix blockers-first`) and `--max-retry` was not passed. A mutating fix mode
 * mutates the working tree independent of pipeline-driving (task 0293 R1/R2):
 * `--max-retry 0` bounds the **driver** only — the testee's own `--fix` pass
 * still mutates the tree — so the message must not imply otherwise.
 */
export const MUTATING_FIX_REFUSE_MESSAGE =
    '⚠ mutating --fix mode detected (--fix all | --fix blockers-first); pass --max-retry 0 (observe-only for the driver; the testee still mutates the tree) or --max-retry N (fix mode, driver + testee both mutate)';

const MUTATING_TESTEE_REFUSE_MESSAGE =
    '⚠ mutating testee detected; pass --max-retry 0 (observe-only for the driver; the testee still mutates the tree) or --max-retry N (fix mode, driver + testee both mutate)';

/** Advisory when pipeline-driving + implement-heavy derived steps (exact string). */
export const IMPLEMENT_HEAVY_ADVISORY_MESSAGE =
    '⚠ implement-heavy pipeline dogfood: prefer --max-retry 0 (observe-only) or step-split; operator --max-retry N overrides';

/**
 * Refuse message when a shell/skill testee is potentially mutating but the token classifier
 * cannot certify it read-only (task 1639 R1). Unknown arbitrary shell/skill mutation is never
 * certified non-mutating by regex; the operator must pass an explicit retry policy.
 */
export const UNCLASSIFIED_MUTATION_REFUSE_MESSAGE =
    '⚠ unclassified potentially-mutating testee detected; pass --max-retry 0 (observe-only for the driver; unknown testee writes are not bounded) or --max-retry N (fix mode, driver + testee both mutate)';

/**
 * Tokens that mark a derived step as implement-heavy (mutates product/code or
 * drives a mutating pipeline leg). Deliberately excludes verify/review/unit-only
 * surfaces even when they carry `--next`.
 */
const IMPLEMENT_HEAVY_TOKENS = [
    'dev-runall',
    'dev-wrapall',
    'dev-run',
    'dev-wrap',
    'dev-idea',
    'runall',
    'wrapall',
    // bare `run` / `wrap` / `idea` — only when not clearly a non-mutating surface
    'run',
    'wrap',
    'idea',
    'implement',
] as const;

/**
 * A verify/review surface stops being non-mutating the moment it carries a
 * repair mode: `--fix all` / `--fix blockers-first` applies Edit/Write repairs
 * to the working tree (0280 dogfood, finding P2). `--fix none` stays
 * observational. Boundary-guarded so `--prefix all` / `--focus all` never match.
 * Exported so the Phase 1.0 gate and tests share one matcher (task 0293 R1/R4).
 */
export function hasMutatingFixMode(step: string): boolean {
    return /(?<![\w-])--fix[=\s]+(all|blockers-first)(?![\w-])/i.test(step);
}

/**
 * Match a token at a word boundary. A "word boundary" here is the position
 * between a non-`[\w-]` char (or string start) and the token, and between the
 * token and a non-`[\w-]` char (or string end). Treating `-` as a word char
 * is what makes `--next` reject `--next-gen` and `dev-run` reject `dev-runner`.
 */
function tokenMatches(testee: string, token: string): boolean {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // (?<![\w-]) — not preceded by a word char or hyphen.
    // (?![\w-])  — not followed by a word char or hyphen.
    const re = new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, 'i');
    return re.test(testee);
}

/** Match both plugin slash commands and installed sp-dev-* skill aliases. */
function matchesCommand(testee: string, command: string): boolean {
    return tokenMatches(testee, command) || tokenMatches(testee, `sp-${command}`);
}

function hasMutatingTestee(testee: string): boolean {
    if (hasMutatingFixMode(testee)) return true;
    if (matchesCommand(testee, 'dev-fixall') || matchesCommand(testee, 'dev-fixgha')) return true;
    // Task 1639 R1: confirmed residual mutation modes (baseline 1638). Standalone commands
    // whose whole contract mutates code/test/corpus surfaces.
    for (const command of STANDALONE_MUTATING_COMMANDS) {
        if (matchesCommand(testee, command)) return true;
    }
    // Commands that only mutate under an explicit mode flag; the bare invocation stays read-only.
    for (const rule of CONDITIONAL_MUTATING_COMMANDS) {
        if (matchesCommand(testee, rule.command) && rule.tokens.some((token) => tokenMatches(testee, token))) {
            return true;
        }
    }
    const sessionReview = matchesCommand(testee, 'dev-review-session');
    if (sessionReview && /(?<![\w-])--fix[=\s]+auto(?![\w-])/i.test(testee)) return true;
    if (sessionReview && /(?<![\w-])--fix[=\s]+none(?![\w-])/i.test(testee)) return false;
    return (sessionReview || matchesCommand(testee, 'dev-review')) && tokenMatches(testee, '--triage');
}

/** Standalone commands whose whole contract mutates code/test/corpus surfaces (1639 R1). */
const STANDALONE_MUTATING_COMMANDS = ['dev-unit', 'dev-debug', 'dev-simplify', 'dev-gtd'] as const;

/** Commands read-only by default that mutate only under one of the listed mode tokens. */
const CONDITIONAL_MUTATING_COMMANDS: readonly { command: string; tokens: readonly string[] }[] = [
    { command: 'dev-feature-change', tokens: ['--apply'] },
    { command: 'dev-gitmsg', tokens: ['--commit', '--squash'] },
    { command: 'dev-pr-review', tokens: ['fix'] },
];

/**
 * Installed `sp-*` aliases / batch-scope forms match the same pipeline tokens. The token array
 * itself stays frozen (1655 R2 baseline); alias matching is an extra matcher, not a new token.
 */
const BARE_BATCH_TOKENS = ['runall', 'wrapall', 'refineall', 'verifyall'] as const;
function pipelineTokenMatches(step: string, token: string): boolean {
    if (tokenMatches(step, token)) return true;
    if (token.startsWith('dev-')) return tokenMatches(step, `sp-${token}`);
    if ((BARE_BATCH_TOKENS as readonly string[]).includes(token)) return tokenMatches(step, `sp-dev-${token}`);
    return false;
}

/** Generic interpreters/shells that may mutate the tree but are not classified by token. */
const GENERIC_SHELL_EXECUTORS = new Set([
    'sh',
    'bash',
    'zsh',
    'bun',
    'bunx',
    'npx',
    'node',
    'deno',
    'python',
    'python3',
    'ruby',
    'perl',
    'make',
    'git',
    'curl',
    'wget',
    'gh',
    'docker',
    'kubectl',
    'npm',
    'pnpm',
    'yarn',
]);
const READ_ONLY_MARKERS = ['--help', '-h', '--version', '--dry-run'] as const;

/**
 * True when the testee is an arbitrary shell/skill invocation whose mutation potential the token
 * classifier cannot certify read-only. A regex cannot prove an unknown shell read-only (1639 R1),
 * so it requires the operator's explicit retry policy instead of a blanket bypass.
 */
export function isUnclassifiedMutation(testee: string): boolean {
    if (typeof testee !== 'string') return false;
    const trimmed = testee.trim();
    if (trimmed.length === 0) return false;
    if (detectPipelineDriving(trimmed) || hasMutatingTestee(trimmed)) return false;
    const shellShape = /[;&|`><]|\$\(/.test(trimmed) || /^(?:\.{1,2}\/|\/)[\w.@:+-]+\//.test(trimmed);
    const first = trimmed.split(/\s+/)[0]?.toLowerCase() ?? '';
    if (!shellShape && !GENERIC_SHELL_EXECUTORS.has(first)) return false;
    if (READ_ONLY_MARKERS.some((marker) => tokenMatches(trimmed, marker))) return false;
    return true;
}

/** `--all` on a base dev command is the batch scope the former `*all` commands carried (task 1390). */
const BATCH_SCOPE_BASES = ['run', 'wrap', 'refine', 'verify'] as const;

/**
 * The base dev command this step scopes to a batch with `--all`, or null.
 *
 * `--all` is deliberately not a standalone token: `spur task list --all` and
 * `rg --all` must stay non-pipeline-driving. The token is part of the *combination* —
 * exactly the shape the retired `dev-<base>all` commands had (task 1390 R4).
 */
function batchScopeBase(step: string): (typeof BATCH_SCOPE_BASES)[number] | null {
    if (!tokenMatches(step, '--all')) return null;
    for (const base of BATCH_SCOPE_BASES) {
        if (tokenMatches(step, `dev-${base}`) || tokenMatches(step, `sp-dev-${base}`)) return base;
    }
    return null;
}

/**
 * Returns whether the testee string is pipeline-driving (contains any of the
 * pipeline-driving tokens as a distinct hyphen-word). Machine-checked
 * counterpart of the prose list in SKILL.md §Pipeline-driving detection and
 * dev-dogfood.md.
 */
export function detectPipelineDriving(testee: string): boolean {
    if (typeof testee !== 'string' || testee.length === 0) {
        return false;
    }
    // A batch scope classifies exactly as the `dev-<base>all` token it replaced.
    if (batchScopeBase(testee) !== null) return true;
    return PIPELINE_TOKENS.some((token) => pipelineTokenMatches(testee, token));
}

/**
 * True when a single step label (or the whole testee) is implement-heavy —
 * it chains into real implementation / wrap / idea work, not verify-only.
 *
 * Non-mutating surfaces (`dev-verify`, `dev-review`, `dev-unit`, plain
 * `dev-refine` without a further run) are never implement-heavy even if
 * pipeline-driving via `--next` — UNLESS they carry a mutating repair mode
 * (`--fix all` / `--fix blockers-first`), which turns the verify/review leg
 * into a tree-mutating fix pass (0280 dogfood, finding P2).
 */
export function isImplementHeavyStep(step: string): boolean {
    if (typeof step !== 'string' || step.length === 0) return false;
    // `--all` on run/wrap is exactly as heavy as the `runall`/`wrapall` token was (task 1390 R4).
    const batch = batchScopeBase(step);
    if (batch === 'run' || batch === 'wrap') return true;
    // Explicit non-mutating surfaces win unless a mutating token co-occurs.
    const nonMutatingOnly =
        tokenMatches(step, 'dev-verify') || tokenMatches(step, 'dev-review') || tokenMatches(step, 'dev-unit');
    const hasMutating = IMPLEMENT_HEAVY_TOKENS.some((token) => tokenMatches(step, token)) || hasMutatingTestee(step);
    if (nonMutatingOnly && !hasMutating) return false;
    // refine alone is planning, not implement-heavy; refine+run/--next chain is.
    if (tokenMatches(step, 'dev-refine') && !hasMutating && !tokenMatches(step, '--next')) {
        return false;
    }
    if (tokenMatches(step, 'dev-refine') && tokenMatches(step, '--next')) {
        // refine --next chains into run → implement-heavy
        return true;
    }
    return hasMutating;
}

/**
 * True when the testee is implement-heavy: it carries a pipeline-driving token,
 * a mutating `--fix` mode, OR at least one derived step (or the testee itself
 * when no steps given) is implement-heavy. Used for the W8 Phase 1 advisory
 * after step derivation.
 *
 * Task 0293 R3: a mutating `--fix` mode alone is implement-heavy even with no
 * pipeline token — the verify/review leg itself becomes a tree-mutating fix
 * pass.
 */
export function detectImplementHeavy(testee: string, derivedSteps: string[] = []): boolean {
    if (isImplementHeavyStep(testee)) return true;
    if (!detectPipelineDriving(testee)) return false;
    return derivedSteps.some((step) => isImplementHeavyStep(step));
}

/** Outcome of the dogfood pipeline gate: the detected signals and the proceed/refuse verdict. */
export interface GateResult {
    pipelineDriving: boolean;
    mutatingFix: boolean;
    unclassifiedMutation: boolean;
    maxRetryPresent: boolean;
    implementHeavy: boolean;
    refuse: boolean;
    advisory: boolean;
    message: string | null;
    exitCode: 0 | 1 | 2;
}

/**
 * Phase 1.0 + W8 gate decision. Pure — no I/O. The CLI wrapper prints and exits.
 *
 * Refuse condition (task 0293 R1) is the union of two **independent** mutation
 * sources, each gated on `!maxRetryPresent`:
 *
 *   1. pipeline-driving testee (`--next`, `dev-run`, …) — refuses because the
 *      testee chains lifecycle legs whose cumulative blast radius the driver
 *      cannot pre-attribute.
 *   2. mutating testee (repair flag, review triage, or standalone repair command) — refuses
 *      because the testee itself applies repairs even with no
 *      pipeline token. `--max-retry 0` bounds the **driver** only; the testee
 *      still mutates (honesty note in the refusal messages).
 *
 * Pipeline-driving is reported first when both co-occur (its refuse message is
 * the superset — chain + tree mutation).
 */
export function evaluateDogfoodGate(
    testee: string,
    options: { maxRetryPresent?: boolean; steps?: string[] } = {},
): GateResult {
    const maxRetryPresent = options.maxRetryPresent === true;
    const steps = options.steps ?? [];
    const pipelineDriving = detectPipelineDriving(testee);
    const mutatingFix = hasMutatingTestee(testee);
    const unclassifiedMutation = isUnclassifiedMutation(testee);
    const implementHeavy = detectImplementHeavy(testee, steps);

    if (pipelineDriving && !maxRetryPresent) {
        return {
            pipelineDriving,
            mutatingFix,
            unclassifiedMutation,
            maxRetryPresent,
            implementHeavy,
            refuse: true,
            advisory: false,
            message: PIPELINE_DRIVING_REFUSE_MESSAGE,
            exitCode: 2,
        };
    }

    if (mutatingFix && !maxRetryPresent) {
        return {
            pipelineDriving,
            mutatingFix,
            unclassifiedMutation,
            maxRetryPresent,
            implementHeavy,
            refuse: true,
            advisory: false,
            message: hasMutatingFixMode(testee) ? MUTATING_FIX_REFUSE_MESSAGE : MUTATING_TESTEE_REFUSE_MESSAGE,
            exitCode: 2,
        };
    }

    if (unclassifiedMutation && !maxRetryPresent) {
        return {
            pipelineDriving,
            mutatingFix,
            unclassifiedMutation,
            maxRetryPresent,
            implementHeavy,
            refuse: true,
            advisory: false,
            message: UNCLASSIFIED_MUTATION_REFUSE_MESSAGE,
            exitCode: 2,
        };
    }

    if (implementHeavy) {
        return {
            pipelineDriving,
            mutatingFix,
            unclassifiedMutation,
            maxRetryPresent,
            implementHeavy,
            refuse: false,
            advisory: true,
            message: IMPLEMENT_HEAVY_ADVISORY_MESSAGE,
            exitCode: 0,
        };
    }

    return {
        pipelineDriving,
        mutatingFix,
        unclassifiedMutation,
        maxRetryPresent,
        implementHeavy,
        refuse: false,
        advisory: false,
        message: null,
        exitCode: 0,
    };
}

export { PIPELINE_TOKENS };
