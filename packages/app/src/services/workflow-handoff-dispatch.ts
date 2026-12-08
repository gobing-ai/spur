import { MarkdownDocument, ProjectStrategyDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem, type FileSystem } from '@gobing-ai/ts-runtime';
import { resolvePlanningFolders } from '../config/planning-folders';
import type {
    HandoffAcceptanceRequest,
    HandoffAcceptedRequest,
    HandoffConsumerAdmission,
    HandoffDispatchDeps,
    HandoffReadiness,
} from '../workflow/actions/handoff-dispatch';
import { FleetService } from './fleet-service';
import { InboxService } from './inbox-service';
import { PlanningWriteService } from './planning-write-service';
import { normalizeProjectPath } from './project-registry';
import { loadSectionMatrix } from './section-matrix-loader';
import { TaskCheckService } from './task-check';
import { TaskLocator } from './task-locator';
import { taskMetadata } from './task-metadata';
import { TaskService } from './task-service';
import type { WorkflowAppServiceContext } from './workflow-service';

interface WorkflowHandoffRuntime {
    fs: FileSystem;
    tasks: TaskService;
    locator: TaskLocator;
    checker: TaskCheckService;
    tasksDir: string;
    severityOverrides?: Record<string, 'error' | 'warning' | 'off'>;
    fleet: FleetService;
}

/**
 * Production composition for `handoff.dispatch` (1555 R8).
 *
 * The workflow action owns the state machine and bounded observation; this module owns the
 * project services that make its ports real. In particular, tagging goes through TaskService and
 * PlanningWriteService, readiness is checked against the current corpus/dependency graph, and
 * acceptance is an exact Inbox row from the currently authorized orchestrator to a declared member.
 */
export function createWorkflowHandoffDispatchDeps(ctx: WorkflowAppServiceContext): HandoffDispatchDeps {
    const runtimes = new Map<string, Promise<WorkflowHandoffRuntime>>();

    const runtimeFor = (projectPath: string): Promise<WorkflowHandoffRuntime> => {
        const normalized = normalizeProjectPath(projectPath);
        const cached = runtimes.get(normalized);
        if (cached !== undefined) return cached;
        const runtime = createRuntime(normalized);
        runtimes.set(normalized, runtime);
        runtime.catch(() => {
            if (runtimes.get(normalized) === runtime) runtimes.delete(normalized);
        });
        return runtime;
    };

    const admitConsumer = async (
        projectPath: string,
        _taskIds: readonly string[],
    ): Promise<HandoffConsumerAdmission> => {
        const normalized = normalizeProjectPath(projectPath);
        const runtime = await runtimeFor(normalized);
        const declaration = await runtime.fleet.load(normalized);
        if (declaration === null || declaration.enabled !== true) {
            return {
                online: false,
                reason:
                    declaration === null
                        ? 'no enabled fleet declaration — no GTD consumer is authorized'
                        : 'the declared fleet is disabled — no GTD consumer is authorized',
            };
        }
        if (declaration.strategy !== 'gtd') {
            return {
                online: false,
                reason: `declared fleet strategy is ${declaration.strategy} — no GTD consumer is authorized`,
            };
        }
        const binding = await runtime.fleet.resolveOrchestrator(normalized);
        if (binding.state !== 'bound-online' || binding.instanceId === undefined) {
            return {
                online: false,
                reason: binding.reason ?? `declared orchestrator is not online (state=${binding.state})`,
            };
        }
        const strategy = await new ProjectStrategyDao(await ctx.getDb()).get(normalized);
        if (strategy?.strategy !== 'gtd') {
            return {
                online: false,
                reason: `project strategy is ${strategy?.strategy ?? 'unset'} — no GTD consumer is authorized`,
            };
        }
        return { online: true, consumerId: binding.instanceId };
    };

    const readiness = async (projectPath: string, taskIds: readonly string[]): Promise<HandoffReadiness> => {
        const runtime = await runtimeFor(projectPath);
        const ready: string[] = [];
        const reasons: Record<string, string> = {};
        for (const wbs of taskIds) {
            const hit = await runtime.locator.findByWbs(wbs);
            if (hit === null) {
                reasons[wbs] = 'task file is not present in the configured planning folders';
                continue;
            }
            try {
                const doc = MarkdownDocument.parse(await runtime.fs.readFile(hit.filePath), 'task');
                const status = taskMetadata(doc.frontmatterData ?? {}).status;
                if (status !== 'todo') {
                    reasons[wbs] = `task status is ${status}; only todo tasks are handoff-ready`;
                    continue;
                }
                const check = await runtime.checker.check(hit.filePath, wbs, {
                    strict: true,
                    asStatus: 'wip',
                    severityOverrides: runtime.severityOverrides,
                });
                const blocking = await runtime.checker.firstBlockingPrerequisite(runtime.tasksDir, wbs);
                if (!check.pass || blocking !== null) {
                    const findings = check.findings
                        .filter((finding) => finding.severity === 'error')
                        .map((finding) => finding.message);
                    if (blocking !== null && !findings.some((finding) => finding.includes(blocking))) {
                        findings.push(`prerequisite ${blocking} is not done`);
                    }
                    reasons[wbs] = findings.join('; ') || 'task/dependency readiness check did not pass';
                    continue;
                }
                ready.push(wbs);
            } catch (error) {
                reasons[wbs] =
                    `fresh task/dependency readiness failed: ${error instanceof Error ? error.message : String(error)}`;
            }
        }
        return { ready, ...(Object.keys(reasons).length === 0 ? {} : { reasons }) };
    };

    const acceptedRequest = async (request: HandoffAcceptanceRequest): Promise<HandoffAcceptedRequest> => {
        const admission = await admitConsumer(request.projectPath, [request.wbs]);
        if (!admission.online || admission.consumerId === undefined) return { accepted: false };
        const runtime = await runtimeFor(request.projectPath);
        const members = await runtime.fleet.memberAddresses(request.projectPath);
        const recipientIds = new Set(members.filter((member) => member.enabled).map((member) => member.instanceId));
        const rows = await new InboxService({ getDb: () => ctx.getDb() }).messagesByTask(request.wbs);
        const row = rows.find((candidate) => {
            if (
                candidate.kind !== 'request' ||
                candidate.createdAt < request.dispatchStartedAt ||
                candidate.fromId !== admission.consumerId ||
                !recipientIds.has(candidate.toId) ||
                candidate.requestKey === null ||
                !candidate.requestKey.startsWith(request.requestKeyPrefix)
            ) {
                return false;
            }
            // The key is not merely in the task namespace: it must be the canonical positive
            // attempt identity produced by the GTD strategy (`fleet:task:<wbs>:<n>`).
            return /^[1-9][0-9]*$/.test(candidate.requestKey.slice(request.requestKeyPrefix.length));
        });
        return row === undefined
            ? { accepted: false }
            : { accepted: true, requestId: row.id, requestKey: row.requestKey ?? undefined };
    };

    return {
        getDb: () => ctx.getDb(),
        tag: async (wbs, projectPath) => {
            const runtime = await runtimeFor(projectPath);
            await runtime.tasks.updateTags(wbs, ['fleet:auto'], []);
        },
        readiness,
        admitConsumer,
        acceptedRequest,
    };

    async function createRuntime(projectPath: string): Promise<WorkflowHandoffRuntime> {
        const fs = createNodeFileSystem(projectPath);
        const planning = await resolvePlanningFolders(fs);
        const matrix = await loadSectionMatrix(projectPath);
        const locator = new TaskLocator({
            fs,
            tasksDir: fs.resolve(planning.foldersConfig.active_folder),
            foldersConfig: planning.foldersConfig,
        });
        const writeService = new PlanningWriteService({ fs });
        const tasks = new TaskService({
            fs,
            tasksDir: fs.resolve(planning.tasksDir),
            featuresDir: fs.resolve(planning.featuresDir),
            foldersConfig: planning.foldersConfig,
            writeService,
            sectionMatrix: matrix,
        });
        const checker = new TaskCheckService(fs, matrix, locator);
        const fleet = new FleetService({
            cwd: projectPath,
            fs,
            output: { write: () => {}, error: (message) => ctx.warn?.(message) },
            ...(ctx.spurConfig !== undefined ? { spurConfig: ctx.spurConfig } : {}),
            ...(ctx.reloadAgentConfig !== undefined ? { reloadAgentConfig: ctx.reloadAgentConfig } : {}),
            openDb: () => ctx.getDb(),
        });
        return {
            fs,
            tasks,
            locator,
            checker,
            tasksDir: fs.resolve(planning.tasksDir),
            ...(planning.severityOverrides === undefined ? {} : { severityOverrides: planning.severityOverrides }),
            fleet,
        };
    }
}
