import { createHash } from 'node:crypto';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import type { ResolvedFleetMember } from './fleet-service';

/** Artifact id carrying a remote writer's commit receipt on its coordination run. */
export const REMOTE_WRITER_ARTIFACT = 'spur-remote-writer';
/** A2A extension URI advertising that the peer fences GTD writer receipts. */
export const REMOTE_WRITER_EXTENSION = 'urn:spur:gtd-writer-receipt:v1';
/** Full SHA-1 or SHA-256 Git object id — receipts pin exact commits, never abbreviated refs. */
export const GIT_OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** One remote writer's pinned result: the branch it pushed, its base, tip commit and executor. */
export interface RemoteWriterReceipt {
    branch: string;
    base: string;
    commit: string;
    executor: string;
}

/** Strict Git ref-format check for `lane/<name>` branches (rejects `..`, `@{`, `.lock`, trailing `/`, spaces). */
function isValidLaneBranch(branch: string): boolean {
    if (!branch.startsWith('lane/') || branch.length <= 'lane/'.length) return false;
    if (branch.endsWith('/') || branch.endsWith('.') || branch.endsWith('.lock')) return false;
    if (branch.includes('..') || branch.includes('//') || branch.includes('@{') || branch.includes('\\')) return false;
    for (let i = 0; i < branch.length; i++) {
        const code = branch.charCodeAt(i);
        if (code <= 0x20 || code === 0x7f) return false;
    }
    if (/[~^:?*[]/.test(branch)) return false;
    const segments = branch.split('/');
    return segments.every((seg) => seg.length > 0 && !seg.startsWith('.') && !seg.endsWith('.lock'));
}

/** Narrow untrusted receipt JSON onto a pinned commit; reject anything not descended from a base id. */
export function remoteWriterReceipt(value: unknown): RemoteWriterReceipt | undefined {
    if (value === null || typeof value !== 'object') return undefined;
    const { branch, base, commit, executor } = value as Partial<RemoteWriterReceipt>;
    if (
        typeof branch !== 'string' ||
        !isValidLaneBranch(branch) ||
        typeof base !== 'string' ||
        !GIT_OBJECT_ID.test(base) ||
        typeof commit !== 'string' ||
        !GIT_OBJECT_ID.test(commit) ||
        base.length !== commit.length ||
        base === commit ||
        typeof executor !== 'string' ||
        executor.trim() === ''
    )
        return undefined;
    return { branch, base, commit, executor };
}

/** Read the writer receipt artifact out of a run's serialized `artifact_refs_json`. */
export function remoteWriterReceiptOf(refs: string): RemoteWriterReceipt | undefined {
    try {
        const value: unknown = JSON.parse(refs);
        return Array.isArray(value)
            ? remoteWriterReceipt(value.find((ref) => ref?.kind === REMOTE_WRITER_ARTIFACT)?.receipt)
            : undefined;
    } catch {
        return undefined;
    }
}

/** Stable hash of a member's remote identity + resolved Git URL, or undefined when the member is not a remote writer. */
export async function remoteWriterBinding(cwd: string, member: ResolvedFleetMember): Promise<string | undefined> {
    if (
        member.gtdGitRemote === undefined ||
        member.a2a === undefined ||
        (member.authEnv === undefined && member.tokenCommand === undefined)
    )
        return undefined;
    const url = await readWriterGit(cwd, ['remote', 'get-url', '--', member.gtdGitRemote]);
    if (!url) return undefined;
    return createHash('sha256')
        .update(
            JSON.stringify([
                member.instanceId,
                member.a2a,
                member.member,
                member.authEnv,
                member.tokenCommand,
                member.gtdGitRemote,
                url,
            ]),
        )
        .digest('hex');
}

/** Run one read-only git command; the trimmed stdout, or undefined when git fails. */
export async function readWriterGit(cwd: string, args: string[]): Promise<string | undefined> {
    const result = await new NodeProcessExecutor().run({
        command: 'git',
        args,
        cwd,
        timeout: 5000,
        rejectOnError: false,
    });
    return result.exitCode === 0 ? (result.stdout ?? '').trim() : undefined;
}
