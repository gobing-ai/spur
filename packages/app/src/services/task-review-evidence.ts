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

import { parseChecklist } from '@gobing-ai/spur-domain';
import { z } from 'zod';
import { acRowProves, type VerdictAcceptanceCriteria, type VerdictCheck, type VerdictRequirement } from './task-record';
import {
    finalizeVerdictRows,
    isExecutableEvidenceType,
    requiresExecutableEvidence,
    taskAcExemptions,
} from './task-verdict';
import { CHECK_SEVERITIES, type VerdictAggregate } from './verify-verdict';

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
    /** Receipt tier the gate evidence came from (`full` | `light`); absent on pre-1634 manifests. */
    tier?: string;
}

/** One typed cert row: a declared criterion, its status, and the manifest refs that prove it. */
export interface TypedReviewRow {
    id: string;
    status: string;
    evidenceType?: string;
    evidenceRefs?: string[];
    /** Check rows only: canonical severity (`blocker` | `major` | `minor` | `advisory`). */
    severity?: string;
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
    /** The gate receipt rows (tier optional), or `null` when no receipt was written. */
    receipt: { runId?: string; tier?: string; checks: CapturedReceiptRow[] } | null;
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
        ...(input.receipt?.tier === undefined ? {} : { tier: input.receipt.tier }),
    };
}

// ─── Typed cert parsing ─────────────────────────────────────────────────

const typedReviewRowSchema = z.object({
    id: z.string(),
    status: z.string(),
    evidenceType: z.string().optional(),
    evidenceRefs: z.array(z.string()).optional(),
    severity: z.string().optional(),
});

const typedReviewCertSchema = z.object({
    schemaVersion: z.number(),
    wbs: z.string(),
    runId: z.string(),
    requirements: z.array(typedReviewRowSchema),
    acceptanceCriteria: z.array(typedReviewRowSchema),
    checks: z.array(typedReviewRowSchema).optional(),
});

/**
 * Parse a typed reviewer answer. Returns `null` when the text is not the typed shape — the
 * caller then keeps the legacy Markdown path. A text that *is* typed but malformed returns a
 * cert-shaped object with empty tables so validation fails closed instead of falling back.
 */
export function parseTypedReviewCert(text: string): TypedReviewCert | null {
    const trimmed = text.trim();
    if (!trimmed.startsWith('{')) return null;
    try {
        const parsed = typedReviewCertSchema.safeParse(JSON.parse(trimmed));
        if (parsed.success) return parsed.data;
    } catch {
        // The rejected typed projection below also covers unreadable JSON.
    }
    return {
        schemaVersion: 0,
        wbs: '',
        runId: '',
        requirements: [],
        acceptanceCriteria: [],
    };
}

// ─── Declared criteria ──────────────────────────────────────────────────

/** The task's own declared identities, read from its Requirements / Acceptance Criteria sections. */
export interface DeclaredCriteria {
    /** Canonical requirement ids (`R1`, `R2`, …). */
    requirements: string[];
    /** Canonical AC ids (`AC1`, `AC2`, …). */
    acceptanceCriteria: string[];
    acItems: ReturnType<typeof parseChecklist>;
    scenarioTitles: readonly string[];
}

/** Parse declared `R<n>` / `AC<n>` identities out of a task's section text. */
export function declaredCriteria(
    requirementsText: string,
    acceptanceCriteriaText: string,
    scenarioTitles: readonly string[] = [],
): DeclaredCriteria {
    const requirements = parseChecklist(requirementsText).flatMap(({ requirementId }) =>
        requirementId?.startsWith('R') ? [requirementId] : [],
    );
    const acItems = parseChecklist(acceptanceCriteriaText);
    // Task-local Gherkin ACs carry their identity in the `Scenario:` title
    // (`Scenario: AC1 — … (req: R1)`), the preferred form in ac-style-guide.md;
    // checkbox rows and Scenario titles are the two declared AC forms.
    const scenarioAc = [...acceptanceCriteriaText.matchAll(/^\s*Scenario(?: Outline)?:\s*(AC\d+)\b/gim)].flatMap(
        (match) => (match[1] === undefined ? [] : [match[1]]),
    );
    const acceptanceCriteria = [
        ...acItems.flatMap(({ requirementId }) => (requirementId?.startsWith('AC') ? [requirementId] : [])),
        ...scenarioAc,
    ];
    return {
        requirements: [...new Set(requirements)],
        acceptanceCriteria: [...new Set(acceptanceCriteria)],
        acItems,
        scenarioTitles,
    };
}

/**
 * Canonicalize a row id to the task's own identity space.
 *
 * A feature scenario uses the same alias rules as the Testing projection, including
 * `AC-<n>` ordinals in feature order.
 */
export function canonicalRowId(id: string, declared: DeclaredCriteria): string | null {
    const key = id.trim();
    const ac = acRowProves(key, declared.acItems, declared.scenarioTitles);
    if (ac !== undefined && declared.acceptanceCriteria.includes(ac)) return ac;
    const requirement = /^R-?(\d+)\b/.exec(key);
    return requirement === null ? null : `R${requirement[1]}`;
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
    /**
     * Standalone certification (D67 1634): the attempt's gate evidence must come from a full-tier
     * receipt. The pipeline review path leaves this unset — its incremental (`DEFERRED`) light
     * receipt is the evidence the default deferQualityGate policy produces.
     */
    requireFullGate?: boolean;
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
    if (declared.requirements.length + declared.acceptanceCriteria.length === 0) {
        rejections.push('declared-criteria-missing');
    }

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

    // ── gate evidence is independent of the row claims (D67 1634 R2) ──
    // A missing or non-PASS receipt blocks the attempt even when every row is MET: a model's
    // all-MET table can never publish PASS over a red or absent gate observation.
    if (manifest !== null) {
        const gateEntries = manifest.entries.filter((entry) => entry.kind === 'gate');
        if (gateEntries.length === 0) rejections.push('gate-missing');
        for (const entry of gateEntries) {
            if (entry.id === 'gate:missing' || entry.result.toLowerCase() === 'missing') {
                rejections.push('gate-missing');
                continue;
            }
            if (entry.result.toUpperCase() !== 'PASS') rejections.push(`gate-not-passing:${entry.id}`);
        }
        if (input.requireFullGate === true && manifest.tier !== 'full') {
            rejections.push(`gate-not-full-tier:${manifest.tier ?? 'unknown'}`);
        }
    }

    const entries = new Map<string, ReviewEvidenceEntry>();
    for (const entry of manifest?.entries ?? []) entries.set(entry.id, entry);
    // The task file's own tags are the only exemption source — a cert-supplied tag never exempts.
    const exempt = taskAcExemptions(input.taskAcceptanceCriteria);

    // ── rows ──
    const project = (rows: TypedReviewRow[], kind: 'requirement' | 'acceptanceCriteria') => {
        const out: Array<{ id: string; status: string; evidenceType?: string; evidence: string }> = [];
        const seen = new Set<string>();
        const declaredIds = kind === 'requirement' ? declared.requirements : declared.acceptanceCriteria;
        for (const row of rows) {
            const requirementNumber = /^R-?(\d+)\b/.exec(row.id.trim())?.[1];
            const canonical =
                kind === 'requirement'
                    ? requirementNumber === undefined
                        ? null
                        : `R${requirementNumber}`
                    : canonicalRowId(row.id, declared);
            if (canonical === null) {
                rejections.push(`unknown-id:${row.id}`);
                continue;
            }
            if (!declaredIds.includes(canonical)) {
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
            if (
                kind === 'acceptanceCriteria' &&
                normalized === 'MET' &&
                requiresExecutableEvidence(canonical, exempt) &&
                !isExecutableEvidenceType(evidenceType)
            ) {
                rejections.push(`ac-evidence-type:${canonical}:expected test or command`);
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
        for (const id of declaredIds) {
            if (!seen.has(id)) rejections.push(`missing-id:${id}`);
        }
        return out.sort((a, b) => declaredIds.indexOf(a.id) - declaredIds.indexOf(b.id));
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

    // ── semantic check rows (D67 1634 R1/R2) ──
    // The typed cert's `checks` carry the review's own findings. They are projected with their
    // severity so the shared aggregate can block a PASS (blocker -> FAIL, major -> PARTIAL,
    // minor/advisory nonblocking); a malformed row is a rejection, never silently dropped.
    const projectedChecks: VerdictCheck[] = [];
    const seenChecks = new Set<string>();
    for (const row of cert.checks ?? []) {
        const name = row.id.trim();
        if (name === '') {
            rejections.push('check-missing-id');
            continue;
        }
        if (seenChecks.has(name)) {
            rejections.push(`duplicate-check-id:${name}`);
            continue;
        }
        seenChecks.add(name);
        const status = row.status.trim().toLowerCase();
        if (status !== 'pass' && status !== 'fail' && status !== 'warn') {
            rejections.push(`unknown-check-status:${name}:${row.status}`);
            continue;
        }
        if (row.evidenceType !== undefined && evidenceTypeOf(row) === null) {
            rejections.push(`bad-evidence-type:${name}:${row.evidenceType}`);
            continue;
        }
        const severityRaw = row.severity?.trim().toLowerCase();
        if (severityRaw !== undefined && !(CHECK_SEVERITIES as readonly string[]).includes(severityRaw)) {
            rejections.push(`unknown-severity:${name}:${row.severity}`);
            continue;
        }
        const refs = row.evidenceRefs ?? [];
        if (status !== 'pass' && refs.length === 0) {
            rejections.push(`missing-proof:${name}`);
            continue;
        }
        const rendered = resolveCheckRefs(name, refs, entries, input, rejections);
        const check: VerdictCheck = { name, status, evidence: rendered };
        if (severityRaw !== undefined) check.severity = severityRaw as VerdictCheck['severity'];
        projectedChecks.push(check);
    }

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
    checks.push(...projectedChecks);
    return { requirements, acceptanceCriteria, checks, rejections };
}

/**
 * Resolve a semantic check row's evidence references against the attempt manifest.
 *
 * A cited observation must exist in this attempt's evidence plane (`foreign-ref` otherwise), and
 * a source anchor must resolve in this tree (`source-unresolved` otherwise) — the same provenance
 * rule the coverage rows obey.
 */
function resolveCheckRefs(
    name: string,
    refs: string[],
    entries: Map<string, ReviewEvidenceEntry>,
    input: ValidateTypedReviewInput,
    rejections: string[],
): string {
    const rendered: string[] = [];
    for (const ref of refs) {
        if (ref.startsWith('test:') || ref.startsWith('gate:') || ref.startsWith('command:')) {
            const entry = entries.get(ref);
            if (entry === undefined) {
                rejections.push(`foreign-ref:${ref}`);
                continue;
            }
            rendered.push(`${entry.source} (${entry.result})`);
            continue;
        }
        if (/^[\w@./-]+\.[A-Za-z]+:\d+$/.test(ref)) {
            if (!input.resolveSourceRef(ref)) {
                rejections.push(`source-unresolved:${ref}`);
                continue;
            }
            rendered.push(ref);
            continue;
        }
        rejections.push(`unknown-ref:${name}:${ref}`);
    }
    return rendered.join(', ');
}

/** Inputs for {@link certifyStandaloneVerification} — the typed path without the gate-mode option. */
export interface StandaloneCertificationInput extends Omit<ValidateTypedReviewInput, 'requireFullGate'> {
    /** `spur task check` outcome for this tree; a failed check can never certify PASS. */
    taskCheckPassed: boolean;
}

/** The standalone certification outcome: the shared aggregate plus the row projection. */
export interface StandaloneCertificationResult extends TypedReviewValidation {
    verdict: VerdictAggregate;
}

/**
 * Standalone verification certification (D67 1634 R1/R2): the smallest shared seam over existing
 * operations. It composes {@link validateTypedReview} (attempt/tree/criteria identity, gate
 * evidence, projected semantic findings) with the shared aggregate, requiring the gate evidence to
 * be a full-tier receipt — a light/deferred receipt is evidence, never standalone full-gate proof.
 * The task-pipeline review caller keeps `validateTypedReview` without `requireFullGate`.
 */
export function certifyStandaloneVerification(input: StandaloneCertificationInput): StandaloneCertificationResult {
    const validation = validateTypedReview({ ...input, requireFullGate: true });
    const finalized = finalizeVerdictRows({
        requirements: validation.requirements,
        acceptanceCriteria: validation.acceptanceCriteria,
        taskAcceptanceCriteria: input.taskAcceptanceCriteria,
        taskCheckPassed: input.taskCheckPassed,
        checks: validation.checks,
    });
    return {
        verdict: finalized.verdict,
        requirements: finalized.requirements,
        acceptanceCriteria: finalized.acceptanceCriteria ?? [],
        checks: validation.checks,
        rejections: validation.rejections,
    };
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
    if ((status !== 'MET' && status !== 'PARTIAL') || refs.length === 0) {
        if (status === 'MET' && requiresProof(evidenceType)) rejections.push(`missing-proof:${id}`);
        return '';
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
