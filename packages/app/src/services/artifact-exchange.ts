/**
 * G95 1753 — task-bound artifact exchange (ADR-167 §4).
 *
 * Strict validation before anything is stored: base64 content up to 256 KiB decoded, declared
 * size, media type, SHA-256 digest, finite expiry and a task-bound producer. An opaque random
 * reference names a server-owned key (`<project>/.spur/artifacts/<reference>.bin`) — no path or
 * URL is ever accepted from a caller. Publication stages the bytes, verifies them on readback and
 * then atomically writes the metadata row; a read re-checks access, expiry, revocation, size and
 * digest before returning bounded bytes. Metadata carries creator, project, task, recipient, size,
 * digest, media type, expiry and revocation.
 */
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { BotArtifactDao, type BotArtifactRow } from '@gobing-ai/spur-domain';
import type { FileSystem } from '@gobing-ai/ts-runtime';

/** Maximum decoded artifact size — the same local per-file bound the A2A projection uses. */
export const MAX_ARTIFACT_BYTES = 256 * 1024;

/** Stable rejection codes callers branch on. */
export type ArtifactExchangeErrorCode =
    | 'invalid-input'
    | 'oversized'
    | 'size-mismatch'
    | 'digest-mismatch'
    | 'not-found'
    | 'forbidden'
    | 'expired'
    | 'revoked'
    | 'tampered';

/** Typed artifact refusal; the message never carries raw content or a filesystem path. */
export class ArtifactExchangeError extends Error {
    override name = 'ArtifactExchangeError';
    constructor(
        readonly code: ArtifactExchangeErrorCode,
        message: string,
    ) {
        super(message);
    }
}

/** Service dependencies. */
export interface ArtifactExchangeDeps {
    getDb: () => Promise<unknown>;
    projectRoot: string;
    fs: FileSystem;
    now?: () => number;
}

/** Artifact metadata as returned to an authorized caller (never a storage key). */
export interface ArtifactMetadata {
    reference: string;
    taskId: string;
    creator: string;
    recipient: string | null;
    size: number;
    digest: string;
    mediaType: string;
    expiresAt: number;
}

/** Input for {@link ArtifactExchangeService.put}. */
export interface ArtifactPutInput {
    taskId: string;
    creator: string;
    recipient?: string;
    contentBase64: string;
    /** Declared decoded byte count (must equal the decoded content's size). */
    declaredSize: number;
    digest: string;
    mediaType: string;
    expiresAt: number;
}

/** Caller identity for a read or listing. */
export interface ArtifactCaller {
    callerId: string;
    /** Bound worker's member instance id, when the caller is a bound worker. */
    boundMember?: string;
}

const REFERENCE_PATTERN = /^art_[a-f0-9]{32}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

function sha256(bytes: Buffer): string {
    return createHash('sha256').update(bytes).digest('hex');
}

/** Strict base64 decode: invalid characters or a length not divisible by 4 are refused. */
function decodeStrict(contentBase64: string): Buffer {
    if (contentBase64.length % 4 !== 0 || !BASE64_PATTERN.test(contentBase64)) {
        throw new ArtifactExchangeError('invalid-input', 'contentBase64 is not valid base64');
    }
    return Buffer.from(contentBase64, 'base64');
}

function metadataOf(row: BotArtifactRow): ArtifactMetadata {
    return {
        reference: row.reference,
        taskId: row.taskId,
        creator: row.creator,
        recipient: row.recipient,
        size: row.size,
        digest: row.digest,
        mediaType: row.mediaType,
        expiresAt: row.expiresAt,
    };
}

/** The task-bound artifact exchange service shared by the scoped MCP tools and reference reads. */
export class ArtifactExchangeService {
    private readonly now: () => number;

    constructor(private readonly deps: ArtifactExchangeDeps) {
        this.now = deps.now ?? (() => Date.now());
    }

    private storagePath(reference: string): string {
        // Server-owned key only: a reference must match the opaque pattern before touching disk.
        if (!REFERENCE_PATTERN.test(reference)) {
            throw new ArtifactExchangeError('invalid-input', 'artifact reference is not server-owned');
        }
        return join(this.deps.projectRoot, '.spur', 'artifacts', `${reference}.bin`);
    }

    private async dao(): Promise<BotArtifactDao> {
        return new BotArtifactDao((await this.deps.getDb()) as never);
    }

    /**
     * Validate and publish one artifact. Malformed/oversized input is refused before storage; bytes
     * are staged, verified on readback (size + digest), then the metadata row is published; a failed
     * metadata write removes the staged bytes.
     */
    async put(input: ArtifactPutInput): Promise<ArtifactMetadata> {
        if (input.taskId.trim() === '' || input.creator.trim() === '') {
            throw new ArtifactExchangeError('invalid-input', 'taskId and creator are required');
        }
        if (input.mediaType.trim() === '') {
            throw new ArtifactExchangeError('invalid-input', 'mediaType is required');
        }
        if (!/^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+$/.test(input.mediaType)) {
            throw new ArtifactExchangeError('invalid-input', 'mediaType must be a type/subtype');
        }
        if (!/^[a-f0-9]{64}$/.test(input.digest)) {
            throw new ArtifactExchangeError('invalid-input', 'digest must be a lowercase hex SHA-256');
        }
        if (
            !Number.isFinite(input.expiresAt) ||
            !Number.isFinite(input.declaredSize) ||
            input.declaredSize < 0 ||
            input.expiresAt <= this.now()
        ) {
            throw new ArtifactExchangeError('invalid-input', 'a finite future expiry and a declared size are required');
        }
        if (input.declaredSize > MAX_ARTIFACT_BYTES) {
            throw new ArtifactExchangeError('oversized', `artifact exceeds the ${MAX_ARTIFACT_BYTES}-byte bound`);
        }
        const bytes = decodeStrict(input.contentBase64);
        if (bytes.length > MAX_ARTIFACT_BYTES) {
            throw new ArtifactExchangeError('oversized', `artifact exceeds the ${MAX_ARTIFACT_BYTES}-byte bound`);
        }
        if (bytes.length !== input.declaredSize) {
            throw new ArtifactExchangeError('size-mismatch', 'declared size does not match the decoded content');
        }
        const actual = sha256(bytes);
        if (actual !== input.digest) {
            throw new ArtifactExchangeError('digest-mismatch', 'declared digest does not match the content');
        }

        const reference = `art_${randomBytes(16).toString('hex')}`;
        const path = this.storagePath(reference);
        await this.deps.fs.ensureDir(join(this.deps.projectRoot, '.spur', 'artifacts'));
        await this.deps.fs.writeFile(path, input.contentBase64);
        try {
            // Verify the staged bytes on readback before publishing any metadata.
            const readback = Buffer.from(await this.deps.fs.readFile(path), 'base64');
            if (readback.length !== bytes.length || sha256(readback) !== actual) {
                throw new ArtifactExchangeError('tampered', 'staged bytes failed readback verification');
            }
            const row: BotArtifactRow = {
                reference,
                projectPath: this.deps.projectRoot,
                taskId: input.taskId,
                creator: input.creator,
                recipient: input.recipient ?? null,
                size: bytes.length,
                digest: actual,
                mediaType: input.mediaType,
                expiresAt: input.expiresAt,
                revokedAt: null,
                createdAt: this.now(),
            };
            await (await this.dao()).put(row);
            return metadataOf(row);
        } catch (error) {
            // Clean up a failed write: no partial reference survives.
            await Promise.resolve(this.deps.fs.deleteFile(path)).catch(() => {});
            throw error;
        }
    }

    /** Whether a caller may read/see one artifact (creator, intended recipient, or bound recipient worker). */
    private mayAccess(row: BotArtifactRow, caller: ArtifactCaller): boolean {
        if (row.creator === caller.callerId) return true;
        if (row.recipient !== null && row.recipient === caller.callerId) return true;
        if (row.recipient !== null && caller.boundMember !== undefined && row.recipient === caller.boundMember) {
            return true;
        }
        return false;
    }

    /** Authorized visibility check without reading bytes (for task/history projections). */
    async visible(row: BotArtifactRow, caller: ArtifactCaller): Promise<boolean> {
        return this.mayAccess(row, caller) && row.revokedAt === null && row.expiresAt > this.now();
    }

    /**
     * Read one artifact after re-checking access, expiry, revocation, size and digest. Only the
     * authorized, unexpired, unrevoked and intact transfer returns bounded bytes.
     */
    async get(reference: string, caller: ArtifactCaller): Promise<ArtifactMetadata & { contentBase64: string }> {
        this.storagePath(reference);
        const row = await (await this.dao()).get(this.deps.projectRoot, reference);
        if (row === undefined) throw new ArtifactExchangeError('not-found', 'artifact reference does not exist');
        if (!this.mayAccess(row, caller)) {
            throw new ArtifactExchangeError('forbidden', 'artifact reference is not accessible to this caller');
        }
        if (row.revokedAt !== null) {
            throw new ArtifactExchangeError('revoked', 'artifact access was revoked');
        }
        if (row.expiresAt <= this.now()) {
            throw new ArtifactExchangeError('expired', 'artifact reference has expired');
        }
        const contentBase64 = await this.deps.fs.readFile(this.storagePath(row.reference));
        const bytes = Buffer.from(contentBase64, 'base64');
        if (bytes.length !== row.size || sha256(bytes) !== row.digest) {
            throw new ArtifactExchangeError('tampered', 'stored artifact bytes failed integrity verification');
        }
        if (bytes.length > MAX_ARTIFACT_BYTES) {
            throw new ArtifactExchangeError('oversized', 'stored artifact exceeds the bounded read');
        }
        return { ...metadataOf(row), contentBase64 };
    }

    /** List the artifacts of one task visible to this caller (inaccessible references suppressed). */
    async listForTask(taskId: string, caller: ArtifactCaller): Promise<ArtifactMetadata[]> {
        const rows = await (await this.dao()).listByTask(this.deps.projectRoot, taskId);
        const visible: ArtifactMetadata[] = [];
        for (const row of rows) {
            if (await this.visible(row, caller)) visible.push(metadataOf(row));
        }
        return visible;
    }

    /** Revoke a reference: only its creator may revoke; access fails immediately afterwards. */
    async revoke(reference: string, actor: string): Promise<ArtifactMetadata> {
        this.storagePath(reference);
        const dao = await this.dao();
        const row = await dao.get(this.deps.projectRoot, reference);
        if (row === undefined) throw new ArtifactExchangeError('not-found', 'artifact reference does not exist');
        if (row.creator !== actor) {
            throw new ArtifactExchangeError('forbidden', 'only the creator may revoke this artifact');
        }
        if (row.revokedAt === null) await dao.revoke(this.deps.projectRoot, reference, this.now());
        return metadataOf({ ...row, revokedAt: row.revokedAt ?? this.now() });
    }
}
