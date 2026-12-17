/**
 * Shared E2E harness primitives reused across `scripts/commands/*-e2e.ts` and `mcp-agent-interop.ts`.
 *
 * Lives under `scripts/lib/` (repo tooling, never imported from `apps/` or `packages/`) to eliminate
 * duplicated port allocation, health polling, subprocess capture, step recording, and A2A counting
 * wrappers across the E2E command scripts.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import type { A2aClient, A2aClientTask, A2aHttpClient, A2aMemberRef } from '@gobing-ai/spur-app';
import { getEnvVars } from '@gobing-ai/spur-config';
import type { Subprocess } from 'bun';

/** Minimal receipt step row shared by E2E harnesses. */
export interface StepRow {
    step: string;
    requirement: string;
    command: string;
    exitCode: number;
    status: 'passed' | 'failed';
    evidence: string;
}

/** Create a mutable step list + `record(...)` helper for E2E receipts. */
export function createStepRecorder(): {
    steps: StepRow[];
    record: (step: string, requirement: string, command: string, passed: boolean, evidence: string) => void;
} {
    const steps: StepRow[] = [];
    const record = (step: string, requirement: string, command: string, passed: boolean, evidence: string): void => {
        steps.push({
            step,
            requirement,
            command,
            exitCode: passed ? 0 : 1,
            status: passed ? 'passed' : 'failed',
            evidence,
        });
    };
    return { steps, record };
}

/** Narrow an unknown value to a non-null plain object record, or null. */
export function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

/** Parse JSON as a record; returns null on malformed text or non-object payloads. */
export function jsonRecordOf(text: string): Record<string, unknown> | null {
    try {
        return asRecord(JSON.parse(text));
    } catch {
        return null;
    }
}

/** Parse arbitrary JSON text, returning null on malformed input. */
export function jsonOf(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

/** Allocate an ephemeral free loopback TCP port on 127.0.0.1. */
export async function freePort(): Promise<number> {
    return new Promise((resolvePort, reject) => {
        const server = createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = typeof address === 'object' && address !== null ? address.port : 0;
            server.close(() => resolvePort(port));
        });
    });
}

/** Bounded poll: resolves with the first defined probe result, or undefined at the deadline. */
export async function pollUntil<T>(
    probe: () => Promise<T | undefined>,
    budgetMs: number,
    intervalMs = 200,
): Promise<T | undefined> {
    const deadline = Date.now() + budgetMs;
    while (Date.now() < deadline) {
        const value = await probe();
        if (value !== undefined) return value;
        await Bun.sleep(intervalMs);
    }
    return undefined;
}

/** Poll `http://127.0.0.1:<port>/api/health` (and optionally a running fleet member process). */
export async function waitForHealth(
    port: number,
    options: { budgetMs?: number; intervalMs?: number; memberId?: string } = {},
): Promise<boolean> {
    const budgetMs = options.budgetMs ?? 30_000;
    const intervalMs = options.intervalMs ?? 200;
    const ready = await pollUntil(
        async () => {
            try {
                const health = await fetch(`http://127.0.0.1:${port}/api/health`);
                if (!health.ok) return undefined;
                if (options.memberId === undefined) return true;
                const response = await fetch(`http://127.0.0.1:${port}/api/processes`);
                const body = (await response.json()) as { processes?: Array<{ agentId?: string; status?: string }> };
                return body.processes?.some((row) => row.agentId === options.memberId && row.status === 'running')
                    ? true
                    : undefined;
            } catch {
                return undefined;
            }
        },
        budgetMs,
        intervalMs,
    );
    return ready === true;
}

/** Run one subprocess capturing trimmed stdout and stderr with merged environment. */
export async function runSubprocess(
    cmd: string[],
    cwd?: string,
    env: Record<string, string | undefined> = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
    const proc = Bun.spawn(cmd, {
        ...(cwd !== undefined ? { cwd } : {}),
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...getEnvVars(), ...env },
    });
    const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    return { code: await proc.exited, stdout: stdout.trim(), stderr: stderr.trim() };
}

/** Gracefully terminate a spawned subprocess if defined. */
export async function stopSubprocess(proc: Subprocess | undefined): Promise<void> {
    if (proc === undefined) return;
    proc.kill('SIGTERM');
    await proc.exited;
}

/** Create the standard scratch project layout (`.spur/config.yaml`, `docs/tasks`, `docs/features`). */
export function scaffoldMinimalProject(root: string, name: string, configLines: readonly string[]): void {
    mkdirSync(join(root, '.spur'), { recursive: true });
    mkdirSync(join(root, 'docs/tasks'), { recursive: true });
    mkdirSync(join(root, 'docs/features'), { recursive: true });
    writeFileSync(join(root, '.spur/config.yaml'), ['version: "1.2"', `name: ${name}`, ...configLines, ''].join('\n'));
}

/** Map an A2A terminal task outcome to its readable receipt word. */
export function receiptWord(outcome: { state: string; metadata: { outcome?: string } }): string {
    if (outcome.metadata.outcome !== undefined) return outcome.metadata.outcome;
    if (outcome.state === 'TASK_STATE_COMPLETED') return 'completed';
    if (outcome.state === 'TASK_STATE_FAILED' || outcome.state === 'TASK_STATE_CANCELED') return 'failed';
    if (outcome.state === 'TASK_STATE_REJECTED') return 'not-started';
    return 'outcome-unknown';
}

/** Count A2A protocol calls while delegating to an `A2aHttpClient`. */
export class CountingA2aClient implements A2aClient {
    sends = 0;
    gets = 0;
    cancels = 0;
    constructor(private readonly inner: A2aHttpClient) {}
    token(member: A2aMemberRef, options?: { refresh?: boolean }): Promise<string | undefined> {
        return this.inner.token(member, options ?? {});
    }
    card(member: A2aMemberRef): Promise<{ protocolVersion: string }> {
        return this.inner.card(member);
    }
    async send(member: A2aMemberRef, text: string, messageId: string): Promise<{ taskId: string; contextId: string }> {
        this.sends++;
        return this.inner.send(member, text, messageId);
    }
    async get(member: A2aMemberRef, taskId: string): Promise<A2aClientTask> {
        this.gets++;
        return this.inner.get(member, taskId);
    }
    async cancel(member: A2aMemberRef, taskId: string): Promise<void> {
        this.cancels++;
        return this.inner.cancel(member, taskId);
    }
}
