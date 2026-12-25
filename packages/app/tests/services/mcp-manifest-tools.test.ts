import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createNodeFileSystem, parseYamlObject } from '@gobing-ai/ts-runtime';
import {
    authorizeManifestTool,
    buildManifestArgv,
    ManifestInvalidArgumentsError,
    type ManifestTool,
    manifestSchema,
    manifestToolDescriptor,
    resolveManifestTools,
} from '../../src/services/mcp-manifest-tools';

let root: string;

function writeManifest(namespace: string, body: string): string {
    const dir = join(root, 'plugins', namespace);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'mcp-tools.yaml');
    writeFileSync(file, body);
    return file;
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'spur-mcp-manifest-'));
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

describe('manifestSchema & resolveManifestTools (R1, R2)', () => {
    test('missing manifest returns empty tools and no issues', async () => {
        const result = await resolveManifestTools({
            namespace: 'zz',
            projectRoot: root,
            fs: createNodeFileSystem(),
        });
        expect(result.tools).toEqual([]);
        expect(result.issues).toEqual([]);
    });

    test('AC1: valid manifest tool resolves with typed schema and annotations', async () => {
        writeManifest(
            'zz',
            `schema_version: 1
tools:
  - name: echo
    description: Echo a message.
    annotations:
      readOnlyHint: true
      destructiveHint: false
      idempotentHint: true
    params:
      msg:
        type: string
        description: Message text
        required: true
      loud:
        type: boolean
        description: Shout flag
    command: [printf, "%s"]
    args:
      msg: ["{value}"]
      loud: ["--loud"]
    output: text
    timeoutMs: 15000
`,
        );

        const result = await resolveManifestTools({
            namespace: 'zz',
            projectRoot: root,
            fs: createNodeFileSystem(),
        });
        expect(result.issues).toEqual([]);
        expect(result.tools).toHaveLength(1);
        const [tool] = result.tools;
        if (tool === undefined) throw new Error('expected resolved tool');
        expect(tool.tool).toBe('zz_echo');
        const desc = manifestToolDescriptor(tool);
        expect(desc.name).toBe('zz_echo');
        expect(desc.description).toBe('Echo a message.');
        expect(desc.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });
        expect(desc.inputSchema).toEqual({
            type: 'object',
            properties: {
                msg: { type: 'string', description: 'Message text' },
                loud: { type: 'boolean', description: 'Shout flag' },
            },
            required: ['msg'],
            additionalProperties: false,
        });
    });

    test('AC2(a): unknown top-level key refuses the whole file with invalid-manifest', async () => {
        writeManifest(
            'zz',
            `schema_version: 1
extra_top_key: nope
tools:
  - name: ok_tool
    description: Should not load
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, hi]
`,
        );

        const result = await resolveManifestTools({
            namespace: 'zz',
            projectRoot: root,
            fs: createNodeFileSystem(),
        });
        expect(result.tools).toEqual([]);
        expect(result.issues).toHaveLength(1);
        expect(result.issues[0]?.reason).toBe('invalid-manifest');
    });

    test('AC2(b): refuses builtin-collision, workflow duplicate, internal duplicate, and missing args fragment', async () => {
        writeManifest(
            'sp',
            `schema_version: 1
tools:
  - name: task_show
    description: Collides with built-in sp_task_show
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, hi]
  - name: daily_report
    description: Collides with exposed workflow sp_daily_report
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, hi]
  - name: dup_one
    description: First duplicate
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, one]
  - name: dup_one
    description: Second duplicate
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, two]
  - name: bad_args
    description: Missing args fragment for param
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    params:
      target: { type: string }
    command: [echo, hi]
  - name: clean_tool
    description: Valid tool in same manifest
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, ok]
`,
        );

        const result = await resolveManifestTools({
            namespace: 'sp',
            projectRoot: root,
            fs: createNodeFileSystem(),
            reserved: ['sp_task_show'],
            workflowTools: ['sp_daily_report'],
        });

        expect(result.tools.map((t) => t.tool)).toEqual(['sp_clean_tool']);
        const byTool = new Map<string, string[]>();
        for (const issue of result.issues) {
            const list = byTool.get(issue.tool) ?? [];
            list.push(issue.reason);
            byTool.set(issue.tool, list);
        }
        expect(byTool.get('sp_task_show')).toEqual(['builtin-collision']);
        expect(byTool.get('sp_daily_report')).toEqual(['duplicate']);
        expect(byTool.get('sp_dup_one')).toEqual(['duplicate', 'duplicate']);
        expect(byTool.get('sp_bad_args')).toEqual(['invalid-manifest']);
    });

    test('rejects placeholders in command, interpolated {value}, and boolean fragments with {value}', async () => {
        writeManifest(
            'zz',
            `schema_version: 1
tools:
  - name: cmd_placeholder
    description: Bad command
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, "{value}"]
  - name: interp_arg
    description: Bad interpolated arg
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    params:
      x: { type: string }
    command: [echo]
    args:
      x: ["--x={value}"]
  - name: bool_placeholder
    description: Bad boolean arg
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    params:
      flag: { type: boolean }
    command: [echo]
    args:
      flag: ["--flag", "{value}"]
`,
        );

        const result = await resolveManifestTools({
            namespace: 'zz',
            projectRoot: root,
            fs: createNodeFileSystem(),
        });
        expect(result.tools).toEqual([]);
        expect(result.issues).toHaveLength(3);
        expect(result.issues.every((i) => i.reason === 'invalid-manifest')).toBe(true);
    });

    test('handles YAML syntax errors and invalid tool entry schemas without throwing', async () => {
        writeManifest('zz', 'schema_version: 1\ntools: [\n');
        const syntaxResult = await resolveManifestTools({
            namespace: 'zz',
            projectRoot: root,
            fs: createNodeFileSystem(),
        });
        expect(syntaxResult.tools).toEqual([]);
        expect(syntaxResult.issues[0]?.reason).toBe('invalid-manifest');

        writeManifest(
            'zz',
            `schema_version: 1
tools:
  - name: BAD-NAME
    description: Invalid name and missing annotations
    command: [echo, hi]
`,
        );
        const entryResult = await resolveManifestTools({
            namespace: 'zz',
            projectRoot: root,
            fs: createNodeFileSystem(),
        });
        expect(entryResult.tools).toEqual([]);
        expect(entryResult.issues[0]?.reason).toBe('invalid-manifest');
    });

    test('R1/AC1: explicit read, write and legacy effects resolve; descriptors omit the internal effect', async () => {
        writeManifest(
            'zz',
            `schema_version: 1
tools:
  - name: reader
    description: Read tool
    effect: read
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, read]
  - name: writer
    description: Write tool
    effect: write
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false }
    command: [echo, write]
  - name: legacy
    description: Legacy tool
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, legacy]
`,
        );

        const result = await resolveManifestTools({
            namespace: 'zz',
            projectRoot: root,
            fs: createNodeFileSystem(),
        });
        expect(result.issues).toEqual([]);
        const byName = new Map(result.tools.map((tool) => [tool.name, tool]));
        expect(byName.get('reader')?.effect).toBe('read');
        expect(byName.get('writer')?.effect).toBe('write');
        expect(byName.get('legacy')?.effect).toBeUndefined();
        expect(manifestToolDescriptor(byName.get('reader') as ManifestTool)).not.toHaveProperty('effect');
        expect(manifestToolDescriptor(byName.get('legacy') as ManifestTool)).not.toHaveProperty('effect');
    });

    test('R1/AC4: invalid effects are withheld with entry-level diagnostics while valid siblings survive', async () => {
        writeManifest(
            'zz',
            `schema_version: 1
tools:
  - name: unknown_effect
    description: Unknown effect
    effect: admin
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, bad1]
  - name: read_destructive
    description: Read with destructive hint
    effect: read
    annotations: { readOnlyHint: true, destructiveHint: true, idempotentHint: true }
    command: [echo, bad2]
  - name: read_not_ro
    description: Read without readOnlyHint
    effect: read
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
    command: [echo, bad3]
  - name: write_ro
    description: Write with readOnlyHint
    effect: write
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, bad4]
  - name: good_read
    description: Valid read sibling
    effect: read
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, ok-read]
  - name: good_write
    description: Valid write sibling
    effect: write
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
    command: [echo, ok-write]
`,
        );

        const result = await resolveManifestTools({
            namespace: 'zz',
            projectRoot: root,
            fs: createNodeFileSystem(),
        });
        expect(result.tools.map((tool) => tool.name)).toEqual(['good_read', 'good_write']);
        expect(result.tools.find((tool) => tool.name === 'good_read')?.effect).toBe('read');
        expect(result.tools.find((tool) => tool.name === 'good_write')?.effect).toBe('write');
        const issues = new Map(result.issues.map((issue) => [issue.tool, issue]));
        for (const name of ['zz_unknown_effect', 'zz_read_destructive', 'zz_read_not_ro', 'zz_write_ro']) {
            const issue = issues.get(name);
            expect(issue, name).toBeDefined();
            expect(issue?.reason).toBe('invalid-manifest');
            expect(issue?.remedy).toContain(name.slice(3));
            expect(issue?.remedy).toContain('effect');
        }
        expect(issues.get('zz_read_destructive')?.remedy).toContain('destructiveHint');
        expect(issues.get('zz_read_not_ro')?.remedy).toContain('readOnlyHint');
        expect(issues.get('zz_write_ro')?.remedy).toContain('readOnlyHint');
    });

    test('R4: a param named after an Object.prototype member is withheld without hiding valid siblings', async () => {
        const entry = (name: string, extra = '') =>
            `  - name: ${name}\n    description: d\n    effect: read\n    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }\n    command: [echo]\n${extra}`;
        writeManifest(
            'zz',
            `schema_version: 1\ntools:\n${entry('ok')}${entry('bad_param', '    params: { constructor: { type: string } }\n')}${entry('bad_args', '    args: { constructor: ["x"] }\n')}`,
        );
        const result = await resolveManifestTools({ namespace: 'zz', projectRoot: root, fs: createNodeFileSystem() });
        expect(result.tools.map((tool) => tool.name)).toEqual(['ok']);
        expect(result.issues.map((issue) => [issue.tool, issue.reason])).toEqual([
            ['zz_bad_param', 'invalid-manifest'],
            ['zz_bad_args', 'invalid-manifest'],
        ]);
        // R8: undeclared arguments are refused even when Object.prototype has a member of that name.
        for (const key of ['constructor', 'toString', '__proto__']) {
            expect(() => buildManifestArgv(result.tools[0] as ManifestTool, JSON.parse(`{"${key}":"v"}`))).toThrow(
                ManifestInvalidArgumentsError,
            );
        }
    });
});

describe('manifest authorization policy (R1/R2)', () => {
    const both = { scopes: ['mcp:read', 'mcp:write'] };
    const readOnly = { scopes: ['mcp:read'] };
    const writeOnly = { scopes: ['mcp:write'] };
    const unrelated = { scopes: ['worker', 'a2a:send'] };
    const target = '/tmp/project-a';

    test('AC2: read and write effects require their exact independent scope', () => {
        expect(authorizeManifestTool({ effect: 'read', principal: readOnly, targetProject: target })).toEqual({
            allowed: true,
            effect: 'read',
        });
        expect(authorizeManifestTool({ effect: 'read', principal: writeOnly, targetProject: target })).toMatchObject({
            allowed: false,
            reason: 'insufficient_scope',
            requiredScope: 'mcp:read',
        });
        expect(authorizeManifestTool({ effect: 'write', principal: writeOnly, targetProject: target })).toEqual({
            allowed: true,
            effect: 'write',
        });
        expect(authorizeManifestTool({ effect: 'write', principal: readOnly, targetProject: target })).toMatchObject({
            allowed: false,
            reason: 'insufficient_scope',
            requiredScope: 'mcp:write',
        });
        expect(authorizeManifestTool({ effect: 'read', principal: both, targetProject: target }).allowed).toBe(true);
        expect(authorizeManifestTool({ effect: 'write', principal: both, targetProject: target }).allowed).toBe(true);
        expect(authorizeManifestTool({ effect: 'read', principal: unrelated, targetProject: target }).allowed).toBe(
            false,
        );
        expect(authorizeManifestTool({ effect: 'write', principal: unrelated, targetProject: target }).allowed).toBe(
            false,
        );
    });

    test('AC3: missing effect never delegates a scoped call; operator and anonymous keep existing policy', () => {
        expect(authorizeManifestTool({ principal: both, targetProject: target })).toMatchObject({
            allowed: false,
            reason: 'missing_effect',
        });
        expect(authorizeManifestTool({ principal: both, targetProject: target }).allowed).toBe(false);
        expect(
            authorizeManifestTool({
                principal: { scopes: ['mcp:read', 'mcp:write'], legacyOperator: true },
                targetProject: target,
            }).allowed,
        ).toBe(true);
        expect(
            authorizeManifestTool({
                principal: { scopes: [], anonymous: true },
                targetProject: target,
            }).allowed,
        ).toBe(true);
        expect(authorizeManifestTool({ principal: null, targetProject: target }).allowed).toBe(true);
    });

    test('R2: project restriction is enforced independently of scope', () => {
        const restricted = { scopes: ['mcp:read', 'mcp:write'], projects: ['/tmp/project-a'] };
        expect(authorizeManifestTool({ effect: 'read', principal: restricted, targetProject: target }).allowed).toBe(
            true,
        );
        expect(
            authorizeManifestTool({ effect: 'write', principal: restricted, targetProject: '/tmp/project-b' }),
        ).toMatchObject({ allowed: false, reason: 'project_forbidden' });
        // A restricted principal must not bypass the limit by omitting the target.
        expect(authorizeManifestTool({ effect: 'read', principal: restricted })).toMatchObject({
            allowed: false,
            reason: 'project_forbidden',
        });
    });
});

describe('buildManifestArgv (R3, AC3)', () => {
    const echoTool: ManifestTool = {
        tool: 'zz_echo',
        name: 'echo',
        file: '/tmp/mcp-tools.yaml',
        description: 'Echo',
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        params: {
            msg: { type: 'string', required: true },
            loud: { type: 'boolean' },
            mode: { type: 'string', enum: ['--fast', 'normal'], default: 'normal' },
            count: { type: 'number' },
        },
        command: ['printf', '%s'],
        args: {
            msg: ['{value}'],
            loud: ['--loud'],
            mode: ['--mode', '{value}'],
            count: ['--count', '{value}'],
        },
        output: 'text',
        timeoutMs: 30000,
    };

    test('AC3: binds shell metacharacters as one literal argv element and omits false booleans', () => {
        const argv = buildManifestArgv(echoTool, { msg: 'a; rm -rf ~ $(id)', loud: false });
        expect(argv).toEqual(['printf', '%s', 'a; rm -rf ~ $(id)', '--mode', 'normal']);
    });

    test('appends boolean fragment when true, supports number and enum starting with -', () => {
        const argv = buildManifestArgv(echoTool, { msg: 'hello', loud: true, mode: '--fast', count: 3 });
        expect(argv).toEqual(['printf', '%s', 'hello', '--loud', '--mode', '--fast', '--count', '3']);
    });

    test('AC3: refuses leading dash on non-enum string, unknown key, wrong type, missing required, >1024 chars', () => {
        expect(() => buildManifestArgv(echoTool, { msg: '--evil' })).toThrow(ManifestInvalidArgumentsError);
        expect(() => buildManifestArgv(echoTool, { msg: 'ok', extra: 'nope' })).toThrow(ManifestInvalidArgumentsError);
        expect(() => buildManifestArgv(echoTool, { msg: 'ok', loud: 'yes' })).toThrow(ManifestInvalidArgumentsError);
        expect(() => buildManifestArgv(echoTool, {})).toThrow(ManifestInvalidArgumentsError);
        expect(() => buildManifestArgv(echoTool, { msg: 'a'.repeat(1025) })).toThrow(ManifestInvalidArgumentsError);
        expect(() => buildManifestArgv(echoTool, { msg: 'ok', mode: 'invalid' })).toThrow(
            ManifestInvalidArgumentsError,
        );
    });
});

describe('R6 dogfood manifest & JSON Schema parity', () => {
    test('plugins/sp/mcp-tools.yaml validates against manifestSchema and apps/cli/schemas/mcp-tools.schema.json exists with matching constraints', () => {
        const repoRoot = resolve(import.meta.dir, '../../../..');
        const manifestRaw = readFileSync(join(repoRoot, 'plugins/sp/mcp-tools.yaml'), 'utf8');
        const parsed = manifestSchema.safeParse(parseYamlObject(manifestRaw));
        expect(parsed.success).toBe(true);
        if (parsed.success) {
            expect(parsed.data.tools.map((t) => t.name)).toContain('plugin_smoke');
        }

        const schemaJson = JSON.parse(
            readFileSync(join(repoRoot, 'apps/cli/schemas/mcp-tools.schema.json'), 'utf8'),
        ) as {
            required?: string[];
            additionalProperties?: boolean;
            properties?: {
                schema_version?: { const?: number };
                tools?: { items?: { required?: string[]; additionalProperties?: boolean } };
            };
        };
        expect(schemaJson.required).toEqual(['schema_version', 'tools']);
        expect(schemaJson.additionalProperties).toBe(false);
        expect(schemaJson.properties?.schema_version?.const).toBe(1);
        expect(schemaJson.properties?.tools?.items?.required).toEqual([
            'name',
            'description',
            'annotations',
            'command',
        ]);
        expect(schemaJson.properties?.tools?.items?.additionalProperties).toBe(false);
    });

    test('R10: unchanged version 1 manifests stay valid and the effect stays an additive mirrored field', () => {
        const legacyManifest = parseYamlObject(
            `schema_version: 1
tools:
  - name: legacy_tool
    description: Existing tool
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, hi]
`,
        );
        expect(manifestSchema.safeParse(legacyManifest).success).toBe(true);

        const optedIn = parseYamlObject(
            `schema_version: 1
tools:
  - name: reader
    description: Read tool
    effect: read
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, read]
  - name: writer
    description: Write tool
    effect: write
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
    command: [echo, write]
`,
        );
        expect(manifestSchema.safeParse(optedIn).success).toBe(true);
        expect(
            manifestSchema.safeParse(
                parseYamlObject(
                    `schema_version: 1
tools:
  - name: unknown
    description: Unknown effect
    effect: admin
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    command: [echo, hi]
`,
                ),
            ).success,
        ).toBe(false);

        const repoRoot = resolve(import.meta.dir, '../../../..');
        const schemaJson = JSON.parse(
            readFileSync(join(repoRoot, 'apps/cli/schemas/mcp-tools.schema.json'), 'utf8'),
        ) as {
            properties?: {
                tools?: {
                    items?: {
                        required?: string[];
                        properties?: Record<string, unknown> & {
                            effect?: { enum?: string[] };
                            annotations?: { required?: string[]; additionalProperties?: boolean };
                            output?: { enum?: string[]; default?: string };
                            timeoutMs?: { minimum?: number; maximum?: number; default?: number };
                            command?: { minItems?: number };
                        };
                        allOf?: unknown[];
                    };
                };
            };
        };
        const item = schemaJson.properties?.tools?.items;
        expect(item?.required).toEqual(['name', 'description', 'annotations', 'command']);
        expect(Object.keys(item?.properties ?? {}).sort()).toEqual(
            ['annotations', 'args', 'command', 'description', 'effect', 'name', 'output', 'params', 'timeoutMs'].sort(),
        );
        expect(item?.properties?.effect?.enum).toEqual(['read', 'write']);
        expect(item?.properties?.annotations?.required).toEqual(['readOnlyHint', 'destructiveHint', 'idempotentHint']);
        expect(item?.properties?.annotations?.additionalProperties).toBe(false);
        expect(item?.properties?.command?.minItems).toBe(1);
        expect(item?.properties?.output).toMatchObject({ enum: ['json', 'text'], default: 'text' });
        expect(item?.properties?.timeoutMs).toMatchObject({ minimum: 1000, maximum: 120000, default: 30000 });
        expect(item?.allOf).toEqual(
            JSON.parse(
                '[{"if":{"properties":{"effect":{"const":"read"}},"required":["effect"]},"then":{"properties":{"annotations":{"properties":{"readOnlyHint":{"const":true},"destructiveHint":{"const":false}}}}}},{"if":{"properties":{"effect":{"const":"write"}},"required":["effect"]},"then":{"properties":{"annotations":{"properties":{"readOnlyHint":{"const":false}}}}}}]',
            ) as unknown[],
        );
    });

    test('R1: mirrored JSON schema declares optional effect and its hint combinations', () => {
        const repoRoot = resolve(import.meta.dir, '../../../..');
        const schemaJson = JSON.parse(
            readFileSync(join(repoRoot, 'apps/cli/schemas/mcp-tools.schema.json'), 'utf8'),
        ) as {
            properties?: {
                tools?: {
                    items?: {
                        required?: string[];
                        properties?: {
                            effect?: { enum?: string[] };
                            annotations?: { properties?: Record<string, unknown> };
                        };
                        allOf?: unknown[];
                    };
                };
            };
        };
        const item = schemaJson.properties?.tools?.items;
        expect(item?.required).not.toContain('effect');
        expect(item?.properties?.effect?.enum).toEqual(['read', 'write']);
        expect(item?.allOf).toHaveLength(2);
        expect(JSON.stringify(item?.allOf)).toContain('destructiveHint');
        expect(JSON.stringify(item?.allOf)).toContain('readOnlyHint');
    });
});
