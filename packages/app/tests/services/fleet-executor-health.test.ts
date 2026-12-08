/**
 * 1555 R3 (F3): the fleet roster's liveness evidence.
 *
 * Failure-first — each test pins one way a synthesized roster could advertise an executor that cannot
 * run: a cache that ignores the config fingerprint, a refresh that probes with a model (a paid call the
 * design forbids), a transient probe failure cached as health, a profile whose name differs from its
 * binary silently dropped, or a concurrent drain re-probing the same roster N times.
 */
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DoctorResult } from '@gobing-ai/ts-ai-runner';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { executorFingerprint, writeDoctorCacheFile } from '../../src/services/agent-doctor-report';
import type { AgentExecutorConfig } from '../../src/services/executor-tier';
import { FleetExecutorHealth, healthyFleetExecutors } from '../../src/services/fleet-executor-health';

function executor(name: string, agent = name, extra: Partial<AgentExecutorConfig> = {}): AgentExecutorConfig {
    return { name, agent, ...extra } as AgentExecutorConfig;
}

function doctorRow(agent: string, usable: boolean): DoctorResult {
    return {
        agent,
        installed: usable,
        version: usable ? '1.0.0' : null,
        authenticated: 'unknown',
        usable,
        detail: null,
    } as unknown as DoctorResult;
}

function workdir(): string {
    return mkdtempSync(join(tmpdir(), 'spur-fleet-health-'));
}

describe('FleetExecutorHealth (1555 R3)', () => {
    test('a long-lived provider refreshes expired liveness evidence', async () => {
        const dir = workdir();
        let now = Date.now();
        let probes = 0;
        const service = new FleetExecutorHealth({
            fileSystem: createNodeFileSystem(dir),
            now: () => now,
            probe: { runAll: async () => [doctorRow('claude', ++probes === 1)] },
        });
        try {
            const executors = [executor('writer', 'claude')];
            expect(await service.healthy(executors)).toEqual(['writer']);
            now += 60_001;
            expect(await service.healthy(executors)).toEqual([]);
            expect(probes).toBe(2);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a recent doctor cache is reused instead of re-probing', async () => {
        const dir = workdir();
        const fs = createNodeFileSystem(dir);
        const executors = [executor('writer', 'claude')];
        await writeDoctorCacheFile(fs, executorFingerprint(executors), [doctorRow('claude', true)], () => Date.now());
        let probes = 0;
        try {
            const healthy = await healthyFleetExecutors(executors, {
                fileSystem: fs,
                probe: {
                    runAll: async () => {
                        probes += 1;
                        return [];
                    },
                },
            });
            expect(healthy).toEqual(['writer']);
            expect(probes).toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a cache written for another config fingerprint is ignored', async () => {
        const dir = workdir();
        const fs = createNodeFileSystem(dir);
        const stale = [executor('old', 'claude')];
        await writeDoctorCacheFile(fs, executorFingerprint(stale), [doctorRow('claude', true)], () => Date.now());
        let probes = 0;
        try {
            const healthy = await healthyFleetExecutors([executor('writer', 'claude')], {
                fileSystem: fs,
                probe: {
                    runAll: async () => {
                        probes += 1;
                        return [doctorRow('claude', true)];
                    },
                },
            });
            expect(healthy).toEqual(['writer']);
            expect(probes).toBe(1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('unusable, uninstalled and disabled executors are excluded; config order is preserved', async () => {
        const dir = workdir();
        const executors = [
            executor('second', 'claude'),
            executor('first', 'codex'),
            executor('broken', 'gemini'),
            executor('off', 'cursor', { disabled: true } as Partial<AgentExecutorConfig>),
        ];
        try {
            const healthy = await healthyFleetExecutors(executors, {
                fileSystem: createNodeFileSystem(dir),
                probe: {
                    runAll: async () => [
                        doctorRow('claude', true),
                        doctorRow('codex', true),
                        doctorRow('gemini', false),
                        doctorRow('cursor', true),
                    ],
                },
            });
            // Declared order, and the disabled profile never appears even though its row is usable.
            expect(healthy).toEqual(['second', 'first']);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a profile whose name differs from its binary is matched by either', async () => {
        const dir = workdir();
        try {
            const healthy = await healthyFleetExecutors([executor('proj-writer', 'claude')], {
                fileSystem: createNodeFileSystem(dir),
                probe: { runAll: async () => [doctorRow('claude', true)] },
            });
            expect(healthy).toEqual(['proj-writer']);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a failed probe is not cached as health; the next call retries', async () => {
        const dir = workdir();
        const service = new FleetExecutorHealth({ fileSystem: createNodeFileSystem(dir) });
        let attempts = 0;
        const executors = [executor('writer', 'claude')];
        const flaky = new FleetExecutorHealth({
            fileSystem: createNodeFileSystem(dir),
            probe: {
                runAll: async () => {
                    attempts += 1;
                    if (attempts === 1) throw new Error('doctor exploded');
                    return [doctorRow('claude', true)];
                },
            },
        });
        try {
            expect(await flaky.healthy(executors)).toEqual([]);
            expect(await flaky.healthy(executors)).toEqual(['writer']);
            expect(attempts).toBe(2);
            // No evidence at all is not health: an empty executor set probes nothing.
            expect(await service.healthy([])).toEqual([]);
            expect(await service.healthy(undefined)).toEqual([]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a failed refresh keeps an actionable diagnostic for the roster caller', async () => {
        const dir = workdir();
        const service = new FleetExecutorHealth({
            fileSystem: createNodeFileSystem(dir),
            probe: {
                runAll: async () => {
                    throw new Error('doctor binary missing: codex');
                },
            },
        });
        try {
            expect(await service.healthy([executor('writer', 'codex')])).toEqual([]);
            expect(service.lastDiagnostic).toContain('doctor refresh failed');
            expect(service.lastDiagnostic).toContain('doctor binary missing: codex');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('a hanging refresh is bounded and names the timeout', async () => {
        const dir = workdir();
        const service = new FleetExecutorHealth({
            fileSystem: createNodeFileSystem(dir),
            refreshTimeoutMs: 10,
            probe: { runAll: async () => await new Promise<DoctorResult[]>(() => {}) },
        });
        try {
            expect(await service.healthy([executor('writer', 'codex')])).toEqual([]);
            expect(service.lastDiagnostic).toContain('timed out after 10ms');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('concurrent refreshes for one fingerprint share a single probe; a config change re-probes', async () => {
        const dir = workdir();
        let probes = 0;
        let release: (() => void) | undefined;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const service = new FleetExecutorHealth({
            fileSystem: createNodeFileSystem(dir),
            probe: {
                runAll: async () => {
                    probes += 1;
                    await gate;
                    return [doctorRow('claude', true), doctorRow('codex', true)];
                },
            },
        });
        try {
            const first = service.healthy([executor('writer', 'claude')]);
            const second = service.healthy([executor('writer', 'claude')]);
            release?.();
            expect(await first).toEqual(['writer']);
            expect(await second).toEqual(['writer']);
            expect(probes).toBe(1);
            // A different roster is different evidence.
            expect(await service.healthy([executor('reviewer', 'codex')])).toEqual(['reviewer']);
            expect(probes).toBe(2);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
