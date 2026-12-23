import { describe, expect, test } from 'bun:test';
import {
    a2aTimelineInput,
    assignLanes,
    decodeA2aFilters,
    encodeA2aFilters,
    type InboxRow,
    LANE_CAP,
    mergeTimelinePages,
    OVERFLOW_LANE,
} from '../../../src/modules/observability/a2a-sequence-model';

function row(over: Partial<InboxRow> & { id: string }): InboxRow {
    return {
        fromId: 'operator',
        toId: 'proj-coder',
        body: 'body',
        kind: 'chat',
        status: 'queued',
        attempts: 0,
        error: null,
        claimedAt: null,
        deliveredAt: null,
        readAt: null,
        inReplyTo: null,
        threadId: over.id,
        requestKey: null,
        contextId: null,
        taskId: null,
        parentRunId: null,
        createdAt: 1_000,
        ...over,
    };
}

describe('1454 — lane assignment (R1)', () => {
    test('arrows follow (createdAt, id) and lanes rank by first appearance', () => {
        const assignment = assignLanes([
            row({ id: 'm3', fromId: 'proj-coder', toId: 'operator', createdAt: 300 }),
            row({ id: 'm1', fromId: 'operator', toId: 'proj-coder', createdAt: 100 }),
            row({ id: 'm2', fromId: 'proj-coder', toId: 'proj-peer', createdAt: 200 }),
        ]);
        expect(assignment.arrows.map((arrow) => arrow.id)).toEqual(['m1', 'm2', 'm3']);
        // `operator` appears first (m1's sender), then `proj-coder`, then `proj-peer`.
        expect(assignment.lanes).toEqual(['operator', 'proj-coder', 'proj-peer']);
        expect(assignment.overflow).toEqual([]);
        expect(assignment.arrows[1]).toEqual({
            id: 'm2',
            fromLane: 'proj-coder',
            toLane: 'proj-peer',
            depth: 0,
            self: false,
        });
    });

    test('two rows written in the same millisecond order by id, not by input position', () => {
        const assignment = assignLanes([
            row({ id: 'b', fromId: 'proj-coder', toId: 'operator', createdAt: 500 }),
            row({ id: 'a', fromId: 'operator', toId: 'proj-coder', createdAt: 500 }),
        ]);
        expect(assignment.arrows.map((arrow) => arrow.id)).toEqual(['a', 'b']);
        expect(assignment.lanes).toEqual(['operator', 'proj-coder']);
    });

    test('a reply is indented under its thread, and a nested reply one level deeper', () => {
        const assignment = assignLanes([
            row({ id: 'root', fromId: 'operator', toId: 'proj-coder', createdAt: 100 }),
            row({
                id: 'reply',
                fromId: 'proj-coder',
                toId: 'operator',
                createdAt: 200,
                inReplyTo: 'root',
                threadId: 'root',
            }),
            row({
                id: 'nested',
                fromId: 'operator',
                toId: 'proj-coder',
                createdAt: 300,
                inReplyTo: 'reply',
                threadId: 'root',
            }),
            // A reply whose root is outside this page is still a reply: depth 1, never a root.
            row({ id: 'orphan', fromId: 'operator', toId: 'proj-coder', createdAt: 400, inReplyTo: 'elsewhere' }),
        ]);
        expect(assignment.arrows.map((arrow) => arrow.depth)).toEqual([0, 1, 2, 1]);
    });

    test('a self-message is one column and a loop, never an arc between two columns', () => {
        const assignment = assignLanes([row({ id: 'self', fromId: 'proj-coder', toId: 'proj-coder' })]);
        expect(assignment.lanes).toEqual(['proj-coder']);
        expect(assignment.arrows[0]).toEqual({
            id: 'self',
            fromLane: 'proj-coder',
            toLane: 'proj-coder',
            depth: 0,
            self: true,
        });
    });

    test('more than eight lifelines collapse into one `+N` column that loses nobody', () => {
        // Ten participants: `agent0` sends to `agent1` … `agent9`, so all ten own a lifeline.
        const rows = Array.from({ length: 9 }, (_, index) =>
            row({ id: `m${index}`, fromId: 'agent0', toId: `agent${index + 1}`, createdAt: 100 + index }),
        );
        const assignment = assignLanes(rows);
        expect(LANE_CAP).toBe(8);
        expect(assignment.lanes).toEqual([
            'agent0',
            'agent1',
            'agent2',
            'agent3',
            'agent4',
            'agent5',
            'agent6',
            'agent7',
        ]);
        expect(assignment.overflow).toEqual(['agent8', 'agent9']);
        // The arrows that touch an overflow address point at the collapsed column; no row is dropped.
        expect(assignment.arrows).toHaveLength(9);
        expect(assignment.arrows.filter((arrow) => arrow.toLane === OVERFLOW_LANE).map((arrow) => arrow.id)).toEqual([
            'm7',
            'm8',
        ]);
        // Expanded (an infinite cap) every participant owns a column and nothing overflows.
        const expanded = assignLanes(rows, Number.POSITIVE_INFINITY);
        expect(expanded.lanes).toHaveLength(10);
        expect(expanded.overflow).toEqual([]);
        expect(expanded.arrows.every((arrow) => arrow.toLane !== OVERFLOW_LANE)).toBe(true);
    });
});

describe('1454 — filter codec (R2)', () => {
    test('every filter round-trips through `a2a.`-prefixed params', () => {
        const filters = {
            members: ['proj-coder', 'proj-peer'],
            direction: 'out' as const,
            kind: 'request' as const,
            status: 'failed' as const,
            threadId: 'thread-9',
            since: '2026-11-25T00:00:00.000Z',
            until: '2026-11-26T00:00:00.000Z',
        };
        const params = encodeA2aFilters(filters);
        // Every key carries the prefix, so writing them cannot clobber another tab's params.
        expect([...params.keys()].every((key) => key.startsWith('a2a.'))).toBe(true);
        expect(params.getAll('a2a.members')).toEqual(['proj-coder', 'proj-peer']);
        expect(decodeA2aFilters(params)).toEqual(filters);
        // The same round-trip from a query string, as the view reads it out of `location.search`.
        expect(decodeA2aFilters(params.toString())).toEqual(filters);
    });

    test('unknown keys and unknown values are dropped, and other tabs params are never read', () => {
        expect(
            decodeA2aFilters('tab=a2a&a2a.kind=chat&a2a.bogus=1&a2a.status=nope&members=proj-coder&a2a.direction=in'),
        ).toEqual({ kind: 'chat', direction: 'in' });
        expect(decodeA2aFilters('')).toEqual({});
        expect(decodeA2aFilters('tab=summary')).toEqual({});
        // The unfiltered view encodes nothing at all.
        expect([...encodeA2aFilters({}).keys()]).toEqual([]);
        expect([...encodeA2aFilters({ members: [] }).keys()]).toEqual([]);
    });

    test('the procedure input maps the header window to epoch-ms bounds and passes every filter', () => {
        const input = a2aTimelineInput(
            {
                members: ['proj-peer'],
                direction: 'out',
                kind: 'chat',
                status: 'delivered',
                threadId: 't1',
                until: '2026-11-26T00:00:00.000Z',
            },
            new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        );
        expect(input.members).toEqual(['proj-peer']);
        expect(input.direction).toBe('out');
        expect(input.kind).toBe('chat');
        expect(input.status).toBe('delivered');
        expect(input.threadId).toBe('t1');
        expect(input.until).toBe(Date.parse('2026-11-26T00:00:00.000Z'));
        // A 24h window is an epoch-ms lower bound ~24h before now, never an ISO string on the wire.
        expect(typeof input.since).toBe('number');
        expect(Math.abs(Date.now() - (input.since ?? 0) - 24 * 60 * 60 * 1000)).toBeLessThan(60_000);
        expect(input.limit).toBeGreaterThan(0);
        // `all` is the unbounded read: no since at all.
        expect(a2aTimelineInput({}).since).toBeUndefined();
        // An explicit bound wins over the window, and a cursor rides along for paging.
        expect(
            a2aTimelineInput(
                { since: '2026-11-25T00:00:00.000Z' },
                new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
                { cursor: 'c1' },
            ),
        ).toMatchObject({
            since: Date.parse('2026-11-25T00:00:00.000Z'),
            cursor: 'c1',
        });
    });

    test('a fresh page merges over loaded rows without duplicating or reordering them', () => {
        const loaded = [row({ id: 'a', createdAt: 100 }), row({ id: 'b', createdAt: 200 })];
        const merged = mergeTimelinePages(
            [row({ id: 'b', createdAt: 200, status: 'delivered' }), row({ id: 'c', createdAt: 300 })],
            loaded,
        );
        expect(merged.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
        // The fresh copy of a row wins: the delivery the frame reported is what renders.
        expect(merged[1]?.status).toBe('delivered');
    });
});
