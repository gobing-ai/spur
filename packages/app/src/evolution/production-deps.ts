import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { EVOLUTION_RSI_DEFAULTS, getEnvVars, type SpurConfig } from '@gobing-ai/spur-config';
import { type DbAdapter, EvolutionProposalDao, EvolutionTrialDao, SystemEventDao } from '@gobing-ai/spur-domain';
import type { ProcessExecutor } from '@gobing-ai/ts-runtime';
import { configuredSecretValues } from '../observability/agent-execution';
import type { AgentService } from '../services/agent-service';
import { SYSTEM_EVENT_CATALOG } from '../services/event-names';
import { EvolutionService } from '../services/evolution-service';
import { buildSystemEventEnvelope, systemEventProjectContext } from '../services/system-event-envelope';
import type { EvolutionActionsDeps } from '../workflow/actions/evolution';
import { createCanarySettlement } from './canary-watch';
import { aggregateCrossProjectSignals, toUpstreamProposals } from './cross-project-aggregator';
import { writeJsonFile } from './snapshot';

/** Production services the composition root already owns for Canary Watch settlement and cross-project ingest. */
export interface EvolutionProductionOptions {
    projectRoot: string;
    getDb: () => Promise<DbAdapter>;
    agentService?: AgentService;
    spurConfig?: SpurConfig | null;
    processExecutor?: ProcessExecutor;
    /** Event transport; absent writes the same catalog envelope to the system-event ledger. */
    emit?: (event: 'evolution.promoted' | 'evolution.rollback', payload: Record<string, unknown>) => Promise<void>;
    now?: () => Date;
}

/**
 * Wire the surviving production services into the `evolution.*` builtins (feature I626):
 * durable lease sizing, Canary Watch settlement, and optional cross-project signal ingest.
 * `evolution.cycle` is retired and skips as `evolution-not-configured`.
 */
export function createEvolutionActionsDeps(options: EvolutionProductionOptions): EvolutionActionsDeps {
    const now = options.now ?? (() => new Date());
    const evolutionFor = (db: DbAdapter): EvolutionService =>
        new EvolutionService({ proposals: new EvolutionProposalDao(db), trials: new EvolutionTrialDao(db) });
    const rsiConfig = () => options.spurConfig?.evolution?.rsi ?? EVOLUTION_RSI_DEFAULTS;
    const emit =
        options.emit ??
        (async (event: 'evolution.promoted' | 'evolution.rollback', payload: Record<string, unknown>) => {
            const entry = SYSTEM_EVENT_CATALOG.find((candidate) => candidate.name === event);
            if (entry === undefined) return;
            const envelope = buildSystemEventEnvelope(
                entry,
                { ...payload, severity: 'info' },
                systemEventProjectContext(options.projectRoot),
                configuredSecretValues(getEnvVars()),
                null,
            );
            await new SystemEventDao(await options.getDb()).insert({
                id: randomUUID(),
                event_name: event,
                occurred_at: now().toISOString(),
                payload_json: JSON.stringify(envelope),
                run_id: null,
            });
        });

    return {
        getDb: options.getDb,
        maxWallClockMsPerCycle: () => rsiConfig().maxWallClockMsPerCycle,
        settleCanaries: async () => {
            const db = await options.getDb();
            const evolution = evolutionFor(db);
            return createCanarySettlement({
                db,
                projectRoot: options.projectRoot,
                nowIso: now().toISOString(),
                cooldownHours: rsiConfig().cooldownHours,
                recordTrial: async (input) => {
                    await evolution.recordTrial(input);
                },
                emit,
            })();
        },
        crossProjectEnabled: () => options.spurConfig?.evolution?.rsi.crossProject ?? false,
        ingestCrossProject: async () => {
            const result = await aggregateCrossProjectSignals({ sourceRepoRoot: options.projectRoot });
            for (const signal of result.signals) {
                writeJsonFile(
                    join(options.projectRoot, '.spur', 'evolution', 'signals', `${signal.signatureKey}.json`),
                    signal,
                );
            }
            const proposals = toUpstreamProposals(result.signals);
            if (proposals.length === 0) return { ingested: 0 };
            const ingested = await evolutionFor(await options.getDb()).ingestProposals(proposals);
            return { ingested: ingested.inserted.length + ingested.updated.length };
        },
        repoRoot: options.projectRoot,
    };
}
