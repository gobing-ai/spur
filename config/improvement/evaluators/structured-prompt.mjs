#!/usr/bin/env bun
/**
 * Bundled structured-prompt evaluator adapter (feature I64, task 1533; design §8.4).
 *
 * Self-contained on purpose: this asset ships inside the published config tree and is copied into a
 * run's protected artifact directory, so it imports `node:*` builtins only — never a checkout module
 * and never a workspace package value (the sp-plugin-standalone constraint class). Bun is the
 * declared runtime; nothing here knows which engine spawned it.
 *
 * What it measures, frozen by §8.4:
 * - argv is exactly `<adapter> <bindingsPath> <casesPath>` in the candidate snapshot's working
 *   directory; `bindings.json` is the frozen policy the resolver wrote and `casesPath` is one frozen
 *   case document (tuning or final).
 * - the measured subject is the CANDIDATE PROMPT BYTES: the declared `targetPath` file is read
 *   verbatim and sent as `prompt` in every request. Generic agent transcripts are never presumed to
 *   be JSON, no model is hardcoded, and no SDK/credential store is added.
 * - one bridge call per case over a configured one-shot stdio-JSON protocol: the child receives
 *   `{schemaVersion:1,caseId,prompt,input,settings}` on stdin and answers exactly one stdout object
 *   `{output,costUsd?}`. Literal argv is taken from the frozen bindings only, never from candidate or
 *   case text, and no shell is involved.
 * - scoring: `score` is the exact-match accuracy fraction over the case document, unit
 *   `fraction-correct`, metric `maximize`. A hard output-shape violation (key set or value type
 *   mismatch) or a failed `mustPass` case sets `passed: false`; a wrong ordinary value only lowers
 *   the score, so an imperfect baseline stays measurable and improvable.
 * - a malformed bridge protocol or a transport failure is NO measurement: a nonzero exit with a
 *   machine-readable reason, never a fabricated zero and never a fallback to writing heuristics. An
 *   actual model output with the wrong structure IS a measured `passed: false` result.
 * - `costUsd` is summed only if every call reports a finite non-negative value; otherwise it is
 *   omitted so the engine keeps its own `null`. Complete mutation/model spend stays unknown.
 * - calls run strictly serially (one synchronous child per case) and the adapter adds no timer: the
 *   ProcessExecutor's deadline/process-group cleanup is the only outer bound, and no child is
 *   detached, so a supported Unix host has no hanging descendant after cancellation.
 *
 * Protection boundary (declared): bridge scripts and their imported data/modules must be declared in
 * `bindings.inputPaths`; this adapter validates those declarations (relative, existing regular files)
 * and refuses a local file argument that is not declared, but it never imports, executes or
 * static-scans a bridge module to discover dependencies — the inconsistent outer argv validator
 * cannot see script paths nested in `bindings.json`, so the declaration is the only evidence. The
 * declared hashes are recorded by the preparation record (task 1531); `execution.identity` is a
 * caller-declared bridge/model version string, not a verified probe.
 *
 * In-process hardening: no candidate or bridge code is ever imported into this process (unlike the
 * code-latency adapter, the measured subject is data), so the primitives used to build the report are
 * captured before any child runs, every loop is indexed, no comparison path dispatches through a
 * prototype, and the result envelope is emitted exactly once through a pre-captured writer with any
 * `Object.prototype.toJSON` hook removed first. The bridge's own stdout is captured output, never this
 * process's report channel.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const UNIT = 'fraction-correct';
const METRIC = 'maximize';
const AGGREGATION = 'mean';
const DIAGNOSTIC_SCHEMA_VERSION = 1;
/** Bounded diagnostics: a long case document cannot flood a receipt. */
const MAX_CASE_DIAGNOSTICS = 20;
const MAX_MISMATCHES_PER_CASE = 5;
const MAX_DETAIL_CHARS = 300;
/** Bridge stdout is captured whole; an oversized answer is refused rather than buffered without limit. */
const MAX_BRIDGE_STDOUT_BYTES = 4 * 1024 * 1024;

/** Declared case-count bounds (§8.4). An oversized document is refused, never silently truncated. */
const BOUNDS = {
    maxCases: { min: 1, max: 1000 },
};

const SCORING_POLICY =
    'score is the exact-match accuracy fraction over the case document; a hard output-shape violation or a failed mustPass case sets passed=false; a wrong ordinary value only lowers the score';
const PROTOCOL =
    'one stdin JSON request per case {schemaVersion:1,caseId,prompt,input,settings} -> exactly one stdout JSON object {output,costUsd?}';

/**
 * Intrinsics captured before any bridge child runs.
 *
 * The measured subject is data, so no bridge code reaches this realm — but the report itself is built
 * from these references, and a report channel that can be reshaped by a patched helper (or a
 * `toJSON` hook) is exactly the drift this seam refuses. Nothing below dispatches through a prototype.
 */
const RAW_STDOUT_WRITE = process.stdout.write.bind(process.stdout);
const RAW_STDERR_WRITE = process.stderr.write.bind(process.stderr);

const CAPTURED = Object.freeze({
    keys: Object.keys,
    isArray: Array.isArray,
    // `Reflect.apply` replaces `.call`/`.map`: a hook on a prototype method must not reshape a score.
    apply: Reflect.apply,
    map: Array.prototype.map,
    some: Array.prototype.some,
    stringify: JSON.stringify,
    parse: JSON.parse,
    isFinite: Number.isFinite,
    max: Math.max,
    floor: Math.floor,
    hasOwn: Object.hasOwn,
    objectPrototype: Object.prototype,
    deleteProperty: Reflect.deleteProperty,
    stdout: RAW_STDOUT_WRITE,
    stderr: RAW_STDERR_WRITE,
    sha256: (value) => createHash('sha256').update(value, 'utf8').digest('hex'),
});

/** A run that cannot produce a scalar score. Carries a machine-readable reason and diagnostics. */
class UnavailableMeasurement extends Error {
    constructor(reason, detail, diagnostics) {
        super(detail);
        this.name = 'UnavailableMeasurement';
        this.reason = reason;
        this.diagnostics = diagnostics;
    }
}

function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
}

function invalid(reason, detail) {
    return new UnavailableMeasurement(reason, detail);
}

/** Bound one diagnostic string so a noisy bridge cannot grow a receipt without limit. */
function boundedText(value) {
    let text;
    try {
        text = typeof value === 'string' ? value : CAPTURED.stringify(value);
    } catch {
        text = String(value);
    }
    const rendered = typeof text === 'string' ? text : String(value);
    return rendered.length > MAX_DETAIL_CHARS ? `${rendered.slice(0, MAX_DETAIL_CHARS)}...` : rendered;
}

/** The report channel: exactly one envelope, written through the captured writer. */
let emitted = false;

function emit(payload) {
    if (emitted) throw new Error('the adapter result envelope was already emitted');
    emitted = true;
    // A `toJSON` hook on `Object.prototype` would rewrite this very envelope before it is serialized.
    if (CAPTURED.objectPrototype.toJSON !== undefined) CAPTURED.deleteProperty(CAPTURED.objectPrototype, 'toJSON');
    CAPTURED.stdout(`${CAPTURED.stringify(payload)}\n`);
}

function refuse(reason, detail, diagnostics) {
    emit({
        error: 'unavailable-measurement',
        reason,
        detail: boundedText(detail),
        protocol: PROTOCOL,
        ...(diagnostics === undefined ? {} : { diagnostics }),
    });
    CAPTURED.stderr(`structured-prompt: ${reason}: ${boundedText(detail)}\n`);
    process.exitCode = 1;
}

/** A frozen binding path is always project-relative; traversal and absolute paths are refused. */
function relativeProjectPath(value, label) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw invalid('invalid-bindings', `${label} must be a non-empty string`);
    }
    const normalized = value.replaceAll('\\', '/');
    if (/^(?:\/|[A-Za-z]:\/)/.test(normalized) || normalized.split('/').includes('..')) {
        throw invalid('invalid-bindings', `${label} must stay inside the candidate snapshot: ${boundedText(value)}`);
    }
    return normalized;
}

function boundedInteger(value, label, bounds) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < bounds.min || value > bounds.max) {
        throw invalid(
            'invalid-bindings',
            `${label} must be an integer from ${bounds.min} to ${bounds.max}, received ${boundedText(value)}`,
        );
    }
    return value;
}

function nonEmptyString(value, label) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw invalid('invalid-bindings', `${label} must be a non-empty string`);
    }
    return value;
}

function readJsonFile(path, label) {
    if (!existsSync(path)) throw invalid('missing-file', `declared JSON file is missing: ${label}`);
    let text;
    try {
        text = readFileSync(path, 'utf8');
    } catch (error) {
        throw invalid('unreadable-json', `${label} could not be read: ${boundedText(messageOf(error))}`);
    }
    try {
        return CAPTURED.parse(text);
    } catch (error) {
        throw invalid('unreadable-json', `${label} is not valid JSON: ${boundedText(messageOf(error))}`);
    }
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !CAPTURED.isArray(value);
}

/**
 * Validate the frozen binding policy the resolver wrote.
 *
 * No runtime policy is re-derived here: `maxCases` and the serial bridge declaration are the frozen
 * values, and `identity` is a declared version string (never a probe).
 */
function readBindings(path) {
    const raw = readJsonFile(path, 'bindings.json');
    if (!isPlainObject(raw)) throw invalid('invalid-bindings', 'bindings must be a JSON object');
    if (!CAPTURED.hasOwn(raw, 'execution') || !isPlainObject(raw.execution)) {
        throw invalid('invalid-bindings', 'bindings.execution must declare the one-shot bridge');
    }
    const execution = raw.execution;
    const args = execution.args;
    if (!CAPTURED.isArray(args))
        throw invalid('invalid-bindings', 'bindings.execution.args must be an array of strings');
    for (let index = 0; index < args.length; index += 1) {
        if (typeof args[index] !== 'string') {
            throw invalid('invalid-bindings', `bindings.execution.args[${index}] must be a string`);
        }
    }
    const inputPaths = CAPTURED.hasOwn(raw, 'inputPaths') ? raw.inputPaths : [];
    if (!CAPTURED.isArray(inputPaths))
        throw invalid('invalid-bindings', 'bindings.inputPaths must be an array of strings');
    const declared = [];
    for (let index = 0; index < inputPaths.length; index += 1) {
        declared[index] = relativeProjectPath(inputPaths[index], `inputPaths[${index}]`);
    }
    const settingsPath =
        raw.settingsPath === undefined ? undefined : relativeProjectPath(raw.settingsPath, 'bindings.settingsPath');
    return {
        targetPath: relativeProjectPath(raw.targetPath, 'bindings.targetPath'),
        settingsPath,
        execution: {
            command: nonEmptyString(execution.command, 'bindings.execution.command'),
            args: CAPTURED.apply(CAPTURED.map, args, [(arg) => arg]),
            identity: nonEmptyString(execution.identity, 'bindings.execution.identity'),
        },
        inputPaths: declared,
        maxCases: boundedInteger(raw.maxCases, 'bindings.maxCases', BOUNDS.maxCases),
    };
}

/** A JSON value's JSON type: `null` is its own type, not `object`. */
function jsonType(value) {
    if (value === null) return 'null';
    if (CAPTURED.isArray(value)) return 'array';
    return typeof value;
}

/** Require a nonempty flat object of finite JSON scalars (the frozen §8.4 expected-value shape). */
function readExpected(value, label) {
    if (!isPlainObject(value)) throw invalid('invalid-cases', `${label} must be a flat object of JSON scalars`);
    const keys = CAPTURED.keys(value);
    if (keys.length === 0) throw invalid('invalid-cases', `${label} must not be empty`);
    for (let index = 0; index < keys.length; index += 1) {
        const key = keys[index];
        const field = value[key];
        const type = jsonType(field);
        const scalar = type === 'string' || type === 'boolean' || type === 'null' || type === 'number';
        if (!scalar) {
            throw invalid(
                'invalid-cases',
                `${label}.${boundedText(key)} must be a JSON string, number, boolean or null`,
            );
        }
        if (type === 'number' && !CAPTURED.isFinite(field)) {
            throw invalid('invalid-cases', `${label}.${boundedText(key)} must be a finite number`);
        }
    }
    return value;
}

/** A nonempty array of `{id,input,expected,mustPass?}` with unique ids; any other document is refused. */
function readCases(path) {
    const document = readJsonFile(path, 'cases');
    if (!CAPTURED.isArray(document) || document.length === 0) {
        throw invalid('invalid-cases', 'cases must be a nonempty JSON array');
    }
    const ids = [];
    const cases = [];
    for (let index = 0; index < document.length; index += 1) {
        const entry = document[index];
        if (!isPlainObject(entry)) throw invalid('invalid-cases', `cases[${index}] must be an object`);
        const id = entry.id;
        if (typeof id !== 'string' || id.trim() === '') {
            throw invalid('invalid-cases', `cases[${index}] must declare a non-empty string id`);
        }
        for (let seen = 0; seen < ids.length; seen += 1) {
            if (ids[seen] === id) throw invalid('invalid-cases', `case id ${boundedText(id)} is duplicated`);
        }
        ids[ids.length] = id;
        if (!CAPTURED.hasOwn(entry, 'input'))
            throw invalid('invalid-cases', `case ${boundedText(id)} must declare input`);
        if (!CAPTURED.hasOwn(entry, 'expected')) {
            throw invalid('invalid-cases', `case ${boundedText(id)} must declare expected`);
        }
        if (entry.mustPass !== undefined && typeof entry.mustPass !== 'boolean') {
            throw invalid('invalid-cases', `case ${boundedText(id)} mustPass must be a boolean`);
        }
        cases[cases.length] = {
            id,
            input: entry.input,
            expected: readExpected(entry.expected, `case ${boundedText(id)} expected`),
            mustPass: entry.mustPass === true,
        };
    }
    return cases;
}

/**
 * Validate the declared protected inputs and the literal bridge argv.
 *
 * `inputPaths` must name existing project-relative regular files (bridge scripts and their imported
 * data/modules). A local file argument in `execution.args` that is NOT declared is refused: the outer
 * argv validator cannot see a script path nested in `bindings.json`, so an undeclared bridge module
 * would otherwise be measured while staying unprotected. Nothing is imported, executed or scanned.
 */
function readBridgeAssets(bindings) {
    const root = resolve(process.cwd());
    const inside = (path) => path === root || path.startsWith(`${root}${sep}`);
    const declared = [];
    for (let index = 0; index < bindings.inputPaths.length; index += 1) {
        const relative = bindings.inputPaths[index];
        const absolute = resolve(root, relative);
        if (!inside(absolute)) {
            throw invalid(
                'invalid-bindings',
                `inputPaths[${index}] escapes the candidate snapshot: ${boundedText(relative)}`,
            );
        }
        if (!existsSync(absolute) || !statSync(absolute).isFile()) {
            throw invalid(
                'missing-file',
                `declared bridge input is missing or not a regular file: ${boundedText(relative)}`,
            );
        }
        declared[declared.length] = relative;
    }
    for (let index = 0; index < bindings.execution.args.length; index += 1) {
        const arg = bindings.execution.args[index];
        const looksRelative = !/^(?:\/|[A-Za-z]:[\\/]|-)/.test(arg) && !arg.includes('..');
        if (!looksRelative) continue;
        const absolute = resolve(root, arg.replaceAll('\\', '/'));
        // Only an existing project file is a protected input candidate; flags and bare words are not.
        if (!inside(absolute) || !existsSync(absolute) || !statSync(absolute).isFile()) continue;
        const normalized = arg.replaceAll('\\', '/');
        let found = false;
        for (let entry = 0; entry < declared.length; entry += 1) {
            if (declared[entry] === normalized) found = true;
        }
        if (!found) {
            throw invalid(
                'undeclared-bridge-file',
                `bridge file argument ${boundedText(normalized)} is not declared in bindings.inputPaths`,
            );
        }
    }
    return { bridgeFiles: declared };
}

/** Read the candidate prompt bytes: the measured subject, used verbatim. */
function readPrompt(bindings) {
    const absolute = resolve(process.cwd(), bindings.targetPath);
    if (!existsSync(absolute) || !statSync(absolute).isFile()) {
        throw invalid('missing-target', `targetPath is missing or not a regular file: ${bindings.targetPath}`);
    }
    const bytes = readFileSync(absolute, 'utf8');
    return { bytes, sha256: CAPTURED.sha256(bytes) };
}

function readSettings(bindings) {
    if (bindings.settingsPath === undefined) return {};
    const parsed = readJsonFile(resolve(process.cwd(), bindings.settingsPath), 'bindings.settingsPath');
    if (!isPlainObject(parsed)) throw invalid('invalid-bindings', 'declared settings must be a JSON object');
    return parsed;
}

/**
 * One bridge call, strictly serial.
 *
 * The child inherits this environment and working directory, is never detached, gets no shell and is
 * given no timeout: the ProcessExecutor's deadline owns cancellation, and its process-group cleanup
 * reaches this child and its descendants.
 */
function callBridge(bindings, testCase, prompt, settings) {
    const request = {
        schemaVersion: 1,
        caseId: testCase.id,
        prompt,
        input: testCase.input,
        settings,
    };
    const child = spawnSync(bindings.execution.command, bindings.execution.args, {
        cwd: process.cwd(),
        input: CAPTURED.stringify(request),
        encoding: 'utf8',
        maxBuffer: MAX_BRIDGE_STDOUT_BYTES,
        windowsHide: true,
    });
    const diagnostics = {
        schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
        caseId: testCase.id,
        identity: bindings.execution.identity,
        protocol: PROTOCOL,
    };
    if (child.error !== undefined && child.error !== null) {
        throw new UnavailableMeasurement(
            'bridge-transport',
            `the bridge process could not produce a response for case ${boundedText(testCase.id)}: ${boundedText(messageOf(child.error))}`,
            diagnostics,
        );
    }
    if (child.signal !== null && child.signal !== undefined) {
        throw new UnavailableMeasurement(
            'bridge-transport',
            `the bridge process was terminated by ${String(child.signal)} for case ${boundedText(testCase.id)}`,
            diagnostics,
        );
    }
    if (child.status !== 0) {
        throw new UnavailableMeasurement(
            'bridge-transport',
            `the bridge process exited ${String(child.status)} for case ${boundedText(testCase.id)}: ${boundedText(child.stderr)}`,
            diagnostics,
        );
    }
    return { envelope: parseEnvelope(child.stdout, testCase.id), request };
}

/** Exactly one stdout JSON object `{output,costUsd?}`; anything else is a protocol violation. */
function parseEnvelope(stdout, caseId) {
    const trimmed = typeof stdout === 'string' ? stdout.trim() : '';
    if (trimmed === '') {
        throw invalid('bridge-protocol', `the bridge wrote no object for case ${boundedText(caseId)}`);
    }
    let value;
    try {
        value = CAPTURED.parse(trimmed);
    } catch {
        throw invalid(
            'bridge-protocol',
            `the bridge stdout for case ${boundedText(caseId)} is not one strict JSON object: ${boundedText(trimmed)}`,
        );
    }
    if (!isPlainObject(value)) {
        throw invalid('bridge-protocol', `the bridge stdout for case ${boundedText(caseId)} must be a JSON object`);
    }
    const keys = CAPTURED.keys(value);
    for (let index = 0; index < keys.length; index += 1) {
        const key = keys[index];
        if (key !== 'output' && key !== 'costUsd') {
            throw invalid(
                'bridge-protocol',
                `the bridge envelope for case ${boundedText(caseId)} declares an unsupported field: ${boundedText(key)}`,
            );
        }
    }
    if (!CAPTURED.hasOwn(value, 'output')) {
        throw invalid('bridge-protocol', `the bridge envelope for case ${boundedText(caseId)} has no output`);
    }
    const cost = value.costUsd;
    if (cost !== undefined && (typeof cost !== 'number' || !CAPTURED.isFinite(cost) || cost < 0)) {
        throw invalid(
            'bridge-protocol',
            `the bridge costUsd for case ${boundedText(caseId)} must be finite and non-negative: ${boundedText(cost)}`,
        );
    }
    return { output: value.output, costUsd: typeof cost === 'number' ? cost : null };
}

/**
 * Hard output shape: the key sets match and every value keeps the expected JSON type.
 *
 * Returns the mismatch diagnostics of the first failure, or null when the shape is acceptable.
 */
function shapeMismatches(output, expected) {
    if (!isPlainObject(output))
        return [{ key: '<output>', reason: `output is ${jsonType(output)}, not a flat object` }];
    const actualKeys = CAPTURED.keys(output);
    const expectedKeys = CAPTURED.keys(expected);
    const mismatches = [];
    for (let index = 0; index < expectedKeys.length; index += 1) {
        const key = expectedKeys[index];
        if (!CAPTURED.hasOwn(output, key)) {
            if (mismatches.length < MAX_MISMATCHES_PER_CASE)
                mismatches[mismatches.length] = { key, reason: 'missing-key' };
            continue;
        }
        const actualType = jsonType(output[key]);
        const expectedType = jsonType(expected[key]);
        if (actualType !== expectedType && mismatches.length < MAX_MISMATCHES_PER_CASE) {
            mismatches[mismatches.length] = { key, reason: 'type-mismatch', expectedType, actualType };
        }
    }
    for (let index = 0; index < actualKeys.length; index += 1) {
        const key = actualKeys[index];
        if (!CAPTURED.hasOwn(expected, key) && mismatches.length < MAX_MISMATCHES_PER_CASE) {
            mismatches[mismatches.length] = { key, reason: 'unexpected-key' };
        }
    }
    return mismatches.length === 0 ? null : mismatches;
}

/** Exact expected values, only meaningful once the shape holds. */
function exactMatch(output, expected) {
    const keys = CAPTURED.keys(expected);
    for (let index = 0; index < keys.length; index += 1) {
        const key = keys[index];
        if (output[key] !== expected[key]) return false;
    }
    return true;
}

function measure(argv) {
    if (argv.length !== 2) throw invalid('usage', 'usage: structured-prompt.mjs <bindingsPath> <casesPath>');
    const bindings = readBindings(argv[0]);
    const cases = readCases(argv[1]);
    if (cases.length > bindings.maxCases) {
        throw invalid(
            'max-cases-exceeded',
            `the case document declares ${cases.length} cases but the frozen maxCases is ${bindings.maxCases}; declare a bounded selection instead of truncating`,
        );
    }
    const { bridgeFiles } = readBridgeAssets(bindings);
    const prompt = readPrompt(bindings);
    const settings = readSettings(bindings);

    const perCase = [];
    let exactCount = 0;
    let mustPassCount = 0;
    let shapeViolations = 0;
    let mustPassFailures = 0;
    let allCostsKnown = true;
    let totalCost = 0;

    // Serial by construction: one synchronous child per case, in document order.
    for (let index = 0; index < cases.length; index += 1) {
        const testCase = cases[index];
        if (testCase.mustPass) mustPassCount += 1;
        const { envelope } = callBridge(bindings, testCase, prompt.bytes, settings);
        const mismatches = shapeMismatches(envelope.output, testCase.expected);
        const exact = mismatches === null && exactMatch(envelope.output, testCase.expected);
        if (mismatches !== null) shapeViolations += 1;
        else if (exact) exactCount += 1;
        if (testCase.mustPass && !exact) mustPassFailures += 1;
        if (envelope.costUsd === null) allCostsKnown = false;
        else totalCost += envelope.costUsd;
        if (perCase.length < MAX_CASE_DIAGNOSTICS) {
            perCase[perCase.length] = {
                caseId: testCase.id,
                mustPass: testCase.mustPass,
                shape: mismatches === null ? 'ok' : 'violation',
                exact,
                ...(mismatches === null ? {} : { mismatches }),
                ...(envelope.costUsd === null ? {} : { costUsd: envelope.costUsd }),
            };
        }
    }

    const score = exactCount / cases.length;
    const passed = shapeViolations === 0 && mustPassFailures === 0;
    const diagnostics = {
        schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
        unit: UNIT,
        metric: METRIC,
        aggregation: AGGREGATION,
        caseCount: cases.length,
        mustPassCount,
        exactCount,
        accuracy: score,
        shapeViolations,
        mustPassFailures,
        // The exact call count of this invocation: one serial bridge call per case, no repeats here.
        bridgeCalls: cases.length,
        callBudget: { caseCount: cases.length, callsPerInvocation: cases.length, maxCases: bindings.maxCases },
        bridgeFiles,
        bridgeIdentity: bindings.execution.identity,
        candidatePromptSha256: prompt.sha256,
        candidatePromptBytes: prompt.bytes.length,
        costKnown: allCostsKnown,
        scoringPolicy: SCORING_POLICY,
        protocol: PROTOCOL,
        perCase,
    };
    return {
        score,
        passed,
        unit: UNIT,
        metric: METRIC,
        diagnostics,
        ...(allCostsKnown ? { costUsd: totalCost } : {}),
    };
}

try {
    emit(measure(process.argv.slice(2)));
} catch (error) {
    if (error instanceof UnavailableMeasurement) refuse(error.reason, error.message, error.diagnostics);
    else refuse('adapter-failure', messageOf(error));
}
