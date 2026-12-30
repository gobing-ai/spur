/**
 * Feature verification run — the single feature-receipt writer (task 1176 R2, ADR-130).
 *
 * The feature-scoped verification pass lives here (its `feature-verification` wrapper workflow was
 * retired by task 1246; `feature-lifecycle`'s `verifying` entry calls the verb directly):
 * resolve the selected definition, capture
 * the before proof digest, record the RUNNING receipt (both copies) and register the run-scoped
 * receipt as a run artifact, run the effective command through the safe argv splitter (never `sh -c`),
 * capture the after digest, then complete the receipt PASS/FAIL plus the coarse status file.
 *
 * Ownership: the CLI verb (`spur feature verify`, apps/cli/src/commands/feature/verify.ts; it replaced
 * the plugin script `feature-verification-steps` in script-absorption PR-5) keeps argv, usage and
 * exit codes only. It no longer opens the project DB, constructs an `ArtifactDao`, or scans a
 * feature directory — those are application concerns and this module owns them. Every seam below is
 * injectable for tests (in-memory filesystem, canned launcher, canned receipts, in-memory artifact
 * registration), with the application defaults used in production.
 */

import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, statSync, writeSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { BuilderConfig } from '@gobing-ai/spur-config';
import { ArtifactDao, createId, isProcessAlive } from '@gobing-ai/spur-domain';
import { DbWorkflowPersistenceAdapter } from '@gobing-ai/ts-dual-workflow-engine';
import { createNodeFileSystem, type FileSystem } from '@gobing-ai/ts-runtime';
import { resolvePlanningFolders } from '../config/planning-folders';
import { readCoverageMarker } from '../rules/coverage-certification';
import { openInlineRunProjectDb } from '../services/inline-run-attribution';
import { type CheckReceipt, captureGateGitTree, RECEIPT_SCHEMA_VERSION } from '../services/quality-gate';
import { type ResolvedAction, resolveAction } from '../services/sdlc-actions';
import { withRunIdentityRecording, workflowVersionLiteral } from '../services/workflow-run-recording';
import {
    captureFeatureReceiptDigest,
    captureFeatureTreeDigest,
    completeFeatureVerificationReceipt,
    DEFAULT_FEATURE_VERIFICATION_CMD,
    FEATURE_VERIFIER_DEFINITION,
    type FeatureVerificationReceipt,
    type FeatureVerificationStage,
    type FeatureVerifierIdentity,
    featureReceiptPaths,
    findReusableFeaturePass,
    type OwnerProbe,
    parseFeatureVerificationReceipt,
    receiptOwnerLiveness,
    startFeatureVerificationReceipt,
} from './feature-verification-receipt';
import { changedPathsBetween, createGitAlternateTree } from './proof-input-fingerprint';
import { splitLaunchCommand } from './split-launch-command';
import { type ResolvedWorkflowDefinition, resolveWorkflowDefinition } from './workflow-resolver';

/** Single safe filename component — the same class as the inline-run run-id guard. */
export const SAFE_RECEIPT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The pass ceiling for the effective command (unchanged from the plugin entry: 4 h). */
export const FEATURE_VERIFICATION_TIMEOUT_MS = 4 * 60 * 60 * 1000;

/** Default log-silence window before the watchdog terminates a hung child process group (15 min). */
export const FEATURE_VERIFICATION_STALL_MS = 15 * 60_000;

/** Refuse ids that could escape the run directory through receipt filenames. */
export function assertSafeReceiptId(kind: string, id: string): void {
    if (!SAFE_RECEIPT_ID_RE.test(id) || id.includes('..')) {
        throw new Error(`refusing unsafe ${kind}: ${id}`);
    }
}

/** A resolved feature spec: its file path and content. */
export interface FeatureSpec {
    path: string;
    content: string;
}

/** Look up a feature's spec file by id through the configured planning folders. */
export type FeatureSpecLookup = (featureId: string) => Promise<FeatureSpec | null>;

/**
 * The app-owned feature lookup (task 1176 R2). Resolution goes through the resolved planning folders
 * (`resolvePlanningFolders`), so a project that keeps its corpus elsewhere is honoured — the plugin
 * used to hardcode `docs/features` and scan it by filename prefix.
 *
 * Deliberately not `FeatureService.show`: that context requires a `PlanningWriteService`, and every
 * current call site composes one from a CLI context. A read-only verification pass has no business
 * constructing a write service, so this mirrors `show`'s read path over the same FileSystem port.
 */
export async function createFeatureLookup(
    workdir: string,
    fileSystem: FileSystem = createNodeFileSystem(),
): Promise<FeatureSpecLookup> {
    const folders = await resolvePlanningFolders(fileSystem);
    // The configured directory is project-relative; resolve it against the caller's workdir rather
    // than the process cwd, so a pass started from another directory still finds the corpus.
    const featuresDir = isAbsolute(folders.featuresDir) ? folders.featuresDir : join(workdir, folders.featuresDir);
    return async (featureId: string): Promise<FeatureSpec | null> => {
        if (!(await fileSystem.exists(featuresDir))) return null;
        const names = (await fileSystem.readDir(featuresDir)).filter(
            (name) => name.startsWith(`${featureId}_`) && name.endsWith('.md'),
        );
        const name = names.find(() => true);
        if (name === undefined) return null;
        const path = join(featuresDir, name);
        return { path, content: await fileSystem.readFile(path) };
    };
}

/** Minimal launcher shape (injectable; defaults to detached `spawn` with stall/timeout watchdog). */
export interface LaunchResultLike {
    status?: number | null;
    signal?: NodeJS.Signals | null;
    failureReason?: 'STALLED' | 'TIMEOUT';
}

/** The process launcher seam (defaults to detached `spawn`; injected by tests). */
export type LaunchLike = (
    command: string,
    args: string[],
    options: { cwd: string; stdio: ['ignore', number, number]; timeout: number; stallMs: number; logPath: string },
) => Promise<LaunchResultLike>;

/**
 * The run row a pass opens for itself when the caller supplies no `--run-id` (task 1246 R2).
 *
 * Two calls rather than one scope-holding helper: the pass's command may run for hours, and the
 * project DB handle must not be held across it.
 */
export interface FeatureVerificationPassRun {
    /** Open a `running` row bound to the resolved definition; returns its run id. */
    open: (selected: ResolvedWorkflowDefinition) => Promise<string>;
    /** Close the row with a terminal status once the pass has completed (or failed to run). */
    finalize: (runId: string, status: 'done' | 'failed') => Promise<void>;
}

/** The receipt writer seams the operation consumes (never a second implementation of them). */
export interface FeatureReceiptSeams {
    start: typeof startFeatureVerificationReceipt;
    complete: typeof completeFeatureVerificationReceipt;
    captureDigest: typeof captureFeatureReceiptDigest;
    /** Tree-only digest for reuse; omitted → no reuse (the pass always launches). */
    captureTreeDigest?: typeof captureFeatureTreeDigest;
}

/** One verification pass: identity, workdir, and the injectable seams around it. */
export interface FeatureVerificationRunInput {
    workdir: string;
    featureId: string;
    /** Caller-owned run id; empty means the pass opens and finalizes its own row (1246 R2). */
    runId: string;
    /** Explicit command override (`--cmd`); empty/absent uses the configured command. */
    cmdOverride?: string;
    passRun?: FeatureVerificationPassRun;
    fileSystem?: FileSystem;
    launch?: LaunchLike;
    openLog?: (path: string) => number;
    closeLog?: (fd: number) => void;
    resolveDefinition?: typeof resolveWorkflowDefinition;
    splitCommand?: typeof splitLaunchCommand;
    receipts?: FeatureReceiptSeams;
    resolveFeatureSpec?: FeatureSpecLookup;
    readLearnings?: (workdir: string) => Promise<string | undefined>;
    registerArtifact?: (input: { runId: string; path: string; kind: string }) => Promise<void>;
    /** Project builder config (SDLC action map), used to check `check-feature` vs `check` equivalence for full-gate receipt reuse. */
    builder?: BuilderConfig;
    /** Git tree capture seam for full-gate receipt reuse (defaults to {@link captureGateGitTree}). */
    captureGitTree?: typeof captureGateGitTree;
    /** Owner liveness probe for a prior RUNNING receipt (defaults to `process.kill(pid, 0)`). */
    probeOwner?: OwnerProbe;
    /** Log-silence window in ms before the watchdog kills the child process group (tests only; default 15m). */
    stallMs?: number;
    /** Overall child timeout ceiling in ms (tests only; default 4h). */
    timeoutMs?: number;
    /** Another live canonical test run holding the workspace (defaults to the coverage marker + pid probe). */
    activeCanonicalRun?: (workdir: string) => { pid: number; runId: string } | undefined;
    /** Poll interval while waiting for that run to finish (tests only; default 15s). */
    waitPollMs?: number;
    /** Optional progress callback invoked before/after each composite stage (e.g. CLI stderr). */
    onProgress?: (line: string) => void;
}

/** The pass outcome: its status plus the paths and message the caller reports. */
export interface FeatureVerificationRunResult {
    status: 'PASS' | 'FAIL';
    featureId: string;
    runId: string;
    effectiveCmd: string;
    logPath: string;
    receiptPath: string;
    message: string;
}

/** Record the run-scoped receipt as a run artifact through the application's own DB facade. */
async function defaultRegisterArtifact(
    workdir: string,
    artifact: { runId: string; path: string; kind: string },
): Promise<void> {
    const db = await openInlineRunProjectDb(workdir);
    try {
        await new ArtifactDao(db.adapter as never).record(artifact);
    } finally {
        db.close();
    }
}

/**
 * The production run-row seam (1246 R2): the pass's own row goes through the same engine
 * persistence adapter and identity stamp every other run uses, so `workflow trace`/`list` and the
 * receipt's run-row integrity check see an ordinary `feature-lifecycle` row. No external key — the
 * lifecycle's own `feature:<id>` run is a different row and must never be adopted here; the feature
 * is recorded in the row's metadata instead.
 */
function defaultPassRun(workdir: string, featureId: string): FeatureVerificationPassRun {
    return {
        open: async (selected) => {
            const runId = createId('run');
            const db = await openInlineRunProjectDb(workdir);
            try {
                const persistence = withRunIdentityRecording(
                    new DbWorkflowPersistenceAdapter(db.adapter as never),
                    db.adapter as never,
                    {
                        definitionDigest: selected.digest,
                        workflowVersion: workflowVersionLiteral(selected.workflow),
                        source: { path: selected.path, layer: selected.layer, workdir: resolve(workdir) },
                    },
                );
                await persistence.createRun({
                    id: runId,
                    workflow_name: FEATURE_VERIFIER_DEFINITION,
                    mode: 'state-machine',
                    status: 'running',
                    started_at: new Date().toISOString(),
                    completed_at: null,
                    metadata_json: JSON.stringify({ featureId }),
                });
            } finally {
                db.close();
            }
            return runId;
        },
        finalize: async (runId, status) => {
            const db = await openInlineRunProjectDb(workdir);
            try {
                await new DbWorkflowPersistenceAdapter(db.adapter as never).finalizeRun(
                    runId,
                    status,
                    new Date().toISOString(),
                    undefined,
                    status,
                );
            } finally {
                db.close();
            }
        },
    };
}

async function defaultReadLearnings(fileSystem: FileSystem, workdir: string): Promise<string | undefined> {
    const path = join(workdir, '.spur', 'context', 'learnings.md');
    return (await fileSystem.exists(path)) ? fileSystem.readFile(path) : undefined;
}

/**
 * One full verification pass for one feature. Returns the status; it never decides the workflow's
 * transition — the status file and the completion-side receipt validation do (fail-closed).
 *
 * A pass that cannot RUN still leaves the coarse FAIL (task 1238 R1): the workflow's verify step is
 * now a `command.gate` over this operation instead of the shell that used to append
 * `|| printf 'FAIL …' > …status`, so this operation owns that write. Without it a cannot-run pass
 * left NO status file, which the transition guards cannot tell from a pass still in flight.
 */
export async function runFeatureVerification(
    input: FeatureVerificationRunInput,
): Promise<FeatureVerificationRunResult> {
    // The verifier definition is resolved once here: it is both the receipt's recorded identity
    // and — when this pass owns its run id — the definition the run row is bound to.
    const resolveDefinition = input.resolveDefinition ?? resolveWorkflowDefinition;
    const selected = await resolveDefinition(input.workdir, FEATURE_VERIFIER_DEFINITION);
    await assertNoLivePass(input);

    // 1246 R2: without an explicit `--run-id` the verb owns its run identity. An explicit id keeps
    // today's behaviour — the caller's run owns the row and finalizes it.
    if (input.runId !== '') {
        try {
            return await runFeatureVerificationPass(input, selected);
        } catch (error) {
            await writeFailedStatus(input);
            throw error;
        }
    }

    const passRun = input.passRun ?? defaultPassRun(input.workdir, input.featureId);
    const runId = await passRun.open(selected);
    const owned = { ...input, runId };
    try {
        const result = await runFeatureVerificationPass(owned, selected);
        // A completed pass closes its row `done` whether it recorded PASS or FAIL: the verdict is
        // the receipt's, not the run's. Only a pass that could not run leaves a `failed` row.
        await passRun.finalize(runId, 'done');
        return result;
    } catch (error) {
        await writeFailedStatus(owned);
        await passRun.finalize(runId, 'failed');
        throw error;
    }
}

/**
 * One live pass per feature: a second pass would overwrite the feature-latest receipt mid-run and
 * contend for the project DB. Checked before a run row is opened. A dead-owner (orphaned), foreign
 * or legacy RUNNING receipt does not block — the new pass supersedes it.
 */
async function assertNoLivePass(input: FeatureVerificationRunInput): Promise<void> {
    assertSafeReceiptId('feature id', input.featureId);
    const fileSystem = input.fileSystem ?? createNodeFileSystem();
    const path = featureReceiptPaths(
        join(input.workdir, '.spur', 'run'),
        input.featureId,
        input.featureId,
    ).featureScoped;
    if (!(await fileSystem.exists(path))) return;
    let prior: FeatureVerificationReceipt;
    try {
        prior = parseFeatureVerificationReceipt(await fileSystem.readFile(path));
    } catch {
        return; // malformed evidence is superseded by a fresh pass, never a reason to refuse one
    }
    if (prior.status === 'RUNNING' && receiptOwnerLiveness(prior, input.probeOwner) === 'alive') {
        throw new Error(
            `feature ${input.featureId} verification is already RUNNING (run ${prior.runId}, pid ${prior.ownerPid}, started ${prior.startedAt}); wait for it or stop that process`,
        );
    }
}

/**
 * Best-effort coarse FAIL for a pass that threw before it could complete. Never masks the original
 * error: an unwritable status file (unsafe ids, a missing workdir) is swallowed here and the
 * caller still sees the pass's own failure.
 */
async function writeFailedStatus(input: FeatureVerificationRunInput): Promise<void> {
    try {
        const paths = featureReceiptPaths(join(input.workdir, '.spur', 'run'), input.featureId, input.runId);
        const fileSystem = input.fileSystem ?? createNodeFileSystem();
        await fileSystem.ensureDir(join(input.workdir, '.spur', 'run'));
        await fileSystem.writeFile(paths.status, 'FAIL\n');
    } catch {
        // The pass's own error is the report; a status file nobody asked to write cannot replace it.
    }
}

/** Normalize a resolved SDLC action to a comparable shell command string, or null when unbound/parallel. */
function actionCommandString(resolved: ResolvedAction): string | null {
    if (resolved.kind === 'command') return resolved.command.trim();
    if (resolved.kind === 'composite') return resolved.steps.join(' && ').trim();
    return null;
}

/** Resolve a `composite` `check-feature` action into its ordered concrete shell commands, or null if not composite. */
function resolveCompositeStageCommands(builder: BuilderConfig | undefined): string[] | null {
    const resolved = resolveAction(builder, 'check-feature');
    if (resolved.kind !== 'composite') return null;
    const commands: string[] = [];
    const collect = (name: string): boolean => {
        const step = resolveAction(builder, name);
        if (step.kind === 'command') {
            commands.push(step.command.trim());
            return true;
        }
        if (step.kind === 'composite') return step.steps.every(collect);
        return false;
    };
    return resolved.steps.every(collect) ? commands : null;
}

/** Stable stage identifier: `step-<n>-<first two command words>`. */
function stageIdFor(index: number, cmd: string): string {
    const words = cmd
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w.replace(/[^A-Za-z0-9_-]/g, ''))
        .filter((w) => w.length > 0);
    return words.length > 0 ? `step-${index + 1}-${words.join('-')}` : `step-${index + 1}`;
}

/** Collect reusable PASS stage rows from the feature-latest receipt when tree, verifier, and stage list match. */
async function findReusableStages(
    fileSystem: FileSystem,
    featureScopedPath: string,
    treeDigest: string | undefined,
    verifier: FeatureVerifierIdentity,
    verificationCmd: string,
    stageCommands: string[],
): Promise<Map<number, FeatureVerificationStage>> {
    const reusable = new Map<number, FeatureVerificationStage>();
    if (treeDigest === undefined) return reusable;
    let prior: FeatureVerificationReceipt;
    try {
        if (!(await fileSystem.exists(featureScopedPath))) return reusable;
        prior = parseFeatureVerificationReceipt(await fileSystem.readFile(featureScopedPath));
    } catch {
        return reusable;
    }
    if (
        prior.treeDigest !== treeDigest ||
        prior.verificationCmd !== verificationCmd ||
        prior.verifier.name !== verifier.name ||
        prior.verifier.layer !== verifier.layer ||
        prior.verifier.definitionDigest !== verifier.definitionDigest ||
        !Array.isArray(prior.stages) ||
        prior.stages.length !== stageCommands.length ||
        !prior.stages.every((s, i) => s.cmd === stageCommands[i])
    ) {
        return reusable;
    }
    for (let i = 0; i < prior.stages.length; i++) {
        const row = prior.stages[i];
        if (row !== undefined && row.status === 'PASS') reusable.set(i, row);
    }
    return reusable;
}

/** Format milliseconds as a compact human duration for stage progress lines. */
function formatStageDuration(ms: number): string {
    if (ms < 1000) return `${ms}ms`;
    const seconds = Math.round(ms / 1000);
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    const rem = seconds % 60;
    return `${mins}m${String(rem).padStart(2, '0')}s`;
}

/** Expand a builder action into the concrete command strings it covers. */
function expandActionCommands(builder: BuilderConfig | undefined, actionName: string): string[] {
    const resolved = resolveAction(builder, actionName);
    if (resolved.kind === 'command') {
        const cmd = resolved.command.trim();
        // `bun run spur-check` is the bun preset's `check` action (`lint && rules-pre && test && test-post-check`).
        if (actionName === 'check' && cmd === 'bun run spur-check') {
            const sub = ['lint', 'rules-pre', 'test', 'test-post-check'].flatMap((n) =>
                expandActionCommands(builder, n),
            );
            return [cmd, ...sub];
        }
        return cmd.length > 0 ? [cmd] : [];
    }
    if (resolved.kind === 'composite') {
        return resolved.steps.flatMap((step) => expandActionCommands(builder, step));
    }
    return [];
}

/**
 * Collect stage indices already proven PASS by a fresh `tier: "full"` quality-gate receipt on the
 * exact same git tree. Never reuses `tier: "light"` receipts or different trees.
 */
async function findReusableFullGateStages(
    fileSystem: FileSystem,
    runDir: string,
    workdir: string,
    builder: BuilderConfig | undefined,
    stageCommands: string[],
    captureTree: typeof captureGateGitTree,
): Promise<Map<number, FeatureVerificationStage>> {
    const reusable = new Map<number, FeatureVerificationStage>();
    const capture = captureTree(workdir);
    if (!capture.ok || capture.tree.length === 0) return reusable;
    if (!(await fileSystem.exists(runDir))) return reusable;

    const checkCmd = actionCommandString(resolveAction(builder, 'check'));
    const checkCovered = new Set(expandActionCommands(builder, 'check'));
    const provenCommands = new Set<string>();

    const names = (await fileSystem.readDir(runDir)).filter((name) => name.endsWith('-check-receipt.json')).sort();
    for (const name of names) {
        try {
            const parsed = JSON.parse(await fileSystem.readFile(join(runDir, name))) as Partial<CheckReceipt>;
            if (
                parsed.schemaVersion !== RECEIPT_SCHEMA_VERSION ||
                parsed.tier !== 'full' ||
                parsed.status !== 'PASS' ||
                parsed.inputDigest !== capture.tree ||
                !Array.isArray(parsed.checks)
            ) {
                continue;
            }
            for (const row of parsed.checks) {
                if (row.status !== 'PASS' || typeof row.cmd !== 'string') continue;
                const trimmed = row.cmd.trim();
                provenCommands.add(trimmed);
                if (trimmed === 'spur self exec check' || (checkCmd !== null && trimmed === checkCmd)) {
                    for (const covered of checkCovered) provenCommands.add(covered);
                }
            }
        } catch {
            // Unreadable or malformed receipt — ignore and continue scanning.
        }
    }

    for (let i = 0; i < stageCommands.length; i++) {
        const cmd = stageCommands[i];
        if (cmd !== undefined && provenCommands.has(cmd)) {
            reusable.set(i, { id: stageIdFor(i, cmd), cmd, status: 'PASS', reused: true });
        }
    }
    return reusable;
}

/**
 * Reuse a fresh `tier: "full"` PASS quality-gate receipt on the exact same git tree when it
 * already ran the equivalent check (`check-feature` resolves to the same command as `check`, or
 * the receipt's own check command matches `check-feature`). Never reuses light-tier receipts,
 * different trees, or narrower `check` receipts when `check-feature` is a distinct wider command.
 */
async function findReusableFullGatePass(
    fileSystem: FileSystem,
    runDir: string,
    workdir: string,
    builder: BuilderConfig | undefined,
    captureTree: typeof captureGateGitTree,
): Promise<{ runId: string; receiptFile: string; completedAt: string; tree: string } | null> {
    const checkFeatureCmd = actionCommandString(resolveAction(builder, 'check-feature'));
    if (checkFeatureCmd === null || checkFeatureCmd === '') return null;
    const checkCmd = actionCommandString(resolveAction(builder, 'check'));
    const sameAsCheck = checkCmd !== null && checkCmd === checkFeatureCmd;

    const capture = captureTree(workdir);
    if (!capture.ok || capture.tree.length === 0) return null;
    if (!(await fileSystem.exists(runDir))) return null;

    const names = (await fileSystem.readDir(runDir)).filter((name) => name.endsWith('-check-receipt.json')).sort();
    for (const name of names) {
        try {
            const parsed = JSON.parse(await fileSystem.readFile(join(runDir, name))) as Partial<CheckReceipt>;
            if (
                parsed.schemaVersion !== RECEIPT_SCHEMA_VERSION ||
                parsed.tier !== 'full' ||
                parsed.status !== 'PASS' ||
                parsed.inputDigest !== capture.tree ||
                typeof parsed.runId !== 'string' ||
                parsed.runId.length === 0
            ) {
                continue;
            }
            const ranFeatureCmd =
                Array.isArray(parsed.checks) &&
                parsed.checks.some((row) => typeof row.cmd === 'string' && row.cmd.trim() === checkFeatureCmd);
            if (!sameAsCheck && !ranFeatureCmd) continue;
            return {
                runId: parsed.runId,
                receiptFile: name,
                completedAt: typeof parsed.completedAt === 'string' ? parsed.completedAt : '',
                tree: capture.tree,
            };
        } catch {
            // Unreadable or malformed receipt — ignore and continue scanning.
        }
    }
    return null;
}

function safeLogSize(logPath: string): number {
    try {
        return statSync(logPath).size;
    } catch {
        return 0;
    }
}

function defaultActiveCanonicalRun(workdir: string): { pid: number; runId: string } | undefined {
    const marker = readCoverageMarker(workdir);
    return marker?.status === 'pending' && isProcessAlive(marker.pid) ? marker : undefined;
}

/**
 * Wait until no other session's canonical test run holds the workspace. Launching while one does
 * makes `run-tests` refuse in about a second, which would record FAIL for a suite that never ran.
 * Returns false when the deadline passes first. Runs outside the launcher, so the log-silence
 * watchdog cannot kill the wait.
 */
async function waitForCanonicalRun(
    input: FeatureVerificationRunInput,
    deadline: number,
    logFd: number,
    onWait: (line: string) => void,
): Promise<boolean> {
    const probe = input.activeCanonicalRun ?? defaultActiveCanonicalRun;
    const pollMs = input.waitPollMs ?? 15_000;
    let announced = false;
    for (let active = probe(input.workdir); active !== undefined; active = probe(input.workdir)) {
        if (!announced) {
            const line = `waiting for canonical test run ${active.runId.slice(0, 8)} (pid ${active.pid}) to finish`;
            writeSync(logFd, `${line}\n`);
            onWait(line);
            announced = true;
        }
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) return false;
        await new Promise((r) => setTimeout(r, Math.min(pollMs, remainingMs)));
    }
    return true;
}

/** Default async launcher: detached process group + log-silence watchdog + timeout ceiling. */
const defaultSpawnLauncher: LaunchLike = (command, args, options) =>
    new Promise((resolvePromise) => {
        const child = spawn(command, args, {
            cwd: options.cwd,
            stdio: options.stdio,
            detached: true,
        });
        let lastSize = safeLogSize(options.logPath);
        let lastGrowthAt = Date.now();
        let failureReason: 'STALLED' | 'TIMEOUT' | undefined;
        let settled = false;
        let killTimer: ReturnType<typeof setTimeout> | undefined;

        const killGroup = (reason: 'STALLED' | 'TIMEOUT'): void => {
            if (failureReason !== undefined) return;
            failureReason = reason;
            if (child.pid !== undefined) {
                try {
                    process.kill(-child.pid, 'SIGTERM');
                } catch {
                    // Process group already gone.
                }
                killTimer = setTimeout(() => {
                    if (child.pid !== undefined) {
                        try {
                            process.kill(-child.pid, 'SIGKILL');
                        } catch {
                            // Process group already gone.
                        }
                    }
                    killTimer = undefined;
                    finish(child.exitCode, child.signalCode);
                }, 10_000);
            }
        };

        const pollMs = Math.max(10, Math.min(30_000, Math.floor(options.stallMs / 4)));
        const pollTimer = setInterval(() => {
            const size = safeLogSize(options.logPath);
            if (size > lastSize) {
                lastSize = size;
                lastGrowthAt = Date.now();
            } else if (Date.now() - lastGrowthAt >= options.stallMs) {
                killGroup('STALLED');
            }
        }, pollMs);

        const timeoutTimer = setTimeout(() => killGroup('TIMEOUT'), options.timeout);

        const finish = (status: number | null, signal: NodeJS.Signals | null): void => {
            if (settled) return;
            clearInterval(pollTimer);
            clearTimeout(timeoutTimer);
            if (killTimer !== undefined && child.pid !== undefined) {
                try {
                    // The leader can exit while a grandchild still needs the scheduled SIGKILL.
                    process.kill(-child.pid, 0);
                    return;
                } catch {
                    clearTimeout(killTimer);
                }
            }
            settled = true;
            resolvePromise({
                status,
                signal,
                ...(failureReason !== undefined ? { failureReason } : {}),
            });
        };

        child.on('exit', (code, signal) => finish(code, signal));
        child.on('error', () => finish(1, null));
    });

/** The pass itself — {@link runFeatureVerification} owns the run row and cannot-run status. */
async function runFeatureVerificationPass(
    input: FeatureVerificationRunInput,
    selected: ResolvedWorkflowDefinition,
): Promise<FeatureVerificationRunResult> {
    assertSafeReceiptId('feature id', input.featureId);
    assertSafeReceiptId('run id', input.runId);

    const fileSystem = input.fileSystem ?? createNodeFileSystem();
    const launch: LaunchLike = input.launch ?? defaultSpawnLauncher;
    const stallMs = input.stallMs ?? FEATURE_VERIFICATION_STALL_MS;
    const timeoutMs = input.timeoutMs ?? FEATURE_VERIFICATION_TIMEOUT_MS;
    const openLog = input.openLog ?? ((path: string): number => openSync(path, 'a'));
    const closeLog = input.closeLog ?? ((fd: number): void => closeSync(fd));
    const split = input.splitCommand ?? splitLaunchCommand;
    const receipts: FeatureReceiptSeams = input.receipts ?? {
        start: startFeatureVerificationReceipt,
        complete: completeFeatureVerificationReceipt,
        captureDigest: captureFeatureReceiptDigest,
        captureTreeDigest: captureFeatureTreeDigest,
    };
    const registerArtifact = input.registerArtifact ?? ((artifact) => defaultRegisterArtifact(input.workdir, artifact));
    const lookup = input.resolveFeatureSpec ?? (await createFeatureLookup(input.workdir, fileSystem));
    const readLearnings = input.readLearnings ?? ((workdir: string) => defaultReadLearnings(fileSystem, workdir));

    const runDir = join(input.workdir, '.spur', 'run');
    mkdirSync(runDir, { recursive: true });

    // 1. The configured command is the completion contract — an override records but cannot
    // complete. 1246 R5: the retired wrapper's `verificationCmd` var is gone, so record-time and
    // completion-time both read the one default constant and cannot drift.
    const effectiveCmd =
        input.cmdOverride !== undefined && input.cmdOverride !== ''
            ? input.cmdOverride
            : DEFAULT_FEATURE_VERIFICATION_CMD;

    const spec = await lookup(input.featureId);
    if (spec === null) {
        throw new Error(`feature ${input.featureId} not found in the configured features directory`);
    }
    const learningsContent = await readLearnings(input.workdir);

    // 2. Before digest + RUNNING receipt (both copies) + artifact registration.
    const beforeDigest = await receipts.captureDigest(input.workdir, spec.content, learningsContent);
    // The spec and learnings above are read once, so only the git tree can move the digest: keep its
    // SHA to name the changed files in a refusal. Diagnostic only; a failed capture names nothing.
    const captureTree = (): Promise<string | undefined> => createGitAlternateTree(input.workdir).catch(() => undefined);
    const beforeTree = await captureTree();
    const describeChangedPaths = async (): Promise<string> => {
        const afterTree = await captureTree();
        return afterTree === undefined ? '' : changedPathsBetween(input.workdir, beforeTree, afterTree);
    };
    const verifier = {
        name: FEATURE_VERIFIER_DEFINITION,
        sourcePath: selected.path,
        layer: selected.layer,
        definitionDigest: selected.digest,
    };
    // The tree digest is what makes a PASS reusable. An override never completes a feature, so it is
    // neither recorded as reusable nor allowed to reuse; a capture failure just means a real launch.
    let treeDigest: string | undefined;
    if (effectiveCmd === DEFAULT_FEATURE_VERIFICATION_CMD && receipts.captureTreeDigest !== undefined) {
        try {
            treeDigest = await receipts.captureTreeDigest(input.workdir, learningsContent);
        } catch {
            treeDigest = undefined;
        }
    }
    const { runScoped, featureScoped } = featureReceiptPaths(runDir, input.featureId, input.runId);
    const compositeCommands =
        effectiveCmd === DEFAULT_FEATURE_VERIFICATION_CMD ? resolveCompositeStageCommands(input.builder) : null;
    const reusableStages =
        compositeCommands !== null
            ? await findReusableStages(fileSystem, featureScoped, treeDigest, verifier, effectiveCmd, compositeCommands)
            : new Map<number, FeatureVerificationStage>();
    if (compositeCommands !== null) {
        const gateStages = await findReusableFullGateStages(
            fileSystem,
            runDir,
            input.workdir,
            input.builder,
            compositeCommands,
            input.captureGitTree ?? captureGateGitTree,
        );
        for (const [idx, stage] of gateStages) {
            if (!reusableStages.has(idx)) reusableStages.set(idx, stage);
        }
    }
    const reusable =
        treeDigest === undefined
            ? null
            : await findReusableFeaturePass(fileSystem, dirname(runScoped), {
                  treeDigest,
                  verificationCmd: effectiveCmd,
                  verifier,
              });
    const reusableGate =
        reusable === null && effectiveCmd === DEFAULT_FEATURE_VERIFICATION_CMD
            ? await findReusableFullGatePass(
                  fileSystem,
                  runDir,
                  input.workdir,
                  input.builder,
                  input.captureGitTree ?? captureGateGitTree,
              )
            : null;
    const receipt: FeatureVerificationReceipt = await receipts.start(fileSystem, runDir, {
        featureId: input.featureId,
        runId: input.runId,
        workdir: input.workdir,
        verifier,
        verificationCmd: effectiveCmd,
        inputDigest: beforeDigest,
        ...(treeDigest !== undefined ? { treeDigest } : {}),
    });
    await registerArtifact({ runId: input.runId, path: runScoped, kind: 'feature-verification' });

    const logPath = join(runDir, `${input.runId}-feature-verification.log`);
    const base = { featureId: input.featureId, runId: input.runId, effectiveCmd, logPath, receiptPath: runScoped };

    // 2b. Same tree, same command, same verifier already PASSed (any feature): the suite would re-run
    // over identical inputs, so certify from that run instead of spending another full pass on it.
    if (reusable !== null) {
        await fileSystem.writeFile(
            logPath,
            `reused PASS of run ${reusable.runId} (feature ${reusable.featureId}, completed ${reusable.completedAt}) — same tree ${treeDigest}, command and verifier; nothing re-run\n`,
        );
        await receipts.complete(fileSystem, runDir, receipt, {
            status: 'PASS',
            inputDigest: beforeDigest,
            reusedFromRunId: reusable.runId,
        });
        return {
            ...base,
            status: 'PASS',
            message: `verification PASS (reused run ${reusable.runId} on the same tree; run ${input.runId}, log ${logPath})`,
        };
    }

    // 2c. A full-tier quality-gate PASS on the exact same git tree already ran the equivalent
    // command (`check-feature` === `check`, or the receipt ran `check-feature`): certify without
    // paying a duplicate full-suite pass.
    if (reusableGate !== null) {
        await fileSystem.writeFile(
            logPath,
            `reused full-tier gate PASS from ${reusableGate.receiptFile} (run ${reusableGate.runId}, completed ${reusableGate.completedAt}) — same git tree ${reusableGate.tree}; nothing re-run\n`,
        );
        await receipts.complete(fileSystem, runDir, receipt, {
            status: 'PASS',
            inputDigest: beforeDigest,
            reusedFromRunId: reusableGate.runId,
        });
        return {
            ...base,
            status: 'PASS',
            message: `verification PASS (reused full-tier gate run ${reusableGate.runId} on the same tree; run ${input.runId}, log ${logPath})`,
        };
    }

    if (compositeCommands !== null) {
        const logFd = openLog(logPath);
        try {
            const stages: FeatureVerificationStage[] = [];
            let chainFailed = false;
            let inputsChanged = false;
            let changedPaths = '';
            let failureReason: 'STALLED' | 'TIMEOUT' | undefined;
            const deadline = Date.now() + timeoutMs;
            const totalStages = compositeCommands.length;
            for (const [i, cmd] of compositeCommands.entries()) {
                const id = stageIdFor(i, cmd);
                const prefix = `[${i + 1}/${totalStages}] ${cmd}`;
                if (chainFailed) {
                    stages.push({ id, cmd, status: 'NOT_RUN' });
                    writeSync(logFd, `--- stage ${id}: NOT_RUN (0ms)\n`);
                    continue;
                }
                const priorStage = reusableStages.get(i);
                if (priorStage !== undefined) {
                    stages.push({ id, cmd, status: 'PASS', reused: true });
                    writeSync(logFd, `--- stage ${id}: reused\n`);
                    input.onProgress?.(`${prefix} — reused`);
                    continue;
                }
                const stageSplit = split(cmd, 'feature verification stage');
                if ('error' in stageSplit) {
                    stages.push({ id, cmd, status: 'FAIL', durationMs: 0, reused: false });
                    writeSync(logFd, `--- stage ${id}: FAIL (0ms)\n`);
                    input.onProgress?.(`${prefix} — FAIL (0ms)`);
                    chainFailed = true;
                    continue;
                }
                input.onProgress?.(`${prefix} ...`);
                const startedAtMs = Date.now();
                const free = await waitForCanonicalRun(input, deadline, logFd, (l) =>
                    input.onProgress?.(`${prefix} — ${l}`),
                );
                const remainingMs = deadline - Date.now();
                const result: LaunchResultLike =
                    !free || remainingMs <= 0
                        ? { failureReason: 'TIMEOUT' }
                        : await launch(stageSplit.command, stageSplit.leadingArgs, {
                              cwd: input.workdir,
                              stdio: ['ignore', logFd, logFd],
                              timeout: remainingMs,
                              stallMs,
                              logPath,
                          });
                const durationMs = Date.now() - startedAtMs;
                inputsChanged =
                    (await receipts.captureDigest(input.workdir, spec.content, learningsContent)) !== beforeDigest;
                if (inputsChanged) {
                    changedPaths = await describeChangedPaths();
                    writeSync(
                        logFd,
                        `${prefix}: checked inputs changed during verification; remaining stages skipped${changedPaths}\n`,
                    );
                }
                const stageStatus: 'PASS' | 'FAIL' =
                    !inputsChanged && result.failureReason === undefined && (result.status ?? 1) === 0
                        ? 'PASS'
                        : 'FAIL';
                stages.push({ id, cmd, status: stageStatus, durationMs, reused: false });
                writeSync(logFd, `--- stage ${id}: ${stageStatus} (${durationMs}ms)\n`);
                input.onProgress?.(`${prefix} — ${stageStatus} (${formatStageDuration(durationMs)})`);
                if (stageStatus === 'FAIL') {
                    chainFailed = true;
                    if (result.failureReason !== undefined) failureReason = result.failureReason;
                }
            }
            const afterDigest = await receipts.captureDigest(input.workdir, spec.content, learningsContent);
            if (!inputsChanged && afterDigest !== beforeDigest) {
                changedPaths = await describeChangedPaths();
                writeSync(logFd, `checked inputs changed during verification; certification refused${changedPaths}\n`);
                inputsChanged = true;
            }
            const status: 'PASS' | 'FAIL' = !chainFailed && !inputsChanged ? 'PASS' : 'FAIL';
            await receipts.complete(fileSystem, runDir, receipt, {
                status,
                inputDigest: afterDigest,
                stages,
                ...(failureReason !== undefined ? { failureReason } : {}),
            });
            const detail = inputsChanged
                ? ` (checked inputs changed during verification; rerun on stable inputs${changedPaths})`
                : failureReason === 'STALLED'
                  ? ` (stalled after ${stallMs}ms without log output)`
                  : failureReason === 'TIMEOUT'
                    ? ` (timed out after ${timeoutMs}ms)`
                    : '';
            return {
                ...base,
                status,
                message: `verification ${status}${detail} (run ${input.runId}, log ${logPath})`,
            };
        } finally {
            closeLog(logFd);
        }
    }

    // 3. Run the effective command via the safe splitter (no `sh -c` interpolation).
    const launchSplit = split(effectiveCmd, 'feature verification command');
    if ('error' in launchSplit) {
        await receipts.complete(fileSystem, runDir, receipt, {
            status: 'FAIL',
            inputDigest: beforeDigest,
        });
        return {
            ...base,
            status: 'FAIL',
            message: `verification FAIL (${launchSplit.error})`,
        };
    }

    const logFd = openLog(logPath);
    try {
        const deadline = Date.now() + timeoutMs;
        const free = await waitForCanonicalRun(input, deadline, logFd, (l) => input.onProgress?.(l));
        const remainingMs = deadline - Date.now();
        const result: LaunchResultLike =
            !free || remainingMs <= 0
                ? { failureReason: 'TIMEOUT' }
                : await launch(launchSplit.command, launchSplit.leadingArgs, {
                      cwd: input.workdir,
                      stdio: ['ignore', logFd, logFd],
                      timeout: remainingMs,
                      stallMs,
                      logPath,
                  });
        const exit = result.status ?? 1;
        const failureReason = result.failureReason;

        // 4/5. After digest — a mismatch records FAIL (the pass did not verify the tree it left
        // behind); otherwise the exit code and failureReason decide.
        const afterDigest = await receipts.captureDigest(input.workdir, spec.content, learningsContent);
        const inputsChanged = afterDigest !== beforeDigest;
        const changedPaths = inputsChanged ? await describeChangedPaths() : '';
        if (inputsChanged)
            writeSync(logFd, `checked inputs changed during verification; certification refused${changedPaths}\n`);
        const status: 'PASS' | 'FAIL' = failureReason === undefined && exit === 0 && !inputsChanged ? 'PASS' : 'FAIL';
        await receipts.complete(fileSystem, runDir, receipt, {
            status,
            inputDigest: afterDigest,
            ...(failureReason !== undefined ? { failureReason } : {}),
        });
        const detail = inputsChanged
            ? ` (checked inputs changed during verification; rerun on stable inputs${changedPaths})`
            : failureReason === 'STALLED'
              ? ` (stalled after ${stallMs}ms without log output)`
              : failureReason === 'TIMEOUT'
                ? ` (timed out after ${timeoutMs}ms)`
                : '';
        return {
            ...base,
            status,
            message: `verification ${status}${detail} (run ${input.runId}, log ${logPath})`,
        };
    } finally {
        closeLog(logFd);
    }
}
