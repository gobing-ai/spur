/**
 * Process, environment and HTTP helpers for the G93 pairing/auth lane (task 1711).
 *
 * The lane runs real Spur CLI/gateway/project processes and a real browser against two
 * isolated installs. Every child gets an env built from an allowlist — never the operator's
 * SPUR_* variables — so the lane cannot read the operator's gateway, registry, tokens or SSH
 * configuration (R2). Nothing here writes a receipt or interprets a scenario.
 */

import { getEnvVars } from '@gobing-ai/spur-config';
import type { Subprocess } from 'bun';

/** Result of one finished child process (stdout/stderr trimmed). */
export interface RunResult {
    code: number;
    stdout: string;
    stderr: string;
}

/** A spawned child whose stdout/stderr are buffered as text for evidence and secret scanning. */
export class CapturedProcess {
    readonly child: Subprocess<'ignore', 'pipe', 'pipe'>;
    stdout = '';
    stderr = '';
    private readonly pumps: Promise<void>[];

    constructor(
        readonly name: string,
        cmd: string[],
        options: { cwd?: string; env: Record<string, string> },
    ) {
        this.child = Bun.spawn(cmd, {
            ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
            env: options.env,
            stdout: 'pipe',
            stderr: 'pipe',
        });
        this.pumps = [
            this.pump(this.child.stdout as ReadableStream<Uint8Array>, (chunk) => {
                this.stdout += chunk;
            }),
            this.pump(this.child.stderr as ReadableStream<Uint8Array>, (chunk) => {
                this.stderr += chunk;
            }),
        ];
    }

    private async pump(stream: ReadableStream<Uint8Array>, sink: (chunk: string) => void): Promise<void> {
        const reader = stream.getReader();
        const decoder = new TextDecoder();
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            sink(decoder.decode(value, { stream: true }));
        }
    }

    /** Wait for the process to exit and its streams to drain. */
    async wait(): Promise<RunResult> {
        const code = await this.child.exited;
        await Promise.all(this.pumps);
        return { code, stdout: this.stdout.trim(), stderr: this.stderr.trim() };
    }

    /** Terminate the process gracefully, then forcefully after a short grace period. */
    async stop(): Promise<void> {
        if (this.child.exitCode !== null) {
            await this.wait();
            return;
        }
        this.child.kill('SIGTERM');
        const timer = setTimeout(() => {
            try {
                this.child.kill('SIGKILL');
            } catch {
                // already gone
            }
        }, 5_000);
        try {
            await this.wait();
        } finally {
            clearTimeout(timer);
        }
    }
}

/** Run one command to completion. */
export async function runCommand(
    name: string,
    cmd: string[],
    options: { cwd?: string; env: Record<string, string> },
): Promise<RunResult> {
    const proc = new CapturedProcess(name, cmd, options);
    return proc.wait();
}

const ENV_ALLOWLIST = ['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'SHELL', 'TERM', 'USER', 'LOGNAME'] as const;

/**
 * A child environment copied only from the allowlisted shell basics, then the caller's map.
 * Every `SPUR_*` variable from the operator's shell is deliberately absent.
 */
export function isolatedEnv(extra: Record<string, string> = {}): Record<string, string> {
    const env: Record<string, string> = {};
    const source = getEnvVars();
    for (const key of ENV_ALLOWLIST) {
        const value = source[key];
        if (value !== undefined && value !== '') env[key] = value;
    }
    for (const [key, value] of Object.entries(extra)) env[key] = value;
    return env;
}

/** Poll one URL until it answers 2xx; false when the deadline passes. */
export async function waitForHealth(url: string, budgetMs = 45_000): Promise<boolean> {
    const deadline = Date.now() + budgetMs;
    while (Date.now() < deadline) {
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
            if (response.ok) return true;
        } catch {
            // not listening yet
        }
        await Bun.sleep(200);
    }
    return false;
}

/** Poll a synchronous or async predicate until truthy, returning its value or undefined on timeout. */
export async function pollUntil<T>(
    probe: () => Promise<T | undefined> | T | undefined,
    budgetMs: number,
    intervalMs = 250,
): Promise<T | undefined> {
    const deadline = Date.now() + budgetMs;
    while (Date.now() < deadline) {
        const value = await probe();
        if (value !== undefined && value !== false) return value;
        await Bun.sleep(intervalMs);
    }
    return undefined;
}

/** Parse JSON from text without throwing. */
export function parseJson<T = unknown>(text: string): T | null {
    try {
        return JSON.parse(text) as T;
    } catch {
        return null;
    }
}
