import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import {
    parseReceiptStrict,
    readReceipt,
    readWorkItem,
    receiptPath,
    validateWorkItemReceipt,
    type WorkItem,
    type WorkItemReceipt,
    workItemPath,
    writeReceipt,
    writeWorkItem,
} from '../../src/workflow/receipt';

const TASK_FILE = 'docs/tasks5/1232_task.md';

const TASK_BODY = `### Background

Filled.

### Solution

Changed receipt.ts:12 to validate the receipt.
`;

function workdir(): string {
    return mkdtempSync(join(tmpdir(), 'spur-receipt-'));
}

function workItem(overrides: Partial<WorkItem> = {}): WorkItem {
    return {
        runId: 'run-1',
        state: 'implement',
        skill: 'sp-code-implementation',
        prompt: 'Implement task 1232',
        inputs: [{ path: TASK_FILE, kind: 'task' }],
        expectFiles: ['.spur/run/out.txt'],
        ownedSections: ['Solution'],
        ...overrides,
    };
}

function receipt(overrides: Partial<WorkItemReceipt> = {}): WorkItemReceipt {
    return {
        runId: 'run-1',
        state: 'implement',
        executor: 'host',
        outcome: 'done',
        startedAt: '2026-10-17T10:00:00.000Z',
        finishedAt: '2026-10-17T10:05:00.000Z',
        files: ['.spur/run/out.txt'],
        reason: null,
        ...overrides,
    };
}

/** Seed a workdir with the task file and the artifact the receipt claims. */
function seeded(): string {
    const dir = workdir();
    mkdirSync(dirname(join(dir, TASK_FILE)), { recursive: true });
    writeFileSync(join(dir, TASK_FILE), TASK_BODY, 'utf8');
    mkdirSync(dirname(join(dir, '.spur/run/out.txt')), { recursive: true });
    writeFileSync(join(dir, '.spur/run/out.txt'), 'implemented', 'utf8');
    return dir;
}

describe('work item', () => {
    test('writes and reads the §4.1 shape at one durable path per run', async () => {
        const dir = workdir();
        const fs = createNodeFileSystem(dir);
        const target = await writeWorkItem(fs, dir, workItem());

        expect(target).toBe(workItemPath(dir, 'run-1'));
        expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual(workItem());
        expect(await readWorkItem(fs, dir, 'run-1')).toEqual(workItem());
    });

    test('a second host pause overwrites the run work item — one current work item per run', async () => {
        const dir = workdir();
        const fs = createNodeFileSystem(dir);
        await writeWorkItem(fs, dir, workItem());
        await writeWorkItem(fs, dir, workItem({ state: 'review', prompt: 'Review task 1232' }));

        expect(await readWorkItem(fs, dir, 'run-1')).toEqual(workItem({ state: 'review', prompt: 'Review task 1232' }));
    });

    test('a missing or malformed work item reads as null instead of throwing', async () => {
        const dir = workdir();
        const fs = createNodeFileSystem(dir);
        expect(await readWorkItem(fs, dir, 'run-1')).toBeNull();

        mkdirSync(dirname(workItemPath(dir, 'run-1')), { recursive: true });
        writeFileSync(workItemPath(dir, 'run-1'), '{"runId":"run-1"}', 'utf8');
        expect(await readWorkItem(fs, dir, 'run-1')).toBeNull();
    });

    test('refuses to build a path from a run id that is not a single segment', () => {
        expect(() => workItemPath('/tmp/p', '../escape')).toThrow(/single path segment/);
        expect(() => receiptPath('/tmp/p', 'run-1', 'a/b')).toThrow(/single path segment/);
    });
});

describe('receipt', () => {
    test('writes the §4.2 shape at the run receipts path and reads it back', async () => {
        const dir = workdir();
        const fs = createNodeFileSystem(dir);
        const target = await writeReceipt(fs, dir, receipt());

        expect(target).toBe(receiptPath(dir, 'run-1', 'implement'));
        expect(await readReceipt(fs, dir, target)).toEqual(receipt());
    });

    test('reads a receipt from a path outside the run receipts dir — the host owns its file', async () => {
        const dir = workdir();
        const fs = createNodeFileSystem(dir);
        const staged = join(dir, '.spur', 'run', 'host-receipt.json');
        mkdirSync(dirname(staged), { recursive: true });
        writeFileSync(staged, JSON.stringify(receipt()), 'utf8');

        expect(await readReceipt(fs, dir, '.spur/run/host-receipt.json')).toEqual(receipt());
    });

    test('refuses canonical receipt writes through a run-directory symlink', async () => {
        const dir = workdir();
        const outside = mkdtempSync(join(tmpdir(), 'spur-receipt-write-outside-'));
        try {
            mkdirSync(join(dir, '.spur'), { recursive: true });
            symlinkSync(outside, join(dir, '.spur', 'run'));
            await expect(writeReceipt(createNodeFileSystem(dir), dir, receipt())).rejects.toThrow(/escapes/);
        } finally {
            rmSync(outside, { recursive: true, force: true });
        }
    });
});

describe('host receipt validation', () => {
    const fs = () => createNodeFileSystem();

    test('accepts a done receipt whose expectFiles exist and whose owned sections are written', async () => {
        const dir = seeded();
        const check = await validateWorkItemReceipt(fs(), dir, workItem(), receipt());
        expect(check).toEqual({ ok: true });
    });

    // Failure mode 1: the host never produced a receipt.
    test('refuses a missing receipt', async () => {
        const dir = seeded();
        const check = await validateWorkItemReceipt(fs(), dir, workItem(), null);
        expect(check.ok).toBe(false);
        expect(check.ok ? '' : check.error).toMatch(/receipt .*could not be read/);
    });

    // Failure mode 2: the receipt is for another run or state (stale).
    test('refuses a receipt from another run and one from another state', async () => {
        const dir = seeded();
        const otherRun = await validateWorkItemReceipt(fs(), dir, workItem(), receipt({ runId: 'run-2' }));
        expect(otherRun.ok).toBe(false);
        expect(otherRun.ok ? '' : otherRun.error).toMatch(/runId 'run-2' does not match run 'run-1'/);

        const otherState = await validateWorkItemReceipt(fs(), dir, workItem(), receipt({ state: 'precheck' }));
        expect(otherState.ok).toBe(false);
        expect(otherState.ok ? '' : otherState.error).toMatch(
            /state 'precheck' does not match paused state 'implement'/,
        );
    });

    // Failure mode 3: the host produced only part of the declared files.
    test('refuses a receipt whose expectFiles are only partly present, naming the missing file', async () => {
        const dir = seeded();
        const item = workItem({ expectFiles: ['.spur/run/out.txt', '.spur/run/summary.md'] });
        const check = await validateWorkItemReceipt(fs(), dir, item, receipt());
        expect(check.ok).toBe(false);
        expect(check.ok ? '' : check.error).toMatch(
            /expected file\(s\) missing after the host run: \.spur\/run\/summary\.md/,
        );
        // The resolved path is named too, so a refusal from the wrong tree is diagnosable.
        expect(check.ok ? '' : check.error).toContain('(looked in');
        expect(check.ok ? '' : check.error).toContain(dir);
    });

    // ADR-126 A4: every outcome other than `done` refuses, and names the outcome.
    test('refuses every non-done outcome, naming it (a timeout is outcome-unknown, never failure)', async () => {
        const dir = seeded();
        for (const outcome of ['failed', 'not-started', 'outcome-unknown', 'contract-violation'] as const) {
            const check = await validateWorkItemReceipt(fs(), dir, workItem(), receipt({ outcome }));
            expect(check.ok).toBe(false);
            expect(check.ok ? '' : check.error).toContain(`'${outcome}'`);
        }
    });

    test('refuses a declared owned section left empty, naming the section and the file', async () => {
        const dir = seeded();
        writeFileSync(join(dir, TASK_FILE), '### Background\n\nonly background\n', 'utf8');
        const check = await validateWorkItemReceipt(fs(), dir, workItem(), receipt());
        expect(check.ok).toBe(false);
        expect(check.ok ? '' : check.error).toMatch(
            /owned section\(s\) empty in docs\/tasks5\/1232_task\.md: Solution/,
        );
    });

    test('refuses expectFiles and task inputs that escape or cross a symlink', async () => {
        const dir = seeded();
        const outside = mkdtempSync(join(tmpdir(), 'spur-receipt-outside-'));
        writeFileSync(join(outside, 'secret.md'), '### Solution\n\nsecret\n', 'utf8');
        const outsideFile = join(outside, 'secret.md');
        const escaped = await validateWorkItemReceipt(fs(), dir, workItem({ expectFiles: [outsideFile] }), receipt());
        expect(escaped.ok).toBe(false);
        expect(escaped.ok ? '' : escaped.error).toMatch(/outside|confined|workspace|expected file/);

        const linked = join(dir, 'linked-task.md');
        symlinkSync(outsideFile, linked);
        const linkedInput = await validateWorkItemReceipt(
            fs(),
            dir,
            workItem({ inputs: [{ path: 'linked-task.md', kind: 'task' }], expectFiles: [] }),
            receipt({ files: [] }),
        );
        expect(linkedInput.ok).toBe(false);
        expect(linkedInput.ok ? '' : linkedInput.error).toMatch(/outside|confined|symlink|unreadable/);
    });

    test('allows a dotfile whose name starts with two dots when it remains physically confined', async () => {
        const dir = seeded();
        const dotfile = join(dir, '..notes');
        writeFileSync(dotfile, 'notes', 'utf8');
        const check = await validateWorkItemReceipt(
            fs(),
            dir,
            workItem({ expectFiles: ['..notes'], inputs: [], ownedSections: [] }),
            receipt({ files: ['..notes'] }),
        );
        expect(check).toEqual({ ok: true });
    });

    test('refuses owned sections with no task input to prove them against', async () => {
        const dir = seeded();
        const check = await validateWorkItemReceipt(fs(), dir, workItem({ inputs: [] }), receipt());
        expect(check.ok).toBe(false);
        expect(check.ok ? '' : check.error).toMatch(/no 'task' input is declared for owned section\(s\): Solution/);
    });

    test('an HTML comment does not count as a written section', async () => {
        const dir = seeded();
        writeFileSync(join(dir, TASK_FILE), '### Solution\n\n<!-- filled during implementation -->\n', 'utf8');
        const check = await validateWorkItemReceipt(fs(), dir, workItem(), receipt());
        expect(check.ok).toBe(false);
        expect(check.ok ? '' : check.error).toMatch(/owned section\(s\) empty/);
    });
});

// 1555 R12: the inline MCP boundary must not coerce. `parseReceipt` keeps legacy files readable; this
// strict parser is the only validator for an object that arrived from outside the process, so every
// refusal below is a case where a lenient parse would have persisted fabricated completion evidence.
describe('strict receipt parsing (1555 R12)', () => {
    const raw = () => JSON.parse(JSON.stringify(receipt())) as Record<string, unknown>;

    test('accepts a canonical receipt and normalizes an absent reason to null', () => {
        expect(parseReceiptStrict(raw())).toEqual(receipt());
        const noReason = raw();
        delete noReason.reason;
        expect(parseReceiptStrict(noReason)).toEqual(receipt());
        expect(parseReceiptStrict({ ...raw(), contract: 'spur.stage/v1' })).toEqual(
            receipt({ contract: 'spur.stage/v1' }),
        );
    });

    test('refuses anything that is not a plain object', () => {
        for (const value of [null, undefined, 'receipt', 42, [], [{ ...receipt() }]]) {
            expect(parseReceiptStrict(value)).toBeNull();
        }
    });

    test('refuses an unknown key instead of dropping it', () => {
        expect(parseReceiptStrict({ ...raw(), extra: true })).toBeNull();
        expect(parseReceiptStrict({ ...raw(), finished_at: '2026-10-17T10:05:00.000Z' })).toBeNull();
    });

    test('refuses a missing required field', () => {
        for (const key of ['runId', 'state', 'executor', 'outcome', 'startedAt', 'finishedAt', 'files']) {
            const value = raw();
            delete value[key];
            expect(parseReceiptStrict(value)).toBeNull();
        }
    });

    test('refuses ids that are not a single non-traversable path segment', () => {
        for (const value of ['', '../escape', 'a/b', 'a\\b', '..']) {
            expect(parseReceiptStrict({ ...raw(), runId: value })).toBeNull();
            expect(parseReceiptStrict({ ...raw(), state: value })).toBeNull();
        }
    });

    test('refuses an executor or outcome outside the declared vocabulary', () => {
        expect(parseReceiptStrict({ ...raw(), executor: 'daemon' })).toBeNull();
        expect(parseReceiptStrict({ ...raw(), outcome: 'success' })).toBeNull();
        expect(parseReceiptStrict({ ...raw(), executor: 1 })).toBeNull();
    });

    test('refuses malformed timestamps and a done receipt with no finish instant', () => {
        for (const startedAt of ['1', 'October 17, 2026', '2026-02-30T10:00:00.000Z']) {
            expect(parseReceiptStrict({ ...raw(), startedAt })).toBeNull();
        }
        expect(parseReceiptStrict({ ...raw(), startedAt: 'yesterday' })).toBeNull();
        expect(parseReceiptStrict({ ...raw(), startedAt: 1_700_000_000_000 })).toBeNull();
        expect(parseReceiptStrict({ ...raw(), finishedAt: '10:05' })).toBeNull();
        expect(parseReceiptStrict({ ...raw(), finishedAt: null })).toBeNull();
    });

    test('refuses a done receipt whose finish precedes its start', () => {
        expect(
            parseReceiptStrict({
                ...raw(),
                startedAt: '2026-10-17T10:05:00.000Z',
                finishedAt: '2026-10-17T10:00:00.000Z',
            }),
        ).toBeNull();
    });

    test('accepts a null finishedAt only for a non-done outcome', () => {
        for (const outcome of ['failed', 'not-started', 'outcome-unknown', 'contract-violation']) {
            expect(parseReceiptStrict({ ...raw(), outcome, finishedAt: null })).toEqual(
                receipt({ outcome: outcome as WorkItemReceipt['outcome'], finishedAt: null }),
            );
        }
    });

    test('refuses a files list that is not an array of non-empty paths', () => {
        for (const files of ['x', [''], [1], [null], [{ path: 'x' }]]) {
            expect(parseReceiptStrict({ ...raw(), files })).toBeNull();
        }
        expect(parseReceiptStrict({ ...raw(), files: [] })).toEqual(receipt({ files: [] }));
    });

    test('refuses a non-string reason and an empty contract', () => {
        expect(parseReceiptStrict({ ...raw(), reason: 42 })).toBeNull();
        expect(parseReceiptStrict({ ...raw(), reason: { note: 'x' } })).toBeNull();
        expect(parseReceiptStrict({ ...raw(), contract: '' })).toBeNull();
        expect(parseReceiptStrict({ ...raw(), contract: null })).toBeNull();
    });
});
