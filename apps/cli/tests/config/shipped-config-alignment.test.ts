import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spurConfigSchema } from '@gobing-ai/spur-config';
import { validateJsonSchema } from '@gobing-ai/ts-runtime';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

// Both shipped config files are projections of the Zod SSOT that an operator reads as the key
// reference, so silent drift is invisible until someone copies a retired key. Two failures are
// gated here: a value the schema rejects, and a key zod would STRIP at load (a plain zod object is
// closed at runtime, so a retired block is accepted by the YAML and then ignored).
const REPO_ROOT = join(import.meta.dir, '../../../..');
const SHIPPED = ['config/config.global.yaml', 'config/config.example.yaml'];

type JsonNode = Record<string, unknown>;

const schema = z.toJSONSchema(spurConfigSchema, { io: 'input', unrepresentable: 'any' }) as JsonNode;

const deref = (node: unknown): JsonNode | undefined => {
    const n = node as JsonNode | undefined;
    if (typeof n?.$ref !== 'string') return n;
    return n.$ref
        .split('/')
        .slice(1)
        .reduce<unknown>((o, k) => (o as JsonNode)[k], schema) as JsonNode;
};

const branches = (n: JsonNode): JsonNode[] =>
    ['anyOf', 'oneOf', 'allOf'].flatMap((k) => ((n[k] as JsonNode[] | undefined) ?? []).map((b) => deref(b) ?? {}));

function properties(n: JsonNode | undefined): Map<string, JsonNode> {
    const out = new Map<string, JsonNode>();
    const add = (node: JsonNode | undefined): void => {
        const d = deref(node);
        if (d === undefined) return;
        for (const [k, v] of Object.entries((d.properties as JsonNode | undefined) ?? {})) out.set(k, v as JsonNode);
        for (const b of branches(d)) add(b);
    };
    add(n);
    return out;
}

/** zod keeps unknown keys only where it emitted `additionalProperties` (`{}` from looseObject, or true). */
function openObject(n: JsonNode | undefined): boolean {
    const d = deref(n);
    if (d === undefined) return false;
    if (d.additionalProperties === true || typeof d.additionalProperties === 'object') return true;
    return branches(d).some(openObject);
}

/** `bootstrap` children ts-infra owns alone; `options`, `scheduler` and `modules` are also the Spur zod schema's. */
const TS_INFRA_BOOTSTRAP = new Set(['logging', 'telemetry', 'database']);

/** Key paths zod would drop. */
function strippedKeys(value: unknown, node: JsonNode | undefined, path: string, out: string[]): void {
    const n = deref(node);
    if (n === undefined || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
        value.forEach((v, i) => {
            strippedKeys(v, n.items as JsonNode, `${path}[${i}]`, out);
        });
        return;
    }
    const known = properties(n);
    const open = openObject(n);
    for (const [key, child] of Object.entries(value as JsonNode)) {
        if (path === '' && key === '$schema') continue;
        if (path === '.bootstrap' && TS_INFRA_BOOTSTRAP.has(key)) continue;
        const childSchema = known.get(key);
        if (childSchema === undefined) {
            if (!open) out.push(`${path}.${key}`);
            continue;
        }
        strippedKeys(child, childSchema, `${path}.${key}`, out);
    }
}

function load(rel: string): JsonNode {
    return (parseYaml(readFileSync(join(REPO_ROOT, rel), 'utf8')) ?? {}) as JsonNode;
}

const publishedSchema = JSON.parse(readFileSync(join(REPO_ROOT, 'apps/cli/schemas/spur-config.schema.json'), 'utf8'));

describe('shipped config files match the latest config schema', () => {
    for (const rel of SHIPPED) {
        test(`${rel} validates against the schema`, () => {
            const config = load(rel);
            expect(validateJsonSchema(config, schema as never)).toEqual([]);
            expect(validateJsonSchema(config, publishedSchema)).toEqual([]);
            expect(spurConfigSchema.safeParse(config).success).toBe(true);
        });

        test(`${rel} declares no key that zod would strip`, () => {
            const stripped: string[] = [];
            strippedKeys(load(rel), schema, '', stripped);
            expect(stripped).toEqual([]);
        });

        test(`${rel} executor entries pin a model, and every enabled one a tier`, () => {
            const executors = (load(rel).agent as { executors?: Record<string, unknown>[] } | undefined)?.executors;
            const gaps: string[] = [];
            for (const entry of executors ?? []) {
                const name = String(entry.name);
                if (typeof entry.model !== 'string' || entry.model === '') gaps.push(`${name}: no model`);
                if (entry.tier === undefined && entry.disabled !== true) gaps.push(`${name}: no tier`);
            }
            expect(gaps).toEqual([]);
        });
    }
});

describe('zg-index-refresh scheduler job (feature A341)', () => {
    const example = load('config/config.example.yaml');
    const jobs = (((example.bootstrap as JsonNode | undefined)?.scheduler as JsonNode | undefined)?.jobs ??
        []) as Array<Record<string, unknown>>;
    const job = jobs.find((entry) => entry.name === 'zg-index-refresh');

    test('config/config.example.yaml ships the hourly guarded zg-index-refresh job', () => {
        expect(job).toBeDefined();
        expect(job?.cron).toBe('17 * * * *');
        expect(typeof job?.timeoutMs).toBe('number');
        expect(String(job?.command)).toContain('zg --index');
    });

    test('the guarded command exits 0 when zg and the index are absent', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'spur-zg-refresh-'));
        try {
            const child = Bun.spawn(['/bin/sh', '-c', String(job?.command ?? '')], {
                cwd: dir,
                env: { PATH: '/usr/bin:/bin' },
                stdout: 'ignore',
                stderr: 'ignore',
            });
            expect(await child.exited).toBe(0);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
