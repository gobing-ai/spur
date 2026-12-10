registerHappyDom();

import { afterAll, describe, expect, test } from 'bun:test';
import { act, renderHook, waitFor } from '@testing-library/react';
import { resetFetchForTesting, setFetchForTesting } from '../../../src/lib/rpc-client';
import type { TaskSummary } from '../../../src/modules/task-kanban/types';
import { createRefresh, deriveSubtaskProgress, TaskStore, useTasks } from '../../../src/modules/task-kanban/useTasks';
import { registerHappyDom, teardownHappyDom } from '../../happy-dom';

describe('createRefresh', () => {
    test('success: sets tasks and clears error', async () => {
        const items: TaskSummary[] = [{ wbs: '0001', name: 'Test', status: 'todo', filePath: '/t/0001.md' }];
        const listFn = async () => ({ data: items });
        let tasks: TaskSummary[] = [];
        let error: Error | null = null;
        let loading = true;
        const refresh = createRefresh(
            listFn,
            (v) => {
                tasks = typeof v === 'function' ? v([]) : v;
            },
            (e) => {
                error = e;
            },
            (l) => {
                loading = l;
            },
        );
        await refresh();
        expect(tasks).toEqual(items);
        expect(error).toBeNull();
        expect(loading).toBe(false);
    });

    test('failure: sets error', async () => {
        const listFn = async () => {
            throw new Error('boom');
        };
        let error: Error | null = null;
        let loading = true;
        const refresh = createRefresh(
            listFn,
            () => {},
            (e) => {
                error = e;
            },
            (l) => {
                loading = l;
            },
        );
        await refresh();
        expect((error as Error | null)?.message).toBe('boom');
        expect(loading).toBe(false);
    });
});

describe('deriveSubtaskProgress (F72 R1)', () => {
    test('groups children by parentWbs and counts done', () => {
        const tasks: TaskSummary[] = [
            { wbs: '0002', name: 'a', status: 'done', parentWbs: '0001', filePath: '/t/0002.md' },
            { wbs: '0003', name: 'b', status: 'todo', parentWbs: '0001', filePath: '/t/0003.md' },
            { wbs: '0004', name: 'c', status: 'done', parentWbs: '0001', filePath: '/t/0004.md' },
            { wbs: '0005', name: 'd', status: 'wip', parentWbs: '0006', filePath: '/t/0005.md' },
        ];
        expect(deriveSubtaskProgress(tasks).get('0001')).toEqual({ done: 2, total: 3 });
        expect(deriveSubtaskProgress(tasks).get('0006')).toEqual({ done: 0, total: 1 });
        expect(deriveSubtaskProgress(tasks).get('0002')).toBeUndefined(); // not a parent
    });

    test('tasks without parentWbs join no group', () => {
        const tasks: TaskSummary[] = [
            { wbs: '0001', name: 'root', status: 'todo', filePath: '/t/0001.md' },
            { wbs: '0002', name: 'a', status: 'done', parentWbs: '0001', filePath: '/t/0002.md' },
        ];
        const map = deriveSubtaskProgress(tasks);
        expect(map.get('0001')).toEqual({ done: 1, total: 1 });
        expect(map.size).toBe(1);
    });
});

test('TaskStore derives subtask progress when its task state changes', () => {
    const store = new TaskStore(async () => ({ data: [] }));
    store.setTasks([
        { wbs: '0002', name: 'done child', status: 'done', parentWbs: '0001', filePath: '/t/0002.md' },
        { wbs: '0003', name: 'open child', status: 'todo', parentWbs: '0001', filePath: '/t/0003.md' },
    ]);
    expect(store.getState().subtaskProgress.get('0001')).toEqual({ done: 1, total: 2 });
});

describe('useTasks', () => {
    afterAll(teardownHappyDom);

    test('loads tasks from listFn', async () => {
        const listFn = async () => ({ data: [] });
        const { result } = renderHook(() => useTasks(listFn));
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.tasks).toEqual([]);
        expect(result.current.error).toBeNull();
    });

    test('loads tasks on mount', async () => {
        const items: TaskSummary[] = [{ wbs: '0001', name: 'Test', status: 'todo', filePath: '/t/0001.md' }];
        const listFn = async () => ({ data: items });
        const { result, unmount } = renderHook(() => useTasks(listFn));
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.tasks).toEqual(items);
        unmount(); // triggers useEffect cleanup (covers clearInterval)
    });

    test('exposes the derived subtask-progress map (F72 R1)', async () => {
        const items: TaskSummary[] = [
            { wbs: '0001', name: 'parent', status: 'todo', filePath: '/t/0001.md' },
            { wbs: '0002', name: 'a', status: 'done', parentWbs: '0001', filePath: '/t/0002.md' },
            { wbs: '0003', name: 'b', status: 'wip', parentWbs: '0001', filePath: '/t/0003.md' },
        ];
        const listFn = async () => ({ data: items });
        const { result, unmount } = renderHook(() => useTasks(listFn));
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.subtaskProgress.get('0001')).toEqual({ done: 1, total: 2 });
        unmount();
    });

    test('sets error on fetch failure', async () => {
        const listFn = async () => {
            throw new Error('Network error');
        };
        const { result } = renderHook(() => useTasks(listFn));
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect((result.current.error as Error | null)?.message).toBe('Network error');
    });

    test('setTasks allows optimistic updates', async () => {
        const items: TaskSummary[] = [{ wbs: '0001', name: 'Test', status: 'todo', filePath: '/t/0001.md' }];
        const listFn = async () => ({ data: items });
        const { result } = renderHook(() => useTasks(listFn));
        await waitFor(() => expect(result.current.loading).toBe(false));
        const item = items[0] as TaskSummary;
        const updated: TaskSummary = {
            wbs: item.wbs,
            name: item.name,
            status: 'done',
            filePath: item.filePath,
        };
        act(() => {
            result.current.setTasks([updated]);
        });
        expect(result.current.tasks[0]?.status).toBe('done');
    });

    test('connected starts as false when EventSource is unavailable', async () => {
        const listFn = async () => ({ data: [] });
        const { result } = renderHook(() => useTasks(listFn));
        expect(result.current.connected).toBe(false);
        // drain the mount-time refresh inside waitFor so it can't setState outside act
        await waitFor(() => expect(result.current.loading).toBe(false));
    });

    test('connected is present in return value with custom listFn', async () => {
        const items: TaskSummary[] = [{ wbs: '0001', name: 'Test', status: 'todo', filePath: '/t/0001.md' }];
        const listFn = async () => ({ data: items });
        const { result, unmount } = renderHook(() => useTasks(listFn));
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.connected).toBe(false);
        unmount();
    });

    test('no-arg useTasks outside a provider falls back to the module shared store (getSharedStore)', async () => {
        // The default listFn hits the real api client — stub the fetch boundary with a
        // rejecting fetch (house pattern, 80c4d39b2) so the test stays offline and quiet.
        setFetchForTesting(((_input: RequestInfo | URL) =>
            Promise.reject(new Error('no server in tests'))) as typeof fetch);
        try {
            const { result, unmount } = renderHook(() => useTasks());
            await waitFor(() => expect(result.current.loading).toBe(false));
            expect(result.current.store).toBeInstanceOf(TaskStore);
            unmount();
        } finally {
            resetFetchForTesting();
        }
    });

    test('changing listFn re-fetches from the new source without remounting the store', async () => {
        // Folder switch: the store is kept (no SSE/poll teardown) and re-pointed
        // at the new listFn, so the board reflects the newly chosen folder.
        const folderA: TaskSummary[] = [{ wbs: '0001', name: 'A task', status: 'todo', filePath: '/a/0001.md' }];
        const folderB: TaskSummary[] = [{ wbs: '0002', name: 'B task', status: 'todo', filePath: '/b/0002.md' }];
        const listA = async () => ({ data: folderA });
        const listB = async () => ({ data: folderB });

        const { result, rerender, unmount } = renderHook(({ fn }) => useTasks(fn), { initialProps: { fn: listA } });
        await waitFor(() => expect(result.current.tasks).toEqual(folderA));

        rerender({ fn: listB });
        await waitFor(() => expect(result.current.tasks).toEqual(folderB));
        unmount();
    });
});

/** Test-only view of TaskStore's private SSE callbacks. */
interface TaskStorePrivates {
    handleSSEOpen: () => void;
    handleSSEMessage: () => void;
    handleSSEError: () => void;
}

/** Access TaskStore's private SSE handlers for direct invocation in tests. */
function privates(store: TaskStore): TaskStorePrivates {
    return store as unknown as TaskStorePrivates;
}

describe('TaskStore refresh ownership (1298)', () => {
    /** A promise plus its resolver/rejecter, so a test controls completion order. */
    function deferred<T>() {
        let resolve!: (value: T) => void;
        let reject!: (reason: unknown) => void;
        const promise = new Promise<T>((res, rej) => {
            resolve = res;
            reject = rej;
        });
        return { promise, resolve, reject };
    }

    const rows = (wbs: string): TaskSummary[] => [{ wbs, name: wbs, status: 'todo', filePath: `/${wbs}.md` }];

    test('a slow response from the previous folder cannot overwrite the new folder (success after switch)', async () => {
        const slowA = deferred<{ data: unknown }>();
        const fastB = deferred<{ data: unknown }>();
        const store = new TaskStore(() => slowA.promise);
        const unsubscribe = store.subscribe(() => {});

        store.setListFn(() => fastB.promise);
        fastB.resolve({ data: rows('0002') });
        await fastB.promise;
        await new Promise((r) => setTimeout(r, 0));
        expect(store.getState().tasks).toEqual(rows('0002'));

        // A's late success must be discarded, not committed over B.
        slowA.resolve({ data: rows('0001') });
        await slowA.promise;
        await new Promise((r) => setTimeout(r, 0));
        expect(store.getState().tasks).toEqual(rows('0002'));
        unsubscribe();
    });

    test('a failing response from the previous folder cannot surface an error after the switch', async () => {
        const slowA = deferred<{ data: unknown }>();
        const fastB = deferred<{ data: unknown }>();
        const store = new TaskStore(() => slowA.promise);
        const unsubscribe = store.subscribe(() => {});

        store.setListFn(() => fastB.promise);
        fastB.resolve({ data: rows('0002') });
        await fastB.promise;
        await new Promise((r) => setTimeout(r, 0));

        slowA.reject(new Error('folder A failed'));
        await slowA.promise.catch(() => {});
        await new Promise((r) => setTimeout(r, 0));
        expect(store.getState().error).toBeNull();
        expect(store.getState().tasks).toEqual(rows('0002'));
        unsubscribe();
    });

    test('a new folder is not serialized behind a hung request from the old one', async () => {
        const hung = deferred<{ data: unknown }>();
        const store = new TaskStore(() => hung.promise);
        const unsubscribe = store.subscribe(() => {});

        let newFolderCalls = 0;
        const listB = async () => {
            newFolderCalls++;
            return { data: rows('0002') };
        };
        store.setListFn(listB);
        await new Promise((r) => setTimeout(r, 10));

        expect(newFolderCalls).toBe(1);
        expect(store.getState().tasks).toEqual(rows('0002'));
        unsubscribe();
    });

    test('a disposed subscription cannot commit or emit', async () => {
        const pendingA = deferred<{ data: unknown }>();
        const store = new TaskStore(() => pendingA.promise);
        let notifications = 0;
        const unsubscribe = store.subscribe(() => {
            notifications++;
        });
        const beforeUnsubscribe = notifications;
        unsubscribe();

        pendingA.resolve({ data: rows('0009') });
        await pendingA.promise;
        await new Promise((r) => setTimeout(r, 10));

        expect(store.getState().tasks).toEqual([]);
        expect(notifications).toBe(beforeUnsubscribe);
    });

    test('a burst of events coalesces behind the active request and the last change wins', async () => {
        let release!: () => void;
        let calls = 0;
        const store = new TaskStore(async () => {
            calls++;
            const current = calls;
            // First call blocks until the burst is queued; later calls resolve at once.
            if (current === 1) await new Promise<void>((r) => (release = r));
            return { data: rows(`000${current}`) };
        });
        const unsubscribe = store.subscribe(() => {});
        const privates = store as unknown as { handleSSEMessage: () => void };

        for (let i = 0; i < 100; i++) privates.handleSSEMessage();
        expect(calls).toBe(1); // identical requests never overlap
        release();
        await new Promise((r) => setTimeout(r, 20));

        // One trailing run after the burst: no per-event fan-out.
        expect(calls).toBe(2);
        expect(store.getState().tasks).toEqual(rows('0002'));
        unsubscribe();
    });
});

describe('TaskStore SSE callbacks', () => {
    test('handleSSEOpen sets connected=true and emits', () => {
        const listFn = async () => ({ data: [] });
        const store = new TaskStore(listFn);
        const result = { notified: false };
        const unsubscribe = store.subscribe(() => {
            result.notified = true;
        });
        privates(store).handleSSEOpen();
        expect(store.getState().connected).toBe(true);
        expect(result.notified).toBe(true);
        unsubscribe();
    });

    test('handleSSEMessage triggers refresh', async () => {
        let called = false;
        const listFn = async () => {
            called = true;
            return { data: [] };
        };
        const store = new TaskStore(listFn);
        privates(store).handleSSEMessage();

        // refresh is async; wait one microtick
        await new Promise((r) => setTimeout(r, 10));
        expect(called).toBe(true);
    });

    test('handleSSEError sets connected=false and emits', () => {
        const listFn = async () => ({ data: [] });
        const store = new TaskStore(listFn);
        const result = { notified: false };
        const unsubscribe = store.subscribe(() => {
            result.notified = true;
        });
        privates(store).handleSSEError();
        expect(store.getState().connected).toBe(false);
        expect(result.notified).toBe(true);
        unsubscribe();
    });

    test('setListFn swaps the source and refreshes; same fn is a no-op', async () => {
        const first: TaskSummary[] = [{ wbs: '0001', name: 'First', status: 'todo', filePath: '/f/0001.md' }];
        const second: TaskSummary[] = [{ wbs: '0002', name: 'Second', status: 'todo', filePath: '/s/0002.md' }];
        const listFirst = async () => ({ data: first });
        const store = new TaskStore(listFirst);

        let refreshCalls = 0;
        const listSecond = async () => {
            refreshCalls++;
            return { data: second };
        };
        store.setListFn(listSecond);
        // refresh is async; wait one microtick (matches the SSE-callback tests —
        // this block runs after useTasks' afterAll has torn down the DOM, so no
        // DOM-dependent waitFor here).
        await new Promise((r) => setTimeout(r, 10));
        expect(store.getState().tasks).toEqual(second);
        expect(refreshCalls).toBe(1);

        // Passing the identical fn must not trigger another refresh.
        store.setListFn(listSecond);
        await new Promise((r) => setTimeout(r, 10));
        expect(refreshCalls).toBe(1);
    });
});
