/**
 * Workflow action runner for `fixall.gate` (D68 task 1643): one standalone validation-gate attempt
 * through the non-task seam (`services/standalone-gate`). Every artifact path is confined beneath
 * `.spur/run/` before any write or command dispatch, mirroring `command.gate` (0785 R2).
 */
import type { ActionResult, ActionRunContext, ActionRunner } from '@gobing-ai/ts-dual-workflow-engine';
import {
    createNodeFileSystem,
    type FileSystem,
    NodeProcessExecutor,
    type ProcessExecutor,
} from '@gobing-ai/ts-runtime';
import { runStandaloneGate } from '../../services/standalone-gate';
import { childProcessEnv } from './child-env';
import { resolveRunArtifactPath } from './run-path';

const KIND = 'fixall.gate';

function stringOption(options: Record<string, unknown>, key: string): string | null {
    const value = options[key];
    return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** Coerce a positive integer timeout (numeric strings arrive from `${vars.*}` templates). */
function positiveInt(value: unknown): number | null {
    if (value === undefined || value === null || value === '') return null;
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return Math.trunc(parsed);
}

/** Validate workflow options and confine artifacts before running the standalone gate. */
export class StandaloneGateActionRunner implements ActionRunner {
    readonly kind = KIND;

    constructor(
        private readonly processExecutor: ProcessExecutor = new NodeProcessExecutor(),
        private readonly fileSystem: FileSystem = createNodeFileSystem(),
    ) {}

    async execute(options: Record<string, unknown>, context: ActionRunContext): Promise<ActionResult> {
        const command = stringOption(options, 'command');
        if (command === null) return { ok: false, error: 'fixall.gate: option "command" must be a non-empty string' };
        const runId = stringOption(options, 'runId');
        if (runId === null) return { ok: false, error: 'fixall.gate: option "runId" must be a non-empty string' };
        const attempt = positiveInt(options.attempt);
        if (attempt === null) return { ok: false, error: 'fixall.gate: option "attempt" must be a positive integer' };
        const timeoutMs = positiveInt(options.timeoutMs);
        if (timeoutMs === null)
            return { ok: false, error: 'fixall.gate: option "timeoutMs" must be a positive number' };

        const workdir = context.workdir ?? process.cwd();
        const confined = async (key: string, required: boolean): Promise<string | null> => {
            const raw = options[key];
            if (raw === undefined || raw === null || raw === '') {
                if (required)
                    throw new Error(`fixall.gate: option "${key}" must be a non-empty string under .spur/run/`);
                return null;
            }
            if (typeof raw !== 'string')
                throw new Error(`fixall.gate: option "${key}" must be a string under .spur/run/`);
            try {
                return await resolveRunArtifactPath(this.fileSystem, workdir, raw);
            } catch (error) {
                throw new Error(`${key} ${(error as Error).message}`);
            }
        };

        let paths: {
            statusFile: string | null;
            logFile: string | null;
            findingsFile: string | null;
            exitFile: string | null;
            routeFile: string | null;
            latestRouteFile: string | null;
            progressFile: string | null;
            preexistingFile: string | null;
            requireFiles: string[];
        };
        try {
            const requireRaw = options.requireFiles;
            if (requireRaw !== undefined && !Array.isArray(requireRaw)) {
                throw new Error('fixall.gate: option "requireFiles" must be a string array');
            }
            const requireFiles: string[] = [];
            for (const entry of (requireRaw as unknown[] | undefined) ?? []) {
                if (typeof entry !== 'string' || entry.trim() === '') {
                    throw new Error('fixall.gate: requireFiles entries must be non-empty strings');
                }
                try {
                    requireFiles.push(await resolveRunArtifactPath(this.fileSystem, workdir, entry));
                } catch (error) {
                    throw new Error(`requireFiles ${(error as Error).message}`);
                }
            }
            paths = {
                statusFile: await confined('statusFile', true),
                logFile: await confined('logFile', true),
                findingsFile: await confined('findingsFile', true),
                exitFile: await confined('exitFile', true),
                routeFile: await confined('routeFile', true),
                latestRouteFile: await confined('latestRouteFile', false),
                progressFile: await confined('progressFile', false),
                preexistingFile: await confined('preexistingFile', false),
                requireFiles,
            };
        } catch (error) {
            return { ok: false, error: (error as Error).message };
        }

        const scope = typeof options.scope === 'string' && options.scope.trim() !== '' ? options.scope : '.';
        try {
            const outcome = await runStandaloneGate({
                cwd: workdir,
                command,
                scope,
                runId,
                attempt,
                timeoutMs,
                processExecutor: this.processExecutor,
                statusFile: paths.statusFile as string,
                logFile: paths.logFile as string,
                findingsFile: paths.findingsFile as string,
                exitFile: paths.exitFile as string,
                routeFile: paths.routeFile as string,
                ...(paths.latestRouteFile !== null ? { latestRouteFile: paths.latestRouteFile } : {}),
                progressFile: paths.progressFile ?? joinRun(workdir, runId),
                ...(paths.preexistingFile !== null ? { preexistingFile: paths.preexistingFile } : {}),
                requireFiles: paths.requireFiles,
                env: childProcessEnv(context.vars),
            });
            return {
                ok: true,
                data: {
                    status: outcome.status,
                    route: outcome.route,
                    exitCode: outcome.exitCode,
                    timedOut: outcome.timedOut,
                    noProgress: outcome.noProgress,
                    ran: outcome.ran,
                    blockedReason: outcome.blockedReason,
                    digest: outcome.digest,
                    findings: outcome.findings,
                    logTail: outcome.logTail,
                    durationMs: outcome.durationMs,
                },
            };
        } catch (error) {
            return { ok: false, error: `fixall.gate failed: ${(error as Error).message}` };
        }
    }
}

function joinRun(workdir: string, runId: string): string {
    return `${workdir}/.spur/run/${runId}-fixall-progress.json`;
}
