import { MarkdownDocument, normalizeTaskStatus, type TaskStatus } from '@gobing-ai/spur-domain';
import type { FileSystem } from '@gobing-ai/ts-runtime';
import { PlanningReadError } from '../errors';
import { taskMetadata } from './task-metadata';

/** One parsed task record owned by a single operation snapshot. */
export interface PlanningTaskRecord {
    wbs: string;
    name: string;
    status: TaskStatus;
    filePath: string;
    raw: string;
    document: MarkdownDocument;
    dependencies: string[];
    featureId: string | null;
    frontmatter: Record<string, unknown>;
}

/** One parsed feature record owned by a single operation snapshot. */
export interface PlanningFeatureRecord {
    id: string;
    name: string;
    status: string;
    priority: string;
    filePath: string;
    raw: string;
    document: MarkdownDocument;
    frontmatter: Record<string, unknown>;
}

/** A duplicate identifier retained as a diagnostic instead of a map overwrite. */
export interface PlanningDiagnostic {
    code: 'duplicate-wbs' | 'duplicate-feature-id';
    path: string;
    message: string;
}

/** Minimal task dependency/status snapshot for O(1) readiness & cycle checks. */
export interface PlanningTaskEdgeSnapshot {
    wbs: string;
    status: string;
    dependencies: string[];
}

/** Complete parsed inputs for one operation only; never retained on a service instance. */
export interface PlanningSnapshot {
    tasks: PlanningTaskRecord[];
    features: PlanningFeatureRecord[];
    tasksByWbs: Map<string, PlanningTaskRecord[]>;
    tasksByFeature: Map<string, PlanningTaskRecord[]>;
    dependenciesByWbs: Map<string, string[]>;
    /** Feature lookup by ID (O(1)); populated by {@link readPlanningSnapshot}. */
    featuresById?: Map<string, PlanningFeatureRecord[]>;
    /** Parent-WBS -> child task summaries (O(1) rollup check). */
    childIndex?: Map<string, Array<{ wbs: string; status: string }>>;
    /** WBS -> minimal edge snapshot for O(1) L4 readiness/cycle checks. */
    taskSnapshotByWbs?: Map<string, PlanningTaskEdgeSnapshot>;
    diagnostics: PlanningDiagnostic[];
    complete: boolean;
}

/** Refuse lifecycle derivation when duplicate identifiers make the snapshot ambiguous. */
export function assertPlanningSnapshotComplete(snapshot: PlanningSnapshot): void {
    if (snapshot.complete) return;
    const first = snapshot.diagnostics[0];
    throw new PlanningReadError(
        first?.path ?? 'planning snapshot',
        new Error(first?.message ?? 'incomplete or ambiguous planning inputs'),
    );
}

const TASK_FILE_RE = /^(\d{4})_.+\.md$/;
const FEATURE_FILE_RE = /^([A-Z][1-9]*)_(.+)\.md$/;
const SNAPSHOT_READ_CONCURRENCY = 32;

async function mapBounded<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
    if (items.length === 0) return [];
    const results = new Array<R>(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (true) {
            const index = next++;
            if (index >= items.length) return;
            results[index] = await fn(items[index] as T);
        }
    });
    await Promise.all(workers);
    return results;
}

function extractDepWbs(dependencies: readonly string[]): string[] {
    const out: string[] = [];
    for (const item of dependencies) {
        const match = /^(\d{4})/.exec(item.trim());
        if (match?.[1] !== undefined) out.push(match[1]);
    }
    return out;
}

async function readDirIfPresent(fs: FileSystem, dir: string): Promise<string[]> {
    try {
        return await fs.readDir(dir);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw new PlanningReadError(dir, error);
    }
}

/** Parse every selected file exactly once and retain duplicates explicitly, never as map overwrites. */
export async function readPlanningSnapshot(options: {
    fs: FileSystem;
    taskDirs: readonly string[];
    featuresDir?: string;
    /** When true, tolerate invalid task status strings in frontmatter (for corpus L1 checks). */
    tolerant?: boolean;
}): Promise<PlanningSnapshot> {
    const { fs, taskDirs, featuresDir, tolerant = false } = options;
    const tasks: PlanningTaskRecord[] = [];
    const features: PlanningFeatureRecord[] = [];
    const tasksByWbs = new Map<string, PlanningTaskRecord[]>();
    const tasksByFeature = new Map<string, PlanningTaskRecord[]>();
    const dependenciesByWbs = new Map<string, string[]>();
    const featuresById = new Map<string, PlanningFeatureRecord[]>();
    const childIndex = new Map<string, Array<{ wbs: string; status: string }>>();
    const taskSnapshotByWbs = new Map<string, PlanningTaskEdgeSnapshot>();
    const diagnostics: PlanningDiagnostic[] = [];
    const seen = new Set<string>();

    // Collect task candidates preserving folder & directory order, then read+parse in parallel.
    const taskEntries: Array<{ wbs: string; name: string; filePath: string }> = [];
    const taskDirListings = await Promise.all(taskDirs.map((dir) => readDirIfPresent(fs, dir)));
    for (let i = 0; i < taskDirs.length; i++) {
        const dir = taskDirs[i] as string;
        for (const name of taskDirListings[i] ?? []) {
            const match = TASK_FILE_RE.exec(name);
            const wbs = match?.[1];
            if (!wbs) continue;
            const filePath = `${dir}/${name}`;
            if (seen.has(filePath)) continue;
            seen.add(filePath);
            taskEntries.push({ wbs, name, filePath });
        }
    }

    const parsedTasks = await mapBounded(taskEntries, SNAPSHOT_READ_CONCURRENCY, async ({ wbs, name, filePath }) => {
        let raw: string;
        try {
            raw = await fs.readFile(filePath);
        } catch (error) {
            throw new PlanningReadError(filePath, error);
        }
        const frontmatter = (MarkdownDocument.parseFrontmatterOnly(raw) ?? {}) as Record<string, unknown>;
        const { status, featureId } = taskMetadata(frontmatter);
        const dependencies = Array.isArray(frontmatter.dependencies)
            ? frontmatter.dependencies.filter((dep): dep is string => typeof dep === 'string')
            : [];
        const rawStatus = (frontmatter.status as string | undefined) ?? 'backlog';
        const parentWbs =
            (frontmatter.parent_wbs as string | undefined) ?? (frontmatter['parent-wbs'] as string | undefined);
        let cachedDoc: MarkdownDocument | undefined;
        let normalizedStatus: TaskStatus;
        try {
            normalizedStatus = normalizeTaskStatus(status);
        } catch (error) {
            if (!tolerant) throw error;
            normalizedStatus = 'backlog';
        }
        const record: PlanningTaskRecord = {
            wbs,
            name: (frontmatter.name as string | undefined) ?? name,
            status: normalizedStatus,
            filePath,
            raw,
            get document(): MarkdownDocument {
                cachedDoc ??= MarkdownDocument.parse(raw, 'task');
                return cachedDoc;
            },
            dependencies,
            featureId: featureId ?? null,
            frontmatter,
        };
        return { record, rawStatus, parentWbs };
    });

    for (const { record, rawStatus, parentWbs } of parsedTasks) {
        const { wbs, filePath, dependencies, featureId } = record;
        tasks.push(record);
        let wbsBucket = tasksByWbs.get(wbs);
        if (wbsBucket === undefined) {
            wbsBucket = [record];
            tasksByWbs.set(wbs, wbsBucket);
        } else {
            wbsBucket.push(record);
            if (wbsBucket.length === 2) {
                diagnostics.push({
                    code: 'duplicate-wbs',
                    path: filePath,
                    message: `duplicate WBS ${wbs} appears in more than one registered task folder`,
                });
            }
        }
        if (!taskSnapshotByWbs.has(wbs)) {
            taskSnapshotByWbs.set(wbs, {
                wbs,
                status: rawStatus,
                dependencies: extractDepWbs(dependencies),
            });
        }
        if (parentWbs !== undefined && parentWbs !== '' && parentWbs !== wbs) {
            let kids = childIndex.get(parentWbs);
            if (kids === undefined) {
                kids = [];
                childIndex.set(parentWbs, kids);
            }
            kids.push({ wbs, status: rawStatus });
        }
        const existingDeps = dependenciesByWbs.get(wbs);
        if (existingDeps === undefined) {
            dependenciesByWbs.set(wbs, dependencies.length > 1 ? [...new Set(dependencies)] : [...dependencies]);
        } else if (dependencies.length > 0) {
            dependenciesByWbs.set(wbs, [...new Set([...existingDeps, ...dependencies])]);
        }
        if (featureId !== null) {
            let featBucket = tasksByFeature.get(featureId);
            if (featBucket === undefined) {
                featBucket = [record];
                tasksByFeature.set(featureId, featBucket);
            } else {
                featBucket.push(record);
            }
        }
    }

    if (featuresDir !== undefined) {
        const featureEntries: Array<{ id: string; slug: string; filePath: string }> = [];
        for (const name of await readDirIfPresent(fs, featuresDir)) {
            const match = FEATURE_FILE_RE.exec(name);
            const id = match?.[1];
            if (!id) continue;
            const filePath = `${featuresDir}/${name}`;
            if (seen.has(filePath)) continue;
            seen.add(filePath);
            featureEntries.push({ id, slug: match[2] ?? id, filePath });
        }

        const parsedFeatures = await mapBounded(
            featureEntries,
            SNAPSHOT_READ_CONCURRENCY,
            async ({ id, slug, filePath }) => {
                let raw: string;
                try {
                    raw = await fs.readFile(filePath);
                } catch (error) {
                    throw new PlanningReadError(filePath, error);
                }
                const frontmatter = (MarkdownDocument.parseFrontmatterOnly(raw) ?? {}) as Record<string, unknown>;
                let cachedDoc: MarkdownDocument | undefined;
                const feature: PlanningFeatureRecord = {
                    id,
                    name: (frontmatter.name as string | undefined) ?? slug,
                    status: (frontmatter.status as string | undefined) ?? 'backlog',
                    priority: (frontmatter.priority as string | undefined) ?? 'P2',
                    filePath,
                    raw,
                    get document(): MarkdownDocument {
                        cachedDoc ??= MarkdownDocument.parse(raw, 'feature');
                        return cachedDoc;
                    },
                    frontmatter,
                };
                return feature;
            },
        );

        for (const feature of parsedFeatures) {
            features.push(feature);
            let bucket = featuresById.get(feature.id);
            if (bucket === undefined) {
                bucket = [feature];
                featuresById.set(feature.id, bucket);
            } else {
                bucket.push(feature);
                if (bucket.length === 2) {
                    diagnostics.push({
                        code: 'duplicate-feature-id',
                        path: feature.filePath,
                        message: `duplicate feature id ${feature.id} appears in more than one feature file`,
                    });
                }
            }
        }
    }

    return {
        tasks,
        features,
        tasksByWbs,
        tasksByFeature,
        dependenciesByWbs,
        featuresById,
        childIndex,
        taskSnapshotByWbs,
        diagnostics,
        complete: diagnostics.length === 0,
    };
}
