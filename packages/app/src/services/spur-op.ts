import { z } from 'zod';
import { GIT_OBJECT_ID } from './remote-writer-receipt';

/**
 * The typed fleet operation envelope (feature G84, ADR-161).
 *
 * A2A carries human text and typed data parts; before this module every dispatch was text, so a
 * receiver had to read an English instruction and a sender could pin neither an action nor an
 * instance. A SpurOp is the typed input that matches the typed outputs already on the wire
 * (`spur.delegation-result/v1`, `spur.handoff/v1`): one closed `(type, action)` registry keyed to an
 * existing `/sp:dev-*` command, rendered by the receiver into the ordinary inbox body so every
 * existing drain, receipt and replay path keeps working unchanged.
 *
 * Nothing durable lives here. The inbox row stores the op JSON beside the rendered body
 * (`inbox_messages.op`, migration 0064); this module owns vocabulary, validation and rendering.
 */

/** The envelope schema id carried in `SpurOp.schema`. */
export const SPUR_OP_SCHEMA_ID = 'spur.op/v1';

/** The A2A data-part media type a SpurOp travels under. */
export const SPUR_OP_MEDIA_TYPE = 'application/vnd.spur.op+json';

/** The operation families a SpurOp may name. */
export const SPUR_OP_TYPES = ['task', 'feature', 'stage'] as const;

/** One operation family — the first half of a registry key. */
export type SpurOpType = (typeof SPUR_OP_TYPES)[number];

/**
 * What executing a row may change. `code` mutates the working tree, `corpus` mutates task/feature
 * records, `none` observes only — task 1581 derives its remote write fencing from this class.
 */
export type SpurOpMutation = 'none' | 'corpus' | 'code';

/**
 * The corpus fact that decides a row is done (task 1582 evaluates it). An A2A terminal task state
 * means only that the member's turn ended; these conditions are read from Spur's own records.
 */
export type SpurOpDone =
    | 'task-done'
    | 'task-ready'
    | 'verify-pass'
    | 'review-written'
    | 'feature-refined'
    | 'stage-result';

/** One declared payload flag and the command token it renders to. */
export type SpurOpFlag =
    | { kind: 'boolean'; token: string }
    | { kind: 'enum'; token: string; values: readonly string[] };

/** One registry row: a closed `(type, action)` and the command it renders to. */
export interface SpurOpRow {
    type: SpurOpType;
    action: string;
    /** The slash command template; `{id}` is substituted with the op id. */
    command: string;
    /** Declared payload flags, in render order. An undeclared flag is refused. */
    flags: Readonly<Record<string, SpurOpFlag>>;
    /** Declared workflow-var names. An undeclared var is refused. */
    vars: readonly string[];
    mutation: SpurOpMutation;
    done: SpurOpDone;
    /** Fleet role for project-addressed operations without a pin. */
    role?: 'coder' | 'planner' | 'reviewer';
    /** Pipeline-internal rows are refused on the inbound HTTP route (task 1580 R4). */
    internal?: true;
}

/** The per-type id pattern; `stage` ids are pipeline-owned and unchecked. */
const ID_PATTERNS: Readonly<Partial<Record<SpurOpType, RegExp>>> = {
    task: /^\d{4}$/,
    feature: /^[A-Z]+\d+$/,
};

/**
 * The one closed registry (ADR-161). A new row is a public surface: adding one needs operator
 * consent, and nothing here extends itself dynamically.
 */
export const SPUR_OP_REGISTRY: readonly SpurOpRow[] = [
    {
        type: 'task',
        action: 'run',
        command: '/sp:dev-run {id} --auto',
        flags: { continue: { kind: 'boolean', token: '--continue' } },
        vars: ['deferFeatureSync', 'gtdWriterBase', 'gtdWriterBinding', 'gtdWriterReviewer'],
        mutation: 'code',
        done: 'task-done',
        role: 'coder',
    },
    {
        type: 'task',
        action: 'refine',
        command: '/sp:dev-refine {id} --auto',
        flags: { depth: { kind: 'enum', token: '--depth', values: ['standard', 'ready'] } },
        vars: [],
        mutation: 'corpus',
        done: 'task-ready',
        role: 'planner',
    },
    {
        type: 'task',
        action: 'verify',
        command: '/sp:dev-verify {id}',
        flags: {},
        vars: [],
        mutation: 'corpus',
        done: 'verify-pass',
        role: 'reviewer',
    },
    {
        type: 'task',
        action: 'review',
        command: '/sp:dev-review {id}',
        flags: {},
        vars: [],
        mutation: 'corpus',
        done: 'review-written',
        role: 'reviewer',
    },
    {
        type: 'feature',
        action: 'refine',
        command: '/sp:dev-refine --all --feature {id} --auto',
        flags: { depth: { kind: 'enum', token: '--depth', values: ['standard', 'ready'] } },
        vars: [],
        mutation: 'corpus',
        done: 'feature-refined',
        role: 'planner',
    },
    {
        // Internal: declared so stage dispatch (task 1583) has a row, refused over HTTP (R4).
        type: 'stage',
        action: 'run',
        command: '',
        flags: {},
        vars: [],
        mutation: 'code',
        done: 'stage-result',
        internal: true,
    },
];

/** The row for one key, or undefined when the pair is unregistered. */
export function findSpurOpRow(type: string, action: string): SpurOpRow | undefined {
    return SPUR_OP_REGISTRY.find((row) => row.type === type && row.action === action);
}

/** The payload a SpurOp may carry. Flags and vars are refused unless the row declares them. */
export const SpurOpPayloadSchema = z
    .object({
        flags: z.record(z.string(), z.union([z.boolean(), z.string()])).optional(),
        vars: z.record(z.string(), z.string()).optional(),
        /** A stage row's work item, carried instead of a local sidecar path (task 1583). */
        workItem: z.record(z.string(), z.unknown()).optional(),
    })
    .strict();

/** The `spur.op/v1` envelope. No `project`, request id or status: the route and A2A carry them. */
export const SpurOpSchema = z
    .object({
        schema: z.literal(SPUR_OP_SCHEMA_ID),
        /** A pinned target (member id or peer alias); absent means the sender lets the fleet pick. */
        to: z.string().min(1).optional(),
        type: z.string().min(1),
        id: z.string().min(1),
        action: z.string().min(1),
        payload: SpurOpPayloadSchema.optional(),
    })
    .strict();

/** One validated operation envelope. */
export type SpurOp = z.infer<typeof SpurOpSchema>;

/** Why a payload was refused. Both codes are stable: a sender may branch on them. */
export type SpurOpRefusalCode = 'op.unregistered' | 'op.invalid';

/** A refusal: nothing is enqueued and nothing is persisted. */
export interface SpurOpRefusal {
    ok: false;
    code: SpurOpRefusalCode;
    reason: string;
}

/** The validation result: the normalized op, or the refusal that stopped it. */
export type SpurOpValidation = { ok: true; op: SpurOp } | SpurOpRefusal;

/**
 * Validate one envelope against the registry and its declared payload.
 *
 * Refusals are ordered so the reason names the most useful fact: an unknown pair first (the row
 * decides every later check), then the shape, then the row's declared flags, vars and id pattern.
 */
export function validateSpurOp(input: unknown): SpurOpValidation {
    const refused = (reason: string, code: SpurOpRefusalCode = 'op.invalid'): SpurOpRefusal => ({
        ok: false,
        code,
        reason,
    });
    const parsed = SpurOpSchema.safeParse(input);
    if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return refused(
            issue === undefined ? 'payload does not match spur.op/v1' : `${issue.path.join('.')}: ${issue.message}`,
        );
    }
    const op = parsed.data;
    const row = findSpurOpRow(op.type, op.action);
    if (row === undefined) return refused(`unregistered operation ${op.type}.${op.action}`, 'op.unregistered');
    const pattern = ID_PATTERNS[row.type];
    if (pattern !== undefined && !pattern.test(op.id)) {
        return refused(`id "${op.id}" does not match the ${row.type} pattern ${pattern.source}`);
    }
    for (const [name, value] of Object.entries(op.payload?.flags ?? {})) {
        const declaration = row.flags[name];
        if (declaration === undefined) return refused(`flag "${name}" is not declared by ${op.type}.${op.action}`);
        if (declaration.kind === 'boolean' && typeof value !== 'boolean') {
            return refused(`flag "${name}" must be a boolean`);
        }
        if (declaration.kind === 'enum' && (typeof value !== 'string' || !declaration.values.includes(value))) {
            return refused(`flag "${name}" must be one of ${declaration.values.join(', ')}`);
        }
    }
    for (const name of Object.keys(op.payload?.vars ?? {})) {
        if (!row.vars.includes(name)) return refused(`var "${name}" is not declared by ${op.type}.${op.action}`);
    }
    const vars = op.payload?.vars;
    if (
        vars !== undefined &&
        Object.keys(vars).some((name) => name.startsWith('gtdWriter')) &&
        (!GIT_OBJECT_ID.test(vars.gtdWriterBase ?? '') ||
            !/^[a-f0-9]{64}$/.test(vars.gtdWriterBinding ?? '') ||
            !vars.gtdWriterReviewer)
    )
        return refused('GTD writer requests require a full base commit, binding digest and reviewer');
    return { ok: true, op };
}

/** The fleet write-lane instruction, byte-identical to the line GTD emits today. */
const FLEET_VARS_INSTRUCTION =
    'Fleet write lane: set workflow vars {VARS}. Do not sync the shared feature in this lane; the ' +
    'serialized integration queue owns feature sync after landing.';

/**
 * Render one validated op into the inbox body the receiving member executes.
 *
 * The sender's text part is display only: execution reads this rendering, so a sender cannot smuggle
 * a different command beside a valid op. Validation is the caller's contract — an op that failed
 * {@link validateSpurOp} is never rendered.
 */
export function renderSpurOp(op: SpurOp): string {
    const row = findSpurOpRow(op.type, op.action);
    if (row === undefined) throw new Error(`unregistered operation ${op.type}.${op.action}`);
    let command = row.command.replace('{id}', op.id);
    for (const [name, declaration] of Object.entries(row.flags)) {
        const value = op.payload?.flags?.[name];
        if (value === undefined) continue;
        if (declaration.kind === 'boolean') {
            if (value === true) command += ` ${declaration.token}`;
            continue;
        }
        command += ` ${declaration.token} ${String(value)}`;
    }
    const vars = op.payload?.vars ?? {};
    const names = Object.keys(vars).filter((name) => !name.startsWith('gtdWriter'));
    if (names.length > 0) {
        const rendered = names.map((name) => `${name}: ${JSON.stringify(vars[name])}`).join(', ');
        command += `\n${FLEET_VARS_INSTRUCTION.replace('{VARS}', `{${rendered}}`)}`;
    }
    if (vars.gtdWriterBase !== undefined) {
        command += '\nCommit the completed task in the current writer worktree. Leave the worktree clean.';
    }
    return command;
}

/** The Agent Card skill id one accepted row advertises (`spur.op:<type>.<action>`). */
export function opSkillId(row: SpurOpRow): string {
    return `spur.op:${row.type}.${row.action}`;
}

/**
 * Whether a member's `accepts` allowlist takes this row (task 1581 R2).
 *
 * Absent means "every registered row" — today's fleets keep working. Globs match the
 * `<type>.<action>` key, so `task.*` survives new actions and a bitmask would not.
 */
export function acceptsRow(accepts: readonly string[] | undefined, row: SpurOpRow): boolean {
    if (accepts === undefined || accepts.length === 0) return true;
    const key = `${row.type}.${row.action}`;
    return accepts.some((pattern) => new Bun.Glob(pattern).match(key));
}

/**
 * Refuse a declaration whose `accepts` entry names no registered row (task 1581 R2).
 *
 * A glob is checked by matching every registry key: a declaration that can never match is a
 * configuration error, not an empty allowlist, so it fails load instead of silently accepting
 * (or silently refusing) work.
 */
export function validateAcceptGlobs(accepts: readonly string[] | undefined): string | null {
    for (const pattern of accepts ?? []) {
        const glob = new Bun.Glob(pattern);
        if (!SPUR_OP_REGISTRY.some((row) => glob.match(`${row.type}.${row.action}`))) {
            return `accepts entry "${pattern}" matches no registered SpurOp (${SPUR_OP_REGISTRY.map(
                (row) => `${row.type}.${row.action}`,
            ).join(', ')})`;
        }
    }
    return null;
}

/**
 * The write shape a row implies, for the cross-machine admission check (task 1581 R5).
 *
 * `code` rows need a fenced tree; anything else is read-only work an unfenced peer may take. Local
 * in-project sends never derive this, so a non-lane GTD `task.run` keeps working.
 */
export function workForRow(row: SpurOpRow): { requireDiff: true } | undefined {
    return row.mutation === 'code' ? { requireDiff: true } : undefined;
}

/** The stored op JSON, or null when the row carries none (or the column is unreadable). */
export function parseStoredSpurOp(raw: string | null): SpurOp | null {
    if (raw === null || raw === '') return null;
    try {
        const parsed = JSON.parse(raw) as SpurOp;
        return typeof parsed.type === 'string' && typeof parsed.id === 'string' && typeof parsed.action === 'string'
            ? parsed
            : null;
    } catch {
        return null;
    }
}

/** The corpus readers one done evaluation needs (task 1582). Injected so this module owns no I/O. */
export interface SpurOpDoneDeps {
    /** The task's current corpus status, or null when it does not resolve. */
    taskStatus(wbs: string): Promise<string | null>;
    /** True when the task passes its structural check as `todo` (the refine done condition). */
    taskReady(wbs: string): Promise<boolean>;
    /** True when the task's verdict artifact reads PASS. */
    verdictPass(wbs: string): Promise<boolean>;
    /** True when the task's `## Review` section is written (not a placeholder). */
    reviewWritten(wbs: string): Promise<boolean>;
    /** True when the feature still has a task in `backlog`. */
    featureHasBacklog(featureId: string): Promise<boolean>;
}

/** The evaluation outcome. `detail` always names the corpus fact that decided it. */
export interface SpurOpDoneResult {
    done: boolean;
    detail: string;
}

/**
 * Evaluate one op's done condition from Spur's own records (task 1582 R1).
 *
 * An A2A terminal task state means only that the member's turn ended. This is the one place the
 * corpus decides: a `task.run` requires `done` and a PASS verdict, a `task.verify` requires a PASS
 * verdict, and so on per the row's `done` condition. Evaluation never fails open — an error or an
 * unreadable input is `done: false` with the reason as detail.
 */
export async function evaluateSpurOpDone(op: SpurOp, deps: SpurOpDoneDeps): Promise<SpurOpDoneResult> {
    const row = findSpurOpRow(op.type, op.action);
    if (row === undefined) return { done: false, detail: `unregistered operation ${op.type}.${op.action}` };
    try {
        switch (row.done) {
            case 'task-done': {
                const status = await deps.taskStatus(op.id);
                const detail = `task ${op.id} status ${status ?? 'not found'}`;
                if (status !== 'done') return { done: false, detail };
                const pass = await deps.verdictPass(op.id);
                return { done: pass, detail: `${detail}, verdict ${pass ? 'PASS' : 'not PASS'}` };
            }
            case 'task-ready': {
                const ready = await deps.taskReady(op.id);
                return {
                    done: ready,
                    detail: `task ${op.id} ${ready ? 'passes' : 'fails'} its structural check as todo`,
                };
            }
            case 'verify-pass': {
                const pass = await deps.verdictPass(op.id);
                return { done: pass, detail: `task ${op.id} verdict ${pass ? 'PASS' : 'not PASS'}` };
            }
            case 'review-written': {
                const written = await deps.reviewWritten(op.id);
                return { done: written, detail: `task ${op.id} Review ${written ? 'written' : 'not written'}` };
            }
            case 'feature-refined': {
                const backlog = await deps.featureHasBacklog(op.id);
                return {
                    done: !backlog,
                    detail: `feature ${op.id} ${backlog ? 'still has backlog tasks' : 'has no backlog tasks'}`,
                };
            }
            default:
                // stage.run: the parent pipeline's own guard owns completion, so there is nothing
                // this evaluator may claim.
                return { done: false, detail: `${op.type}.${op.action} completion is owned by its pipeline` };
        }
    } catch (error) {
        return {
            done: false,
            detail: `done evaluation failed: ${error instanceof Error ? error.message : String(error)}`,
        };
    }
}
