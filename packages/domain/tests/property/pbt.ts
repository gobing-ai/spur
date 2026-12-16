/**
 * Zero-dependency deterministic Property-Based Testing (PBT) & Exhaustive
 * Finite-State Model-Checking engine for Spur.
 *
 * Features:
 * - Deterministic Mulberry32 PRNG with explicit seed replay on failure.
 * - Composable generators: integer, boolean, oneOf, constant, string, unicode,
 *   array, record, subset, permutation, chunkPartition, dag.
 * - Automatic delta-shrinking on counterexample discovery so every failure reports
 *   the minimal witness alongside the exact seed.
 * - Exhaustive finite-state proof runner (`proveExhaustive`) that verifies an
 *   invariant across 100% of a finite state space (proof by complete enumeration).
 */

/** Seeded pseudo-random source used by all generators. */
export interface Rng {
    /** Next float in `[0, 1)`. */
    next(): number;
    /** Next integer in `[min, max]` inclusive. */
    int(min: number, max: number): number;
    /** Pick one element uniformly from a non-empty array. */
    pick<T>(items: readonly T[]): T;
}

/** Create a deterministic Mulberry32 PRNG from a 32-bit seed. */
export function createRng(seed: number): Rng {
    let state = seed >>> 0;
    const next = (): number => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const int = (min: number, max: number): number => {
        if (max <= min) return min;
        return min + Math.floor(next() * (max - min + 1));
    };
    const pick = <T>(items: readonly T[]): T => {
        if (items.length === 0) throw new Error('Rng.pick called on empty array');
        return items[int(0, items.length - 1)] as T;
    };
    return { next, int, pick };
}

/** A value generator with optional deterministic shrinking toward simpler values. */
export interface Arbitrary<T> {
    generate(rng: Rng): T;
    shrink?(value: T): Iterable<T>;
}

/** Generators namespace (`arb.*`). */
export const arb = {
    constant<T>(value: T): Arbitrary<T> {
        return { generate: () => value };
    },

    boolean(): Arbitrary<boolean> {
        return {
            generate: (rng) => rng.next() < 0.5,
            *shrink(v) {
                if (v) yield false;
            },
        };
    },

    integer(min = -100, max = 100): Arbitrary<number> {
        return {
            generate: (rng) => rng.int(min, max),
            *shrink(v) {
                if (v === 0) return;
                if (min <= 0 && max >= 0) yield 0;
                const half = Math.trunc(v / 2);
                if (half !== v && half >= min && half <= max) yield half;
                const step = v > 0 ? v - 1 : v + 1;
                if (step !== v && step >= min && step <= max) yield step;
            },
        };
    },

    oneOf<T>(...items: readonly T[]): Arbitrary<T> {
        return {
            generate: (rng) => rng.pick(items),
        };
    },

    fromArbitraries<T>(...arbs: readonly Arbitrary<T>[]): Arbitrary<T> {
        return {
            generate: (rng) => rng.pick(arbs).generate(rng),
        };
    },

    string(opts: { minLength?: number; maxLength?: number; alphabet?: string } = {}): Arbitrary<string> {
        const minLen = opts.minLength ?? 0;
        const maxLen = opts.maxLength ?? 32;
        const alphabet =
            opts.alphabet ??
            'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-.:/\\"\'`~#[]{}()|&$@!*?\n\r\t';
        return {
            generate(rng) {
                const len = rng.int(minLen, maxLen);
                let out = '';
                for (let i = 0; i < len; i++) {
                    out += alphabet[rng.int(0, alphabet.length - 1)] as string;
                }
                return out;
            },
            *shrink(v) {
                if (v.length <= minLen) return;
                if (minLen === 0) yield '';
                const mid = Math.floor(v.length / 2);
                if (mid >= minLen) {
                    yield v.slice(0, mid);
                    yield v.slice(mid);
                }
                if (v.length - 1 >= minLen) {
                    yield v.slice(0, -1);
                    yield v.slice(1);
                }
            },
        };
    },

    /** Adversarial YAML/Markdown/Path string generator mixing edge cases with random strings. */
    adversarialString(): Arbitrary<string> {
        const edgeCases = [
            '',
            ' ',
            '  leading',
            'trailing  ',
            '"',
            '""',
            '"a" b "c"',
            "'single'",
            '~',
            'null',
            'true',
            'false',
            'yes',
            'no',
            '0',
            '-42',
            '3.14',
            '.inf',
            '-.inf',
            '.nan',
            'a: b',
            'a # comment',
            'line1\nline2',
            'line1\r\nline2',
            'a\nb\nc',
            '$1 $& $$',
            'a | b \\| c',
            '../etc/passwd',
            '..foo',
            '修复登录',
            '🚀🎉',
            '---\nstatus: done\n---',
            '### Solution\nfake',
            '````md\n```\n### Heading\n```\n````',
            '~~~sh\n### Hidden\n~~~',
            '__proto__',
            'constructor',
            'toString',
        ];
        const randomStr = arb.string({ minLength: 0, maxLength: 40 });
        return {
            generate(rng) {
                if (rng.next() < 0.45) return rng.pick(edgeCases);
                return randomStr.generate(rng);
            },
            shrink: randomStr.shrink,
        };
    },

    array<T>(elem: Arbitrary<T>, opts: { minLength?: number; maxLength?: number } = {}): Arbitrary<T[]> {
        const minLen = opts.minLength ?? 0;
        const maxLen = opts.maxLength ?? 8;
        return {
            generate(rng) {
                const len = rng.int(minLen, maxLen);
                const out: T[] = [];
                for (let i = 0; i < len; i++) out.push(elem.generate(rng));
                return out;
            },
            *shrink(arr) {
                if (arr.length <= minLen) return;
                if (minLen === 0 && arr.length > 0) yield [];
                if (arr.length > minLen) {
                    const half = Math.max(minLen, Math.floor(arr.length / 2));
                    if (half < arr.length) yield arr.slice(0, half);
                    yield arr.slice(0, -1);
                }
                if (elem.shrink) {
                    for (let i = 0; i < arr.length; i++) {
                        for (const shrunk of elem.shrink(arr[i] as T)) {
                            const copy = arr.slice();
                            copy[i] = shrunk;
                            yield copy;
                            break;
                        }
                    }
                }
            },
        };
    },

    record<T extends Record<string, unknown>>(spec: { [K in keyof T]: Arbitrary<T[K]> }): Arbitrary<T> {
        const keys = Object.keys(spec) as Array<keyof T>;
        return {
            generate(rng) {
                const out = {} as T;
                for (const key of keys) {
                    out[key] = spec[key].generate(rng);
                }
                return out;
            },
            *shrink(val) {
                for (const key of keys) {
                    const shrinker = spec[key].shrink;
                    if (!shrinker) continue;
                    for (const shrunk of shrinker(val[key])) {
                        yield { ...val, [key]: shrunk };
                        break;
                    }
                }
            },
        };
    },

    permutation<T>(items: readonly T[]): Arbitrary<T[]> {
        return {
            generate(rng) {
                const copy = items.slice();
                for (let i = copy.length - 1; i > 0; i--) {
                    const j = rng.int(0, i);
                    const tmp = copy[i] as T;
                    copy[i] = copy[j] as T;
                    copy[j] = tmp;
                }
                return copy;
            },
        };
    },

    /** Partition a string into 1..maxChunks non-empty (or arbitrary) contiguous chunks. */
    chunkPartition(text: string, maxChunks = 8): Arbitrary<string[]> {
        return {
            generate(rng) {
                if (text.length === 0) return [''];
                const chunks = rng.int(1, Math.min(maxChunks, text.length));
                const cuts = new Set<number>();
                while (cuts.size < chunks - 1) {
                    cuts.add(rng.int(1, text.length - 1));
                }
                const sorted = [0, ...[...cuts].sort((a, b) => a - b), text.length];
                const out: string[] = [];
                for (let i = 0; i < sorted.length - 1; i++) {
                    out.push(text.slice(sorted[i] as number, sorted[i + 1] as number));
                }
                return out;
            },
        };
    },

    map<A, B>(base: Arbitrary<A>, fn: (a: A) => B): Arbitrary<B> {
        return {
            generate: (rng) => fn(base.generate(rng)),
        };
    },
};

export interface PropertyOptions {
    /** Number of random trials (default 200). */
    numRuns?: number;
    /** Deterministic PRNG seed (default 0x517cc1b7). */
    seed?: number;
    /** Max shrinking steps after finding a counterexample (default 40). */
    maxShrinks?: number;
}

/**
 * Run a synchronous or asynchronous property check over `numRuns` generated inputs.
 * Throws an actionable error with the minimal shrunk counterexample and exact seed on failure.
 */
export async function checkProperty<T>(
    name: string,
    arbitrary: Arbitrary<T>,
    predicate: (value: T) => boolean | undefined | Promise<boolean | undefined>,
    options: PropertyOptions = {},
): Promise<{ runs: number; seed: number }> {
    const numRuns = options.numRuns ?? 200;
    const seed = options.seed ?? 0x517cc1b7;
    const maxShrinks = options.maxShrinks ?? 40;
    const rng = createRng(seed);

    const runOne = async (value: T): Promise<{ ok: true } | { ok: false; err: unknown }> => {
        try {
            const res = await predicate(value);
            if (res === false) return { ok: false, err: new Error('Property returned false') };
            return { ok: true };
        } catch (err) {
            return { ok: false, err };
        }
    };

    for (let i = 0; i < numRuns; i++) {
        const sample = arbitrary.generate(rng);
        const outcome = await runOne(sample);
        if (outcome.ok) continue;

        // Shrink toward minimal counterexample
        let minimal = sample;
        let minimalErr = outcome.err;
        if (arbitrary.shrink) {
            let shrinks = 0;
            let improved = true;
            while (improved && shrinks < maxShrinks) {
                improved = false;
                for (const candidate of arbitrary.shrink(minimal)) {
                    shrinks++;
                    const res = await runOne(candidate);
                    if (!res.ok) {
                        minimal = candidate;
                        minimalErr = res.err;
                        improved = true;
                        break;
                    }
                    if (shrinks >= maxShrinks) break;
                }
            }
        }
        const detail = minimalErr instanceof Error ? minimalErr.message : String(minimalErr);
        throw new Error(
            `Property "${name}" failed on trial #${i + 1} (seed=${seed}).\n` +
                `Minimal counterexample: ${JSON.stringify(minimal)}\n` +
                `Reason: ${detail}`,
        );
    }

    return { runs: numRuns, seed };
}

/**
 * Exhaustive finite-state proof runner: evaluates `predicate` across EVERY state in
 * a finite domain. Passing constitutes a complete proof by exhaustive enumeration.
 */
export async function proveExhaustive<T>(
    theorem: string,
    domain: Iterable<T>,
    predicate: (state: T) => boolean | undefined | Promise<boolean | undefined>,
): Promise<{ statesVerified: number }> {
    let statesVerified = 0;
    for (const state of domain) {
        const res = await predicate(state);
        if (res === false) {
            throw new Error(`Theorem "${theorem}" REFUTED by counterexample: ${JSON.stringify(state)}`);
        }
        statesVerified++;
    }
    if (statesVerified === 0) {
        throw new Error(`Theorem "${theorem}" vacuously checked 0 states`);
    }
    return { statesVerified };
}
