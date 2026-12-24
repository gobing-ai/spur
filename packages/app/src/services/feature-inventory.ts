/**
 * Requirement-inventory ↔ AC coverage check (task 1004 R1, ported from the deleted
 * the idea-pipeline coverage-checker script).
 *
 * Cross-checks the `## Requirement inventory` section of an idea-evaluation report
 * against the `# covers: I<n>, ...` comment lines of the feature's acceptance
 * criteria: every inventory item that is not explicitly `[deferred: ...]` must be
 * covered by at least one scenario. An `[unclear: ...]` marker does not exempt an
 * item — it still demands coverage or an explicit deferral. A missing or empty
 * inventory section is an error.
 *
 * Pure functions over report/AC text — no filesystem, no subprocesses.
 */

import { FINDING_CODES } from './finding-codes';
import type { CheckFindings } from './planning-check-base';

/** `- **I3** — ask text` / `- I3. ask text` — the R3 inventory item form. */
const INVENTORY_ITEM_RE = /^\s*[-*]\s+\**I(\d+)\**\s*[.:—-]?\s+(.*)$/;

/** `# covers: I1, I3` — the R4 scenario coverage comment. */
const COVERS_RE = /^\s*#\s*covers:\s*(.+)$/i;

/** Scenario header — the anchor a covers-comment attaches to. */
const SCENARIO_RE = /^\s*Scenario(?:\s+Outline)?:/;

/** `[deferred: excluded — <reason>]` — operator-ruled-out item (em dash, en dash or hyphen). */
const DEFERRED_EXCLUDED_RE = /\[\s*deferred\s*:\s*excluded\s*[—–-]\s*([^\]]+)\]/i;

/** `[deferred: follow-up — <title>]` or a bare `[deferred: <x>]` — bare counts as follow-up. */
const DEFERRED_FOLLOWUP_RE = /\[\s*deferred\s*:\s*(?:follow-up\s*[—–-]\s*)?([^\]]+)\]/i;

/** Deferral disposition carried per deferred inventory id (1434 R1). */
export interface InventoryDisposition {
    kind: 'excluded' | 'follow-up';
    /** Trimmed captured reason (excluded) or title/text (follow-up). */
    text: string;
}

/** Body of one report section: the lines after its heading up to the next heading, or null when absent. */
function reportSection(report: string, title: string): string | null {
    const lines = report.split('\n');
    const start = lines.findIndex(
        (line) => /^#{1,6}/.test(line) && line.replace(/^#+/, '').trim().toLowerCase() === title.toLowerCase(),
    );
    if (start === -1) return null;
    const length = lines.slice(start + 1).findIndex((line) => /^#{1,6}\s/.test(line));
    return lines.slice(start + 1, length === -1 ? undefined : start + 1 + length).join('\n');
}

/**
 * Inventory ids from the report's `## Requirement inventory` section, split into
 * covered-owing (no `[deferred:` marker) and exempt (deferred) ids. An `[unclear:`
 * marker is informational — the item still owes coverage.
 *
 * 1434 R1: each deferred id also carries its disposition — excluded (with the reason)
 * or follow-up (with the title/text) — so the follow-up ledger check can reuse the
 * same parser instead of a second inventory walk.
 */
function parseInventory(report: string): {
    owing: Set<string>;
    deferred: Set<string>;
    dispositions: Map<string, InventoryDisposition>;
    hasSection: boolean;
} {
    const section = reportSection(report, 'Requirement inventory');
    if (section === null) {
        return { owing: new Set(), deferred: new Set(), dispositions: new Map(), hasSection: false };
    }
    const lines = section.split('\n');
    const owing = new Set<string>();
    const deferred = new Set<string>();
    const dispositions = new Map<string, InventoryDisposition>();
    for (let i = 0; i < lines.length; i++) {
        const match = INVENTORY_ITEM_RE.exec(lines[i] ?? '');
        if (match === null) continue;
        const id = `I${match[1]}`;
        // An item is a markdown paragraph, not one line: a hand-wrapped or formatter-wrapped
        // `[deferred: ...]` sits on a continuation line (observed 2026-10-13 — a deferred I14 was
        // reported "not covered by any AC scenario and is not [deferred:]"). Absorb the following
        // lines until the next item or heading before reading the markers.
        const body = [match[2] ?? ''];
        for (let j = i + 1; j < lines.length; j++) {
            const next = lines[j] ?? '';
            if (INVENTORY_ITEM_RE.test(next)) break;
            body.push(next);
        }
        const text = body.join('\n');
        if (/\[\s*deferred\s*:/i.test(text)) {
            deferred.add(id);
            const excluded = DEFERRED_EXCLUDED_RE.exec(text);
            if (excluded !== null) {
                dispositions.set(id, { kind: 'excluded', text: (excluded[1] ?? '').trim() });
            } else {
                const followUp = DEFERRED_FOLLOWUP_RE.exec(text);
                dispositions.set(id, { kind: 'follow-up', text: (followUp?.[1] ?? '').trim() });
            }
        } else {
            owing.add(id);
        }
    }
    return { owing, deferred, dispositions, hasSection: true };
}

/** Coverage map from the AC content: scenario-count per `I<n>` id. */
function parseCoverage(ac: string): Map<string, number> {
    const covered = new Map<string, number>();
    let inScenario = false;
    for (const line of ac.split('\n')) {
        if (SCENARIO_RE.test(line)) {
            inScenario = true;
            continue;
        }
        if (!inScenario) continue;
        const match = COVERS_RE.exec(line);
        if (match === null) continue;
        for (const raw of (match[1] ?? '').split(',')) {
            const id = raw.trim().toUpperCase();
            if (/^I\d+$/.test(id)) covered.set(id, (covered.get(id) ?? 0) + 1);
        }
    }
    return covered;
}

/**
 * Coverage findings for one feature: an error per uncovered non-deferred inventory
 * item, plus an error when the report lacks a `## Requirement inventory` section
 * (or it carries no items). Empty findings = fully covered.
 */
export function checkInventoryCoverage(reportText: string, acText: string): CheckFindings[] {
    const inventory = parseInventory(reportText);
    if (!inventory.hasSection || inventory.owing.size + inventory.deferred.size === 0) {
        return [
            {
                layer: 'L3',
                code: FINDING_CODES.INVENTORY_COVERAGE,
                severity: 'error',
                section: 'Requirements',
                message: 'inventory report has no `## Requirement inventory` items',
            },
        ];
    }
    const covered = parseCoverage(acText);
    const uncovered = [...inventory.owing].filter((id) => (covered.get(id) ?? 0) === 0).sort();
    return uncovered.map((id) => ({
        layer: 'L3' as const,
        code: FINDING_CODES.INVENTORY_COVERAGE,
        severity: 'error' as const,
        section: 'Requirements',
        message: `Requirement ${id} is not covered by any AC scenario and is not [deferred:]`,
    }));
}

/** Lowercased words; CJK text has no spaces, so each of its characters counts as one word. */
function words(text: string): string[] {
    return (
        text
            .toLowerCase()
            .match(
                /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{N}])+/gu,
            ) ?? []
    );
}

/** Statements of the operator's input: sentences and list lines, with a fenced block kept whole. */
function inputStatements(input: string): Array<{ text: string; fenced: boolean }> {
    return input.split(/^(```[\s\S]*?^```[^\n]*$)/m).flatMap((part) =>
        part.startsWith('```')
            ? [{ text: part, fenced: true }]
            : part
                  .split(/\n|(?<=[.!?;])\s+|(?<=[。！？；])/)
                  .map((text) => ({ text: text.trim(), fenced: false }))
                  .filter((statement) => statement.text !== ''),
    );
}

/**
 * Statements of the operator's input that the idea-evaluation report lost. Every statement must be
 * quoted in `## Requirement inventory`, or in `## Input context` when it asks for nothing. This is
 * the only point where the model-authored inventory meets the text it came from: each later gate
 * trusts the inventory, so an ask missing here would never be noticed again.
 *
 * ponytail: overlap heuristic — half of a statement's words must sit in a three-word run the report
 * repeats, and one run is enough for a fenced block. It proves the text was carried over, not that
 * its requirement was understood; the idea-eval review owns that judgement.
 */
export function findUncoveredInput(inputText: string, reportText: string): string[] {
    const quoted = new Set<string>();
    for (const title of ['Requirement inventory', 'Input context']) {
        const section = words(reportSection(reportText, title) ?? '');
        for (const run of [2, 3])
            for (let i = 0; i + run <= section.length; i++) quoted.add(section.slice(i, i + run).join(' '));
    }
    return inputStatements(inputText)
        .filter(({ text, fenced }) => {
            const statement = words(text);
            // A two-word ask ("Add tests.") must appear whole; one word is a list number or "Thanks.".
            const run = Math.min(3, statement.length);
            if (run < 2) return false;
            const covered = new Set<number>();
            for (let i = 0; i + run <= statement.length; i++) {
                if (quoted.has(statement.slice(i, i + run).join(' ')))
                    for (let at = i; at < i + run; at++) covered.add(at);
            }
            return fenced ? covered.size === 0 : covered.size * 2 < statement.length;
        })
        .map(({ text }) => text);
}

/** One row of `<runId>-idea-followups.json`, shaped by the feature-create shell gate (idea-pipeline.yaml). */
export interface FollowupLedgerRow {
    item: string;
    disposition: 'filed' | 'existing';
    featureId: string;
    title: string;
}

/** Outcome of the follow-up ledger completeness check (1434 R2). */
export interface FollowupLedgerResult {
    /** Error findings — any finding fails the handoff closed. */
    findings: CheckFindings[];
    /** Ledger rows that correctly file one follow-up item with a resolvable featureId. */
    filed: Array<{ item: string; featureId: string; title: string; disposition: string }>;
    /** Excluded inventory items with their reason (they must never be filed). */
    excluded: Array<{ item: string; reason: string }>;
}

/**
 * Follow-up ledger completeness (1434 R2): every follow-up inventory item must have
 * exactly one ledger row whose featureId resolves; excluded items must never be filed;
 * a row naming an id outside the inventory is unknown. `ledger` undefined (no ledger
 * file) behaves as an empty ledger — follow-up items then surface as `unfiled` (1434
 * R4 legacy runs). Pure over text/rows — no fs, no subprocesses.
 */
export function checkFollowupLedger(
    reportText: string,
    ledger: readonly FollowupLedgerRow[] | undefined,
    resolvable: ReadonlySet<string>,
): FollowupLedgerResult {
    const inventory = parseInventory(reportText);
    const rows = ledger ?? [];
    const rowsByItem = new Map<string, FollowupLedgerRow[]>();
    for (const row of rows) {
        const list = rowsByItem.get(row.item) ?? [];
        list.push(row);
        rowsByItem.set(row.item, list);
    }
    const finding = (message: string): CheckFindings => ({
        layer: 'L3',
        code: FINDING_CODES.FOLLOWUP_LEDGER,
        severity: 'error',
        section: 'Requirements',
        message: `follow-up ledger: ${message}`,
    });
    const findings: CheckFindings[] = [];
    const filed: FollowupLedgerResult['filed'] = [];
    const excluded: FollowupLedgerResult['excluded'] = [];
    // Only deferred items need ledger rows: owing items are this feature's own
    // requirements (covered by its AC), excluded items must never be filed.
    const ids = [...inventory.deferred].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    for (const id of ids) {
        const itemRows = rowsByItem.get(id) ?? [];
        const disposition = inventory.dispositions.get(id);
        if (disposition?.kind === 'excluded') {
            excluded.push({ item: id, reason: disposition.text });
            if (itemRows.length > 0) {
                findings.push(finding(`excluded item ${id} must not be filed but has a ledger row`));
            }
            continue;
        }
        if (itemRows.length === 0) {
            findings.push(finding(`follow-up item ${id} has no ledger row`));
        } else if (itemRows.length > 1) {
            findings.push(finding(`follow-up item ${id} has ${itemRows.length} ledger rows (exactly one required)`));
        } else {
            const row = itemRows[0] as FollowupLedgerRow;
            if (!resolvable.has(row.featureId)) {
                findings.push(
                    finding(`ledger row for ${id} names featureId "${row.featureId}" which does not resolve`),
                );
            } else {
                filed.push({ item: id, featureId: row.featureId, title: row.title, disposition: row.disposition });
            }
        }
    }
    for (const id of rowsByItem.keys()) {
        if (!inventory.owing.has(id) && !inventory.deferred.has(id)) {
            findings.push(finding(`ledger row names ${id} which is not in the requirement inventory`));
        }
    }
    return { findings, filed, excluded };
}
