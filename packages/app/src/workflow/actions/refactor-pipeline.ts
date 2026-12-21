import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import {
    advanceRefactorCursor,
    applyRefactorFinding,
    checkRefactorFinding,
    confirmRefactorObjectiveBatch,
    confirmRefactorObjectiveScope,
    deferRefactorFinding,
    type RefactorHostDeps,
    type RefactorOpResult,
    recordRefactorFindingApproval,
    recordRefactorOutcome,
    reportRefactorRun,
    resolveRefactorRun,
    rollbackRefactorFinding,
    runRefactorBaseline,
    sealRefactorFinding,
    selectRefactorFinding,
    validateRefactorRun,
} from '../../services/refactor-run';

const KIND = 'refactor-pipeline';

const OPERATIONS = [
    'resolve',
    'baseline',
    'validate',
    'confirm-scope',
    'confirm-batch',
    'select',
    'seal',
    'approve',
    'defer',
    'apply',
    'check',
    'rollback',
    'record',
    'next',
    'report',
] as const;
type RefactorOperation = (typeof OPERATIONS)[number];

function isOperation(value: string): value is RefactorOperation {
    return (OPERATIONS as readonly string[]).includes(value);
}

/**
 * Workflow transport for the host-owned guarded refactor operations (D97 task 1652).
 *
 * Each operation is a host half of the refactor-pipeline workflow definition: the YAML decides the
 * state graph and operator pauses; this runner reads the run vars and invokes the deterministic
 * service that owns plan sealing, exact apply, independent trusted checks, verified rollback,
 * interruption readback and artifact/ledger persistence. It performs no source write by itself.
 */
export class RefactorPipelineActionRunner implements ActionRunner {
    declare readonly kind: typeof KIND;

    constructor(private readonly deps: RefactorHostDeps = {}) {
        this.kind = KIND;
    }

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const operationRaw = typeof options.operation === 'string' ? options.operation : '';
        if (!isOperation(operationRaw)) {
            return { ok: false, error: `refactor-pipeline: unknown operation ${JSON.stringify(operationRaw)}` };
        }
        const workdir = context.workdir ?? process.cwd();
        const runId = context.runId;
        const vars = (context.vars ?? {}) as Record<string, string>;
        const deps = this.deps;
        let result: RefactorOpResult;
        try {
            switch (operationRaw) {
                case 'resolve':
                    result = await resolveRefactorRun(
                        {
                            workdir,
                            runId,
                            scope: vars.scope ?? '',
                            focus: vars.focus ?? '',
                            description: vars.description ?? '',
                            fixPolicy: vars.fixPolicy ?? 'none',
                            mode: vars.mode ?? '',
                            executor: vars.executor ?? '',
                            auto: vars.auto ?? 'false',
                            checkCommand: vars.checkCommand ?? '',
                        },
                        deps,
                    );
                    break;
                case 'baseline':
                    result = await runRefactorBaseline(workdir, runId, vars, deps);
                    break;
                case 'validate':
                    result = await validateRefactorRun(workdir, runId, deps);
                    break;
                case 'confirm-scope':
                    result = await confirmRefactorObjectiveScope(workdir, runId, vars);
                    break;
                case 'confirm-batch':
                    result = await confirmRefactorObjectiveBatch(workdir, runId, vars);
                    break;
                case 'select':
                    result = await selectRefactorFinding(workdir, runId, deps);
                    break;
                case 'seal':
                    result = await sealRefactorFinding(workdir, runId, deps);
                    break;
                case 'approve':
                    result = await recordRefactorFindingApproval(workdir, runId, vars);
                    break;
                case 'defer':
                    result = await deferRefactorFinding(workdir, runId, vars);
                    break;
                case 'apply':
                    result = await applyRefactorFinding(workdir, runId, vars, deps);
                    break;
                case 'check':
                    result = await checkRefactorFinding(workdir, runId, vars, deps);
                    break;
                case 'rollback':
                    result = await rollbackRefactorFinding(workdir, runId, vars, deps);
                    break;
                case 'record':
                    result = await recordRefactorOutcome(workdir, runId, vars);
                    break;
                case 'next':
                    result = await advanceRefactorCursor(workdir, runId);
                    break;
                case 'report':
                    result = await reportRefactorRun(workdir, runId, deps);
                    break;
            }
        } catch (error) {
            return {
                ok: false,
                error: `refactor-pipeline ${operationRaw}: ${error instanceof Error ? error.message : String(error)}`,
            };
        }
        return {
            ok: true,
            data: {
                operation: operationRaw,
                route: result.route,
                ...(result.errors !== undefined && result.errors.length > 0
                    ? { errors: result.errors.map((error) => error.code) }
                    : {}),
            },
            setVars: result.vars,
        };
    }
}
