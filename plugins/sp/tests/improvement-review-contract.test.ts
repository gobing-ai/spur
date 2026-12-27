import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const skill = readFileSync(join(root, 'skills', 'improvement-review', 'SKILL.md'), 'utf8');
const command = readFileSync(join(root, 'commands', 'dev-review-improvement.md'), 'utf8');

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
    expect(existsSync(join(root, 'commands', 'dev-improvement-review.md'))).toBe(false);
    expect(command).toContain('persisted `--review`');
    expect(command).toContain('--decisions <path>');
    expect(command).toContain('--run-id <run-id>');
    expect(command).not.toMatch(/\|\s*`--(?:approve|reject)\b/);
});

test('a bare invocation triages the daily scheduler report under a standing operator decision', () => {
    const stages = readFileSync(join(root, 'skills', 'improvement-review', 'references', 'stages.md'), 'utf8');
    const workflow = readFileSync(join(root, '..', '..', 'config', 'workflows', 'improvement-review.yaml'), 'utf8');
    expect(command).toContain('Daily default');
    expect(skill).toContain('## Daily default');
    // Simple code corrections and pure documentation are applied directly; the rest lands in tasks.
    expect(skill).toMatch(/simple code corrections?\s+and\s+pure\s+documentation/);
    expect(skill).toContain('--parent');
    // Only the operator's own bare invocation is the standing decision; jobs and stage prompts are not.
    expect(skill).toContain('standing decision');
    expect(stages).toContain('standing decision');
    expect(skill).toMatch(/never\s+(?:choose|pick) (?:a|the) (?:newest|latest)/);
    expect(workflow).toContain('/sp:dev-review-improvement --stage triage');
    expect(workflow).not.toContain('dev-improvement-review');
});
