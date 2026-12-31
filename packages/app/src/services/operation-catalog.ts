import { z } from 'zod';
import { transitionFeatureOperation } from './feature-transition-op';
import { transitionTaskOperation } from './task-transition-op';

/**
 * The one closed operation catalog (feature G85, ADR-163).
 *
 * Every surface — CLI, REST, MCP, A2A, GTD and the pipeline — exposes an operation by naming a
 * row here. A row owns the input/result schema, the effect class, the allowed surfaces and the
 * command text (agent-work) or handler (direct). `SPUR_OP_REGISTRY` is the `agent-work` slice of
 * this list; `spur-op.ts` remains the A2A wire form over those rows.
 *
 * Adding a row is a public-surface decision: the list is closed, never extended dynamically.
 */

/** The surfaces allowed to expose an operation. Closed. */
export type OperationSurface = 'cli' | 'rest' | 'mcp' | 'a2a' | 'gtd' | 'pipeline';

/** How an operation is executed: dispatched to a host (agent work) or run in-process (direct). */
export type OperationKind = 'agent-work' | 'direct';

/** Effects cover reads, corpus changes, working-tree changes and external actions such as publication. */
export type OperationEffect = 'read' | 'corpus' | 'code' | 'external';

/** Why an operation call was refused. All codes are stable: a caller may branch on them. */
export type OperationRefusalCode = 'op.unregistered' | 'op.invalid' | 'op.surface-denied';

/** A refusal: nothing ran, nothing was written. */
export interface OperationRefusal {
    ok: false;
    code: OperationRefusalCode;
    reason: string;
}

/** The corpus fact that decides an agent-work row is done (evaluated in `spur-op.ts`). */
export type OperationDone =
    | 'task-done'
    | 'task-ready'
    | 'verify-pass'
    | 'review-written'
    | 'external-decision'
    | 'feature-refined'
    | 'stage-result';

/** One declared payload flag and the command token it renders to. */
export type OperationFlag =
    | { kind: 'boolean'; token: string }
    | { kind: 'enum'; token: string; values: readonly string[] };

/** A direct operation's in-process handler. */
export type OperationHandler = (input: unknown, context: unknown, deps: unknown) => Promise<unknown>;

/** Fields shared by every row. */
interface OperationRowBase {
    /** The operation id, `<type>.<action>` (e.g. `task.run`). */
    id: string;
    kind: OperationKind;
    effect: OperationEffect;
    /** The caller input schema; a refusal names the operation or field. */
    input: z.ZodType;
    /** The result schema. */
    result: z.ZodType;
    /** Surfaces allowed to expose this operation. A row without `a2a` is internal. */
    surfaces: readonly OperationSurface[];
}

/** An agent-work row: dispatched to a host, subprocess or fleet executor. */
export interface AgentWorkOperationRow extends OperationRowBase {
    kind: 'agent-work';
    /** Operation family (first half of the id). */
    type: string;
    /** Operation action (second half of the id). */
    action: string;
    /** The slash command template; `{id}` is substituted with the target. */
    command: string;
    /** Declared payload flags, in render order. An undeclared flag is refused. */
    flags: Readonly<Record<string, OperationFlag>>;
    /** Declared workflow-var names. An undeclared var is refused. */
    vars: readonly string[];
    done: OperationDone;
    /** Fleet role for project-addressed operations without a pin. */
    role?: 'coder' | 'planner' | 'reviewer';
}

/** A direct row: handled in-process by an application service, never through the inbox. */
export interface DirectOperationRow extends OperationRowBase {
    kind: 'direct';
    /** The in-process handler. */
    handler?: OperationHandler;
}

/** One catalog row: the union on `kind`. */
export type OperationRow = AgentWorkOperationRow | DirectOperationRow;

/** Shared input schema for a targeted operation call (agent-work rows). */
const targetInputSchema = z
    .object({
        target: z.string().min(1),
        flags: z.record(z.string(), z.union([z.boolean(), z.string()])).optional(),
        vars: z.record(z.string(), z.string()).optional(),
    })
    .strict();

/** Shared result schema: every operation reports the id it created or acted on. */
const operationResultSchema = z.object({ operationId: z.string().min(1) }).passthrough();

/** A task-transition input: the target WBS and the status to move it to. */
const taskTransitionInputSchema = z
    .object({
        wbs: z.string().regex(/^\d{4}$/),
        toStatus: z.string().min(1),
        forceDone: z.boolean().optional(),
        reason: z.string().optional(),
        attemptToken: z.string().optional(),
    })
    .strict();

const taskTransitionResultSchema = z
    .object({
        kind: z.enum(['noop', 'transitioned']),
        wbs: z.string(),
        status: z.string(),
    })
    .passthrough();

/** A feature-transition input: the target feature and the status to move it to. */
const featureTransitionInputSchema = z
    .object({
        id: z.string().regex(/^[A-Z]+\d+$/),
        to: z.string().min(1),
        actor: z.string().optional(),
    })
    .strict();

const featureTransitionResultSchema = z
    .object({ fromStatus: z.string().optional(), toStatus: z.string().optional() })
    .passthrough();

/** The per-type id pattern; `stage` ids are pipeline-owned and unchecked. */
export const OPERATION_ID_PATTERNS: Readonly<Partial<Record<string, RegExp>>> = {
    task: /^\d{4}$/,
    feature: /^[A-Z]+\d+$/,
};

/**
 * The one closed catalog (ADR-163). Agent-work rows are the A2A fleet's SpurOp rows plus
 * `task.transition` as the direct pilot.
 */
export const OPERATION_CATALOG: readonly OperationRow[] = [
    {
        id: 'task.run',
        kind: 'agent-work',
        type: 'task',
        action: 'run',
        effect: 'code',
        input: targetInputSchema,
        result: operationResultSchema,
        surfaces: ['cli', 'rest', 'mcp', 'a2a', 'gtd', 'pipeline'],
        command: '/sp:dev-run {id} --auto',
        flags: { continue: { kind: 'boolean', token: '--continue' } },
        vars: ['deferFeatureSync', 'gtdWriterBase', 'gtdWriterBinding', 'gtdWriterReviewer'],
        done: 'task-done',
        role: 'coder',
    },
    {
        id: 'task.refine',
        kind: 'agent-work',
        type: 'task',
        action: 'refine',
        effect: 'corpus',
        input: targetInputSchema,
        result: operationResultSchema,
        surfaces: ['cli', 'rest', 'mcp', 'a2a', 'gtd', 'pipeline'],
        command: '/sp:dev-refine {id} --auto',
        flags: { depth: { kind: 'enum', token: '--depth', values: ['standard', 'ready'] } },
        vars: [],
        done: 'task-ready',
        role: 'planner',
    },
    {
        id: 'task.verify',
        kind: 'agent-work',
        type: 'task',
        action: 'verify',
        effect: 'corpus',
        input: targetInputSchema,
        result: operationResultSchema,
        surfaces: ['cli', 'rest', 'mcp', 'a2a', 'gtd', 'pipeline'],
        command: '/sp:dev-verify {id} --auto',
        flags: {},
        vars: [],
        done: 'verify-pass',
        role: 'reviewer',
    },
    {
        id: 'task.review',
        kind: 'agent-work',
        type: 'task',
        action: 'review',
        effect: 'corpus',
        input: targetInputSchema,
        result: operationResultSchema,
        surfaces: ['cli', 'rest', 'mcp', 'a2a', 'gtd', 'pipeline'],
        command: '/sp:dev-review --tasks {id} --auto',
        flags: {},
        vars: [],
        done: 'review-written',
        role: 'reviewer',
    },
    {
        // No sp command publishes; the approved member uses its own publishing tool.
        id: 'task.publish',
        kind: 'agent-work',
        type: 'task',
        action: 'publish',
        effect: 'external',
        input: targetInputSchema,
        result: operationResultSchema,
        surfaces: ['a2a'],
        command: 'Publish the approved result of task {id}.',
        flags: {},
        vars: [],
        done: 'external-decision',
    },
    {
        id: 'feature.refine',
        kind: 'agent-work',
        type: 'feature',
        action: 'refine',
        effect: 'corpus',
        input: targetInputSchema,
        result: operationResultSchema,
        surfaces: ['cli', 'rest', 'mcp', 'a2a', 'gtd', 'pipeline'],
        command: '/sp:dev-refine --all --feature {id} --auto',
        flags: { depth: { kind: 'enum', token: '--depth', values: ['standard', 'ready'] } },
        vars: [],
        done: 'feature-refined',
        role: 'planner',
    },
    {
        // Internal: declared so stage dispatch (task 1583) has a row, refused over HTTP (R4).
        id: 'stage.run',
        kind: 'agent-work',
        type: 'stage',
        action: 'run',
        effect: 'code',
        input: targetInputSchema,
        result: operationResultSchema,
        surfaces: ['pipeline'],
        command: '',
        flags: {},
        vars: [],
        done: 'stage-result',
    },
    {
        id: 'task.transition',
        kind: 'direct',
        effect: 'corpus',
        input: taskTransitionInputSchema,
        result: taskTransitionResultSchema,
        surfaces: ['cli', 'rest', 'mcp'],
        handler: transitionTaskOperation as unknown as OperationHandler,
    },
    {
        id: 'feature.transition',
        kind: 'direct',
        effect: 'corpus',
        input: featureTransitionInputSchema,
        result: featureTransitionResultSchema,
        surfaces: ['cli', 'rest', 'mcp'],
        handler: transitionFeatureOperation as unknown as OperationHandler,
    },
];

/** The row for one operation id, or undefined when the id is not catalogued. */
export function findOperation(id: string): OperationRow | undefined {
    return OPERATION_CATALOG.find((row) => row.id === id);
}

/** True when the row does not list the A2A surface (refused on the inbound HTTP route). */
export function operationIsInternal(row: OperationRow): boolean {
    return !row.surfaces.includes('a2a');
}

/**
 * Render an agent-work row's command with the target substituted for `{id}`, plus the declared
 * payload flags (in declaration order when given). Unknown operations throw: callers validate
 * through {@link findOperation} first.
 */
export function renderOperationCommand(
    id: string,
    target: string,
    payload?: { flags?: Readonly<Record<string, boolean | string>> },
): string {
    const row = findOperation(id);
    if (row === undefined || row.kind !== 'agent-work') throw new Error(`unregistered operation ${id}`);
    let command = row.command.replace('{id}', target);
    for (const [name, declaration] of Object.entries(row.flags)) {
        const value = payload?.flags?.[name];
        if (value === undefined) continue;
        if (declaration.kind === 'boolean') {
            if (value === true) command += ` ${declaration.token}`;
            continue;
        }
        command += ` ${declaration.token} ${String(value)}`;
    }
    return command;
}

/**
 * Whether the calling surface may expose this row. Returns the refusal to send, or null when the
 * surface is listed. The starter or handler calls this before any write.
 */
export function checkOperationSurface(row: OperationRow, surface: OperationSurface): OperationRefusal | null {
    if (row.surfaces.includes(surface)) return null;
    return {
        ok: false,
        code: 'op.surface-denied',
        reason: `operation ${row.id} is not exposed on surface ${surface}`,
    };
}
