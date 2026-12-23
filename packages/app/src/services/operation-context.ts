import { z } from 'zod';

/**
 * The one operation call context (feature G85, ADR-163, §6.2).
 *
 * `{ operationId, op, target, origin, caller, idempotencyKey?, parentOperationId? }`. It is
 * lineage, not authorization: claims, tokens and write fences still decide access. Children
 * receive it in one environment variable, `SPUR_OPERATION`; the same operation on the same target
 * reuses the inherited ID, any other operation records the inherited ID as `parentOperationId`.
 */

/** The surfaces an operation call can originate from. */
export const OPERATION_ORIGINS = ['cli', 'rest', 'mcp', 'a2a', 'gtd'] as const;

/** Where a call started. */
export type OperationOrigin = (typeof OPERATION_ORIGINS)[number];

/** The one operation call context. */
export interface OperationContext {
    operationId: string;
    /** The operation id, e.g. `task.run`. */
    op: string;
    /** The target the operation acts on (a WBS, a feature id). */
    target: string;
    origin: OperationOrigin;
    /** Who started the call (principal id, member id, `operator`). */
    caller: string;
    idempotencyKey?: string;
    parentOperationId?: string;
}

/** The persisted/inherited JSON shape. */
export const OperationContextSchema = z
    .object({
        operationId: z.string().min(1),
        op: z.string().min(1),
        target: z.string().min(1),
        origin: z.enum(OPERATION_ORIGINS),
        caller: z.string().min(1),
        idempotencyKey: z.string().min(1).optional(),
        parentOperationId: z.string().min(1).optional(),
    })
    .strict();

/** Parse one inherited value (the `SPUR_OPERATION` variable or a stored payload); null when malformed. */
export function parseOperationContext(raw: string | null | undefined): OperationContext | null {
    if (raw === null || raw === undefined || raw.trim() === '') return null;
    try {
        const parsed = OperationContextSchema.safeParse(JSON.parse(raw));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

/** Arguments for {@link resolveOperationContext}. */
export interface ResolveOperationContextInput {
    op: string;
    target: string;
    origin: OperationOrigin;
    caller: string;
    /** The `SPUR_OPERATION` value inherited from the caller process, when any. */
    inherited?: string | null;
    /** Warning sink for a malformed inherited value (ignored, never blocking). */
    warn?: (message: string) => void;
}

/**
 * Resolve one operation context at a start boundary.
 *
 * The same `op` on the same `target` reuses the inherited operation ID; any other operation mints
 * its own ID and records the inherited one as `parentOperationId`. A malformed inherited value is
 * ignored with a warning and a fresh ID is minted.
 */
export function resolveOperationContext(input: ResolveOperationContextInput): OperationContext {
    const inherited = parseOperationContext(input.inherited);
    if (
        inherited === null &&
        input.inherited !== undefined &&
        input.inherited !== null &&
        input.inherited.trim() !== ''
    ) {
        input.warn?.(`ignoring malformed SPUR_OPERATION value (${input.inherited}); minting a fresh operation id`);
    }
    if (inherited === null) {
        return {
            operationId: crypto.randomUUID(),
            op: input.op,
            target: input.target,
            origin: input.origin,
            caller: input.caller,
        };
    }
    if (inherited.op === input.op && inherited.target === input.target) {
        return { ...inherited, op: input.op, target: input.target };
    }
    return {
        operationId: crypto.randomUUID(),
        op: input.op,
        target: input.target,
        origin: inherited.origin,
        caller: inherited.caller,
        parentOperationId: inherited.operationId,
    };
}
