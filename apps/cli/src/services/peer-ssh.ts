import { NodeProcessExecutor, type ProcessExecutor, type ProcessResult } from '@gobing-ai/ts-runtime';

/**
 * SSH invite fetch for `spur projects pair --host <h>` without `--code` (G93 1708 R1/R2).
 * SSH runs in the CLI process with the fixed remote `spur projects pair --invite --json`
 * command; the host is validated before spawn and no local secret or option-shaped host is ever
 * passed. OpenSSH host verification and interactive prompts remain untouched.
 */

/** Distinct recoverable SSH invite failure classes. */
export type SshInviteFailureKind = 'ssh' | 'missing-spur' | 'incompatible-spur' | 'stopped-gateway';

/** Result of fetching an invite over SSH: the code or one typed failure with its next step. */
export type SshInviteResult =
    | { ok: true; code: string; scopes?: string[]; expiresAt?: string }
    | { ok: false; kind: SshInviteFailureKind; message: string };

/**
 * Options for {@link fetchInviteOverSsh}; `executor` and `sshCommand` are test seams.
 */
export interface FetchInviteOverSshOptions {
    host: string;
    scopes?: readonly string[];
    /** Test seam; defaults to the argv executor with bounded timeout/output. */
    executor?: Pick<ProcessExecutor, 'run'>;
    sshCommand?: string;
}

const SSH_TIMEOUT_MS = 120_000;
const SSH_MAX_OUTPUT = 64 * 1024;
const SCOPE_TOKEN = /^[a-z0-9:._-]+$/i;

/**
 * Build the fixed remote command; validated scope names are the only variable tokens. A non-interactive
 * SSH shell often skips the profile that adds Bun's global bin, so that directory is the PATH fallback.
 */
export function buildRemoteInviteCommand(scopes?: readonly string[]): string {
    const parts = ['env', 'PATH="$PATH:$HOME/.bun/bin"', 'spur', 'projects', 'pair', '--invite', '--json'];
    for (const scope of scopes ?? []) {
        if (!SCOPE_TOKEN.test(scope)) {
            throw new Error(`invalid peer scope "${scope}" — expected a lowercase scope name`);
        }
        parts.push('--scope', scope);
    }
    return parts.join(' ');
}

function boundedDetail(text: string): string {
    const clean = text
        .split(String.fromCharCode(0))
        .join('')
        .trim()
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '')
        .slice(-3)
        .join(' | ');
    return clean.length > 300 ? `${clean.slice(0, 300)}…` : clean;
}

function codeRecovery(host: string): string {
    return `Or create an invite on ${host} with \`spur projects pair --invite\` and run \`spur projects pair --host ${host} --code <code>\``;
}

function failureMessage(kind: SshInviteFailureKind, host: string, detail: string): string {
    const suffix = detail === '' ? '' : ` (${detail})`;
    switch (kind) {
        case 'stopped-gateway':
            return `The Spur gateway is not running on ${host}${suffix}. Start it there with \`spur self serve --gateway\` and retry \`spur projects pair --host ${host}\`. ${codeRecovery(host)}.`;
        case 'missing-spur':
            return `Spur is missing or not on PATH on ${host}${suffix}. Install Spur on ${host} and retry \`spur projects pair --host ${host}\`. ${codeRecovery(host)}.`;
        case 'incompatible-spur':
            return `The Spur on ${host} does not support \`projects pair --invite\`${suffix}. Upgrade Spur on ${host} and retry \`spur projects pair --host ${host}\`. ${codeRecovery(host)}.`;
        default:
            return `SSH to ${host} failed${suffix}. Check SSH access (for example \`ssh ${host} true\`) and retry \`spur projects pair --host ${host}\`. ${codeRecovery(host)}.`;
    }
}

function failure(kind: SshInviteFailureKind, host: string, detail: string): SshInviteResult {
    return { ok: false, kind, message: failureMessage(kind, host, detail) };
}

interface ParsedInvite {
    code: string;
    scopes?: string[];
    expiresAt?: string;
}

function parseRemoteInvite(stdout: string): ParsedInvite | null {
    const trimmed = stdout.trim();
    if (trimmed === '' || trimmed.length > SSH_MAX_OUTPUT) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(trimmed);
    } catch {
        return null;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    const invite = obj.invite as Record<string, unknown> | undefined;
    if (obj.ok !== true || invite === undefined || invite === null || typeof invite !== 'object') return null;
    if (typeof invite.code !== 'string' || invite.code.trim() === '') return null;
    return {
        code: invite.code.trim(),
        ...(Array.isArray(invite.scopes)
            ? { scopes: invite.scopes.filter((item): item is string => typeof item === 'string') }
            : {}),
        ...(typeof invite.expiresAt === 'string' ? { expiresAt: invite.expiresAt } : {}),
    };
}

function parseRemoteError(stdout: string): string {
    try {
        const parsed = JSON.parse(stdout.trim()) as { ok?: unknown; error?: unknown };
        if (parsed !== null && typeof parsed === 'object' && parsed.ok === false && typeof parsed.error === 'string') {
            return parsed.error;
        }
    } catch {
        // Not JSON; the caller falls back to stderr.
    }
    return '';
}

/** Classify a completed SSH run into an invite or one distinct recoverable failure. */
export function classifySshInvite(
    host: string,
    result: Pick<ProcessResult, 'stdout' | 'stderr' | 'exitCode' | 'outcome' | 'signal'>,
): SshInviteResult {
    const stdout = String(result.stdout ?? '');
    const stderr = String(result.stderr ?? '');
    if (result.exitCode === 0) {
        const invite = parseRemoteInvite(stdout);
        if (invite !== null) return { ok: true, ...invite };
        return failure('incompatible-spur', host, 'the remote command did not return the expected invite JSON');
    }
    const remoteError = parseRemoteError(stdout);
    const combined = `${stderr}\n${remoteError}`;
    if (/local gateway is not running/i.test(combined)) {
        return failure('stopped-gateway', host, boundedDetail(remoteError || stderr));
    }
    if (result.exitCode === 127 || /spur:\s*(command\s*)?not found/i.test(combined)) {
        return failure('missing-spur', host, boundedDetail(stderr || remoteError));
    }
    if (/unknown option|unknown command|unexpected argument|invalid option|unrecognized/i.test(combined)) {
        return failure('incompatible-spur', host, boundedDetail(stderr || remoteError));
    }
    if (result.outcome === 'timeout') return failure('ssh', host, `SSH timed out after ${SSH_TIMEOUT_MS / 1000}s`);
    if (result.signal !== undefined && result.signal !== '')
        return failure('ssh', host, `SSH was terminated by ${result.signal}`);
    if (remoteError !== '') return failure('incompatible-spur', host, boundedDetail(remoteError));
    return failure('ssh', host, boundedDetail(stderr) || `ssh exited with code ${String(result.exitCode)}`);
}

/** Fetch a single-use invite code from a peer over SSH (`spur projects pair --invite --json`). */
export async function fetchInviteOverSsh(options: FetchInviteOverSshOptions): Promise<SshInviteResult> {
    const host = options.host.trim();
    const executor =
        options.executor ??
        new NodeProcessExecutor({ defaultTimeout: SSH_TIMEOUT_MS, defaultMaxOutput: SSH_MAX_OUTPUT });
    let result: ProcessResult;
    try {
        result = await executor.run({
            command: options.sshCommand ?? 'ssh',
            args: [host, buildRemoteInviteCommand(options.scopes)],
            forceBuffered: true,
            timeout: SSH_TIMEOUT_MS,
            maxOutput: SSH_MAX_OUTPUT,
            rejectOnError: false,
        });
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return failure('ssh', host, boundedDetail(detail));
    }
    return classifySshInvite(host, result);
}
