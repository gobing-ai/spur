#!/usr/bin/env bun
/**
 * Bundled code-peak-rss evaluator adapter (feature I65, task 1535; design
 * docs/design/measured-improvement-evaluator-catalog.md §4.1).
 *
 * Self-contained on purpose: this asset ships inside the published config tree and is copied into a
 * run's protected artifact directory, so it imports `node:*`/`bun:*` builtins only — never a checkout
 * module and never a workspace package value (the sp-plugin-standalone constraint class).
 *
 * What it measures, frozen by §4.1:
 * - argv is exactly `<adapter> <bindingsPath> <casesPath>` in the candidate snapshot's working
 *   directory; `bindings.json` is the frozen policy the resolver wrote and `casesPath` is one of the
 *   frozen case documents (tuning or final).
 * - every sample is a FRESH single-process worker (this same file re-entered as `--worker`). The
 *   parent adapter reads `resourceUsage().maxRSS` for that child AFTER it exits, so the score is
 *   process-local peak RSS in bytes — never heap, never the process tree, never a self-report.
 * - one sample runs every case x iterations with cloned inputs; the reported score is the MEDIAN
 *   sample peak, unit `bytes`, metric `minimize`. There is no warm-process reuse and no subtraction
 *   of startup overhead: the startup cost is part of what a deployment pays.
 * - a wrong functional result is `passed: false` and keeps the measured score. Unqualified
 *   measurement (relative spread above the declared threshold, or nonpositive/nonfinite RSS) is NO
 *   measurement: a nonzero exit and a machine-readable diagnostic, never a fabricated zero.
 * - calibration runs at every invocation: three frozen controls (low allocation, high allocation, low
 *   allocation with deliberately wrong output) must reproduce the declared separation and the
 *   declared correctness failure before any candidate sample is accepted.
 * - no timer and no watchdog in this file: the ProcessExecutor's deadline is the only outer bound.
 *
 * Trust limits (declared, §4.1): the adapter cannot sandbox arbitrary code. The METRIC is parent-read
 * and therefore not forgeable by the candidate; CORRECTNESS is attested by the worker's results
 * envelope, so a hostile candidate that forges that envelope can lie about its outputs. A hostile
 * workload can also allocate outside its own accounting (spawned work, external services) — the
 * workload contract forbids it, and a declaration is not proof of compliance.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const UNIT = 'bytes';
const METRIC = 'minimize';
const AGGREGATION = 'median';
const DIAGNOSTIC_SCHEMA_VERSION = 1;
/** Bounded diagnostics: a wrong candidate cannot flood a receipt. */
const MAX_MISMATCHES = 5;
const MAX_DETAIL_CHARS = 400;
const MAX_WORKER_OUTPUT_CHARS = 4_000_000;
const WORKLOAD_MODE = 'single-process';
const ENVELOPE_MARKER = '__code_peak_rss_worker__';
const NOISE_POLICY =
    'relative spread of sample peaks is a declared noise heuristic; it is not statistical significance';
const SEMANTICS =
    'process-local peak RSS of one fresh worker process per sample; startup included, heap and process tree excluded';

/** Declared sampling bounds (§4.1). Out-of-range policy is refused before any case runs. */
const BOUNDS = {
    samples: { min: 3, max: 21 },
    iterations: { min: 1, max: 10_000 },
    maxRelativeSpread: { min: 0, max: 1 },
    minControlSeparationBytes: { min: 1, max: 8_000_000_000 },
};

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

/** Bounded, redaction-safe text for diagnostics. */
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
    process.stderr.write(`code-peak-rss: ${reason}: ${boundedText(detail)}\n`);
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

/** A project-relative binding path: no absolute roots, no traversal. */
function relativeBindingPath(value, label) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw invalid('invalid-bindings', `${label} must be a non-empty string`);
    }
    const normalized = value.replaceAll('\\', '/');
    if (normalized.startsWith('/') || normalized.split('/').some((part) => part === '..')) {
        throw invalid('invalid-bindings', `${label} must be a relative path without traversal`);
    }
    return normalized;
}

function boundedInteger(value, label, bounds) {
    if (!Number.isInteger(value) || value < bounds.min || value > bounds.max) {
        throw invalid('invalid-bindings', `${label} must be an integer from ${bounds.min} to ${bounds.max}`);
    }
    return value;
}

function boundedNumber(value, label, bounds) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < bounds.min || value > bounds.max) {
        throw invalid('invalid-bindings', `${label} must be a number from ${bounds.min} to ${bounds.max}`);
    }
    return value;
}

function readBindings(path) {
    const raw = readJsonFile(path);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw invalid('invalid-bindings', 'bindings must be a JSON object');
    }
    if (raw.workloadMode !== WORKLOAD_MODE) {
        throw invalid('invalid-bindings', `workloadMode must be ${WORKLOAD_MODE}`);
    }
    const exportName = raw.exportName;
    if (exportName !== undefined && (typeof exportName !== 'string' || exportName.trim() === '')) {
        throw invalid('invalid-bindings', 'exportName must be a non-empty string');
    }
    const controls = raw.controlPaths;
    if (controls === null || typeof controls !== 'object' || Array.isArray(controls)) {
        throw invalid('invalid-bindings', 'controlPaths must declare low, high and wrong control modules');
    }
    const allowed = ['low', 'high', 'wrong'];
    for (const key of Object.keys(controls)) {
        if (!allowed.includes(key)) throw invalid('invalid-bindings', `controlPaths.${key} is not a control slot`);
    }
    return {
        targetPath: relativeBindingPath(raw.targetPath, 'targetPath'),
        exportName: typeof exportName === 'string' ? exportName : 'default',
        samples: boundedInteger(raw.samples, 'samples', BOUNDS.samples),
        iterations: boundedInteger(raw.iterations, 'iterations', BOUNDS.iterations),
        maxRelativeSpread: boundedNumber(raw.maxRelativeSpread, 'maxRelativeSpread', BOUNDS.maxRelativeSpread),
        workloadMode: WORKLOAD_MODE,
        controlPaths: {
            low: relativeBindingPath(controls.low, 'controlPaths.low'),
            high: relativeBindingPath(controls.high, 'controlPaths.high'),
            wrong: relativeBindingPath(controls.wrong, 'controlPaths.wrong'),
        },
        minControlSeparationBytes: boundedInteger(
            raw.minControlSeparationBytes,
            'minControlSeparationBytes',
            BOUNDS.minControlSeparationBytes,
        ),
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
    if (typeof left === 'number' && typeof right === 'number') return Number.isNaN(left) && Number.isNaN(right);
    if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) return false;
    if (Array.isArray(left) !== Array.isArray(right)) return false;
    if (Array.isArray(left)) {
        return left.length === right.length && left.every((item, index) => deepEqual(item, right[index]));
    }
    const leftKeys = Object.keys(left);
    if (leftKeys.length !== Object.keys(right).length) return false;
    return leftKeys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]));
}

function median(values) {
    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

function assertInsideCandidateRoot(targetPath, label) {
    const candidateRoot = resolve(process.cwd());
    const target = resolve(candidateRoot, targetPath);
    if (target !== candidateRoot && !target.startsWith(`${candidateRoot}${sep}`)) {
        throw invalid('invalid-bindings', `${label} escapes the candidate snapshot: ${targetPath}`);
    }
    if (!existsSync(target)) throw invalid('missing-target', `${label} does not exist: ${targetPath}`);
    return target;
}

function fileHash(path) {
    // Not a cryptographic identity claim: it is a cheap guard against the control slots being the
    // same file, which would make calibration vacuous.
    const stat = statSync(path);
    return `${stat.size}:${stat.mtimeMs}`;
}

/**
 * Worker entry: import ONE candidate module and execute the whole split, returning per-case outputs.
 *
 * It never reports a resource score — the parent owns the only authoritative measurement.
 */
async function runWorker(argv) {
    if (argv.length !== 2) throw invalid('usage', 'usage: code-peak-rss.mjs --worker <bindingsPath> <casesPath>');
    const bindings = readBindings(argv[0]);
    const cases = readCases(argv[1]);
    const target = assertInsideCandidateRoot(bindings.targetPath, 'targetPath');
    let loaded;
    try {
        loaded = await import(pathToFileURL(target).href);
    } catch (error) {
        throw invalid('module-load-failed', `candidate module could not be imported: ${messageOf(error)}`);
    }
    const callable = loaded[bindings.exportName];
    if (typeof callable !== 'function') {
        throw invalid(
            'missing-callable',
            `candidate module has no callable export ${boundedText(bindings.exportName)}`,
        );
    }
    const results = [];
    for (let iteration = 0; iteration < bindings.iterations; iteration += 1) {
        for (let caseIndex = 0; caseIndex < cases.length; caseIndex += 1) {
            const testCase = cases[caseIndex];
            // Fresh clone per call: a candidate cannot observe another call's mutation.
            const input = structuredClone(testCase.input);
            try {
                const output = await callable(input);
                results.push({ id: testCase.id, ok: true, output });
            } catch (error) {
                results.push({ id: testCase.id, ok: false, error: boundedText(messageOf(error)) });
            }
        }
    }
    process.stdout.write(`${ENVELOPE_MARKER}${JSON.stringify({ results })}\n`);
}

/** One fresh worker process: peak RSS is read by the PARENT after the child exits. */
function measureSample(adapterPath, bindingsPath, casesPath, cases) {
    const runtime = globalThis.Bun?.spawnSync;
    if (typeof runtime !== 'function') {
        throw invalid('unsupported-runtime', 'code-peak-rss requires the Bun runtime (no resourceUsage available)');
    }
    const child = runtime({
        cmd: [process.execPath, adapterPath, '--worker', bindingsPath, casesPath],
        cwd: process.cwd(),
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
        // No timeout here on purpose: the outer ProcessExecutor deadline is the only bound (§4.1).
    });
    const usage = child.resourceUsage;
    const peakRssBytes = usage?.maxRSS;
    const stdout = child.stdout === undefined ? '' : child.stdout.toString('utf8');
    const stderr = child.stderr === undefined ? '' : child.stderr.toString('utf8');
    const boundedStdout = stdout.length > MAX_WORKER_OUTPUT_CHARS ? stdout.slice(0, MAX_WORKER_OUTPUT_CHARS) : stdout;
    const exitCode = typeof child.exitCode === 'number' ? child.exitCode : 1;

    const parseBounded = () => {
        const line = boundedStdout
            .split('\n')
            .reverse()
            .find((candidate) => candidate.startsWith(ENVELOPE_MARKER));
        if (line === undefined) return undefined;
        try {
            const parsed = JSON.parse(line.slice(ENVELOPE_MARKER.length));
            return Array.isArray(parsed?.results) ? parsed.results : undefined;
        } catch {
            return undefined;
        }
    };
    const results = parseBounded();

    if (exitCode !== 0 || results === undefined) {
        // OOM, a crash, a thrown import or a poisoned results channel: failure, never an improvement.
        return {
            peakRssBytes,
            failure: {
                reason: exitCode !== 0 ? 'worker-failed' : 'worker-envelope-invalid',
                detail: boundedText(stderr.trim() === '' ? `worker exited ${exitCode}` : stderr.trim()),
            },
            mismatches: [],
        };
    }

    // EVERY call in the sample is judged, not just the last one: §4.1 requires hard correctness to
    // pass in every sample, so a candidate that is right only on its final iteration has not.
    const byId = new Map(cases.map((testCase) => [testCase.id, testCase]));
    const mismatches = [];
    let mismatchCount = 0;
    const seen = new Set();
    for (const result of results) {
        if (result === null || typeof result !== 'object' || typeof result.id !== 'string') continue;
        const testCase = byId.get(result.id);
        if (testCase === undefined) continue;
        seen.add(result.id);
        if (result.ok === true && deepEqual(result.output, testCase.expected)) continue;
        mismatchCount += 1;
        if (mismatches.length < MAX_MISMATCHES) {
            mismatches.push(
                result.ok === true
                    ? {
                          caseId: testCase.id,
                          reason: 'value-mismatch',
                          expected: boundedText(testCase.expected),
                          actual: boundedText(result.output),
                      }
                    : { caseId: testCase.id, reason: 'threw', error: boundedText(result.error) },
            );
        }
    }
    for (const testCase of cases) {
        if (seen.has(testCase.id)) continue;
        mismatchCount += 1;
        if (mismatches.length < MAX_MISMATCHES) mismatches.push({ caseId: testCase.id, reason: 'missing-result' });
    }
    return { peakRssBytes, mismatches, mismatchCount };
}

/** Run `count` fresh samples over one candidate module and aggregate the peaks. */
function measureCandidate(adapterPath, bindingsPath, casesPath, cases, count) {
    const samplesBytes = [];
    const mismatches = [];
    let mismatchCount = 0;
    for (let sampleIndex = 0; sampleIndex < count; sampleIndex += 1) {
        const sample = measureSample(adapterPath, bindingsPath, casesPath, cases);
        if (sample.failure !== undefined) {
            throw new UnavailableMeasurement(sample.failure.reason, sample.failure.detail, {
                schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
                unit: UNIT,
                semantics: SEMANTICS,
                sampleIndex,
                samplesBytes,
            });
        }
        const peak = sample.peakRssBytes;
        if (!Number.isFinite(peak) || peak <= 0) {
            throw new UnavailableMeasurement('unmeasurable-rss', 'the worker reported no positive finite peak RSS', {
                schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
                unit: UNIT,
                semantics: SEMANTICS,
                sampleIndex,
            });
        }
        samplesBytes.push(peak);
        mismatchCount += sample.mismatchCount;
        for (const mismatch of sample.mismatches) {
            if (mismatches.length < MAX_MISMATCHES) mismatches.push({ sampleIndex, ...mismatch });
        }
    }
    return { samplesBytes, mismatchCount, mismatches };
}

/** Peak of one control module, with its own correctness verdict. */
function runControl(adapterPath, bindings, casesPath, cases, slot, controlRoot) {
    // The control runs the SAME policy (samples, iterations, cases) as the candidate: calibration
    // cannot qualify one workload and measure another. Its bindings live outside the candidate
    // snapshot so evaluation never writes into the protected project tree.
    const controlBindingsPath = join(controlRoot, `${slot}.bindings.json`);
    writeFileSync(
        controlBindingsPath,
        JSON.stringify({ ...bindings, targetPath: bindings.controlPaths[slot] }),
        'utf8',
    );
    const measured = measureCandidate(adapterPath, controlBindingsPath, casesPath, cases, bindings.samples);
    return {
        peakRssBytes: median(measured.samplesBytes),
        samplesBytes: measured.samplesBytes,
        correct: measured.mismatchCount === 0,
        mismatchCount: measured.mismatchCount,
    };
}

/** Calibrate against the frozen controls before any candidate sample is accepted (§4.1). */
function calibrate(adapterPath, bindings, bindingsPath, casesPath, cases) {
    const controlRoot = mkdtempSync(join(tmpdir(), 'code-peak-rss-'));
    let low;
    let high;
    let wrong;
    try {
        low = runControl(adapterPath, bindings, casesPath, cases, 'low', controlRoot);
        high = runControl(adapterPath, bindings, casesPath, cases, 'high', controlRoot);
        wrong = runControl(adapterPath, bindings, casesPath, cases, 'wrong', controlRoot);
    } finally {
        // The control bindings are scratch policy, not evidence: the frozen copies live in the run.
        rmSync(controlRoot, { recursive: true, force: true });
    }
    const separationBytes = high.peakRssBytes - low.peakRssBytes;
    const diagnostics = {
        schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
        unit: UNIT,
        metric: METRIC,
        aggregation: AGGREGATION,
        semantics: SEMANTICS,
        controls: { low, high, wrong },
        separationBytes,
        minControlSeparationBytes: bindings.minControlSeparationBytes,
        bindingsPath,
    };
    if (!low.correct) {
        throw new UnavailableMeasurement(
            'control-invalid',
            'the low-allocation control did not produce the declared correct output',
            diagnostics,
        );
    }
    if (!high.correct) {
        throw new UnavailableMeasurement(
            'control-invalid',
            'the high-allocation control did not produce the declared correct output',
            diagnostics,
        );
    }
    if (wrong.correct) {
        // A deliberately wrong control that passes means this workload cannot tell correctness apart.
        throw new UnavailableMeasurement(
            'control-not-discriminating',
            'the deliberately incorrect control passed every case, so correctness cannot be judged',
            diagnostics,
        );
    }
    if (!Number.isFinite(separationBytes) || separationBytes < bindings.minControlSeparationBytes) {
        throw new UnavailableMeasurement(
            'control-separation-insufficient',
            `control separation ${separationBytes} bytes is below the declared ${bindings.minControlSeparationBytes} bytes`,
            diagnostics,
        );
    }
    return diagnostics;
}

async function measure(argv) {
    if (argv.length !== 2) throw invalid('usage', 'usage: code-peak-rss.mjs <bindingsPath> <casesPath>');
    const bindingsPath = argv[0];
    const casesPath = argv[1];
    const bindings = readBindings(bindingsPath);
    const cases = readCases(casesPath);
    const adapterPath = resolve(process.argv[1]);

    // Guard the control slots before spending any sample: three distinct files are required.
    const controlHashes = ['low', 'high', 'wrong'].map((slot) =>
        fileHash(assertInsideCandidateRoot(bindings.controlPaths[slot], `controlPaths.${slot}`)),
    );
    if (new Set(controlHashes).size !== controlHashes.length) {
        throw invalid('control-slots-not-distinct', 'controlPaths.low, .high and .wrong must be distinct files');
    }

    // Controls next: an uncalibrated evaluator never reaches the candidate.
    const calibration = calibrate(adapterPath, bindings, bindingsPath, casesPath, cases);

    const measured = measureCandidate(adapterPath, bindingsPath, casesPath, cases, bindings.samples);
    const samplesBytes = measured.samplesBytes;
    const score = median(samplesBytes);
    const minimum = Math.min(...samplesBytes);
    const maximum = Math.max(...samplesBytes);
    const relativeSpread = (maximum - minimum) / Math.max(score, Number.EPSILON);
    const diagnostics = {
        ...calibration,
        samplesBytes,
        medianBytes: score,
        minBytes: minimum,
        maxBytes: maximum,
        relativeSpread,
        maxRelativeSpread: bindings.maxRelativeSpread,
        samples: bindings.samples,
        iterations: bindings.iterations,
        caseCount: cases.length,
        calls: bindings.samples * bindings.iterations * cases.length,
        mismatchCount: measured.mismatchCount,
        mismatches: measured.mismatches,
        noisePolicy: NOISE_POLICY,
    };

    if (measured.mismatchCount > 0) {
        // Functional failure: a definite wrong answer, reported with its real measured score.
        emit({ score, passed: false, unit: UNIT, metric: METRIC, diagnostics });
        return;
    }
    if (!Number.isFinite(score) || score <= 0) {
        throw new UnavailableMeasurement(
            'unmeasurable-rss',
            'median peak RSS was not a positive finite byte count',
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

const argv = process.argv.slice(2);
const command = argv[0] === '--worker' ? runWorker(argv.slice(1)) : measure(argv);
await command.catch((error) => {
    if (error instanceof UnavailableMeasurement) {
        refuse(error.reason, error.message, error.diagnostics);
        return;
    }
    refuse('adapter-failure', messageOf(error));
});
