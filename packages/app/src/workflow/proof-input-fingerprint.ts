import crypto from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { getEnvVars } from '@gobing-ai/spur-config';
import { MarkdownDocument } from '@gobing-ai/spur-domain';
import {
    createNodeFileSystem,
    type FileStat,
    type FileSystem,
    NodeProcessExecutor,
    NodeSyncProcessExecutor,
    type ProcessExecutor,
} from '@gobing-ai/ts-runtime';
import { canonicalJsonStringify } from './composition-baseline';

/**
 * Normalized task metadata and section content used for proof fingerprinting.
 */
export interface TaskProofData {
    /** Task WBS identifier. */
    wbs?: string;
    /** Task title/name. */
    name?: string;
    /** Owning feature identifier. */
    feature_id?: string;
    /** Declared task dependencies. */
    depends_on?: string[];
    /** Normalized section markdown bodies. */
    sections: Record<string, string>;
}

/**
 * Normalized feature metadata and section content used for proof fingerprinting.
 */
export interface FeatureProofData {
    /** Feature identifier. */
    id?: string;
    /** Feature title/name. */
    name?: string;
    /** Normalized section markdown bodies. */
    sections: Record<string, string>;
}

/**
 * Options configuring proof input fingerprint computation.
 */
export interface ComputeProofInputOptions {
    /** Working directory of git repository. */
    cwd?: string;
    /** Raw markdown content of the task file. */
    taskContent?: string;
    /** Raw markdown content of the feature file. */
    featureContent?: string;
    /**
     * Raw content of gitignored `.spur/context/learnings.md`, folded verbatim
     * into the digest (D63 task 0915 design: learnings are in scope). Omitted
     * when the file does not exist; appends after a proof invalidate it.
     */
    learningsContent?: string;
    /** Corpus and ephemeral path globs excluded from the git tree hash. */
    excludeGlobs?: string[];
    /** ProcessExecutor abstraction. */
    processExecutor?: ProcessExecutor;
    /** FileSystem abstraction. */
    fileSystem?: FileSystem;
}

/**
 * Raised when the isolated git-tree capture fails (read-tree, add, write-tree non-zero, or any
 * thrown git error). Carries the git stderr so the caller can name the failure instead of hashing
 * an empty tree (task 0751 R1 - the capture must fail closed, never yield a sentinel digest input).
 */
export class ProofCaptureError extends Error {
    constructor(
        message: string,
        readonly stderr?: string,
    ) {
        super(message);
        this.name = 'ProofCaptureError';
    }
}

/**
 * Result of validated proof-input spec reads (task 0785 R1).
 *
 * `ok: false` carries an actionable named error; the caller surfaces it instead of producing a
 * digest. `ok: true` carries only the specs that were actually supplied and read — an omitted
 * (`undefined`) or empty (`''`) path stays optional for compatibility, while any nonempty supplied
 * path must resolve to a readable regular file under the workflow workdir or the read fails
 * closed before any digest is computed.
 */
export type ProofInputContents =
    | { ok: true; taskContent?: string; featureContent?: string }
    | { ok: false; error: string };

interface SpecReadOutcome {
    content?: string;
    error?: string;
}

/**
 * Resolve and validate the optional task/feature spec inputs shared by `proof.fingerprint` and
 * bound `run.artifact` (task 0785 R1).
 *
 * The pre-0785 `readOptional` helper treated an explicit missing path like omitted input, so a
 * typo'd spec path silently degraded the digest to tree-only proof. Here only `undefined`/`''`
 * mean omitted; anything else must be a string that resolves (relative paths resolve under the
 * workflow workdir) to a readable regular file. Non-string option values are rejected by name.
 */
/** Task specification sections recognized as proof of task-document shape (task 0818 R4). */
const TASK_SPEC_SECTIONS = ['Background', 'Requirements', 'Acceptance Criteria', 'Design', 'Plan'] as const;

/**
 * Canonical task title heading written by the task skeleton: `## <wbs>. <title>`.
 *
 * The WBS half is digits deliberately — a feature document's identity heading is `# <ID>: <title>`
 * with a letter-prefixed id (`D6`), so a numeric-WBS `##` heading is what separates a task
 * specification from a feature one. Task-domain parsing splits on `###`, so this heading stays in
 * the preamble rather than becoming a section.
 */
const CANONICAL_TASK_HEADING_RE = /^##[ \t]+(\d+)\.[ \t]+(\S.*)$/m;

/**
 * Reject a supplied `taskFile` whose content is not a task specification (task 0818 R4).
 *
 * `readProofInputContents` previously proved only that the path resolved to a readable regular file
 * under the workdir, so a **path-pointer** file — one line containing the path of a real task — was
 * accepted and folded into the digest as `{ sections: {} }`. That silently degraded proof to
 * tree-only for both `proof.fingerprint` and proof-bound `run.artifact`.
 *
 * Shape is deliberately the weakest check that separates a task spec from the observed
 * false-positives: a nonempty canonical heading plus at least one recognized spec section. It is
 * NOT a readiness or membership gate — no `wbs` frontmatter is required (CLI-created tasks omit
 * it) and the file may live at any in-workdir path, so custom supplied specs keep working.
 *
 * @returns `null` when the content is task-shaped, else an actionable error detail.
 */
function taskDocumentShapeError(content: string): string | null {
    const doc = MarkdownDocument.parse(content, 'task');
    const heading = CANONICAL_TASK_HEADING_RE.exec(doc.bodyWithoutFrontmatter);
    if (heading === null) {
        return 'no canonical task heading (`## <WBS>. <title>`) was found';
    }
    if ((heading[2] ?? '').trim() === '') {
        return `the canonical task heading for WBS ${heading[1]} has an empty title`;
    }
    const present = TASK_SPEC_SECTIONS.filter((section) => doc.hasSection(section));
    if (present.length === 0) {
        return `no task specification section (${TASK_SPEC_SECTIONS.join(', ')}) was found`;
    }
    return null;
}

/** Reads the task/feature spec files for a proof run; fails when an option is not a string or a file is unreadable. */
export async function readProofInputContents(
    fileSystem: FileSystem = createNodeFileSystem(),
    workdir: string,
    options: { taskFile?: unknown; featureFile?: unknown },
): Promise<ProofInputContents> {
    for (const name of ['taskFile', 'featureFile'] as const) {
        const value = options[name];
        if (value !== undefined && typeof value !== 'string') {
            return { ok: false, error: `${name} must be a string when supplied (got ${typeof value})` };
        }
    }

    const readOne = async (name: 'taskFile' | 'featureFile'): Promise<SpecReadOutcome> => {
        const raw: string | undefined =
            name === 'taskFile'
                ? (options.taskFile as string | undefined)
                : (options.featureFile as string | undefined);
        // Empty-string compatibility: a caller with no linked feature supplies '' and the spec
        // stays legitimately omitted rather than failing the capture.
        if (raw === undefined || raw === '') return {};
        const workdirAbs = resolve(workdir);
        const resolved = resolve(workdirAbs, raw);
        if (!(resolved === workdirAbs || resolved.startsWith(`${workdirAbs}${sep}`))) {
            return { error: `${name} must resolve under the workflow workdir (${workdirAbs}): ${raw}` };
        }
        let stat: FileStat | null;
        try {
            stat = await fileSystem.stat(resolved);
        } catch (error) {
            return { error: `${name} could not be inspected: ${(error as Error).message}` };
        }
        if (stat === null) {
            return {
                error: `${name} does not exist: ${raw} (resolved ${resolved}) — an explicitly supplied spec must be readable, not silently omitted`,
            };
        }
        if (!stat.isFile()) {
            return { error: `${name} is not a regular file: ${resolved}` };
        }
        let content: string;
        try {
            content = await fileSystem.readFile(resolved);
        } catch (error) {
            return { error: `${name} is not readable: ${(error as Error).message}` };
        }
        // 0818 R4: shape validation is the last read-boundary check, so a readable non-task file
        // fails here — before any digest computation or artifact ledger write. Only `taskFile` is
        // shape-checked; `featureFile` semantics are unchanged.
        if (name === 'taskFile') {
            const shapeError = taskDocumentShapeError(content);
            if (shapeError !== null) {
                return {
                    error:
                        `taskFile is not a task document: ${raw} (resolved ${resolved}) — ${shapeError}. ` +
                        'Supply the task specification markdown itself: a `## <WBS>. <title>` heading plus at ' +
                        `least one of ${TASK_SPEC_SECTIONS.join(', ')}. A file containing only a path is not ` +
                        'dereferenced.',
                };
            }
        }
        return { content };
    };

    const task = await readOne('taskFile');
    if (task.error !== undefined) return { ok: false, error: task.error };
    const feature = await readOne('featureFile');
    if (feature.error !== undefined) return { ok: false, error: feature.error };

    return {
        ok: true,
        ...(task.content !== undefined ? { taskContent: task.content } : {}),
        ...(feature.content !== undefined ? { featureContent: feature.content } : {}),
    };
}

/**
 * Corpus paths excluded from the git-tree half of the digest. Task/feature files are TRACKED, so
 * they must be excluded here and folded in separately as normalized spec content — otherwise every
 * pipeline section write would change the digest.
 *
 * Untracked-file behavior (task 1135 R5): git alternate-tree capture runs `git add -A -- .`, which
 * stages all untracked files outside these exclusions. An untracked file outside `docs/tasks*` /
 * `docs/features*` is therefore part of the certified proof set — any stray file added after the
 * quality gate captures proofDigest changes the git-tree component and fails subsequent compare
 * steps (review, verify, record).
 *
 * `.spur/run*`, `.spur/memory*`, and `.spur/context*` were removed (task 0612): they live under
 * `/.spur/…`, which `.gitignore` already excludes, so naming them added nothing — and it actively
 * broke the tree hash. Naming an ignored path in a pathspec makes `git add` report
 * "The following paths are ignored by one of your .gitignore files" and exit **1**, which
 * `createGitAlternateTree` treated as fatal and answered with `''`. The git-tree component was
 * therefore empty on every call since task 0603, leaving the digest sensitive only to spec content.
 */
export const DEFAULT_EXCLUDE_GLOBS = ['docs/tasks*', 'docs/features*'];

/**
 * Computes an isolated git tree hash for the working tree excluding corpus/ephemeral directories.
 * Uses temporary alternate index (`GIT_INDEX_FILE`) without mutating the real index or HEAD.
 *
 * @param cwd - Repository root directory.
 * @param excludeGlobs - Globs to exclude from tree object.
 * @param executor - ProcessExecutor instance.
 * @param fs - FileSystem instance.
 * @returns Git tree SHA-1 hash.
 * @throws ProofCaptureError when any git step fails - never an empty-string sentinel.
 */
export async function createGitAlternateTree(
    cwd: string,
    excludeGlobs: string[] = DEFAULT_EXCLUDE_GLOBS,
    executor: ProcessExecutor = new NodeProcessExecutor(),
    fs: FileSystem = createNodeFileSystem(),
): Promise<string> {
    const indexFile = join(tmpdir(), `spur-proof-fingerprint-${crypto.randomUUID()}.index`);
    try {
        await fs.ensureDir(dirname(indexFile));
        const env = Object.fromEntries(
            Object.entries(getEnvVars()).filter((entry): entry is [string, string] => entry[1] !== undefined),
        );
        env.GIT_INDEX_FILE = indexFile;
        const common = { cwd, env, forceBuffered: true, rejectOnError: false } as const;

        const read = await executor.run({ command: 'git', args: ['read-tree', 'HEAD'], ...common });
        if (read.exitCode !== 0)
            throw new ProofCaptureError(`git read-tree HEAD failed with exit code ${read.exitCode}`, read.stderr);

        // Excluded tracked files remain in the HEAD seed unless removed from the temporary index.
        if (excludeGlobs.length > 0) {
            const remove = await executor.run({
                command: 'git',
                args: ['rm', '-r', '--cached', '--ignore-unmatch', '--', ...excludeGlobs],
                ...common,
            });
            if (remove.exitCode !== 0)
                throw new ProofCaptureError(`git rm --cached failed with exit code ${remove.exitCode}`, remove.stderr);
        }

        const excludes = excludeGlobs.map((glob) => `:(exclude)${glob}`);
        const add = await executor.run({ command: 'git', args: ['add', '-A', '--', '.', ...excludes], ...common });
        if (add.exitCode !== 0)
            throw new ProofCaptureError(`git add -A failed with exit code ${add.exitCode}`, add.stderr);

        const tree = await executor.run({ command: 'git', args: ['write-tree'], ...common });
        if (tree.exitCode !== 0)
            throw new ProofCaptureError(`git write-tree failed with exit code ${tree.exitCode}`, tree.stderr);
        return tree.stdout.trim();
    } catch (error) {
        if (error instanceof ProofCaptureError) throw error;
        throw new ProofCaptureError(`git alternate-tree capture threw: ${(error as Error).message}`);
    } finally {
        if (await fs.exists(indexFile)) {
            try {
                await fs.deleteFile(indexFile);
            } catch {
                // best-effort cleanup
            }
        }
    }
}

/**
 * Name the paths that differ between two captured git trees (best-effort: the
 * diagnostic enriches the refusal, it never decides it). `git write-tree`
 * objects persist in .git/objects, so a later diff still resolves. Untracked
 * drift appears as an added path — that is the case this exists for.
 */
export function changedPathsBetween(cwd: string, beforeTree: string | undefined, afterTree: string): string {
    if (beforeTree === undefined || beforeTree === afterTree) return '';
    try {
        const executor = new NodeSyncProcessExecutor();
        const run = executor.runSync({ command: 'git', args: ['diff', '--name-only', beforeTree, afterTree], cwd });
        const paths = (run.stdout ?? '').split('\n').filter(Boolean);
        if (paths.length === 0) return '';
        const shown = paths.slice(0, 12).join(', ');
        return ` — changed paths: ${shown}${paths.length > 12 ? `, … (+${paths.length - 12} more)` : ''}`;
    } catch {
        return '';
    }
}

/**
 * 0958 R3: canonicalize the checkbox tick marker so a verification-state write — ticking
 * `- [ ]` to `- [x]` via `spur task update` — cannot move the proof digest. Every checkbox
 * marker (`-`/`*`/`+`, any indentation, `[ ]`/`[x]`/`[X]`) folds to the one form `- [x]`, so
 * tick-state cannot influence the digest while the item's text still can (0958 R4: any
 * non-marker edit keeps moving it). Deliberately NOT normalized: list bullets, indentation of
 * non-checkbox lines, and checkbox ordering — those stay spec content (0958 Q&A).
 *
 * Compatibility note (0958 Q&A): digest values for specs containing checkboxes change once
 * this lands. The digest is per-run state re-captured at the pipeline's proof capture points,
 * not a persisted cross-version contract, so a live run spanning the upgrade sees one expected
 * mismatch rather than a silent pass.
 */
export function canonicalizeCheckboxMarkers(body: string): string {
    return body.replace(/^([ \t]*)[-*+][ \t]+\[[ xX]\]/gm, '$1- [x]');
}

/**
 * Parses and normalizes task frontmatter and specification sections for proof computation.
 *
 * @param content - Raw task markdown content.
 * @returns Normalized task proof data.
 */
export function extractTaskProofData(content: string): TaskProofData {
    const doc = MarkdownDocument.parse(content, 'task');
    const fm = doc.frontmatterData ?? {};

    const wbs = typeof fm.wbs === 'string' ? fm.wbs : undefined;
    const name = typeof fm.name === 'string' ? fm.name : undefined;
    const feature_id = typeof fm.feature_id === 'string' ? fm.feature_id : undefined;

    let depends_on: string[] | undefined;
    if (Array.isArray(fm.depends_on)) {
        depends_on = fm.depends_on.filter((d): d is string => typeof d === 'string');
    } else if (Array.isArray(fm.dependencies)) {
        depends_on = fm.dependencies.filter((d): d is string => typeof d === 'string');
    }

    const sections: Record<string, string> = {};
    const taskSections = ['Background', 'Requirements', 'Acceptance Criteria', 'Design', 'Plan'];
    for (const sec of taskSections) {
        if (doc.hasSection(sec)) {
            const body = doc.getSection(sec);
            if (body !== null) {
                sections[sec] = canonicalizeCheckboxMarkers(body.trim());
            }
        }
    }

    return {
        ...(wbs !== undefined ? { wbs } : {}),
        ...(name !== undefined ? { name } : {}),
        ...(feature_id !== undefined ? { feature_id } : {}),
        ...(depends_on !== undefined ? { depends_on } : {}),
        sections,
    };
}

/**
 * Parses and normalizes feature frontmatter and specification sections for proof computation.
 *
 * @param content - Raw feature markdown content.
 * @returns Normalized feature proof data.
 */
export function extractFeatureProofData(content: string): FeatureProofData {
    const doc = MarkdownDocument.parse(content, 'feature');
    const fm = doc.frontmatterData ?? {};

    const id = typeof fm.id === 'string' ? fm.id : undefined;
    const name = typeof fm.name === 'string' ? fm.name : undefined;

    const sections: Record<string, string> = {};
    const featureSections = ['Goal', 'Scope', 'Acceptance Criteria'];
    for (const sec of featureSections) {
        if (doc.hasSection(sec)) {
            const body = doc.getSection(sec);
            if (body !== null) {
                sections[sec] = canonicalizeCheckboxMarkers(body.trim());
            }
        }
    }

    return {
        ...(id !== undefined ? { id } : {}),
        ...(name !== undefined ? { name } : {}),
        sections,
    };
}

/**
 * Detailed variant of {@link computeProofInputFingerprint} that also returns the raw
 * git-tree SHA-1 the composite digest folds in. Diagnostics (e.g. coverage
 * certification stale-tree refusals) diff two tree SHAs to NAME the drifted paths
 * instead of reporting a bare digest mismatch.
 */
export async function computeProofInputFingerprintDetailed(
    options: ComputeProofInputOptions = {},
): Promise<{ fingerprint: string; gitTree: string }> {
    const cwd = options.cwd ?? process.cwd();
    const gitTree = await createGitAlternateTree(
        cwd,
        options.excludeGlobs ?? DEFAULT_EXCLUDE_GLOBS,
        options.processExecutor,
        options.fileSystem,
    );

    let task: TaskProofData | undefined;
    if (options.taskContent !== undefined) {
        task = extractTaskProofData(options.taskContent);
    }

    let feature: FeatureProofData | undefined;
    if (options.featureContent !== undefined) {
        feature = extractFeatureProofData(options.featureContent);
    }

    const canonical = canonicalJsonStringify({
        gitTree,
        ...(task !== undefined ? { task } : {}),
        ...(feature !== undefined ? { feature } : {}),
        ...(options.learningsContent !== undefined ? { learnings: options.learningsContent } : {}),
    });

    const hash = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
    return { fingerprint: `sha256:${hash}`, gitTree };
}

/**
 * Computes canonical composite SHA-256 fingerprint over git working tree, task spec, and feature spec.
 *
 * @param options - Fingerprint options including optional task/feature contents and custom excludes.
 * @returns Composite SHA-256 fingerprint string (`sha256:<hex>`).
 * @throws ProofCaptureError when the git-tree half cannot be captured - no digest is derived from a
 * failed capture (task 0751 R1: an empty string no longer doubles as both "no tree" and "failed").
 */
export async function computeProofInputFingerprint(options: ComputeProofInputOptions = {}): Promise<string> {
    return (await computeProofInputFingerprintDetailed(options)).fingerprint;
}

/**
 * Proof input fingerprint namespace.
 */
export const ProofInputFingerprint = {
    compute: computeProofInputFingerprint,
};
