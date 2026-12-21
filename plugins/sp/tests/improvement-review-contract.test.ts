import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const skill = readFileSync(join(root, 'skills', 'improvement-review', 'SKILL.md'), 'utf8');
const command = readFileSync(join(root, 'commands', 'dev-improvement-review.md'), 'utf8');

test('improvement review keeps evidence collection report-only', () => {
    expect(skill).toContain('never interprets raw history');
    expect(skill).toContain('absent or malformed');
    expect(skill).toContain('ingestion gap');
});

test('improvement review binds approval to the complete action identity', () => {
    expect(skill).toContain('(findingKey, actionKey, sourceRevision, evidenceRef, targetPath, targetHash)');
    expect(skill).toContain('Approval is explicit per action');
    expect(skill).toMatch(/target hash makes a prior\s+approval stale/);
    expect(skill).toContain('reviewId');
    expect(skill).toContain('by itself never binds');
});

test('improvement review uses impact for direct-fix eligibility', () => {
    expect(skill).toContain('bounded low-impact edit');
    expect(skill).toMatch(/simple\s+code correction/);
    expect(skill).toContain('File type does not decide risk');
    expect(skill).toMatch(/complex code is also\s+task-routed/);
});

test('improvement review routes complex work once and preserves no-action outcomes', () => {
    expect(skill).toContain('exactly one CLI-gated');
    expect(skill).toContain('Do not create a blank task');
    expect(skill).toMatch(/existing\s+active task/);
    expect(skill).toContain('no-action receipt');
});

test('history anatomy contract carries task 1663 interpretation and target reconciliation', () => {
    const reportContract = readFileSync(
        join(root, 'skills', 'history-anatomy', 'references', 'report-contract.md'),
        'utf8',
    );
    const operations = readFileSync(join(root, 'skills', 'history-anatomy', 'references', 'operations.md'), 'utf8');
    expect(reportContract).toContain('UTC daily buckets vs local-day selection');
    expect(reportContract).toContain('Raw import coverage vs analytics counts');
    expect(reportContract).toContain('messageAccounting');
    expect(reportContract).toContain('target intent');
    expect(reportContract).toContain('never a blanket rejection of new files');
    expect(reportContract).toContain('Evidence references are confined');
    expect(operations).toContain('Existing-vs-new target intent');
    expect(operations).toContain('no timezone-offset query remedy');
});

test('the command remains a thin reusable adapter', () => {
    expect(command).toContain('sp:improvement-review');
    expect(command).toContain('history-anatomy');
    expect(command).toMatch(/never approves, mutates,\s+starts an experiment or creates a task/);
    expect(command).toContain('persisted `--review`');
    expect(command).toContain('--decisions <path>');
    expect(command).toContain('--run-id <run-id>');
    expect(command).not.toMatch(/\|\s*`--(?:approve|reject)\b/);
});
