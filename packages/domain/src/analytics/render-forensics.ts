import type { HistoryArtifact, StepStat, StepSupportEntry } from './artifact';
import { selectorDigest } from './artifact';
import { cacheHitRatio } from './costs';
import type { DerivedVariables } from './derived';
import { fmtBytes, fmtDur } from './render-report';

/**
 * The 2 partial and 6 model-authored sections are **not** stubbed here - they are task
 * 0556's (skill-authored) half; a placeholder would read as a complete report and is the
 * same failure class as rendering unmeasured data as zero. The per-step rankings and
 * cache re-send waste sections (task 0581) render from additive artifact fields; a
 * pre-0581 artifact states `not available` for them (R5).
 *
 * Tokens, not prices (R3): renders provider-reported token counts and a cache-hit ratio. No
 * currency value anywhere — `costUsd` fields are deliberately unread, and this module adds no
 * consumer of `MODEL_PRICING`.
 *
 * Honest incompleteness (R5): sections whose derived inputs are missing state `not available`
 * rather than rendering zeros or vanishing. Renderers read fields; they never compute metrics
 * (percentages and phase walls from stored boundaries are presentation, not derivation).
 */
export function renderForensics(artifact: HistoryArtifact): string {
    const lines: string[] = [];
    const derived = artifact.derived ?? null;

    lines.push(`# History forensics report — generated ${artifact.generatedAt}`);
    lines.push(
        `spur ${artifact.spurVersion} · schema v${artifact.schemaVersion} · selector ${selectorDigest(artifact.selector)}`,
    );
    lines.push('');

    lines.push(...renderSessionSummary(artifact, derived));
    lines.push(...renderTimeDecomposition(derived));
    lines.push(...renderPhases(derived));
    lines.push(...renderToolExecutionTime(artifact));
    lines.push(...renderPerStep(artifact));
    lines.push(...renderBottlenecks(derived));
    lines.push(...renderProtocolUsage(artifact));
    lines.push(...renderSurfaceUsage(artifact));
    lines.push(...renderRawData(artifact));

    return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Section 1 — Session Data Summary (incl. Tool Breakdown + Token Profile)
// ---------------------------------------------------------------------------

function renderSessionSummary(artifact: HistoryArtifact, derived: DerivedVariables | null): string[] {
    const t = artifact.totals;
    const wall = derived !== null ? fmtWall(derived.timeDecomposition.spanMs) : 'not available (no derived block)';
    const lines = [
        '## Session Data Summary',
        '',
        '| Metric | Value |',
        '| --- | --- |',
        `| Sessions | ${fmtTopOf(artifact.population?.sessions, artifact.population?.appliedTop)} |`,
        `| Wall-clock span | ${wall} |`,
        `| Messages | ${t.messages.toLocaleString('en-US')} |`,
        `| Tool calls | ${t.toolCalls.toLocaleString('en-US')} |`,
        `| Records with provider usage | ${t.recordsWithUsage.toLocaleString('en-US')} of ${t.records.toLocaleString('en-US')} |`,
        `| Input tokens (billed, cache incl.) | ${t.inputTokens.toLocaleString('en-US')} |`,
        `| Output tokens | ${t.outputTokens.toLocaleString('en-US')} |`,
        '',
    ];

    lines.push(...renderToolBreakdown(artifact));
    lines.push(...renderTokenProfile(artifact));
    return lines;
}

function renderToolBreakdown(artifact: HistoryArtifact): string[] {
    const lines = [
        '',
        '### Tool Breakdown',
        '',
        '| Tool | Calls | Errors | Result bytes |',
        '| --- | ---: | ---: | ---: |',
    ];
    const totalCalls = artifact.totals.toolCalls;
    for (const tool of [...artifact.byTool].sort((a, b) => b.calls - a.calls)) {
        const share = totalCalls > 0 ? `${Math.round((tool.calls / totalCalls) * 100)}%` : 'n/a';
        lines.push(
            `| ${tool.toolName} | ${tool.calls.toLocaleString('en-US')} (${share}) | ${tool.errors} | ${fmtBytes(tool.resultBytes, tool.resultBytesMeasured, tool.calls)} |`,
        );
    }
    if (artifact.byTool.length === 0) {
        lines.push('| (no tool calls in selection) | | | |');
    }
    lines.push('');
    return lines;
}

function renderTokenProfile(artifact: HistoryArtifact): string[] {
    const t = artifact.totals;
    // Billed input includes cache reads + writes; fresh = what the model saw uncached.
    const fresh = Math.max(0, t.inputTokens - t.cacheReadTokens - t.cacheWriteTokens);
    const lines = [
        '### Token Profile',
        '',
        `- Billed input: ${t.inputTokens.toLocaleString('en-US')} (fresh ${fresh.toLocaleString('en-US')} · cache-read ${t.cacheReadTokens.toLocaleString('en-US')} · cache-write ${t.cacheWriteTokens.toLocaleString('en-US')})`,
        `- Output: ${t.outputTokens.toLocaleString('en-US')}`,
        `- Cache-hit ratio: ${formatCacheHitRatio(t.cacheReadTokens, t.inputTokens, t.recordsWithUsage)}`,
        '',
    ];
    if (Object.keys(artifact.byModel).length > 0) {
        lines.push(
            '| Model | Messages | Input | Output | Cache read | Cache write | Cache hit |',
            '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
        );
        for (const [model, bucket] of Object.entries(artifact.byModel)) {
            const ratio = cacheHitRatio(bucket);
            lines.push(
                `| ${model} | ${bucket.messages.toLocaleString('en-US')} | ${bucket.inputTokens.toLocaleString('en-US')} | ${bucket.outputTokens.toLocaleString('en-US')} | ${bucket.cacheReadTokens.toLocaleString('en-US')} | ${bucket.cacheWriteTokens.toLocaleString('en-US')} | ${ratio === null ? 'n/a' : `${(ratio * 100).toFixed(2)}%`} |`,
            );
        }
        lines.push('');
    }
    return lines;
}

// ---------------------------------------------------------------------------
// Section 2 — Time Decomposition headline
// ---------------------------------------------------------------------------

function renderTimeDecomposition(derived: DerivedVariables | null): string[] {
    const lines = ['## Time Decomposition', ''];
    if (derived === null) {
        lines.push(NOT_AVAILABLE_DERIVED, '');
        return lines;
    }
    const d = derived.timeDecomposition;
    const accountedTotal = (d.llmMs ?? 0) + (d.toolMs ?? 0) + d.idleMs + d.unattributedMs;
    const legacyPct = (ms: number) => (d.spanMs > 0 ? `${Math.round((ms / d.spanMs) * 100)}%` : 'n/a');
    const accountedPct = (ms: number) => (accountedTotal > 0 ? `${Math.round((ms / accountedTotal) * 100)}%` : 'n/a');
    const hasAccounting = typeof d.excludedMeasuredMs === 'number' || typeof d.validSpanExcessMs === 'number';
    if (hasAccounting) {
        lines.push(
            '| Component | Time | Share of accounted work |',
            '| --- | ---: | ---: |',
            `| LLM latency (assistant duration) | ${naOrValue(d.llmMs, fmtWall)} | ${d.llmMs === null ? 'not available' : accountedPct(d.llmMs)} |`,
            `| Tool execution | ${naOrValue(d.toolMs, fmtWall)} | ${d.toolMs === null ? 'not available' : accountedPct(d.toolMs)} |`,
            `| Idle / overhead | ${fmtWall(d.idleMs)} | ${accountedPct(d.idleMs)} |`,
            `| Unattributed (unmeasured durations) | ${fmtWall(d.unattributedMs)} | ${accountedPct(d.unattributedMs)} — check the Section Support matrix below; an instrumentation gap reads as unattributed work. |`,
            `| **Accounted work total** | **${fmtWall(accountedTotal)}** | **${accountedTotal > 0 ? '100%' : 'n/a'}** |`,
            '',
            `- Wall span (separate): ${fmtWall(d.spanMs)} — accounted work is not exclusive elapsed time; aggregate work can exceed the span.`,
            `- Excluded-span measured work: ${fmtWall(d.excludedMeasuredMs ?? 0)} ms · valid-span measured excess: ${fmtWall(d.validSpanExcessMs ?? 0)} ms (accounting residuals — overlap, clipped boundary, or imperfect measurement are hypotheses, not proven physical overlap).`,
            d.spanExcludedSessions > 0
                ? `_Span excludes ${d.spanExcludedSessions} session(s) with unusable timestamps (sentinel-only or non-ISO); their measured durations still count as excluded-span measured work._`
                : '',
            '',
        );
        return lines;
    }
    // Legacy artifacts carry only span-relative shares: label them nonexclusive and separate wall.
    const components = (d.llmMs ?? 0) + (d.toolMs ?? 0) + d.idleMs + d.unattributedMs;
    const exceeds = components > d.spanMs && d.spanMs > 0;
    lines.push(
        '| Component | Time | Legacy share of wall (nonexclusive) |',
        '| --- | ---: | ---: |',
        `| LLM latency (assistant duration) | ${naOrValue(d.llmMs, fmtWall)} | ${d.llmMs === null ? 'not available' : legacyPct(d.llmMs)} |`,
        `| Tool execution | ${naOrValue(d.toolMs, fmtWall)} | ${d.toolMs === null ? 'not available' : legacyPct(d.toolMs)} |`,
        `| Idle / overhead | ${fmtWall(d.idleMs)} | ${legacyPct(d.idleMs)} |`,
        `| Unattributed (unmeasured durations) | ${fmtWall(d.unattributedMs)} | ${legacyPct(d.unattributedMs)} — check the Section Support matrix below; an instrumentation gap reads as unattributed work. |`,
        `| **Wall clock (span, separate)** | **${fmtWall(d.spanMs)}** | 100% |`,
        '',
        exceeds
            ? `_Components exceed wall span by ${fmtWall(components - d.spanMs)}; legacy shares are nonexclusive ratios, not elapsed-time attribution._`
            : '',
        d.spanExcludedSessions > 0
            ? `_Span excludes ${d.spanExcludedSessions} session(s) with unusable timestamps (sentinel-only or non-ISO); their measured durations still count above._`
            : '',
        '',
    );
    return lines;
}

// ---------------------------------------------------------------------------
// Section 3 — Per-Phase table
// ---------------------------------------------------------------------------

function renderPhases(derived: DerivedVariables | null): string[] {
    const lines = ['## Per-Phase Breakdown', ''];
    if (derived === null) {
        lines.push(NOT_AVAILABLE_DERIVED, '');
        return lines;
    }
    if (derived.phases.phaseSupport === 'unsupported') {
        lines.push(
            '> not available — this selection carries no todo-tool phase signal, so phases cannot be extracted.',
            '',
        );
        return lines;
    }
    lines.push('| # | Phase | Started | Wall |', '| ---: | --- | --- | ---: |');
    derived.phases.phases.forEach((phase, i) => {
        // Null boundary = never observed in the todo signal (0677): absent, not fabricated.
        // Both boundaries observed is the only state with an elapsed duration.
        const wallMs =
            phase.startedAt !== null && phase.endedAt !== null
                ? Date.parse(phase.endedAt) - Date.parse(phase.startedAt)
                : null;
        lines.push(
            `| ${i} | ${phase.name} | ${phase.startedAt ?? 'not available'} | ${wallMs === null ? 'not available' : fmtWall(wallMs)} |`,
        );
    });
    if (derived.phases.phases.length === 0) {
        lines.push('| (todo signal present but no phases extracted) | | | |');
    }
    if ((derived.phases.invalidPhaseCount ?? 0) > 0) {
        lines.push(
            '',
            `> ${derived.phases.invalidPhaseCount} further phase(s) were excluded: their observed boundaries are out of order and must not enter elapsed-duration analysis as positive intervals.`,
        );
    }
    lines.push('');
    return lines;
}

// ---------------------------------------------------------------------------
// Section 4 — Per-Tool Execution Time
// ---------------------------------------------------------------------------

function renderToolExecutionTime(artifact: HistoryArtifact): string[] {
    const lines = [
        '## Per-Tool Execution Time',
        '',
        '| Tool | Total | Mean | Max | Unmeasured calls |',
        '| --- | ---: | ---: | ---: | ---: |',
    ];
    for (const tool of [...artifact.byTool].sort((a, b) => b.durationMsTotal - a.durationMsTotal)) {
        lines.push(
            `| ${tool.toolName} | ${fmtToolDur(tool.durationMsTotal, tool)} | ${fmtToolDur(tool.durationMsMean, tool)} | ${fmtToolDur(tool.durationMsMax, tool)} | ${tool.durationUnmeasured} |`,
        );
    }
    if (artifact.byTool.length === 0) {
        lines.push('| (no tool calls in selection) | | | | |');
    }
    lines.push('');
    return lines;
}

// ---------------------------------------------------------------------------
// Section 5 - Per-Step Analysis (0581)
// ---------------------------------------------------------------------------

const NOT_AVAILABLE_PER_STEP =
    '> not available - artifact predates the per-step sections (rerun `spur history analyze`)';

function renderPerStep(artifact: HistoryArtifact): string[] {
    const lines = ['## Per-Step Analysis', ''];
    if (
        artifact.topStepsByTokens === undefined &&
        artifact.topStepsByDuration === undefined &&
        artifact.cacheWaste === undefined &&
        artifact.stepSupport === undefined
    ) {
        lines.push(NOT_AVAILABLE_PER_STEP, '');
        return lines;
    }
    if ((artifact.stepSupport?.length ?? 0) > 0) {
        lines.push(
            '### Section Support',
            '',
            '| Source | Assistant steps (raw watermarked) | Tokens | Time | Cache |',
            '| --- | ---: | --- | --- | --- |',
        );
        for (const e of artifact.stepSupport ?? []) {
            lines.push(
                `| ${e.source} | ${e.assistantSteps.toLocaleString('en-US')} | ${e.stepsWithUsage > 0 ? 'yes' : 'no'} | ${timeSupport(e)} | ${e.stepsWithCacheRead > 0 ? 'yes' : 'no'} |`,
            );
        }
        lines.push(
            '',
            '_Assistant steps are raw watermarked counts; duration/usage denominators in bySource use the request-deduped, poll-excluded message rollup, so the two denominators can differ._',
            '',
        );
    }
    lines.push(...renderTopStepsByTokens(artifact));
    lines.push(...renderTopStepsByDuration(artifact));
    lines.push(...renderCacheWaste(artifact));
    return lines;
}

function renderTopStepsByTokens(artifact: HistoryArtifact): string[] {
    const lines = ['### Top Steps by Total Tokens', ''];
    if (artifact.topStepsByTokens === undefined) {
        lines.push(NOT_AVAILABLE_PER_STEP, '');
        return lines;
    }
    if (artifact.topStepsByTokens.length === 0) {
        lines.push('(no assistant steps with provider usage in selection)', '');
        return lines;
    }
    const multiSource = (artifact.stepSupport?.length ?? 0) > 1;
    lines.push(
        ...(multiSource
            ? [
                  '| Model | Source | Input | Cache read | Output | Duration | Session |',
                  '| --- | --- | ---: | ---: | ---: | ---: | --- |',
              ]
            : [
                  '| Model | Input | Cache read | Output | Duration | Session |',
                  '| --- | ---: | ---: | ---: | ---: | --- |',
              ]),
    );
    for (const s of artifact.topStepsByTokens) {
        lines.push(`| ${stepRowCells(s, multiSource).join(' | ')} |`);
    }
    lines.push('');
    return lines;
}

/**
 * The Time column's support verdict. `derived` is not a weaker `yes` — it is a different
 * measurement: an ETL timestamp delta that includes queue and network time, versus the
 * provider's own number (0702 R2). Reporting both as `yes` would let a reader compare
 * latency across sources that are not measuring the same thing.
 */
function timeSupport(e: StepSupportEntry): string {
    if (e.stepsWithDuration === 0) return 'no';
    if (e.stepsWithDerivedDuration === 0) return 'yes';
    if (e.stepsWithDerivedDuration >= e.stepsWithDuration) return 'derived';
    return 'yes (mixed)';
}

function renderTopStepsByDuration(artifact: HistoryArtifact): string[] {
    const lines = ['### Top Steps by Duration', ''];
    if (artifact.topStepsByDuration === undefined) {
        lines.push(NOT_AVAILABLE_PER_STEP, '');
        return lines;
    }
    if (artifact.topStepsByDuration.length === 0) {
        lines.push('(no assistant steps carry measured duration in selection)', '');
        return lines;
    }
    const support = artifact.stepSupport;
    if (support !== undefined) {
        const totalSteps = support.reduce((sum, e) => sum + e.assistantSteps, 0);
        const measured = support.reduce((sum, e) => sum + e.stepsWithDuration, 0);
        if (totalSteps > measured) {
            lines.push(
                `Excluding ${(totalSteps - measured).toLocaleString('en-US')} assistant step(s) without measured duration.`,
                '',
            );
        }
    }
    const multiSource = (artifact.stepSupport?.length ?? 0) > 1;
    lines.push(
        ...(multiSource
            ? [
                  '| Model | Source | Input | Cache read | Output | Duration | Session |',
                  '| --- | --- | ---: | ---: | ---: | ---: | --- |',
              ]
            : [
                  '| Model | Input | Cache read | Output | Duration | Session |',
                  '| --- | ---: | ---: | ---: | ---: | --- |',
              ]),
    );
    for (const s of artifact.topStepsByDuration) {
        lines.push(`| ${stepRowCells(s, multiSource).join(' | ')} |`);
    }
    lines.push('');
    return lines;
}

function renderCacheWaste(artifact: HistoryArtifact): string[] {
    const lines = ['### Cache Re-Send Waste', ''];
    const cw = artifact.cacheWaste;
    if (cw === undefined) {
        lines.push(NOT_AVAILABLE_PER_STEP, '');
        return lines;
    }
    if (cw.steps === 0) {
        lines.push('(no assistant step met the re-send filter: input > 100,000 tokens and < 10% cache reuse)', '');
        return lines;
    }
    lines.push(
        `Re-sent context: ${cw.steps.toLocaleString('en-US')} steps · ${cw.inputTokens.toLocaleString('en-US')} fresh input tokens (input > 100,000 and < 10% cache reuse).`,
        '',
    );
    if (cw.topSteps.length > 0) {
        lines.push(
            '| Model | Input | Cache read | Reuse % | Previous model | Gap | Session |',
            '| --- | ---: | ---: | ---: | --- | ---: | --- |',
        );
        for (const s of cw.topSteps) {
            const reuse =
                s.cacheReadTokens !== null && s.inputTokens !== null && s.inputTokens > 0
                    ? `${((s.cacheReadTokens / s.inputTokens) * 100).toFixed(1)}%`
                    : 'n/a';
            lines.push(
                `| ${s.model ?? 'unknown'} | ${fmtTok(s.inputTokens)} | ${fmtTok(s.cacheReadTokens)} | ${reuse} | ${s.previousModel ?? 'n/a'} | ${s.previousGapMs == null ? 'n/a' : fmtDur(s.previousGapMs)} | ${fmtSessionId(s.sessionId)} |`,
            );
        }
        lines.push('');
    }
    return lines;
}

/** Step table row cells shared by the token and duration rankings (source column when multi-source). */
function stepRowCells(s: StepStat, multiSource: boolean): string[] {
    return [
        s.model ?? 'unknown',
        ...(multiSource ? [s.source] : []),
        fmtTok(s.inputTokens),
        fmtTok(s.cacheReadTokens),
        fmtTok(s.outputTokens),
        s.durationMs === null ? 'n/a' : fmtDur(s.durationMs),
        fmtSessionId(s.sessionId),
    ];
}

// ---------------------------------------------------------------------------
// Section 6 - Bottleneck Ranking
// ---------------------------------------------------------------------------

function renderBottlenecks(derived: DerivedVariables | null): string[] {
    const lines = ['## Bottleneck Ranking', ''];
    if (derived === null) {
        lines.push(NOT_AVAILABLE_DERIVED, '');
        return lines;
    }
    const hasAccountedShare = derived.bottlenecks.some((b) => typeof b.accountedShare === 'number');
    lines.push(
        hasAccountedShare
            ? '| Rank | Bottleneck | Time | Share of accounted work |'
            : '| Rank | Bottleneck | Time | Legacy share of wall (nonexclusive) |',
        '| ---: | --- | ---: | ---: |',
    );
    derived.bottlenecks.forEach((b, i) => {
        const share = hasAccountedShare ? (b.accountedShare ?? 0) : b.share;
        lines.push(`| ${i + 1} | ${b.label} | ${fmtWall(b.ms)} | ${Math.round(share * 100)}% |`);
    });
    if (derived.bottlenecks.length === 0) {
        lines.push('| (no bottleneck exceeded the ranking threshold) | | | |');
    }
    if (!hasAccountedShare) {
        lines.push(
            '',
            '_Legacy share is ms / wall span clamped to 100% and is nonexclusive when components exceed the span._',
        );
    }
    lines.push('');
    return lines;
}

// ---------------------------------------------------------------------------
// Section 8 (continued) — Protocol usage: the MCP / A2A / auth surfaces
// ---------------------------------------------------------------------------

/**
 * Protocol usage (task 1398 R4). An absent `protocolUsage` block or an empty window renders
 * `not available (no protocol events in window)` — never zeros, which would read as "measured and
 * quiet" when nothing was actually measured.
 */
function renderProtocolUsage(artifact: HistoryArtifact): string[] {
    const usage = artifact.protocolUsage;
    const lines = ['### Protocol Usage', ''];
    if (usage === undefined) {
        lines.push('not available (artifact predates protocol usage collection)', '');
        return lines;
    }
    const total = usage.tools.length + usage.resources.length + usage.a2a.length + usage.authDenied.length;
    if (total === 0) {
        lines.push('not available (no protocol events in window)', '');
        return lines;
    }
    if (usage.tools.length > 0) {
        lines.push(
            '| Tool | Calls | Failures | Failure rate | p50 | p95 | Unmeasured |',
            '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
        );
        for (const tool of usage.tools) {
            lines.push(
                `| ${tool.tool} | ${tool.calls} | ${tool.failures} | ${Math.round(tool.failureRate * 100)}% | ${naOrValue(tool.p50Ms, fmtDur)} | ${naOrValue(tool.p95Ms, fmtDur)} | ${tool.durationUnmeasured} |`,
            );
        }
        lines.push('');
    }
    if (usage.resources.length > 0) {
        lines.push('| Resource | Reads | Failures |', '| --- | ---: | ---: |');
        for (const resource of usage.resources) {
            lines.push(`| ${resource.uri} | ${resource.reads} | ${resource.failures} |`);
        }
        lines.push('');
    }
    if (usage.a2a.length > 0) {
        lines.push('| Member | Received | Replayed | Conflict | Cancelled |', '| --- | ---: | ---: | ---: | ---: |');
        for (const member of usage.a2a) {
            lines.push(
                `| ${member.member} | ${member.received} | ${member.replayed} | ${member.conflict} | ${member.cancelled} |`,
            );
        }
        lines.push('');
    }
    if (usage.authDenied.length > 0) {
        lines.push('| Surface | Reason | Count |', '| --- | --- | ---: |');
        for (const denial of usage.authDenied) {
            lines.push(`| ${denial.surface} | ${denial.reason} | ${denial.count} |`);
        }
        lines.push('');
    }
    return lines;
}

// ---------------------------------------------------------------------------
// Section 8 (continued) — Authored-surface usage (task 1399, feature H85)
// ---------------------------------------------------------------------------

/**
 * Surface usage (1399 R4). Zero-use is only a claim when the window can support it: a window under
 * 30 days renders `not comparable (window < 30d)` and names no unused surface. MCP tool zero-use is
 * not derived here at all — it stays a telemetry gap naming the reason, because the tool catalog is
 * not part of this artifact.
 */
function renderSurfaceUsage(artifact: HistoryArtifact): string[] {
    const usage = artifact.surfaceUsage;
    const lines = ['### Surface Usage', ''];
    if (usage === undefined) {
        lines.push('not available (artifact predates surface usage collection)', '');
        return lines;
    }
    if (usage.items.length === 0) {
        lines.push('not available (no plugin command/skill inventory resolved)', '');
        return lines;
    }
    const commands = usage.items.filter((item) => item.kind === 'command');
    const skills = usage.items.filter((item) => item.kind === 'skill');
    if (commands.length > 0) {
        lines.push('| Command | Calls |', '| --- | ---: |');
        for (const item of commands) lines.push(`| ${item.name} | ${item.calls} |`);
        lines.push('');
    }
    if (skills.length > 0) {
        lines.push('| Skill | Calls |', '| --- | ---: |');
        for (const item of skills) lines.push(`| ${item.name} | ${item.calls} |`);
        lines.push('');
    }
    if (!usage.comparable) {
        const window = usage.windowDays === null ? 'unbounded window' : `window ${Math.round(usage.windowDays)}d`;
        lines.push(`not comparable (window < 30d — ${window}); zero-use is not claimed`, '');
        return lines;
    }
    if (usage.zeroUse.length === 0) {
        lines.push('no zero-use surface in window', '');
        return lines;
    }
    lines.push('| Zero-use surface | Kind |', '| --- | --- |');
    for (const item of usage.zeroUse) lines.push(`| ${item.name} | ${item.kind} |`);
    lines.push('');
    return lines;
}

// ---------------------------------------------------------------------------
// Section 7 - Raw Data appendix
// ---------------------------------------------------------------------------

function renderRawData(artifact: HistoryArtifact): string[] {
    const s = artifact.selector;
    const p = artifact.population;
    const lines = [
        '## Raw Data',
        '',
        `- Selector: since=${s.since ?? '-'} until=${s.until ?? '-'} sources=${s.sources ? s.sources.join(',') : 'all'} session=${s.sessionId ?? '-'} run=${s.runId ?? '-'} task=${s.taskWbs ?? '-'}`,
        `- Counts: ${fmtTopOf(p?.sessions, p?.appliedTop)} sessions · ${fmtTopOf(p?.tools, p?.appliedTop)} tools · ${p?.loops ?? artifact.loops.length} loops · ${p?.warnings ?? artifact.warnings.length} warnings`,
    ];
    if (artifact.warnings.length > 0) {
        lines.push('- Warnings:');
        for (const w of artifact.warnings) {
            lines.push(`  - ${w.code}${w.source !== undefined ? ` (${w.source})` : ''} — ${w.detail}`);
        }
    }
    if (artifact.coverage.length > 0) {
        lines.push(
            '',
            '| Source | Status | Files | Messages | Tool calls | Unknown | Last imported | Parse err | Validation err |',
            '| --- | --- | ---: | ---: | ---: | ---: | --- | ---: | ---: |',
        );
        for (const c of artifact.coverage) {
            const parseTrunc = c.parseErrorSamples.length >= MAX_ERROR_SAMPLES ? ' (truncated)' : '';
            const validationTrunc = c.validationErrorSamples.length >= MAX_ERROR_SAMPLES ? ' (truncated)' : '';
            lines.push(
                `| ${c.source} | ${c.status} | ${c.files} | ${c.messages} | ${c.toolCalls} | ${c.unknownRecords} | ${c.lastImportedAt ?? 'not available'} | ${c.parseErrors}${parseTrunc} | ${c.validationErrors}${validationTrunc} |`,
            );
        }
    }
    if (
        artifact.unknownModelRecordsBySource !== undefined &&
        Object.keys(artifact.unknownModelRecordsBySource).length > 0
    ) {
        const unknownRows = Object.entries(artifact.unknownModelRecordsBySource).sort(([a], [b]) => a.localeCompare(b));
        const reasons = artifact.unknownModelReasonsBySource;
        const unknownTotal = unknownRows.reduce((sum, [, n]) => sum + n, 0);
        lines.push(
            '',
            '### Unknown model records by source',
            '',
            reasons
                ? '| Source | Unknown model records | Missing with usage | Missing without usage |'
                : '| Source | Unknown model records |',
            reasons ? '| --- | ---: | ---: | ---: |' : '| --- | ---: |',
            ...unknownRows.map(([source, n]) => {
                const split = reasons?.[source];
                return (
                    `| ${source} | ${n} |` +
                    (reasons ? ` ${split?.missingWithUsage ?? 'n/a'} | ${split?.missingWithoutUsage ?? 'n/a'} |` : '')
                );
            }),
            `| **Total** | **${unknownTotal}** |${reasons ? ' | |' : ''}`,
            '',
            '_Aggregated from the same watermarked, request-deduped message rollup as byModel; the total equals byModel.unknown.records. The shared `unknown` bucket collapses missing and unsupported model identity; reason is not inferred from this count._',
        );
    }
    if (artifact.messageAccounting !== undefined && artifact.messageAccounting.length > 0) {
        const rows = artifact.messageAccounting;
        const total = rows.reduce(
            (acc, r) => ({
                raw: acc.raw + r.raw,
                watermarkExcluded: acc.watermarkExcluded + r.watermarkExcluded,
                requestDedupExcluded: acc.requestDedupExcluded + r.requestDedupExcluded,
                folded: acc.folded + r.folded,
            }),
            { raw: 0, watermarkExcluded: 0, requestDedupExcluded: 0, folded: 0 },
        );
        lines.push(
            '',
            '### Message accounting',
            '',
            '| Source | Raw | Watermark excluded | Request-dedup excluded | Folded |',
            '| --- | ---: | ---: | ---: | ---: |',
            ...rows.map(
                (r) => `| ${r.source} | ${r.raw} | ${r.watermarkExcluded} | ${r.requestDedupExcluded} | ${r.folded} |`,
            ),
            `| **Total** | **${total.raw}** | **${total.watermarkExcluded}** | **${total.requestDedupExcluded}** | **${total.folded}** |`,
            '',
            '_Raw import messages reconcile as raw = watermark-excluded + request-dedup-excluded + folded; folded is the watermarked/deduplicated analytics count._',
        );
    }
    return lines;
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const NOT_AVAILABLE_DERIVED = '> not available — artifact has no derived block (rerun `spur history analyze`)';

const MAX_ERROR_SAMPLES = 20;

/**
 * Format a leaderboard label truthfully (HA-S1, ADR-080). The population and applied
 * depth come from the artifact's `population` block — never reconstructed from an array
 * length. When the applied depth falls below the true population the leaderboard was
 * truncated, so it renders `top N of M`; when the whole population is shown it renders
 * the plain count; a pre-HA-S1 artifact (no population) is `not available`.
 */
function fmtTopOf(population: number | undefined, appliedTop: number | undefined): string {
    if (population === undefined) {
        return 'not available';
    }
    if (appliedTop !== undefined && appliedTop < population) {
        return `top ${appliedTop} of ${population.toLocaleString('en-US')}`;
    }
    return population.toLocaleString('en-US');
}

/** Absent-not-zero rendering (0677 R4): a null measurement is `not available`, never zero. */
export function naOrValue(v: number | null, fmt: (n: number) => string): string {
    return v === null ? 'not available' : fmt(v);
}

/** Wall-clock formatting for forensics scales: `86ms` → `1.2s` → `3.4m` → `5.2h`. */
export function fmtWall(ms: number): string {
    if (ms < 1000) return `${Math.round(ms)}ms`;
    if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
    if (ms < 3_600_000) return `${(ms / 60_000).toFixed(1)}m`;
    return `${(ms / 3_600_000).toFixed(1)}h`;
}

/**
 * Cache-hit ratio (R3): share of billed input tokens served from the provider's prompt cache.
 * `n/a` when no record carried provider usage — the never-fabricate invariant means unknown
 * cache dimensions render unavailable, not 0%.
 */
function formatCacheHitRatio(cacheRead: number, billedInput: number, recordsWithUsage: number): string {
    if (recordsWithUsage === 0) {
        return 'n/a — no records carried provider usage data';
    }
    if (billedInput === 0) {
        return 'n/a — no input tokens reported';
    }
    return `${((cacheRead / billedInput) * 100).toFixed(1)}% of billed input served from cache`;
}

/** Token cell for per-step tables: null is unmeasured, rendered `n/a` (R5). */
function fmtTok(n: number | null): string {
    return n === null ? 'n/a' : n.toLocaleString('en-US');
}

/** Session ids are uuid-scale; keep the table readable with a stable prefix. */
function fmtSessionId(id: string): string {
    return id.length > 12 ? `${id.slice(0, 12)}…` : id;
}

/** Tool duration with the all-unmeasured -> `n/a` convention (never zero for unknown). */
function fmtToolDur(ms: number, bucket: { durationUnmeasured: number; calls: number }): string {
    const allUnmeasured = bucket.calls > 0 && bucket.durationUnmeasured === bucket.calls;
    return allUnmeasured ? 'n/a' : fmtDur(ms);
}
