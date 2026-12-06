/**
 * Workflow-eval measurement requests (task 1542; design workflow-eval-improvement §5).
 *
 * A paused measured-improvement parent seals one immutable request directory per measurement:
 * `request.json`, the frozen overlay under `snapshot/<repo path>` and the frozen fixture bodies under
 * `fixtures/<name>.md`. Every byte the comparator consumes is hash-sealed in the request, and the
 * request id is derived from its identity, so a substituted file or edited document cannot be serviced.
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, sep } from 'node:path';
import {
    type WorkflowEvalBindings,
    type WorkflowEvalMeasurementRequest,
    workflowEvalMeasurementRequestSchema,
} from '@gobing-ai/spur-config';
import { canonicalJson, sha256 } from '../contract';

/** Refusal raised before any comparator spending; `code` is the stable machine-readable reason. */
export class WorkflowEvalRequestRefusal extends Error {
    constructor(
        readonly code: string,
        message: string,
    ) {
        super(message);
        this.name = 'WorkflowEvalRequestRefusal';
    }
}

/** Hex SHA-256 of raw bytes (file hashes must not depend on text decoding). */
export function bytesHash(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

/** The managed directory of one measurement request. */
export function measurementDir(workdir: string, parentRunId: string, sequence: number): string {
    return join(workdir, '.spur/run', `${parentRunId}-measured-improvement`, 'measurements', String(sequence));
}

/** Repo-relative, non-escaping path or a refusal. */
export function safeRelative(path: string, what: string): string {
    const n = normalize(path);
    if (isAbsolute(path) || n === '..' || n.startsWith(`..${sep}`) || n.length === 0) {
        throw new WorkflowEvalRequestRefusal('unsafe-path', `${what} must be a relative path inside its root: ${path}`);
    }
    return n;
}

type RequestIdentity = Pick<
    WorkflowEvalMeasurementRequest,
    'parentRunId' | 'operation' | 'label' | 'attempt' | 'outerRepetition' | 'sequence' | 'split' | 'snapshotHash'
>;

/** Deterministic request id over the canonical identity plus sequence. */
export function workflowEvalRequestId(identity: RequestIdentity): string {
    const { parentRunId, operation, label, attempt, outerRepetition, sequence, split, snapshotHash } = identity;
    return `wer_${sha256(canonicalJson({ parentRunId, operation, label, attempt, outerRepetition, sequence, split, snapshotHash })).slice(0, 32)}`;
}

/** Inputs for sealing one request (the parent side of the boundary). */
export interface WriteWorkflowEvalRequestInput {
    workdir: string;
    parentRunId: string;
    sequence: number;
    operation: string;
    label: WorkflowEvalMeasurementRequest['label'];
    attempt: number;
    outerRepetition: number;
    /** `tuning` draws tuning fixtures; `final` draws holdout fixtures only (design §4). */
    split: WorkflowEvalMeasurementRequest['split'];
    bindings: WorkflowEvalBindings;
    /** Root the protected bindings paths (fixtures, config, support) resolve against. */
    bindingsRoot: string;
    /** Root holding the candidate workflow at `bindings.workflowPath`. */
    candidateRoot: string;
    deadline: string;
    timeoutMs: number;
}

/** A sealed request on disk. */
export interface IssuedWorkflowEvalRequest {
    request: WorkflowEvalMeasurementRequest;
    requestHash: string;
    requestPath: string;
    requestDir: string;
}

/** Seal one request directory; refuses to overwrite an existing request. */
export async function writeWorkflowEvalRequest(
    input: WriteWorkflowEvalRequestInput,
): Promise<IssuedWorkflowEvalRequest> {
    const { bindings } = input;
    const requestDir = measurementDir(input.workdir, input.parentRunId, input.sequence);
    await mkdir(join(requestDir, 'snapshot'), { recursive: true });
    await mkdir(join(requestDir, 'fixtures'), { recursive: true });

    const overlaySources: Array<{ path: string; source: string }> = [
        {
            path: safeRelative(bindings.workflowPath, 'workflowPath'),
            source: join(input.candidateRoot, bindings.workflowPath),
        },
        {
            path: safeRelative(bindings.fixtureConfigPath, 'fixtureConfigPath'),
            source: join(input.bindingsRoot, bindings.fixtureConfigPath),
        },
        ...bindings.supportPaths.map((p) => ({
            path: safeRelative(p, 'supportPath'),
            source: join(input.bindingsRoot, p),
        })),
    ];
    const overlay: Array<{ path: string; hash: string }> = [];
    for (const entry of overlaySources) {
        const target = join(requestDir, 'snapshot', entry.path);
        await mkdir(dirname(target), { recursive: true });
        await copyFile(entry.source, target);
        overlay.push({ path: entry.path, hash: bytesHash(await readFile(target)) });
    }
    const stratum = input.split === 'final' ? 'holdout' : 'tuning';
    const fixtures: Array<{ name: string; path: string; hash: string }> = [];
    for (const fixture of bindings.fixtures.filter((f) => f.split === stratum)) {
        const rel = join('fixtures', `${fixture.name}.md`);
        await copyFile(join(input.bindingsRoot, safeRelative(fixture.path, 'fixture path')), join(requestDir, rel));
        fixtures.push({ name: fixture.name, path: rel, hash: bytesHash(await readFile(join(requestDir, rel))) });
    }
    if (fixtures.length === 0) {
        throw new WorkflowEvalRequestRefusal(
            'fixtures',
            `no ${stratum} fixtures declared for a ${input.split} request`,
        );
    }
    const snapshotHash = sha256(canonicalJson({ overlay, fixtures }));
    const identity: RequestIdentity = {
        parentRunId: input.parentRunId,
        operation: input.operation,
        label: input.label,
        attempt: input.attempt,
        outerRepetition: input.outerRepetition,
        sequence: input.sequence,
        split: input.split,
        snapshotHash,
    };
    const request = workflowEvalMeasurementRequestSchema.parse({
        schemaVersion: 1,
        kind: 'workflow-eval-measurement-request',
        requestId: workflowEvalRequestId(identity),
        ...identity,
        sourceCommit: bindings.sourceCommit,
        workflowPath: normalize(bindings.workflowPath),
        fixtureConfigPath: normalize(bindings.fixtureConfigPath),
        overlay,
        fixtures,
        requiredGates: bindings.requiredGates,
        samples: bindings.samples,
        maxRelativeSpread: bindings.maxRelativeSpread,
        comparator: bindings.comparator,
        deadline: input.deadline,
        timeoutMs: input.timeoutMs,
        resultPath: 'result.json',
    });
    const requestPath = join(requestDir, 'request.json');
    const bytes = `${JSON.stringify(request, null, 2)}\n`;
    await writeFile(requestPath, bytes, { flag: 'wx' });
    return { request, requestHash: sha256(bytes), requestPath, requestDir };
}

/** A loaded and integrity-checked request. */
export interface LoadedWorkflowEvalRequest {
    request: WorkflowEvalMeasurementRequest;
    requestHash: string;
    requestDir: string;
}

/**
 * Load a request and verify every seal: managed location, schema, derived id and the bytes of every
 * overlay and fixture file. Throws a refusal; never mutates anything.
 */
export async function loadWorkflowEvalRequest(
    projectDir: string,
    requestPath: string,
): Promise<LoadedWorkflowEvalRequest> {
    let bytes: string;
    try {
        bytes = await readFile(requestPath, 'utf-8');
    } catch {
        throw new WorkflowEvalRequestRefusal('request-missing', `request not readable: ${requestPath}`);
    }
    let parsed: WorkflowEvalMeasurementRequest;
    try {
        parsed = workflowEvalMeasurementRequestSchema.parse(JSON.parse(bytes));
    } catch (error) {
        throw new WorkflowEvalRequestRefusal(
            'request-schema',
            `request is not a valid workflow-eval request: ${(error as Error).message}`,
        );
    }
    const requestDir = measurementDir(await realpath(projectDir), parsed.parentRunId, parsed.sequence);
    // readFile above already resolved this path, so realpath cannot fail short of a race.
    if ((await realpath(requestPath)) !== join(requestDir, 'request.json')) {
        throw new WorkflowEvalRequestRefusal(
            'unmanaged-path',
            `request must live at ${join(requestDir, 'request.json')}`,
        );
    }
    if (workflowEvalRequestId(parsed) !== parsed.requestId) {
        throw new WorkflowEvalRequestRefusal('request-identity', 'request id does not match its sealed identity');
    }
    if (sha256(canonicalJson({ overlay: parsed.overlay, fixtures: parsed.fixtures })) !== parsed.snapshotHash) {
        throw new WorkflowEvalRequestRefusal('request-identity', 'snapshot hash does not match the sealed file list');
    }
    const overlayPaths = new Set(parsed.overlay.map((o) => safeRelative(o.path, 'overlay path')));
    for (const required of [parsed.workflowPath, parsed.fixtureConfigPath]) {
        if (!overlayPaths.has(normalize(required))) {
            throw new WorkflowEvalRequestRefusal('request-identity', `${required} is not part of the frozen overlay`);
        }
    }
    const checks = [
        ...parsed.overlay.map((o) => ({ file: join(requestDir, 'snapshot', o.path), hash: o.hash })),
        ...parsed.fixtures.map((f) => ({ file: join(requestDir, safeRelative(f.path, 'fixture path')), hash: f.hash })),
    ];
    for (const check of checks) {
        const actual = await readFile(check.file).then(bytesHash, () => null);
        if (actual !== check.hash) {
            throw new WorkflowEvalRequestRefusal('hash-mismatch', `frozen file changed or missing: ${check.file}`);
        }
    }
    return { request: parsed, requestHash: sha256(bytes), requestDir };
}
