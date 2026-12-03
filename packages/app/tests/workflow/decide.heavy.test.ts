import { expect, spyOn, test } from 'bun:test';
import { getEnvVar, removeEnvVar, setEnvVar } from '@gobing-ai/spur-config';
import { type DecideDeps, type DecideOptions, runDecide } from '../../src/workflow/decide';

/**
 * AC2 (P12 1529 R3), heavy half: a TypeSafe request that never answers must come back as
 * `degraded: timeout` through the REAL `defaultDecisionMaker()`. Slow by construction — the 15 s
 * budget is the shipped one — so it runs in the heavy lane instead of the per-task gate.
 */
const options: DecideOptions = {
    id: 'recovery-classify',
    method: 'choice',
    question: 'retry or stop?',
    choices: ['retry', 'stop'],
    default: 'stop',
    resultFile: '.spur/run/x.decision.json',
};

const deps: DecideDeps = {
    enabled: true,
    readFile: async () => {
        throw new Error('no evidence is declared by this test');
    },
    now: () => 0,
};

test('a never-answering TypeSafe provider degrades with reason timeout', async () => {
    const previousKey = getEnvVar('TYPESAFE_API_KEY');
    setEnvVar('TYPESAFE_API_KEY', 'test-key-never-sent');
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
        ((_url: string, init?: { signal?: AbortSignal }) =>
            new Promise((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
            })) as unknown as typeof fetch,
    );
    try {
        const result = await runDecide(options, deps);
        expect(result.degraded).toBe(true);
        expect(result.reason).toBe('timeout');
        expect(result.value).toBe('stop');
        expect(result.backend).toBe('typesafe');
    } finally {
        fetchSpy.mockRestore();
        if (previousKey === undefined) removeEnvVar('TYPESAFE_API_KEY');
        else setEnvVar('TYPESAFE_API_KEY', previousKey);
    }
}, 30_000);
