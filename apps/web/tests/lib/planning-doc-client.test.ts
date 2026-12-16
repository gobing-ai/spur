import { afterEach, describe, expect, test } from 'bun:test';
import { loadPlanningDocContent, loadPlanningDocFiles } from '../../src/lib/planning-doc-client';
import { resetFetchForTesting, setFetchForTesting } from '../../src/lib/rpc-client';

function jsonResponse(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

function setFetch(handler: (req: Request) => Response): void {
    setFetchForTesting(((req: Request) => Promise.resolve(handler(req))) as unknown as typeof fetch);
}

afterEach(() => {
    resetFetchForTesting();
});

describe('planning-doc-client', () => {
    test('dispatches plan and design list/show calls over the shared oRPC client', async () => {
        setFetch((req) => {
            if (req.url.includes('/plans/file')) {
                return jsonResponse(200, { ok: true, path: 'docs/plans/a.md', title: 'A', content: '# A' });
            }
            if (req.url.includes('/designs/file')) {
                return jsonResponse(200, { ok: true, path: 'DESIGN.md', title: 'Design', content: '# Design' });
            }
            if (req.url.includes('/plans')) {
                return jsonResponse(200, {
                    files: [{ id: '1', name: 'a.md', path: 'docs/plans/a.md', title: 'A', category: 'plan' }],
                    total: 1,
                });
            }
            return jsonResponse(200, {
                files: [{ id: '2', name: 'DESIGN.md', path: 'DESIGN.md', title: 'Design', category: 'root' }],
                total: 1,
            });
        });

        expect(await loadPlanningDocFiles('plan')).toHaveLength(1);
        expect(await loadPlanningDocFiles('design')).toHaveLength(1);
        expect((await loadPlanningDocContent('plan', 'docs/plans/a.md')).title).toBe('A');
        expect((await loadPlanningDocContent('design', 'DESIGN.md')).title).toBe('Design');
    });

    test('throws descriptive errors on malformed shapes and transport failures', async () => {
        setFetch(() => jsonResponse(200, { files: null }));
        await expect(loadPlanningDocFiles('plan')).rejects.toThrow(/plan files/);

        setFetch(() => jsonResponse(404, { error: 'Not found' }));
        await expect(loadPlanningDocContent('design', 'missing.md')).rejects.toThrow(/404/);
    });
});
