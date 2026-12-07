import { resolve } from 'node:path';
import { MarkdownDocument } from '@gobing-ai/spur-domain';
import {
    createNodeFileSystem,
    type FileSystem,
    NodeProcessExecutor,
    type ProcessExecutor,
    type ProcessResult,
} from '@gobing-ai/ts-runtime';
import { checkFollowupLedger, type FollowupLedgerResult, type FollowupLedgerRow } from '../services/feature-inventory';
import { isTaskFrozen, undeprecateTaskCommand } from '../services/task-freeze';
import {
    computePlanningDigest,
    lintPremiseEvidence,
    type PremiseLintIo,
    readyRefineCommand,
    verifyReadyChecks,
} from '../services/task-readiness';
import { parseSpurHandoff, SPUR_HANDOFF_SCHEMA_ID } from './handoff-schema';
import { splitLaunchCommand } from './split-launch-command';

/**
 * Options configuring idea handoff finalization.
 */
export interface FinalizeIdeaHandoffOptions {
    /** Project root directory. */
    projectRoot?: string;
    /** Pipeline run identifier. */
    runId: string;
    /** Feature identifier. */
    featureId: string;
    /** Spur binary name or path. */
    spurBin?: string;
    /** Lossless CLI default launch. */
    spurArgv?: readonly string[];
    /** FileSystem abstraction. */
    fileSystem?: FileSystem;
    /** ProcessExecutor abstraction. */
    processExecutor?: ProcessExecutor;
}

/**
 * Result returned by idea handoff finalization.
 */
export interface FinalizeIdeaHandoffResult {
    /** Whether the finalization succeeded. */
    ok: boolean;
    /** List of created WBS identifiers. */
    wbsList: string[];
    /** Recommended next command. */
    nextCommand: string;
    /** Path to generated handoff markdown report. */
    reportPath: string;
    /** Path to the typed `spur.handoff/v1` artifact written beside it (G82 1548 R2). */
    handoffPath: string;
    /** Error message if finalization failed. */
    error?: string;
}

/** The typed handoff artifact path for one run (G82 1548). */
function handoffPathOf(runDir: string, runId: string): string {
    return resolve(runDir, `${runId}-idea-handoff.json`);
}

/**
 * Format the failure evidence a ProcessResult actually carries — a spawn failure
 * surfaces as `exitCode: null` with empty stderr, so the empty-stderr symptom is
 * made explicit rather than rendered as a bare trailing colon (task 0667 R5).
 */
function processEvidence(r: ProcessResult): string {
    return `exit=${r.exitCode ?? 'null'}${r.signal ? ` signal=${r.signal}` : ''}: ${r.stderr.trim() || 'no stderr'}`;
}

/**
 * Frontmatter `feature_id` of a task document, or null when absent/blank.
 * Parsed with the same MarkdownDocument machinery as `computePlanningDigest`.
 */
function taskFrontmatterFeatureId(raw: string): string | null {
    const data = MarkdownDocument.parse(raw, 'task').frontmatterData ?? {};
    const value = data.feature_id;
    return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * Premise-citation lint IO over the injected FileSystem (task 0947): cited
 * paths resolve repo-root relative; an unreadable file reports -1 so its
 * citations fail closed instead of passing.
 */
function premiseLintIo(root: string, fs: FileSystem): PremiseLintIo {
    return {
        fileExists: async (p) => fs.exists(resolve(root, p)),
        lineCount: async (p) => {
            try {
                const lines = (await fs.readFile(resolve(root, p))).split('\n');
                return lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
            } catch {
                return -1;
            }
        },
    };
}

/**
 * Ledger rows must match the documented array shape the feature-create shell gate
 * writes (idea-pipeline.yaml): `[{item: "I<n>", disposition: "filed"|"existing",
 * featureId, title}]`. Returns null for anything else (1434 R3 fail closed).
 */
function parseFollowupLedgerRows(parsed: unknown): FollowupLedgerRow[] | null {
    if (!Array.isArray(parsed)) return null;
    const rows: FollowupLedgerRow[] = [];
    for (const row of parsed) {
        if (typeof row !== 'object' || row === null) return null;
        const r = row as Record<string, unknown>;
        if (typeof r.item !== 'string' || !/^I\d+$/.test(r.item)) return null;
        if (r.disposition !== 'filed' && r.disposition !== 'existing') return null;
        if (typeof r.featureId !== 'string' || r.featureId === '') return null;
        if (typeof r.title !== 'string') return null;
        rows.push({ item: r.item, disposition: r.disposition, featureId: r.featureId, title: r.title });
    }
    return rows;
}

/**
 * Deterministically finalizes an idea pipeline run by validating batch creation,
 * applying task dependencies via `spur task deps`, refreshing feature roster,
 * running per-task readiness checks, and authoring the handoff markdown report.
 *
 * @param options - Handoff finalization options.
 * @returns Finalization result.
 */
export async function finalizeIdeaHandoff(options: FinalizeIdeaHandoffOptions): Promise<FinalizeIdeaHandoffResult> {
    const root = options.projectRoot ?? process.cwd();
    const fs = options.fileSystem ?? createNodeFileSystem();
    const executor = options.processExecutor ?? new NodeProcessExecutor();
    const spurBin = options.spurBin ?? 'spur';
    const { runId, featureId } = options;

    const runDir = resolve(root, '.spur', 'run');
    const batchPath = resolve(runDir, `${runId}-idea-task-batch.json`);
    const resultPath = resolve(runDir, `${runId}-idea-batch-create-result.json`);
    const orderPath = resolve(runDir, `${runId}-idea-task-order.json`);
    // Run-scoped ready evidence written by the creation-preparation stage
    // (F21 0788). Optional: a run without evidence falls back to per-task
    // refine actions below — exit 0 from `task check` alone is never readiness.
    const readyPath = resolve(runDir, `${runId}-idea-ready.json`);
    const reportPath = resolve(runDir, `${runId}-idea-handoff.md`);
    // I15 1434: run-scoped idea-eval report (written by discovery) + follow-up ledger
    // (written by feature-create) — the completeness check's inputs.
    const evalReportPath = resolve(runDir, `${runId}-idea-eval-report.md`);
    const ledgerPath = resolve(runDir, `${runId}-idea-followups.json`);

    // Split the launch string once: `spurBin` legitimately resolves to `"<bun> <mainModule>"`
    // under the JS-runtime launch modes (resolveSpurBin), and the executor hands `command`
    // verbatim to execa without shell-splitting — a multi-word string would ENOENT. Reject
    // before any subprocess and any report (R1/R4).
    const spurSplit = options.spurArgv?.length
        ? { command: options.spurArgv[0] as string, leadingArgs: options.spurArgv.slice(1) }
        : splitLaunchCommand(spurBin, 'idea-handoff "spurBin"');
    if ('error' in spurSplit) {
        return {
            ok: false,
            wbsList: [],
            nextCommand: '',
            reportPath,
            handoffPath: handoffPathOf(runDir, runId),
            error: spurSplit.error,
        };
    }
    const spurCommand = spurSplit.command;
    const spurArgsPrefix = spurSplit.leadingArgs;

    if (!(await fs.exists(batchPath)) || !(await fs.exists(resultPath)) || !(await fs.exists(orderPath))) {
        return {
            ok: false,
            wbsList: [],
            nextCommand: '',
            reportPath,
            handoffPath: handoffPathOf(runDir, runId),
            error: 'Required batch, result, or order files missing in .spur/run/',
        };
    }

    try {
        const batch = JSON.parse(await fs.readFile(batchPath)) as Array<{ name: string }>;
        const result = JSON.parse(await fs.readFile(resultPath)) as { wbs: string[] };
        const order = JSON.parse(await fs.readFile(orderPath)) as Array<{
            name: string;
            depends_on_names?: string[];
        }>;
        /** Per-task row of `<runId>-idea-ready.json` (structural view). */
        interface EvidenceRow {
            wbs?: unknown;
            status?: unknown;
            planningDigest?: unknown;
            checks?: unknown;
        }
        const sidecarExists = await fs.exists(readyPath);
        const evidenceRows: EvidenceRow[] = await (async () => {
            if (!sidecarExists) return [];
            try {
                const parsed: unknown = JSON.parse(await fs.readFile(readyPath));
                const tasks =
                    typeof parsed === 'object' && parsed !== null && 'tasks' in parsed
                        ? (parsed as { tasks: unknown }).tasks
                        : undefined;
                return Array.isArray(tasks) ? (tasks as EvidenceRow[]) : [];
            } catch {
                return [];
            }
        })();
        const evidenceByWbs = new Map<string, EvidenceRow>();
        for (const row of evidenceRows) {
            if (typeof row?.wbs === 'string') evidenceByWbs.set(row.wbs, row);
        }

        if (!Array.isArray(batch) || !Array.isArray(result?.wbs) || !Array.isArray(order)) {
            return {
                ok: false,
                wbsList: [],
                nextCommand: '',
                reportPath,
                handoffPath: handoffPathOf(runDir, runId),
                error: 'Malformed batch, result, or order JSON structure',
            };
        }

        if (batch.length !== result.wbs.length) {
            return {
                ok: false,
                wbsList: result.wbs,
                nextCommand: '',
                reportPath,
                handoffPath: handoffPathOf(runDir, runId),
                error: `Batch size mismatch: ${batch.length} items declared but ${result.wbs.length} WBS created`,
            };
        }

        // ── I15 1434: fail-closed follow-up ledger completeness ──
        // Runs before any dependency write or report so a bad ledger costs no side effects.
        let followupFiled: FollowupLedgerResult['filed'] = [];
        let followupExcluded: FollowupLedgerResult['excluded'] = [];
        let ledgerSkipLine: string | undefined;
        let ledgerRows: FollowupLedgerRow[] | undefined;
        if (await fs.exists(ledgerPath)) {
            let parsedLedger: unknown;
            try {
                parsedLedger = JSON.parse(await fs.readFile(ledgerPath));
            } catch {
                parsedLedger = undefined;
            }
            const parsedRows = parseFollowupLedgerRows(parsedLedger);
            if (parsedRows === null) {
                return {
                    ok: false,
                    wbsList: result.wbs,
                    nextCommand: '',
                    reportPath,
                    handoffPath: handoffPathOf(runDir, runId),
                    error:
                        'Malformed follow-up ledger: expected a JSON array of ' +
                        '{item: "I<n>", disposition: "filed"|"existing", featureId, title}',
                };
            }
            ledgerRows = parsedRows;
        }
        if (await fs.exists(evalReportPath)) {
            // Re-resolve every distinct ledger featureId here (feature-create checked them
            // at creation): features can change between the two stages (1434 R3).
            const resolvable = new Set<string>();
            for (const id of new Set((ledgerRows ?? []).map((r) => r.featureId))) {
                const showRes = await executor.run({
                    command: spurCommand,
                    args: [...spurArgsPrefix, 'feature', 'show', id, '--json'],
                    cwd: root,
                    forceBuffered: true,
                    rejectOnError: false,
                });
                if (showRes.exitCode === 0) {
                    try {
                        const feature: unknown = JSON.parse(showRes.stdout);
                        if (typeof feature === 'object' && feature !== null && 'id' in feature && feature.id === id) {
                            resolvable.add(id);
                        }
                    } catch {
                        // Help text or other non-JSON output does not prove feature identity.
                    }
                }
            }
            const ledgerCheck = checkFollowupLedger(await fs.readFile(evalReportPath), ledgerRows, resolvable);
            followupFiled = ledgerCheck.filed;
            followupExcluded = ledgerCheck.excluded;
            if (ledgerCheck.findings.length > 0) {
                return {
                    ok: false,
                    wbsList: result.wbs,
                    nextCommand: '',
                    reportPath,
                    handoffPath: handoffPathOf(runDir, runId),
                    error: `Follow-up ledger incomplete: ${ledgerCheck.findings.map((f) => f.message).join('; ')}`,
                };
            }
        } else {
            // Pre-I15 runs have no eval report contract to enforce (1434 R4) — skip the
            // check and record the skip; ledger rows still list as filed.
            ledgerSkipLine = 'Follow-up ledger check: skipped — this run has no idea-eval report.';
            followupFiled = (ledgerRows ?? []).map((r) => ({
                item: r.item,
                featureId: r.featureId,
                title: r.title,
                disposition: r.disposition,
            }));
        }

        const names = batch.map((b) => b.name);
        if (new Set(names).size !== names.length) {
            return {
                ok: false,
                wbsList: result.wbs,
                nextCommand: '',
                reportPath,
                handoffPath: handoffPathOf(runDir, runId),
                error: 'Duplicate task names found in batch declaration',
            };
        }

        /**
         * Task status by WBS, probed once per WBS. ADR-137 (S8): the order sidecar's
         * `depends_on_names` become `dependencies[]` values here and nowhere else, and
         * `spur task deps` (the writer) has no status-aware branch — so the dependency
         * freeze's resolver guard lives here. An unreadable probe yields `null` and never
         * a fabricated refusal.
         */
        const taskStatusByWbs = new Map<string, string | null>();
        const taskStatusOf = async (wbs: string): Promise<string | null> => {
            const cached = taskStatusByWbs.get(wbs);
            if (cached !== undefined) return cached;
            const showRes = await executor.run({
                command: spurCommand,
                args: [...spurArgsPrefix, 'task', 'show', wbs, '--json'],
                cwd: root,
                forceBuffered: true,
                rejectOnError: false,
            });
            let status: string | null = null;
            if (showRes.exitCode === 0) {
                try {
                    const parsed: unknown = JSON.parse(showRes.stdout);
                    const raw =
                        typeof parsed === 'object' && parsed !== null && 'status' in parsed
                            ? (parsed as { status: unknown }).status
                            : undefined;
                    if (typeof raw === 'string' && raw !== '') status = raw.toLowerCase();
                } catch {
                    status = null;
                }
            }
            taskStatusByWbs.set(wbs, status);
            return status;
        };

        // Apply dependencies
        for (const item of order) {
            const ownIdx = names.indexOf(item.name);
            if (ownIdx === -1 || !result.wbs[ownIdx]) {
                return {
                    ok: false,
                    wbsList: result.wbs,
                    nextCommand: '',
                    reportPath,
                    handoffPath: handoffPathOf(runDir, runId),
                    error: `Task name "${item.name}" from order could not be mapped to created WBS`,
                };
            }
            const ownWbs = result.wbs[ownIdx] as string;
            const deps: string[] = [];
            for (const depName of item.depends_on_names ?? []) {
                const depIdx = names.indexOf(depName);
                if (depIdx === -1 || !result.wbs[depIdx]) {
                    return {
                        ok: false,
                        wbsList: result.wbs,
                        nextCommand: '',
                        reportPath,
                        handoffPath: handoffPathOf(runDir, runId),
                        error: `Dependency task name "${depName}" could not be mapped to created WBS`,
                    };
                }
                deps.push(result.wbs[depIdx] as string);
            }

            if (deps.length > 0) {
                // Nothing new attaches to a deprecated task (ADR-137): refuse the ready-set
                // item before the `dependencies[]` write, naming the frozen task and the
                // un-deprecate command, so no edge is half-applied.
                for (const depWbs of deps) {
                    if (!isTaskFrozen(await taskStatusOf(depWbs))) continue;
                    return {
                        ok: false,
                        wbsList: result.wbs,
                        nextCommand: '',
                        reportPath,
                        handoffPath: handoffPathOf(runDir, runId),
                        error:
                            `Dependency ${depWbs} is deprecated (frozen, ADR-137) — a new dependency edge is ` +
                            `refused. Re-point the order entry "${item.name}" at live work, or un-deprecate ` +
                            `it: \`${undeprecateTaskCommand(depWbs)}\``,
                    };
                }
                const depRes = await executor.run({
                    command: spurCommand,
                    args: [...spurArgsPrefix, 'task', 'deps', ownWbs, 'set', ...deps, '--json'],
                    cwd: root,
                    forceBuffered: true,
                    rejectOnError: false,
                });
                if (depRes.exitCode !== 0) {
                    return {
                        ok: false,
                        wbsList: result.wbs,
                        nextCommand: '',
                        reportPath,
                        handoffPath: handoffPathOf(runDir, runId),
                        error: `Failed to set dependencies for task ${ownWbs}: ${processEvidence(depRes)}`,
                    };
                }
            }
        }

        // Refresh feature roster — fail closed on any non-zero (including a null spawn
        // exit), matching the &&-chained shell fallback in idea-pipeline.yaml (R6).
        const refreshRes = await executor.run({
            command: spurCommand,
            args: [...spurArgsPrefix, 'feature', 'refresh', '--feature', featureId, '--json'],
            cwd: root,
            forceBuffered: true,
            rejectOnError: false,
        });
        if (refreshRes.exitCode !== 0) {
            return {
                ok: false,
                wbsList: result.wbs,
                nextCommand: '',
                reportPath,
                handoffPath: handoffPathOf(runDir, runId),
                error: `Feature refresh for ${featureId} failed: ${processEvidence(refreshRes)}`,
            };
        }

        // Per-task readiness (F21 0788, R7/R7b): exit 0 from the deterministic
        // check is necessary but NOT sufficient — each task must also carry
        // run-scoped ready evidence (every checklist row passing with nonempty
        // evidence) whose planning digest still matches the CURRENT task doc.
        // Missing/stale/failed evidence degrades to a precise preparation
        // action (`/sp:dev-refine <wbs> --auto --depth ready`), never a silent
        // execution handoff.
        const checkResults: Array<{ wbs: string; pass: boolean; status: string; reason?: string; action?: string }> =
            [];
        for (const wbs of result.wbs) {
            const pathRes = await executor.run({
                command: spurCommand,
                args: [...spurArgsPrefix, 'task', 'path', wbs, '--json'],
                cwd: root,
                forceBuffered: true,
                rejectOnError: false,
            });
            if (pathRes.exitCode === null) {
                return {
                    ok: false,
                    wbsList: result.wbs,
                    nextCommand: '',
                    reportPath,
                    handoffPath: handoffPathOf(runDir, runId),
                    error: `Task path for ${wbs} could not be spawned (${spurCommand}): ${processEvidence(pathRes)}`,
                };
            }
            let reason: string | undefined;
            if (pathRes.exitCode !== 0) {
                reason = `task path resolution failed: ${processEvidence(pathRes)}`;
            } else {
                let filePath: string | undefined;
                try {
                    const parsed: unknown = JSON.parse(pathRes.stdout);
                    if (typeof parsed === 'object' && parsed !== null && 'filePath' in parsed) {
                        const fp: unknown = (parsed as { filePath: unknown }).filePath;
                        if (typeof fp === 'string') filePath = fp;
                    }
                } catch {
                    filePath = undefined;
                }
                if (filePath === undefined) {
                    reason = 'task path output carried no filePath';
                } else {
                    let digest: string | undefined;
                    let taskRaw: string | undefined;
                    try {
                        taskRaw = await fs.readFile(filePath);
                        digest = computePlanningDigest(taskRaw);
                    } catch {
                        digest = undefined;
                    }
                    if (digest === undefined) {
                        reason = `task file unreadable at ${filePath}`;
                    } else {
                        const row: EvidenceRow | undefined = evidenceByWbs.get(wbs);
                        if (row === undefined) {
                            reason = 'no ready evidence recorded for this run';
                        } else if (row.status !== 'ready') {
                            reason = `ready evidence status is ${String(row.status)}`;
                        } else if (typeof row.planningDigest !== 'string' || row.planningDigest !== digest) {
                            reason = 'planning digest stale — task content changed after preparation';
                        } else {
                            const checks = Array.isArray(row.checks)
                                ? (row.checks as Array<{ id: string; pass: boolean; evidence: string }>)
                                : undefined;
                            const verdict = verifyReadyChecks(checks);
                            if (!verdict.ok) {
                                reason = verdict.reason;
                            } else {
                                // task 0947 R2: the run's feature binding must still match the
                                // task frontmatter after any operator re-parent — drift degrades
                                // instead of blessing stale handoff evidence (prose is never
                                // rewritten; evidence strings stay advisory).
                                const fmFeatureId = taskRaw === undefined ? null : taskFrontmatterFeatureId(taskRaw);
                                if (fmFeatureId !== null && fmFeatureId !== featureId) {
                                    reason = `feature drift — task feature_id ${fmFeatureId} != run feature ${featureId}`;
                                }
                            }
                            if (reason === undefined && checks !== undefined) {
                                // task 0947 R1c: a structurally passing `premises` row is not
                                // semantic readiness — its evidence must cite existing tree
                                // locations; the first lint failure becomes the degrade reason.
                                const premises = checks.find((c) => c.id === 'premises');
                                if (premises !== undefined) {
                                    const lint = await lintPremiseEvidence(premises.evidence, premiseLintIo(root, fs));
                                    if (!lint.ok) reason = lint.reasons[0];
                                }
                            }
                        }
                    }
                }
            }

            if (reason === undefined) {
                const checkRes = await executor.run({
                    command: spurCommand,
                    args: [...spurArgsPrefix, 'task', 'check', wbs, '--json'],
                    cwd: root,
                    forceBuffered: true,
                    rejectOnError: false,
                });
                // A null exitCode means the executor could not spawn the resolved command —
                // the executor is broken, not the task. Fail loudly with no fabricated
                // readiness table (R7). Real failures keep a precise reason → refineall (R7b).
                if (checkRes.exitCode === null) {
                    return {
                        ok: false,
                        wbsList: result.wbs,
                        nextCommand: '',
                        reportPath,
                        handoffPath: handoffPathOf(runDir, runId),
                        error: `Task check for ${wbs} could not be spawned (${spurCommand}): ${processEvidence(checkRes)}`,
                    };
                }
                if (checkRes.exitCode !== 0) {
                    reason = `deterministic task check failed (${processEvidence(checkRes)})`;
                }
            }

            const pass = reason === undefined;
            checkResults.push({
                wbs,
                pass,
                status: pass ? 'ready' : 'unready',
                ...(pass ? {} : { reason, action: readyRefineCommand(wbs) }),
            });
        }

        const anyFailed = checkResults.some((c) => !c.pass);
        const nextCommand = anyFailed
            ? `/sp:dev-refine --all --feature ${featureId} --auto --depth ready`
            : `/sp:dev-run --all --feature ${featureId} --auto`;

        const reportLines = [
            '# Idea pipeline handoff report',
            '',
            `Feature: ${featureId}`,
            `Run ID: ${runId}`,
            '',
            '## Created tasks',
            ...result.wbs.map((w) => `  - ${w}`),
            '',
            '## Per-task readiness (evidence + digest + task check)',
            '',
            '| WBS | Outcome | Reason |',
            '|-----|---------|--------|',
            ...checkResults.map((c) => `| ${c.wbs} | ${c.pass ? 'READY' : 'UNREADY'} | ${c.reason ?? '-'} |`),
            '',
            ...(anyFailed
                ? [
                      '## Preparation actions',
                      '',
                      ...checkResults.filter((c) => !c.pass).map((c) => `  - ${c.wbs}: ${c.action}`),
                      '',
                  ]
                : []),
            ...(ledgerSkipLine === undefined ? [] : [ledgerSkipLine, '']),
            '## Follow-ups filed',
            '',
            ...(followupFiled.length > 0
                ? followupFiled.map(
                      (f) => `${f.item} → ${f.featureId} (${f.title}) — next: /sp:dev-plan --feature ${f.featureId}`,
                  )
                : ['none']),
            '',
            '## Excluded',
            '',
            ...(followupExcluded.length > 0 ? followupExcluded.map((e) => `${e.item} — ${e.reason}`) : ['none']),
            '',
            '## Next command',
            '',
            nextCommand,
            '',
        ];

        await fs.ensureDir(runDir);
        await fs.writeFile(reportPath, reportLines.join('\n'));

        // G82 1548 R2: the typed twin. Validated BEFORE it is written, so a malformed handoff fails
        // this stage instead of handing a consumer an artifact it cannot trust.
        const readyRows = checkResults.map((check) => ({
            wbs: check.wbs,
            ready: check.pass,
            ...(check.pass ? {} : { reason: check.reason ?? 'not ready' }),
        }));
        const handoff = parseSpurHandoff({
            schema: SPUR_HANDOFF_SCHEMA_ID,
            runId,
            featureId,
            ready: readyRows,
            recommendedNext: {
                workflow: anyFailed ? 'refine' : 'task-pipeline',
                vars: { featureId, runId },
                command: nextCommand,
            },
            summary: anyFailed
                ? `${readyRows.filter((row) => !row.ready).length} of ${readyRows.length} task(s) need refinement before execution`
                : `${readyRows.length} task(s) ready for execution`,
            autoEligible: !anyFailed,
        });
        const handoffPath = handoffPathOf(runDir, runId);
        await fs.writeFile(handoffPath, `${JSON.stringify(handoff, null, 2)}\n`);

        return {
            ok: true,
            wbsList: result.wbs,
            nextCommand,
            reportPath,
            handoffPath,
        };
    } catch (err) {
        return {
            ok: false,
            wbsList: [],
            nextCommand: '',
            reportPath,
            handoffPath: handoffPathOf(runDir, runId),
            error: err instanceof Error ? err.message : String(err),
        };
    }
}
