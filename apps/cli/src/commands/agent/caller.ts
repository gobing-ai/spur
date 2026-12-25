import type { Command } from '@commander-js/extra-typings';
import {
    CALLER_SCOPE_VALUES,
    CallerRegistryError,
    callerRegistryPath,
    issueCaller,
    revokeCaller,
    rotateCaller,
} from '@gobing-ai/spur-app';
import type { CliContext } from '../../context';
import { SHARED_OPTIONS } from '../shared-options';

/**
 * `spur agent caller-issue | caller-rotate | caller-revoke` (task 1656 R2).
 *
 * Machine-local caller credentials: the raw opaque token is printed once to stdout and only its
 * SHA-256 digest is persisted in `~/.config/spur/callers.json` (0600). No token is ever accepted
 * as a command-line argument, and nothing here echoes an existing token.
 */

function fail(context: CliContext, message: string, code: number): number {
    context.output.error(`agent caller: ${message}`);
    return code;
}

/** Register the caller credential verbs under the existing `agent` noun. */
export function registerAgentCallerCommand(agent: Command, context: CliContext): void {
    agent
        .command('caller-issue')
        .summary('issue one machine-local caller credential (token shown once)')
        .argument('<callerId>', 'caller identity (lowercase alphanumeric with . _ -)')
        .option(
            '--scope <scope>',
            `scope to grant (repeatable): ${CALLER_SCOPE_VALUES.join(', ')}`,
            (value: string, previous: string[] = []) => [...previous, value],
        )
        .option('--project <id>', 'project selector to limit the caller to (with --member: the worker member binding)')
        .option('--member <id>', 'member instance id the caller is bound to (requires --project)')
        .option('--expires-in <days>', 'positive integer days until expiry (default 90)')
        .option(...SHARED_OPTIONS.json)
        .action(async (callerId, options) => {
            const scopes = toArray(options.scope);
            if (scopes.length === 0) {
                context.setExitCode(
                    fail(context, `--scope is required (repeatable): ${CALLER_SCOPE_VALUES.join(', ')}`, 2),
                );
                return;
            }
            const expiresIn = parseExpiresIn(options.expiresIn);
            if (expiresIn === 'invalid') {
                context.setExitCode(fail(context, '--expires-in must be a positive integer number of days', 2));
                return;
            }
            const binding = bindingFrom(options.project, options.member);
            if (binding.kind === 'invalid') {
                context.setExitCode(fail(context, binding.message, 2));
                return;
            }
            try {
                const issued = issueCaller({
                    callerId,
                    scopes,
                    ...(binding.kind === 'member' ? { boundMember: binding.boundMember } : {}),
                    ...(binding.kind === 'projects' ? { projects: binding.projects } : {}),
                    ...(expiresIn === undefined
                        ? {}
                        : { expiresAt: new Date(Date.now() + expiresIn * 86_400_000).toISOString() }),
                });
                writeIssued(
                    context,
                    'issued',
                    issued.record.callerId,
                    issued.record.scopes,
                    issued.token,
                    options.json,
                    issued.record.boundMember,
                    issued.record.projects,
                    issued.record.expiresAt,
                );
            } catch (error) {
                context.setExitCode(fail(context, messageOf(error), error instanceof CallerRegistryError ? 1 : 1));
            }
        });

    agent
        .command('caller-rotate')
        .summary('atomically replace one caller credential token (new token shown once)')
        .argument('<callerId>', 'existing caller identity')
        .option(...SHARED_OPTIONS.json)
        .action(async (callerId, options) => {
            try {
                const rotated = rotateCaller(callerId);
                writeIssued(
                    context,
                    'rotated',
                    rotated.record.callerId,
                    rotated.record.scopes,
                    rotated.token,
                    options.json,
                    rotated.record.boundMember,
                    rotated.record.projects,
                    rotated.record.expiresAt,
                );
            } catch (error) {
                context.setExitCode(fail(context, messageOf(error), 1));
            }
        });

    agent
        .command('caller-revoke')
        .summary('revoke one caller credential (effective on the next request)')
        .argument('<callerId>', 'existing caller identity')
        .option(...SHARED_OPTIONS.json)
        .action(async (callerId, options) => {
            try {
                const revoked = revokeCaller(callerId);
                if (options.json) {
                    context.output.write(
                        `${JSON.stringify({ ok: true, callerId: revoked.callerId, revoked: true })}\n`,
                    );
                } else {
                    context.output.write(`revoked caller ${revoked.callerId} (effective on the next request)\n`);
                }
            } catch (error) {
                context.setExitCode(fail(context, messageOf(error), 1));
            }
        });
}

function toArray(value: string | string[] | undefined): string[] {
    if (value === undefined) return [];
    return Array.isArray(value) ? value : [value];
}

function parseExpiresIn(value: string | undefined): number | 'invalid' | undefined {
    if (value === undefined) return undefined;
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return 'invalid';
    const days = Number(trimmed);
    // A day count past the Date range has no ISO form, so refuse it here instead of throwing.
    if (days <= 0 || Number.isNaN(new Date(Date.now() + days * 86_400_000).getTime())) return 'invalid';
    return days;
}

type CallerBinding =
    | { kind: 'none' }
    | { kind: 'member'; boundMember: { project: string; member: string } }
    | { kind: 'projects'; projects: string[] }
    | { kind: 'invalid'; message: string };

/** `--project` alone limits the caller to that project; with `--member` it keeps the exact worker binding. */
function bindingFrom(project: string | undefined, member: string | undefined): CallerBinding {
    if (project === undefined && member === undefined) return { kind: 'none' };
    const trimmedProject = project?.trim() ?? '';
    const trimmedMember = member?.trim() ?? '';
    if (project === undefined) return { kind: 'invalid', message: '--member requires --project' };
    if (trimmedProject === '') return { kind: 'invalid', message: '--project must not be blank' };
    if (member === undefined) return { kind: 'projects', projects: [trimmedProject] };
    if (trimmedMember === '') return { kind: 'invalid', message: '--member must not be blank' };
    return { kind: 'member', boundMember: { project: trimmedProject, member: trimmedMember } };
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function writeIssued(
    context: CliContext,
    verb: 'issued' | 'rotated',
    callerId: string,
    scopes: readonly string[],
    token: string,
    json: boolean | undefined,
    boundMember: { project: string; member: string } | undefined,
    projects: readonly string[] | undefined,
    expiresAt: string | undefined,
): void {
    if (json === true) {
        // The issued token is returned exactly once; nothing persists or logs it.
        context.output.write(
            `${JSON.stringify({
                ok: true,
                callerId,
                scopes,
                ...(boundMember === undefined ? {} : { boundMember }),
                ...(projects === undefined ? {} : { projects }),
                ...(expiresAt === undefined ? {} : { expiresAt }),
                token,
            })}\n`,
        );
        return;
    }
    context.output.write(
        `${verb} caller ${callerId}\nscopes: ${scopes.join(', ')}\n` +
            (boundMember === undefined ? '' : `bound: project=${boundMember.project} member=${boundMember.member}\n`) +
            (projects === undefined ? '' : `projects: ${projects.join(', ')}\n`) +
            (expiresAt === undefined ? '' : `expiresAt: ${expiresAt}\n`) +
            `token: ${token}\n` +
            `registry: ${callerRegistryPath()}\n` +
            `The token is shown once and stored only as a SHA-256 digest — save it now.\n`,
    );
}
