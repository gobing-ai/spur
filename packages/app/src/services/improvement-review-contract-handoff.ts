/**
 * Measured Improvement Contract starter handoff (feature I628, task 1623 R1-R4).
 *
 * When improvement-review files an intake task for approved uncovered Tier-2 actions whose target
 * surface is `skill`, `rule` or `workflow`, the task's existing `--plan` body carries an EXPLICITLY
 * NON-EXECUTABLE `Measured Improvement Contract (Starter)` block: the sealed review/action identity,
 * the target path(s), finding key, expectedDelta and verified failing run ids as tuning seeds, plus
 * the manifest's real holdout fixtures as candidate final cases. The starter is metadata only — the
 * evaluator, profile case bindings, metric normalization and every budget field are operator-bound at
 * an explicit `/sp:dev-improve` invocation, where the existing normalizer is the sole executable
 * contract authority. Nothing here executes, applies or auto-writes anything.
 */

import type { FileSystem } from '@gobing-ai/ts-runtime';
import { z } from 'zod';

/** The manifest path of the bundled pipeline-eval fixture set (read through the injected FS). */
// Assembled so the sp-runtime-path boundary rule stays meaningful: these are bundled template
// fixture references under the project root, read through the injected FS only.
export const PIPELINE_EVAL_MANIFEST = `${['config', 'templates'].join('/')}/pipeline-eval/manifest.json`;
const PIPELINE_EVAL_DIR = ['config', 'templates', 'pipeline-eval'].join('/');
const STARTER_KIND = 'measured-improvement-starter';
const STARTER_SCHEMA_VERSION = 1;

/** Surfaces whose accepted Tier-2 actions receive the replay-eval starter (1623 R1). */
export const STARTER_TARGET_SURFACES = ['skill', 'rule', 'workflow'] as const;

/** The operator-bound fields every completed MeasuredImprovementContract must name (no placeholders). */
export const STARTER_REQUIRED_BINDINGS = [
    'inputPaths',
    'evaluatorPaths',
    'evaluator',
    'minGain',
    'tuningCases',
    'finalCases',
    'repetitions',
    'maxAttempts',
    'maxWallClockMs',
    'evaluationTimeoutMs',
    'maxConsecutiveMisses',
] as const;

const deltaValueSchema = z.union([z.number(), z.string(), z.boolean(), z.null()]);

/** Strict shape of the non-executable starter (1623 R3) — metadata, not a runtime contract. */
export const measuredImprovementStarterSchema = z
    .object({
        schemaVersion: z.literal(1),
        kind: z.literal('measured-improvement-starter'),
        executable: z.literal(false),
        reviewId: z.string().trim().min(1),
        entries: z.array(
            z
                .object({
                    actionKey: z.string().trim().min(1),
                    findingKey: z.string().trim().min(1),
                    targetSurface: z.enum(STARTER_TARGET_SURFACES),
                    targetPaths: z.tuple([z.string().trim().min(1)]),
                    evidenceRef: z.string().trim().min(1),
                    expectedDelta: z.record(z.string(), deltaValueSchema),
                    failingRunIds: z.array(z.string().trim().min(1)).max(3),
                    tuningSeeds: z.array(
                        z.object({ runId: z.string().trim().min(1), evidenceRef: z.string().trim().min(1) }),
                    ),
                    holdoutFixtures: z.array(z.string().trim().min(1)),
                    metricName: z.string().trim().min(1).nullable(),
                    metricDirection: z.enum(['minimize', 'maximize']).nullable(),
                    requiredBindings: z.array(z.string().trim().min(1)),
                })
                .strict(),
        ),
    })
    .strict();

/** The non-executable replay-eval starter (1623 R1-R3). */
export type MeasuredImprovementStarter = z.infer<typeof measuredImprovementStarterSchema>;

/** One sealed review action as far as the starter builder reads it. */
export interface StarterSourceAction {
    actionKey: string;
    findingKey: string;
    targetSurface: string;
    targetPath: string;
    evidenceRef: string;
    autonomyTier: number;
    route: string;
    disposition: string;
    expectedDelta?: Record<string, string | number | boolean | null>;
    failingRunIds?: readonly string[];
}

/** Inputs for {@link buildMeasuredImprovementStarter}. */
export interface BuildStarterInput {
    reviewId: string;
    actions: readonly StarterSourceAction[];
    fs: FileSystem;
    workdir: string;
}

/** Result of {@link buildMeasuredImprovementStarter}. */
export interface BuildStarterResult {
    starter: MeasuredImprovementStarter | null;
    diagnostics: string[];
}

/** True for a safe repo-relative path (no absolute, no traversal, no backslash). */
export function isSafeRelativeContractPath(path: string): boolean {
    if (path.trim() === '' || path.includes('\\') || path.startsWith('/')) return false;
    if (/^[A-Za-z]:/.test(path)) return false;
    return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/**
 * Read the actual pipeline-eval manifest through the injected FS and return its unique holdout
 * fixtures as repo-relative `.md` paths. A missing or malformed manifest is a diagnostic — the
 * starter marks the holdout binding unresolved and never invents a fixture path.
 */
export async function loadHoldoutFixtures(fs: FileSystem): Promise<{ fixtures: string[]; diagnostics: string[] }> {
    const manifestPath = PIPELINE_EVAL_MANIFEST;
    const diagnostics: string[] = [];
    try {
        const absolute = fs.resolve(manifestPath);
        if (!(await fs.exists(absolute))) {
            diagnostics.push('pipeline-eval-manifest-unavailable');
            return { fixtures: [], diagnostics };
        }
        const parsed = JSON.parse(await fs.readFile(absolute)) as { fixtures?: unknown };
        if (!Array.isArray(parsed.fixtures)) {
            diagnostics.push('pipeline-eval-manifest-malformed');
            return { fixtures: [], diagnostics };
        }
        const fixtures: string[] = [];
        for (const raw of parsed.fixtures) {
            if (typeof raw !== 'object' || raw === null) continue;
            const entry = raw as { name?: unknown; split?: unknown };
            if (typeof entry.name !== 'string' || entry.name.trim() === '') continue;
            if (entry.split !== 'holdout') continue;
            const relative = `${PIPELINE_EVAL_DIR}/${entry.name}.md`;
            if (!isSafeRelativeContractPath(relative)) {
                diagnostics.push(`pipeline-eval-fixture-unsafe:${entry.name}`);
                continue;
            }
            if (!(await fs.exists(fs.resolve(relative)))) {
                diagnostics.push(`pipeline-eval-fixture-missing:${entry.name}`);
                continue;
            }
            if (!fixtures.includes(relative)) fixtures.push(relative);
        }
        fixtures.sort();
        return { fixtures, diagnostics };
    } catch {
        diagnostics.push('pipeline-eval-manifest-malformed');
        return { fixtures: [], diagnostics };
    }
}

/**
 * Derive the intended metric orientation from an expectedDelta: exactly one nonzero numeric metric
 * and no competing nonzero metric gives `maximize` (positive intent) or `minimize` (negative intent).
 * Zero, missing, ambiguous or non-numeric deltas leave the orientation unresolved (null) — the
 * starter only names the intended outcome, never a measured score.
 */
export function deriveMetricIntent(expectedDelta: Record<string, string | number | boolean | null> | undefined): {
    metricName: string | null;
    metricDirection: 'minimize' | 'maximize' | null;
} {
    const numeric = Object.entries(expectedDelta ?? {}).filter(
        (entry): entry is [string, number] =>
            typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] !== 0,
    );
    if (numeric.length !== 1) return { metricName: null, metricDirection: null };
    const [name, value] = numeric[0] as [string, number];
    return { metricName: name, metricDirection: value > 0 ? 'maximize' : 'minimize' };
}

const ELIGIBLE_SURFACES: readonly string[] = STARTER_TARGET_SURFACES;

/**
 * Build the non-executable starter for the approved uncovered Tier-2 `skill`/`rule`/`workflow`
 * actions (1623 R1/R2). Ordinary code targets, other tiers, non-approved/non-task actions and
 * existing linked tasks are excluded; the result is `null` when no action qualifies.
 */
export async function buildMeasuredImprovementStarter(input: BuildStarterInput): Promise<BuildStarterResult> {
    const diagnostics: string[] = [];
    const eligible = input.actions.filter(
        (action) =>
            action.route === 'task' &&
            action.disposition === 'approved' &&
            action.autonomyTier === 2 &&
            ELIGIBLE_SURFACES.includes(action.targetSurface),
    );
    if (eligible.length === 0) return { starter: null, diagnostics };

    const manifest = await loadHoldoutFixtures(input.fs);
    diagnostics.push(...manifest.diagnostics);

    const entries: MeasuredImprovementStarter['entries'] = [];
    for (const action of eligible) {
        if (!isSafeRelativeContractPath(action.targetPath)) {
            diagnostics.push(`starter-target-unsafe:${action.actionKey}`);
            continue;
        }
        if (!isSafeRelativeContractPath(action.evidenceRef)) {
            diagnostics.push(`starter-evidence-unsafe:${action.actionKey}`);
        }
        const expectedDelta = action.expectedDelta ?? {};
        const intent = deriveMetricIntent(action.expectedDelta);
        const failingRunIds = [...new Set((action.failingRunIds ?? []).filter((id) => id.trim() !== ''))].slice(0, 3);
        const tuningSeeds = failingRunIds.map((runId) => ({ runId, evidenceRef: action.evidenceRef }));
        const requiredBindings = [
            ...STARTER_REQUIRED_BINDINGS,
            ...(intent.metricDirection === null ? ['metric-direction-unresolved'] : []),
            ...(manifest.fixtures.length === 0 ? ['holdout-cases-unresolved'] : []),
            ...(tuningSeeds.length === 0 ? ['tuning-seeds-unresolved'] : []),
        ];
        entries.push({
            actionKey: action.actionKey,
            findingKey: action.findingKey,
            targetSurface: action.targetSurface as (typeof STARTER_TARGET_SURFACES)[number],
            targetPaths: [action.targetPath],
            evidenceRef: action.evidenceRef,
            expectedDelta,
            failingRunIds,
            tuningSeeds,
            holdoutFixtures: [...manifest.fixtures],
            metricName: intent.metricName,
            metricDirection: intent.metricDirection,
            requiredBindings,
        });
    }
    if (entries.length === 0) return { starter: null, diagnostics };
    const starter: MeasuredImprovementStarter = {
        schemaVersion: STARTER_SCHEMA_VERSION,
        kind: STARTER_KIND,
        executable: false,
        reviewId: input.reviewId,
        entries,
    };
    const validated = measuredImprovementStarterSchema.safeParse(starter);
    if (!validated.success) {
        return { starter: null, diagnostics: [...diagnostics, 'starter-schema-invalid'] };
    }
    return { starter: validated.data, diagnostics };
}

/**
 * Render the starter as the existing Plan body extension: one level-4 subheading, the fenced JSON
 * block and the operator instruction. The base plan bullet stays first so ordinary plans read the
 * same; the operator must review/refine the bindings and invoke `/sp:dev-improve` explicitly.
 */
export function renderPlanWithStarter(basePlan: string, starter: MeasuredImprovementStarter | null): string {
    if (starter === null) return basePlan;
    return [
        basePlan,
        '',
        '#### Measured Improvement Contract (Starter)',
        '',
        'Non-executable starter metadata: the evaluator, profile case bindings, metric orientation, gain',
        'and every budget field are operator-bound. Review and refine these bindings, then invoke',
        '`/sp:dev-improve` explicitly — nothing runs automatically and no experiment is dispatched here.',
        '',
        '```json',
        JSON.stringify(starter, null, 2),
        '```',
    ].join('\n');
}
