import { resolvePricing } from './models';
import type { AnalyticsSummary, CostRecord, TokenTotals } from './types';

// Codex includes cached reads in input. Apply the cache-only fallback before grouping messages.
export const BILLED_INPUT_SQL = `(CASE WHEN h.source = 'codex'
    THEN MAX(COALESCE(h.input_tokens, 0), COALESCE(h.cache_read_tokens, 0))
    ELSE COALESCE(h.input_tokens, 0) + COALESCE(h.cache_read_tokens, 0) END
    + COALESCE(h.cache_write_tokens, 0))`;

/** Compute USD cost for a single cost record based on model pricing. */
export function computeRecordCost(record: CostRecord): CostRecord {
    const pricing = resolvePricing(record.model);
    const costUsd =
        (record.inputTokens / 1_000_000) * pricing.inputPricePer1M +
        (record.outputTokens / 1_000_000) * pricing.outputPricePer1M;
    return { ...record, costUsd };
}

/**
 * Prompt-cache hit ratio for a totals bucket: cache-read input tokens over total
 * input tokens, in `[0, 1]`. The denominator is {@link TokenTotals.inputTokens}
 * — the billed total, cache reads and writes already included (that contract is
 * what makes the ratio ≤ 1; F7's 7,567,843.0% happened when the analyze fold fed
 * the cache-*exclusive* raw column through as `inputTokens`, so a cache-read
 * dwarfing fresh input produced an unbounded quotient).
 *
 * Returns `null` — never 0 — when the ratio is not knowable: no records carried provider
 * usage, or there were no input tokens to divide by. A `null` here is the "unavailable"
 * that callers must render as such rather than as 0%, honoring the 0281/0284 never-fabricate
 * invariant: absent telemetry is unknown, not a real zero.
 */
export function cacheHitRatio(
    totals: Pick<TokenTotals, 'inputTokens' | 'cacheReadTokens' | 'recordsWithUsage'>,
): number | null {
    if (totals.recordsWithUsage === 0) return null;
    if (totals.inputTokens <= 0) return null;
    const raw = totals.cacheReadTokens / totals.inputTokens;
    if (!Number.isFinite(raw)) return null;
    return Math.min(1, Math.max(0, raw));
}

/** Format a human-readable analytics summary string. */
export function formatSummary(summary: AnalyticsSummary): string {
    const lines: string[] = [];

    const totalCost = summary.totals.costUsd.toFixed(2);
    const totalInput = (summary.totals.inputTokens / 1_000_000).toFixed(1);
    const totalOutput = (summary.totals.outputTokens / 1_000_000).toFixed(1);

    lines.push(
        `Total: ${totalInput}M input / ${totalOutput}M output tokens · $${totalCost} · ${summary.totals.records} records`,
    );
    lines.push(`Cache hit: ${formatRatio(cacheHitRatio(summary.totals))} of input tokens served from cache`);
    lines.push('');

    // By source
    lines.push('By source:');
    const sourceEntries = Object.entries(summary.bySource).sort(byCostDesc);
    for (const entry of sourceEntries) {
        const [source, stats] = entry;
        lines.push(
            `  ${source.padEnd(12)} $${stats.costUsd.toFixed(2).padStart(8)}  ${(stats.inputTokens / 1_000_000).toFixed(1).padStart(6)}M in  ${(stats.outputTokens / 1_000_000).toFixed(1).padStart(6)}M out  ${String(stats.records).padStart(6)} rec`,
        );
    }
    lines.push('');

    // By model
    lines.push('By model:');
    const modelEntries = Object.entries(summary.byModel).sort(byCostDesc);
    for (const entry of modelEntries) {
        const [model, stats] = entry;
        lines.push(
            `  ${model.slice(0, 28).padEnd(28)} $${stats.costUsd.toFixed(2).padStart(8)}  ${(stats.inputTokens / 1_000_000).toFixed(1).padStart(6)}M in  ${(stats.outputTokens / 1_000_000).toFixed(1).padStart(6)}M out  ${String(stats.records).padStart(6)} rec`,
        );
    }

    return lines.join('\n');
}

/** Render a cache-hit ratio for humans: `42.0%`, or `n/a` when the ratio is unavailable
 *  (`null`) — never a fabricated `0.0%`. */
export function formatRatio(ratio: number | null): string {
    return ratio === null ? 'n/a' : `${(ratio * 100).toFixed(1)}%`;
}

/** Comparator that orders daily entries by ISO date string, ascending. */
export function byDateAsc(a: { date: string }, b: { date: string }): number {
    return a.date.localeCompare(b.date);
}

/** Comparator that orders `[key, stats]` entries by USD cost, descending. */
export function byCostDesc([, a]: [string, { costUsd: number }], [, b]: [string, { costUsd: number }]): number {
    return b.costUsd - a.costUsd;
}
