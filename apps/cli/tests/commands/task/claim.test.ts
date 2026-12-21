import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TaskClaimError } from '@gobing-ai/spur-app';
import { main } from '../../../src/index';
import { type CapturedOutput, createCapturedOutput } from '../../helpers';

/**
 * `spur task claim | heartbeat | release` and the claim fence on `task update` (task 1656 R4)
 * through the real `main()` entry point: one owner-bound lease, typed already-claimed/stale-claim
 * refusals, and the `--attempt-token` requirement on claimed writes.
 */

let cwd: string;
let counter = 0;

function taskFile(wbs: string, title: string, status = 'todo'): string {
    return `---
schema_version: 1
name: "${title}"
status: ${status}
template: standard
created_at: 2026-12-21T00:00:00.000Z
updated_at: 2026-12-21T00:00:00.000Z
priority: P2
---

## ${wbs}. ${title}

### Background
A real background paragraph for the claim CLI test.

### Requirements
- [ ] R1. The task is claimable and fences unknown writers.

### Acceptance Criteria
Scenario: AC1 — claim succeeds (req: R1)
  Given a todo task
  When the operator claims it
  Then the task moves to wip

### Design
Design text for the claim CLI test.

### Plan
- [ ] Step 1: claim the task.
`;
}

async function seedTask(title: string, status?: string): Promise<string> {
    counter += 1;
    const wbs = String(2000 + counter);
    await writeFile(
        join(cwd, 'docs', 'tasks', `${wbs}_${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`),
        taskFile(wbs, title, status),
    );
    return wbs;
}

async function run(argv: string[]): Promise<{ code: number; output: CapturedOutput }> {
    const output = createCapturedOutput();
    const code = await main(argv, { cwd, output });
    return { code, output };
}

beforeAll(async () => {
    cwd = join(join(import.meta.dir, '..'), '..', `.tmp-claim-task-test-${Date.now()}`);
    await mkdir(join(cwd, 'docs', 'tasks'), { recursive: true });
});

afterAll(async () => {
    await rm(cwd, { recursive: true, force: true });
});

describe('spur task claim CLI (1656 R4)', () => {
    test('claim fences a todo task, blocks unclaimed writes and allows release + re-claim', async () => {
        const wbs = await seedTask('Claim target');

        const claimed = await run(['task', 'claim', wbs, '--json']);
        expect(claimed.code).toBe(0);
        const lease = JSON.parse(claimed.output.messages.join('')) as {
            lease: { attemptToken: string; generation: number; priorStatus: string; expiresAt: number };
        };
        expect(lease.lease.priorStatus).toBe('todo');
        expect(lease.lease.generation).toBe(1);

        const shown = await run(['task', 'show', wbs, '--json']);
        expect(JSON.parse(shown.output.messages.join('')).frontmatter.status).toBe('wip');

        // A second claim loses with the typed already-claimed code.
        const second = await run(['task', 'claim', wbs]);
        expect(second.code).toBe(1);
        expect(second.output.errors.join('')).toContain('already claimed');

        // An ordinary write without the attempt token is refused; with it the write succeeds.
        const blocked = await run(['task', 'update', wbs, '--priority', 'P1']);
        expect(blocked.code).toBe(1);
        expect(blocked.output.errors.join('')).toContain('attempt token');
        expect(
            (await run(['task', 'update', wbs, '--priority', 'P1', '--attempt-token', lease.lease.attemptToken])).code,
        ).toBe(0);

        // Heartbeat enforces the exact token.
        const badBeat = await run(['task', 'heartbeat', wbs, '--attempt-token', 'wrong-token']);
        expect(badBeat.code).toBe(1);
        const beat = await run(['task', 'heartbeat', wbs, '--attempt-token', lease.lease.attemptToken, '--json']);
        expect(beat.code).toBe(0);
        expect(JSON.parse(beat.output.messages.join('')).expiresAt).toBeGreaterThan(0);

        // Release keeps wip and lets another claim take a fresh fence (generation 2).
        const released = await run(['task', 'release', wbs, '--attempt-token', lease.lease.attemptToken, '--json']);
        expect(released.code).toBe(0);
        const again = await run(['task', 'claim', wbs, '--json']);
        expect(again.code).toBe(0);
        const secondLease = JSON.parse(again.output.messages.join('')) as {
            lease: { attemptToken: string; generation: number; priorStatus: string };
        };
        expect(secondLease.lease.generation).toBe(2);
        expect(secondLease.lease.priorStatus).toBe('wip');
        expect(secondLease.lease.attemptToken).not.toBe(lease.lease.attemptToken);
        expect(new TaskClaimError('unknown-claim', 'x').code).toBe('unknown-claim');
    });

    test('human output covers claim, heartbeat, release and stale-token failure paths', async () => {
        const wbs = await seedTask('Human claim output');
        const claimed = await run(['task', 'claim', wbs]);
        expect(claimed.code).toBe(0);
        const text = claimed.output.messages.join('');
        const token = /attemptToken: (\S+)/.exec(text)?.[1];
        expect(token).toBeDefined();
        expect(text).toContain('expiresAt:');
        expect(text).toContain('generation: 1');

        const beat = await run(['task', 'heartbeat', wbs, '--attempt-token', token as string]);
        expect(beat.code).toBe(0);
        expect(beat.output.messages.join('')).toContain('heartbeat ok');

        const released = await run(['task', 'release', wbs, '--attempt-token', token as string]);
        expect(released.code).toBe(0);
        expect(released.output.messages.join('')).toContain('released claim');

        // Release with a stale token reports the typed code through writeJsonError (not rethrown).
        const stale = await run(['task', 'release', wbs, '--attempt-token', token as string]);
        expect(stale.code).toBe(1);
        expect(stale.output.errors.join('')).toMatch(/release refused|stale/);
    });

    test('claim refuses unmanaged wip and other ineligible statuses with the typed not-claimable error', async () => {
        const wip = await seedTask('Unmanaged wip work', 'wip');
        const refused = await run(['task', 'claim', wip]);
        expect(refused.code).toBe(1);
        expect(refused.output.errors.join('')).toMatch(/unmanaged wip|not-claimable/);

        const done = await seedTask('Done work', 'done');
        expect((await run(['task', 'claim', done])).code).toBe(1);
    });
});
