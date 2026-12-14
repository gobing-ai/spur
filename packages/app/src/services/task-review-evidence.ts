/**
 * Review evidence — the attempt-bound proof a typed review handoff cites.
 *
 * The Markdown verify/review answer lets a reviewer *claim* evidence: the row says `test` and
 * the cell names a test, and nothing checks that the test exists in this attempt's captured
 * output or that the cited anchor still resolves (task 1589, F97 R1). This module owns the
 * host-side half of the fix: a manifest the pipeline captures *before* reviewer dispatch, and
 * validation that the reviewer's typed rows resolve to entries in it.
 *
 * Pure functions only. The caller supplies the tree digest (the quality gate's own capture),
 * the check receipt, and the captured gate log; nothing here spawns a process or reads disk.
 */

import { normalizeTitle } from '@gobing-ai/spur-domain';
import type { VerdictAcceptanceCriteria, VerdictCheck, VerdictRequirement } from './task-record';

// ─── Schema ─────────────────────────────────────────────────────────────

/** Schema tag of the host-owned evidence manifest at `.spur/run/<runId>-review-evidence.json`. */
export const REVIEW_EVIDENCE_SCHEMA_VERSION = 'review-evidence/v1';

/** Schema version of the typed reviewer answer at `.spur/run/<runId>-review-cert.json`. */
export const TYPED_REVIEW_CERT_SCHEMA_VERSION = 1;

/** What kind of observation a manifest entry records. */
export type ReviewEvidenceKind = 'gate' | 'test';

/** One host-observed fact the reviewer may cite. */
export interface ReviewEvidenceEntry {
    /** Stable manifest key the typed cert's `evidenceRefs` names. */
    id: string;
    kind: ReviewEvidenceKind;
    /** The command, or the test name, the observation belongs to. */
    source: string;
    /** The observed result: `PASS` for a gate row, `pass`/`fail` for a test row. */
    result: string;
    /** Receipt origin: the run whose gate PASS is being reused, when it is not this attempt. */
    originRunId?: string;
}

/** The attempt-bound evidence plane captured before reviewer dispatch. */
export interface ReviewEvidenceManifest {
    schemaVersion: 'review-evidence/v1';
    wbs: string;
    runId: string;
    /** The quality gate's git tree hash; a mismatch means the cited proof is stale. */
    treeDigest: string;
    capturedAt: string;
    entries: ReviewEvidenceEntry[];
}

/** One typed cert row: a declared criterion, its status, and the manifest refs that prove it. */
export interface TypedReviewRow {
    id: string;
    status: string;
    evidenceType?: string;
    evidenceRefs?: string[];
}

/** The typed reviewer answer (`.spur/run/<runId>-review-cert.json`). */
export interface TypedReviewCert {
    schemaVersion: number;
    wbs: string;
    runId: string;
    requirements: TypedReviewRow[];
    acceptanceCriteria: TypedReviewRow[];
    checks?: TypedReviewRow[];
}

/** A check receipt row as captured by `spur task gate` (only the fields validation needs). */
export interface CapturedReceiptRow {
    id: string;
    cmd: string;
    status: string;
}

// ─── Capture ────────────────────────────────────────────────────────────

/** Inputs for {@link captureReviewEvidence} — everything is already-read text, no I/O. */
export interface CaptureReviewEvidenceInput {
    wbs: string;
    runId: string;
    /** `captureGateGitTree(cwd)`'s tree, or `''` when the capture failed (fail-closed downstream). */
    treeDigest: string;
    /** The full-tier check receipt rows, or `null` when no receipt was written. */
    receipt: { runId?: string; checks: CapturedReceiptRow[] } | null;
    /** The captured gate log text, or `null` when the gate never wrote one. */
    gateLogText: string | null;
    capturedAt?: string;
}

/** Upper bound on captured test entries — a pathological log must not inflate the manifest. */
const MAX_TEST_ENTRIES = 2000;

/** Gate receipt rows → manifest entries. A missing receipt is recorded, never silently omitted. */
function gateEntries(receipt: CaptureReviewEvidenceInput['receipt']): ReviewEvidenceEntry[] {
    if (receipt === null || receipt.checks.length === 0) {
        return [{ id: 'gate:missing', kind: 'gate', source: '(no check receipt)', result: 'missing' }];
    }
    return receipt.checks.map((row) => {
        const entry: ReviewEvidenceEntry = {
            id: `gate:${row.id}`,
            kind: 'gate',
            source: row.cmd,
            result: row.status,
        };
        if (receipt.runId !== undefined && receipt.runId !== '') entry.originRunId = receipt.runId;
        return entry;
    });
}

/**
 * Extract named test results from captured gate output.
 *
 * The gate receipt proves the recorded *command* ran; it never proves a named test passed. A
 * reviewer claiming `test` evidence must therefore cite a row captured here — the `(pass)` /
 * `(fail)` lines the runner emitted — and nothing else.
 */
export function captureTestEntries(gateLogText: string | null): ReviewEvidenceEntry[] {
    if (gateLogText === null) return [];
    const entries: ReviewEvidenceEntry[] = [];
    const seen = new Set<string>();
    for (const line of gateLogText.split('\n')) {
        const match = /^\s*\((pass|fail)\)\s+(.+?)(?:\s+\[\d+(?:\.\d+)?m?s\])?\s*$/.exec(line);
        if (match === null) continue;
        const result = match[1] === 'pass' ? 'pass' : 'fail';
        const name = (match[2] ?? '').trim();
        if (name === '') continue;
        const id = `test:${name}`;
        // A flaky suite prints both rows for one name; the failing one is the honest record.
        const existing = entries.find((e) => e.id === id);
        if (existing !== undefined) {
            if (result === 'fail') existing.result = 'fail';
            continue;
        }
        if (seen.size >= MAX_TEST_ENTRIES) break;
        seen.add(id);
        entries.push({ id, kind: 'test', source: name, result });
    }
    return entries;
}

/**
 * Build the attempt-bound manifest the reviewer cites. Entries are the gate receipt rows plus
 * every named test result present in the captured gate log.
 */
export function captureReviewEvidence(input: CaptureReviewEvidenceInput): ReviewEvidenceManifest {
    return {
        schemaVersion: REVIEW_EVIDENCE_SCHEMA_VERSION,
        wbs: input.wbs,
        runId: input.runId,
        treeDigest: input.treeDigest,
        capturedAt: input.capturedAt ?? new Date().toISOString(),
        entries: [...gateEntries(input.receipt), ...captureTestEntries(input.gateLogText)],
    };
}

// ─── Typed cert parsing ─────────────────────────────────────────────────

/**
 * Parse a typed reviewer answer. Returns `null` when the text is not the typed shape — the
 * caller then keeps the legacy Markdown path. A text that *is* typed but malformed returns a
 * cert-shaped object with empty tables so validation fails closed instead of falling back.
 */
export function parseTypedReviewCert(text: string): TypedReviewCert | null {
    const trimmed = text.trim();
    if (!trimmed.startsWith('{')) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(trimmed);
    } catch {
        // JSON-looking typed input that does not parse must not be rescued by the Markdown path.
        return {
            schemaVersion: TYPED_REVIEW_CERT_SCHEMA_VERSION,
            wbs: '',
            runId: '',
            requirements: [],
            acceptanceCriteria: [],
        };
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.runId !== 'string' && !Array.isArray(record.requirements)) return null;
    const rows = (value: unknown): TypedReviewRow[] => {
        if (!Array.isArray(value)) return [];
        return value
            .filter((row): row is TypedReviewRow => row !== null && typeof row === 'object')
            .map((row) => {
                const r = row as unknown as Record<string, unknown>;
                const out: TypedReviewRow = { id: String(r.id ?? ''), status: String(r.status ?? '') };
                if (typeof r.evidenceType === 'string') out.evidenceType = r.evidenceType;
                if (Array.isArray(r.evidenceRefs)) out.evidenceRefs = r.evidenceRefs.map((ref) => String(ref));
                return out;
            });
    };
    return {
        schemaVersion: Number(record.schemaVersion ?? 0),
        wbs: String(record.wbs ?? ''),
        runId: String(record.runId ?? ''),
        requirements: rows(record.requirements),
        acceptanceCriteria: rows(record.acceptanceCriteria),
        checks: rows(record.checks),
    };
}

// ─── Declared criteria ──────────────────────────────────────────────────

/** The task's own declared identities, read from its Requirements / Acceptance Criteria sections. */
export interface DeclaredCriteria {
    /** Canonical requirement ids (`R1`, `R2`, …). */
    requirements: string[];
    /** Canonical AC ids (`AC1`, `AC2`, …). */
    acceptanceCriteria: string[];
    /** Normalized AC titles → canonical id, for feature-scenario alias rows. */
    acTitles: Map<string, string>;
}

const CHECKLIST_ID_RE = /^\s*(?:[-*+]|\d+[.)])\s*(?:\[[ xX]\]\s*)?(R\d+|AC\d+)\b/;

/** Parse declared `R<n>` / `AC<n>` identities out of a task's section text. */
export function declaredCriteria(requirementsText: string, acceptanceCriteriaText: string): DeclaredCriteria {
    const requirements: string[] = [];
    for (const line of requirementsText.split('\n')) {
        const match = CHECKLIST_ID_RE.exec(line);
        if (match?.[1] !== undefined && !requirements.includes(match[1])) requirements.push(match[1]);
    }
    const acceptanceCriteria: string[] = [];
    const acTitles = new Map<string, string>();
    for (const line of acceptanceCriteriaText.split('\n')) {
        const match = CHECKLIST_ID_RE.exec(line);
        if (match?.[1] === undefined) continue;
        const id = match[1];
        if (!acceptanceCriteria.includes(id)) acceptanceCriteria.push(id);
        const title = normalizeTitle(
            line.replace(/^\s*(?:[-*+]|\d+[.)])\s*(?:\[[ xX]\]\s*)?(?:AC\d+|R\d+)\s*[-–—]?\s*/, ''),
        );
        if (title !== '') acTitles.set(title, id);
    }
    return { requirements, acceptanceCriteria, acTitles };
}

/**
 * Canonicalize a row id to the task's own identity space.
 *
 * `AC-3`, `AC3 — <title>` and `ac3` all mean `AC3`; a bare scenario key is matched against the
 * declared AC titles so a feature-scenario alias still proves its task box (mirrors
 * `acRowProves` in task-record.ts, which owns the Markdown path).
 */
export function canonicalRowId(id: string, declared: DeclaredCriteria): string | null {
    const ordinal = /^(AC|R)-(\d+)\s*$/.exec(id.trim());
    if (ordinal !== null) return `${ordinal[1] === 'R' ? 'R' : 'AC'}${ordinal[2]}`;
    const match = /^(AC|R)-?(\d+)\b/.exec(id.trim());
    if (match !== null) return `${match[1] === 'R' ? 'R' : 'AC'}${match[2]}`;
    const title = normalizeTitle(id);
    if (title === '') return null;
    const aliased = declared.acTitles.get(title);
    if (aliased !== undefined) return aliased;
    const bare = title.replace(/^r\d+\s*—\s*/, '');
    return declared.acTitles.get(bare) ?? null;
}

// ─── Validation ─────────────────────────────────────────────────────────

/** Inputs for {@link validateTypedReview}. */
export interface ValidateTypedReviewInput {
    cert: TypedReviewCert;
    manifest: ReviewEvidenceManifest | null;
    /** The tree digest captured *now*; differing from the manifest's means the proof is stale. */
    currentTreeDigest: string;
    declared: DeclaredCriteria;
    /** The task's `## Acceptance Criteria` text — the only source of evidence-rule exemptions. */
    taskAcceptanceCriteria: string;
    /** True when a repo-root-relative `path:line` anchor resolves in this tree. */
    resolveSourceRef: (ref: string) => boolean;
}

/** The validated projection: verdict rows for the shared aggregate, plus every rejection. */
export interface TypedReviewValidation {
    requirements: VerdictRequirement[];
    acceptanceCriteria: VerdictAcceptanceCriteria[];
    checks: VerdictCheck[];
    /** Machine-readable rejection codes (`duplicate-id:R1`, `foreign-ref:test:x`, …). */
    rejections: string[];
}

const EVIDENCE_TYPES = ['test', 'command', 'static-ref', 'manual-review', 'llm-judge', 'n/a'] as const;

/** Normalize a typed row's evidence type; unknown tokens are rejected, never guessed. */
function evidenceTypeOf(row: TypedReviewRow): string | null {
    if (row.evidenceType === undefined) return null;
    const normalized = row.evidenceType.toLowerCase().trim();
    return (EVIDENCE_TYPES as readonly string[]).includes(normalized) ? normalized : null;
}

/**
 * Validate a typed reviewer answer against this attempt's captured evidence.
 *
 * Rejections are returned rather than thrown: a rejected submission is a non-PASS review
 * attempt, not a crash, and the pipeline still needs the row projection to record it.
 */
export function validateTypedReview(input: ValidateTypedReviewInput): TypedReviewValidation {
    const rejections: string[] = [];
    const { cert, manifest, declared } = input;

    // ── attempt identity ──
    if (manifest === null) {
        rejections.push('manifest-missing');
    } else {
        if (manifest.wbs !== cert.wbs) rejections.push(`manifest-wbs-mismatch:${manifest.wbs}!=${cert.wbs}`);
        if (cert.runId === '' || manifest.runId !== cert.runId) {
            rejections.push(`manifest-run-mismatch:${manifest.runId}!=${cert.runId}`);
        }
        if (input.currentTreeDigest === '' || manifest.treeDigest !== input.currentTreeDigest) {
            rejections.push('tree-changed');
        }
    }
    if (cert.schemaVersion !== TYPED_REVIEW_CERT_SCHEMA_VERSION) {
        rejections.push(`schema-version:${cert.schemaVersion}`);
    }

    const entries = new Map<string, ReviewEvidenceEntry>();
    for (const entry of manifest?.entries ?? []) entries.set(entry.id, entry);

    // ── rows ──
    const project = (rows: TypedReviewRow[], kind: 'requirement' | 'acceptanceCriteria') => {
        const out: Array<{ id: string; status: string; evidenceType?: string; evidence: string }> = [];
        const seen = new Set<string>();
        const declaredIds = kind === 'requirement' ? declared.requirements : declared.acceptanceCriteria;
        for (const row of rows) {
            const canonical = canonicalRowId(row.id, declared);
            if (canonical === null) {
                rejections.push(`unknown-id:${row.id}`);
                continue;
            }
            // Membership is only decidable when the task file named its identities.
            if (declaredIds.length > 0 && !declaredIds.includes(canonical)) {
                rejections.push(`unknown-id:${canonical}`);
                continue;
            }
            if (seen.has(canonical)) {
                rejections.push(`duplicate-id:${canonical}`);
                continue;
            }
            seen.add(canonical);

            const status = /^(MET|PARTIAL|UNMET|N\/A)$/i.exec(row.status.trim());
            const normalized = status?.[1]?.toUpperCase();
            // `N/A` is an AC-only verdict: a requirement is either proven or it is not.
            if (normalized === undefined || (kind === 'requirement' && normalized === 'N/A')) {
                rejections.push(`bad-status:${canonical}:${row.status}`);
                continue;
            }
            const evidenceType = evidenceTypeOf(row);
            if (row.evidenceType !== undefined && evidenceType === null) {
                rejections.push(`bad-evidence-type:${canonical}:${row.evidenceType}`);
                continue;
            }
            const refs = row.evidenceRefs ?? [];
            const rendered = resolveRefs(canonical, normalized, evidenceType, refs, entries, input, rejections);

            const projected: { id: string; status: string; evidenceType?: string; evidence: string } = {
                id: canonical,
                status: normalized as string,
                evidence: rendered,
            };
            if (evidenceType !== null) projected.evidenceType = evidenceType;
            out.push(projected);
        }
        return out;
    };

    const reqRows = project(cert.requirements, 'requirement');
    const acRows = project(cert.acceptanceCriteria, 'acceptanceCriteria');

    const requirements: VerdictRequirement[] = reqRows.map((row) => ({
        id: row.id,
        status: row.status as VerdictRequirement['status'],
        evidence: row.evidence,
    }));
    const acceptanceCriteria: VerdictAcceptanceCriteria[] = acRows.map((row) => ({
        id: row.id,
        status: row.status as VerdictAcceptanceCriteria['status'],
        evidenceType: row.evidenceType ?? 'n/a',
        evidence: row.evidence,
    }));

    const checks: VerdictCheck[] = [];
    if (rejections.length > 0) {
        // A blocker dominates the aggregate: a rejected submission is never PASS, even when an
        // older artifact with a PASS verdict is still on disk (F97 R1/R2).
        checks.push({
            name: 'typed-review-rejected',
            status: 'fail',
            severity: 'blocker',
            evidence: `${rejections.length} typed review submission defect(s): ${rejections.join('; ')}`,
        });
    }
    return { requirements, acceptanceCriteria, checks, rejections };
}

/**
 * Render one row's evidence cell from resolved manifest observations, collecting rejections.
 *
 * The reviewer names manifest ids; the *observation* in the rendered cell comes from the
 * manifest entry, so a row can never assert proof its evidence plane does not hold.
 */
function resolveRefs(
    id: string,
    status: string,
    evidenceType: string | null,
    refs: string[],
    entries: Map<string, ReviewEvidenceEntry>,
    input: ValidateTypedReviewInput,
    rejections: string[],
): string {
    if (status !== 'MET' || refs.length === 0) {
        if (status === 'MET' && requiresProof(evidenceType)) rejections.push(`missing-proof:${id}`);
        return refs.length > 0 ? refs.join(', ') : '';
    }

    const rendered: string[] = [];
    for (const ref of refs) {
        if (ref.startsWith('test:')) {
            const entry = entries.get(ref);
            if (entry === undefined) {
                // The named-test claim whose only captured proof is the aggregate gate PASS.
                rejections.push(`foreign-ref:${ref}`);
                continue;
            }
            if (entry.result !== 'pass') {
                rejections.push(`ref-not-passing:${ref}`);
                continue;
            }
            if (evidenceType !== 'test') rejections.push(`ref-kind-mismatch:${id}:${ref}`);
            rendered.push(`${entry.source} (${entry.result})`);
            continue;
        }
        if (ref.startsWith('gate:') || ref.startsWith('command:')) {
            const entry = entries.get(ref);
            if (entry === undefined) {
                rejections.push(`foreign-ref:${ref}`);
                continue;
            }
            if (entry.result.toUpperCase() !== 'PASS') {
                rejections.push(`ref-not-passing:${ref}`);
                continue;
            }
            if (evidenceType === 'test') {
                // A generic gate PASS can never stand in for a named test result.
                rejections.push(`named-test-without-captured-result:${id}`);
                continue;
            }
            if (evidenceType !== 'command') rejections.push(`ref-kind-mismatch:${id}:${ref}`);
            rendered.push(`${entry.source} (${entry.result})`);
            continue;
        }
        if (evidenceType === 'static-ref' || /^[\w./-]+\.[A-Za-z]+:\d+$/.test(ref)) {
            if (!input.resolveSourceRef(ref)) {
                rejections.push(`source-unresolved:${ref}`);
                continue;
            }
            if (evidenceType !== 'static-ref') rejections.push(`ref-kind-mismatch:${id}:${ref}`);
            rendered.push(ref);
            continue;
        }
        rejections.push(`unknown-ref:${id}:${ref}`);
    }
    if (rendered.length === 0 && requiresProof(evidenceType)) rejections.push(`missing-proof:${id}`);
    return rendered.join(', ');
}

/** Types that assert an executable or in-tree observation and therefore need a resolving ref. */
function requiresProof(evidenceType: string | null): boolean {
    return evidenceType === 'test' || evidenceType === 'command' || evidenceType === 'static-ref';
}
