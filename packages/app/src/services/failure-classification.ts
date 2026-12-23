import type { ObjectiveEscalationSignal } from '@gobing-ai/spur-domain';
import type { AgentRunResult } from '@gobing-ai/ts-ai-runner';
import { redactAndBound } from '../observability/agent-execution';

/** Provider-specific evidence that maps a failed dispatch to an objective escalation signal. */
export interface FailureRule {
    /**
     * Which vendor's vocabulary this rule transcribes. Registry metadata for the reader,
     * deliberately NOT a filter (0687): the exhaustion vocabulary is genuinely
     * cross-vendor — `pi` alone fronts a dozen providers, and "rate limit exceeded" or
     * "out of tokens" means the same thing whoever emitted it. Precision comes from the
     * patterns being narrow, not from guessing the dispatch's provider.
     */
    provider: string;
    signal: ObjectiveEscalationSignal;
    statusCodes?: number[];
    patterns: RegExp[];
}

/**
 * Provider entitlement lapse (1418): the account's plan is not valid, so EVERY dispatch against
 * the executor fast-fails with a 4xx that no status rule can read — the refusal arrives as a bare
 * `400 {"error":…` prefix, and the 2026-11-20 history-daily-report run died on it in 11.6s because
 * neither the classifier nor the breaker recognised it. Two patterns, both required: the vendor
 * error code AND the lapse prose, so a bare HTTP 400 or an incidental "subscription" mention stays
 * unmatched (0407 precision bias).
 */
const ENTITLEMENT_LAPSE_PATTERNS: readonly RegExp[] = [
    /\bInvalidSubscription\b/,
    /(?:does not have a valid [^.\n]{0,40}subscription|subscription has expired)/i,
];

/**
 * Configured model the vendor CLI no longer accepts: every dispatch into the executor fails until
 * the operator edits its config, so the ladder must move on. Both patterns are required, so prose
 * that merely mentions a model selection stays unmatched.
 */
const INVALID_MODEL_PATTERNS: readonly RegExp[] = [/\binvalid model selection\b/i, /\bnot recognized\b/i];

/**
 * Provider failure vocabulary. Status codes are matched only when presented as
 * an HTTP/status value; patterns are intentionally narrow to preserve the 0407
 * precision bias. A provider with status-only evidence keeps an empty pattern
 * list, which never matches by itself.
 */
export const FAILURE_RULES: FailureRule[] = [
    {
        provider: 'anthropic',
        signal: 'resource-exhaustion',
        statusCodes: [529],
        patterns: [
            /(?:claude usage limit|you['’]ve hit your weekly limit|5[- ]hour limit|rate[_ -]?limit[_ -]?error)/i,
        ],
    },
    {
        provider: 'grok',
        signal: 'resource-exhaustion',
        statusCodes: [402],
        patterns: [/(?:grok.*(?:usage|balance).*exhausted|payment required.*grok|balance exhausted)/i],
    },
    {
        provider: 'openai',
        signal: 'resource-exhaustion',
        statusCodes: [429],
        patterns: [
            /(?:rate[_ -]?limit(?:[_ -]?(?:exceeded|error))?|too many requests|insufficient[_ -]?(?:credits?|quota|funds)|exceeded your current quota)/i,
        ],
    },
    {
        // 1260 R1: a provider SESSION/allowance refusal is resource exhaustion. Deliberately a
        // two-part match (the refusal phrase AND its reset/allowance wording) so a quoted
        // identifier or an incidental mention in unrelated failure output does not trigger a
        // replacement ladder. These are fallback dispatch signals, not the upstream confirmed-quota
        // event classifier — nothing here disables an executor.
        provider: 'openai',
        signal: 'resource-exhaustion',
        patterns: [/(?:hit (?:your|the) session limit|AccountQuotaExceeded)/i, /(?:\bresets?\b|allowance)/i],
    },
    {
        // 1260 R1: an OAuth refresh failure is auth evidence ONLY together with the grant error;
        // a bare `invalid_grant` identifier elsewhere in the output must not escalate.
        provider: 'openai',
        signal: 'auth',
        statusCodes: [401],
        patterns: [/oauth refresh failed/i, /invalid_grant/i],
    },
    {
        provider: 'volc',
        signal: 'auth',
        statusCodes: [401],
        patterns: [
            /(?:api key not found for provider ['"]?volc|volc.*(?:api key|authentication).*(?:missing|invalid))/i,
        ],
    },
    {
        // 1418: a lapsed plan is availability, not auth — `resource-exhaustion` is the only
        // availability signal in the objective vocabulary and it walks the ladder without the
        // per-policy fallback bound. No `statusCodes`: the body's `400` prefix never reaches the
        // status extractor, so a code list here would be dead weight that also risks matching an
        // unrelated 400.
        provider: 'volc',
        signal: 'resource-exhaustion',
        patterns: [...ENTITLEMENT_LAPSE_PATTERNS],
    },
    {
        // Same reasoning as the lapsed plan above: the executor is unusable, not the task.
        provider: 'antigravity',
        signal: 'resource-exhaustion',
        patterns: [...INVALID_MODEL_PATTERNS],
    },
    {
        provider: 'zai',
        signal: 'auth',
        statusCodes: [403],
        patterns: [
            /(?:api key not found for provider ['"]?zai|(?:zai|glm).*(?:api key|authentication).*(?:missing|invalid))/i,
        ],
    },
    {
        provider: 'ollama',
        signal: 'resource-exhaustion',
        // 0687: `context[_ -]?(?:length|window)` also matched the camelCase identifier
        // `contextWindow`, which appears in any bundled-JS crash dump — a separator is now
        // required so only the prose form matches, never a code symbol.
        patterns: [/(?:out of tokens?|token[_ -]?(?:limit|budget)|context[_ -](?:length|window)|maximum context)/i],
    },
    {
        provider: 'gemini',
        signal: 'resource-exhaustion',
        // 0687: a bare `quota` matched any incidental mention (a path, a field name, a
        // log line about a quota directory). It now needs an exhaustion verb beside it.
        patterns: [
            /(?:usage[_ -]?limit|quota (?:exceeded|exhausted|reached)|exceeded[^.\n]{0,40}quota|overloaded|resource exhausted)/i,
        ],
    },
];

/**
 * OS-level permission denials (task 0687 R9). A sandbox or filesystem refusal is not a
 * provider condition: escalating to a costlier tier cannot grant a permission, it only
 * burns budget and buries the cause. These are checked BEFORE the provider rules so a
 * crash dump carried alongside the denial cannot be pattern-matched into a quota signal.
 */
const PERMISSION_PATTERNS: readonly RegExp[] = [
    /\bEPERM\b/,
    /\bEACCES\b/,
    /operation not permitted/i,
    /permission denied/i,
    /FS_PERMISSION_DENIED/i,
];

const HTTP_STATUS_PATTERN = /(?:\bstatus|\bhttp(?:\/\d(?:\.\d)?)?|\bapi error)\s*(?:code\s*)?[:(=-]?\s*(\d{3})\b/gi;

function extractStatusCodes(text: string): Set<number> {
    const codes = new Set<number>();
    for (const match of text.matchAll(HTTP_STATUS_PATTERN)) {
        const code = Number(match[1]);
        if (Number.isInteger(code)) codes.add(code);
    }
    return codes;
}

/**
 * The permission-denial evidence in a dispatch's output, or `undefined` (0687 R9).
 *
 * Returned as the matching line so a caller can surface the real cause verbatim instead of
 * a bare exit code.
 */
export function permissionFailureEvidence(text: string): string | undefined {
    if (!PERMISSION_PATTERNS.some((pattern) => pattern.test(text))) return undefined;
    const line = text
        .split('\n')
        .map((candidate) => candidate.trim())
        .find((candidate) => PERMISSION_PATTERNS.some((pattern) => pattern.test(candidate)));
    return line !== undefined && line !== '' ? line : undefined;
}

/**
 * The evidence tail a catalog rescue may send to a maker (task 1264 R2): redact the FULL text with
 * the configured secrets, then keep the last `maxChars` characters.
 *
 * The order is load-bearing. `redactAndBound` keeps the head, so tailing first could cut a secret
 * at the boundary and hand the maker its unmatched fragment — a leak the redactor never sees.
 */
export function rescueEvidenceTail(text: string, secrets: readonly string[], maxChars = 4096): string {
    return redactAndBound(text, secrets, Number.MAX_SAFE_INTEGER).slice(-maxChars);
}

/** Classifies objective failure evidence from a completed agent dispatch. */
export function classifyDispatch(
    result: Pick<AgentRunResult, 'exitCode' | 'stdout' | 'stderr' | 'signal'>,
): ObjectiveEscalationSignal | undefined {
    if (result.signal !== undefined) return 'timeout';
    if (result.exitCode === 0) return undefined;

    const text = `${result.stderr ?? ''} ${result.stdout ?? ''}`;
    // 0687 R9: a permission denial is terminal for this executor AND every costlier one —
    // no escalation signal, so the ladder stops and the real error stands.
    if (permissionFailureEvidence(text) !== undefined) return undefined;

    const statusCodes = extractStatusCodes(text);

    for (const rule of FAILURE_RULES) {
        const statusMatch = rule.statusCodes?.some((code) => statusCodes.has(code)) ?? false;
        const patternMatch = rule.patterns.length > 0 && rule.patterns.every((pattern) => pattern.test(text));
        if (statusMatch || patternMatch) return rule.signal;
    }

    return undefined;
}

/**
 * Immediate executor-unavailability evidence (1323 R1): the executor cannot
 * dispatch at all right now — the KK-measured "instant exitCode 2 / no usage"
 * shape. In the runner's exit-code contract a completed dispatch can only end
 * 2 when the shim/dispatch layer failed before any agent work (agent failures
 * are 3), so exit 2 IS dispatch-level unavailability. A terminal `unavailable`
 * signal is the same condition named structurally.
 */
export function executorUnavailabilityEvidence(
    result: Pick<AgentRunResult, 'exitCode' | 'signal' | 'stdout' | 'stderr'>,
): string | undefined {
    if (result.exitCode === 2) return `dispatch-level exit 2 (executor unusable for this run)`;
    if (result.signal === 'unavailable') return `terminal signal ${result.signal}`;
    // 1418: a lapsed provider plan refuses every dispatch, so no retry into the same executor can
    // succeed. Content-based, never timing-based: a slow provider returning the same body must trip
    // the run-scoped breaker exactly like a fast one (the 2026-11-20 dispatch took 11.6s to say it).
    if (typeof result.exitCode === 'number' && result.exitCode !== 0) {
        const text = `${result.stderr ?? ''} ${result.stdout ?? ''}`;
        if (ENTITLEMENT_LAPSE_PATTERNS.every((pattern) => pattern.test(text))) {
            return 'provider entitlement lapsed (InvalidSubscription)';
        }
        if (INVALID_MODEL_PATTERNS.every((pattern) => pattern.test(text))) {
            return 'configured model not recognized by the executor';
        }
    }
    return undefined;
}
