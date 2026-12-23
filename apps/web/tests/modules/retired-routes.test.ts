import { expect, test } from 'bun:test';
import { hostReservedModules } from '../../scripts/host-inventory';
import { RETIRED_ROUTES } from '../../src/router';

for (const [search, expected] of [
    ['', '/board/settings/general'],
    ['?tab=summary', '/board/settings/general'],
    ['?tab=mcp', '/board/observability?tab=mcp'],
    [
        '?tab=a2a&a2a.member=peer&a2a.threadId=one&other=no',
        '/board/observability?tab=a2a&a2a.member=peer&a2a.threadId=one',
    ],
    ['?tab=unknown', '/board/settings/general'],
    [
        '?tab=a2a&a2a.members=one&a2a.members=two&a2a.since=2026-12-22T00%3A00%3A00Z',
        '/board/observability?tab=a2a&a2a.members=one&a2a.members=two&a2a.since=2026-12-22T00%3A00%3A00Z',
    ],
] as const) {
    test(`retired integrations route ${search}`, () => {
        const target = RETIRED_ROUTES.find((route) => route.from === 'integrations')?.to;
        expect(typeof target === 'function' ? target(search) : target).toBe(expected);
    });
}

test('the retired module identity stays reserved in the generated manifest', () => {
    expect(hostReservedModules().filter((module) => module.id === 'integrations')).toEqual([
        { id: 'integrations', route: 'integrations', retired: true, redirectTo: '/board/settings/general' },
    ]);
});
