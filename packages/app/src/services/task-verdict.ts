/**
 * Task verdict — deterministic verdict derivation from verify step output.
 *
 * Pure functions: same input → same output. Extracted from the pipeline YAML's
 * grep/shell block (task 0111; same pattern as task 0108's spur task record).
 */

import { normalizeTitle, parseChecklist } from '@gobing-ai/spur-domain';
import type { TaskStatus } from '@gobing-ai/spur-domain/schema';
import type { VerdictCheck, VerdictRequirement, VerifyVerdict } from './task-record';
import { aggregateVerifyVerdict, type VerdictAggregate } from './verify-verdict';

// ─── Types ──────────────────────────────────────────────────────────────

/** Raw answer text from the verify step's agent.run output. */
export type AnswerText = string;

/** Outcome of verdict derivation. */
export interface VerdictResult {
    verdict: VerdictAggregate;
    requirements: VerdictRequirement[];
    acceptanceCriteria?: VerdictAcceptanceCriteria[];
    checks: VerdictCheck[];
}

/** A single Acceptance Criteria row evaluated during verification. */
export interface VerdictAcceptanceCriteria {
    id: string;
    status: 'MET' | 'PARTIAL' | 'UNMET' | 'N/A';
    evidenceType: 'test' | 'command' | 'static-ref' | 'manual-review' | 'llm-judge' | 'n/a';
    evidence: string;
}

// ─── Derivation ─────────────────────────────────────────────────────────

/**
 * Derive a verdict from verify answer text and `spur task check` exit status.
 *
 * `taskAcceptanceCriteria` is the task file's own `## Acceptance Criteria` section. An
 * evidence-rule exemption tag (`[advisory]`, `[non-core]`, `[non-behavior]`, `[docs-only]`,
 * `[doc-only]`) counts only when the task author wrote it on that AC item; a tag that
 * appears only in the verify answer is ignored (and flagged), so the verifier cannot waive
 * the executable-evidence rule for its own rows. Omitted or empty → no exemptions.
 *
 * Priority order:
 *   UNMET any requirement          → FAIL
 *   PARTIAL any (no UNMET)         → PARTIAL
 *   all MET + task check passes    → PASS
 *   unparseable input              → UNKNOWN
 */
export function deriveVerdict(
    answerText: AnswerText,
    taskCheckPassed: boolean,
    taskAcceptanceCriteria = '',
): VerdictResult {
    const requirements = extractRequirements(answerText);
    const parsedAc = extractAcceptanceCriteria(answerText);
    const exempt = taskAcExemptions(taskAcceptanceCriteria);
    // The evidence rule is applied once, inside `finalizeVerdictRows` (which owns the exemption
    // set too) — applying it here as well would downgrade an exempt row a second time.
    // D67 1634 R2: the SECUA priority table is a semantic finding, not display text. Mapping
    // P1 -> blocker, P2 -> major, P3 -> minor, P4 -> advisory lets the shared aggregate block
    // an all-MET PASS on a blocker/major finding (minor/advisory stay nonblocking).
    const semanticFindings = extractSemanticFindings(answerText);
    const { verdict, acceptanceCriteria } = finalizeVerdictRows({
        requirements,
        acceptanceCriteria: parsedAc.rows,
        taskAcceptanceCriteria,
        taskCheckPassed,
        checks: semanticFindings,
    });
    const rows = acceptanceCriteria ?? [];
    const checks = [
        ...extractChecks(answerText, taskCheckPassed, requirements, rows, parsedAc.dropped, exempt),
        ...semanticFindings,
    ];

    // If we couldn't parse any requirements, the answer is unparseable.
    if (requirements.length === 0) {
        return {
            verdict: 'UNKNOWN',
            requirements,
            acceptanceCriteria: rows,
            checks,
        };
    }

    return {
        verdict,
        requirements,
        acceptanceCriteria: rows,
        checks,
    };
}

/**
 * Apply the one shared evidence rule and aggregation policy to already-parsed rows (task 1589).
 *
 * Both intake paths funnel through here so a typed reviewer answer and a Markdown answer over
 * equivalent evidence produce the same aggregate: the Markdown path passes `checks: []` because
 * `deriveVerdict`'s checks table is authored output, while the typed path passes its own
 * blocking rejection rows.
 */
export function finalizeVerdictRows(input: {
    requirements: VerdictRequirement[];
    acceptanceCriteria?: Array<{ id: string; status: string; evidenceType: string; evidence: string }>;
    taskAcceptanceCriteria?: string;
    taskCheckPassed: boolean;
    checks?: VerdictCheck[];
}): {
    requirements: VerdictRequirement[];
    acceptanceCriteria?: VerdictAcceptanceCriteria[];
    verdict: VerdictAggregate;
} {
    const exempt = taskAcExemptions(input.taskAcceptanceCriteria ?? '');
    // `task-record` types `evidenceType` as `string`; the parser here narrows it to the accepted
    // token union. A row is already parsed by whichever intake produced it, so the cast is the
    // boundary between the two declarations, not a widening of what is accepted.
    const acceptanceCriteria = applyAcceptanceCriteriaEvidenceRule(
        (input.acceptanceCriteria ?? []) as unknown as VerdictAcceptanceCriteria[],
        exempt,
    );
    // Task 0592 R2: derive the aggregate with the one shared aggregation policy so
    // answer derivation, persisted-artifact consistency (done guard), task/feature
    // validation, record rendering, and done enforcement cannot drift apart.
    const verdict = aggregateVerifyVerdict({
        requirements: input.requirements,
        acceptanceCriteria,
        checks: input.checks ?? [],
        taskCheckPassed: input.taskCheckPassed,
    });
    return { requirements: input.requirements, acceptanceCriteria, verdict };
}

// ─── Parsers ────────────────────────────────────────────────────────────

/**
 * Column-index map for a requirement table: which cell holds id, status, and evidence.
 * Indices are determined by scanning the header row.
 */
interface ColMap {
    id: number;
    status: number;
    evidence?: number;
}

/**
 * Extract per-requirement rows from a verify answer body.
 *
 * Scans the first plausible header row (first cell is id-like) for status and
 * evidence column positions by name, then uses those indices for data rows.
 * Falls back to col1=status / col2=evidence when no status column is found by name.
 *
 * Supports canonical `| Req | Status | Evidence |`, `| R# | Severity | Evidence | Status |`,
 * and `| R# | Status | Evidence |` — the status column is located by its header name,
 * not by its position.
 */
function extractRequirements(text: string): VerdictRequirement[] {
    const reqs: VerdictRequirement[] = [];
    const lines = text.split('\n');
    let inTable = false;
    let colMap: ColMap | null = null;

    for (const line of lines) {
        const trimmed = line.trim();
        // Section boundary (task 0714 R3): a markdown heading after the requirement table
        // opened closes it — mirrors extractAcceptanceCriteria (task 0590) so a following
        // `### SECUA Review` table cannot add requirement rows or move the aggregate
        // verdict. Must run before the non-table guard below, which would otherwise
        // swallow the heading before the flag could ever reset.
        if (inTable && /^#{1,6}\s/.test(trimmed)) {
            inTable = false;
            colMap = null;
            continue;
        }
        if (!trimmed.startsWith('|')) continue;

        const cells = splitTableCells(trimmed);

        // Detect header row: first cell must be id-like
        if (!inTable && cells.length >= 2) {
            const h0 = (cells[0] ?? '').toLowerCase().trim();
            const h0IsId =
                h0.includes('req') ||
                h0 === 'requirement' ||
                h0 === 'r#' ||
                h0 === 'r' ||
                h0 === 'item' ||
                /^r\d+$/.test(h0);
            if (h0IsId) {
                const statusIdx = cells.findIndex((c) => {
                    const x = c.toLowerCase().trim();
                    return x.includes('status') || x === 'state' || x === 'verdict';
                });
                if (statusIdx >= 0) {
                    const evidenceIdx = cells.findIndex((c) => c.toLowerCase().includes('evidence'));
                    colMap = {
                        id: 0,
                        status: statusIdx,
                        evidence: evidenceIdx >= 0 ? evidenceIdx : undefined,
                    };
                    inTable = true;
                    continue;
                }
            }
        }

        // Skip separator rows
        if (/^[-:]+$/.test(cells[0] ?? '')) continue;

        if (inTable && colMap && cells.length >= 2) {
            const first = (cells[0] ?? '').toLowerCase();
            const second = (cells[1] ?? '').toLowerCase();
            if (
                (first === 'ac' || first.includes('acceptance') || first === 'check' || first === 'name') &&
                (second.includes('status') || second === 'verdict')
            ) {
                inTable = false;
                colMap = null;
                continue;
            }
            const id = cells[colMap.id] ?? '';
            const statusRaw = (cells[colMap.status] ?? '').toUpperCase();
            const evidence = colMap.evidence !== undefined ? (cells[colMap.evidence] ?? '') : '';
            const status = normalizeStatus(statusRaw);
            if (status !== null && id.length > 0) {
                reqs.push({ id, status, evidence });
            }
        }
    }

    return reqs;
}

function normalizeStatus(raw: string): 'MET' | 'PARTIAL' | 'UNMET' | null {
    if (/\bMET\b/.test(raw)) return 'MET';
    if (/\bPARTIAL\b/.test(raw)) return 'PARTIAL';
    if (/\bUNMET\b/.test(raw)) return 'UNMET';
    return null;
}

/**
 * Split a markdown table row into cells, honoring the GFM cell escape: a pipe
 * preceded by a backslash (`\|` literal) is a pipe inside a cell, not a column
 * separator (task 0590 R2). Leading/trailing empty pieces from the outer pipes
 * are dropped exactly like the former `.split('|').filter(Boolean)`, so cell
 * indices are unchanged for every escape-free row.
 */
function splitTableCells(row: string): string[] {
    return row
        .split(/(?<!\\)\|/)
        .map((c) => c.replace(/\\\|/g, '|').trim())
        .filter(Boolean);
}

/**
 * Parse the AC table. Returns the accepted rows plus a description of any row that could not be
 * normalized, so the caller can surface a diagnostic instead of dropping it silently (0398 R6).
 */
function extractAcceptanceCriteria(text: string): { rows: VerdictAcceptanceCriteria[]; dropped: string[] } {
    const rows: VerdictAcceptanceCriteria[] = [];
    const dropped: string[] = [];
    const lines = text.split('\n');
    let inTable = false;

    for (const line of lines) {
        const trimmed = line.trim();
        // Section boundary (R1): a markdown heading after the AC table opened closes it.
        // Must run before the non-table guard below, which would otherwise swallow the
        // heading before the flag could ever reset.
        if (inTable && /^#{1,6}\s/.test(trimmed)) {
            inTable = false;
            continue;
        }
        if (!trimmed.startsWith('|')) continue;

        const cells = splitTableCells(trimmed);

        if (!inTable && cells.length >= 4) {
            const h0 = (cells[0] ?? '').toLowerCase();
            const h1 = (cells[1] ?? '').toLowerCase();
            const h2 = (cells[2] ?? '').toLowerCase();
            if ((h0 === 'ac' || h0.includes('acceptance')) && h1.includes('status') && h2.includes('evidence')) {
                inTable = true;
                continue;
            }
        }

        if (/^[-:]+$/.test(cells[0] ?? '')) continue;

        if (inTable && cells.length >= 3) {
            const id = cells[0] ?? '';
            const statusRaw = cells[1] ?? '';
            const evidenceTypeRaw = cells[2] ?? '';
            const status = normalizeAcceptanceCriteriaStatus(statusRaw);
            const evidenceType = normalizeEvidenceType(evidenceTypeRaw);
            // 0721 R2: a four-column row whose final evidence cell is empty splits
            // to three cells — retain it with `evidence: ''` instead of dropping it.
            // Three-cell rows are only treated as AC-shaped when their status cell
            // normalizes, so a foreign heading-less three-column table following the
            // AC table is skipped exactly as before.
            const acShaped = cells.length >= 4 || (id.length > 0 && status !== null);
            const evidence = cells[3] ?? '';
            if (acShaped && status !== null && evidenceType !== null && id.length > 0) {
                rows.push({ id, status, evidenceType, evidence });
            } else if (acShaped && id.length > 0) {
                // Task 0398 R6: never discard a row in silence. A dropped row used to look
                // identical to "no AC table", which is what cost three regeneration cycles.
                dropped.push(
                    evidenceType === null && status !== null
                        ? `${id} (unrecognised evidence type "${evidenceTypeRaw}")`
                        : `${id} (unrecognised status "${statusRaw}")`,
                );
            }
        }
    }

    return { rows, dropped };
}

function normalizeAcceptanceCriteriaStatus(raw: string): VerdictAcceptanceCriteria['status'] | null {
    const upper = raw.toUpperCase();
    if (/\bMET\b/.test(upper)) return 'MET';
    if (/\bPARTIAL\b/.test(upper)) return 'PARTIAL';
    if (/\bUNMET\b/.test(upper)) return 'UNMET';
    if (/\bN\/A\b/.test(upper) || /\bNA\b/.test(upper)) return 'N/A';
    return null;
}

function normalizeEvidenceTypeToken(normalized: string): VerdictAcceptanceCriteria['evidenceType'] | null {
    if (normalized === 'test') return 'test';
    if (normalized === 'command') return 'command';
    // `doc`/`docs`/`documentation` are the natural words an author reaches for on a
    // documentation scenario; before task 0398 R6 they normalized to null and the row was
    // dropped with no diagnostic, so the AC table silently came back empty.
    if (
        normalized === 'static-ref' ||
        normalized === 'static' ||
        normalized === 'doc' ||
        normalized === 'docs' ||
        normalized === 'documentation'
    ) {
        return 'static-ref';
    }
    if (normalized === 'manual-review' || normalized === 'manual') return 'manual-review';
    if (normalized === 'llm-judge' || normalized === 'judge') return 'llm-judge';
    if (normalized === 'n/a' || normalized === 'na') return 'n/a';
    return null;
}

// Compound evidence types ("test + command", 0568 R2) parse as the union of their parts.
// The field is single-valued, so the strongest executable evidence wins
// (mirrors applyAcceptanceCriteriaEvidenceRule's test/command preference).
const EVIDENCE_TYPE_PRECEDENCE = ['test', 'command', 'static-ref', 'manual-review', 'llm-judge', 'n/a'] as const;

function normalizeEvidenceType(raw: string): VerdictAcceptanceCriteria['evidenceType'] | null {
    const normalized = raw.toLowerCase().trim();
    const single = normalizeEvidenceTypeToken(normalized);
    if (single !== null) return single;
    const tokens = normalized
        .split(/[+,/]/)
        .map((part) => normalizeEvidenceTypeToken(part.trim()))
        .filter((token) => token !== null);
    if (tokens.length < 2 || tokens.length !== normalized.split(/[+,/]/).filter((p) => p.trim()).length) {
        // Some component is not a known token → drop loudly (0398 R6 ac-row-dropped check names it).
        return null;
    }
    return EVIDENCE_TYPE_PRECEDENCE.find((candidate) => tokens.includes(candidate)) ?? null;
}

const EXEMPTION_TAG_RE = /\[(?:advisory|non-core|non-behavior|docs-only|doc-only)\]/i;

/** Canonical identity key stored for an author-tagged AC item (`id:AC1`, 1619 R2). */
const acExemptionIdKey = (id: string): string => `id:${id}`;

/**
 * Normalized titles of the task file's AC items that carry an evidence-rule exemption tag,
 * plus the canonical identity key (`id:AC1`) of tagged numbered items (checkbox ids and
 * `Scenario: AC1` titles). Only these may relax the executable-evidence rule (owner decision on
 * PR #10, P2). The identity key exists because normalizeTitle strips a bare `AC1` to the empty
 * string, which matches no title key.
 */
export function taskAcExemptions(taskAcceptanceCriteria: string): Set<string> {
    const exempt = new Set<string>();
    const lines = taskAcceptanceCriteria.split('\n');
    const checklistIds = new Map<number, string>();
    for (const item of parseChecklist(taskAcceptanceCriteria)) {
        if (item.requirementId?.startsWith('AC')) checklistIds.set(item.line, item.requirementId);
    }
    for (const [index, line] of lines.entries()) {
        if (!EXEMPTION_TAG_RE.test(line)) continue;
        const item = line.replace(/^\s*(?:[-*+]|\d+[.)])\s*(?:\[[ xX]\]\s*)?/, '');
        const key = normalizeTitle(item);
        if (key !== '') exempt.add(key);
        const checklistId = checklistIds.get(index + 1);
        if (checklistId !== undefined) exempt.add(acExemptionIdKey(checklistId));
        const scenarioId = /^\s*Scenario(?: Outline)?:\s*(AC\d+)\b/i.exec(line)?.[1];
        if (scenarioId !== undefined) exempt.add(acExemptionIdKey(scenarioId));
    }
    return exempt;
}

/** Executable evidence types — the only types that satisfy the evidence rule. */
export function isExecutableEvidenceType(evidenceType: string | null | undefined): boolean {
    return evidenceType === 'test' || evidenceType === 'command';
}

function applyAcceptanceCriteriaEvidenceRule(
    rows: VerdictAcceptanceCriteria[],
    exempt: Set<string>,
): VerdictAcceptanceCriteria[] {
    return rows.map((row) => {
        if (
            row.status === 'MET' &&
            requiresExecutableEvidence(row.id, exempt) &&
            !isExecutableEvidenceType(row.evidenceType)
        ) {
            return { ...row, status: 'PARTIAL' };
        }
        return row;
    });
}

/** True unless the task file (not the answer) marks this AC item with an exemption tag. */
export function requiresExecutableEvidence(id: string, exempt: Set<string>): boolean {
    const canonical = /^AC\d+$/.test(id.trim()) ? id.trim() : undefined;
    if (canonical !== undefined && exempt.has(acExemptionIdKey(canonical))) return false;
    return !exempt.has(normalizeTitle(id));
}
/** Extract checks from the answer text. Always includes a task-check entry. */
/**
 * Parse the SECUA priority table (`| Priority | Dimension | Location | Finding |`) into semantic
 * check rows with the canonical severity vocabulary (D67 1634 R2).
 *
 * P1 -> blocker (FAIL), P2 -> major (PARTIAL), P3 -> minor and P4 -> advisory (nonblocking).
 * Rows whose Finding cell says "no findings" are informational and stay advisory.
 */
function extractSemanticFindings(text: string): VerdictCheck[] {
    const byPriority: Record<string, VerdictCheck['severity']> = {
        P1: 'blocker',
        P2: 'major',
        P3: 'minor',
        P4: 'advisory',
    };
    const findings: VerdictCheck[] = [];
    let inTable = false;
    let index = 0;
    for (const line of text.split('\n')) {
        const trimmed = line.trim();
        if (/^#{1,6}\s/.test(trimmed)) inTable = false;
        if (!trimmed.startsWith('|')) continue;
        const cells = splitTableCells(trimmed);
        if (cells.length >= 4) {
            const h0 = (cells[0] ?? '').toLowerCase();
            const h1 = (cells[1] ?? '').toLowerCase();
            if (h0 === 'priority' && (h1 === 'dimension' || h1 === 'severity')) {
                inTable = true;
                continue;
            }
        }
        if (!inTable || cells.length < 4 || /^[-:]+$/.test(cells[0] ?? '')) continue;
        const priority = /^P([1-4])\b/i.exec((cells[0] ?? '').trim())?.[1];
        if (priority === undefined) continue;
        const severity = byPriority[`P${priority}`];
        const finding = (cells[3] ?? '').trim();
        if (finding === '' || /^[—–-]$/.test(finding)) continue;
        index += 1;
        findings.push({
            name: `secua-finding:${index}:P${priority}`,
            status: severity === 'blocker' || severity === 'major' ? 'fail' : 'warn',
            ...(severity === undefined ? {} : { severity }),
            evidence: finding,
        });
    }
    return findings;
}

function extractChecks(
    _text: string,
    taskCheckPassed: boolean,
    requirements: VerdictRequirement[],
    acceptanceCriteria: VerdictAcceptanceCriteria[],
    droppedAcRows: string[] = [],
    exempt: Set<string> = new Set(),
): VerdictCheck[] {
    const checks: VerdictCheck[] = [
        {
            name: 'spur task check',
            status: taskCheckPassed ? 'pass' : 'fail',
            evidence: taskCheckPassed ? 'task check passed' : 'task check failed',
        },
    ];

    // Look for a checks table or named check lines
    const lines = _text.split('\n');
    let inChecks = false;
    for (const line of lines) {
        const trimmed = line.trim();
        if (/^#{1,6}\s/.test(trimmed)) inChecks = false;
        if (!trimmed.startsWith('|')) continue;
        const cells = splitTableCells(trimmed);
        if (cells.length >= 2) {
            const h0 = (cells[0] ?? '').toLowerCase();
            const h1 = (cells[1] ?? '').toLowerCase();
            if ((h0 === 'check' || h0 === 'name') && h1 === 'status') {
                inChecks = true;
                continue;
            }
            if (inChecks && cells.length >= 3 && !/^[-:]+$/.test(cells[0] ?? '')) {
                checks.push({
                    name: cells[0] ?? '',
                    status: (cells[1] ?? '').toLowerCase(),
                    evidence: cells[2] ?? '',
                });
            }
        }
    }

    if (droppedAcRows.length > 0) {
        checks.push({
            name: 'ac-row-dropped',
            status: 'fail',
            evidence:
                `${droppedAcRows.length} AC row(s) could not be parsed and were omitted from the verdict: ` +
                `${droppedAcRows.join('; ')}. Accepted evidence types: test, command, static-ref (aliases: ` +
                'static, doc, docs, documentation), manual-review, llm-judge, n/a. Accepted statuses: ' +
                'MET, PARTIAL, UNMET, N/A.',
        });
    }

    // 0721 R2: one bounded diagnostic naming every hollow MET row. The aggregate
    // rule (hollow MET → PARTIAL in aggregateVerifyVerdict) stays authoritative —
    // re-reading the emitted artifact reproduces the same PARTIAL without this row.
    const hollowMet = [
        ...requirements.filter((r) => r.status === 'MET' && r.evidence.trim() === '').map((r) => r.id),
        ...acceptanceCriteria.filter((r) => r.status === 'MET' && r.evidence.trim() === '').map((r) => r.id),
    ];
    if (hollowMet.length > 0) {
        checks.push({
            name: 'hollow-met-evidence',
            status: 'fail',
            severity: 'major',
            evidence:
                `${hollowMet.length} MET row(s) carry no recorded evidence and cannot support PASS: ` +
                `${hollowMet.join(', ')}. Re-run verify with populated evidence per row.`,
        });
    }

    // P2: an exemption tag the verifier wrote on its own row, but the task author did not
    // write on the AC item, is ignored for the evidence rule; name it so the author sees it.
    const answerOnlyTags = acceptanceCriteria
        .filter((row) => EXEMPTION_TAG_RE.test(row.id) && requiresExecutableEvidence(row.id, exempt))
        .map((row) => row.id);
    if (answerOnlyTags.length > 0) {
        checks.push({
            name: 'ac-exemption-not-in-task',
            status: 'warn',
            severity: 'advisory',
            evidence:
                `${answerOnlyTags.length} AC row(s) carry an evidence-rule exemption tag the task file does not: ` +
                `${answerOnlyTags.join('; ')}. Exemptions come only from the task's Acceptance Criteria; ` +
                'these rows still need test or command evidence.',
        });
    }

    if (acceptanceCriteria.length > 0) {
        const downgraded = acceptanceCriteria.filter(
            (row) =>
                row.status === 'PARTIAL' &&
                requiresExecutableEvidence(row.id, exempt) &&
                !isExecutableEvidenceType(row.evidenceType),
        );
        checks.push({
            name: downgraded.length > 0 ? 'evidence-rule-failed' : 'evidence-rule-pass',
            status: downgraded.length > 0 ? 'fail' : 'pass',
            evidence:
                downgraded.length > 0
                    ? `Executable evidence missing for: ${downgraded.map((row) => row.id).join(', ')}`
                    : 'All behavior-bearing AC rows have executable evidence or are explicitly non-behavioral.',
        });
    }

    return checks;
}

// ─── Batch aggregation (verifyall) ──────────────────────────────────────
//
// Batch verdict rollup for `/sp:dev-verify --all`. Extracted from agent-discretion
// prose (dev-operations.md §3a) into deterministic, tested code (task 0341).
// The single-task verdict union (PASS/PARTIAL/FAIL/UNKNOWN) is unchanged;
// NOT-STARTED is a verifyall-layer classification over task status.

/** Per-task outcome in a verifyall batch. NOT-STARTED is distinct from FAIL. */
export type BatchTaskOutcome = 'PASS' | 'PARTIAL' | 'FAIL' | 'NOT-STARTED' | 'UNKNOWN';

/** A single task's outcome within a verifyall batch. */
export interface BatchTaskResult {
    wbs: string;
    outcome: BatchTaskOutcome;
    /** Short reason string for the summary table (e.g. "task at status todo, no implementation to trace"). */
    reason?: string;
}

/** Aggregated batch verdict for verifyall. */
export interface BatchAggregation {
    /** Headline verdict over rolledUp only. UNKNOWN when nothing has been implemented yet. */
    verdict: VerdictAggregate;
    /** Tasks that contributed to the verdict (excludes NOT-STARTED). */
    rolledUp: BatchTaskResult[];
    /** Tasks classified NOT-STARTED — excluded from rollup, reported separately so the operator sees them. */
    notStarted: BatchTaskResult[];
    /** One-line summary, e.g. "3 PASS, 0 PARTIAL, 1 FAIL, 2 NOT-STARTED (excluded)". */
    summary: string;
}

/** Statuses that mean "not started yet" — implementation work has not begun (task 0341). */
const NOT_STARTED_STATUSES: Record<TaskStatus, boolean> = {
    backlog: true,
    todo: true,
    wip: false,
    testing: false,
    blocked: true, // blocked has no verifiable work yet — distinct from FAIL
    done: false,
    cancelled: false,
    // ADR-137: deprecated is retained-and-frozen — it never starts or advances, so it
    // carries no verifiable work to roll up. Excluded from the batch rollup like the
    // other not-started states rather than reported as a misleading FAIL.
    deprecated: true,
};

/**
 * Classify a single task's batch outcome from its lifecycle status and verify verdict.
 *
 * A task at `backlog` or `todo` reached via `--force` is NOT-STARTED — the verify
 * step had nothing implemented to trace, so FAIL would be misleading. Tasks at any
 * post-start status (`wip`/`testing`/`done`) use their own verify verdict.
 *
 * `blocked` is treated as NOT-STARTED: a blocked task has not produced verifiable
 * work, and reporting it as FAIL would conflate two distinct conditions.
 */
export function classifyTaskOutcome(
    taskStatus: TaskStatus | string,
    verdict: VerifyVerdict['verdict'] | string | undefined,
): BatchTaskOutcome {
    const status = String(taskStatus).toLowerCase() as TaskStatus;
    if (NOT_STARTED_STATUSES[status]) {
        return 'NOT-STARTED';
    }
    const v = String(verdict ?? 'UNKNOWN').toUpperCase();
    if (v === 'PASS' || v === 'PARTIAL' || v === 'FAIL') return v;
    return 'UNKNOWN';
}

/**
 * Aggregate per-task outcomes into a deterministic batch verdict.
 *
 * Rollup rule (mirrors single-task semantics, applied over rolledUp only):
 *   rolledUp empty (all NOT-STARTED)  → UNKNOWN  ("nothing implemented yet")
 *   any FAIL in rolledUp             → FAIL
 *   any PARTIAL in rolledUp (no FAIL) → PARTIAL
 *   all PASS                         → PASS
 *   otherwise (UNKNOWN present)       → PARTIAL  (cannot certify)
 *
 * NOT-STARTED tasks are excluded from the rollup but surfaced in `notStarted`
 * so the operator sees them in the summary. They never cause a FAIL.
 */
export function aggregateBatchVerdicts(results: BatchTaskResult[]): BatchAggregation {
    const notStarted = results.filter((r) => r.outcome === 'NOT-STARTED');
    const rolledUp = results.filter((r) => r.outcome !== 'NOT-STARTED');

    const counts = {
        PASS: rolledUp.filter((r) => r.outcome === 'PASS').length,
        PARTIAL: rolledUp.filter((r) => r.outcome === 'PARTIAL').length,
        FAIL: rolledUp.filter((r) => r.outcome === 'FAIL').length,
        UNKNOWN: rolledUp.filter((r) => r.outcome === 'UNKNOWN').length,
    };

    let verdict: BatchAggregation['verdict'];
    if (rolledUp.length === 0) {
        verdict = 'UNKNOWN';
    } else if (counts.FAIL > 0) {
        verdict = 'FAIL';
    } else if (counts.PARTIAL > 0 || counts.UNKNOWN > 0) {
        // UNKNOWN per-task rows cannot be certified — treat as PARTIAL at the batch level.
        verdict = 'PARTIAL';
    } else {
        verdict = 'PASS';
    }

    const summary = `${counts.PASS} PASS, ${counts.PARTIAL} PARTIAL, ${counts.FAIL} FAIL, ${notStarted.length} NOT-STARTED (excluded)`;

    return { verdict, rolledUp, notStarted, summary };
}
