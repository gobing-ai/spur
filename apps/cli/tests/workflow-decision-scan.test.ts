/**
 * Workflow decision-placement scan (task 1098 R4, design §4 "keep-deterministic"; task
 * 1606 R1 moved the rescue onto the native `kind: decide`).
 *
 * The workflows that own deterministic status checks must not carry a shell
 * `decision run` invocation, and `kind: decide` may appear exactly once — in
 * the single allowlisted rescue-only step in history-anatomy's validate state
 * (shared-workflow layer). The rescue stays deterministic-first by
 * construction: a writer shell copies the validation artifact into the
 * decide's evidence file ONLY while the artifact is undecidable and leaves it
 * 0 bytes otherwise, so `skipWhenEvidenceEmpty` makes no maker call on a
 * verdict that normalization already settled or that a FAIL line already
 * decided (AC1). The model-only PASS rule lives in the verdict append.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Repo root: apps/cli/tests → apps/cli → repo. */
const REPO_ROOT = join(import.meta.dir, '..', '..', '..');

/** Workflows whose status checks are deterministic by design (R4 list). */
const DETERMINISTIC_STATUS_WORKFLOWS = [
    'wrapup-pipeline.yaml',
    // 1246 R5: feature-verification.yaml is retired; 1251 R1 retired pr-review.yaml and
    // wayfinder-resolution.yaml.
    'history-anatomy.yaml',
] as const;

/** The one workflow allowed to carry the rescue, by basename. */
const RESCUE_WORKFLOW = 'history-anatomy.yaml';

function readWorkflow(name: string): string {
    const path = join(REPO_ROOT, 'config', 'workflows', name);
    expect(existsSync(path), `missing workflow ${name} at ${path}`).toBe(true);
    return readFileSync(path, 'utf-8');
}

/**
 * The enclosing step block for a match: from the last step boundary before
 * `at` (a `- kind:` item or a `- id:` state) to the next one after it.
 */
function enclosingStep(text: string, at: number): string {
    const boundary = /(^|\n)(\s*- (?:kind|id):)/g;
    let start = 0;
    let end = text.length;
    for (const match of text.matchAll(boundary)) {
        const lead = match[1] ?? '';
        const index = (match.index ?? 0) + lead.length;
        if (index >= at) {
            end = index;
            break;
        }
        start = index;
    }
    return text.slice(start, end);
}

describe('workflow decision placement scan (1098 R4)', () => {
    const workflows = new Map(DETERMINISTIC_STATUS_WORKFLOWS.map((name) => [name, readWorkflow(name)]));

    test('no shell `decision run` in any deterministic-status workflow', () => {
        for (const [name, text] of workflows) {
            expect(text, `${name} still shells out to \`decision run\``).not.toMatch(/decision\s+run\b/);
        }
    });

    test('`kind: decide` appears exactly once — the history-anatomy rescue step, with the rescue-only contract', () => {
        const hits: Array<{ workflow: string; index: number }> = [];
        for (const [name, text] of workflows) {
            for (const match of text.matchAll(/kind:\s*decide\b/g)) {
                hits.push({ workflow: name, index: match.index ?? 0 });
            }
        }
        expect(hits).toHaveLength(1);
        expect(hits[0]?.workflow).toBe(RESCUE_WORKFLOW);

        // The allowlisted step must carry the whole rescue contract: the
        // catalog id, the empty-evidence skip that replaced the shell FAIL
        // short-circuit (AC1 — no maker call on a deterministic verdict), and
        // the evidence file the writer fills only while the artifact is
        // undecidable.
        const step = enclosingStep(workflows.get(RESCUE_WORKFLOW) ?? '', hits[0]?.index ?? 0);
        expect(step).toContain('decision: anatomy-validation-verdict');
        expect(step).toContain('skipWhenEvidenceEmpty: true');
        expect(step).toMatch(/evidence:\s*\n\s*- \.spur\/run\/\$\{vars\.__runId\}-validation-ambiguous\.txt/);
    });
});

/**
 * Normalize-then-rescue ordering pin (task 1106 R1): the rescue in history-anatomy's validate
 * state may only run AFTER the normalization shell action, as the chain writer -> decide ->
 * append. Reordering the steps (or collapsing them back into one) flips the observable outcome
 * pinned here while the allowlist scan above stays green — the ADR-115 composition deviation
 * would lose its stated property silently.
 */
describe('history-anatomy normalize-then-rescue ordering pin (1106 R1)', () => {
    const TEXT = readWorkflow(RESCUE_WORKFLOW);

    /** The validate state block: from its `- id:` line to the next same-indent `- id:`. */
    function stateBlock(text: string, stateId: string): string {
        const start = text.indexOf(`  - id: ${stateId}\n`);
        expect(start, `missing state ${stateId}`).toBeGreaterThanOrEqual(0);
        const next = text.indexOf('\n  - id: ', start + 1);
        return text.slice(start, next === -1 ? text.length : next);
    }

    /** The `- kind:` action chunks inside a state block, in YAML order. */
    function actionChunks(block: string): string[] {
        const chunks: string[] = [];
        const boundary = /(^|\n)(\s*- kind:)/g;
        let start = -1;
        for (const match of block.matchAll(boundary)) {
            const index = (match.index ?? 0) + (match[1]?.length ?? 0);
            if (start >= 0) chunks.push(block.slice(start, index));
            start = index;
        }
        if (start >= 0) chunks.push(block.slice(start));
        return chunks;
    }

    /** Dedent the folded `command: >-` scalar of an action chunk into runnable shell. */
    function extractCommand(chunk: string): string {
        const marker = chunk.indexOf('command: >-');
        expect(marker).toBeGreaterThanOrEqual(0);
        const lines = chunk
            .slice(marker + 'command: >-'.length)
            .split('\n')
            .filter((line) => line.trim().length > 0);
        const indent = Math.min(...lines.map((line) => line.length - line.trimStart().length));
        return lines.map((line) => line.slice(indent)).join('\n');
    }

    const validate = actionChunks(stateBlock(TEXT, 'validate'));
    const isShell = (chunk: string): boolean => chunk.trimStart().startsWith('- kind: shell');
    // Content anchors, one match each: normalization moves an exact-line PASS to the end; the
    // writer copies the artifact into the evidence file; the append writes the verdict back.
    // 1608 R3: the three shells were rewritten under the ADR-115 cap — the normalize step is one
    // jq pass over the artifact, the writer copies literal paths, the append writes the same file.
    const normalize = validate.filter((chunk) => chunk.includes('map(select(. == "Verdict: PASS"))'));
    const writer = validate.filter(
        (chunk) =>
            isShell(chunk) &&
            chunk.includes('cp .spur/run/$__runId-validation.txt .spur/run/$__runId-validation-ambiguous.txt'),
    );
    const decide = validate.filter((chunk) => chunk.trimStart().startsWith('- kind: decide'));
    const append = validate.filter((chunk) => isShell(chunk) && chunk.includes('>> .spur/run/$__runId-validation.txt'));

    test('structural: the rescue chain writer -> decide -> append follows normalization', () => {
        for (const [label, chunks] of Object.entries({ normalize, writer, decide, append })) {
            expect(chunks, label).toHaveLength(1);
        }
        const position = (chunks: string[]): number => validate.indexOf(chunks[0] as string);
        expect(position(writer)).toBe(position(normalize) + 1);
        expect(position(decide)).toBe(position(writer) + 1);
        expect(position(append)).toBe(position(decide) + 1);
        // The decide reads exactly the file the writer leaves behind.
        expect(writer[0]).toContain('-validation-ambiguous.txt');
        expect(decide[0]).toContain('-validation-ambiguous.txt');
    });

    interface Outcome {
        lastLine: string;
        /** Size of the rescue's evidence file once the commands ran; -1 when it was never created. */
        evidenceBytes: number;
    }

    /** Run commands in the given order against a fixture validation artifact and decision row. */
    function runRescue(commands: string[], fixture: string, row?: string): Outcome {
        const tmp = mkdtempSync(join(tmpdir(), 'ha-rescue-'));
        try {
            const run = join(tmp, '.spur', 'run');
            mkdirSync(run, { recursive: true });
            const validation = join(run, 'r1-validation.txt');
            const evidence = join(run, 'r1-validation-ambiguous.txt');
            writeFileSync(validation, fixture);
            if (row !== undefined) writeFileSync(join(run, 'r1-anatomy-verdict.decision'), row);
            const env = { PATH: `/usr/bin:/bin:${join(Bun.which('jq') ?? '/usr/bin', '..')}`, __runId: 'r1' };
            for (const command of commands) {
                const proc = Bun.spawnSync(['/bin/sh', '-c', command], {
                    cwd: tmp,
                    env,
                    stdout: 'pipe',
                    stderr: 'pipe',
                });
                expect(proc.exitCode, proc.stderr.toString()).toBe(0);
            }
            const lines = readFileSync(validation, 'utf-8').trimEnd().split('\n');
            return {
                lastLine: lines[lines.length - 1] ?? '',
                evidenceBytes: existsSync(evidence) ? statSync(evidence).size : -1,
            };
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    }

    test('behavioral: a verdict normalization settles leaves the rescue evidence empty — a reorder does not', () => {
        const normalizeCommand = extractCommand(normalize[0] as string);
        const writerCommand = extractCommand(writer[0] as string);

        // Fixture A — PASS first line, prose last: in YAML order normalization moves the
        // PASS to the end and the writer finds nothing undecidable, so no maker is consulted.
        // In reversed order the writer copies the artifact first and the maker would be called.
        // A reorder flips the observable outcome.
        const inOrder = runRescue([normalizeCommand, writerCommand], 'Verdict: PASS\nprose\n');
        expect(inOrder.evidenceBytes).toBe(0);
        expect(inOrder.lastLine).toBe('Verdict: PASS');

        const reversed = runRescue([writerCommand, normalizeCommand], 'Verdict: PASS\nprose\n');
        expect(reversed.evidenceBytes).toBeGreaterThan(0);
    });

    test('behavioral: a deterministic FAIL leaves the rescue evidence empty, so it is never overturned', () => {
        const normalizeCommand = extractCommand(normalize[0] as string);
        const writerCommand = extractCommand(writer[0] as string);

        // Fixture B — a deterministic FAIL: the zero-FAIL guard keeps the evidence empty
        // BEFORE any maker call and nothing is appended.
        const failOrder = runRescue([normalizeCommand, writerCommand], 'Verdict: FAIL\nprose\n');
        expect(failOrder.evidenceBytes).toBe(0);
        expect(failOrder.lastLine).toBe('prose');
    });

    test('behavioral: only an undecidable artifact becomes the evidence, verbatim', () => {
        const normalizeCommand = extractCommand(normalize[0] as string);
        const writerCommand = extractCommand(writer[0] as string);

        const undecided = runRescue([normalizeCommand, writerCommand], 'some prose\n');
        expect(undecided.evidenceBytes).toBe('some prose\n'.length);
    });

    // The append pipes the decide's result row through jq; skip (not fail) where it is absent.
    test.skipIf(Bun.which('jq') === null)(
        'behavioral: the verdict append is model-only, defaults to FAIL, and stays silent on settled verdicts',
        () => {
            const writerCommand = extractCommand(writer[0] as string);
            const appendCommand = extractCommand(append[0] as string);
            const modelPass = '{"source":"model","value":"PASS","invocationId":"inv-1"}';

            // A fallback, a non-model source, a non-PASS value, a degraded (null-invocation)
            // row and a missing or malformed row all append the FAIL vocabulary (1489: the
            // hard-FAIL default lives in the command substitution, so a failed jq call too).
            const rows: Array<[string | undefined, string]> = [
                [modelPass, 'Verdict: PASS'],
                ['{"source":"default","value":"PASS","invocationId":"inv-1"}', 'Verdict: FAIL'],
                ['{"source":"model","value":"FAIL","invocationId":"inv-1"}', 'Verdict: FAIL'],
                ['{"value":"FAIL","invocationId":null}', 'Verdict: FAIL'],
                [undefined, 'Verdict: FAIL'],
            ];
            for (const [row, expected] of rows) {
                const result = runRescue([writerCommand, appendCommand], 'some prose\n', row);
                expect(result.lastLine, `row ${String(row)}`).toBe(expected);
            }

            // A settled verdict leaves the evidence empty, so even a model PASS row appends nothing.
            const silent = runRescue(
                [extractCommand(normalize[0] as string), writerCommand, appendCommand],
                'Verdict: FAIL\nprose\n',
                modelPass,
            );
            expect(silent.lastLine).toBe('prose');
        },
    );
});
