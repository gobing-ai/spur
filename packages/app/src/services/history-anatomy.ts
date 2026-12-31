/**
 * History-anatomy cache core — deterministic cache helper for the daily/ad-hoc history-anatomy
 * report (feature I8, HA-S1 0659 / ADR-079; task 1005 R2).
 *
 * ADR-079 makes cache validity a *derived* fact, not a stored claim: a cached report is reusable
 * only for its model-authored half, and only when a freshly derived semantic digest of the analyze
 * artifact plus the contract/skill/workflow/helper logic digests all match what the cache
 * recorded. This module performs deterministic file, hash, and schema work only — no finding,
 * remediation, severity, or ranking logic (that is judgment, owned by the sp:history-anatomy
 * skill): provenance parsing, the invalidation matrix, the report structure gate, atomic publish,
 * path resolution, and the porcelain fingerprint helpers.
 *
 * Moved from `plugins/sp/scripts/history-anatomy-cache.ts` (task 1005 R2, ADR-130 lib rule): every
 * exported function except argv parsing/dispatch, plus the frozen REPORT_SECTIONS /
 * FINDING_FIELDS contract consts (pinned by plugins/sp/tests/skill-structure.test.ts against this
 * module now). The op glue is `./history-anatomy-cli.ts` behind the `spur history anatomy-<op>` verbs
 * (script-absorption PR-6 retired the plugin script and its generated bundle).
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWriteFileSync, cacheHitRatio, type TokenTotals } from '@gobing-ai/spur-domain';
// Leaf import, not the @gobing-ai/spur-domain barrel: this module is bundled standalone for
// plugins/sp (task 1005), and the barrel would drag the whole domain graph into the generated lib.
import { semanticArtifactDigest } from '@gobing-ai/spur-domain/artifact-digest';
import { parsePorcelainV1 } from './git-context';
/** The frozen cache identity vocabulary (0658/0660): what the cached report was generated from. */
export interface CacheIdentity {
    contractVersion: string;
    mode: 'daily' | 'ad-hoc';
    date: string; // YYYY-MM-DD, local calendar day
    timezone: string; // IANA zone id
    bounds: { since: string; until: string }; // normalized, inclusive, RFC3339
    sources: string[];
}

/** One successful `agent.run` action, as the run trace records it (task 1326 R6). */
export interface DispatchProvenance {
    node: string;
    actionId: string;
    /** Canonical agent that ran the action (`grok`, `pi`, …). */
    agent: string;
    /** Configured executor profile, or a stated absence reason — never the `auto` selector. */
    executor: string;
    model: string;
    timeoutMs: number | 'unbounded';
    /**
     * 1420 R2: `a→b, b→c` when this dispatch failed over before answering, derived from the run's
     * ladder escalation decisions. Absent (never an empty string) when the first rung answered.
     */
    failover?: string;
}

/** Full provenance for a history-anatomy report: identity, digests, coverage, and disposition. */
export interface CacheProvenance {
    identity: CacheIdentity;
    windowState: 'provisional' | 'closed';
    generatedAt: string;
    validatedAt: string;
    artifactDigest: string;
    baselineArtifactDigest: string | null;
    contractDigest: string;
    skillDigest: string;
    workflowDigest: string;
    /** Digest of the executing helper twin itself (0771): a changed deterministic half invalidates. */
    helperDigest: string;
    coverage: Array<{ source: string; status: string; lastImportedAt: string | null }>;
    // 0660 R7 audit fields. Recorded in the published frontmatter for provenance; deliberately
    // NOT part of the invalidation matrix — a changed run id or executor is not stale evidence.
    runId?: string;
    currentArtifactPath?: string;
    baselineArtifactPath?: string | null;
    spurVersion?: string;
    schemaVersion?: number;
    executor?: string;
    model?: string;
    /** 1326 R6: executor profile of the final PASS validation invocation (agent is separate). */
    executorProfile?: string;
    /** 1326 R6: every successful `agent.run` action, from the run's own receipts. */
    dispatches?: DispatchProvenance[];
    cacheDisposition?: CacheDisposition;
}

/** How the cache verdict resolved for this run. */
export type CacheDisposition = 'hit' | 'miss' | 'forced-recompute';

/** The reuse verdict plus the invalidation-matrix rows that fired (empty reasons = hit). */
export interface CacheDecision {
    disposition: CacheDisposition;
    reasons: string[];
}

// Frozen vocabulary from 0658's references/report-contract.md, kept local (not imported from
// `packages/`, not re-read from the skill) so this deterministic script is self-contained.
/** Required report body sections in order; the structure gate checks these verbatim. */
export const REPORT_SECTIONS = [
    'Scope and provenance',
    'Executive summary',
    'Baseline comparison',
    'Findings',
    'Recurrence ledger',
    'Telemetry gaps',
    'Remediation options',
    'Performance analysis',
    'Workflow and process improvements',
    // 0680 R5: standing report-only advisory slot (repeated tool-and-argument
    // signatures propose no automatic interruption).
    'Report-only advisories',
    'Positive patterns',
    'Evidence ledger',
];

/** Ranked finding fields that carry per-key mention counts into the report. */
export const FINDING_FIELDS = [
    'key',
    'category',
    'impact',
    'trend',
    'observation',
    'inference',
    'contradictions',
    'evidenceAnchor',
    // 0680 R1-R3: triage fields — the gate fails a finding missing any of them.
    'severity',
    'reproCommand',
    'ownerSurface',
];

// ── 1. Semantic artifact digest ────────────────────────────────────────────────────────────

/** JSON-compatible value — the domain type for canonicalized artifact material and YAML scalars. */
type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue };

export { semanticArtifactDigest };

// ── 2. Provenance parsing ───────────────────────────────────────────────────────────────────

function parseScalar(raw: string): JsonValue {
    const t = raw.trim();
    if (t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).replaceAll('\\"', '"');
    if (t === 'null') return null;
    return t;
}

/** Minimal YAML block parser for the deterministic cache frontmatter (nested blocks + list items). */
function parseBlock(text: string): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? '';
        if (/^\s*$/.test(line) || /^\s*#/.test(line) || /^-\s+/.test(line.trim())) continue;
        const indent = line.search(/\S/);
        const eq = line.indexOf(':');
        if (eq === -1) continue;
        const key = line.slice(0, eq).trim();
        const val = parseScalar(line.slice(eq + 1).trim());
        let consumed = 0;
        // Peek ahead: list item(s) under this key → capture as an array.
        const next = lines[i + 1];
        if ((val === '' || val === undefined) && /^\s*-\s+/.test(next ?? '')) {
            const items: Record<string, unknown>[] = [];
            let j = i + 1;
            while (j < lines.length && /^\s*-\s+/.test(lines[j] ?? '')) {
                const entry: Record<string, unknown> = {};
                for (const part of (lines[j] ?? '').trim().replace(/^-\s+/, '').split(',')) {
                    const e = part.indexOf(':');
                    if (e === -1) continue;
                    entry[part.slice(0, e).trim()] = parseScalar(part.slice(e + 1).trim());
                }
                items.push(entry);
                j++;
            }
            obj[key] = items;
            consumed = j - i - 1;
        } else if (val === '' || val === undefined) {
            // Nested block: capture indented lines into a recursive parse.
            const block: string[] = [];
            let j = i + 1;
            while (j < lines.length) {
                const nl = lines[j] ?? '';
                if (nl.trim() === '') {
                    block.push('');
                    j++;
                    continue;
                }
                const nind = nl.search(/\S/);
                if (nind <= indent) break;
                block.push(nl);
                j++;
            }
            obj[key] = parseBlock(block.join('\n'));
            consumed = j - i - 1;
        } else {
            obj[key] = val;
        }
        i += consumed;
    }
    return obj;
}

/** A source list entry is either a bare scalar or a `- source: <name>` row. */
function readSourceName(s: unknown): string {
    if (s !== null && typeof s === 'object') return String((s as { source?: unknown }).source ?? '');
    return String(s);
}

const DISPOSITIONS: CacheDisposition[] = ['hit', 'miss', 'forced-recompute'];

/** Absent stays absent — an empty string would render as a real value in the republished block. */
function optionalString(v: unknown): string | undefined {
    return v == null || v === '' ? undefined : String(v);
}

/**
 * Parse the YAML frontmatter of a published report into CacheProvenance. Returns `null` on
 * absent, truncated, or unparsable frontmatter — never throws.
 */
export function parseProvenance(reportMarkdown: string): CacheProvenance | null {
    const match = reportMarkdown.match(/^---\n([\s\S]*?)\n---/);
    if (match === null) return null;
    try {
        const obj = parseBlock(match[1] ?? '');
        const identity = obj.identity as Partial<CacheIdentity> | undefined;
        // An empty-coverage report renders a bare `coverage:` line, which parseBlock reads as an
        // empty object; treat that explicitly empty list as `[]` so a zero-source window still
        // round-trips (improvement-review needs validatedAt + runId from this parse).
        const rawCoverage = obj.coverage as Array<Record<string, unknown>> | Record<string, unknown> | undefined;
        const coverage = Array.isArray(rawCoverage)
            ? rawCoverage
            : rawCoverage !== null && typeof rawCoverage === 'object' && Object.keys(rawCoverage).length === 0
              ? []
              : undefined;
        if (identity === undefined || coverage === undefined) return null;
        const bounds = identity.bounds as { since?: string; until?: string } | undefined;
        if (bounds === undefined || typeof bounds.since !== 'string' || typeof bounds.until !== 'string') {
            return null;
        }
        return {
            identity: {
                contractVersion: String(identity.contractVersion ?? ''),
                mode: identity.mode === 'ad-hoc' ? 'ad-hoc' : 'daily',
                date: String(identity.date ?? ''),
                timezone: String(identity.timezone ?? ''),
                bounds: { since: bounds.since, until: bounds.until },
                // Rendered as `- source: <name>` list items (the coverage-row style parseBlock
                // understands); tolerate a bare scalar list too.
                sources: Array.isArray(identity.sources) ? (identity.sources as unknown[]).map(readSourceName) : [],
            },
            windowState: obj.windowState === 'closed' ? 'closed' : 'provisional',
            generatedAt: String(obj.generatedAt ?? ''),
            validatedAt: String(obj.validatedAt ?? ''),
            artifactDigest: String(obj.artifactDigest ?? ''),
            baselineArtifactDigest: obj.baselineArtifactDigest == null ? null : String(obj.baselineArtifactDigest),
            contractDigest: String(obj.contractDigest ?? ''),
            skillDigest: String(obj.skillDigest ?? ''),
            workflowDigest: String(obj.workflowDigest ?? ''),
            helperDigest: String(obj.helperDigest ?? ''),
            coverage: coverage.map((c) => ({
                source: String(c.source ?? ''),
                status: String(c.status ?? ''),
                lastImportedAt: c.lastImportedAt == null ? null : String(c.lastImportedAt),
            })),
            // 0660 R7 audit fields must round-trip: the cache-hit path rebuilds the frontmatter
            // from this object, so anything not read back here would be silently dropped on
            // republish and the published report would stop carrying the full block.
            runId: optionalString(obj.runId),
            currentArtifactPath: optionalString(obj.currentArtifactPath),
            baselineArtifactPath: obj.baselineArtifactPath == null ? null : String(obj.baselineArtifactPath),
            spurVersion: optionalString(obj.spurVersion),
            schemaVersion: obj.schemaVersion == null ? undefined : Number(obj.schemaVersion),
            executor: optionalString(obj.executor),
            model: optionalString(obj.model),
            executorProfile: optionalString(obj.executorProfile),
            dispatches: Array.isArray(obj.dispatches)
                ? (obj.dispatches as Array<Record<string, unknown>>).map((d) => ({
                      node: String(d.node ?? ''),
                      actionId: String(d.actionId ?? ''),
                      agent: String(d.agent ?? ''),
                      executor: String(d.executor ?? ''),
                      model: String(d.model ?? ''),
                      // Render/parse symmetry: the literal survives as a string, a budget as a number.
                      timeoutMs: d.timeoutMs === 'unbounded' ? ('unbounded' as const) : Number(d.timeoutMs ?? 0),
                      // 1420 R2: absent key ≠ empty string — an escalation that never happened stays
                      // absent across the cache-hit republish.
                      ...(typeof d.failover === 'string' && d.failover !== '' ? { failover: d.failover } : {}),
                  }))
                : undefined,
            cacheDisposition: DISPOSITIONS.includes(obj.cacheDisposition as CacheDisposition)
                ? (obj.cacheDisposition as CacheDisposition)
                : undefined,
        };
    } catch {
        return null;
    }
}

// ── 3. Invalidation matrix ──────────────────────────────────────────────────────────────────

/**
 * Decide cache reuse. Returns `hit` only when every invalidation-matrix row passes; each failing
 * row appends a human-readable reason. `forced-recompute` (from `--recompute`) is a disposition.
 */
export function decideCache(
    cached: CacheProvenance | null,
    current: CacheProvenance,
    opts: { recompute: boolean; dayClosed: boolean },
): CacheDecision {
    if (opts.recompute) return { disposition: 'forced-recompute', reasons: ['recompute'] };
    if (cached === null) return { disposition: 'miss', reasons: ['no-cache'] };

    const reasons: string[] = [];
    const id = cached.identity;
    const cur = current.identity;

    // Identity tuple equality.
    if (id.contractVersion !== cur.contractVersion) reasons.push('identity:contractVersion');
    if (id.mode !== cur.mode) reasons.push('identity:mode');
    if (id.date !== cur.date) reasons.push('identity:date');
    if (id.timezone !== cur.timezone) reasons.push('identity:timezone');
    if (id.bounds.since !== cur.bounds.since || id.bounds.until !== cur.bounds.until) reasons.push('identity:bounds');
    if ([...id.sources].sort().join('\0') !== [...cur.sources].sort().join('\0')) reasons.push('identity:sources');

    // Semantic artifact digest.
    if (cached.artifactDigest !== current.artifactDigest) reasons.push('data-changed');

    // Logic digests.
    if (cached.contractDigest !== current.contractDigest) reasons.push('logic-changed:contract');
    if (cached.skillDigest !== current.skillDigest) reasons.push('logic-changed:skill');
    if (cached.workflowDigest !== current.workflowDigest) reasons.push('logic-changed:workflow');
    if (cached.helperDigest !== current.helperDigest) reasons.push('logic-changed:helper');

    // Coverage cannot degrade: the cache must not claim broader coverage than the current
    // analyze covers. If the cached report covered a source the current analyze no longer does,
    // the cache is stale.
    const currentSources = new Set(current.coverage.map((c) => c.source));
    if (cached.coverage.some((c) => !currentSources.has(c.source))) reasons.push('coverage-degraded');

    // Window-state transition: a provisional cache read once the day has closed is invalid.
    if (cached.windowState === 'provisional' && opts.dayClosed) reasons.push('window-closed');

    return { disposition: reasons.length === 0 ? 'hit' : 'miss', reasons };
}

// ── 4. Structure gate ─────────────────────────────────────────────────────────────────────────

/**
 * 1326 R7: a field that makes a comparison/delta/ratio claim must carry its arithmetic. Detection
 * is deterministic (a closed vocabulary of comparative signals plus `%`), so an implementer never
 * chooses their own heuristic: a bare artifact field name like `totals.inputTokens` is NOT a
 * derived claim, while "larger", "gap", "share", "%" are.
 */
const DERIVED_SIGNAL =
    /%|\b(larger|smaller|higher|lower|more than|less than|above|below|exceeds|dominates|gap|delta|difference|sum|sums|sum of|share|ratio|mean|average)\b/i;

const NUM = '-?\\d+(?:\\.\\d+)?';

/**
 * Evaluate one `calc:` assertion against the frozen grammar. Returns `undefined` for a grammar
 * failure (reported separately) and `true`/`false` for a checkable relation. Integer relations are
 * exact; a division that yields a non-integer uses a relative tolerance of 1e-4.
 */
export function evaluateCalcAssertion(expr: string): boolean | undefined {
    const text = expr
        .trim()
        .replace(/^`?calc`?\s*:\s*/i, '')
        .trim();
    const cmp = text.match(new RegExp(`^(${NUM})\\s*(<=|>=|<|>)\\s*(${NUM})$`));
    if (cmp !== null) {
        const left = Number(cmp[1]);
        const right = Number(cmp[3]);
        switch (cmp[2]) {
            case '<':
                return left < right;
            case '<=':
                return left <= right;
            case '>':
                return left > right;
            default:
                return left >= right;
        }
    }
    const eq = text.match(new RegExp(`^(${NUM}(?:\\s*[-+*/]\\s*${NUM})+)\\s*=\\s*(${NUM})$`));
    if (eq === null) return undefined;
    // Tokenize explicitly (number, binary-op, number, …) so unary minus on negative operands
    // (e.g. `10 * -2`) is preserved, then fold `*`/`/` before `+`/`-` for standard precedence.
    const lhs = (eq[1] ?? '').trim();
    const firstMatch = new RegExp(`^(${NUM})`).exec(lhs);
    if (firstMatch === null) return undefined;
    const values: number[] = [Number(firstMatch[1])];
    const ops: string[] = [];
    let pos = firstMatch[0].length;
    const stepRe = new RegExp(`^\\s*([-+*/])\\s*(${NUM})`);
    while (pos < lhs.length) {
        const step = stepRe.exec(lhs.slice(pos));
        if (step === null) return undefined;
        ops.push(step[1] as string);
        values.push(Number(step[2]));
        pos += step[0].length;
    }
    const exact = values.every((v) => Number.isInteger(v));
    const rational = exact ? exactRational(values, ops) : null;
    let divided = false;
    // First pass: fold `*` and `/` left-to-right.
    const addValues: number[] = [values[0] as number];
    const addOps: string[] = [];
    for (let i = 0; i < ops.length; i += 1) {
        const op = ops[i];
        const rhs = values[i + 1] as number;
        if (op === '*') {
            addValues[addValues.length - 1] = (addValues[addValues.length - 1] as number) * rhs;
        } else if (op === '/') {
            if (rhs === 0) return false;
            addValues[addValues.length - 1] = (addValues[addValues.length - 1] as number) / rhs;
            divided = true;
        } else {
            addOps.push(op as string);
            addValues.push(rhs);
        }
    }
    // Second pass: fold `+` and `-` left-to-right.
    let acc = addValues[0] as number;
    for (let i = 0; i < addOps.length; i += 1) {
        const rhs = addValues[i + 1] as number;
        acc = addOps[i] === '+' ? acc + rhs : acc - rhs;
    }
    const expected = Number(eq[2]);
    // 1620 R2: an integer-valued relation is exact even when a `/` produced it — `10 / 2 = 5.0001`
    // is a contradiction, not rounding noise. Rational arithmetic decides the result without
    // float drift; a genuinely non-integer result keeps the 1e-4 relative tolerance below.
    if (rational !== null && rational.den !== 0n && rational.num % rational.den === 0n) {
        return Number.isInteger(expected) && rational.num / rational.den === BigInt(expected);
    }
    if (!divided && exact && Number.isInteger(expected)) return acc === expected;
    const scale = Math.max(Math.abs(acc), Math.abs(expected), 1);
    return Math.abs(acc - expected) <= 1e-4 * scale;
}

/**
 * Fold integer operands as exact fractions (`num`/`den`), `*` and `/` before `+`/`-` — the same
 * precedence as the float fold. Returns `null` on division by zero (a false assertion).
 */
function exactRational(values: readonly number[], ops: readonly string[]): { num: bigint; den: bigint } | null {
    const nums: bigint[] = [BigInt(values[0] as number)];
    const dens: bigint[] = [1n];
    const addOps: string[] = [];
    for (let i = 0; i < ops.length; i += 1) {
        const op = ops[i];
        const rhs = BigInt(values[i + 1] as number);
        const cur = nums.length - 1;
        if (op === '*') nums[cur] = (nums[cur] as bigint) * rhs;
        else if (op === '/') {
            if (rhs === 0n) return null;
            dens[cur] = (dens[cur] as bigint) * rhs;
        } else {
            addOps.push(op as string);
            nums.push(rhs);
            dens.push(1n);
        }
    }
    let accNum = nums[0] as bigint;
    let accDen = dens[0] as bigint;
    for (let i = 0; i < addOps.length; i += 1) {
        const n2 = nums[i + 1] as bigint;
        const d2 = dens[i + 1] as bigint;
        accNum = accNum * d2 + (addOps[i] === '+' ? 1n : -1n) * n2 * accDen;
        accDen = accDen * d2;
    }
    return { num: accNum, den: accDen };
}

/** `calc:` may be written bare or as an inline-code `calc` label — both are the same assertion. */
const CALC_LINE = /`?calc`?\s*:\s*\S/i;

/** Extract one or more `calc:` assertions from a line (inline backticked `` `calc: ...` `` or trailing bare `calc: ...`). */
function extractCalcAssertions(line: string): string[] {
    const inline = [...line.matchAll(/`calc\s*:\s*([^`]+)`/gi)].map((m) => `calc: ${(m[1] ?? '').trim()}`);
    if (inline.length > 0) return inline;
    const idx = line.search(/`?calc`?\s*:/i);
    return idx === -1 ? [] : [line.slice(idx)];
}

/**
 * 1326 R7: scan the findings bodies for `calc:` assertions and for derived claims that lack one.
 * The validator's job (operands belong to the cited artifact) stays with the model hop; this is
 * the deterministic arithmetic half.
 */
function auditArithmetic(findingsBody: string, problems: string[]): void {
    const blockList = findingsBody.split(/^###\s+/m).slice(1);
    for (const block of blockList) {
        const lines = block.split('\n');
        const calcLines = lines.filter((l) => CALC_LINE.test(l));
        for (const line of calcLines) {
            for (const expr of extractCalcAssertions(line)) {
                const verdict = evaluateCalcAssertion(expr);
                // Report the assertion itself, not the markdown label around it.
                const shown = expr.replace(/^`?calc`?\s*:\s*/i, '').trim();
                if (verdict === undefined) problems.push(`arithmetic-invalid-assertion:${shown}`);
                else if (!verdict) problems.push(`arithmetic-contradiction:${shown}`);
            }
        }
        // Field spans: a derived claim needs a `calc:` assertion inside its own field text.
        const fieldNames = ['observation', 'inference'] as const;
        for (const field of fieldNames) {
            const start = lines.findIndex((l) => new RegExp(`^[-*\\s]*\\*{0,2}\`?${field}\`?\\*{0,2}\\s*:`).test(l));
            if (start === -1) continue;
            let end = lines.length;
            for (let i = start + 1; i < lines.length; i++) {
                if (/^[-*]\s*`?[a-zA-Z]+`?\s*:/.test(lines[i] ?? '')) {
                    end = i;
                    break;
                }
            }
            const span = lines.slice(start, end).join('\n');
            if (DERIVED_SIGNAL.test(span) && !CALC_LINE.test(span)) {
                problems.push(`arithmetic-evidence-missing:${field}`);
            }
        }
    }
}

/** Named artifact field range claim — `previousGapMs` ranging from `A` ms to `B` ms (1757). */
const FIELD_RANGE_CLAIM =
    /`?([A-Za-z][A-Za-z0-9_]*)`?\s+(?:ranges?|ranging)\s+from\s+`?(-?[\d,]+(?:\.\d+)?)`?[^\n]{0,60}?\bto\s+`?(-?[\d,]+(?:\.\d+)?)`?/g;

/** Numeric leaves by field name (per artifact) and quoted tool identifiers across artifacts (1757). */
interface ArtifactFidelityIndex {
    numericByField: Array<Map<string, number[]>>;
    toolNames: Set<string>;
}

function indexArtifacts(artifacts: readonly unknown[]): ArtifactFidelityIndex {
    const numericByField: Array<Map<string, number[]>> = [];
    const toolNames = new Set<string>();
    const visit = (value: unknown, fields: Map<string, number[]>): void => {
        if (Array.isArray(value)) {
            for (const item of value) visit(item, fields);
            return;
        }
        if (value === null || typeof value !== 'object') return;
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
            if ((key === 'toolName' || key === 'tool') && typeof child === 'string' && child !== '') {
                toolNames.add(child);
            }
            if (typeof child === 'number' && Number.isFinite(child)) {
                const list = fields.get(key) ?? [];
                list.push(child);
                fields.set(key, list);
            } else {
                visit(child, fields);
            }
        }
    };
    for (const artifact of artifacts) {
        const fields = new Map<string, number[]>();
        visit(artifact, fields);
        numericByField.push(fields);
    }
    return { numericByField, toolNames };
}

// Only attribute a direction to explicitly named models with an explicit baseline comparison.
const MODEL_CACHE_COMPARISON =
    /(`[^`\n]+`(?:(?:, |,? and )`[^`\n]+`)*) (?:had|has|have|showed) (?:a )?(lower|higher) cache[- ](?:read|hit) ratios? than (?:the )?baseline\b/gi;

function modelCacheRatio(artifact: unknown, model: string): number | null {
    const row = (artifact as { byModel?: Record<string, TokenTotals> } | null)?.byModel?.[model];
    if (
        !row ||
        !(row.recordsWithUsage > 0) ||
        !Number.isFinite(row.inputTokens) ||
        !Number.isFinite(row.cacheReadTokens)
    )
        return null;
    return cacheHitRatio(row);
}

function auditLoopDigests(markdown: string, artifacts: readonly unknown[], add: (problem: string) => void): void {
    const digests = new Set<string>();
    for (const artifact of artifacts) {
        const loops = (artifact as { loops?: unknown } | null)?.loops;
        if (!Array.isArray(loops)) continue;
        for (const loop of loops) {
            if (typeof loop?.argsDigest === 'string') digests.add(loop.argsDigest);
        }
    }
    if (!digests.size) return;
    // Only full digest columns are verbatim. Reports may explicitly label a prefix for lookup.
    let column: number | undefined;
    for (const line of markdown.split('\n')) {
        if (!line.startsWith('|')) {
            column = undefined;
            continue;
        }
        if (column === -1) continue;
        const cells = line.split('|').map((cell) => cell.trim().replaceAll('`', ''));
        if (column === undefined) {
            column = cells.findIndex((cell) => /^(?:args|argument)\s*digest$/i.test(cell));
            continue;
        }
        const value = cells[column];
        if (value && !/^:?-+:?$/.test(value) && !digests.has(value)) add(`loop-digest-mismatch:${value}`);
    }
}

/**
 * Task 1757: deterministic artifact-fidelity checks. A claim naming an artifact numeric field with
 * a `<field> ranging from A ... to B` bound must equal that field's actual min/max in at least one
 * supplied artifact; a backticked identifier whose case/separator-normalized form matches an
 * artifact tool name must quote it verbatim (`to-do` fails when the artifact says `todo`).
 */
function auditArtifactClaims(reportMarkdown: string, options: ReportStructureOptions, problems: string[]): void {
    const artifacts = options.artifacts;
    if (artifacts === undefined || artifacts.length === 0) return;
    const index = indexArtifacts(artifacts);
    const seen = new Set(problems);
    const add = (problem: string): void => {
        if (seen.has(problem)) return;
        seen.add(problem);
        problems.push(problem);
    };

    auditLoopDigests(reportMarkdown, artifacts, add);
    if (artifacts.length === 2) {
        for (const [, subjects, direction] of reportMarkdown.matchAll(MODEL_CACHE_COMPARISON)) {
            for (const [, model] of subjects?.matchAll(/`([^`]+)`/g) ?? []) {
                if (!model) continue;
                const current = modelCacheRatio(artifacts[0], model);
                const baseline = modelCacheRatio(artifacts[1], model);
                if (current === null || baseline === null) continue;
                if (direction?.toLowerCase() === 'lower' ? current >= baseline : current <= baseline) {
                    add(
                        `cache-ratio-mismatch:${model}:baseline=${(baseline * 100).toFixed(2)}%:current=${(current * 100).toFixed(2)}%`,
                    );
                }
            }
        }
    }

    for (const match of reportMarkdown.matchAll(FIELD_RANGE_CLAIM)) {
        const field = match[1] as string;
        const low = Number((match[2] as string).replace(/,/g, ''));
        const high = Number((match[3] as string).replace(/,/g, ''));
        if (!Number.isFinite(low) || !Number.isFinite(high)) continue;
        const samples = index.numericByField.filter((fields) => fields.has(field));
        if (samples.length === 0) continue;
        const matches = samples.some((fields) => {
            const values = fields.get(field) as number[];
            let min = Infinity;
            let max = -Infinity;
            for (const value of values) {
                if (value < min) min = value;
                if (value > max) max = value;
            }
            return low === min && high === max;
        });
        if (!matches) add(`artifact-range-mismatch:${field}:${low}..${high}`);
    }

    if (index.toolNames.size === 0) return;
    const normalizeTool = (name: string): string => name.toLowerCase().replace(/[-_\s]/g, '');
    const byNormalized = new Map<string, Set<string>>();
    for (const name of index.toolNames) {
        const key = normalizeTool(name);
        const bucket = byNormalized.get(key) ?? new Set<string>();
        bucket.add(name);
        byNormalized.set(key, bucket);
    }
    for (const match of reportMarkdown.matchAll(/`([A-Za-z][A-Za-z0-9_-]{1,40})`/g)) {
        const token = match[1] as string;
        if (index.toolNames.has(token)) continue;
        const expected = byNormalized.get(normalizeTool(token));
        if (expected === undefined) continue;
        add(`tool-identifier-not-verbatim:${token}:${[...expected].sort().join(',')}`);
    }
}

function escapeRe(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Reject findings whose evidence plane cannot support a proposed owner or source observation. */
function auditProjectedCandidates(reportMarkdown: string, findingKeys: ReadonlySet<string>, problems: string[]): void {
    const improvementsIdx = reportMarkdown.search(/^##\s+Workflow and process improvements\s*$/im);
    if (improvementsIdx === -1) return;
    const tail = reportMarkdown.slice(improvementsIdx);
    const nextSection = tail.slice(1).search(/^##\s+/im);
    const body = nextSection === -1 ? tail : tail.slice(0, nextSection + 1);
    const blocks = body
        .split(/(?=^-\s+`[^`]+`\s+—\s+(?:\*\*source finding:\*\*[^\n]*\s+)?\*\*owner surface:\*\*)/m)
        .slice(1);
    for (const block of blocks) {
        const key = block.match(/^-\s+`([^`]+)`/)?.[1];
        if (key === undefined) continue;
        const cited = [...findingKeys].some((sourceKey) => sourceKey !== '' && block.includes(`\`${sourceKey}\``));
        if (!cited) problems.push(`projected-candidate-without-source-finding:${key}`);
    }
}

/** Closed finding categories (0686/I9). Kept next to FINDING_FIELDS — the gate parses them. */
const FINDING_CATEGORIES = [
    'reliability',
    'repetition',
    'workflow',
    'performance',
    'coverage',
    'telemetry',
    'positive',
] as const;

/** One active cooldown row as the SIM capture exposes it (subset of `EvolutionMemoryResult`). */
export interface SimMemoryCooldown {
    findingKey?: string;
    targetPath?: string;
    cooldownUntil?: string;
}

/** One prior negative trial as the SIM capture exposes it. */
export interface SimMemoryNegativeTrial {
    findingKey?: string;
    targetPath?: string;
    hypothesis?: string;
}

/**
 * The SIM memory capture (`spur workflow memory --json`) as the structure gate reads it. Declared
 * structurally here so this standalone-bundled module stays free of the domain/service graph;
 * `EvolutionMemoryResult` is assignable to it.
 */
export interface SimMemorySnapshot {
    cooldowns?: SimMemoryCooldown[];
    negativeTrials?: SimMemoryNegativeTrial[];
}

/** Optional evidence the structure gate consults alongside the candidate report (1620 R3). */
export interface ReportStructureOptions {
    /** How the run's own `.spur/run/<runId>-active-proposals.json` sidecar parsed (absent/malformed → omit). */
    proposals?: unknown;
    /** How the run's `.spur/run/<runId>-sim-memory.json` capture parsed; missing/malformed confers no exemption. */
    simMemory?: SimMemorySnapshot;
    /** Cooldown instant; defaults to now. */
    now?: Date;
    /**
     * Repository root for deterministic existing-target verification (task 1663). Absent => target
     * intent/shape is not path-checked (unit callers without a repo).
     */
    repoRoot?: string;
    /**
     * Task 1757: parsed current/baseline artifact JSON the report cites. Supplied => deterministic
     * artifact-fidelity checks run: named-field range claims must match the artifact's actual
     * min/max, and quoted tool identifiers must be verbatim. Absent => legacy structure checks only.
     */
    artifacts?: readonly unknown[];
}

/** The body of one `## <name>` section, up to the next level-2 heading; `undefined` when absent. */
function sectionBody(reportMarkdown: string, name: string): string | undefined {
    const idx = reportMarkdown.search(new RegExp(`^##\\s+${escapeRe(name)}\\s*$`, 'im'));
    if (idx === -1) return undefined;
    const tail = reportMarkdown.slice(idx);
    const next = tail.slice(1).search(/^##\s+/im);
    return next === -1 ? tail : tail.slice(0, next + 1);
}

/** Hypothesis identity for suppression matching — mirrors `normalizeHypothesis` (kept local like the contract vocab). */
function normalizeHypothesisKey(hypothesis: string): string {
    return hypothesis.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** One keyed §7 remediation option from the documented per-option block (1620 R3). */
interface KeyedRemediationOption {
    findingKey: string;
    targetPath: string;
    hypothesis: string;
    targetIntent: 'existing' | 'new' | '';
    overrideHypothesis: boolean;
}

/** Read a `**label:**` value — a backticked token when present, else the rest of the line. */
function optionLabelValue(span: string, label: string): string {
    const match = new RegExp(`\\*\\*${label}:\\*\\*\\s*(?:\`([^\`\\n]*)\`|([^\\n]+))`, 'i').exec(span);
    return (match?.[1] ?? match?.[2] ?? '').trim();
}

/**
 * Parse the §7 body into keyed option blocks: each `**finding key:**` starts an option whose labels
 * run to the next one. Options without a keyed block stay out of the sidecar guard.
 */
function parseKeyedRemediationOptions(body: string): KeyedRemediationOption[] {
    const starts = [...body.matchAll(/\*\*finding key:\*\*/gi)].map((m) => m.index ?? 0);
    const options: KeyedRemediationOption[] = [];
    for (let i = 0; i < starts.length; i += 1) {
        const span = body.slice(starts[i], starts[i + 1] ?? body.length);
        const override = /\*\*override hypothesis:\*\*\s*`?(true|false)`?/i.exec(span)?.[1];
        const intentRaw = optionLabelValue(span, 'target intent').toLowerCase();
        options.push({
            findingKey: optionLabelValue(span, 'finding key'),
            targetPath: optionLabelValue(span, 'target path'),
            hypothesis: optionLabelValue(span, 'hypothesis'),
            targetIntent: intentRaw === 'existing' || intentRaw === 'new' ? intentRaw : '',
            overrideHypothesis: override === 'true',
        });
    }
    return options;
}

/** Narrow the supplied SIM snapshot; absent/malformed shapes confer no exemption. */
function readSimMemory(simMemory: SimMemorySnapshot | undefined): SimMemorySnapshot {
    if (simMemory !== undefined && typeof simMemory === 'object') {
        return {
            cooldowns: Array.isArray(simMemory.cooldowns) ? simMemory.cooldowns : [],
            negativeTrials: Array.isArray(simMemory.negativeTrials) ? simMemory.negativeTrials : [],
        };
    }
    return { cooldowns: [], negativeTrials: [] };
}

/**
 * One option's suppression — the same rule as `EvolutionService.suppressionReason`: an active
 * cooldown for exact (key, path) or a matching normalized negative hypothesis, both cleared only
 * by `overrideHypothesis` over a hypothesis no prior negative trial carries.
 */
function isOptionSuppressed(option: KeyedRemediationOption, memory: SimMemorySnapshot, nowIso: string): boolean {
    const normalized = normalizeHypothesisKey(option.hypothesis);
    const priorHypotheses = new Set(
        (memory.negativeTrials ?? [])
            .filter((t) => t.findingKey === option.findingKey && t.targetPath === option.targetPath)
            .map((t) => normalizeHypothesisKey(String(t.hypothesis ?? ''))),
    );
    const overrides = option.overrideHypothesis && !priorHypotheses.has(normalized);
    const cooldownActive = (memory.cooldowns ?? []).some(
        (c) =>
            c.findingKey === option.findingKey &&
            c.targetPath === option.targetPath &&
            typeof c.cooldownUntil === 'string' &&
            c.cooldownUntil > nowIso,
    );
    if (cooldownActive && !overrides) return true;
    if (priorHypotheses.has(normalized) && !overrides) return true;
    return false;
}

/**
 * 1492 AC5 / 1620 R3: an explicitly empty `[]` sidecar that contradicts a deterministically
 * eligible keyed §7 option is a blocking finding. Only a syntactically valid empty array is
 * judged — absent, malformed, non-array, omitted or non-empty sidecars add no finding.
 */
function auditRemediationSidecar(
    reportMarkdown: string,
    findingKeys: ReadonlySet<string>,
    options: ReportStructureOptions,
    problems: string[],
): void {
    if (!Array.isArray(options.proposals) || options.proposals.length !== 0) return;
    const body = sectionBody(reportMarkdown, 'Remediation options');
    if (body === undefined) return;
    const memory = readSimMemory(options.simMemory);
    const nowIso = (options.now ?? new Date()).toISOString();
    for (const option of parseKeyedRemediationOptions(body)) {
        if (option.findingKey === '' || !findingKeys.has(option.findingKey)) continue;
        if (option.targetPath === '' || option.hypothesis === '') continue;
        if (isOptionSuppressed(option, memory, nowIso)) continue;
        problems.push(`remediation-sidecar-empty:${option.findingKey}`);
    }
}

/**
 * Task 1663 R2: deterministic target-intent reconciliation at the report boundary. Only provable
 * contradictions fail: invalid/unconfined path shape, an explicit `existing` target missing in
 * the repository, or an unannotated missing target (requires explicit existing-vs-new intent).
 * Legitimate `new` file proposals stay valid; a missing target is not blanket-rejected.
 */
function auditRemediationTargets(
    reportMarkdown: string,
    findingKeys: ReadonlySet<string>,
    options: ReportStructureOptions,
    problems: string[],
): void {
    if (options.repoRoot === undefined || options.repoRoot === '') return;
    // A finding can name an existing owner even when its proposed target is new or suppressed.
    const owners = new Set<string>();
    for (const [, owner] of reportMarkdown.matchAll(
        /^[-*] +(?:`ownerSurface`:|\*\*ownerSurface:\*\*|ownerSurface:) +`([^`\n]+)`/gm,
    )) {
        if (owner && /^[\w.-]+\/[\w./-]+(?:\/|\.\w+)$/.test(owner) && !owner.split('/').includes('..'))
            owners.add(owner);
    }
    for (const owner of owners) {
        if (!existsSync(join(options.repoRoot, owner))) problems.push(`owner-surface-missing:${owner}`);
    }
    const body = sectionBody(reportMarkdown, 'Remediation options');
    if (body === undefined) return;
    for (const option of parseKeyedRemediationOptions(body)) {
        if (option.findingKey === '' || !findingKeys.has(option.findingKey)) continue;
        if (option.targetPath === '') continue;
        if (
            option.targetPath.startsWith('/') ||
            option.targetPath.includes('..') ||
            /[*?[\]]/.test(option.targetPath)
        ) {
            problems.push(`remediation-target-invalid:${option.findingKey}`);
            continue;
        }
        const exists = existsSync(join(options.repoRoot, option.targetPath));
        if (option.targetIntent === 'existing' && !exists) {
            problems.push(`remediation-target-missing-reconciliation:${option.findingKey}`);
        } else if (option.targetIntent === '' && !exists) {
            problems.push(`remediation-target-intent-missing:${option.findingKey}`);
        }
    }
}

/**
 * Check a candidate report against the frozen report contract — the twelve sections in order,
 * the nine per-finding fields, no placeholders/TODOs/empty bodies, and evidence-ledger anchors.
 */
export function checkReportStructure(
    reportMarkdown: string,
    options: ReportStructureOptions = {},
): { ok: boolean; problems: string[] } {
    const problems: string[] = [];
    const findingKeys = new Set<string>();

    // The tool name and the phase label are literal evidence in the Dec 28 report.
    const prose = reportMarkdown.replace(/`todo`|\btodo-tool\b/g, '');
    if (/TODO|PLACEHOLDER|FIXME|^\|\s*\|/im.test(prose)) problems.push('placeholder-or-todo-present');

    let lastIdx = -1;
    for (const section of REPORT_SECTIONS) {
        const re = new RegExp(`^#{2,3}\\s+${escapeRe(section)}\\s*$`, 'm');
        const m = reportMarkdown.match(re);
        if (m === null || (m.index ?? -1) <= lastIdx) {
            problems.push(`section-missing-or-out-of-order:${section}`);
        } else if (m.index !== undefined) {
            lastIdx = m.index;
        }
    }

    // 0680 R1-R3: findings are authored as bullet blocks under `## Findings` (one `### <title>`
    // block per finding, key-value bullets). Scan each block that carries a stable key and fail
    // it missing any triage field — including the three new ones. Without this scan a bullet
    // finding never matches the legacy pipe-row regex and the triage gate was vacuous.
    // 0686/I9: category parsing is scoped to that same body — an explicit category outside the
    // closed vocabulary (FINDING_CATEGORIES) or a stable key whose first segment does so fails
    // rather than passing vacuously.
    const findingsIdx = reportMarkdown.search(/^##\s+Findings\s*$/im);
    if (findingsIdx !== -1) {
        const tail = reportMarkdown.slice(findingsIdx);
        const nextSection = tail.slice(1).search(/^##\s+/im);
        const findingsBody = nextSection === -1 ? tail : tail.slice(0, nextSection + 1);

        const catAlt = FINDING_CATEGORIES.join('|');
        const knownRows = findingsBody.match(new RegExp(`^\\|\\s*(?:${catAlt}):[^|]+`, 'gm')) ?? [];
        const invalidRows = findingsBody.match(/^\|\s*([^|:\s][^|:]*):[^|]+/gm) ?? [];
        for (const row of [...new Set([...knownRows, ...invalidRows])]) {
            const rowKey = row.match(/^\|\s*([a-z]+:[^|\s]+)/)?.[1];
            if (rowKey !== undefined) findingKeys.add(rowKey);
            if (rowKey === 'coverage:spur-task-check:verified-outcome-absent') {
                problems.push(`finding-retired-key:${rowKey}`);
            }
            // 0686/I9: a pipe row outside the closed first-segment set fails by name instead of
            // being skipped silently by the legacy regex.
            const seg = row.match(/^\|\s*([^:|]+):/)?.[1];
            if (seg !== undefined && !(FINDING_CATEGORIES as readonly string[]).includes(seg.trim())) {
                problems.push(`finding-invalid-key-category:${seg.trim()}`);
            }
            // Case-insensitive on BOTH sides — camelCase triage fields otherwise never match a
            // lowercased row.
            const rowLower = row.toLowerCase();
            for (const field of FINDING_FIELDS) {
                if (!rowLower.includes(field.toLowerCase())) problems.push(`finding-missing-field:${field}`);
            }
        }

        const blocks = findingsBody.split(/^###\s+/m).slice(1);
        for (const block of blocks) {
            if (!block.includes('`key`') && !/\|\s*key\s*:/.test(block)) continue;
            for (const field of FINDING_FIELDS) {
                if (!block.includes(field)) problems.push(`finding-missing-field:${field}`);
            }
            // Severity vocabulary is closed (0680 R1): P1/P2/P3 only (symbolic placeholders allowed).
            if (!/(^|[\s`])P[123]([\s`.]|$)/.test(block) && !block.includes('symbolic-severity')) {
                problems.push('finding-invalid-severity');
            }
            // 0686/I9 closed-category enforcement on bullet findings.
            const catValue = block.match(/`category`\s*[:=]\s*`?([^`\n]+?)`?\s*(?:\n|$)/)?.[1];
            if (catValue && !(FINDING_CATEGORIES as readonly string[]).includes(catValue.trim())) {
                problems.push(`finding-invalid-category:${catValue.trim()}`);
            }
            const keyValue = block.match(/`key`\s*[:=]\s*`?([^`\n]+?)`?\s*(?:\n|$)/)?.[1] ?? '';
            if (keyValue !== '') findingKeys.add(keyValue);
            if (keyValue === 'coverage:spur-task-check:verified-outcome-absent') {
                problems.push(`finding-retired-key:${keyValue}`);
            }
            const firstSegment = keyValue.split(':')[0]?.trim() ?? '';
            if (keyValue !== '' && !(FINDING_CATEGORIES as readonly string[]).includes(firstSegment)) {
                problems.push(`finding-invalid-key-category:${firstSegment}`);
            }
        }

        // 1326 R7: arithmetic evidence, checked before independent validation can be fooled.
        auditArithmetic(findingsBody, problems);
    }

    const positiveIdx = reportMarkdown.search(/^##\s+Positive\s+patterns\s*$/im);
    if (positiveIdx !== -1) {
        const tail = reportMarkdown.slice(positiveIdx);
        const nextSection = tail.slice(1).search(/^##\s+/im);
        const positiveBody = nextSection === -1 ? tail : tail.slice(0, nextSection + 1);
        auditArithmetic(positiveBody, problems);
    }

    auditProjectedCandidates(reportMarkdown, findingKeys, problems);
    auditRemediationSidecar(reportMarkdown, findingKeys, options, problems);
    auditRemediationTargets(reportMarkdown, findingKeys, options, problems);
    auditArtifactClaims(reportMarkdown, options, problems);

    const ledgerIdx = reportMarkdown.search(/^#{2,3}\s+Evidence\s+ledger/im);
    if (ledgerIdx !== -1) {
        const ledgerSection = reportMarkdown.slice(ledgerIdx);
        // A table's header + separator are structure, not claims — scanning from the first row
        // would fail every well-formed ledger on its own header. Start after the separator when
        // there is one; a blockquote ledger has no separator and every `>` line is a claim.
        const sep = ledgerSection.match(/^\|[\s:|-]+\|[ \t]*$/m);
        const body = sep?.index === undefined ? ledgerSection : ledgerSection.slice(sep.index + sep[0].length);
        const claimRows = body.match(/^[|>]\s+\S.*$/gm) ?? [];
        for (const row of claimRows) {
            const hasAnchor = /`[^`]+:\d+`|`[^`]+\.(md|ts|json)`|[a-z][a-z0-9_-]*\/[a-z][a-z0-9_./-]*:[0-9]+/i.test(
                row,
            );
            // Every claim is checked; one problem entry is enough to fail the gate.
            if (!hasAnchor) {
                problems.push('evidence-claim-without-anchor');
                break;
            }
        }
    }

    return { ok: problems.length === 0, problems };
}

// ── 4b. Provenance construction (0660 R7) ─────────────────────────────────────────────────────

/** Literal for anything the evidence plane cannot supply — never a fabricated value. */
const NOT_AVAILABLE = 'not available';

/**
 * SHA-256 over a file, or over a directory's `.md` / `.yaml` files (names sorted, name and body
 * both folded in so a rename is a change). Missing paths digest to `not available` rather than
 * throwing — a logic digest we cannot derive must read as unknown, not as a match.
 */
export function logicDigest(path: string | undefined): string {
    if (path === undefined || path === '' || !existsSync(path)) return NOT_AVAILABLE;
    try {
        const h = createHash('sha256');
        if (statSync(path).isDirectory()) {
            const walk = (dir: string): string[] =>
                readdirSync(dir, { withFileTypes: true })
                    .flatMap((e) =>
                        e.isDirectory()
                            ? walk(join(dir, e.name))
                            : /\.(md|ya?ml)$/.test(e.name)
                              ? [join(dir, e.name)]
                              : [],
                    )
                    .sort();
            for (const f of walk(path)) {
                h.update(f.slice(path.length));
                h.update(readFileSync(f));
            }
        } else {
            h.update(readFileSync(path));
        }
        return h.digest('hex');
    } catch {
        return NOT_AVAILABLE;
    }
}

/**
 * The visible "imported snapshot as of" instant: the **earliest** per-source `lastImportedAt`.
 * Taking the minimum is what makes the banner honest — the report never claims a source was
 * imported later than that source's own recorded timestamp (0660 R3 / feature scenario R8).
 */
export function importedSnapshotAsOf(coverage: CacheProvenance['coverage']): string {
    const stamps = coverage.map((c) => c.lastImportedAt).filter((v): v is string => typeof v === 'string' && v !== '');
    if (stamps.length === 0 || stamps.length !== coverage.length) return NOT_AVAILABLE;
    return [...stamps].sort()[0] ?? NOT_AVAILABLE;
}

/** Local calendar day (YYYY-MM-DD) in the given IANA zone — the DST-safe way to name "today". */
function localDay(tz: string, at: Date = new Date()): string {
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: tz, dateStyle: 'short' }).format(at);
    } catch {
        return at.toISOString().slice(0, 10);
    }
}

/** Wall-clock offset of `tz` at instant `at`, ms east of UTC (0674 R2). */
function tzOffsetMs(tz: string, at: Date): number {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            hour12: false,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        })
            .formatToParts(at)
            .filter((p) => p.type !== 'literal')
            .map((p) => [p.type, p.value]),
    );
    const asUtc = Date.UTC(
        Number(parts.year),
        Number(parts.month) - 1,
        Number(parts.day),
        parts.hour === '24' ? 0 : Number(parts.hour),
        Number(parts.minute),
        Number(parts.second),
    );
    // Millisecond-truncate the comparison instant — Intl parts carry second precision, and an
    // untruncated .999 epoch would leak into the offset (0674).
    const atSec = Math.floor(at.getTime() / 1000) * 1000;
    return asUtc - atSec;
}

/** First instant of local calendar day `ymd` (two-pass so the offset guess survives DST edges). */
function zonedDayStart(tz: string, ymd: string): Date {
    const [y, m, d] = ymd.split('-').map(Number);
    const utcMidnight = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
    const guess = new Date(utcMidnight - tzOffsetMs(tz, new Date(utcMidnight)));
    return new Date(utcMidnight - tzOffsetMs(tz, guess));
}

/** Instant rendered in `tz` wall clock with explicit offset: YYYY-MM-DDTHH:mm:ss.sss±HH:MM. */
function formatZonedIso(tz: string, at: Date): string {
    const off = tzOffsetMs(tz, at);
    const abs = Math.abs(off);
    const pad = (n: number): string => String(n).padStart(2, '0');
    const offStr = `${off < 0 ? '-' : '+'}${pad(Math.floor(abs / 3_600_000))}:${pad(Math.floor((abs % 3_600_000) / 60_000))}`;
    // Shifting by the offset then formatting as UTC yields the zone's own wall clock.
    return `${new Date(at.getTime() + off).toISOString().slice(0, 23)}${offStr}`;
}

/** Inclusive bounds of one local calendar day; a DST day is 23/24/25h and both ends carry the real offset. */
function dayBounds(tz: string, ymd: string): { since: string; until: string } {
    const start = zonedDayStart(tz, ymd);
    // start + 30h always lands inside the NEXT calendar day regardless of 23/24/25h lengths.
    const nextYmd = localDay(tz, new Date(start.getTime() + 30 * 3_600_000));
    return {
        since: formatZonedIso(tz, start),
        until: formatZonedIso(tz, new Date(zonedDayStart(tz, nextYmd).getTime() - 1)),
    };
}

/**
 * Resolve the run's fixed paths once (0660 R4/R15): the skill directory beside the helper, the
 * effective local date, and the publication target. Emitted as an env file so every downstream
 * stage stays a single helper invocation instead of repeating path arithmetic (ADR-069 R1).
 */
export function resolvePaths(opts: {
    helper: string;
    reportDir: string;
    date?: string;
    output?: string;
    now?: Date;
    /** IANA zone override (test hook); defaults to the process zone. */
    tz?: string;
    mode?: string;
    since?: string;
    until?: string;
    /** Explicit skill directory (`spur history anatomy-paths --skill-dir`); wins over the helper layout. */
    skillDir?: string;
}): string {
    // Layouts: monorepo `<root>/scripts/<file>` → skill `<root>/skills/history-anatomy`;
    // superskill-installed `<root>/scripts/<plugin>/<file>` → skill `<root>/skills/<plugin>-history-anatomy`.
    // (0660 dogfood 2026-08-26: the single-segment strip left HA_SKILL bogus on installed layouts,
    // silently degrading probe contract/skill digests to "not available".)
    const m = opts.helper.match(/\/scripts\/(?:([^/]+)\/)?[^/]+$/);
    const pluginRoot = m ? opts.helper.slice(0, m.index) : opts.helper;
    const skill =
        opts.skillDir !== undefined && opts.skillDir !== ''
            ? opts.skillDir
            : `${pluginRoot}/skills/${m?.[1] ? `${m[1]}-history-anatomy` : 'history-anatomy'}`;
    const tz = opts.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
    const today = localDay(tz, opts.now ?? new Date());
    const date =
        opts.date === 'yesterday'
            ? localDay(tz, new Date(zonedDayStart(tz, today).getTime() - 12 * 3_600_000))
            : opts.date !== undefined && opts.date !== ''
              ? opts.date
              : today;
    const target =
        opts.output !== undefined && opts.output !== '' ? opts.output : `${opts.reportDir}/${date}-history-anatomy.md`;
    // 0674 R1/R2: daily bounds are derived here — date arithmetic in a named zone is exactly
    // the "exceeds the shell composition threshold" case (ADR-069 R1), and DST makes a local
    // day 23/24/25h. Ad-hoc (0674 R3): operator bounds pass through untouched, no baseline pair.
    const adHoc = opts.mode === 'ad-hoc' && !!opts.since && !!opts.until;
    let env = `HA_HELPER=${opts.helper}\nHA_SKILL=${skill}\nHA_TARGET=${target}\nHA_DATE=${date}\n`;
    if (adHoc) {
        return `${env}HA_SINCE=${opts.since}\nHA_UNTIL=${opts.until}\n`;
    }
    const current = dayBounds(tz, date);
    const baseline = dayBounds(tz, localDay(tz, new Date(zonedDayStart(tz, date).getTime() - 12 * 3_600_000)));
    env += `HA_SINCE=${current.since}\nHA_UNTIL=${current.until}\n`;
    env += `HA_BASELINE_SINCE=${baseline.since}\nHA_BASELINE_UNTIL=${baseline.until}\n`;
    return env;
}

/**
 * Per-mode argument grammar for the `paths` command (0920): the deterministic owner of the
 * mode/window validation the resolve-scope model hop used to perform. An empty string means
 * "not provided" — the workflow passes every declared var, empty by default.
 */
export type SelectorValidation =
    | {
          ok: true;
          mode: 'daily' | 'ad-hoc';
          date: string | null;
          focus: string | null;
          since: string | null;
          until: string | null;
      }
    | { ok: false; errors: string[] };

/** Real calendar day (rejects e.g. 2026-02-30); tz-independent UTC round-trip. */
function isRealDate(ymd: string): boolean {
    const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Per-mode argument grammar for the `paths` command (0920): every failure names its attributable flag. */
export function validateSelector(opts: {
    mode?: string;
    date?: string;
    since?: string;
    until?: string;
    focus?: string;
    recompute?: string;
    output?: string;
}): SelectorValidation {
    const errors: string[] = [];
    const has = (v?: string): v is string => v !== undefined && v !== '';
    const val = (v?: string) => (has(v) ? v : null);
    const mode = has(opts.mode) ? opts.mode : 'daily';
    if (mode !== 'daily' && mode !== 'ad-hoc') {
        return { ok: false, errors: [`--mode must be "daily" or "ad-hoc", got "${opts.mode}"`] };
    }
    const recompute = opts.recompute ?? '';
    if (recompute !== '' && recompute !== 'true' && recompute !== 'false') {
        errors.push(`--recompute must be "true" or "false", got "${recompute}"`);
    }
    if (mode === 'daily') {
        for (const [flag, v] of [
            ['--focus', opts.focus],
            ['--since', opts.since],
            ['--until', opts.until],
            ['--output', opts.output],
        ] as const) {
            if (has(v)) errors.push(`daily mode rejects ${flag}`);
        }
        if (has(opts.date) && opts.date !== 'yesterday' && !isRealDate(opts.date)) {
            errors.push(`--date must be "yesterday" or a real YYYY-MM-DD calendar day, got "${opts.date}"`);
        }
    } else {
        if (has(opts.date)) errors.push('ad-hoc mode rejects --date');
        if (recompute === 'true') errors.push('ad-hoc mode rejects --recompute');
        if (!has(opts.focus)) errors.push('ad-hoc mode requires a non-empty --focus');
        const sinceOk = has(opts.since);
        const untilOk = has(opts.until);
        if (!sinceOk) errors.push('ad-hoc mode requires --since (inclusive ISO instant)');
        if (!untilOk) errors.push('ad-hoc mode requires --until (inclusive ISO instant)');
        if (sinceOk && untilOk) {
            const since = new Date(opts.since ?? '');
            const until = new Date(opts.until ?? '');
            if (Number.isNaN(since.getTime()))
                errors.push(`--since must be a parseable ISO instant, got "${opts.since}"`);
            if (Number.isNaN(until.getTime()))
                errors.push(`--until must be a parseable ISO instant, got "${opts.until}"`);
            if (!Number.isNaN(since.getTime()) && !Number.isNaN(until.getTime()) && since.getTime() > until.getTime()) {
                errors.push(`--since must not be after --until ("${opts.since}" > "${opts.until}")`);
            }
        }
    }
    if (errors.length) return { ok: false, errors };
    return {
        ok: true,
        mode,
        date: val(opts.date),
        focus: val(opts.focus),
        since: val(opts.since),
        until: val(opts.until),
    };
}

/** Everything `buildProvenance`/`probe` need: the fresh artifact, cached target, identity, and logic paths. */
export interface ProbeOptions {
    artifact: string;
    target: string;
    baseline?: string;
    mode: 'daily' | 'ad-hoc';
    date?: string;
    recompute: boolean;
    executor?: string;
    model?: string;
    skillDir?: string;
    contractFile?: string;
    workflowFile?: string;
    helperFile?: string;
    contractVersion?: string;
    runId?: string;
    spurVersion?: string;
    now?: Date;
}

/** Inputs the `stamp` state supplies so provenance describes the RUN, not the selector (1326 R5/R6). */
export interface FinalProvenanceInput {
    validationPath: string;
    tracePath: string;
}

/** The subset of a `spur workflow trace --json` action this normalizer reads. */
interface TraceAction {
    node?: string;
    actionId?: string;
    actionKind?: string;
    ok?: boolean | null;
    invocation?: {
        agent?: string | null;
        executor?: string | null;
        model?: string | null;
        timeoutMs?: number | null;
    } | null;
    /** Projected result scalars (1420: carries `failover`). */
    result?: { failover?: string | null } | null;
}

/** Depth-first collect of successful `agent.run` actions, in the trace's own order. */
function collectAgentRuns(node: unknown, out: TraceAction[]): void {
    if (Array.isArray(node)) {
        for (const item of node) collectAgentRuns(item, out);
        return;
    }
    if (node === null || typeof node !== 'object') return;
    const obj = node as TraceAction & Record<string, unknown>;
    if (obj.actionKind === 'agent.run' && obj.ok === true) out.push(obj);
    for (const value of Object.values(obj)) collectAgentRuns(value, out);
}

/**
 * Overlay the final receipts onto a probe-time provenance: the validation PASS instant from the
 * artifact itself, plus one dispatch row per successful `agent.run` action from the run trace.
 * Fails closed — a run that did model work but cannot prove a final PASS must not be published
 * behind a probe-time timestamp or an unresolved `auto` selector.
 */
export function applyFinalProvenance(p: CacheProvenance, input: FinalProvenanceInput): CacheProvenance {
    const lines = readFileSync(input.validationPath, 'utf8').trimEnd().split('\n');
    if ((lines[lines.length - 1] ?? '').trim() !== 'Verdict: PASS') {
        throw new Error(`final validation artifact does not end with "Verdict: PASS": ${input.validationPath}`);
    }
    const validatedAt = statSync(input.validationPath).mtime.toISOString();

    let trace: unknown;
    try {
        trace = JSON.parse(readFileSync(input.tracePath, 'utf8'));
    } catch (err) {
        throw new Error(`could not parse run trace at ${input.tracePath}: ${(err as Error).message}`);
    }
    const collected: TraceAction[] = [];
    collectAgentRuns(trace, collected);
    const seen = new Set<string>();
    const dispatches: DispatchProvenance[] = [];
    for (const action of collected) {
        const actionId = action.actionId ?? '';
        if (actionId !== '' && seen.has(actionId)) continue;
        if (actionId !== '') seen.add(actionId);
        const inv = action.invocation ?? {};
        dispatches.push({
            node: action.node ?? '',
            actionId,
            agent: inv.agent != null && inv.agent !== '' ? inv.agent : 'not available: invocation agent absent',
            executor:
                inv.executor != null && inv.executor !== ''
                    ? inv.executor
                    : 'not available: invocation executor absent',
            model: inv.model != null && inv.model !== '' ? inv.model : 'not available: invocation model absent',
            timeoutMs: typeof inv.timeoutMs === 'number' && inv.timeoutMs > 0 ? inv.timeoutMs : 'unbounded',
            ...(typeof action.result?.failover === 'string' && action.result.failover !== ''
                ? { failover: action.result.failover }
                : {}),
        });
    }
    if (dispatches.length === 0) {
        throw new Error(`run trace records no successful agent.run action: ${input.tracePath}`);
    }
    // Top-level names the FINAL validation invocation; repeated `validate` visits stay ordered.
    const finalValidation =
        [...dispatches].reverse().find((d) => d.node === 'validate') ?? dispatches[dispatches.length - 1];
    return {
        ...p,
        validatedAt,
        dispatches,
        executor: finalValidation?.agent ?? NOT_AVAILABLE,
        model: finalValidation?.model ?? NOT_AVAILABLE,
        executorProfile: finalValidation?.executor ?? NOT_AVAILABLE,
    };
}

/**
 * Build the provenance describing the run that just produced `artifact`. Everything here is
 * derived from the fresh analyze artifact and the on-disk logic files — never from the cached
 * report, which is the thing being judged.
 */
export function buildProvenance(opts: ProbeOptions): CacheProvenance {
    let raw: {
        selector?: { since?: string | null; until?: string | null };
        coverage?: Array<{ source?: unknown; status?: unknown; lastImportedAt?: unknown }>;
        schemaVersion?: unknown;
        spurVersion?: unknown;
    };
    try {
        raw = JSON.parse(readFileSync(opts.artifact, 'utf8'));
    } catch (err) {
        throw new Error(`could not parse fresh analyze artifact at ${opts.artifact}: ${(err as Error).message}`);
    }
    const coverage = (raw.coverage ?? []).map((c) => ({
        source: String(c.source ?? ''),
        status: String(c.status ?? ''),
        lastImportedAt: c.lastImportedAt == null ? null : String(c.lastImportedAt),
    }));
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
    const now = opts.now ?? new Date();
    const date = opts.date !== undefined && opts.date !== '' ? opts.date : localDay(tz, now);
    // Ad-hoc windows are explicit and never cached, so they are closed by construction; a daily
    // window is provisional until its local calendar day has ended.
    const windowState: 'provisional' | 'closed' =
        opts.mode === 'ad-hoc' || date < localDay(tz, now) ? 'closed' : 'provisional';
    const nowIso = now.toISOString();
    return {
        identity: {
            contractVersion: opts.contractVersion ?? '1',
            mode: opts.mode,
            date,
            timezone: tz,
            bounds: { since: String(raw.selector?.since ?? ''), until: String(raw.selector?.until ?? '') },
            sources: coverage.map((c) => c.source).sort(),
        },
        windowState,
        generatedAt: nowIso,
        validatedAt: nowIso,
        artifactDigest: semanticArtifactDigest(raw),
        baselineArtifactDigest: ((): string | null => {
            if (!(opts.baseline !== undefined && existsSync(opts.baseline))) return null;
            try {
                return semanticArtifactDigest(JSON.parse(readFileSync(opts.baseline, 'utf8')));
            } catch (err) {
                throw new Error(`could not parse baseline artifact at ${opts.baseline}: ${(err as Error).message}`);
            }
        })(),
        contractDigest: logicDigest(opts.contractFile),
        skillDigest: logicDigest(opts.skillDir),
        workflowDigest: logicDigest(opts.workflowFile),
        helperDigest: logicDigest(opts.helperFile),
        coverage,
        runId: opts.runId,
        currentArtifactPath: opts.artifact,
        baselineArtifactPath: opts.baseline ?? null,
        spurVersion:
            opts.spurVersion !== undefined && opts.spurVersion !== ''
                ? opts.spurVersion
                : typeof raw.spurVersion === 'string' && raw.spurVersion !== ''
                  ? raw.spurVersion
                  : NOT_AVAILABLE,
        schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : undefined,
        // 1326 R6: the selector is not provenance. Left as a STATED reason here; the stamp state's
        // `applyFinalProvenance` overwrites both from the run's own action receipts, so an
        // unresolved `auto` can never be stamped as if it were an executor. 1420 R3: they are
        // PENDING TOKENS, not prose, so the stamp can substitute them deterministically — enrich
        // copies them verbatim and never has to guess who was elected.
        executor: opts.executor ?? PENDING_EXECUTOR,
        model: opts.model ?? PENDING_MODEL,
    };
}

/** Read the cached report at `target` and decide reuse against a freshly built provenance. */
export function probe(opts: ProbeOptions): { decision: CacheDecision; current: CacheProvenance } {
    const current = buildProvenance(opts);
    const cachedText = existsSync(opts.target) ? readFileSync(opts.target, 'utf8') : null;
    const cached = cachedText === null ? null : parseProvenance(cachedText);
    // Ad-hoc never reuses a cache (0658 modes.md); force the regeneration path.
    const decision =
        opts.mode === 'ad-hoc'
            ? { disposition: 'miss' as const, reasons: ['ad-hoc-never-cached'] }
            : decideCache(cached, current, {
                  recompute: opts.recompute,
                  dayClosed: current.windowState === 'closed',
              });
    current.cacheDisposition = decision.disposition;
    return { decision, current };
}

const YAML_KEYS: Array<keyof CacheProvenance> = [
    'windowState',
    'generatedAt',
    'validatedAt',
    'artifactDigest',
    'baselineArtifactDigest',
    'contractDigest',
    'skillDigest',
    'workflowDigest',
    'helperDigest',
    'runId',
    'currentArtifactPath',
    'baselineArtifactPath',
    'spurVersion',
    'schemaVersion',
    'executor',
    'executorProfile',
    'model',
    'cacheDisposition',
];

function yamlScalar(v: unknown): string {
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    return `"${String(v).replaceAll('"', '\\"')}"`;
}

/**
 * Probe-time placeholders (1420 R3). They are TOKENS rather than prose so the stamp can replace
 * them exactly: the probe runs before any dispatch, so it cannot know who will serve the run, and
 * the model-authored body copies whatever it is given. Recognising the legacy prose forms keeps
 * already-published reports and their cache-hit republish behaving.
 */
export const PENDING_EXECUTOR = 'pending: executor resolved at stamp';
/** The model half of the probe-time placeholder (1420 R3). */
export const PENDING_MODEL = 'pending: model resolved at stamp';
/** 1420 R4: the identity of a cache-hit republish that never ran an agent stage. */
export const NOT_APPLICABLE_HIT = 'not-applicable: cache hit, no agent stage ran';

/** The legacy probe prose a pre-1420 report may still carry: `[executor, model]`. */
const LEGACY_PENDING_PROSE: readonly [string, string] = [
    'not available: probe did not receive an executor',
    'not available: probe did not receive a model',
];

/** True when an identity value is a placeholder rather than a recorded executor/model. */
function isPendingIdentity(value: string | undefined): boolean {
    if (value === undefined) return false;
    return value === PENDING_EXECUTOR || value === PENDING_MODEL || LEGACY_PENDING_PROSE.includes(value);
}

/** Render the full R7 provenance block as report frontmatter (parseable back by parseProvenance). */
export function renderProvenanceFrontmatter(p: CacheProvenance): string {
    const lines = [
        '---',
        'identity:',
        `  contractVersion: ${yamlScalar(p.identity.contractVersion)}`,
        `  mode: ${p.identity.mode}`,
        `  date: ${yamlScalar(p.identity.date)}`,
        `  timezone: ${p.identity.timezone}`,
        '  bounds:',
        `    since: ${p.identity.bounds.since}`,
        `    until: ${p.identity.bounds.until}`,
        '  sources:',
    ];
    for (const s of p.identity.sources) lines.push(`    - source: ${s}`);
    for (const k of YAML_KEYS) {
        if (p[k] === undefined) continue;
        lines.push(`${k}: ${yamlScalar(p[k])}`);
    }
    lines.push('coverage:');
    for (const c of p.coverage) {
        lines.push(`  - source: ${c.source}, status: ${c.status}, lastImportedAt: ${c.lastImportedAt ?? 'null'}`);
    }
    // 1326 R6: flat list items the same parser already reads (`- k: v, k: v`).
    if (p.dispatches !== undefined && p.dispatches.length > 0) {
        lines.push('dispatches:');
        for (const d of p.dispatches) {
            const failover = d.failover === undefined ? '' : `, failover: ${d.failover}`;
            lines.push(
                `  - node: ${d.node}, actionId: ${d.actionId}, agent: ${d.agent}, executor: ${d.executor}, model: ${d.model}, timeoutMs: ${d.timeoutMs}${failover}`,
            );
        }
    }
    lines.push('---');
    return lines.join('\n');
}

/** The one-line freshness banner rendered under the frontmatter. */
export function bannerLine(p: CacheProvenance): string {
    return `> imported snapshot as of ${importedSnapshotAsOf(p.coverage)} · window ${p.windowState} · cache ${p.cacheDisposition ?? NOT_AVAILABLE}`;
}

/** Strip any existing frontmatter + banner so stamping is idempotent. */
function stripHeader(md: string): string {
    const body = md.replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/^\n+/, '');
    return body.replace(/^> imported snapshot as of [^\n]*\n+/, '');
}

/** Attach the provenance frontmatter and freshness banner to a candidate report. */
export function stampReport(candidateMarkdown: string, p: CacheProvenance): string {
    // 1420 R3: the body's provenance sentence is model-authored from probe values, which are
    // pending tokens. Resolve them HERE, deterministically, from the stamped identity — never by
    // trusting enrich to have guessed the elected executor.
    // First recorded value wins; a probe-only stamp (no receipts) has no `executorProfile`, and an
    // unset or pending value must never be substituted as `undefined` or re-emitted as a token.
    const resolve = (...candidates: (string | undefined)[]): string =>
        candidates.find((c) => c !== undefined && c !== '' && !isPendingIdentity(c)) ?? NOT_APPLICABLE_HIT;
    const executor = resolve(p.executorProfile, p.executor);
    const model = resolve(p.model);
    let body = stripHeader(candidateMarkdown);
    for (const token of [PENDING_EXECUTOR, LEGACY_PENDING_PROSE[0]] as const) body = body.replaceAll(token, executor);
    for (const token of [PENDING_MODEL, LEGACY_PENDING_PROSE[1]] as const) body = body.replaceAll(token, model);
    return `${renderProvenanceFrontmatter(p)}\n\n${bannerLine(p)}\n\n${body.replace(/^\n+/, '')}`;
}

/**
 * Cache-hit path: keep the published model half verbatim, refresh only `validatedAt`, the
 * disposition, and the banner. The recorded digests and generation time are NOT touched — they
 * describe the evidence the model half was authored from.
 */
export function refreshReport(publishedMarkdown: string, validatedAt: string, disposition: CacheDisposition): string {
    const cached = parseProvenance(publishedMarkdown);
    if (cached === null) return publishedMarkdown;
    // 1420 R4: a cached report whose identity is still a placeholder never had an agent stage in
    // the run that republishes it, so saying "cache hit" is the honest value — better than echoing
    // a probe placeholder as if a dispatch had produced it. A real identity is kept verbatim.
    const refreshed: CacheProvenance = {
        ...cached,
        validatedAt,
        cacheDisposition: disposition,
        ...(isPendingIdentity(cached.executor) ? { executor: NOT_APPLICABLE_HIT } : {}),
        ...(isPendingIdentity(cached.model) ? { model: NOT_APPLICABLE_HIT } : {}),
        ...(isPendingIdentity(cached.executorProfile) ? { executorProfile: NOT_APPLICABLE_HIT } : {}),
    };
    return stampReport(publishedMarkdown, refreshed);
}

// ── 5. Atomic publication ──────────────────────────────────────────────────────────────────────

/**
 * Publish a candidate atomically: write `<target>.tmp` in the same directory, fsync, then rename
 * onto the target. Same-directory rename is the atomicity guarantee; the target is left
 * byte-identical on any failure.
 */
export function publishAtomically(candidatePath: string, targetPath: string): void {
    atomicWriteFileSync(targetPath, readFileSync(candidatePath, 'utf-8'), 'publish');
}

// ── CLI entry ─────────────────────────────────────────────────────────────────────────────────
/** Result envelope of one cache-CLI verb invocation (exit code, stdout, stderr). */
export interface CacheCliResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

/**
 * Parse a `git status --porcelain` text into its path set. v1 lines are a fixed two-column
 * `XY` status plus one space, so the path starts at column 3 — splitting on whitespace instead
 * kept ` M x` as `M x` and made a staged/unstaged flip look like a new write.
 */
export function porcelainPaths(text: string): Set<string> {
    return new Set(parsePorcelainV1(text).map((entry) => entry.path));
}

/** Paths present now but absent from the baseline and not declared outputs (0676 R3). */
export function diffPorcelain(before: string, now: string, expects: Set<string>): string[] {
    const beforePaths = porcelainPaths(before);
    return [...porcelainPaths(now)].filter((p) => !beforePaths.has(p) && !expects.has(p)).sort();
}
