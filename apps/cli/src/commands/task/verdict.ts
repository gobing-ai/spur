import { basename, isAbsolute, relative, sep } from 'node:path';
import { type Command, Option } from '@commander-js/extra-typings';
import { readReceiptEvidenceStatus, resolvePlanningFolders, taskVerificationBinding } from '@gobing-ai/spur-app';
import type { CliContext } from '../../context';
import { writeJsonError } from '../../output';
import { SHARED_OPTIONS } from '../shared-options';
import { makeCheckService, makeService, makeTaskLocator } from './shared';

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
        .addOption(new Option('--standalone [runId]', 'Require current full-tier standalone evidence').hideHelp())
        .option(...SHARED_OPTIONS.json)
        .option(...SHARED_OPTIONS.jsonEnvelope)
        .action(async (wbs, options) => {
            // Lazy-import to keep the barrel clean for typecheck.
            const {
                captureGateGitTree,
                canonicalRowId,
                certifyStandaloneVerification,
                declaredCriteria,
                deriveVerdict,
                finalizeVerdictRows,
                parseTypedReviewCert,
                readTaskAcceptanceCriteria,
                readTaskReviewCriteria,
                readReceiptStatus,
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
            if (answerText === null && !options.standalone) {
                writeJsonError(context.output, options, `Answer file not found: ${answerPath}`);
                context.setExitCode(1);
                return;
            }
            if (answerText === null) answerText = '';

            const { foldersConfig, featuresDir, severityOverrides } = await resolvePlanningFolders(context.fs);
            const corpusDeps = {
                fs: context.fs,
                tasksDir: context.fs.resolve(options.folder ?? foldersConfig.active_folder),
                foldersConfig,
                featuresDir: context.fs.resolve(featuresDir),
            };

            // Derive verdict from the answer. The pipeline's verify→record
            // transition already gates on task check independently, so the
            // answer text is the sole input here.
            const hit = options.standalone ? await (await makeTaskLocator(context)).findByWbs(wbs) : null;
            const taskCheckPassed =
                !options.standalone ||
                (hit !== null &&
                    (await (await makeCheckService(context)).check(hit.filePath, wbs, { severityOverrides })).pass);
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
                    [...typed.requirements, ...typed.acceptanceCriteria, ...(typed.checks ?? [])].flatMap((row) =>
                        (row.evidenceRefs ?? []).map(bareAnchor).filter((ref) => SOURCE_REF_RE.test(ref)),
                    ),
                );
                const input = {
                    cert: typed,
                    manifest,
                    currentTreeDigest: tree.ok ? tree.tree : '',
                    declared,
                    taskAcceptanceCriteria: taskAc,
                    resolveSourceRef: (ref: string) => anchors.get(bareAnchor(ref)) === true,
                };
                const validation = options.standalone
                    ? certifyStandaloneVerification({ ...input, taskCheckPassed })
                    : validateTypedReview(input);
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

            if (options.standalone) {
                const tree = captureGateGitTree(context.cwd);
                const gate = readReceiptStatus(
                    context.fs.resolve(`.spur/run/${wbs}-check-receipt.json`),
                    tree.ok ? tree.tree : '',
                    wbs,
                );
                const block = (name: string, evidence: string) => {
                    result.checks.push({ name, status: 'fail', severity: 'blocker', evidence });
                    result.verdict = 'FAIL';
                };
                if (!gate.reuse) block('standalone-full-gate', `Current full gate receipt rejected: ${gate.reason}`);
                if (typeof options.standalone === 'string') {
                    const runId = options.standalone;
                    const gateStatus = SAFE_ARTIFACT_ID.test(runId)
                        ? await readText(context, `.spur/run/${runId}-verify-gate.status`)
                        : null;
                    if (gateStatus?.trim() !== 'PASS')
                        block('standalone-gate-run', 'Standalone workflow gate did not pass');
                    if (typed && !typed.runId.startsWith(`${runId}-r`))
                        block('standalone-attempt', 'Certificate is foreign to the current standalone run');
                }
                if (!taskCheckPassed) block('standalone-task-check', 'Task check failed');
                const criteria = await readTaskReviewCriteria(wbs, corpusDeps);
                const declared = declaredCriteria(
                    criteria.requirements,
                    criteria.acceptanceCriteria,
                    criteria.scenarioTitles,
                );
                const covers = (rows: { id: string }[], ids: string[]) => {
                    const keys = rows.map((row) => canonicalRowId(row.id, declared));
                    return (
                        keys.length === ids.length && ids.every((id) => keys.filter((key) => key === id).length === 1)
                    );
                };
                if (
                    !covers(result.requirements, declared.requirements) ||
                    !covers(result.acceptanceCriteria ?? [], declared.acceptanceCriteria)
                ) {
                    block(
                        'standalone-criteria',
                        'Certificate does not cover each declared requirement and AC exactly once',
                    );
                    for (const id of declared.requirements) {
                        if (!result.requirements.some((row) => canonicalRowId(row.id, declared) === id))
                            result.requirements.push({ id, status: 'UNMET', evidence: 'No certified requirement row' });
                    }
                    result.acceptanceCriteria ??= [];
                    for (const id of declared.acceptanceCriteria) {
                        if (!result.acceptanceCriteria.some((row) => canonicalRowId(row.id, declared) === id))
                            result.acceptanceCriteria.push({
                                id,
                                status: 'UNMET',
                                evidenceType: 'n/a',
                                evidence: 'No certified acceptance criterion row',
                            });
                    }
                }
                if (typed !== null && typed.checks === undefined)
                    block('standalone-findings', 'Missing semantic checks array');
                if (typed === null && result.verdict === 'PASS') {
                    const attempt = /^([\w-]+)-review-cert\.(?:json|md)$/.exec(basename(answerPath))?.[1];
                    const manifestText = attempt
                        ? await readText(context, `.spur/run/${attempt}-review-evidence.json`)
                        : null;
                    let manifest: import('@gobing-ai/spur-app').ReviewEvidenceManifest | null = null;
                    try {
                        manifest = manifestText ? JSON.parse(manifestText) : null;
                    } catch {
                        /* Invalid proof stays rejected. */
                    }
                    if (
                        manifest?.schemaVersion !== 'review-evidence/v1' ||
                        manifest.wbs !== wbs ||
                        manifest.runId !== attempt ||
                        manifest.treeDigest !== (tree.ok ? tree.tree : '') ||
                        manifest.tier !== 'full' ||
                        !Array.isArray(manifest.entries)
                    ) {
                        block(
                            'standalone-legacy-proof',
                            'Markdown fallback has no current attempt-bound full-gate manifest',
                        );
                    } else {
                        const rows = [...result.requirements, ...(result.acceptanceCriteria ?? [])];
                        const anchors = await resolveAnchors(
                            context,
                            rows.flatMap((row) => row.evidence.match(/[\w@./-]+\.[A-Za-z]+:\d+/g) ?? []),
                        );
                        for (const row of rows.filter((row) => row.status === 'MET')) {
                            const executable =
                                'evidenceType' in row &&
                                (row.evidenceType === 'test' || row.evidenceType === 'command');
                            const observed = manifest.entries.some(
                                (entry) =>
                                    entry.result.toUpperCase() === 'PASS' &&
                                    (row.evidence.includes(entry.id) || row.evidence.includes(entry.source)) &&
                                    (!executable ||
                                        (row.evidenceType === 'test' ? entry.kind === 'test' : entry.kind !== 'test')),
                            );
                            if (
                                !observed &&
                                (executable ||
                                    ![...anchors].some(([ref, valid]) => valid && row.evidence.includes(ref)))
                            )
                                block('standalone-legacy-proof', `Unbound Markdown evidence for ${row.id}`);
                        }
                    }
                }
            }

            // Only a full, independent typed PASS can satisfy a later non-forced verification.
            const fullReview = options.standalone ? context.env.focus === 'all' : context.env.reviewFocus === 'all';
            const verificationBinding =
                fullReview &&
                result.verdict === 'PASS' &&
                result.validatedReview &&
                result.checks.every((check) => check.status.toUpperCase() === 'PASS')
                    ? await taskVerificationBinding(
                          await makeService(context, options.folder),
                          context.fs,
                          context.cwd,
                          wbs,
                      )
                    : null;
            // Emit verdict artifact.
            const jsonOut = JSON.stringify(
                {
                    wbs,
                    ...result,
                    ...(verificationBinding === null ? {} : { verificationBinding }),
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
    task.command('planning-digest', { hidden: true })
        .summary('Print the task planning digest that binds design approval (1737).')
        .argument('<wbs>', 'Task WBS number')
        .option(...SHARED_OPTIONS.folderTasks)
        .option(...SHARED_OPTIONS.json)
        .action(async (wbs, options) => {
            const { computePlanningDigest } = await import('@gobing-ai/spur-app');
            const svc = await makeService(context, options.folder);
            const task = await svc.show(wbs);
            const digest = computePlanningDigest(task.content);
            if (options.json) context.output.write(`${JSON.stringify({ wbs, digest })}\n`);
            else context.output.write(`${digest}\n`);
        });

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
            reusedFrom?: { runId?: unknown };
            tier?: unknown;
            checks?: { id?: unknown; cmd?: unknown; status?: unknown }[];
        };
        const rows = Array.isArray(parsed.checks) ? parsed.checks : [];
        const originRunId = parsed.reusedFrom?.runId ?? parsed.runId;
        return {
            ...(typeof originRunId === 'string' ? { runId: originRunId } : {}),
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
