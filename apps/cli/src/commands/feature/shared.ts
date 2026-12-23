import {
    createFeatureReceiptRunPort,
    FEATURE_LIFECYCLE_PROFILE,
    type FeatureReceiptRunPort,
    FeatureService,
    type FeatureTransitionSource,
    GuardDeniedError,
    PlanningWriteService,
    resolveOperationContext,
    resolvePlanningFolders,
    transitionFeatureOperation,
    type WriteResult,
} from '@gobing-ai/spur-app';
import { getEnvVars } from '@gobing-ai/spur-config';
import type { CliContext } from '../../context';
import { writeJsonError } from '../../output';
import { makePlanningEmitter } from '../../planning-emitter';
import { makeLifecycleAdapter } from '../../workflow/make-lifecycle-adapter';

/**
 * Read-only run-store ports for receipt validation (0915): the recording run's
 * terminal status, its persisted definition digest (resume digest wins) and
 * artifact registration. The project DB opens lazily; a missing row or absent
 * registration surfaces as a fail-closed `run` rejection at the completion
 * boundary. Shared with the server's guarded `feature.transition`
 * ({@link createFeatureReceiptRunPort}) so both surfaces validate identically.
 */
export async function makeReceiptRunPort(context: CliContext): Promise<FeatureReceiptRunPort> {
    return createFeatureReceiptRunPort(await context.getDb(), context.fs);
}

/** Report a failed feature command; a guard refusal keeps the code REST and MCP report. */
export function writeFeatureError(
    context: CliContext,
    options: { json?: boolean | undefined; jsonEnvelope?: boolean | undefined },
    err: unknown,
): void {
    writeJsonError(
        context.output,
        options,
        String(err),
        ...(err instanceof GuardDeniedError ? (['GUARD_DENIED'] as const) : []),
    );
    context.setExitCode(1);
}

/** A feature service plus the one guarded way to change a feature's status from the CLI. */
export interface FeatureOps {
    service: FeatureService;
    transition: (id: string, to: string, source?: FeatureTransitionSource) => Promise<WriteResult>;
}

/** Build a FeatureService over the configured feature/task folders; `folderOverride` replaces the features dir. */
export async function makeService(context: CliContext, folderOverride?: string): Promise<FeatureService> {
    return (await makeFeatureOps(context, folderOverride)).service;
}

/**
 * Build the feature service and its `feature.transition` call (G86 1691). Sync hops use the same
 * call. A transition started inside another operation records that operation as its parent.
 */
export async function makeFeatureOps(context: CliContext, folderOverride?: string): Promise<FeatureOps> {
    // Derive feature/task folders from `.spur/config.yaml` (phase folders) — never hardcode.
    const resolved = await resolvePlanningFolders(context.fs);
    const featuresDir = folderOverride ?? context.fs.resolve(resolved.featuresDir);
    const tasksDir = context.fs.resolve(resolved.tasksDir);
    const lifecycle = makeLifecycleAdapter(context, FEATURE_LIFECYCLE_PROFILE);
    const writeService = new PlanningWriteService({
        fs: context.fs,
        ...(lifecycle ? { lifecycle } : {}),
        emitter: makePlanningEmitter(context),
    });
    const transition: FeatureOps['transition'] = (id, to, source) =>
        transitionFeatureOperation(
            { id, to },
            resolveOperationContext({
                origin: 'cli',
                caller: 'cli',
                inherited: getEnvVars().SPUR_OPERATION,
                warn: (message) => context.output.error(`warning: ${message}`),
                ...source,
                op: 'feature.transition',
                target: id,
            }),
            { features: service, enforcer: { kind: 'lifecycle', available: lifecycle !== undefined } },
        );
    // Pass foldersConfig so move/refresh scan every phase folder (tasks, tasks2, tasks3, …)
    // when rewriting task feature_id edges — not only the active tasksDir.
    const service = new FeatureService({
        fs: context.fs,
        writeService,
        featuresDir,
        tasksDir,
        foldersConfig: resolved.foldersConfig,
        runDir: context.fs.resolve('.spur/run'),
        transitionHook: transition,
    });
    return { service, transition };
}
