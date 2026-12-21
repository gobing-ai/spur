/**
 * Durable evidence-review coordinator (feature I627, task 1557).
 *
 * This service owns the deterministic half of Improvement Review. It reads a published report and
 * an optional proposal sidecar, freezes the identity tuple for every action, and persists a
 * run-independent receipt. It never interprets raw history. Direct effects require a sealed
 * exact-content plan, explicit approval and successful native owner/check execution.
 */
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import type { FileSystem, ProcessExecutor } from '@gobing-ai/ts-runtime';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { z } from 'zod';
import { resolvePlanningFolders } from '../config/planning-folders';
import { configuredSecretValues, redactAndBound } from '../observability/agent-execution';
import { canonicalJson as canonical, sha256 } from '../workflow/improvement/contract';
import { splitLaunchCommand } from '../workflow/split-launch-command';
import {
    type EvolutionProposalInput,
    type EvolutionService,
    evolutionProposalInputSchema,
    type ReviewTrialInput,
} from './evolution-service';
import { parseProvenance, semanticArtifactDigest } from './history-anatomy';
import { buildMeasuredImprovementStarter, renderPlanWithStarter } from './improvement-review-contract-handoff';

const RECEIPT_DIR = join('.spur', 'memory', 'improvement-reviews');
const RECEIPT_SCHEMA = 'spur.improvement-review/v1';
const TERMINAL_DISPOSITIONS = new Set(['applied', 'tasked', 'linked', 'rejected', 'deferred', 'stale']);
const reviewProposalSchema = evolutionProposalInputSchema
    .omit({ source: true })
    .extend({ source: z.string().trim().min(1) });
const digestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const textSchema = z.string().trim().min(1);
const targetHashSchema = z.union([digestSchema, z.literal('missing'), z.literal('directory')]);
const checkSchema = z.object({ command: textSchema, args: z.array(z.string()) }).strict();
const ownerSchema = z
    .object({
        kind: z.enum(['documentation', 'project-checks', 'superskill-skill', 'superskill-command']),
        path: textSchema,
    })
    .strict();
const directPlanFields = {
    beforeHash: digestSchema,
    sourceRevision: digestSchema,
    content: z.string().max(131_072),
    change: textSchema,
    rationale: textSchema,
    risk: z.literal('low'),
    boundedChange: z.literal(true),
    consequential: z.literal(false),
    owner: ownerSchema,
    checks: z.array(checkSchema).min(1),
};
const sealedPlanSchema = z.object({ ...directPlanFields, afterHash: digestSchema, editDigest: digestSchema }).strict();
const planRowSchema = z.discriminatedUnion('route', [
    z.object({ actionKey: textSchema, route: z.literal('task') }).strict(),
    z.object({ actionKey: textSchema, route: z.literal('direct'), ...directPlanFields }).strict(),
]);
const planInputSchema = z.object({ reviewId: textSchema, actions: z.array(planRowSchema) }).strict();
const checkResultSchema = checkSchema
    .extend({
        exitCode: z.number().int().nullable(),
        stdout: z.string(),
        stderr: z.string(),
        startedAt: z.string().datetime(),
        finishedAt: z.string().datetime(),
    })
    .strict();
const effectResultSchema = z
    .object({
        beforeHash: digestSchema,
        afterHash: targetHashSchema.optional(),
        sourceRevision: digestSchema,
        planDigest: digestSchema,
        status: z.enum(['passed', 'failed']),
        checks: z.array(checkResultSchema),
        error: textSchema.optional(),
    })
    .strict();
const actionSchema = z
    .object({
        actionKey: textSchema,
        fingerprint: digestSchema,
        fingerprintVersion: z.literal(2).optional(),
        findingKey: textSchema,
        sourceRevision: digestSchema,
        evidenceRef: textSchema,
        targetPath: textSchema,
        targetHash: targetHashSchema,
        hypothesis: textSchema,
        targetSurface: evolutionProposalInputSchema.shape.targetSurface,
        autonomyTier: evolutionProposalInputSchema.shape.autonomyTier,
        route: z.enum(['direct', 'task']),
        disposition: z.enum(['proposed', 'approved', 'rejected', 'deferred', 'applied', 'tasked', 'linked', 'stale']),
        approval: z.enum(['approved', 'rejected', 'deferred']).optional(),
        staleReason: textSchema.optional(),
        /**
         * Task 1663 R2: actionable reconciliation text when the frozen target is missing or the
         * evidence reference is unconfined/missing. Additive; never blocks a legitimate new-file
         * task-route proposal.
         */
        reconciliation: textSchema.optional(),
        taskWbs: z
            .string()
            .regex(/^\d{4}$/)
            .optional(),
        plan: sealedPlanSchema.optional(),
        result: effectResultSchema.optional(),
        // 1622 R4: curated local-signal metadata travels with the frozen action (additive; absent
        // on primary-sidecar actions so old receipts and the actionKey formula stay unchanged).
        proposalSource: z.string().trim().min(1).optional(),
        expectedDelta: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), z.null()])).optional(),
        // 1622 R2/Wave 3 verified failing workflow run ids (additive; absent on older receipts).
        failingRunIds: z.array(textSchema).max(3).optional(),
    })
    .strict();
const receiptSchema = z
    .object({
        schema: z.literal(RECEIPT_SCHEMA),
        reviewId: textSchema,
        source: textSchema,
        reportPath: textSchema,
        sourceRevision: digestSchema,
        findingsVisible: z.literal(true),
        reportSnapshot: z.string().min(1),
        createdAt: z.string().datetime(),
        updatedAt: z.string().datetime(),
        status: z.enum(['pending', 'needs-triage', 'approved', 'stale', 'no-action', 'done']),
        actions: z.array(actionSchema),
        ingestionGap: z
            .object({ kind: z.enum(['absent', 'malformed']), message: textSchema })
            .strict()
            .optional(),
        taskWbs: z
            .string()
            .regex(/^\d{4}$/)
            .optional(),
        applicationOwner: textSchema.optional(),
        applicationToken: z.string().uuid().optional(),
        applicationStatus: z.enum(['claimed', 'complete']).optional(),
    })
    .strict();
const approvalSchema = z
    .object({
        reviewId: textSchema,
        actions: z.array(
            z
                .object({
                    actionKey: textSchema,
                    fingerprint: digestSchema,
                    disposition: z.enum(['approved', 'rejected', 'deferred']),
                })
                .strict(),
        ),
    })
    .strict();

type ImprovementReviewStatus = 'pending' | 'needs-triage' | 'approved' | 'stale' | 'no-action' | 'done';

interface ImprovementReviewIngestionGap {
    kind: 'absent' | 'malformed';
    message: string;
}

interface ImprovementReviewAction extends z.infer<typeof actionSchema> {}
interface ImprovementReviewReceipt extends z.infer<typeof receiptSchema> {}

/** Durable review state and counts projected into the coordinator workflow. */
export interface ImprovementReviewResult extends ImprovementReviewReceipt {
    receiptPath: string;
    directCount: number;
    taskCount: number;
    approvedCount: number;
    staleCount: number;
    /** SIM writeback advisories (1621 R1/R2) — never fatal, the receipt stays authoritative. */
    simDiagnostics?: string[];
    /** Curated additional-proposal validation diagnostics (1622 R4). */
    curationDiagnostics?: string[];
    /** Starter handoff diagnostics (1623 R1-R3) — non-fatal, the task is still filed. */
    handoffDiagnostics?: string[];
}

interface ImprovementReviewServiceOptions {
    fs?: FileSystem;
    now?: () => Date;
    runCli?: (args: string[], workdir: string, spurBin: string) => Promise<unknown>;
    processExecutor?: ProcessExecutor;
    /** Lazy evolution-stack accessor (1621 R1/R2); absent → no SIM writeback. */
    evolution?: () => Promise<EvolutionService | null>;
    /** Rejection cooldown hours; default 336 (14 days). Finite nonnegative integer. */
    reviewCooldownHours?: number;
}

interface PrepareImprovementReviewInput {
    workdir: string;
    reportPath: string;
    source: string;
    sidecarPath?: string;
    reviewId?: string;
    runId?: string;
    /** Separately validated curated local-signal proposals (1622 R4); primary sidecar wins collisions. */
    additionalProposals?: readonly EvolutionProposalInput[];
}

interface ApproveImprovementReviewInput {
    workdir: string;
    reviewId: string;
    approvalPath: string;
}

interface ApplyDirectInput {
    workdir: string;
    reviewId: string;
    runId: string;
}

/** Coded review refusal; retained evidence and ownership guide recovery. */
export class ImprovementReviewError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = 'ImprovementReviewError';
        this.code = code;
    }
}

function hash(value: string): string {
    return `sha256:${sha256(value)}`;
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new ImprovementReviewError('malformed', `${label} must be a JSON object`);
    }
    return value as Record<string, unknown>;
}

function asString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new ImprovementReviewError('malformed', `${label} must be a non-empty string`);
    }
    return value.trim();
}

function asActionArray(value: unknown): unknown[] {
    if (Array.isArray(value)) return value;
    if (value !== null && typeof value === 'object' && Array.isArray((value as { proposals?: unknown }).proposals)) {
        return (value as { proposals: unknown[] }).proposals;
    }
    throw new ImprovementReviewError('malformed', 'proposal sidecar must be an array or {"proposals": [...]}');
}

function relativePath(workdir: string, rawPath: string): string {
    const root = resolve(workdir);
    const absolute = isAbsolute(rawPath) ? resolve(rawPath) : resolve(root, rawPath);
    const rel = relative(root, absolute);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
        throw new ImprovementReviewError('unsafe-path', `path escapes the project root: ${rawPath}`);
    }
    return rel.split(sep).join('/');
}

function absolutePath(workdir: string, rawPath: string): string {
    const rel = relativePath(workdir, rawPath);
    return resolve(workdir, rel);
}

function receiptPath(workdir: string, reviewId: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(reviewId))
        throw new ImprovementReviewError('unsafe-id', 'reviewId must be a safe path segment');
    return join(workdir, RECEIPT_DIR, `${reviewId}.json`);
}

function actionTuple(
    action: Pick<
        ImprovementReviewAction,
        'findingKey' | 'actionKey' | 'sourceRevision' | 'evidenceRef' | 'targetPath' | 'targetHash'
    >,
): Record<string, string> {
    return {
        actionKey: action.actionKey,
        evidenceRef: action.evidenceRef,
        findingKey: action.findingKey,
        sourceRevision: action.sourceRevision,
        targetHash: action.targetHash,
        targetPath: action.targetPath,
    };
}

function actionFingerprint(action: Omit<ImprovementReviewAction, 'fingerprint'>): string {
    const evidence =
        action.fingerprintVersion === 2
            ? {
                  fingerprintVersion: action.fingerprintVersion,
                  targetSurface: action.targetSurface,
                  autonomyTier: action.autonomyTier,
                  proposalSource: action.proposalSource ?? null,
                  expectedDelta: action.expectedDelta ?? null,
                  failingRunIds: action.failingRunIds ?? [],
              }
            : {};
    return hash(
        canonical({
            ...actionTuple(action),
            ...evidence,
            ...(action.plan ? { editDigest: action.plan.editDigest } : {}),
        }),
    );
}

function parseSchema<T>(schema: z.ZodType<T>, raw: unknown, label: string): T {
    const result = schema.safeParse(raw);
    if (!result.success)
        throw new ImprovementReviewError(
            label,
            result.error.issues.map((issue) => `${issue.path.join('.') || 'root'}:${issue.code}`).join('; '),
        );
    return result.data;
}

function ownerCheck(owner: z.infer<typeof ownerSchema>): z.infer<typeof checkSchema> | undefined {
    if (owner.kind === 'superskill-skill' || owner.kind === 'superskill-command')
        return {
            command: 'superskill',
            args: [owner.kind === 'superskill-skill' ? 'skill' : 'command', 'validate', owner.path, '--json'],
        };
    return undefined;
}

function expectedChecks(plan: z.infer<typeof sealedPlanSchema>): Array<z.infer<typeof checkSchema>> {
    const lifecycle = ownerCheck(plan.owner);
    return [...(lifecycle ? [lifecycle] : []), ...plan.checks];
}

function statusFor(receipt: ImprovementReviewReceipt): ImprovementReviewStatus {
    if (receipt.ingestionGap) return 'needs-triage';
    if (receipt.actions.some((action) => action.disposition === 'stale')) return 'stale';
    if (receipt.actions.some((action) => action.disposition === 'approved')) return 'approved';
    if (receipt.actions.some((action) => action.disposition === 'proposed')) return 'pending';
    return receipt.status === 'done' ||
        receipt.actions.some((action) => ['applied', 'tasked', 'linked'].includes(action.disposition))
        ? 'done'
        : 'no-action';
}

async function digestTarget(fs: FileSystem, workdir: string, targetPath: string): Promise<string> {
    const absolute = absolutePath(workdir, targetPath);
    if (!(await fs.exists(absolute))) return 'missing';
    relativePath(canonicalPath(fs, workdir), canonicalPath(fs, absolute));
    const stat = await fs.stat(absolute);
    if (stat?.isDirectory() === true) return 'directory';
    return hash(await fs.readFile(absolute));
}

function canonicalPath(fs: FileSystem, path: string): string {
    if (!fs.realPath)
        throw new ImprovementReviewError(
            'filesystem-unavailable',
            'Improvement Review requires a filesystem with canonical path support',
        );
    return fs.realPath(path);
}

const DEFAULT_REVIEW_COOLDOWN_HOURS = 336;

/**
 * The terminal disposition a review action teaches SIM, or null when it learns nothing
 * (1621 R1/R2): rejected → negative, certified applied direct effect → positive, filed/linked
 * task → the neutral `evaluating` intake. Deferred/stale/pending and failed checks never learn.
 */
function reviewTrialInputFor(
    receipt: ImprovementReviewReceipt,
    action: ImprovementReviewAction,
    cooldownHours: number,
): ReviewTrialInput | null {
    const base = {
        reviewId: receipt.reviewId,
        actionKey: action.actionKey,
        findingKey: action.findingKey,
        targetPath: action.targetPath,
        hypothesis: action.hypothesis,
        cooldownHours,
    };
    if (action.disposition === 'rejected') {
        return {
            ...base,
            disposition: 'rejected',
            effect: { findingKey: action.findingKey, targetPath: action.targetPath },
        };
    }
    if (action.disposition === 'applied') {
        const result = action.result;
        if (result === undefined || result.status !== 'passed') return null;
        if (result.checks.some((check) => check.exitCode !== 0)) return null;
        return {
            ...base,
            disposition: 'applied',
            effect: {
                findingKey: action.findingKey,
                targetPath: action.targetPath,
                ...(action.taskWbs !== undefined ? { taskWbs: action.taskWbs } : {}),
                beforeHash: result.beforeHash,
                afterHash: result.afterHash ?? null,
                sourceRevision: result.sourceRevision,
                planDigest: result.planDigest,
                checks: result.checks.map((check) => ({
                    command: check.command,
                    args: check.args,
                    exitCode: check.exitCode,
                })),
            },
        };
    }
    if (action.disposition === 'tasked' || action.disposition === 'linked') {
        return {
            ...base,
            disposition: action.disposition,
            effect: {
                findingKey: action.findingKey,
                targetPath: action.targetPath,
                ...(action.taskWbs !== undefined ? { taskWbs: action.taskWbs } : {}),
            },
        };
    }
    return null;
}

/** Sources the curated local-signal funnel may carry into the daily review (1622 R4). */
const CURATED_PROPOSAL_SOURCES = ['rule-trace', 'decision-reliability'] as const;

interface CuratedProposalItem {
    findingKey: string;
    targetPath: string;
    targetSurface: z.infer<typeof reviewProposalSchema>['targetSurface'];
    autonomyTier: z.infer<typeof reviewProposalSchema>['autonomyTier'];
    hypothesis: string;
    evidenceRef?: string | null;
    source: string;
    expectedDelta: Record<string, string | number | boolean | null>;
    /** True only for the curated local-signal items merged in 1622 R4 (never primary sidecar rows). */
    curated?: boolean;
}

/**
 * Validate the separately supplied curated proposals (1622 R4): schema-valid, exact allowed
 * curated source, and a repo-relative target inside the workdir (checked at seed time). Invalid
 * items are diagnostics — they never become actions and never weaken the primary source guard.
 */
function validateCuratedProposals(items: readonly EvolutionProposalInput[] | undefined): {
    items: CuratedProposalItem[];
    diagnostics: string[];
} {
    const accepted: CuratedProposalItem[] = [];
    const diagnostics: string[] = [];
    for (const raw of items ?? []) {
        const parsed = evolutionProposalInputSchema.safeParse(raw);
        if (!parsed.success) {
            diagnostics.push(
                `curated-proposal-invalid:${String((raw as { findingKey?: unknown })?.findingKey ?? 'unknown')}`,
            );
            continue;
        }
        const item = parsed.data;
        if (!(CURATED_PROPOSAL_SOURCES as readonly string[]).includes(item.source)) {
            diagnostics.push(`curated-source-refused:${item.source}`);
            continue;
        }
        accepted.push({
            findingKey: item.findingKey,
            targetPath: item.targetPath,
            targetSurface: item.targetSurface,
            autonomyTier: item.autonomyTier,
            hypothesis: item.hypothesis,
            evidenceRef: item.evidenceRef ?? null,
            source: item.source,
            expectedDelta: item.expectedDelta,
        });
    }
    return { items: accepted, diagnostics };
}

function resultFor(receipt: ImprovementReviewReceipt, path: string): ImprovementReviewResult {
    const approved = receipt.actions.filter((action) => action.disposition === 'approved');
    return {
        ...receipt,
        receiptPath: path,
        directCount: approved.filter((action) => action.route === 'direct').length,
        taskCount: approved.filter((action) => action.route === 'task').length,
        approvedCount: approved.length,
        staleCount: receipt.actions.filter((action) => action.disposition === 'stale').length,
    };
}

/** Deterministic, receipt-backed review coordinator used by the improvement-review workflow. */
export class ImprovementReviewService {
    private readonly fs: FileSystem;
    private readonly now: () => Date;
    private readonly runCli: NonNullable<ImprovementReviewServiceOptions['runCli']>;
    private readonly processExecutor: ProcessExecutor;
    private readonly evolution: (() => Promise<EvolutionService | null>) | undefined;
    private readonly reviewCooldownHours: number;

    constructor(options: ImprovementReviewServiceOptions = {}) {
        this.fs = options.fs ?? createNodeFileSystem();
        this.now = options.now ?? (() => new Date());
        this.evolution = options.evolution;
        const hours = options.reviewCooldownHours ?? DEFAULT_REVIEW_COOLDOWN_HOURS;
        this.reviewCooldownHours =
            Number.isFinite(hours) && hours >= 0 ? Math.floor(hours) : DEFAULT_REVIEW_COOLDOWN_HOURS;
        this.processExecutor = options.processExecutor ?? new NodeProcessExecutor();
        this.runCli =
            options.runCli ??
            (async (args, workdir, spurBin) => {
                const launch = splitLaunchCommand(spurBin, 'improvement-review "spurBin"');
                if ('error' in launch) throw new ImprovementReviewError('cli-command', launch.error);
                const result = await this.processExecutor.run({
                    command: launch.command,
                    args: [...launch.leadingArgs, '--no-logo', ...args, '--json'],
                    cwd: workdir,
                    timeout: 120_000,
                });
                if (result.exitCode !== 0)
                    throw new ImprovementReviewError(
                        'cli-failed',
                        `${args.slice(0, 2).join(' ')} failed: ${result.stderr}`,
                    );
                return JSON.parse(result.stdout) as unknown;
            });
    }

    async prepare(input: PrepareImprovementReviewInput): Promise<ImprovementReviewResult> {
        return this.locked(input.workdir, () => this.prepareUnlocked(input));
    }

    async approve(input: ApproveImprovementReviewInput): Promise<ImprovementReviewResult> {
        return this.locked(input.workdir, () => this.approveUnlocked(input));
    }

    async sealPlan(input: { workdir: string; reviewId: string; planPath: string }): Promise<ImprovementReviewResult> {
        return this.locked(input.workdir, async () => {
            const path = receiptPath(input.workdir, input.reviewId);
            const receipt = await this.mustReadReceipt(path);
            if (receipt.applicationStatus === 'claimed')
                throw new ImprovementReviewError('application-claimed', 'application already owns this review');
            const inputPath = absolutePath(input.workdir, input.planPath);
            await digestTarget(this.fs, input.workdir, input.planPath);
            const planned = parseSchema(planInputSchema, JSON.parse(await this.fs.readFile(inputPath)), 'plan-invalid');
            if (
                planned.reviewId !== receipt.reviewId ||
                planned.actions.length !== receipt.actions.length ||
                new Set(planned.actions.map((row) => row.actionKey)).size !== planned.actions.length
            )
                throw new ImprovementReviewError('plan-identity', 'plan must name every persisted action exactly once');
            await this.assertFresh(input.workdir, receipt);
            for (const action of receipt.actions) {
                const row = planned.actions.find((item) => item.actionKey === action.actionKey);
                if (!row) throw new ImprovementReviewError('plan-identity', `missing plan for ${action.actionKey}`);
                if (action.approval || TERMINAL_DISPOSITIONS.has(action.disposition)) continue;
                if (row.route === 'task') {
                    action.route = 'task';
                    delete action.plan;
                } else {
                    if (
                        row.beforeHash !== action.targetHash ||
                        row.sourceRevision !== receipt.sourceRevision ||
                        (await digestTarget(this.fs, input.workdir, action.targetPath)) !== row.beforeHash
                    )
                        throw new ImprovementReviewError(
                            'plan-stale',
                            'direct plan does not match the frozen source and target',
                        );
                    await this.validateOwner(input.workdir, action.targetPath, row.owner);
                    const before = await this.fs.readFile(absolutePath(input.workdir, action.targetPath));
                    if (before.length > 131_072 || before.includes('\u0000') || before.includes('\uFFFD'))
                        throw new ImprovementReviewError(
                            'direct-content',
                            'direct edits require a bounded existing UTF-8 text file',
                        );
                    const { actionKey: _key, route: _route, ...fields } = row;
                    const sealed = { ...fields, afterHash: hash(fields.content) };
                    action.plan = { ...sealed, editDigest: hash(canonical(sealed)) };
                    action.route = 'direct';
                }
                action.fingerprint = actionFingerprint(action);
            }
            await this.writeReceipt(path, receipt);
            return resultFor(receipt, path);
        });
    }

    private async validateOwner(workdir: string, target: string, owner: z.infer<typeof ownerSchema>): Promise<void> {
        const { foldersConfig, featuresDir } = await resolvePlanningFolders(this.fs);
        const corpus = [...Object.keys(foldersConfig.folders), featuresDir].map((folder) =>
            relativePath(workdir, folder),
        );
        const protectedTarget =
            /(?:^|\/)(?:AGENTS\.md|CLAUDE\.md|GEMINI\.md|Dockerfile(?:\.[^/]+)?|package\.json|bun\.lockb?|(?:package-lock|pnpm-lock|yarn)\.[^/]+)$/i.test(
                target,
            ) ||
            /(?:^|\/)(?:\.spur|\.github\/workflows|workflows|rules|migrations|drizzle|schemas?|iam|security|credentials)(?:\/|$)/i.test(
                target,
            ) ||
            /(?:^|\/)\.env(?:\.|$)/i.test(target) ||
            /(?:^|\/)docs\/(?:00_ADR|99_PROJECT_CONSTITUTION)/i.test(target) ||
            corpus.some((folder) => target === folder || target.startsWith(`${folder}/`));
        if (protectedTarget)
            throw new ImprovementReviewError('protected-target', 'this target requires the task route');
        owner.path = relativePath(workdir, owner.path);
        let directory = dirname(target);
        let skillPath: string | undefined;
        while (true) {
            const candidate = join(directory, 'SKILL.md').split(sep).join('/');
            if (await this.fs.exists(absolutePath(workdir, candidate))) {
                skillPath = candidate;
                break;
            }
            if (directory === '.' || dirname(directory) === directory) break;
            directory = dirname(directory);
        }
        if (skillPath) {
            if (owner.kind !== 'superskill-skill' || owner.path !== skillPath)
                throw new ImprovementReviewError(
                    'owner-required',
                    'skill Markdown requires its exact Superskill skill owner',
                );
            await digestTarget(this.fs, workdir, owner.path);
            return;
        }
        const commandPath = /^(?:plugins\/[^/]+\/|\.(?:claude|agents|codex)\/)?commands\/[^/]+\.md$/i.test(target);
        if (commandPath && owner.kind !== 'superskill-command')
            throw new ImprovementReviewError(
                'owner-required',
                'command Markdown requires Superskill command validation',
            );
        if (
            owner.path !== target ||
            owner.kind === 'superskill-skill' ||
            (owner.kind === 'superskill-command' && !commandPath) ||
            (owner.kind === 'documentation' && !/\.(?:md|mdx|txt|rst|adoc)$/i.test(target))
        )
            throw new ImprovementReviewError('owner-path', 'owner kind/path does not match the target');
    }

    async claim(input: { workdir: string; reviewId: string; runId: string }): Promise<ImprovementReviewResult> {
        return this.locked(input.workdir, async () => {
            const path = receiptPath(input.workdir, input.reviewId);
            const receipt = await this.mustReadReceipt(path);
            await this.assertFresh(input.workdir, receipt);
            if (!receipt.actions.some((action) => action.disposition === 'approved')) return resultFor(receipt, path);
            // Never reclaim an interrupted application automatically: its writes may have landed.
            const claim = await this.reserveDirectory(
                join(input.workdir, RECEIPT_DIR, 'application.claim'),
                'application-claimed',
                { reviewId: receipt.reviewId, runId: input.runId },
            );
            receipt.applicationOwner = input.runId;
            receipt.applicationToken = claim.token;
            receipt.applicationStatus = 'claimed';
            await this.writeReceipt(path, receipt);
            return resultFor(receipt, path);
        });
    }

    async fileTask(input: {
        workdir: string;
        reviewId: string;
        runId: string;
        spurBin: string;
        feature?: string;
    }): Promise<ImprovementReviewResult> {
        return this.locked(input.workdir, async () => {
            const path = receiptPath(input.workdir, input.reviewId);
            const receipt = await this.mustReadReceipt(path);
            await this.assertOwner(input.workdir, receipt, input.runId);
            await this.assertFresh(input.workdir, receipt);
            const pending = receipt.actions.filter(
                (action) => action.disposition === 'approved' && action.route === 'task',
            );
            if (!pending.length) return resultFor(receipt, path);
            const { foldersConfig } = await resolvePlanningFolders(this.fs);
            const tasks: unknown[] = [];
            for (const folder of Object.keys(foldersConfig.folders)) {
                const listed = await this.runCli(['task', 'list', '--folder', folder], input.workdir, input.spurBin);
                if (!Array.isArray(listed))
                    throw new ImprovementReviewError('task-list', 'task list did not return an array');
                tasks.push(...listed);
            }
            for (const task of tasks) {
                const row = asRecord(task, 'task');
                if (['done', 'cancelled', 'deprecated'].includes(String(row.status))) continue;
                const filePath = asString(row.filePath, 'task filePath');
                const content = await this.fs.readFile(absolutePath(input.workdir, filePath));
                for (const action of pending) {
                    if (content.includes(action.findingKey) && content.includes(action.targetPath)) {
                        action.taskWbs = asString(row.wbs, 'task wbs');
                        action.disposition = 'linked';
                    }
                }
            }
            const uncovered = pending.filter((action) => action.disposition === 'approved');
            let handoffDiagnostics: string[] = [];
            if (uncovered.length) {
                const requirements = uncovered
                    .map(
                        (action, index) =>
                            `- [ ] R${index + 1}. ${action.hypothesis} [finding: ${action.findingKey}; target: ${action.targetPath}; evidence: ${action.evidenceRef}; review: ${receipt.reviewId}]`,
                    )
                    .join('\n');
                // 1623 R1-R3: the starter rides the SAME `--plan` body (one task create, no direct
                // corpus write). Only approved uncovered Tier-2 skill/rule/workflow actions qualify.
                const built = await buildMeasuredImprovementStarter({
                    reviewId: receipt.reviewId,
                    actions: uncovered,
                    fs: this.fs,
                    workdir: input.workdir,
                });
                handoffDiagnostics = built.diagnostics;
                const planBody = renderPlanWithStarter(
                    '- [ ] Investigate accepted findings, implement bounded fixes and record verification evidence.',
                    built.starter,
                );
                const args = [
                    'task',
                    'create',
                    `Improvement Review ${receipt.reviewId}`,
                    '--template',
                    'meta',
                    '--skip-ready',
                    '--requirements',
                    requirements,
                    '--plan',
                    planBody,
                ];
                if (input.feature) args.push('--feature', input.feature);
                // Persist intent before the CLI write; a crash leaves the durable application claim.
                await this.writeReceipt(path, receipt);
                await this.assertFresh(input.workdir, receipt);
                const created = asRecord(await this.runCli(args, input.workdir, input.spurBin), 'created task');
                const wbs = asString(created.wbs, 'created task wbs');
                receipt.taskWbs = wbs;
                for (const action of uncovered) {
                    action.taskWbs = wbs;
                    action.disposition = 'tasked';
                }
            }
            await this.writeReceipt(path, receipt);
            const finished = await this.finishResult(path, receipt);
            return handoffDiagnostics.length === 0 ? finished : { ...finished, handoffDiagnostics };
        });
    }

    private async prepareUnlocked(input: PrepareImprovementReviewInput): Promise<ImprovementReviewResult> {
        const reportPath = relativePath(input.workdir, input.reportPath);
        const reportAbsolute = absolutePath(input.workdir, reportPath);
        if (!(await this.fs.exists(reportAbsolute))) {
            throw new ImprovementReviewError('report-missing', `report does not exist: ${reportPath}`);
        }
        await digestTarget(this.fs, input.workdir, reportPath);
        const report = await this.fs.readFile(reportAbsolute);
        if (report.trim() === '') throw new ImprovementReviewError('report-empty', `report is empty: ${reportPath}`);
        const sourceRevision = hash(report);
        const reviewId =
            input.reviewId?.trim() ||
            `ir-${hash(canonical({ reportPath, source: input.source.trim(), sourceRevision })).slice('sha256:'.length, 32)}`;
        const path = receiptPath(input.workdir, reviewId);
        const previous = await this.readReceipt(path);
        if (previous?.applicationStatus === 'claimed')
            throw new ImprovementReviewError(
                'application-claimed',
                'this review is owned by an active or interrupted application; continue its owning run',
            );
        const now = this.now().toISOString();
        const parsed = await this.readSidecar(input.workdir, input.sidecarPath, input.source, report);
        const curated = validateCuratedProposals(input.additionalProposals);
        // 1622 R4: curated items join the frozen action set beside the primary sidecar; on an exact
        // (findingKey, targetPath) collision the primary explicit item wins.
        const primaryKeys = new Set(parsed.items.map((item) => `${item.findingKey}\u0000${item.targetPath}`));
        const mergedItems: CuratedProposalItem[] = [
            ...parsed.items.map((item) => ({
                findingKey: item.findingKey,
                targetPath: item.targetPath,
                targetSurface: item.targetSurface,
                autonomyTier: item.autonomyTier,
                hypothesis: item.hypothesis,
                evidenceRef: item.evidenceRef ?? null,
                source: item.source,
                expectedDelta: item.expectedDelta,
            })),
            ...curated.items
                .filter((item) => !primaryKeys.has(`${item.findingKey}\u0000${item.targetPath}`))
                .map((item) => ({ ...item, curated: true })),
        ];
        if (
            previous &&
            (previous.reportPath !== reportPath ||
                previous.source !== input.source.trim() ||
                previous.sourceRevision !== sourceRevision)
        ) {
            throw new ImprovementReviewError(
                'review-identity-mismatch',
                'existing review belongs to different evidence',
            );
        }
        const priorByKey = new Map((previous?.actions ?? []).map((action) => [action.actionKey, action]));
        const seenActionKeys = new Set<string>();
        const actions: ImprovementReviewAction[] = [];
        for (const proposal of mergedItems) {
            const evidenceRef = proposal.evidenceRef?.trim() || reportPath;
            const targetPath = relativePath(input.workdir, proposal.targetPath);
            const targetHash = await digestTarget(this.fs, input.workdir, targetPath);
            // Task 1663 R2: record actionable reconciliation for a missing existing target, an
            // unconfined evidence path, or a missing evidence file; preserve new-file task routes.
            const reconciliationParts: string[] = [];
            if (targetHash === 'missing') {
                reconciliationParts.push(
                    `target ${targetPath} is missing — reconcile existing-vs-new target intent before applying`,
                );
            }
            const evidencePath = evidenceRef.split('#')[0] ?? '';
            try {
                const confinedEvidence = relativePath(input.workdir, evidencePath);
                if (!(await this.fs.exists(absolutePath(input.workdir, confinedEvidence)))) {
                    reconciliationParts.push(
                        `evidence reference ${evidenceRef} is missing — attach or correct the evidence path before applying`,
                    );
                }
            } catch {
                reconciliationParts.push(
                    `evidence reference ${evidenceRef} escapes the repository — confine it to a repo-root path before applying`,
                );
            }
            const reconciliation = reconciliationParts.join('; ');
            const actionKey = `ir-action-${hash(canonical({ findingKey: proposal.findingKey, targetPath, evidenceRef, hypothesis: proposal.hypothesis })).slice('sha256:'.length, 24)}`;
            if (seenActionKeys.has(actionKey)) continue;
            seenActionKeys.add(actionKey);
            const seed = {
                actionKey,
                findingKey: proposal.findingKey,
                sourceRevision,
                evidenceRef,
                targetPath,
                targetHash,
            };
            const old = priorByKey.get(actionKey);
            if (old) {
                if (!TERMINAL_DISPOSITIONS.has(old.disposition) && old.targetHash !== targetHash) {
                    old.disposition = 'stale';
                    old.staleReason = 'target bytes changed after review';
                }
                actions.push(old);
                continue;
            }
            const curatedMeta = proposal.curated === true;
            const failingRunIds = await this.verifiedFailingRunIds(input.workdir, input.source, report, evidenceRef);
            const action: Omit<ImprovementReviewAction, 'fingerprint'> = {
                ...seed,
                hypothesis: proposal.hypothesis,
                targetSurface: proposal.targetSurface,
                autonomyTier: proposal.autonomyTier,
                route: 'task',
                disposition: 'proposed',
                fingerprintVersion: 2,
                // 1622 R3/1623 R2: the sealed expectedDelta (and curated source when present) rides
                // every new frozen action so Wave 4 derives the starter metric orientation without
                // re-reading prose. Old receipts lack these optional fields and stay valid.
                ...(proposal.expectedDelta !== undefined ? { expectedDelta: proposal.expectedDelta } : {}),
                ...(curatedMeta ? { proposalSource: proposal.source } : {}),
                ...(failingRunIds.length > 0 ? { failingRunIds } : {}),
                ...(reconciliation === '' ? {} : { reconciliation }),
            };
            actions.push({ ...action, fingerprint: actionFingerprint(action) });
        }
        const currentKeys = new Set(actions.map((action) => action.actionKey));
        for (const old of previous?.actions ?? []) {
            if (currentKeys.has(old.actionKey)) continue;
            if (!TERMINAL_DISPOSITIONS.has(old.disposition)) {
                old.disposition = 'stale';
                old.staleReason = 'remediation disappeared from the reconciled proposal set';
            }
            actions.push(old);
        }
        const receipt: ImprovementReviewReceipt = {
            schema: RECEIPT_SCHEMA,
            reviewId,
            source: input.source.trim(),
            reportPath,
            sourceRevision,
            findingsVisible: true,
            reportSnapshot: report,
            createdAt: previous?.createdAt ?? now,
            updatedAt: now,
            status:
                parsed.gap !== undefined
                    ? 'needs-triage'
                    : actions.length === 0
                      ? 'no-action'
                      : previous?.status === 'done'
                        ? 'done'
                        : 'pending',
            actions,
            ...(parsed.gap === undefined ? {} : { ingestionGap: parsed.gap }),
            ...(previous?.taskWbs === undefined ? {} : { taskWbs: previous.taskWbs }),
            ...(previous?.applicationOwner === undefined
                ? {}
                : {
                      applicationOwner: previous.applicationOwner,
                      applicationToken: previous.applicationToken,
                      applicationStatus: previous.applicationStatus,
                  }),
        };
        await this.writeReceipt(path, receipt);
        const projected = resultFor(receipt, path);
        return curated.diagnostics.length === 0
            ? projected
            : { ...projected, curationDiagnostics: curated.diagnostics };
    }

    private async approveUnlocked(input: ApproveImprovementReviewInput): Promise<ImprovementReviewResult> {
        const path = receiptPath(input.workdir, asString(input.reviewId, 'reviewId'));
        const receipt = await this.mustReadReceipt(path);
        const approvalAbsolute = absolutePath(input.workdir, input.approvalPath);
        if (!(await this.fs.exists(approvalAbsolute))) {
            throw new ImprovementReviewError(
                'approval-missing',
                `approval receipt does not exist: ${input.approvalPath}`,
            );
        }
        // Reject symlinks inside workdir that resolve outside the repository root.
        relativePath(canonicalPath(this.fs, input.workdir), canonicalPath(this.fs, approvalAbsolute));
        let raw: unknown;
        try {
            raw = JSON.parse(await this.fs.readFile(approvalAbsolute)) as unknown;
        } catch (error) {
            throw new ImprovementReviewError(
                'approval-malformed',
                `approval receipt is not valid JSON: ${String(error)}`,
            );
        }
        const record = parseSchema(approvalSchema, raw, 'approval-malformed');
        if (record.reviewId !== receipt.reviewId) {
            throw new ImprovementReviewError(
                'approval-identity-mismatch',
                'approval reviewId does not match the persisted review',
            );
        }
        if (!Array.isArray(record.actions) || record.actions.length !== receipt.actions.length) {
            throw new ImprovementReviewError('approval-incomplete', 'approval must decide every proposed action');
        }
        const rows = new Map<string, z.infer<typeof approvalSchema>['actions'][number]>();
        for (const row of record.actions) {
            const actionKey = row.actionKey;
            if (rows.has(actionKey))
                throw new ImprovementReviewError('approval-duplicate', `duplicate approval for ${actionKey}`);
            rows.set(actionKey, row);
        }
        const currentSource = await digestTarget(this.fs, input.workdir, receipt.reportPath);
        for (const action of receipt.actions) {
            const row = rows.get(action.actionKey);
            if (row === undefined)
                throw new ImprovementReviewError('approval-incomplete', `missing approval for ${action.actionKey}`);
            const disposition = row.disposition;
            if (row.fingerprint !== action.fingerprint) {
                throw new ImprovementReviewError(
                    'approval-identity-mismatch',
                    `approval identity does not match ${action.actionKey}`,
                );
            }
            if (TERMINAL_DISPOSITIONS.has(action.disposition) || action.approval !== undefined) continue;
            action.approval = disposition;
            if (disposition !== 'approved') {
                action.disposition = disposition;
                continue;
            }
            const currentTargetHash = await digestTarget(this.fs, input.workdir, action.targetPath);
            if (currentSource !== receipt.sourceRevision || currentTargetHash !== action.targetHash) {
                action.disposition = 'stale';
                action.staleReason =
                    currentSource !== receipt.sourceRevision
                        ? 'source report changed after the review was prepared'
                        : 'target bytes changed after the review was prepared';
                continue;
            }
            action.disposition = 'approved';
        }
        const acceptedTargets = receipt.actions
            .filter((action) => action.disposition === 'approved')
            .map((action) => action.targetPath);
        if (new Set(acceptedTargets).size !== acceptedTargets.length)
            throw new ImprovementReviewError(
                'conflicting-actions',
                'multiple accepted alternatives touch one target; approve one and defer the others',
            );
        receipt.status = statusFor(receipt);
        receipt.updatedAt = this.now().toISOString();
        await this.writeReceipt(path, receipt);
        return this.finishResult(path, receipt);
    }

    async applyDirect(input: ApplyDirectInput): Promise<ImprovementReviewResult> {
        return this.locked(input.workdir, async () => {
            const path = receiptPath(input.workdir, input.reviewId);
            const receipt = await this.mustReadReceipt(path);
            await this.assertOwner(input.workdir, receipt, input.runId);
            for (const action of receipt.actions) {
                if (action.disposition !== 'approved' || action.route !== 'direct') continue;
                const plan = action.plan;
                if (!plan) throw new ImprovementReviewError('plan-missing', 'direct action has no sealed edit');
                await this.validateOwner(input.workdir, action.targetPath, plan.owner);
                // This is a cooperative freshness check, not an atomic CAS against external editors.
                await this.assertFresh(input.workdir, receipt);
                const beforeHash = await digestTarget(this.fs, input.workdir, action.targetPath);
                const sourceRevision = await digestTarget(this.fs, input.workdir, receipt.reportPath);
                if (beforeHash !== plan.beforeHash || sourceRevision !== plan.sourceRevision)
                    throw new ImprovementReviewError(
                        'effect-stale',
                        'approved source or target changed immediately before application',
                    );
                const result: z.infer<typeof effectResultSchema> = {
                    beforeHash: plan.beforeHash,
                    sourceRevision,
                    planDigest: plan.editDigest,
                    status: 'failed',
                    checks: [],
                };
                action.result = result;
                try {
                    await this.fs.writeFile(absolutePath(input.workdir, action.targetPath), plan.content);
                    if (
                        (await digestTarget(this.fs, input.workdir, action.targetPath)) !== plan.afterHash ||
                        (await digestTarget(this.fs, input.workdir, receipt.reportPath)) !== receipt.sourceRevision
                    )
                        throw new ImprovementReviewError(
                            'effect-drift',
                            'source or exact approved content changed during application',
                        );
                    for (const check of expectedChecks(plan)) {
                        const startedAt = this.now().toISOString();
                        const executed = await this.processExecutor.run({
                            command: check.command,
                            args: [...check.args],
                            cwd: input.workdir,
                            timeout: 120_000,
                        });
                        const secrets = configuredSecretValues(getEnvVars());
                        result.checks.push({
                            ...check,
                            exitCode: executed.exitCode,
                            stdout: redactAndBound(executed.stdout, secrets, 16_000),
                            stderr: redactAndBound(executed.stderr, secrets, 16_000),
                            startedAt,
                            finishedAt: this.now().toISOString(),
                        });
                        await this.writeReceipt(path, receipt);
                        if (executed.exitCode !== 0)
                            throw new ImprovementReviewError(
                                'check-failed',
                                `native check failed: ${check.command} (exit ${executed.exitCode})`,
                            );
                    }
                    result.afterHash = await digestTarget(this.fs, input.workdir, action.targetPath);
                    if (
                        result.afterHash !== plan.afterHash ||
                        (await digestTarget(this.fs, input.workdir, receipt.reportPath)) !== receipt.sourceRevision
                    )
                        throw new ImprovementReviewError(
                            'effect-drift',
                            'source or exact approved content changed before certification',
                        );
                    result.status = 'passed';
                    action.disposition = 'applied';
                } catch (error) {
                    result.error = redactAndBound(String(error), configuredSecretValues(getEnvVars()), 2_000);
                    await this.writeReceipt(path, receipt);
                    throw error;
                }
                await this.writeReceipt(path, receipt);
            }
            return this.finishResult(path, receipt);
        });
    }

    async finalize(input: { workdir: string; reviewId: string }): Promise<ImprovementReviewResult> {
        return this.locked(input.workdir, () => this.finalizeUnlocked(input));
    }

    private async finalizeUnlocked(input: { workdir: string; reviewId: string }): Promise<ImprovementReviewResult> {
        const path = receiptPath(input.workdir, asString(input.reviewId, 'reviewId'));
        const receipt = await this.mustReadReceipt(path);
        if (receipt.ingestionGap || !receipt.actions.every((action) => TERMINAL_DISPOSITIONS.has(action.disposition))) {
            throw new ImprovementReviewError(
                'review-incomplete',
                'review has approved actions without an applied or tasked receipt',
            );
        }
        receipt.status = 'done';
        if (receipt.applicationOwner && receipt.applicationStatus === 'claimed') {
            await this.assertOwner(input.workdir, receipt, receipt.applicationOwner);
            receipt.applicationStatus = 'complete';
            await this.writeReceipt(path, receipt);
            await this.releaseDirectory(
                join(input.workdir, RECEIPT_DIR, 'application.claim'),
                receipt.applicationToken ?? '',
            );
        }
        receipt.updatedAt = this.now().toISOString();
        await this.writeReceipt(path, receipt);
        return this.finishResult(path, receipt);
    }

    private async assertOwner(workdir: string, receipt: ImprovementReviewReceipt, runId: string): Promise<void> {
        if (receipt.applicationOwner !== runId || receipt.applicationStatus !== 'claimed')
            throw new ImprovementReviewError('claim-owner', 'this workflow does not own application');
        const owner = asRecord(
            JSON.parse(await this.fs.readFile(join(workdir, RECEIPT_DIR, 'application.claim', 'owner.json'))),
            'application owner',
        );
        if (
            !receipt.applicationToken ||
            owner.token !== receipt.applicationToken ||
            owner.reviewId !== receipt.reviewId ||
            owner.runId !== runId
        )
            throw new ImprovementReviewError('claim-owner', 'application ownership changed');
    }

    private async assertFresh(workdir: string, receipt: ImprovementReviewReceipt): Promise<void> {
        if ((await digestTarget(this.fs, workdir, receipt.reportPath)) !== receipt.sourceRevision)
            throw new ImprovementReviewError('stale-source', 'source report changed after approval');
        for (const action of receipt.actions) {
            if (action.disposition !== 'approved') continue;
            if ((await digestTarget(this.fs, workdir, action.targetPath)) !== action.targetHash)
                throw new ImprovementReviewError('stale-target', `target changed after approval: ${action.targetPath}`);
        }
    }

    private async locked<T>(workdir: string, action: () => Promise<T>): Promise<T> {
        const dir = join(workdir, RECEIPT_DIR);
        await this.fs.ensureDir(dir);
        relativePath(canonicalPath(this.fs, workdir), canonicalPath(this.fs, dir));
        const path = join(dir, 'mutation.lock');
        const lock = await this.reserveDirectory(path, 'review-locked', { pid: process.pid });
        try {
            return await action();
        } finally {
            await this.releaseDirectory(path, lock.token);
        }
    }

    private async reserveDirectory(
        path: string,
        code: string,
        owner: Record<string, unknown>,
    ): Promise<{ token: string }> {
        const token = randomUUID();
        const candidate = `${path}.candidate-${token}`;
        await this.fs.ensureDir(candidate);
        try {
            await this.fs.writeFile(join(candidate, 'owner.json'), JSON.stringify({ ...owner, token }));
            // A claimed directory is nonempty, so atomic rename cannot replace another owner.
            await this.fs.rename(candidate, path);
        } catch (error) {
            await this.fs.deleteFile(candidate);
            const errno = (error as { code?: unknown }).code;
            if (errno === 'ENOTEMPTY' || errno === 'EEXIST')
                throw new ImprovementReviewError(
                    code,
                    `${path} is owned; interrupted claims require explicit reconciliation`,
                );
            throw error;
        }
        return { token };
    }

    private async releaseDirectory(path: string, token: string): Promise<void> {
        const owner = asRecord(JSON.parse(await this.fs.readFile(join(path, 'owner.json'))), 'directory owner');
        if (owner.token !== token)
            throw new ImprovementReviewError('claim-owner', `refusing to release another owner: ${path}`);
        const retired = `${path}.released-${randomUUID()}`;
        // Move our nonempty claim away before deletion, so a new owner can safely acquire path.
        await this.fs.rename(path, retired);
        await this.fs.deleteFile(retired);
    }

    private async readReceipt(path: string): Promise<ImprovementReviewReceipt | undefined> {
        if (!(await this.fs.exists(path))) return undefined;
        try {
            const parsed = parseSchema(receiptSchema, JSON.parse(await this.fs.readFile(path)), 'review-corrupt');
            this.validateReceipt(parsed);
            if (path.split(sep).at(-1) !== `${parsed.reviewId}.json`)
                throw new Error('receipt filename identity differs');
            return parsed;
        } catch {
            throw new ImprovementReviewError(
                'review-corrupt',
                `durable review is malformed; repair explicitly: ${path}`,
            );
        }
    }

    private async mustReadReceipt(path: string): Promise<ImprovementReviewReceipt> {
        const receipt = await this.readReceipt(path);
        if (receipt === undefined)
            throw new ImprovementReviewError('review-missing', `review receipt is missing or malformed: ${path}`);
        return receipt;
    }

    private async writeReceipt(path: string, receipt: ImprovementReviewReceipt): Promise<void> {
        receipt.status = statusFor(receipt);
        receipt.updatedAt = this.now().toISOString();
        parseSchema(receiptSchema, receipt, 'review-invalid');
        this.validateReceipt(receipt);
        await this.fs.ensureDir(dirname(path));
        const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
        await this.fs.writeFile(temporary, `${JSON.stringify(receipt, null, 2)}\n`);
        await this.fs.rename(temporary, path);
    }

    /** Result projection plus the advisory SIM writeback (1621 R1/R2) — never fatal. */
    private async finishResult(path: string, receipt: ImprovementReviewReceipt): Promise<ImprovementReviewResult> {
        const result = resultFor(receipt, path);
        const diagnostics = await this.reconcileReviewOutcomes(receipt);
        return diagnostics.length === 0 ? result : { ...result, simDiagnostics: diagnostics };
    }

    /**
     * Receipt-first SIM writeback: the receipt is already durable, so a missing/unmigrated DB or a
     * mismatched proposal is an advisory diagnostic and a deterministic replay on the next effect
     * (the trial id is keyed by review + action + disposition).
     */
    private async reconcileReviewOutcomes(receipt: ImprovementReviewReceipt): Promise<string[]> {
        const diagnostics: string[] = [];
        if (this.evolution === undefined) return diagnostics;
        let service: EvolutionService | null;
        try {
            service = await this.evolution();
        } catch (error) {
            return [`sim-writeback-unavailable:${error instanceof Error ? error.message : String(error)}`];
        }
        if (service === null) return ['sim-writeback-unavailable:no-evolution-service'];
        for (const action of receipt.actions) {
            const input = reviewTrialInputFor(receipt, action, this.reviewCooldownHours);
            if (input === null) continue;
            try {
                const outcome = await service.recordReviewTrialOnce(input);
                if (outcome.status === 'skipped') {
                    diagnostics.push(`sim-writeback-skipped:${action.actionKey}:${outcome.reason ?? 'unknown'}`);
                }
            } catch (error) {
                diagnostics.push(
                    `sim-writeback-failed:${action.actionKey}:${error instanceof Error ? error.message : String(error)}`,
                );
            }
        }
        return diagnostics;
    }

    private validateReceipt(receipt: ImprovementReviewReceipt): void {
        const corrupt = (detail: string): never => {
            throw new ImprovementReviewError('review-corrupt', detail);
        };
        const normalized = (path: string): boolean => !path.includes('\\') && relativePath('/', path) === path;
        if (
            !normalized(receipt.reportPath) ||
            hash(receipt.reportSnapshot) !== receipt.sourceRevision ||
            receipt.reviewId !==
                `ir-${hash(canonical({ reportPath: receipt.reportPath, source: receipt.source, sourceRevision: receipt.sourceRevision })).slice('sha256:'.length, 32)}`
        )
            corrupt('source snapshot or review identity is inconsistent');
        if (new Set(receipt.actions.map((action) => action.actionKey)).size !== receipt.actions.length)
            corrupt('duplicate action identity');
        if (receipt.status !== statusFor(receipt)) corrupt('receipt state does not match its actions');
        if (
            [receipt.applicationOwner, receipt.applicationToken, receipt.applicationStatus].filter(
                (value) => value !== undefined,
            ).length %
                3 !==
            0
        )
            corrupt('application ownership is incomplete');
        for (const action of receipt.actions) {
            const expectedKey = `ir-action-${hash(canonical({ findingKey: action.findingKey, targetPath: action.targetPath, evidenceRef: action.evidenceRef, hypothesis: action.hypothesis })).slice('sha256:'.length, 24)}`;
            if (
                !normalized(action.targetPath) ||
                action.sourceRevision !== receipt.sourceRevision ||
                action.actionKey !== expectedKey ||
                action.fingerprint !== actionFingerprint(action)
            )
                corrupt('action identity is inconsistent');
            if (action.route === 'direct') {
                const plan = action.plan;
                if (!plan) corrupt('direct action has no sealed plan');
                else {
                    const { editDigest, ...frozen } = plan;
                    if (
                        !normalized(plan.owner.path) ||
                        plan.sourceRevision !== receipt.sourceRevision ||
                        plan.beforeHash !== action.targetHash ||
                        plan.afterHash !== hash(plan.content) ||
                        editDigest !== hash(canonical(frozen))
                    )
                        corrupt('sealed edit identity is inconsistent');
                }
            } else if (action.plan || action.result) corrupt('task action contains a direct effect');
            if (
                ['approved', 'applied', 'tasked', 'linked'].includes(action.disposition) &&
                action.approval !== 'approved'
            )
                corrupt('effect state has no approval');
            if (['rejected', 'deferred'].includes(action.disposition) && action.approval !== action.disposition)
                corrupt('decision state is inconsistent');
            if (action.disposition === 'proposed' && action.approval) corrupt('proposed action already has a decision');
            if (action.disposition === 'stale' && !action.staleReason) corrupt('stale action lacks a reason');
            if (['tasked', 'linked'].includes(action.disposition) && (!action.taskWbs || action.route !== 'task'))
                corrupt('task outcome has no canonical task');
            if (action.result) {
                const plan = action.plan;
                if (
                    !plan ||
                    action.result.beforeHash !== plan.beforeHash ||
                    action.result.sourceRevision !== receipt.sourceRevision ||
                    action.result.planDigest !== plan.editDigest
                )
                    corrupt('native result has a different edit identity');
                else {
                    const expected = expectedChecks(plan);
                    if (
                        action.result.checks.length > expected.length ||
                        action.result.checks.some(
                            (check, index) =>
                                canonical({ command: check.command, args: check.args }) !== canonical(expected[index]),
                        )
                    )
                        corrupt('native check identity differs from approval');
                    if (
                        action.result.status === 'passed' &&
                        (action.result.afterHash !== plan.afterHash ||
                            action.result.checks.length !== expected.length ||
                            action.result.checks.some((check) => check.exitCode !== 0) ||
                            action.disposition !== 'applied')
                    )
                        corrupt('applied result lacks successful exact-edit checks');
                }
            }
            if (action.disposition === 'applied' && action.result?.status !== 'passed')
                corrupt('applied action lacks a native passing result');
        }
    }

    private async verifiedFailingRunIds(
        workdir: string,
        source: string,
        report: string,
        evidenceRef: string,
    ): Promise<string[]> {
        if (source !== 'history-anatomy') return [];
        const provenance = parseProvenance(report);
        if (!provenance?.validatedAt || !provenance.runId || !/^[A-Za-z0-9_-]+$/.test(provenance.runId)) return [];
        const artifactPath = `.spur/run/${provenance.runId}-history-anatomy-current.json`;
        const prefix = `${artifactPath}#failureClusters/`;
        if (!evidenceRef.startsWith(prefix)) return [];
        try {
            await digestTarget(this.fs, workdir, artifactPath);
            const artifact = JSON.parse(await this.fs.readFile(absolutePath(workdir, artifactPath)));
            if (semanticArtifactDigest(artifact) !== provenance.artifactDigest) return [];
            const parsed = z
                .object({
                    failureClusters: z.array(z.object({ key: textSchema, failingRunIds: z.array(textSchema).max(3) })),
                })
                .safeParse(artifact);
            if (!parsed.success) return [];
            const cluster = parsed.data.failureClusters.find((item) => item.key === evidenceRef.slice(prefix.length));
            return [...new Set(cluster?.failingRunIds ?? [])];
        } catch {
            return [];
        }
    }

    private async readSidecar(
        workdir: string,
        sidecarPath: string | undefined,
        source: string,
        report: string,
    ): Promise<{ items: Array<z.infer<typeof reviewProposalSchema>>; gap?: ImprovementReviewIngestionGap }> {
        const resolvedSidecarPath = sidecarPath?.trim() || this.sidecarPathFromReport(source, report);
        if (resolvedSidecarPath === undefined) {
            return {
                items: [],
                gap: {
                    kind: 'absent',
                    message: 'proposal sidecar was not supplied or discoverable; report findings remain visible',
                },
            };
        }
        const absolute = absolutePath(workdir, resolvedSidecarPath);
        if (!(await this.fs.exists(absolute))) {
            return {
                items: [],
                gap: {
                    kind: 'absent',
                    message: `proposal sidecar is absent: ${resolvedSidecarPath}; report findings remain visible`,
                },
            };
        }
        await digestTarget(this.fs, workdir, resolvedSidecarPath);
        let parsed: unknown;
        try {
            parsed = JSON.parse(await this.fs.readFile(absolute)) as unknown;
        } catch {
            return {
                items: [],
                gap: {
                    kind: 'malformed',
                    message: `proposal sidecar is not valid JSON: ${resolvedSidecarPath}; report findings remain visible`,
                },
            };
        }
        let rows: unknown[];
        try {
            rows = asActionArray(parsed);
        } catch (error) {
            return {
                items: [],
                gap: { kind: 'malformed', message: `${String(error)}; report findings remain visible` },
            };
        }
        const items: Array<z.infer<typeof reviewProposalSchema>> = [];
        for (const [index, row] of rows.entries()) {
            const result = reviewProposalSchema.safeParse(row);
            if (!result.success || result.data.source !== source) {
                return {
                    items: [],
                    gap: {
                        kind: 'malformed',
                        message: `proposal sidecar item ${index} failed evolutionProposalInputSchema or source matching; report findings remain visible`,
                    },
                };
            }
            items.push(result.data);
        }
        return { items };
    }

    /**
     * History-anatomy publishes its run id in report frontmatter and leaves the typed sidecar in
     * `.spur/run/<runId>-anatomy-proposals.json`. Discovery keeps the generic coordinator useful
     * for scheduled reports while an explicit sidecar path remains available for other sources.
     */
    private sidecarPathFromReport(source: string, report: string): string | undefined {
        if (source !== 'history-anatomy') return undefined;
        const runId = /^runId:\s*["']?([^"'\s]+)["']?\s*$/mu.exec(report)?.[1];
        return runId === undefined ? undefined : join('.spur', 'run', `${runId}-anatomy-proposals.json`);
    }
}
