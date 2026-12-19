/**
 * Daily local-signal curation (feature I628, task 1622 R4).
 *
 * Before the host improvement review, the daily caller curates the local project's own
 * rule-error / decision-unreliable signals over one explicit local calendar-day window and
 * ingests the eligible proposals into the SIM ledger (`source: rule-trace | decision-reliability`).
 * It reuses the aggregator's collector and redaction logic, never the cross-project registry or
 * any upstream converter, and never auto-approves anything.
 */
import { join } from 'node:path';
import type { DbAdapter } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import type { EvolutionProposalInput, EvolutionService } from '../services/evolution-service';
import {
    collectLocalProjectSignals,
    type LocalSignalObservation,
    toLocalSignalProposals,
} from './cross-project-aggregator';

/** Outcome of one daily local-signal curation pass. */
export interface LocalSignalCurationResult {
    skipped?: string;
    window: { since: string; until: string } | null;
    collected: number;
    ingested: number;
    updated: number;
    suppressed: number;
    diagnostics: string[];
    evidenceRef?: string;
    /** The converted tracked proposals (ingested into SIM and eligible for the review receipt). */
    proposals?: EvolutionProposalInput[];
}

/** Resolve an explicit local calendar day from `yesterday` or `YYYY-MM-DD`. */
export function resolveLocalDay(input: string | undefined, now: Date): string | null {
    if (input === undefined || input.trim() === '') return null;
    const value = input.trim();
    if (value === 'yesterday') {
        const today = new Intl.DateTimeFormat('en-CA', {
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).format(now);
        const date = new Date(`${today}T00:00:00.000Z`);
        date.setUTCDate(date.getUTCDate() - 1);
        return date.toISOString().slice(0, 10);
    }
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

/**
 * Collect, persist the redacted run-scoped signal evidence, convert and ingest eligible local
 * proposals. Every skip (missing DB tables, no eligible signal, unresolved target, suppressed
 * item) is a typed diagnostic; the caller's primary review is untouched.
 */
export async function curateLocalSignals(input: {
    db: DbAdapter;
    evolution: EvolutionService;
    workdir: string;
    runId: string;
    /** Completed local calendar day (`YYYY-MM-DD`) or `yesterday`. */
    date: string | undefined;
    /** Catalog root for rule/decision path resolution (defaults to `workdir`). */
    catalogRoot?: string;
    now?: Date;
}): Promise<LocalSignalCurationResult> {
    const now = input.now ?? new Date();
    const day = resolveLocalDay(input.date, now);
    if (day === null) {
        return {
            skipped: 'date-not-completed-daily-window',
            window: null,
            collected: 0,
            ingested: 0,
            updated: 0,
            suppressed: 0,
            diagnostics: ['date-not-completed-daily-window'],
        };
    }
    const since = new Date(`${day}T00:00:00.000`).toISOString();
    const until = new Date(`${day}T23:59:59.999`).toISOString();
    const diagnostics: string[] = [];
    let signals: LocalSignalObservation[] = [];
    try {
        const collected = await collectLocalProjectSignals(
            input.db,
            input.workdir,
            { since, until },
            {
                sourceRepoRoot: input.catalogRoot ?? input.workdir,
            },
        );
        signals = collected.signals;
        diagnostics.push(...collected.warnings);
    } catch (error) {
        diagnostics.push(`collect-failed:${error instanceof Error ? error.message : String(error)}`);
    }
    if (signals.length === 0) {
        diagnostics.push('no-eligible-local-signals');
        return {
            window: { since, until },
            collected: 0,
            ingested: 0,
            updated: 0,
            suppressed: 0,
            diagnostics,
        };
    }
    const evidenceRef = `.spur/run/${input.runId}-local-signals.json`;
    const fs = createNodeFileSystem(input.workdir);
    await fs.writeFile(
        join(input.workdir, ...evidenceRef.split('/')),
        `${JSON.stringify({ window: { since, until }, signals }, null, 2)}\n`,
    );
    const converted = toLocalSignalProposals(signals, evidenceRef);
    diagnostics.push(...converted.diagnostics);
    if (converted.proposals.length === 0) {
        return {
            window: { since, until },
            collected: signals.length,
            ingested: 0,
            updated: 0,
            suppressed: 0,
            diagnostics,
            evidenceRef,
        };
    }
    try {
        const ingested = await input.evolution.ingestProposals(converted.proposals, { now });
        return {
            window: { since, until },
            collected: signals.length,
            ingested: ingested.inserted.length,
            updated: ingested.updated.length,
            suppressed: ingested.suppressed.length,
            diagnostics,
            evidenceRef,
            proposals: converted.proposals,
        };
    } catch (error) {
        diagnostics.push(`ingest-failed:${error instanceof Error ? error.message : String(error)}`);
        return {
            window: { since, until },
            collected: signals.length,
            ingested: 0,
            updated: 0,
            suppressed: 0,
            diagnostics,
            evidenceRef,
        };
    }
}
