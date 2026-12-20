import { basename, isAbsolute, relative, sep } from 'node:path';
import type { Command } from '@commander-js/extra-typings';
import { readReceiptEvidenceStatus, resolvePlanningFolders } from '@gobing-ai/spur-app';
import type { CliContext } from '../../context';
import { writeJsonError } from '../../output';
import { SHARED_OPTIONS } from '../shared-options';

/** Repo-root-relative `path:line` anchor a typed review row may cite as `static-ref` proof. */
const SOURCE_REF_RE = /^[\w@./-]+\.[A-Za-z]+:\d+$/;
const SAFE_ARTIFACT_ID = /^[\w-]+$/;

/** Strip the Markdown code ticks a reviewer wraps an anchor in. */
function bareAnchor(ref: string): string {
    return ref.trim().replace(/^`+|`+$/g, '');
}

/** Register `spur task verdict` and the hidden `spur task review-evidence` capture. */
export function registerTaskVerdictCommand(task: Command, context: CliContext): void {
    // ── verdict ──
    task.command('verdict')
        .summary('Derive PASS/PARTIAL/FAIL/UNKNOWN verdict from verify answer text (replaces pipeline grep/shell).')
        .argument('<wbs>', 'Task WBS number')
        .option('--from-answer <path>', 'Path to verify answer text file')
        .option(
            '--fallback-answer <path>',
            'Markdown cert used only when the primary answer file is absent (typed answer preferred)',
        )
        .option(...SHARED_OPTIONS.folderTasks)
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (wbs, options) => {
            // Lazy-import to keep the barrel clean for typecheck.
            const {
                captureGateGitTree,
                declaredCriteria,
                deriveVerdict,
                finalizeVerdictRows,
                parseTypedReviewCert,
                readTaskAcceptanceCriteria,
                readTaskReviewCriteria,
                validateTypedReview,
            } = await import('@gobing-ai/spur-app');
            const answerPath = options.fromAnswer ?? `.spur/run/${wbs}-verify-answer.txt`;
            let usedFallback = false;
            let unreadable = false;
            let answerText: string | null = null;
            try {
                answerText = await context.fs.readFile(context.fs.resolve(answerPath));
            } catch (error) {
                unreadable = (error as NodeJS.ErrnoException).code !== 'ENOENT';
                if (unreadable) answerText = '';
            }
            // Task 1589 R2: the Markdown cert is a fallback for the typed answer's ABSENCE, never
            // for its rejection — a malformed typed submission must not be rescued into a PASS.
            if (answerText === null && options.fallbackAnswer !== undefined) {
                try {
                    answerText = await context.fs.readFile(context.fs.resolve(options.fallbackAnswer));
                    usedFallback = true;
                } catch {
                    answerText = null;
                }
            }
            if (answerText === null) {
                writeJsonError(context.output, options, `Answer file not found: ${answerPath}`);
                context.setExitCode(1);
                return;
            }

            const { foldersConfig, featuresDir } = await resolvePlanningFolders(context.fs);
            const corpusDeps = {
                fs: context.fs,
                tasksDir: context.fs.resolve(options.folder ?? foldersConfig.active_folder),
                foldersConfig,
                featuresDir: context.fs.resolve(featuresDir),
            };

            // Derive verdict from the answer. The pipeline's verify→record
            // transition already gates on task check independently, so the
            // answer text is the sole input here.
            const taskCheckPassed = true; // Pipeline runs its own check guard
            const typed = parseTypedReviewCert(answerText);
            const typedPath = !usedFallback && answerPath.endsWith('.json');

            let result: {
                verdict: string;
                requirements: { id: string; status: string; evidence: string }[];
                acceptanceCriteria?: { id: string; status: string; evidenceType: string; evidence: string }[];
                checks: { name: string; status: string; evidence: string; severity?: string }[];
                validatedReview?: string;
            };
            if (unreadable || (typed === null && typedPath)) {
                result = {
                    verdict: 'UNKNOWN',
                    requirements: [],
                    checks: [
                        {
                            name: 'typed-review-rejected',
                            status: 'fail',
                            severity: 'blocker',
                            evidence: unreadable
                                ? `Answer file unreadable: ${answerPath}`
                                : 'Invalid typed review format',
                        },
                    ],
                };
            } else if (typed === null) {
                const taskAc = await readTaskAcceptanceCriteria(wbs, corpusDeps);
                result = deriveVerdict(answerText, taskCheckPassed, taskAc);
            } else {
                // ── typed path (F97 R1): every MET row must resolve to this attempt's evidence ──
                const expectedRun = /^(.+)-review-cert\.json$/.exec(basename(answerPath))?.[1];
                const bound =
                    typed.wbs === wbs &&
                    SAFE_ARTIFACT_ID.test(typed.runId) &&
                    (expectedRun === undefined || expectedRun === typed.runId);
                const manifestText = bound
                    ? await readText(context, `.spur/run/${typed.runId}-review-evidence.json`)
                    : null;
                let manifest: import('@gobing-ai/spur-app').ReviewEvidenceManifest | null = null;
                try {
                    const parsed = manifestText === null ? null : JSON.parse(manifestText);
                    if (parsed?.schemaVersion === 'review-evidence/v1' && Array.isArray(parsed.entries))
                        manifest = parsed;
                } catch {
                    manifest = null;
                }
                const tree = captureGateGitTree(context.cwd);
                const criteria = await readTaskReviewCriteria(wbs, corpusDeps);
                const taskAc = criteria.acceptanceCriteria;
                const declared = declaredCriteria(criteria.requirements, taskAc, criteria.scenarioTitles);
                const anchors = await resolveAnchors(
                    context,
                    [...typed.requirements, ...typed.acceptanceCriteria].flatMap((row) =>
                        (row.evidenceRefs ?? []).map(bareAnchor).filter((ref) => SOURCE_REF_RE.test(ref)),
                    ),
                );
                const validation = validateTypedReview({
                    cert: typed,
                    manifest,
                    currentTreeDigest: tree.ok ? tree.tree : '',
                    declared,
                    taskAcceptanceCriteria: taskAc,
                    resolveSourceRef: (ref) => anchors.get(bareAnchor(ref)) === true,
                });
                const finalized = finalizeVerdictRows({
                    requirements: validation.requirements,
                    acceptanceCriteria: validation.acceptanceCriteria,
                    taskAcceptanceCriteria: taskAc,
                    taskCheckPassed,
                    checks: validation.checks,
                });
                result = {
                    verdict: finalized.verdict,
                    // Persist the POST-evidence-rule rows: the Markdown path writes its downgraded
                    // rows, so emitting the raw typed ones would make the artifact disagree with
                    // the verdict it carries (F97 R2 parity).
                    requirements: finalized.requirements,
                    acceptanceCriteria: finalized.acceptanceCriteria ?? [],
                    checks: validation.checks,
                    ...(validation.rejections.length === 0 && typeof manifest?.capturedAt === 'string'
                        ? { validatedReview: manifest.capturedAt }
                        : {}),
                };
            }

            // Emit verdict artifact.
            const jsonOut = JSON.stringify(
                {
                    wbs,
                    ...result,
                    source: 'spur-task-verdict',
                },
                null,
                2,
            );
            await context.fs.writeFile(context.fs.resolve(`.spur/run/${wbs}-verdict.json`), `${jsonOut}\n`);

            if (options.json) {
                context.output.write(jsonOut);
            } else {
                context.output.write(
                    `Verdict: ${result.verdict} (${result.requirements.length} requirements, ${result.checks.length} checks)`,
                );
            }

            if (result.verdict !== 'PASS') {
                context.setExitCode(1);
            }
        });

    // ── review-evidence (F97 R1) ──
    task.command('review-evidence', { hidden: true })
        .summary('Capture the attempt-bound review evidence manifest the typed reviewer cites.')
        .argument('<wbs>', 'Task WBS number')
        .option('--run <runId>', 'Workflow run id (names the manifest file)')
        .option(...SHARED_OPTIONS.folderTasks)
        .option(...SHARED_OPTIONS.json)
        .action(async (wbs, options) => {
            const { captureGateGitTree, captureReviewEvidence, REVIEW_EVIDENCE_SCHEMA_VERSION } = await import(
                '@gobing-ai/spur-app'
            );
            const runId = options.run ?? '';
            if (!SAFE_ARTIFACT_ID.test(runId) || !SAFE_ARTIFACT_ID.test(wbs)) {
                writeJsonError(context.output, options, 'Review evidence requires a valid task WBS and --run <runId>');
                context.setExitCode(2);
                return;
            }

            // Attempt reset (F97 1589 R1): a later review attempt must never be certified by an
            // earlier one's artifacts, so capturing this attempt's manifest also clears the
            // reviewer outputs it will be compared against.
            for (const stale of [`${runId}-review-cert.json`, `${runId}-review-cert.md`]) {
                await context.fs.deleteFile(context.fs.resolve(`.spur/run/${stale}`));
            }
            const tree = captureGateGitTree(context.cwd);
            const treeDigest = tree.ok ? tree.tree : '';
            const receipt = await readReceipt(context, wbs, treeDigest);
            const gateLog = receipt === null ? null : await readText(context, `.spur/run/${wbs}-test-gate.log`);
            // The gate writes this marker at the end of its output, before any later review append.
            const end = gateLog?.lastIndexOf(`\ngit-tree: ${treeDigest}\n`) ?? -1;
            const manifest = captureReviewEvidence({
                wbs,
                runId,
                treeDigest,
                receipt,
                gateLogText: end < 0 ? null : (gateLog?.slice(0, end) ?? null),
            });
            const manifestPath = `.spur/run/${runId}-review-evidence.json`;
            await context.fs.ensureDir(context.fs.resolve('.spur/run'));
            await context.fs.writeFile(context.fs.resolve(manifestPath), `${JSON.stringify(manifest, null, 2)}\n`);

            if (options.json) {
                context.output.write(JSON.stringify({ ...manifest, path: manifestPath }, null, 2));
            } else {
                context.output.write(
                    `Review evidence: ${manifestPath} (${manifest.entries.length} entries, schema ${REVIEW_EVIDENCE_SCHEMA_VERSION})`,
                );
            }
        });
}

/** Read the gate's full-tier check receipt, or `null` when it was never written. */
async function readReceipt(
    context: CliContext,
    wbs: string,
    treeDigest: string,
): Promise<{ runId?: string; tier?: string; checks: { id: string; cmd: string; status: string }[] } | null> {
    const path = context.fs.resolve(`.spur/run/${wbs}-check-receipt.json`);
    // Evidence, not gate reuse: a deferred/light receipt bound to this tree is valid proof
    // (2026-12-15). The gate's own reuse decision still refuses a light receipt.
    if (!readReceiptEvidenceStatus(path, treeDigest, wbs).reuse) return null;
    const text = await readText(context, path);
    if (text === null) return null;
    try {
        const parsed = JSON.parse(text) as {
            runId?: unknown;
            tier?: unknown;
            checks?: { id?: unknown; cmd?: unknown; status?: unknown }[];
        };
        const rows = Array.isArray(parsed.checks) ? parsed.checks : [];
        return {
            ...(typeof parsed.runId === 'string' ? { runId: parsed.runId } : {}),
            ...(typeof parsed.tier === 'string' ? { tier: parsed.tier } : {}),
            checks: rows.map((row) => ({
                id: String(row.id ?? ''),
                cmd: String(row.cmd ?? ''),
                status: String(row.status ?? ''),
            })),
        };
    } catch {
        return null;
    }
}

/**
 * Read a project-root-relative file, or `null` when absent/unreadable.
 *
 * The evidence plane is rooted at the project (`context.cwd`), not at whatever directory the
 * process happened to start in: a manifest that binds to the wrong root silently degrades every
 * MET row into a `foreign-ref` rejection.
 */
async function readText(context: CliContext, path: string): Promise<string | null> {
    try {
        return await context.fs.readFile(context.fs.resolve(path));
    } catch {
        return null;
    }
}

/**
 * Resolve cited `path:line` anchors against this tree. An anchor exists when the file is
 * readable and the cited line is inside it; a vanished path or an out-of-range line rejects.
 */
async function resolveAnchors(context: CliContext, refs: string[]): Promise<Map<string, boolean>> {
    const resolved = new Map<string, boolean>();
    const root = context.fs.realPath?.(context.cwd);
    if (root === undefined) return resolved;
    for (const ref of new Set(refs)) {
        const match = /^(.+):(\d+)$/.exec(ref);
        if (match?.[1] === undefined || match[2] === undefined) {
            resolved.set(ref, false);
            continue;
        }
        if (isAbsolute(match[1])) continue;
        let text: string | null;
        try {
            const path = context.fs.realPath?.(context.fs.resolve(match[1]));
            if (path === undefined) continue;
            const fromRoot = relative(root, path);
            if (isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith(`..${sep}`)) continue;
            text = await readText(context, path);
        } catch {
            continue;
        }
        const lineCount = text === null ? 0 : text.split('\n').length;
        const line = Number(match[2]);
        resolved.set(ref, text !== null && line >= 1 && line <= lineCount);
    }
    return resolved;
}
