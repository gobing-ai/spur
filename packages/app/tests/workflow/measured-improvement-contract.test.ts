import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { type JsonSchema, validateJsonSchema } from '@gobing-ai/ts-runtime';
import { parse, stringify } from 'yaml';
import {
    MeasuredImprovementActionRunner,
    type MeasuredImprovementContract,
} from '../../src/workflow/actions/measured-improvement';

// Failure matrix: JSON/YAML drift, quoted numeric values, malformed/non-object YAML,
// missing required fields, stale published bounds, undeclared dependencies and unusable examples.
const references = join(import.meta.dir, '../../../../plugins/sp/skills/measured-improvement/references');
interface NumericSchema extends JsonSchema {
    minimum?: number;
    maximum?: number;
}
interface ContractSchema extends JsonSchema {
    properties: Record<string, NumericSchema>;
    required: string[];
}

function schema(): ContractSchema {
    return JSON.parse(readFileSync(join(references, 'contract.schema.json'), 'utf8')) as ContractSchema;
}

function fixture(contract: MeasuredImprovementContract) {
    // POSIX /tmp avoids pathological per-user temp dirs where Bun startup alone can exceed the deadline.
    const root = mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'spur-contract-reference-'));
    for (const path of [...contract.targetPaths, ...contract.inputPaths, ...contract.evaluatorPaths]) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(
            join(root, path),
            path.endsWith('.mjs') ? 'console.log(JSON.stringify({score:1,passed:true}));' : 'baseline',
        );
    }
    return root;
}

async function initialize(root: string, contractPath: string, runId = 'contract-proof') {
    return new MeasuredImprovementActionRunner().execute(
        { operation: 'initialize', contractPath },
        { runId, stateOrNodeId: 'start', workdir: root, vars: {}, env: {} },
    );
}

function codeExample(): MeasuredImprovementContract {
    return JSON.parse(readFileSync(join(references, 'examples/code.json'), 'utf8')) as MeasuredImprovementContract;
}

test('published code and prompt examples load in JSON/YAML and freeze equivalent normalized contracts', async () => {
    for (const name of ['code', 'prompt']) {
        const json = JSON.parse(readFileSync(join(references, `examples/${name}.json`), 'utf8'));
        const yaml = parse(readFileSync(join(references, `examples/${name}.yaml`), 'utf8'));
        expect(yaml).toEqual(json);
        const published = schema();
        expect(validateJsonSchema(json, published, '', published.$defs)).toEqual([]);
        const root = fixture(json);
        try {
            const hashes: string[] = [];
            for (const format of ['json', 'yaml', 'yml']) {
                const path = `experiment.${format}`;
                writeFileSync(join(root, path), format === 'json' ? JSON.stringify(json) : stringify(yaml));
                const runId = `${name}-${format}`;
                const result = await initialize(root, path, runId);
                expect(result.ok).toBe(true);
                const state = JSON.parse(
                    readFileSync(join(root, '.spur/run', `${runId}-measured-improvement/state.json`), 'utf8'),
                );
                hashes.push(state.contractHash);
            }
            expect(new Set(hashes).size).toBe(1);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }
}, 30_000);

test('published required fields and numeric limits agree with runtime rejection before evaluation', async () => {
    const published = schema();
    const example = codeExample();
    expect(published.required.toSorted()).toEqual(
        Object.keys(example)
            .filter((key) => key !== 'inputPaths' && key !== 'finalEvaluator')
            .toSorted(),
    );
    const invalid: Record<string, unknown>[] = published.required.map((key) => {
        const candidate: Record<string, unknown> = { ...example };
        delete candidate[key];
        return candidate;
    });
    for (const [key, field] of Object.entries(published.properties)) {
        if (field.minimum !== undefined) invalid.push({ ...example, [key]: field.minimum - 1 });
        if (field.maximum !== undefined) invalid.push({ ...example, [key]: field.maximum + 1 });
        if (field.type === 'integer' || field.type === 'number') invalid.push({ ...example, [key]: '2' });
    }
    invalid.push(
        { ...example, metric: 'unknown' },
        { ...example, maxCostUsd: 0 },
        { ...example, maxConsecutiveMisses: example.maxAttempts + 1 },
        { ...example, targetPaths: ['../escape'] },
        { ...example, inputPaths: example.targetPaths },
    );
    const root = fixture(example);
    try {
        for (const value of invalid) {
            writeFileSync(join(root, 'bad.yaml'), stringify(value));
            const result = await initialize(root, 'bad.yaml');
            expect(result.ok).toBe(false);
            expect(result.error).toContain('measured-improvement:');
        }
        // Check the reported bound too: rejection alone would miss a schema ceiling raised too far.
        for (const [key, field] of Object.entries(published.properties)) {
            if (field.maximum === undefined) continue;
            const value = {
                ...example,
                maxAttempts: key === 'maxConsecutiveMisses' ? field.maximum : example.maxAttempts,
                [key]: field.maximum + 1,
            };
            writeFileSync(join(root, 'bound.yaml'), stringify(value));
            expect((await initialize(root, 'bound.yaml')).error).toContain(`no greater than ${field.maximum}`);
        }
        const optionalInput = {
            ...example,
            inputPaths: undefined,
            evaluator: { command: 'bun', args: example.evaluatorPaths },
            finalEvaluator: undefined,
        };
        writeFileSync(join(root, 'optional.yaml'), stringify(optionalInput));
        expect((await initialize(root, 'optional.yaml')).ok).toBe(true);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('malformed and non-object contracts fail closed without snapshots', async () => {
    const root = fixture(codeExample());
    try {
        for (const [path, contents] of [
            ['bad.yaml', 'targetPaths: ['],
            ['bad.yml', '- list\n- instead-of-object'],
            ['scalar.yaml', 'hello'],
            ['empty.yaml', ''],
            ['duplicate.yaml', 'metric: maximize\nmetric: minimize'],
            ['bad.json', 'targetPaths: [target.txt]'],
        ] as const) {
            writeFileSync(join(root, path), contents);
            expect((await initialize(root, path)).ok).toBe(false);
        }
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
