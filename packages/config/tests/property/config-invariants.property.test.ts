/**
 * Property-Based Tests & Formal Invariant Proofs — `@gobing-ai/spur-config`
 *
 * Covers historical bug class BC-13 (Config layering algebraic laws, prototype-key safety,
 * path deduplication, and project-over-global precedence).
 */
import { describe, expect, test } from 'bun:test';
import { arb, checkProperty } from '../../../domain/tests/property/pbt';
import { mergeSpurConfigLayers } from '../../src/loader';

describe('Config Layering Property Tests & Algebraic Laws (BC-13)', () => {
    test('BC-13: left and right identity laws for mergeSpurConfigLayers', async () => {
        await checkProperty(
            'mergeSpurConfigLayers identity laws',
            arb.record({
                timeout: arb.integer(1, 60_000),
                port: arb.integer(1024, 65_000),
                paths: arb.array(arb.string({ minLength: 1, maxLength: 12, alphabet: 'abcdef/-_' }), {
                    minLength: 0,
                    maxLength: 5,
                }),
            }),
            ({ timeout, port, paths }) => {
                const layer = {
                    server: { port },
                    workflow: { defaultTimeoutMs: timeout, paths },
                };
                const uniquePaths = [...new Set(paths)];
                const rightId = mergeSpurConfigLayers(layer, {});
                const leftId = mergeSpurConfigLayers({}, layer);
                expect((rightId.server as Record<string, unknown>).port).toBe(port);
                expect((leftId.server as Record<string, unknown>).port).toBe(port);
                expect((rightId.workflow as Record<string, unknown>).paths).toEqual(uniquePaths);
                expect((leftId.workflow as Record<string, unknown>).paths).toEqual(uniquePaths);
                return true;
            },
            { numRuns: 200, seed: 2001 },
        );
    });

    test('BC-13: project scalars strictly override global scalars while preserving non-overridden globals', async () => {
        await checkProperty(
            'project overrides global scalars',
            arb.record({
                gPort: arb.integer(1024, 30_000),
                pPort: arb.integer(30_001, 65_000),
                gHost: arb.oneOf('127.0.0.1', 'localhost', '0.0.0.0'),
            }),
            ({ gPort, pPort, gHost }) => {
                const merged = mergeSpurConfigLayers(
                    { server: { port: gPort, host: gHost } },
                    { server: { port: pPort } },
                );
                const server = merged.server as Record<string, unknown>;
                expect(server.port).toBe(pPort);
                expect(server.host).toBe(gHost);
                return true;
            },
            { numRuns: 200, seed: 2002 },
        );
    });

    test('BC-13: mergeSpurConfigLayers never confuses Object.prototype keys with own properties', () => {
        const merged = mergeSpurConfigLayers(
            { custom: { a: 1 } },
            { custom: { constructor: { safe: true }, toString: 'literal' } },
        );
        const custom = merged.custom as Record<string, unknown>;
        expect(custom.a).toBe(1);
        expect(custom.toString as unknown).toBe('literal');
        expect(custom.constructor as unknown).toEqual({ safe: true });
        expect(({} as Record<string, unknown>).safe).toBeUndefined();
    });
});
