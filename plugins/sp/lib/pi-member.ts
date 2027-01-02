import {
    appendFileSync,
    closeSync,
    fstatSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    openSync,
    realpathSync,
    rmdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { classifyCommand } from './destructive-policy';
import { getEnvVar, setEnvVar } from './env';

interface MemberHost {
    on(
        event: 'session_start' | 'session_shutdown',
        handler: (event: unknown, ctx: { cwd: string; sessionManager: { getSessionId(): string } }) => void,
    ): void;
    on(event: 'tool_call', handler: (event: { toolName: string; input: { command?: string } }) => unknown): void;
    getActiveTools(): string[];
    setActiveTools(tools: string[]): void;
    appendEntry(type: string, data: Record<string, string>): void;
}

// Pi starts without Bash. Only enable it after the in-process guard is registered.
export default function guardMember(pi: MemberHost): void {
    let cleanup: (() => void) | undefined;
    pi.on('session_shutdown', () => cleanup?.());
    let record: (outcome: string) => void;
    pi.on('tool_call', ({ toolName, input }) => {
        if (toolName !== 'bash') return;
        const finding = typeof input.command === 'string' ? classifyCommand(input.command) : 'Invalid command';
        if (!finding) return;
        try {
            record('blocked');
            pi.appendEntry('spur-member-guard', { outcome: 'blocked' });
        } catch {
            return { block: true, reason: 'Spur Fleet blocked a destructive command. Check member log permissions.' };
        }
        return { block: true, reason: 'Spur Fleet requires operator approval for this destructive command.' };
    });
    pi.on('session_start', (_, ctx) => {
        const logs = join(ctx.cwd, '.spur', 'logs');
        mkdirSync(logs, { recursive: true });
        const dir = mkdtempSync(join(realpathSync(tmpdir()), 'spur-member-'));
        // RPC and one-shot runs can use --no-session, so Pi entries alone are ephemeral.
        const audit = openSync(join(logs, `${basename(dir)}.jsonl`), 'wx', 0o600);
        const session = ctx.sessionManager.getSessionId();
        record = (outcome) => appendFileSync(audit, `${JSON.stringify({ session, dir, outcome })}\n`);
        // Keep the inode allocated until the identity check, even after replacement.
        const handle = openSync(dir, 'r');
        const owner = fstatSync(handle);
        const previous = getEnvVar('TMPDIR');
        setEnvVar('TMPDIR', dir);
        cleanup = () => {
            cleanup = undefined;
            setEnvVar('TMPDIR', previous);
            let outcome = 'retained';
            try {
                const current = lstatSync(dir);
                if (current.dev === owner.dev && current.ino === owner.ino && realpathSync(dir) === dir) {
                    // Empty directories only. Never recursively delete a worker's files.
                    rmdirSync(dir);
                    outcome = 'removed';
                }
            } catch {
                // Missing, replaced or nonempty scratch is never reclaimed by force.
            }
            try {
                record(outcome);
            } finally {
                closeSync(handle);
                closeSync(audit);
            }
            pi.appendEntry('spur-member-scratch', { dir, outcome });
        };
        pi.setActiveTools([...new Set([...pi.getActiveTools(), 'bash'])]);
    });
}
