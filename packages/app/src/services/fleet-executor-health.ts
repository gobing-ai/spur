import { type DoctorResult, DoctorRunner } from '@gobing-ai/ts-ai-runner';
import { createNodeFileSystem, type FileSystem } from '@gobing-ai/ts-runtime';
import { executorFingerprint, readFreshDoctorCache, writeDoctorCacheFile } from './agent-doctor-report';
import { type AgentExecutorConfig, executorDisabled } from './executor-tier';

/**
 * Real liveness evidence for the fleet roster (1555 R3, F3).
 *
 * `autoSynthesizeFromDoctor` promises a roster built from executors that actually WORK. Before this
 * provider the projection had no health source at all in production: the CLI/server constructors never
 * passed `healthyExecutors`, so an empty roster either synthesized nothing or (with an override that
 * fell back to "all enabled") advertised executors whose CLI is not installed.
 *
 * This helper is the one place that answers "which enabled executors are healthy right now":
 *
 * - the SAME doctor cache the `spur agent doctor` command writes (`executorFingerprint` + 60 s TTL),
 *   so a recent doctor run is reused instead of re-probing;
 * - on a miss, one bounded detection pass with MODEL-STRIPPED enabled executors and `probeAuth: false`
 *   (no model call, no credential probe — the design forbids inventing an auth readiness policy);
 * - configuration order preserved, so a synthesized roster is stable across calls;
 * - concurrent refreshes for one fingerprint share a single pass, a config change invalidates it, and
 *   a FAILED observation is never cached as if it were health.
 */

/** The subset of the doctor runner this provider needs (a test seam, not a new abstraction). */
export interface HealthProbe {
    runAll(): Promise<DoctorResult[]>;
}

/** Cache, clock and bounded doctor probe ports for synthesized roster admission. */
export interface FleetExecutorHealthDeps {
    fileSystem?: FileSystem;
    now?: () => number;
    /** Injected probe (tests). Absent → the real `DoctorRunner`, model-stripped and auth-quiet. */
    probe?: HealthProbe;
    /** Absolute bound for one refresh pass, including injected probes (default 5 seconds). */
    refreshTimeoutMs?: number;
}

/** One service lifetime of roster liveness: coalesced refreshes, keyed by config fingerprint. */
export class FleetExecutorHealth {
    private readonly fs: FileSystem;
    private readonly now: () => number;
    private cache: { fingerprint: string; healthy: readonly string[]; capturedAt: number } | null = null;
    private inFlight: { fingerprint: string; promise: Promise<readonly string[]> } | null = null;
    private diagnostic: string | null = null;

    constructor(private readonly deps: FleetExecutorHealthDeps = {}) {
        this.fs = deps.fileSystem ?? createNodeFileSystem();
        this.now = deps.now ?? (() => Date.now());
    }

    /** Actionable evidence when the latest refresh could not establish liveness. */
    get lastDiagnostic(): string | null {
        return this.diagnostic;
    }

    /**
     * Names of the ENABLED executors with usable liveness evidence, in configuration order.
     * A probe that throws yields `[]` — no evidence is not evidence of health, so a synthesized
     * roster stays empty rather than advertising everything.
     */
    async healthy(executors: readonly AgentExecutorConfig[] | undefined): Promise<readonly string[]> {
        const all = executors ?? [];
        const enabled = all.filter((executor) => !executorDisabled(executor));
        if (enabled.length === 0) {
            this.diagnostic = null;
            return [];
        }
        const fingerprint = executorFingerprint(all);
        if (
            this.cache?.fingerprint === fingerprint &&
            this.now() >= this.cache.capturedAt &&
            this.now() - this.cache.capturedAt < 60_000
        ) {
            this.diagnostic = null;
            return this.cache.healthy;
        }
        if (this.inFlight?.fingerprint === fingerprint) {
            try {
                return await this.inFlight.promise;
            } catch {
                // Coalesced callers share the same fail-closed contract (`[]`) as the leader.
                return [];
            }
        }

        const promise = this.resolve(enabled, fingerprint);
        this.inFlight = { fingerprint, promise };
        try {
            const healthy = await promise;
            this.cache = { fingerprint, healthy, capturedAt: this.now() };
            this.diagnostic = null;
            return healthy;
        } catch (error) {
            // A failed observation is NOT health and is never cached: the next call retries instead of
            // remembering a transient probe failure as if the roster had been measured.
            const reason = error instanceof Error ? error.message : String(error);
            this.diagnostic = `doctor refresh failed for ${enabled.map((executor) => executor.name).join(', ')}: ${reason}`;
            return [];
        } finally {
            if (this.inFlight?.promise === promise) this.inFlight = null;
        }
    }

    private async resolve(enabled: readonly AgentExecutorConfig[], fingerprint: string): Promise<readonly string[]> {
        const cached = readFreshDoctorCache(this.fs, fingerprint, this.now);
        if (cached !== null) return usableInConfigOrder(enabled, cached.results);
        const results = await this.boundedProbe(this.deps.probe ?? this.defaultProbe(enabled));
        // Best-effort: the write is what makes a subsequent doctor/status read cheap. A read-only
        // tree loses the benefit, not the answer.
        try {
            await writeDoctorCacheFile(this.fs, fingerprint, results, this.now);
        } catch {
            // Liveness is still valid when a cache write cannot be persisted; the next refresh simply
            // probes again and reports that fresh result.
        }
        return usableInConfigOrder(enabled, results);
    }

    /** Bound injected probes too: production DoctorRunner has per-command limits, but a test or
     * alternate host probe must not be able to hold fleet synthesis indefinitely. */
    private async boundedProbe(probe: HealthProbe): Promise<DoctorResult[]> {
        const timeoutMs = this.deps.refreshTimeoutMs ?? 5_000;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`doctor refresh timed out after ${timeoutMs}ms`)), timeoutMs);
        });
        try {
            return await Promise.race([probe.runAll(), timeout]);
        } finally {
            if (timer !== undefined) clearTimeout(timer);
        }
    }

    /** Bounded detection: no model, no auth probe (the design forbids an auth readiness policy). */
    private defaultProbe(enabled: readonly AgentExecutorConfig[]): HealthProbe {
        return new DoctorRunner({
            executors: enabled.map(({ name, agent }) => ({ name, agent })),
            timeout: 5_000,
            probeTimeoutMs: 5_000,
            probeAuth: false,
        });
    }
}

/**
 * Map doctor rows back onto the CONFIGURED executor names, preserving declaration order. The runner
 * reports an agent binary name (`agent`), not the profile name (`name`), so a name that differs from
 * its binary must still resolve to its profile — otherwise a healthy executor is silently dropped.
 */
function usableInConfigOrder(
    enabled: readonly AgentExecutorConfig[],
    results: readonly DoctorResult[],
): readonly string[] {
    const usableAgents = new Set(results.filter((result) => result.usable).map((result) => result.agent));
    return enabled
        .filter((executor) => usableAgents.has(executor.name) || usableAgents.has(executor.agent))
        .map((executor) => executor.name);
}

/**
 * One-shot form for constructors that do not hold a service (CLI composition): same evidence, no
 * coalescing across calls. Callers inside a service should hold a {@link FleetExecutorHealth}.
 */
export async function healthyFleetExecutors(
    executors: readonly AgentExecutorConfig[] | undefined,
    deps: FleetExecutorHealthDeps = {},
): Promise<readonly string[]> {
    return await new FleetExecutorHealth(deps).healthy(executors);
}
