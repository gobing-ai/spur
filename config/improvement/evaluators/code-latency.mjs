#!/usr/bin/env bun
/**
 * Bundled code-latency evaluator adapter (feature I64, task 1532; design §8.3).
 *
 * Self-contained on purpose: this asset ships inside the published config tree and is copied into a
 * run's protected artifact directory, so it may import `node:*`/`bun:*` builtins only — never a
 * checkout module and never a workspace package value (the sp-plugin-standalone constraint class).
 * Bun is the declared runtime; nothing here knows which engine spawned it.
 *
 * What it measures, frozen by §8.3:
 * - argv is exactly `<adapter> <bindingsPath> <casesPath>` in the candidate snapshot's working
 *   directory; `bindings.json` is the frozen policy the resolver wrote and `casesPath` is one of the
 *   frozen case documents (tuning or final).
 * - every invocation is timed on its own awaited call only: input cloning and the correctness
 *   comparison happen outside the timed interval.
 * - one sample is the mean milliseconds per call across all cases x iterations; the reported score is
 *   the MEDIAN sample, unit `ms/call`, metric `minimize`. The engine keeps its own repetition
 *   averaging on top of that.
 * - a wrong functional result is `passed: false` and keeps the measured score. Unqualified timing
 *   (relative spread above the declared threshold, or a non-positive median) is NO measurement: a
 *   nonzero exit and a machine-readable diagnostic, never a fabricated zero and never a claim of
 *   statistical significance.
 * - a candidate that writes to stdout is an unsupported class: the adapter emits exactly one result
 *   object through a pre-captured writer and refuses a candidate write as `global-mutation`, so the
 *   engine's existing integrity rule never sees a corrupted score.
 * - there is no timer and no watchdog in this file: the ProcessExecutor's deadline is the only
 *   outer bound.
 *
 * Boundary (declared, design §8.3): the candidate shares this process, so the guarantees above cover
 * in-process tampering — captured intrinsics, a sealed result channel, a behavioural clock probe —
 * but NOT direct writes to file descriptor 1 or process-exit handlers, which no in-process guard can
 * intercept. The subject is the operator's own candidate, and a hostile one only falsifies its own
 * result; process/realm isolation is the named upgrade path for untrusted candidates.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

const UNIT = 'ms/call';
const METRIC = 'minimize';
const AGGREGATION = 'median';
const DIAGNOSTIC_SCHEMA_VERSION = 1;
/** Bounded diagnostics: a wrong candidate cannot flood a receipt. */
const MAX_MISMATCHES = 5;
const MAX_DETAIL_CHARS = 400;

/** Declared sampling bounds (§8.3). Out-of-range policy is refused before any case runs. */
const BOUNDS = {
    warmupIterations: { min: 0, max: 1000 },
    iterationsPerSample: { min: 1, max: 10_000 },
    sampleCount: { min: 3, max: 21 },
    maxRelativeSpread: { min: 0, max: 1 },
};

const NOISE_POLICY =
    'relative spread of sample means is a declared noise heuristic; it is not statistical significance';

/**
 * Intrinsics captured before the candidate is ever imported.
 *
 * The candidate executes inside this process, so it can patch `performance.now`, `Object.keys` or the
 * inspection/sort helpers and fabricate a gain or hide a wrong answer (review-verified: a patched
 * clock reported a ~93% improvement that calibration and final validation accepted). Every
 * measurement and comparison path therefore uses only references captured before the candidate is
 * imported, and any identity change to a watched global is itself refused as no measurement.
 *
 * Two escapes are closed separately because they target the RESULT channel rather than the numbers:
 * the candidate's stdout writes are captured (the adapter emits through the pre-captured writer, so a
 * forged `{"score":…}` line is never the only output), and `process.exit`/`reallyExit`/`abort` are
 * stubbed before import so a candidate cannot terminate the process before the adapter reports.
 */
const RAW_FN_CALL = Function.prototype.call;
const RAW_FN_APPLY = Function.prototype.apply;
const RAW_PERFORMANCE_NOW = performance.now;
const RAW_STRUCTURED_CLONE = globalThis.structuredClone;
const RAW_STDOUT_WRITE = process.stdout.write.bind(process.stdout);
const RAW_STDERR_WRITE = process.stderr.write.bind(process.stderr);
const RAW_EXIT = process.exit;
const RAW_REALLY_EXIT = process.reallyExit;
const RAW_ABORT = process.abort;

const CAPTURED = Object.freeze({
    now: RAW_PERFORMANCE_NOW.bind(performance),
    referenceNs: Bun.nanoseconds.bind(Bun),
    clone: RAW_STRUCTURED_CLONE.bind(globalThis),
    keys: Object.keys,
    entries: Object.entries,
    hasOwn: Object.hasOwn,
    every: Array.prototype.every,
    // `Reflect.apply` replaces `.call`: a hook on `Function.prototype.call` silently broke every
    // comparison (review-verified), so no call path may go through a prototype method.
    apply: Reflect.apply,
    map: Array.prototype.map,
    abs: Math.abs,
    min: Math.min,
    max: Math.max,
    floor: Math.floor,
    isFinite: Number.isFinite,
    isNaN: Number.isNaN,
    number: Number,
    epsilon: Number.EPSILON,
    isArray: Array.isArray,
    stringify: JSON.stringify,
    deleteProperty: Reflect.deleteProperty,
    objectPrototype: Object.prototype,
    sort: Array.prototype.sort,
    stdout: RAW_STDOUT_WRITE,
    stderr: RAW_STDERR_WRITE,
});

/** Names of the globals whose mutation would corrupt a measured score. */
const WATCHED = {
    'performance.now': { read: () => performance.now, captured: RAW_PERFORMANCE_NOW },
    structuredClone: { read: () => globalThis.structuredClone, captured: RAW_STRUCTURED_CLONE },
    'Object.keys': { read: () => Object.keys, captured: CAPTURED.keys },
    'Object.entries': { read: () => Object.entries, captured: CAPTURED.entries },
    'Object.hasOwn': { read: () => Object.hasOwn, captured: CAPTURED.hasOwn },
    'Array.prototype.every': { read: () => Array.prototype.every, captured: CAPTURED.every },
    'Function.prototype.call': { read: () => Function.prototype.call, captured: RAW_FN_CALL },
    'Function.prototype.apply': { read: () => Function.prototype.apply, captured: RAW_FN_APPLY },
    'Reflect.apply': { read: () => Reflect.apply, captured: CAPTURED.apply },
    'Array.prototype.map': { read: () => Array.prototype.map, captured: CAPTURED.map },
    'Array.prototype.sort': { read: () => Array.prototype.sort, captured: CAPTURED.sort },
    'Math.abs': { read: () => Math.abs, captured: CAPTURED.abs },
    'Math.min': { read: () => Math.min, captured: CAPTURED.min },
    'Math.max': { read: () => Math.max, captured: CAPTURED.max },
    'Math.floor': { read: () => Math.floor, captured: CAPTURED.floor },
    Number: { read: () => Number, captured: CAPTURED.number },
    // `JSON.stringify` honours a `toJSON` hook, so a candidate that installs one could rewrite the
    // adapter's own result object (review-verified: a slower candidate was accepted as a 0.0009 score).
    'Object.prototype.toJSON': { read: () => Object.prototype.toJSON, captured: undefined },
    'Array.isArray': { read: () => Array.isArray, captured: CAPTURED.isArray },
    'JSON.stringify': { read: () => JSON.stringify, captured: CAPTURED.stringify },
};

/** Hostile acts that do not change a watched identity: stdout writes and process-control calls. */
const hostile = { stdoutWrites: 0, processControl: null };

/** The first watched global whose identity changed, or null. */
function intrinsicsDrift() {
    // Indexed loop, not `for...of`: iterating the watch table would dispatch through
    // `Array.prototype[Symbol.iterator]`, a hook that would blind the guard it implements.
    const names = CAPTURED.keys(WATCHED);
    for (let index = 0; index < names.length; index += 1) {
        const name = names[index];
        const watch = WATCHED[name];
        if (watch === undefined) continue;
        if (watch.read() !== watch.captured) return name;
    }
    return null;
}

/**
 * One description of the first hostile act observed, or null.
 *
 * Covers identity drift on a measured global, candidate writes to the result channel, and attempts to
 * terminate the process. Any of them invalidates the run: nothing about such a candidate's numbers is
 * trustworthy, so the outcome carries no score.
 */
function hostileInfraction() {
    const drift = intrinsicsDrift();
    if (drift !== null) return `mutated a measured global: ${drift}`;
    if (hostile.processControl !== null) return `called process.${hostile.processControl} during measurement`;
    if (hostile.stdoutWrites > 0) return `wrote to stdout ${hostile.stdoutWrites} time(s) during measurement`;
    return null;
}

/**
 * Behavioural clock integrity.
 *
 * Identity checks miss a runtime whose clock method cannot be frozen by binding (review-verified on
 * Bun 1.3.14: `performance.now = () => real() * 0.4` was invisible to the identity watch and halved
 * every measured duration). Compare performance.now with a separately captured monotonic timer over
 * the same interval. Scheduling stalls and changes in CPU speed affect both timers equally.
 *
 * The loop count is CALIBRATED to a target duration instead of being a fixed constant, so the probe
 * costs the same wall time on an idle and on a loaded host — a constant count turns a busy machine
 * into a multi-second probe and a spurious refusal.
 */
const CLOCK_PROBE_TARGET_MS = 5;
const CLOCK_PROBE_CALIBRATION_STEPS = 200_000;
const CLOCK_PROBE_MIN_STEPS = 50_000;
const CLOCK_PROBE_MAX_STEPS = 20_000_000;
/** Post/pre probe ratio bounds. Minimum-of-runs keeps an honest host close to 1. */
const CLOCK_PROBE_MIN_RATIO = 0.55;
const CLOCK_PROBE_MAX_RATIO = 2.2;
const CLOCK_PROBE_RUNS = 5;

/** Time the same loop on both clocks and return both durations in milliseconds. */
function runProbeLoop(steps) {
    const referenceStart = CAPTURED.referenceNs();
    const startedAt = CAPTURED.now();
    let accumulator = 0;
    for (let step = 0; step < steps; step += 1) accumulator = (accumulator + step) % 1_000_003;
    const elapsed = CAPTURED.now() - startedAt;
    const referenceMs = (CAPTURED.referenceNs() - referenceStart) / 1_000_000;
    // Keep the loop observable so no engine can elide it.
    if (accumulator === -1) throw new Error('unreachable probe state');
    return { elapsed, referenceMs };
}

/** A step count whose loop costs about {@link CLOCK_PROBE_TARGET_MS} on this host right now. */
function calibrateProbeSteps() {
    const { elapsed } = runProbeLoop(CLOCK_PROBE_CALIBRATION_STEPS);
    if (!(elapsed > 0)) return CLOCK_PROBE_CALIBRATION_STEPS;
    const scaled = Math.round((CLOCK_PROBE_CALIBRATION_STEPS * CLOCK_PROBE_TARGET_MS) / elapsed);
    return CAPTURED.min(CLOCK_PROBE_MAX_STEPS, CAPTURED.max(CLOCK_PROBE_MIN_STEPS, scaled));
}

// Keep each reading paired with its reference, including when a worker was preempted.
function clockProbe(steps, runs) {
    let fastest = runProbeLoop(steps);
    for (let run = 1; run < runs; run += 1) {
        const probe = runProbeLoop(steps);
        if (probe.referenceMs < fastest.referenceMs) fastest = probe;
    }
    return fastest;
}

function assertClockStable(baseline, steps) {
    const after = clockProbe(steps, CLOCK_PROBE_RUNS);
    const ratio = after.elapsed / after.referenceMs / (baseline.elapsed / baseline.referenceMs);
    if (!CAPTURED.isFinite(ratio) || ratio < CLOCK_PROBE_MIN_RATIO || ratio > CLOCK_PROBE_MAX_RATIO)
        throw new UnavailableMeasurement(
            'clock-distorted',
            `the measurement clock changed scale during the run (post/pre ratio ${ratio.toFixed(3)})`,
            {
                schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
                clockProbeRatio: ratio,
                clockProbeBaselineMs: baseline.elapsed,
                clockProbeBaselineReferenceMs: baseline.referenceMs,
                clockProbeAfterMs: after.elapsed,
                clockProbeAfterReferenceMs: after.referenceMs,
            },
        );
}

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

/** Bound one diagnostic string so a noisy or circular value cannot grow a receipt without limit. */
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

function emit(payload) {
    // A `toJSON` hook on `Object.prototype` would rewrite this very envelope (review-verified), so it is
    // removed before serializing. Removing it cannot hide an infraction: it is already recorded.
    if (CAPTURED.objectPrototype.toJSON !== undefined) CAPTURED.deleteProperty(CAPTURED.objectPrototype, 'toJSON');
    CAPTURED.stdout(`${CAPTURED.stringify(payload)}\n`);
}

function refuse(reason, detail, diagnostics) {
    emit({
        error: 'unavailable-measurement',
        reason,
        detail: boundedText(detail),
        ...(diagnostics === undefined ? {} : { diagnostics }),
    });
    CAPTURED.stderr(`code-latency: ${reason}: ${boundedText(detail)}\n`);
    process.exitCode = 1;
}

/**
 * Take the result channel and process control away from the candidate before its module is imported.
 *
 * Candidate writes are counted (never discarded silently, so the engine still sees a real run), and
 * `process.exit`-family calls are refused so a candidate cannot terminate the process holding a forged
 * result. Both are reported as `hostile-candidate`, never as a score.
 */
function sealResultChannel() {
    process.stdout.write = () => {
        hostile.stdoutWrites += 1;
        return true;
    };
    const refuseControl = (name) => () => {
        hostile.processControl = name;
        throw new Error(`candidate called process.${name}, which is unavailable during measurement`);
    };
    process.exit = refuseControl('exit');
    process.reallyExit = refuseControl('reallyExit');
    process.abort = refuseControl('abort');
}

/** Restore the real process-control entry points (used by the adapter's own refusal path). */
function unsealResultChannel() {
    process.stdout.write = CAPTURED.stdout;
    process.exit = RAW_EXIT;
    process.reallyExit = RAW_REALLY_EXIT;
    process.abort = RAW_ABORT;
}

function invalid(reason, detail) {
    return new UnavailableMeasurement(reason, detail);
}

/** A frozen binding path is always project-relative; traversal and absolute paths are refused. */
function relativeBindingPath(value, label) {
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

function boundedNumber(value, label, bounds) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < bounds.min || value > bounds.max) {
        throw invalid(
            'invalid-bindings',
            `${label} must be a number from ${bounds.min} to ${bounds.max}, received ${boundedText(value)}`,
        );
    }
    return value;
}

function readJsonFile(path) {
    if (!existsSync(path)) throw invalid('missing-file', `declared JSON file is missing: ${boundedText(path)}`);
    let text;
    try {
        text = readFileSync(path, 'utf8');
    } catch (error) {
        throw invalid('unreadable-json', `${boundedText(path)} could not be read: ${boundedText(messageOf(error))}`);
    }
    try {
        return JSON.parse(text);
    } catch (error) {
        throw invalid('unreadable-json', `${boundedText(path)} is not valid JSON: ${boundedText(messageOf(error))}`);
    }
}

/** Validate the frozen binding policy the resolver wrote; no runtime policy is re-derived here. */
function readBindings(path) {
    const raw = readJsonFile(path);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw invalid('invalid-bindings', 'bindings must be a JSON object');
    }
    const exportName = raw.exportName;
    if (exportName !== undefined && (typeof exportName !== 'string' || exportName.trim() === '')) {
        throw invalid('invalid-bindings', 'exportName must be a non-empty string');
    }
    return {
        targetPath: relativeBindingPath(raw.targetPath, 'targetPath'),
        exportName: typeof exportName === 'string' ? exportName : 'default',
        warmupIterations: boundedInteger(raw.warmupIterations, 'warmupIterations', BOUNDS.warmupIterations),
        iterationsPerSample: boundedInteger(raw.iterationsPerSample, 'iterationsPerSample', BOUNDS.iterationsPerSample),
        sampleCount: boundedInteger(raw.sampleCount, 'sampleCount', BOUNDS.sampleCount),
        maxRelativeSpread: boundedNumber(raw.maxRelativeSpread, 'maxRelativeSpread', BOUNDS.maxRelativeSpread),
    };
}

/** A nonempty array of `{id,input,expected}` with unique ids; any other document is refused. */
function readCases(path) {
    const document = readJsonFile(path);
    if (!Array.isArray(document) || document.length === 0) {
        throw invalid('invalid-cases', 'cases must be a nonempty JSON array');
    }
    const ids = new Set();
    return document.map((entry, index) => {
        if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
            throw invalid('invalid-cases', `cases[${index}] must be an object`);
        }
        const id = entry.id;
        if (typeof id !== 'string' || id.trim() === '') {
            throw invalid('invalid-cases', `cases[${index}] must declare a non-empty string id`);
        }
        if (ids.has(id)) throw invalid('invalid-cases', `case id ${boundedText(id)} is duplicated`);
        ids.add(id);
        if (!Object.hasOwn(entry, 'input'))
            throw invalid('invalid-cases', `case ${boundedText(id)} must declare input`);
        if (!Object.hasOwn(entry, 'expected')) {
            throw invalid('invalid-cases', `case ${boundedText(id)} must declare expected`);
        }
        return { id, input: entry.input, expected: entry.expected };
    });
}

/** Structural equality over JSON values; object key order is irrelevant. */
function deepEqual(left, right) {
    if (left === right) return true;
    // NaN payloads are equal; CAPTURED.isFinite is the captured reference, so neither side is a
    // self-comparison and a replaced Number cannot widen this branch.
    if (typeof left === 'number' && typeof right === 'number') return CAPTURED.isNaN(left) && CAPTURED.isNaN(right);
    if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) return false;
    if (CAPTURED.isArray(left) !== CAPTURED.isArray(right)) return false;
    if (CAPTURED.isArray(left)) {
        return (
            left.length === right.length &&
            CAPTURED.apply(CAPTURED.every, left, [(item, index) => deepEqual(item, right[index])])
        );
    }
    const leftKeys = CAPTURED.keys(left);
    if (leftKeys.length !== CAPTURED.keys(right).length) return false;
    return CAPTURED.apply(CAPTURED.every, leftKeys, [
        (key) => CAPTURED.hasOwn(right, key) && deepEqual(left[key], right[key]),
    ]);
}

function median(values) {
    const sorted = CAPTURED.apply(CAPTURED.map, values, [(value) => value]);
    CAPTURED.apply(CAPTURED.sort, sorted, [(left, right) => left - right]);
    const middle = CAPTURED.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

/** Import the declared callable from the candidate snapshot, never from another root. */
async function resolveCallable(bindings) {
    const candidateRoot = resolve(process.cwd());
    const target = resolve(candidateRoot, bindings.targetPath);
    if (target !== candidateRoot && !target.startsWith(`${candidateRoot}${sep}`)) {
        throw invalid('invalid-bindings', `targetPath escapes the candidate snapshot: ${bindings.targetPath}`);
    }
    if (!existsSync(target)) throw invalid('missing-target', `targetPath does not exist: ${bindings.targetPath}`);
    let loaded;
    try {
        loaded = await import(pathToFileURL(target).href);
    } catch (error) {
        // A module that fails because it attacked the harness reports the attack, not a load error.
        const attack = hostileInfraction();
        if (attack !== null)
            throw new UnavailableMeasurement('global-mutation', `candidate module ${attack}`, {
                schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
                infraction: attack,
            });
        throw invalid('module-load-failed', `candidate module could not be imported: ${messageOf(error)}`);
    }
    const callable = loaded[bindings.exportName];
    if (typeof callable !== 'function') {
        throw invalid(
            'missing-callable',
            `candidate module has no callable export ${boundedText(bindings.exportName)}`,
        );
    }
    // Importing the candidate runs its top-level code; refuse a module that patched a measured global,
    // wrote to the result channel or reached for process control.
    const infraction = hostileInfraction();
    if (infraction !== null)
        throw new UnavailableMeasurement('global-mutation', `candidate module ${infraction}`, {
            schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
            infraction,
        });
    return callable;
}

async function measure(argv) {
    if (argv.length !== 2) throw invalid('usage', 'usage: code-latency.mjs <bindingsPath> <casesPath>');
    const bindings = readBindings(argv[0]);
    const cases = readCases(argv[1]);
    // The candidate shares this process, so the result channel and process control are taken away
    // before its module is imported. Everything the adapter reports uses CAPTURED references.
    sealResultChannel();
    // Baseline the clock before the candidate exists, so a later scale change is visible.
    const clockProbeSteps = calibrateProbeSteps();
    const clockBaseline = clockProbe(clockProbeSteps, CLOCK_PROBE_RUNS);
    const callable = await resolveCallable(bindings);

    // Warm predictive execution, excluded from every sample: outputs and failures are not a verdict.
    let warmupCalls = 0;
    for (let iteration = 0; iteration < bindings.warmupIterations; iteration += 1) {
        for (let caseIndex = 0; caseIndex < cases.length; caseIndex += 1) {
            const testCase = cases[caseIndex];
            warmupCalls += 1;
            try {
                await callable(CAPTURED.clone(testCase.input));
            } catch {
                // A throwing candidate is judged by the measured samples, not by warmup.
            }
        }
    }

    const samplesMs = [];
    const mismatches = [];
    let mismatchCount = 0;
    let measuredCalls = 0;
    for (let sampleIndex = 0; sampleIndex < bindings.sampleCount; sampleIndex += 1) {
        let elapsedMs = 0;
        let calls = 0;
        for (let iteration = 0; iteration < bindings.iterationsPerSample; iteration += 1) {
            for (let caseIndex = 0; caseIndex < cases.length; caseIndex += 1) {
                const testCase = cases[caseIndex];
                // Fresh clone per call: a candidate cannot observe another call's mutation.
                const input = CAPTURED.clone(testCase.input);
                const startedAt = CAPTURED.now();
                let output;
                let failure;
                try {
                    output = await callable(input);
                } catch (error) {
                    failure = boundedText(messageOf(error));
                }
                const elapsed = CAPTURED.now() - startedAt;
                elapsedMs += elapsed;
                calls += 1;
                measuredCalls += 1;
                // Comparison happens after the timed interval, so it can never inflate the score.
                if (failure !== undefined) {
                    mismatchCount += 1;
                    if (mismatches.length < MAX_MISMATCHES) {
                        mismatches[mismatches.length] = { caseId: testCase.id, reason: 'threw', error: failure };
                    }
                } else if (!deepEqual(output, testCase.expected)) {
                    mismatchCount += 1;
                    if (mismatches.length < MAX_MISMATCHES) {
                        mismatches[mismatches.length] = {
                            caseId: testCase.id,
                            reason: 'value-mismatch',
                            expected: boundedText(testCase.expected),
                            actual: boundedText(output),
                        };
                    }
                }
            }
        }
        samplesMs[samplesMs.length] = elapsedMs / calls;
        // A candidate that patched a measured global, wrote to stdout or tried to exit mid-run cannot
        // contribute an honest sample.
        const midRunInfraction = hostileInfraction();
        if (midRunInfraction !== null)
            throw new UnavailableMeasurement('global-mutation', `candidate code ${midRunInfraction}`, {
                schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
                infraction: midRunInfraction,
                samplesMs: CAPTURED.apply(CAPTURED.map, samplesMs, [(value) => value]),
            });
    }

    const score = median(samplesMs);
    // A runtime whose clock binding cannot be frozen is caught here rather than trusted.
    assertClockStable(clockBaseline, clockProbeSteps);
    // Indexed extremes, not `Math.min(...samples)`: spreading an array walks its iterator, so a hooked
    // `Array.prototype[Symbol.iterator]` could suppress the noise refusal (review-verified).
    let minimum = Number.POSITIVE_INFINITY;
    let maximum = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < samplesMs.length; index += 1) {
        const sample = samplesMs[index];
        if (sample < minimum) minimum = sample;
        if (sample > maximum) maximum = sample;
    }
    const relativeSpread = (maximum - minimum) / CAPTURED.max(score, CAPTURED.epsilon);
    const diagnostics = {
        schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
        unit: UNIT,
        metric: METRIC,
        aggregation: AGGREGATION,
        samplesMs,
        medianMs: score,
        minMs: minimum,
        maxMs: maximum,
        relativeSpread,
        maxRelativeSpread: bindings.maxRelativeSpread,
        warmupIterations: bindings.warmupIterations,
        iterationsPerSample: bindings.iterationsPerSample,
        sampleCount: bindings.sampleCount,
        caseCount: cases.length,
        calls: warmupCalls + measuredCalls,
        mismatchCount,
        mismatches,
        noisePolicy: NOISE_POLICY,
    };

    if (mismatchCount > 0) {
        // Functional failure: a definite wrong answer, reported with its real measured score.
        emit({ score, passed: false, unit: UNIT, metric: METRIC, diagnostics });
        return;
    }
    if (!CAPTURED.isFinite(score) || score <= 0) {
        throw new UnavailableMeasurement(
            'unmeasurable-timing',
            'median milliseconds per call was not a positive finite duration',
            diagnostics,
        );
    }
    if (relativeSpread > bindings.maxRelativeSpread) {
        throw new UnavailableMeasurement(
            'relative-spread-exceeded',
            `relative spread ${relativeSpread} exceeds the declared threshold ${bindings.maxRelativeSpread}`,
            diagnostics,
        );
    }
    emit({ score, passed: true, unit: UNIT, metric: METRIC, diagnostics });
}

await measure(process.argv.slice(2))
    .catch((error) => {
        if (error instanceof UnavailableMeasurement) {
            refuse(error.reason, error.message, error.diagnostics);
            return;
        }
        refuse('adapter-failure', messageOf(error));
    })
    .finally(() => {
        unsealResultChannel();
    });
