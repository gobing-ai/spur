#!/usr/bin/env bun

/**
 * Bundled loaded-skill-behavior evaluator adapter (feature I65, task 1536; design
 * docs/design/measured-improvement-evaluator-catalog.md §4.2).
 *
 * Self-contained on purpose: this asset ships inside the published config tree and is copied into a
 * run's protected artifact directory, so it imports `node:*`/`bun:*` builtins only.
 *
 * What it measures, frozen by §4.2:
 * - argv is exactly `<adapter> <bindingsPath> <casesPath>` in the candidate snapshot's working
 *   directory. For every case the adapter reads the ACTUAL candidate skill bytes, hashes them into a
 *   manifest, and sends `{schemaVersion:1,caseId,skill:{entry,files:[{path,sha256,content}],
 *   manifestHash},input,settings,expectedExecutionIdentity}` to the operator-configured bridge on
 *   stdin.
 * - the bridge must answer exactly one envelope `{output,costUsd?,loadedSkill,executionIdentity}`.
 *   `loadedSkill` is compared against the candidate manifest (entry, manifestHash, per-file hashes)
 *   and `executionIdentity` against the frozen expected identity; a mismatch is NO measurement. A
 *   bridge that substitutes an installed skill, continues a previous conversation or reports a
 *   different model cannot qualify — the receipt is checked, not trusted.
 * - score is the exact-match accuracy fraction over the case document (unit `fraction`, metric
 *   `maximize`). A hard output-shape violation or a failed `mustPass` case sets `passed: false`;
 *   only an `unsupported` capability report or a transport/protocol failure is NO measurement.
 * - controls: the declared `controlSkills.good` and `.broken` manifests run on the SAME settings and
 *   the tuning-drawn control case subset on every invocation. Good must pass every selected case;
 *   broken must return valid structured output yet fail at least one mandatory assertion. Any other
 *   combination refuses qualification.
 * - `costUsd` is summed only if every actual call reports a finite non-negative value.
 *
 * Trust limits (declared, §4.2): a bridge is trusted executable code. Hashes prove WHICH bytes were
 * sent, never that the host obeyed them; a dishonest bridge can self-report success. Fixture
 * receipts prove protocol only. Tool/action-trace behaviour is out of scope for this profile.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const UNIT = 'fraction';
const METRIC = 'maximize';
const AGGREGATION = 'manifest';
const DIAGNOSTIC_SCHEMA_VERSION = 1;
const MAX_CASE_DIAGNOSTICS = 40;
const MAX_DETAIL_CHARS = 400;
const BOUNDS = { maxCases: { min: 1, max: 1000 } };
const SCORING_POLICY =
    'score is the exact-match accuracy fraction over the case document; a hard output-shape violation or a failed mustPass case sets passed=false; a wrong ordinary value only lowers the score';
const PROTOCOL =
    'one stdin JSON request per case {schemaVersion:1,caseId,skill,input,settings,expectedExecutionIdentity} -> exactly one stdout JSON object {output,costUsd?,loadedSkill,executionIdentity}';
const CONTROL_POLICY =
    'good must pass every selected control case; broken must return valid structured output but fail at least one mandatory (mustPass) control case';

class UnavailableMeasurement extends Error {
    constructor(reason, detail, diagnostics) {
        super(detail);
        this.name = 'UnavailableMeasurement';
        this.reason = reason;
        this.diagnostics = diagnostics;
    }
}

function invalid(reason, detail) {
    return new UnavailableMeasurement(reason, detail);
}

function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
}

function boundedText(value) {
    let text;
    try {
        text = typeof value === 'string' ? value : JSON.stringify(value);
    } catch {
        text = String(value);
    }
    if (text === undefined) return 'undefined';
    return text.length > MAX_DETAIL_CHARS ? `${text.slice(0, MAX_DETAIL_CHARS)}…` : text;
}

function emit(payload) {
    process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function refuse(reason, detail, diagnostics) {
    emit({
        error: 'unavailable-measurement',
        reason,
        detail: boundedText(detail),
        ...(diagnostics === undefined ? {} : { diagnostics }),
    });
    process.stderr.write(`loaded-skill-behavior: ${reason}: ${boundedText(detail)}\n`);
    process.exitCode = 1;
}

function readJsonFile(path) {
    let text;
    try {
        text = readFileSync(path, 'utf8');
    } catch (error) {
        throw invalid('missing-input', `cannot read ${path}: ${messageOf(error)}`);
    }
    try {
        return JSON.parse(text);
    } catch (error) {
        throw invalid('invalid-json', `${path} is not valid JSON: ${messageOf(error)}`);
    }
}

function relativeProjectPath(value, label) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw invalid('invalid-bindings', `${label} must be a non-empty string`);
    }
    const normalized = value.replaceAll('\\', '/');
    if (normalized.startsWith('/') || normalized.split('/').some((part) => part === '..')) {
        throw invalid('invalid-bindings', `${label} must be a relative path without traversal`);
    }
    return normalized;
}

function nonEmptyString(value, label) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw invalid('invalid-bindings', `${label} must be a non-empty string`);
    }
    return value;
}

function stringList(value, label, minLength) {
    if (!Array.isArray(value) || value.length < minLength || !value.every((item) => typeof item === 'string')) {
        throw invalid('invalid-bindings', `${label} must be an array of at least ${minLength} strings`);
    }
    const list = value.map((item, index) => relativeProjectPath(item, `${label}[${index}]`));
    if (new Set(list).size !== list.length) throw invalid('invalid-bindings', `${label} must not contain duplicates`);
    return list;
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readManifest(value, label) {
    if (!isPlainObject(value)) throw invalid('invalid-bindings', `${label} must declare entry and files`);
    for (const key of Object.keys(value)) {
        if (key !== 'entry' && key !== 'files') {
            throw invalid('invalid-bindings', `${label}.${key} is not a manifest field`);
        }
    }
    const entry = relativeProjectPath(value.entry, `${label}.entry`);
    const files = stringList(value.files, `${label}.files`, 1);
    if (!files.includes(entry)) {
        throw invalid('invalid-bindings', `${label}.files must include its own entry ${entry}`);
    }
    return { entry, files };
}

function readBindings(path) {
    const raw = readJsonFile(path);
    if (!isPlainObject(raw)) throw invalid('invalid-bindings', 'bindings must be a JSON object');
    const execution = raw.execution;
    if (!isPlainObject(execution)) throw invalid('invalid-bindings', 'bindings.execution must declare the bridge');
    const args = execution.args;
    if (!Array.isArray(args) || !args.every((arg) => typeof arg === 'string')) {
        throw invalid('invalid-bindings', 'bindings.execution.args must be an array of strings');
    }
    const identity = raw.executionIdentity;
    if (!isPlainObject(identity)) {
        throw invalid('invalid-bindings', 'bindings.executionIdentity must declare executor and model');
    }
    const controls = raw.controlSkills;
    if (!isPlainObject(controls)) {
        throw invalid('invalid-bindings', 'bindings.controlSkills must declare good, broken and cases');
    }
    const maxCases = raw.maxCases;
    if (!Number.isInteger(maxCases) || maxCases < BOUNDS.maxCases.min || maxCases > BOUNDS.maxCases.max) {
        throw invalid(
            'invalid-bindings',
            `bindings.maxCases must be an integer from ${BOUNDS.maxCases.min} to ${BOUNDS.maxCases.max}`,
        );
    }
    return {
        targetPath: relativeProjectPath(raw.targetPath, 'bindings.targetPath'),
        tuningCases: relativeProjectPath(raw.tuningCases, 'bindings.tuningCases'),
        skillFiles: stringList(raw.skillFiles, 'bindings.skillFiles', 1),
        settingsPath:
            raw.settingsPath === undefined ? undefined : relativeProjectPath(raw.settingsPath, 'bindings.settingsPath'),
        execution: {
            command: nonEmptyString(execution.command, 'bindings.execution.command'),
            args: [...args],
            identity: nonEmptyString(execution.identity, 'bindings.execution.identity'),
        },
        executionIdentity: {
            executor: nonEmptyString(identity.executor, 'bindings.executionIdentity.executor'),
            model: nonEmptyString(identity.model, 'bindings.executionIdentity.model'),
            ...(identity.version === undefined
                ? {}
                : { version: nonEmptyString(identity.version, 'bindings.executionIdentity.version') }),
            ...(identity.settingsHash === undefined
                ? {}
                : { settingsHash: nonEmptyString(identity.settingsHash, 'bindings.executionIdentity.settingsHash') }),
        },
        controlSkills: {
            good: readManifest(controls.good, 'bindings.controlSkills.good'),
            broken: readManifest(controls.broken, 'bindings.controlSkills.broken'),
            cases: stringList(controls.cases, 'bindings.controlSkills.cases', 1),
        },
        maxCases,
    };
}

function readCases(path) {
    const document = readJsonFile(path);
    if (!Array.isArray(document) || document.length === 0) {
        throw invalid('invalid-cases', 'cases must be a nonempty JSON array');
    }
    const ids = new Set();
    return document.map((entry, index) => {
        if (!isPlainObject(entry)) throw invalid('invalid-cases', `cases[${index}] must be an object`);
        const id = entry.id;
        if (typeof id !== 'string' || id.trim() === '') {
            throw invalid('invalid-cases', `cases[${index}] must declare a non-empty string id`);
        }
        if (ids.has(id)) throw invalid('invalid-cases', `case id ${boundedText(id)} is duplicated`);
        ids.add(id);
        if (!Object.hasOwn(entry, 'input'))
            throw invalid('invalid-cases', `case ${boundedText(id)} must declare input`);
        const expected = entry.expected;
        if (!isPlainObject(expected) || Object.keys(expected).length === 0) {
            throw invalid('invalid-cases', `case ${boundedText(id)} expected must be a nonempty flat object`);
        }
        for (const [field, value] of Object.entries(expected)) {
            const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
            if (!['string', 'number', 'boolean', 'null'].includes(type)) {
                throw invalid('invalid-cases', `case ${boundedText(id)} expected.${field} must be a JSON scalar`);
            }
        }
        if (entry.mustPass !== undefined && typeof entry.mustPass !== 'boolean') {
            throw invalid('invalid-cases', `case ${boundedText(id)} mustPass must be a boolean`);
        }
        return { id, input: entry.input, expected, mustPass: entry.mustPass === true };
    });
}

function readSettings(bindings) {
    if (bindings.settingsPath === undefined) return {};
    const settings = readJsonFile(bindings.settingsPath);
    if (!isPlainObject(settings)) throw invalid('invalid-settings', 'settings must be a JSON object');
    return settings;
}

function assertInsideCandidateRoot(targetPath, label) {
    const candidateRoot = resolve(process.cwd());
    const target = resolve(candidateRoot, targetPath);
    if (target !== candidateRoot && !target.startsWith(`${candidateRoot}${sep}`)) {
        throw invalid('invalid-bindings', `${label} escapes the candidate snapshot: ${targetPath}`);
    }
    if (!existsSync(target)) throw invalid('missing-skill-file', `${label} does not exist: ${targetPath}`);
    return target;
}

/** SHA-256 of the ordered `{path,sha256}` list: the identity a bridge must report back. */
function manifestHash(entry, files) {
    const canonical = JSON.stringify({
        entry,
        // Only {path,sha256}: contents ride the request, so a bridge can reproduce this from what it loaded.
        files: files
            .map((file) => ({ path: file.path, sha256: file.sha256 }))
            .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0)),
    });
    return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/** Read the declared skill manifest from the candidate snapshot; every byte is sent, not a name. */
function readSkill(manifest) {
    const files = manifest.files.map((path) => {
        const absolute = assertInsideCandidateRoot(path, `skill file ${path}`);
        const content = readFileSync(absolute, 'utf8');
        return { path, sha256: createHash('sha256').update(content, 'utf8').digest('hex'), content };
    });
    return { entry: manifest.entry, files, manifestHash: manifestHash(manifest.entry, files) };
}

function callBridge(bindings, testCase, skill, settings) {
    const request = {
        schemaVersion: 1,
        caseId: testCase.id,
        skill,
        input: testCase.input,
        settings,
        expectedExecutionIdentity: bindings.executionIdentity,
    };
    const child = spawnSync(bindings.execution.command, bindings.execution.args, {
        input: `${JSON.stringify(request)}\n`,
        encoding: 'utf8',
        cwd: process.cwd(),
        maxBuffer: 8 * 1024 * 1024,
    });
    const diagnostics = {
        schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
        caseId: testCase.id,
        identity: bindings.execution.identity,
        protocol: PROTOCOL,
    };
    if (child.error !== undefined && child.error !== null) {
        throw invalid(
            'bridge-failed',
            `bridge could not start for case ${boundedText(testCase.id)}: ${messageOf(child.error)}`,
        );
    }
    if (child.status !== 0) {
        const stderr = typeof child.stderr === 'string' ? child.stderr.trim() : '';
        // A bridge that reports "unsupported" has NOT measured anything: capability, not failure.
        const unsupported = stderr !== '' && /unsupported/i.test(stderr);
        throw invalid(
            unsupported ? 'unsupported-capability' : 'bridge-failed',
            `bridge exited ${String(child.status)} for case ${boundedText(testCase.id)}: ${boundedText(stderr)}`,
        );
    }
    return { envelope: parseEnvelope(child.stdout, testCase.id), diagnostics };
}

function parseEnvelope(stdout, caseId) {
    const trimmed = typeof stdout === 'string' ? stdout.trim() : '';
    if (trimmed === '') throw invalid('bridge-protocol', `the bridge wrote no object for case ${boundedText(caseId)}`);
    let value;
    try {
        value = JSON.parse(trimmed);
    } catch (error) {
        throw invalid(
            'bridge-protocol',
            `the bridge output for case ${boundedText(caseId)} is not JSON: ${messageOf(error)}`,
        );
    }
    if (!isPlainObject(value))
        throw invalid('bridge-protocol', `the bridge output for case ${boundedText(caseId)} must be an object`);
    for (const key of Object.keys(value)) {
        if (!['output', 'costUsd', 'loadedSkill', 'executionIdentity'].includes(key)) {
            throw invalid(
                'bridge-protocol',
                `the bridge envelope for case ${boundedText(caseId)} declares an unsupported field: ${boundedText(key)}`,
            );
        }
    }
    if (!Object.hasOwn(value, 'output')) {
        throw invalid('bridge-protocol', `the bridge envelope for case ${boundedText(caseId)} must declare output`);
    }
    const cost = value.costUsd;
    if (cost !== undefined && (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0)) {
        throw invalid(
            'bridge-protocol',
            `the bridge costUsd for case ${boundedText(caseId)} must be finite and non-negative`,
        );
    }
    if (!isPlainObject(value.loadedSkill)) {
        throw invalid('bridge-protocol', `the bridge envelope for case ${boundedText(caseId)} must report loadedSkill`);
    }
    if (!isPlainObject(value.executionIdentity)) {
        throw invalid(
            'bridge-protocol',
            `the bridge envelope for case ${boundedText(caseId)} must report executionIdentity`,
        );
    }
    return {
        output: value.output,
        costUsd: typeof cost === 'number' ? cost : null,
        loadedSkill: value.loadedSkill,
        executionIdentity: value.executionIdentity,
    };
}

/** The consumed manifest must be exactly the candidate manifest; a name match is not loading. */
function assertConsumedSkill(loadedSkill, skill, caseId) {
    if (loadedSkill.entry !== skill.entry) {
        throw invalid(
            'skill-not-loaded',
            `bridge consumed entry ${boundedText(loadedSkill.entry)} for case ${boundedText(caseId)} instead of ${skill.entry}`,
        );
    }
    if (loadedSkill.manifestHash !== skill.manifestHash) {
        throw invalid(
            'skill-not-loaded',
            `bridge manifestHash does not match the candidate manifest for case ${boundedText(caseId)}`,
        );
    }
    if (!Array.isArray(loadedSkill.files)) {
        throw invalid('skill-not-loaded', `bridge must report the consumed files for case ${boundedText(caseId)}`);
    }
    const reported = new Map();
    for (const file of loadedSkill.files) {
        if (!isPlainObject(file) || typeof file.path !== 'string' || typeof file.sha256 !== 'string') {
            throw invalid(
                'skill-not-loaded',
                `bridge reported a malformed consumed file for case ${boundedText(caseId)}`,
            );
        }
        reported.set(file.path, file.sha256);
    }
    if (reported.size !== skill.files.length) {
        throw invalid(
            'skill-not-loaded',
            `bridge consumed ${reported.size} files instead of ${skill.files.length} for case ${boundedText(caseId)}`,
        );
    }
    for (const file of skill.files) {
        if (reported.get(file.path) !== file.sha256) {
            throw invalid(
                'skill-not-loaded',
                `bridge consumed different bytes for ${file.path} in case ${boundedText(caseId)}`,
            );
        }
    }
}

/** The bridge must be the frozen executor/model/version and settings, or the run is not comparable. */
function assertExecutionIdentity(identity, expected, caseId) {
    if (identity.executor !== expected.executor || identity.model !== expected.model) {
        throw invalid(
            'identity-mismatch',
            `bridge reported ${boundedText(identity.executor)}/${boundedText(identity.model)} for case ${boundedText(caseId)}; the frozen identity is ${expected.executor}/${expected.model}`,
        );
    }
    if (expected.version !== undefined && identity.version !== expected.version) {
        throw invalid(
            'identity-mismatch',
            `bridge reported version ${boundedText(identity.version)}; the frozen version is ${expected.version}`,
        );
    }
    if (expected.settingsHash !== undefined && identity.settingsHash !== expected.settingsHash) {
        throw invalid(
            'identity-mismatch',
            `bridge reported settingsHash ${boundedText(identity.settingsHash)}; the frozen settingsHash is ${expected.settingsHash}`,
        );
    }
}

function shapeMismatches(output, expected) {
    if (!isPlainObject(output)) return [{ field: '<output>', reason: 'output must be a JSON object' }];
    const expectedKeys = Object.keys(expected);
    const outputKeys = Object.keys(output);
    const mismatches = [];
    for (const key of expectedKeys) {
        if (!Object.hasOwn(output, key)) {
            mismatches.push({ field: key, reason: 'missing field' });
            continue;
        }
        const type = output[key] === null ? 'null' : Array.isArray(output[key]) ? 'array' : typeof output[key];
        const expectedType = expected[key] === null ? 'null' : typeof expected[key];
        if (type !== expectedType) mismatches.push({ field: key, reason: `expected ${expectedType}, got ${type}` });
    }
    for (const key of outputKeys) {
        if (!expectedKeys.includes(key)) mismatches.push({ field: key, reason: 'unknown field' });
    }
    return mismatches.length === 0 ? null : mismatches;
}

function exactMatch(output, expected) {
    for (const key of Object.keys(expected)) {
        if (output[key] !== expected[key]) return false;
    }
    return true;
}

/** Score one case document against one skill manifest; returns the exact-match verdict per case. */
function scoreCases(bindings, cases, skill, settings) {
    const results = [];
    let allCostsKnown = true;
    let totalCost = 0;
    for (const testCase of cases) {
        const { envelope } = callBridge(bindings, testCase, skill, settings);
        assertConsumedSkill(envelope.loadedSkill, skill, testCase.id);
        assertExecutionIdentity(envelope.executionIdentity, bindings.executionIdentity, testCase.id);
        const mismatches = shapeMismatches(envelope.output, testCase.expected);
        const exact = mismatches === null && exactMatch(envelope.output, testCase.expected);
        if (envelope.costUsd === null) allCostsKnown = false;
        else totalCost += envelope.costUsd;
        results.push({
            caseId: testCase.id,
            mustPass: testCase.mustPass,
            shape: mismatches === null ? 'ok' : 'violation',
            exact,
            mismatches,
        });
    }
    return { results, allCostsKnown, totalCost };
}

/**
 * Run the frozen good/broken controls on the tuning-drawn subset; refusals name the failed policy.
 * The subset always resolves from the frozen tuning document: the finalEvaluator passes the final
 * cases, which need not repeat tuning ids, yet controls still run on every invocation (design §4.2).
 */
function runControls(bindings, settings) {
    const selected = bindings.controlSkills.cases;
    const byId = new Map(readCases(bindings.tuningCases).map((testCase) => [testCase.id, testCase]));
    const subset = [];
    for (const id of selected) {
        const testCase = byId.get(id);
        if (testCase === undefined) {
            throw invalid(
                'control-case-unavailable',
                `controlSkills.cases names ${id}, which the tuning case document does not declare`,
            );
        }
        subset.push(testCase);
    }
    if (!subset.some((testCase) => testCase.mustPass)) {
        throw invalid(
            'control-case-unavailable',
            'the control case subset must contain at least one mustPass assertion',
        );
    }
    const good = scoreCases(bindings, subset, readSkill(bindings.controlSkills.good), settings);
    const broken = scoreCases(bindings, subset, readSkill(bindings.controlSkills.broken), settings);
    const goodPassed = good.results.every((result) => result.exact);
    const brokenMandatoryFailures = broken.results.filter((result) => result.mustPass && !result.exact).length;
    const diagnostics = {
        schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
        controlCases: subset.map((testCase) => testCase.id),
        good: { passed: goodPassed, results: good.results },
        broken: { mandatoryFailures: brokenMandatoryFailures, results: broken.results },
        controlPolicy: CONTROL_POLICY,
    };
    if (!goodPassed) {
        throw new UnavailableMeasurement(
            'control-good-failed',
            'the good control skill did not pass every selected control case, so sensitivity cannot be established',
            diagnostics,
        );
    }
    if (brokenMandatoryFailures === 0) {
        throw new UnavailableMeasurement(
            'control-not-discriminating',
            'the broken control skill passed every mandatory assertion, so this workload cannot distinguish instruction changes',
            diagnostics,
        );
    }
    return {
        diagnostics,
        allCostsKnown: good.allCostsKnown && broken.allCostsKnown,
        totalCost: good.totalCost + broken.totalCost,
    };
}

function measure(argv) {
    if (argv.length !== 2) throw invalid('usage', 'usage: loaded-skill-behavior.mjs <bindingsPath> <casesPath>');
    const bindings = readBindings(argv[0]);
    const cases = readCases(argv[1]);
    if (cases.length > bindings.maxCases) {
        throw invalid(
            'max-cases-exceeded',
            `the case document declares ${cases.length} cases but the frozen maxCases is ${bindings.maxCases}; declare a bounded selection instead of truncating`,
        );
    }
    const settings = readSettings(bindings);
    const controls = runControls(bindings, settings);
    const skill = readSkill({ entry: bindings.targetPath, files: bindings.skillFiles });
    const scored = scoreCases(bindings, cases, skill, settings);

    const exactCount = scored.results.filter((result) => result.exact).length;
    const shapeViolations = scored.results.filter((result) => result.shape === 'violation').length;
    const mustPassFailures = scored.results.filter((result) => result.mustPass && !result.exact).length;
    const score = exactCount / cases.length;
    const passed = shapeViolations === 0 && mustPassFailures === 0;
    const allCostsKnown = scored.allCostsKnown && controls.allCostsKnown;
    const diagnostics = {
        ...controls.diagnostics,
        schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
        unit: UNIT,
        metric: METRIC,
        aggregation: AGGREGATION,
        caseCount: cases.length,
        mustPassCount: cases.filter((testCase) => testCase.mustPass).length,
        exactCount,
        accuracy: score,
        shapeViolations,
        mustPassFailures,
        bridgeCalls: cases.length + bindings.controlSkills.cases.length * 2,
        skill: {
            entry: skill.entry,
            manifestHash: skill.manifestHash,
            files: skill.files.map((file) => ({ path: file.path, sha256: file.sha256 })),
        },
        expectedExecutionIdentity: bindings.executionIdentity,
        costKnown: allCostsKnown,
        scoringPolicy: SCORING_POLICY,
        protocol: PROTOCOL,
        perCase: scored.results.slice(0, MAX_CASE_DIAGNOSTICS),
    };
    return {
        score,
        passed,
        unit: UNIT,
        metric: METRIC,
        diagnostics,
        ...(allCostsKnown ? { costUsd: scored.totalCost + controls.totalCost } : {}),
    };
}

try {
    emit(measure(process.argv.slice(2)));
} catch (error) {
    if (error instanceof UnavailableMeasurement) refuse(error.reason, error.message, error.diagnostics);
    else refuse('adapter-failure', messageOf(error));
}
