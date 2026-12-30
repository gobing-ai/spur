/**
 * feature-verification-run — the app-owned verification pass (task 1176 R2).
 *
 * The receipt writer under test is the real one: each case drives `runFeatureVerification` against a
 * temporary workdir with the genuine `start`/`complete` receipt functions, so the durable/feature-latest
 * receipt pair and the status file are real artifacts. What is injected is the surroundings: an
 * in-memory artifact registration (the run/artifact backing), a canned definition resolver, a canned
 * launcher, and the digest seam — enough to reach failure paths without a git repo, a project DB, or a
 * spawned agent.
 */

import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { BuilderConfigSchema } from '@gobing-ai/spur-config';
import { RunDao } from '@gobing-ai/spur-domain';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { openInlineRunProjectDb } from '../../src/services/inline-run-attribution';
import {
    captureFeatureReceiptDigest,
    completeFeatureVerificationReceipt,
    featureReceiptPaths,
    startFeatureVerificationReceipt,
} from '../../src/workflow/feature-verification-receipt';
import {
    createFeatureLookup,
    type FeatureVerificationRunInput,
    runFeatureVerification,
} from '../../src/workflow/feature-verification-run';

const roots: string[] = [];
afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
});

interface Harness {
    workdir: string;
    input: FeatureVerificationRunInput;
    artifacts: Array<{ runId: string; path: string; kind: string }>;
    setDigest: (value: string) => void;
    lastArgs: string[];
}

/** A passing-by-default harness: real receipts, canned everything else. */
function harness(over: Partial<FeatureVerificationRunInput> = {}, status: number | null = 0): Harness {
    const workdir = mkdtempSync(join(tmpdir(), 'fv-run-'));
    roots.push(workdir);
    const featureFile = join(workdir, 'H99_temp-feature.md');
    writeFileSync(featureFile, '# H99\n\n## Goal\n\ntemp\n');
    const artifacts: Harness['artifacts'] = [];
    const lastArgs: string[] = [];
    let digest = 'sha256:before';
    const input: FeatureVerificationRunInput = {
        workdir,
        featureId: 'H99',
        runId: 'run-h99',
        resolveFeatureSpec: async () => ({ path: featureFile, content: readFileSync(featureFile, 'utf8') }),
        resolveDefinition: async () =>
            ({
                path: join(workdir, 'feature-lifecycle.yaml'),
                layer: 'shared' as never,
                digest: 'sha256:definition',
                // 1246 R5: definition `vars` are no longer consulted — the effective command is
                // the DEFAULT_FEATURE_VERIFICATION_CMD constant unless `--cmd` overrides it.
                workflow: { vars: { verificationCmd: 'bun run spur-check-feature' } },
            }) as never,
        launch: async (_command, args) => {
            lastArgs.push(...args);
            return { status };
        },
        // The digest seam is the fingerprint engine, not the receipt writer; forcing its value keeps
        // the mismatch case deterministic without a git worktree.
        receipts: {
            start: startFeatureVerificationReceipt,
            complete: completeFeatureVerificationReceipt,
            captureDigest: async () => digest,
        },
        registerArtifact: async (artifact) => {
            artifacts.push(artifact);
        },
        ...over,
    };
    return {
        workdir,
        input,
        artifacts,
        setDigest: (value: string) => {
            digest = value;
        },
        lastArgs,
    };
}

describe('runFeatureVerification — receipt lifecycle (task 1176 R2)', () => {
    test('a green pass records RUNNING then PASS, in both copies and the status file', async () => {
        const h = harness();
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('PASS');
        const paths = featureReceiptPaths(join(h.workdir, '.spur', 'run'), 'H99', 'run-h99');
        expect(existsSync(paths.runScoped)).toBe(true);
        expect(existsSync(paths.featureScoped)).toBe(true);
        expect(readFileSync(paths.status, 'utf8').trim()).toBe('PASS');
        const receipt = JSON.parse(readFileSync(paths.runScoped, 'utf8')) as {
            status: string;
            featureId: string;
            runId: string;
            verificationCmd: string;
            verifier: { definitionDigest: string; layer: string };
        };
        expect(receipt.status).toBe('PASS');
        expect(receipt.featureId).toBe('H99');
        expect(receipt.runId).toBe('run-h99');
        // The resolved definition is recorded, not re-derived at completion time; the effective
        // command is the default constant now that the wrapper's verificationCmd var is gone (1246 R5).
        expect(receipt.verifier.definitionDigest).toBe('sha256:definition');
        expect(receipt.verificationCmd).toBe('spur self exec check-feature');
    });

    test('the run-scoped receipt is registered as an artifact (in-memory backing)', async () => {
        const h = harness();
        await runFeatureVerification(h.input);
        expect(h.artifacts).toHaveLength(1);
        expect(h.artifacts[0]?.kind).toBe('feature-verification');
        expect(h.artifacts[0]?.runId).toBe('run-h99');
        expect(h.artifacts[0]?.path).toBe(
            featureReceiptPaths(join(h.workdir, '.spur', 'run'), 'H99', 'run-h99').runScoped,
        );
    });

    test('a failing command completes the receipt FAIL and writes the FAIL status', async () => {
        const h = harness({}, 2);
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('FAIL');
        const paths = featureReceiptPaths(join(h.workdir, '.spur', 'run'), 'H99', 'run-h99');
        expect(readFileSync(paths.status, 'utf8').trim()).toBe('FAIL');
        expect((JSON.parse(readFileSync(paths.runScoped, 'utf8')) as { status: string }).status).toBe('FAIL');
    });

    test('a digest mismatch fails an otherwise green command', async () => {
        const h = harness();
        let calls = 0;
        h.input.receipts = {
            ...(h.input.receipts as NonNullable<FeatureVerificationRunInput['receipts']>),
            captureDigest: async () => {
                calls += 1;
                return calls === 1 ? 'sha256:before' : 'sha256:after';
            },
        };
        const result = await runFeatureVerification(h.input);
        expect(calls).toBe(2);
        expect(result.status).toBe('FAIL');
        expect(result.message).toContain('checked inputs changed during verification');
        expect(readFileSync(result.logPath, 'utf8')).toContain('checked inputs changed during verification');
    });

    test('an unsafe command is refused by the splitter and records FAIL without launching', async () => {
        const h = harness({ splitCommand: () => ({ error: 'unsafe verificationCmd' }) });
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('FAIL');
        expect(result.message).toContain('unsafe verificationCmd');
        expect(h.lastArgs).toEqual([]);
        const paths = featureReceiptPaths(join(h.workdir, '.spur', 'run'), 'H99', 'run-h99');
        expect(readFileSync(paths.status, 'utf8').trim()).toBe('FAIL');
    });

    test('the real defaults run end to end: log fd, launcher and artifact registration', async () => {
        // No launch/openLog/registerArtifact injection: this exercises the app-owned defaults, so a
        // regression in the log-fd wiring or the DB-backed artifact registration fails here. The
        // artifact row carries a foreign key to `runs`, exactly as in production, so the fixture
        // seeds a run row first (the workflow's own run id does this on a real pass).
        const h = harness({ cmdOverride: 'printf verified' });
        delete h.input.launch;
        delete h.input.registerArtifact;
        const db = await openInlineRunProjectDb(h.workdir);
        const run = await new RunDao(db.adapter as never).open();
        db.close();
        h.input.runId = (run as { id: string }).id;
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('PASS');
        const paths = featureReceiptPaths(join(h.workdir, '.spur', 'run'), 'H99', h.input.runId);
        expect(readFileSync(paths.log, 'utf8')).toContain('verified');
        expect(readFileSync(paths.status, 'utf8').trim()).toBe('PASS');
    });

    test("an empty run id opens and finalizes the pass's own run row (1246 R2)", async () => {
        const opened: string[] = [];
        const finalized: Array<{ runId: string; status: string }> = [];
        const h = harness({
            runId: '',
            passRun: {
                open: async () => {
                    const id = 'run-owned';
                    opened.push(id);
                    return id;
                },
                finalize: async (runId, status) => {
                    finalized.push({ runId, status });
                },
            },
        });
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('PASS');
        expect(opened).toEqual(['run-owned']);
        // A completed pass closes its row done whether the verdict is PASS or FAIL.
        expect(finalized).toEqual([{ runId: 'run-owned', status: 'done' }]);
        const paths = featureReceiptPaths(join(h.workdir, '.spur', 'run'), 'H99', 'run-owned');
        expect((JSON.parse(readFileSync(paths.runScoped, 'utf8')) as { runId: string }).runId).toBe('run-owned');
    });

    test('an empty run id finalizes the row failed when the pass cannot run (1246 R2)', async () => {
        const finalized: Array<{ runId: string; status: string }> = [];
        const h = harness({
            runId: '',
            resolveFeatureSpec: async () => null,
            passRun: {
                open: async () => 'run-owned',
                finalize: async (runId, status) => {
                    finalized.push({ runId, status });
                },
            },
        });
        await expect(runFeatureVerification(h.input)).rejects.toThrow(/not found in the configured features/);
        expect(finalized).toEqual([{ runId: 'run-owned', status: 'failed' }]);
    });

    // Failure modes: the feature is dropped by the identity stamp, or lands in external_key and
    // gets adopted as the lifecycle's own `feature:<id>` run.
    test("the pass's own run row records its feature in metadata, not as an external key", async () => {
        const h = harness({ runId: '' });
        await runFeatureVerification(h.input);
        const db = await openInlineRunProjectDb(h.workdir);
        try {
            const rows = await db.adapter.queryAll<{ external_key: string | null; metadata_json: string }>(
                'SELECT external_key, metadata_json FROM runs',
            );
            expect(rows).toHaveLength(1);
            expect(rows[0]?.external_key).toBeNull();
            expect(JSON.parse(rows[0]?.metadata_json ?? '{}')).toMatchObject({
                featureId: 'H99',
                definitionDigest: 'sha256:definition',
            });
        } finally {
            db.close();
        }
    });

    test('an explicit command override is recorded as the effective command', async () => {
        const h = harness({ cmdOverride: 'bun run lint' });
        await runFeatureVerification(h.input);
        const paths = featureReceiptPaths(join(h.workdir, '.spur', 'run'), 'H99', 'run-h99');
        expect((JSON.parse(readFileSync(paths.runScoped, 'utf8')) as { verificationCmd: string }).verificationCmd).toBe(
            'bun run lint',
        );
    });

    test('unsafe feature and run ids are refused before any write', async () => {
        const h = harness();
        await expect(runFeatureVerification({ ...h.input, featureId: '../escape' })).rejects.toThrow(
            /refusing unsafe feature id/,
        );
        await expect(runFeatureVerification({ ...h.input, runId: 'a/b' })).rejects.toThrow(/refusing unsafe run id/);
        expect(existsSync(join(h.workdir, '.spur', 'run', 'run-h99-feature-verification.log'))).toBe(false);
    });

    test('an unresolved feature spec is a hard error, not a silent skip', async () => {
        const h = harness({ resolveFeatureSpec: async () => null });
        await expect(runFeatureVerification(h.input)).rejects.toThrow(/not found in the configured features/);
        // D65 1238 R1: the workflow's verify step is a `command.gate` over this operation, so a pass
        // that cannot RUN must still leave the coarse FAIL its transition guards route on — the old
        // shell appended `|| printf 'FAIL …'` and that responsibility moved here.
        expect(readFileSync(join(h.workdir, '.spur', 'run', 'run-h99-feature-verification.status'), 'utf8')).toBe(
            'FAIL\n',
        );
    });

    test('the app-owned lookup honours the configured features directory', async () => {
        const lookup = await createFeatureLookup(join(import.meta.dir, '..', '..', '..', '..'));
        const spec = await lookup('A91');
        expect(spec?.path.endsWith('.md')).toBe(true);
        expect(spec?.path).toContain('A91_');
        expect(spec?.content).toContain('# A91');
        expect(await lookup('ZZ')).toBeNull();
    });
});

/**
 * Tree-keyed reuse. The pass is one repo-wide command whose inputs are the checked tree (corpus
 * excluded) plus learnings — never the feature id. Closing N features on one tree used to re-run the
 * same ~10 min suite N times, and `sync` from `active` re-ran it again right after `verify`.
 * Ways reuse could go wrong, each pinned below: reusing across a changed tree, reusing a FAIL or a
 * pass still RUNNING, reusing under a different definition or command, reusing for a `--cmd`
 * override, trusting a legacy receipt without a tree digest, and choking on a malformed file.
 */
describe('runFeatureVerification — tree-keyed reuse', () => {
    /** A harness whose tree digest is settable; launches are counted. */
    function reuseHarness(featureId: string, runId: string, workdir?: string) {
        const h = harness({ featureId, runId });
        let tree = 'tree:A';
        let launches = 0;
        if (workdir !== undefined) h.input.workdir = workdir;
        h.input.launch = async () => {
            launches += 1;
            return { status: 0 };
        };
        h.input.receipts = {
            ...(h.input.receipts as NonNullable<FeatureVerificationRunInput['receipts']>),
            captureTreeDigest: async () => tree,
        };
        return {
            h,
            setTree: (value: string) => {
                tree = value;
            },
            launches: () => launches,
        };
    }

    function receiptOf(workdir: string, featureId: string, runId: string): Record<string, unknown> {
        return JSON.parse(
            readFileSync(featureReceiptPaths(join(workdir, '.spur', 'run'), featureId, runId).runScoped, 'utf8'),
        ) as Record<string, unknown>;
    }

    test('a second feature on the same tree reuses the PASS without launching', async () => {
        const a = reuseHarness('H99', 'run-a');
        expect((await runFeatureVerification(a.h.input)).status).toBe('PASS');
        expect(a.launches()).toBe(1);
        expect(receiptOf(a.h.workdir, 'H99', 'run-a').treeDigest).toBe('tree:A');

        const b = reuseHarness('H98', 'run-b', a.h.workdir);
        const result = await runFeatureVerification(b.h.input);
        expect(result.status).toBe('PASS');
        expect(result.message).toContain('reused');
        expect(b.launches()).toBe(0);
        const receipt = receiptOf(a.h.workdir, 'H98', 'run-b');
        expect(receipt.status).toBe('PASS');
        expect(receipt.featureId).toBe('H98');
        expect(receipt.reusedFromRunId).toBe('run-a');
        expect(receipt.treeDigest).toBe('tree:A');
        // The receipt still binds this feature's own full digest, which the done gate re-checks.
        expect(receipt.inputDigest).toBe('sha256:before');
        // And it is registered as an artifact of this pass's own run, as the done gate requires.
        expect(b.h.artifacts.map((x) => x.runId)).toEqual(['run-b']);
    });

    test('the same feature re-verified on an unchanged tree (sync after verify) reuses', async () => {
        const a = reuseHarness('H99', 'run-a');
        await runFeatureVerification(a.h.input);
        const again = reuseHarness('H99', 'run-a2', a.h.workdir);
        expect((await runFeatureVerification(again.h.input)).status).toBe('PASS');
        expect(again.launches()).toBe(0);
    });

    test('a changed tree launches the real pass', async () => {
        const a = reuseHarness('H99', 'run-a');
        await runFeatureVerification(a.h.input);
        const b = reuseHarness('H98', 'run-b', a.h.workdir);
        b.setTree('tree:B');
        await runFeatureVerification(b.h.input);
        expect(b.launches()).toBe(1);
        expect(receiptOf(a.h.workdir, 'H98', 'run-b').reusedFromRunId).toBeUndefined();
    });

    test('a prior FAIL is never reused', async () => {
        const a = reuseHarness('H99', 'run-a');
        a.h.input.launch = async () => ({ status: 1 });
        expect((await runFeatureVerification(a.h.input)).status).toBe('FAIL');
        const b = reuseHarness('H98', 'run-b', a.h.workdir);
        await runFeatureVerification(b.h.input);
        expect(b.launches()).toBe(1);
    });

    test('a pass still RUNNING is never reused', async () => {
        const a = reuseHarness('H99', 'run-a');
        await startFeatureVerificationReceipt(createNodeFileSystem(), join(a.h.workdir, '.spur', 'run'), {
            featureId: 'H97',
            runId: 'run-running',
            workdir: a.h.workdir,
            verifier: {
                name: 'feature-lifecycle',
                sourcePath: 'x',
                layer: 'shared',
                definitionDigest: 'sha256:definition',
            },
            verificationCmd: 'spur self exec check-feature',
            inputDigest: 'sha256:x',
        });
        await runFeatureVerification(a.h.input);
        expect(a.launches()).toBe(1);
    });

    test('a different verifier definition is never reused', async () => {
        const a = reuseHarness('H99', 'run-a');
        await runFeatureVerification(a.h.input);
        const b = reuseHarness('H98', 'run-b', a.h.workdir);
        const resolve = b.h.input.resolveDefinition as NonNullable<FeatureVerificationRunInput['resolveDefinition']>;
        b.h.input.resolveDefinition = async (...args) => ({ ...(await resolve(...args)), digest: 'sha256:other' });
        await runFeatureVerification(b.h.input);
        expect(b.launches()).toBe(1);
    });

    test('a --cmd override neither reuses nor becomes reusable', async () => {
        const a = reuseHarness('H99', 'run-a');
        await runFeatureVerification(a.h.input);
        const b = reuseHarness('H98', 'run-b', a.h.workdir);
        b.h.input.cmdOverride = 'printf hi';
        await runFeatureVerification(b.h.input);
        expect(b.launches()).toBe(1);
        expect(receiptOf(a.h.workdir, 'H98', 'run-b').treeDigest).toBeUndefined();
    });

    test('legacy receipts without a tree digest and malformed files are ignored', async () => {
        const a = reuseHarness('H99', 'run-a');
        // A real PASS recorded without the tree seam is a legacy-shaped receipt.
        a.h.input.receipts = { ...(a.h.input.receipts as NonNullable<FeatureVerificationRunInput['receipts']>) };
        delete (a.h.input.receipts as { captureTreeDigest?: unknown }).captureTreeDigest;
        await runFeatureVerification(a.h.input);
        expect(receiptOf(a.h.workdir, 'H99', 'run-a').treeDigest).toBeUndefined();
        writeFileSync(join(a.h.workdir, '.spur', 'memory', 'evidence', 'junk-feature-verification.json'), '{not json');
        const b = reuseHarness('H98', 'run-b', a.h.workdir);
        await runFeatureVerification(b.h.input);
        expect(b.launches()).toBe(1);
    });

    test('a tree capture failure falls back to the real pass', async () => {
        const a = reuseHarness('H99', 'run-a');
        await runFeatureVerification(a.h.input);
        const b = reuseHarness('H98', 'run-b', a.h.workdir);
        b.h.input.receipts = {
            ...(b.h.input.receipts as NonNullable<FeatureVerificationRunInput['receipts']>),
            captureTreeDigest: async () => {
                throw new Error('git failed');
            },
        };
        expect((await runFeatureVerification(b.h.input)).status).toBe('PASS');
        expect(b.launches()).toBe(1);
    });

    describe('full-tier quality-gate receipt reuse', () => {
        const TREE = 'a'.repeat(40);
        const sameCheckBuilder = BuilderConfigSchema.parse({
            preset: 'bun',
            actions: { 'check-feature': 'bun run spur-check' },
        });

        function writeGateReceipt(workdir: string, file: string, receipt: Record<string, unknown>): void {
            const runDir = join(workdir, '.spur', 'run');
            mkdirSync(runDir, { recursive: true });
            writeFileSync(join(runDir, file), JSON.stringify(receipt, null, 2));
        }

        test('reuses a tier-full PASS check-receipt on the same git tree when check-feature equals check', async () => {
            const a = reuseHarness('G61', 'run-g61');
            writeGateReceipt(a.h.workdir, '0423-check-receipt.json', {
                schemaVersion: 'check-receipt/v1',
                wbs: '0423',
                runId: 'gate-run-0423',
                tier: 'full',
                inputDigest: TREE,
                checks: [
                    {
                        id: 'full-gate',
                        cmd: 'bun run spur-check',
                        status: 'PASS',
                        durationMs: 1000,
                        logPath: '.spur/run/0423.log',
                    },
                ],
                status: 'PASS',
                completedAt: '2026-11-24T01:02:10Z',
            });
            a.h.input.builder = sameCheckBuilder;
            a.h.input.captureGitTree = () => ({ ok: true, tree: TREE });

            const result = await runFeatureVerification(a.h.input);
            expect(result.status).toBe('PASS');
            expect(result.message).toContain('reused full-tier gate run gate-run-0423');
            expect(a.launches()).toBe(0);
            expect(receiptOf(a.h.workdir, 'G61', 'run-g61').reusedFromRunId).toBe('gate-run-0423');
        });

        test('does not reuse a narrower check receipt when check-feature is a distinct wider command', async () => {
            const a = reuseHarness('G61', 'run-g61');
            writeGateReceipt(a.h.workdir, '0423-check-receipt.json', {
                schemaVersion: 'check-receipt/v1',
                wbs: '0423',
                runId: 'gate-run-0423',
                tier: 'full',
                inputDigest: TREE,
                checks: [
                    {
                        id: 'full-gate',
                        cmd: 'bun run spur-check',
                        status: 'PASS',
                        durationMs: 1000,
                        logPath: '.spur/run/0423.log',
                    },
                ],
                status: 'PASS',
                completedAt: '2026-11-24T01:02:10Z',
            });
            // Default bun preset has check='bun run spur-check' != check-feature='bun run spur-check-feature'.
            a.h.input.builder = BuilderConfigSchema.parse({ preset: 'bun' });
            a.h.input.captureGitTree = () => ({ ok: true, tree: TREE });

            const result = await runFeatureVerification(a.h.input);
            expect(result.status).toBe('PASS');
            expect(a.launches()).toBe(1);
        });

        test('never reuses a light-tier receipt or a receipt from a different git tree', async () => {
            const a = reuseHarness('G61', 'run-g61');
            writeGateReceipt(a.h.workdir, '0423-check-receipt.json', {
                schemaVersion: 'check-receipt/v1',
                wbs: '0423',
                runId: 'light-run-0423',
                tier: 'light',
                inputDigest: TREE,
                checks: [],
                status: 'PASS',
                completedAt: '2026-11-24T01:02:10Z',
            });
            writeGateReceipt(a.h.workdir, '0424-check-receipt.json', {
                schemaVersion: 'check-receipt/v1',
                wbs: '0424',
                runId: 'stale-run-0424',
                tier: 'full',
                inputDigest: 'b'.repeat(40),
                checks: [
                    {
                        id: 'full-gate',
                        cmd: 'bun run spur-check',
                        status: 'PASS',
                        durationMs: 1000,
                        logPath: '.spur/run/0424.log',
                    },
                ],
                status: 'PASS',
                completedAt: '2026-11-24T01:02:10Z',
            });
            a.h.input.builder = sameCheckBuilder;
            a.h.input.captureGitTree = () => ({ ok: true, tree: TREE });

            const result = await runFeatureVerification(a.h.input);
            expect(result.status).toBe('PASS');
            expect(a.launches()).toBe(1);
        });
    });
});

/**
 * One live pass per feature. Failure modes: a second `feature verify` while the first is alive would
 * overwrite the feature-latest receipt and contend for the DB; an orphaned (dead-owner) or legacy
 * RUNNING receipt must not block a re-run forever.
 */
describe('runFeatureVerification — single live pass per feature', () => {
    async function seedRunning(workdir: string, owner: { ownerPid?: number; ownerHost?: string }) {
        const runDir = join(workdir, '.spur', 'run');
        const running = await startFeatureVerificationReceipt(createNodeFileSystem(), runDir, {
            featureId: 'H99',
            runId: 'run-prior',
            workdir,
            verifier: { name: 'feature-lifecycle', sourcePath: 'x', layer: 'shared', definitionDigest: 'sha256:d' },
            verificationCmd: 'spur self exec check-feature',
            inputDigest: 'sha256:before',
        });
        const path = featureReceiptPaths(runDir, 'H99', 'run-prior').featureScoped;
        const { ownerPid: _p, ownerHost: _h, ...legacy } = running;
        writeFileSync(path, JSON.stringify({ ...legacy, ...owner }));
    }

    test('refuses while the prior pass owner is alive, before opening a run row or launching', async () => {
        let opened = 0;
        const h = harness({
            runId: '',
            probeOwner: () => true,
            passRun: {
                open: async () => {
                    opened++;
                    return 'run-new';
                },
                finalize: async () => {},
            },
        });
        await seedRunning(h.workdir, { ownerPid: 4242, ownerHost: hostname() });
        await expect(runFeatureVerification(h.input)).rejects.toThrow(/already RUNNING.*run-prior.*pid 4242/);
        expect(opened).toBe(0);
        expect(h.lastArgs).toEqual([]);
    });

    test('supersedes an orphaned (dead-owner) RUNNING receipt', async () => {
        const h = harness({
            probeOwner: () => {
                throw Object.assign(new Error('gone'), { code: 'ESRCH' });
            },
        });
        await seedRunning(h.workdir, { ownerPid: 4242, ownerHost: hostname() });
        expect((await runFeatureVerification(h.input)).status).toBe('PASS');
    });

    test('a legacy RUNNING receipt with no owner does not block', async () => {
        const h = harness({ probeOwner: () => true });
        await seedRunning(h.workdir, {});
        expect((await runFeatureVerification(h.input)).status).toBe('PASS');
    });
});

describe('runFeatureVerification — composite stage-level reuse (task 1500)', () => {
    const compositeBuilder = BuilderConfigSchema.parse({
        preset: 'none',
        actions: {
            'step-a': 'echo stage-a',
            'step-b': 'echo stage-b',
            'step-c': 'echo stage-c',
            'check-feature': ['step-a', 'step-b', 'step-c'],
        },
    });

    test('AC1: failed later stage reruns alone on an unchanged tree', async () => {
        const launched: string[] = [];
        const tree = 'sha256:tree-1';
        let failC = true;
        const h = harness({
            builder: compositeBuilder,
            launch: async (command, args) => {
                const full = [command, ...args].join(' ');
                launched.push(full);
                if (full.includes('stage-c') && failC) return { status: 1 };
                return { status: 0 };
            },
            receipts: {
                start: startFeatureVerificationReceipt,
                complete: completeFeatureVerificationReceipt,
                captureDigest: async () => `sha256:input-${tree}`,
                captureTreeDigest: async () => tree,
            },
        });

        const first = await runFeatureVerification(h.input);
        expect(first.status).toBe('FAIL');
        expect(launched).toEqual(['echo stage-a', 'echo stage-b', 'echo stage-c']);

        launched.length = 0;
        failC = false;
        h.input.runId = 'run-h99-2';
        const second = await runFeatureVerification(h.input);
        expect(second.status).toBe('PASS');
        expect(launched).toEqual(['echo stage-c']);

        const receipt = JSON.parse(readFileSync(second.receiptPath, 'utf8')) as {
            status: string;
            stages?: Array<{ id: string; cmd: string; status: string; reused?: boolean }>;
        };
        expect(receipt.status).toBe('PASS');
        expect(receipt.stages).toHaveLength(3);
        expect(receipt.stages?.[0]).toMatchObject({ cmd: 'echo stage-a', status: 'PASS', reused: true });
        expect(receipt.stages?.[1]).toMatchObject({ cmd: 'echo stage-b', status: 'PASS', reused: true });
        expect(receipt.stages?.[2]).toMatchObject({ cmd: 'echo stage-c', status: 'PASS', reused: false });
        expect(readFileSync(second.logPath, 'utf8')).toContain('stage step-1-echo-stage-a: reused');
    });

    test('AC2: tree change invalidates every stage', async () => {
        const launched: string[] = [];
        let tree = 'sha256:tree-1';
        let failC = true;
        const h = harness({
            builder: compositeBuilder,
            launch: async (command, args) => {
                const full = [command, ...args].join(' ');
                launched.push(full);
                if (full.includes('stage-c') && failC) return { status: 1 };
                return { status: 0 };
            },
            receipts: {
                start: startFeatureVerificationReceipt,
                complete: completeFeatureVerificationReceipt,
                captureDigest: async () => `sha256:input-${tree}`,
                captureTreeDigest: async () => tree,
            },
        });

        const first = await runFeatureVerification(h.input);
        expect(first.status).toBe('FAIL');

        launched.length = 0;
        failC = false;
        tree = 'sha256:tree-2';
        h.input.runId = 'run-h99-2';
        const second = await runFeatureVerification(h.input);
        expect(second.status).toBe('PASS');
        expect(launched).toEqual(['echo stage-a', 'echo stage-b', 'echo stage-c']);

        const receipt = JSON.parse(readFileSync(second.receiptPath, 'utf8')) as {
            stages?: Array<{ reused?: boolean }>;
        };
        expect(receipt.stages?.every((s) => s.reused !== true)).toBe(true);
    });

    test.each([
        ['composite', { builder: compositeBuilder }],
        ['single command', { cmdOverride: 'echo one' }],
    ])('a refused %s pass names the files that changed while it ran', async (_name, over) => {
        const h = harness(over as Partial<FeatureVerificationRunInput>);
        const git = (...args: string[]) => {
            const run = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
                cwd: h.workdir,
            });
            expect(run.exitCode, run.stderr.toString()).toBe(0);
        };
        writeFileSync(join(h.workdir, '.gitignore'), '.spur/\n');
        writeFileSync(join(h.workdir, 'memo.md'), 'before\n');
        git('init', '-q', '.');
        git('add', '-A');
        git('commit', '-qm', 'init');
        h.input.receipts = {
            start: startFeatureVerificationReceipt,
            complete: completeFeatureVerificationReceipt,
            captureDigest: captureFeatureReceiptDigest,
        };
        h.input.launch = async () => {
            writeFileSync(join(h.workdir, 'memo.md'), 'after\n');
            return { status: 0 };
        };
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('FAIL');
        expect(result.message).toContain('changed paths: memo.md');
        expect(readFileSync(result.logPath, 'utf8')).toContain('changed paths: memo.md');
    });

    test('changed inputs stop the remaining composite stages and identify the invalidated stage', async () => {
        const launched: string[] = [];
        const h = harness({ builder: compositeBuilder });
        h.input.launch = async (command, args) => {
            const full = [command, ...args].join(' ');
            launched.push(full);
            if (full === 'echo stage-b') h.setDigest('sha256:changed');
            return { status: 0 };
        };
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('FAIL');
        expect(result.message).toContain('checked inputs changed during verification');
        expect(launched).toEqual(['echo stage-a', 'echo stage-b']);
        const receipt = JSON.parse(readFileSync(result.receiptPath, 'utf8'));
        expect(receipt.stages.map((stage: { status: string }) => stage.status)).toEqual(['PASS', 'FAIL', 'NOT_RUN']);
        expect(readFileSync(result.logPath, 'utf8')).toContain('stage-b: checked inputs changed during verification');
    });

    test('AC3: command-kind check-feature keeps one launch and records no stages field', async () => {
        const commandBuilder = BuilderConfigSchema.parse({
            preset: 'none',
            actions: { 'check-feature': 'echo single-command' },
        });
        const launched: string[] = [];
        const h = harness({
            builder: commandBuilder,
            launch: async (command, args) => {
                launched.push([command, ...args].join(' '));
                return { status: 0 };
            },
        });

        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('PASS');
        expect(launched).toEqual(['spur self exec check-feature']);
        const receipt = JSON.parse(readFileSync(result.receiptPath, 'utf8')) as { stages?: unknown };
        expect('stages' in receipt).toBe(false);
    });
});

describe('runFeatureVerification — async launcher and stall watchdog (task 1502)', () => {
    test('AC3: composite stages share one timeout budget', async () => {
        const h = harness({
            launch: undefined,
            timeoutMs: 750,
            stallMs: 5000,
            builder: BuilderConfigSchema.parse({
                actions: {
                    'check-feature': ['first', 'second'],
                    first: '/bin/sleep 0.5',
                    second: '/bin/sleep 0.5',
                },
            }),
        });
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('FAIL');
        const receipt = JSON.parse(readFileSync(result.receiptPath, 'utf8'));
        expect(receipt.failureReason).toBe('TIMEOUT');
        expect(receipt.stages.map((stage: { status: string }) => stage.status)).toEqual(['PASS', 'FAIL']);
    });

    test('AC1: SIGKILL reaches a resistant grandchild after the group leader exits', async () => {
        const h = harness({ launch: undefined, cmdOverride: '/bin/sh child.sh', stallMs: 500 });
        const pidPath = join(h.workdir, 'grandchild.pid');
        writeFileSync(
            join(h.workdir, 'grandchild.sh'),
            "trap '' TERM\necho $$ > grandchild.pid\nwhile :; do sleep 1; done\n",
        );
        writeFileSync(join(h.workdir, 'child.sh'), '/bin/sh grandchild.sh &\nwait\n');
        let grandchildPid: number | undefined;
        const startedAt = Date.now();
        try {
            const result = await runFeatureVerification(h.input);
            expect(result.status).toBe('FAIL');
            expect(existsSync(pidPath), readFileSync(result.logPath, 'utf8')).toBe(true);
            grandchildPid = Number(readFileSync(pidPath, 'utf8'));
            await new Promise((resolve) => setTimeout(resolve, Math.max(0, 11_000 - (Date.now() - startedAt))));
            const pid = grandchildPid;
            expect(() => process.kill(pid, 0)).toThrow();
        } finally {
            if (grandchildPid !== undefined) {
                try {
                    process.kill(grandchildPid, 'SIGKILL');
                } catch {
                    // The watchdog already killed the fixture.
                }
            }
        }
    }, 15_000);

    test('AC1: silent child is killed and recorded STALLED', async () => {
        const h = harness({
            launch: undefined,
            cmdOverride: 'bun run child.ts',
            stallMs: 120,
        });
        writeFileSync(join(h.workdir, 'child.ts'), 'console.log(1); setTimeout(() => {}, 10000);\n');
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('FAIL');
        expect(result.message).toContain('120ms');
        const receipt = JSON.parse(readFileSync(result.receiptPath, 'utf8')) as {
            status: string;
            failureReason?: string;
        };
        expect(receipt.status).toBe('FAIL');
        expect(receipt.failureReason).toBe('STALLED');
    });

    test('AC2: child that keeps writing is not killed and passes with no failureReason', async () => {
        const h = harness({
            launch: undefined,
            cmdOverride: 'bun child.ts',
            stallMs: 2500,
        });
        writeFileSync(
            join(h.workdir, 'child.ts'),
            "import { writeSync } from 'node:fs'; writeSync(1, '0\\n'); let n = 0; const id = setInterval(() => { writeSync(1, String(++n) + '\\n'); if (n >= 60) { clearInterval(id); process.exit(0); } }, 50);\n",
        );
        const result = await runFeatureVerification(h.input);
        expect(result.message).toContain('PASS');
        expect(result.status).toBe('PASS');
        const receipt = JSON.parse(readFileSync(result.receiptPath, 'utf8')) as {
            status: string;
            failureReason?: string;
        };
        expect(receipt.status).toBe('PASS');
        expect(receipt.failureReason).toBeUndefined();
    });

    test('AC3: timeout ceiling kills process group and records TIMEOUT', async () => {
        const h = harness({
            launch: undefined,
            cmdOverride: 'bun run child.ts',
            stallMs: 5000,
            timeoutMs: 150,
        });
        writeFileSync(
            join(h.workdir, 'child.ts'),
            'setInterval(() => console.log(1), 30); setTimeout(() => process.exit(0), 10000);\n',
        );
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('FAIL');
        const receipt = JSON.parse(readFileSync(result.receiptPath, 'utf8')) as {
            status: string;
            failureReason?: string;
        };
        expect(receipt.status).toBe('FAIL');
        expect(receipt.failureReason).toBe('TIMEOUT');
    });
});

describe('runFeatureVerification — full-gate stage reuse and live progress', () => {
    test('reuses PASS stages from a same-tree full-tier check receipt and streams stage progress', async () => {
        const progress: string[] = [];
        const launched: string[] = [];
        const h = harness({
            builder: BuilderConfigSchema.parse({
                preset: 'bun',
                actions: {
                    'check-feature': ['lint', 'test', 'check-deps'],
                    'check-deps': 'bun run check-deps',
                },
            }),
            captureGitTree: () => ({ ok: true, tree: 'tree-abc123' }),
            onProgress: (line) => progress.push(line),
            launch: async (command, args) => {
                launched.push([command, ...args].join(' '));
                return { status: 0 };
            },
        });
        const runDir = join(h.workdir, '.spur', 'run');
        mkdirSync(runDir, { recursive: true });
        writeFileSync(
            join(runDir, '0999-check-receipt.json'),
            JSON.stringify({
                schemaVersion: 'check-receipt/v1',
                wbs: '0999',
                runId: 'gate-run-1',
                tier: 'full',
                inputDigest: 'tree-abc123',
                status: 'PASS',
                completedAt: '2026-12-01T00:00:00Z',
                checks: [
                    { id: 'test', cmd: 'spur self exec check', status: 'PASS', durationMs: 1000, logPath: 'x.log' },
                ],
            }),
        );

        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('PASS');
        // `lint` and `test` were covered by the same-tree full-tier `spur self exec check` receipt;
        // only the delta stage `check-deps` should launch.
        expect(launched).toEqual(['bun run check-deps']);
        expect(progress).toEqual([
            '[1/3] bun run lint — reused',
            '[2/3] bun run test — reused',
            '[3/3] bun run check-deps ...',
            expect.stringMatching(/^\[3\/3\] bun run check-deps — PASS \(.+\)$/),
        ]);
    });

    test('never reuses stages from a light-tier check receipt', async () => {
        const launched: string[] = [];
        const h = harness({
            builder: BuilderConfigSchema.parse({
                preset: 'bun',
                actions: {
                    'check-feature': ['lint', 'check-deps'],
                    'check-deps': 'bun run check-deps',
                },
            }),
            captureGitTree: () => ({ ok: true, tree: 'tree-abc123' }),
            launch: async (command, args) => {
                launched.push([command, ...args].join(' '));
                return { status: 0 };
            },
        });
        const runDir = join(h.workdir, '.spur', 'run');
        mkdirSync(runDir, { recursive: true });
        writeFileSync(
            join(runDir, '0999-check-receipt.json'),
            JSON.stringify({
                schemaVersion: 'check-receipt/v1',
                wbs: '0999',
                runId: 'light-run-1',
                tier: 'light',
                inputDigest: 'tree-abc123',
                status: 'PASS',
                completedAt: '2026-12-01T00:00:00Z',
                checks: [{ id: 'lint', cmd: 'bun run lint', status: 'PASS', durationMs: 100, logPath: 'x.log' }],
            }),
        );

        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('PASS');
        expect(launched).toEqual(['bun run lint', 'bun run check-deps']);
    });
});

describe('runFeatureVerification — waits out another canonical test run', () => {
    // Failure modes: (1) a stage launches while another session's canonical run holds the
    // workspace, so run-tests refuses in ~1s and the pass records FAIL without testing anything;
    // (2) a lock that never releases hangs the pass past its own timeout ceiling.
    test('a stage launches only after the active canonical run ends', async () => {
        const events: string[] = [];
        let busyChecks = 2;
        const h = harness({
            waitPollMs: 1,
            activeCanonicalRun: () => {
                if (busyChecks-- > 0) {
                    events.push('busy');
                    return { pid: 4242, runId: 'run-other' };
                }
                return undefined;
            },
            launch: async () => {
                events.push('launch');
                return { status: 0 };
            },
        });
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('PASS');
        expect(events).toEqual(['busy', 'busy', 'launch']);
        expect(readFileSync(result.logPath, 'utf8')).toContain('waiting for canonical test run run-othe');
    });

    test('a lock that never releases fails as TIMEOUT within the ceiling, without launching', async () => {
        let launched = false;
        const h = harness({
            waitPollMs: 1,
            timeoutMs: 20,
            activeCanonicalRun: () => ({ pid: 4242, runId: 'run-other' }),
            launch: async () => {
                launched = true;
                return { status: 0 };
            },
        });
        const result = await runFeatureVerification(h.input);
        expect(result.status).toBe('FAIL');
        expect(launched).toBe(false);
        expect(result.message).toContain('timed out');
    });
});
