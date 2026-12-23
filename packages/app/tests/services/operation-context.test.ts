/**
 * G85 task 1685 — the operation call context: resolve, inherit and parent rules.
 */
import { describe, expect, test } from 'bun:test';
import {
    OPERATION_ORIGINS,
    OperationContextSchema,
    parseOperationContext,
    resolveOperationContext,
} from '../../src/services/operation-context';

const INHERITED = {
    operationId: 'op-inherited-1',
    op: 'task.run',
    target: '1234',
    origin: 'a2a' as const,
    caller: 'proj-coder',
};

describe('1685 — a fresh context carries the call identity', () => {
    test('with nothing inherited the context carries a new id and the caller facts', () => {
        const ctx = resolveOperationContext({ op: 'task.run', target: '1234', origin: 'cli', caller: 'cli' });
        expect(ctx.op).toBe('task.run');
        expect(ctx.target).toBe('1234');
        expect(ctx.origin).toBe('cli');
        expect(ctx.caller).toBe('cli');
        expect(ctx.operationId).not.toBe('');
        expect(ctx.parentOperationId).toBeUndefined();
        expect(OperationContextSchema.safeParse(ctx).success).toBe(true);
    });

    test('the declared origin vocabulary is closed', () => {
        expect([...OPERATION_ORIGINS]).toEqual(['cli', 'rest', 'mcp', 'a2a', 'gtd']);
    });
});

describe('1685 — inheritance (R4)', () => {
    test('the same operation on the same target reuses the inherited operation id', () => {
        const ctx = resolveOperationContext({
            op: 'task.run',
            target: '1234',
            origin: 'cli',
            caller: 'cli',
            inherited: JSON.stringify(INHERITED),
        });
        expect(ctx.operationId).toBe('op-inherited-1');
        expect(ctx.origin).toBe('a2a');
        expect(ctx.caller).toBe('proj-coder');
        expect(ctx.parentOperationId).toBeUndefined();
    });

    test('any other operation mints its own id and records the inherited id as its parent', () => {
        const ctx = resolveOperationContext({
            op: 'task.run',
            target: '9999',
            origin: 'cli',
            caller: 'cli',
            inherited: JSON.stringify(INHERITED),
        });
        expect(ctx.operationId).not.toBe('op-inherited-1');
        expect(ctx.parentOperationId).toBe('op-inherited-1');
        expect(ctx.target).toBe('9999');

        const otherOp = resolveOperationContext({
            op: 'task.verify',
            target: '1234',
            origin: 'cli',
            caller: 'cli',
            inherited: JSON.stringify(INHERITED),
        });
        expect(otherOp.operationId).not.toBe('op-inherited-1');
        expect(otherOp.parentOperationId).toBe('op-inherited-1');
    });

    test('a malformed inherited value is ignored with a warning and a fresh id is minted', () => {
        const warnings: string[] = [];
        const ctx = resolveOperationContext({
            op: 'task.run',
            target: '1234',
            origin: 'cli',
            caller: 'cli',
            inherited: 'not-json',
            warn: (message) => warnings.push(message),
        });
        expect(ctx.operationId).not.toBe('op-inherited-1');
        expect(ctx.parentOperationId).toBeUndefined();
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain('SPUR_OPERATION');
        // The inherited value is caller-controlled: it is never echoed into a log.
        expect(warnings[0]).not.toContain('not-json');
    });
});

describe('1685 — parsing stored values', () => {
    test('a valid context parses, an empty or malformed one reads null', () => {
        expect(parseOperationContext(JSON.stringify(INHERITED))?.operationId).toBe('op-inherited-1');
        expect(parseOperationContext(null)).toBeNull();
        expect(parseOperationContext('')).toBeNull();
        expect(parseOperationContext('{broken')).toBeNull();
        expect(parseOperationContext(JSON.stringify({ operationId: 'x' }))).toBeNull();
    });
});
