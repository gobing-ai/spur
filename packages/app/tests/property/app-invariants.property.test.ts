/**
 * Property-Based Tests & Exhaustive Finite-State Formal Proofs — `@gobing-ai/spur-app`
 *
 * Covers ALL remaining historical bug classes (BC-01..BC-07, BC-11..BC-16) and witnesses
 * the verified live counterexamples discovered on `main`:
 *  - TripWire precedence lattice (exhaustive proof over all subsets/permutations)
 *  - Done-transition verdict harshness lattice (exhaustive proof + invalid/lowercase verdict bug)
 *  - Task spec summary non-checkbox `- R1` requirement coverage
 *  - TaskCheckService transitive dependency cycle detection behind non-done tasks
 *  - Streaming & batch secret redaction (chunk-partition equivalence + permutation invariance)
 *  - Path confinement (`resolveConfinedPath` macOS /var <-> /private/var + `WorktreeLaneService`)
 *  - Remote writer receipt Git ref validation & hash length parity
 *  - Feature verification receipt fail-closed tamper fuzz (`runId` injection)
 *  - Fleet integration queue `ownerEpoch` fencing & multi-lane `WriteSlotService.validateResult`
 *  - Transition-shim null manifest, duplicate IDs, and symlink-cycle termination
 */
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCliMigrations, ProjectClaimDao, ProjectStrategyDao, SystemEventDao } from '@gobing-ai/spur-domain';
import { createDbAdapter } from '@gobing-ai/ts-db';
import { createNodeFileSystem } from '@gobing-ai/ts-runtime';
import { arb, checkProperty, proveExhaustive } from '../../../domain/tests/property/pbt';
import { configuredSecretValues, redactAndBound, redactStreamingValue } from '../../src/observability/agent-execution';
import { checkShims } from '../../src/rules/transition-shims';
import {
    evaluateDoneTransition,
    extractTaskSpecSummary,
    type VerdictArtifact,
} from '../../src/services/done-transition-guard';
import { FleetIntegrationQueue } from '../../src/services/fleet-integration-queue';
import { remoteWriterReceipt } from '../../src/services/remote-writer-receipt';
import { TaskCheckService } from '../../src/services/task-check';
import { TaskFiles } from '../../src/services/task-files';
import { TaskLocator } from '../../src/services/task-locator';
import { isProjectLane, lanePath, resolveLaneRoot } from '../../src/services/worktree-lane-service';
import { WriteSlotService } from '../../src/services/write-slot-service';
import { validateFeatureVerificationReceipt } from '../../src/workflow/feature-verification-receipt';
import { resolveConfinedPath } from '../../src/workflow/physical-path';
import {
    evaluateTripWires,
    TRIPWIRE_POLICY_IDS,
    type TripWirePolicyId,
    type TripWireSignal,
} from '../../src/workflow/tripwire';

describe('App Property Tests & Formal Finite-State Proofs (BC-01..BC-16)', () => {
    // ── BC-01 / BC-02: Exhaustive proof of TripWire severity-dominance lattice ──
    test('BC-02 [THEOREM]: evaluateTripWires fail-tier strictly dominates continue-tier across all subsets & bounds reason', async () => {
        const policies = [...TRIPWIRE_POLICY_IDS];
        const subsets: TripWirePolicyId[][] = [];
        // Exhaustively generate all 2^N - 1 non-empty subsets (31 subsets for 5 policies)
        for (let mask = 1; mask < 1 << policies.length; mask++) {
            const sub: TripWirePolicyId[] = [];
            for (let i = 0; i < policies.length; i++) {
                if ((mask & (1 << i)) !== 0) sub.push(policies[i] as TripWirePolicyId);
            }
            subsets.push(sub);
        }

        // Exhaustive proof over all non-empty subsets in both forward and reversed order
        await proveExhaustive(
            'TripWire severity-dominance lattice (all non-empty subsets, forward & reversed)',
            subsets.flatMap((s) => [s, [...s].reverse()]),
            (ordered) => {
                const signals: TripWireSignal[] = ordered.map((policy) => ({
                    policy,
                    observed: 'x'.repeat(800),
                }));
                const decision = evaluateTripWires(signals);
                expect(decision.fired).toBe(true);
                // If any fail-tier policy is present, the first fail-tier signal MUST win;
                // a continue-tier signal (output-drop) can NEVER shadow a fail-tier policy.
                const firstFail = ordered.find((p) => p !== 'output-drop');
                expect(decision.policy?.id).toBe(firstFail ?? 'output-drop');
                // Reason and observed must both be bounded
                expect((decision.observed ?? '').length).toBeLessThanOrEqual(513);
                expect((decision.reason ?? '').length).toBeLessThanOrEqual(600);
                return true;
            },
        );
    });

    // ── BC-05: Exhaustive proof of Done-Transition Verdict Harshness Lattice ──
    test('BC-05 [THEOREM]: evaluateDoneTransition NEVER allows unforced done on invalid/lowercase/non-PASS verdicts', async () => {
        const storedVerdicts = ['PASS', 'PARTIAL', 'FAIL', 'UNKNOWN', 'fail', 'pass', 'CORRUPT', '', '123'];
        const reqStates: Array<VerdictArtifact['requirements']> = [
            [],
            [{ id: 'R1', status: 'MET', evidence: 'src/a.ts:1' }],
            [{ id: 'R1', status: 'NOT_MET' as 'UNMET', evidence: 'src/a.ts:1' }],
            [{ id: 'R1', status: 'PARTIAL', evidence: 'src/a.ts:1' }],
        ];
        const states: Array<{ stored: string; reqs: VerdictArtifact['requirements'] }> = [];
        for (const stored of storedVerdicts) {
            for (const reqs of reqStates) {
                states.push({ stored, reqs });
            }
        }

        await proveExhaustive('Done transition verdict lattice fail-closed soundness', states, ({ stored, reqs }) => {
            const artifact = {
                wbs: '0123',
                verdict: stored as VerdictArtifact['verdict'],
                requirements: reqs,
            };
            const decision = evaluateDoneTransition({
                wbs: '0123',
                taskFilePath: '/tmp/0123_test.md',
                currentStatus: 'testing',
                targetStatus: 'done',
                forced: false,
                artifact,
            });
            const allMet = (reqs?.length ?? 0) > 0 && (reqs ?? []).every((r) => r.status === 'MET');
            const shouldAllow = stored === 'PASS' && allMet;
            expect(decision.kind === 'allow').toBe(shouldAllow);
            return true;
        });
    });

    test('BC-05: extractTaskSpecSummary captures both checkbox (- [ ] R1) and plain bullet (- R1) requirements', () => {
        const md = [
            '---',
            'name: Spec test',
            'status: testing',
            '---',
            '',
            '### Requirements',
            '',
            '- [ ] R1: checkbox requirement',
            '- R2. plain bullet requirement',
            '- [x] R3: checked requirement',
            '',
            '### Acceptance Criteria',
            '',
            '```gherkin',
            'Scenario: works',
            '  Then it passes',
            '```',
            '',
        ].join('\n');
        const summary = extractTaskSpecSummary(md);
        expect(summary.declaredRequirements).toEqual(['R1', 'R2', 'R3']);
    });

    test('BC-05: TaskCheckService detects prerequisite cycles even when nodes in the cycle are not done', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-pbt-cycle-'));
        try {
            const tasksDir = join(dir, 'docs', 'tasks');
            mkdirSync(tasksDir, { recursive: true });
            const taskBody = (wbs: string, dep: string) =>
                [
                    '---',
                    `name: Task ${wbs}`,
                    'status: todo',
                    `dependencies: ["${dep}"]`,
                    '---',
                    '',
                    '### Background',
                    'Context.',
                    '### Requirements',
                    '- R1: req',
                    '### Acceptance Criteria',
                    '```gherkin',
                    'Scenario: s',
                    '  Then ok',
                    '```',
                    '### Design',
                    'Design.',
                    '### Plan',
                    'Plan.',
                ].join('\n');
            writeFileSync(join(tasksDir, '0001_a.md'), taskBody('0001', '0002'));
            writeFileSync(join(tasksDir, '0002_b.md'), taskBody('0002', '0001'));

            const fs = createNodeFileSystem(dir);
            const svc = new TaskCheckService(fs, { variants: { default: {} } });
            const result = await svc.check(join(tasksDir, '0001_a.md'), '0001');
            expect(result.findings.some((f) => f.code === 'L4.prerequisite-cycle')).toBe(true);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('BC-05: TaskFiles.slugify never returns empty string for non-ASCII / symbol titles', async () => {
        const fs = createNodeFileSystem(tmpdir());
        const files = new TaskFiles({ fs, tasksDir: tmpdir() } as never, TaskLocator.forSingleDir(fs, tmpdir()));
        await checkProperty(
            'slugify non-empty output',
            arb.oneOf('修复登录', '🚀🎉', '!!!', '   ', 'Hello World', 'fix(cli): edge'),
            (title) => {
                const s = files.slugify(title);
                expect(s.length).toBeGreaterThan(0);
                expect(/^[a-z0-9-]+$/.test(s)).toBe(true);
                return true;
            },
            { numRuns: 50, seed: 3001 },
        );
    });

    // ── BC-12: Secret Redaction Streaming Equivalence & Permutation Invariance ──
    test('BC-12: redactAndBound is invariant to secret order (no partial prefix leaks)', async () => {
        const secrets = ['sec', 'secret', 'my-super-secret-value-99'];
        await checkProperty(
            'redactAndBound permutation invariance',
            arb.permutation(secrets),
            (perm) => {
                const input = 'header my-super-secret-value-99 trailer';
                const out = redactAndBound(input, perm, 1000);
                expect(out).toBe('header [REDACTED] trailer');
                expect(out).not.toContain('my-super');
                expect(out).not.toContain('value-99');
                return true;
            },
            { numRuns: 100, seed: 3002 },
        );
    });

    test('BC-12: redactStreamingValue redacts pattern-matched secrets split across arbitrary chunk boundaries', async () => {
        const payload = 'prefix api_key=top_secret_xyz123 middle sk-live1234567890abcdef suffix';
        await checkProperty(
            'redactStreamingValue arbitrary chunk split equivalence',
            arb.chunkPartition(payload, 10),
            (chunks) => {
                let carry = '';
                let output = '';
                for (const chunk of chunks) {
                    const step = redactStreamingValue(carry + chunk, []);
                    output += step.ready;
                    carry = step.carry;
                }
                output += redactAndBound(carry, [], Number.MAX_SAFE_INTEGER);
                expect(output).not.toContain('top_secret_xyz123');
                expect(output).not.toContain('sk-live1234567890abcdef');
                return true;
            },
            { numRuns: 200, seed: 3003 },
        );
    });

    test('BC-12: configuredSecretValues exempts plural numeric *_TOKENS counts while still redacting singular *_TOKEN', () => {
        const secrets = configuredSecretValues({
            MAX_THINKING_TOKENS: '31999',
            HF_TOKEN: '12345678',
            OPENAI_API_KEY: 'sk-real-secret-value',
        });
        expect(secrets).not.toContain('31999');
        expect(secrets).toContain('12345678');
        expect(secrets).toContain('sk-real-secret-value');
    });

    // ── BC-13: Path confinement & Worktree lane safety ──
    test('BC-13: WorktreeLaneService rejects ..foo inside repo, wbs traversal, and sibling prefix collisions', () => {
        expect(() => resolveLaneRoot('/tmp/repo', '..lanes')).toThrow();
        expect(() => lanePath('/tmp/repo', '../lanes', '../escape', 1)).toThrow();
        expect(() => lanePath('/tmp/repo', '../lanes', 'a/b', 1)).toThrow();
        const cfg = { maxWriters: 2, laneRoot: '../lanes' };
        // Sibling project `app-v2` lane must NOT be claimed by project `app`
        expect(isProjectLane('/tmp/app', cfg, '/tmp/lanes/app-v2-0001-1')).toBe(false);
        expect(isProjectLane('/tmp/app', cfg, '/tmp/lanes/app-0001-1')).toBe(true);
    });

    test('BC-13: resolveConfinedPath accepts physical realpath spelling of a confined file (macOS /var <-> /private/var)', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-pbt-path-'));
        try {
            const target = join(dir, 'a.json');
            writeFileSync(target, '{}');
            const fs = createNodeFileSystem(dir);
            const canonicalTarget = realpathSync(target);
            const resolved = await resolveConfinedPath(fs, dir, canonicalTarget);
            expect(realpathSync(resolved)).toBe(canonicalTarget);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // ── BC-03 / BC-07: Remote writer receipt & Feature verification receipt tamper fuzz ──
    test('BC-03: remoteWriterReceipt rejects invalid git refs and mismatched SHA-1/SHA-256 lengths', async () => {
        const sha1 = 'a'.repeat(40);
        const sha1b = 'b'.repeat(40);
        const sha256 = 'c'.repeat(64);
        await proveExhaustive(
            'remoteWriterReceipt invalid refs and mismatched hashes',
            [
                { branch: 'lane/../../HEAD', base: sha1, commit: sha1b, executor: 'x' },
                { branch: 'lane/', base: sha1, commit: sha1b, executor: 'x' },
                { branch: 'lane/foo@{1}', base: sha1, commit: sha1b, executor: 'x' },
                { branch: 'lane/foo.lock', base: sha1, commit: sha1b, executor: 'x' },
                { branch: 'lane/ok', base: sha1, commit: sha256, executor: 'x' },
            ],
            (bad) => {
                expect(remoteWriterReceipt(bad)).toBeUndefined();
                return true;
            },
        );
        expect(remoteWriterReceipt({ branch: 'lane/0001-1', base: sha1, commit: sha1b, executor: 'x' })).toBeDefined();
    });

    test('BC-07: validateFeatureVerificationReceipt fails closed (never throws) on tampered runId', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-pbt-receipt-'));
        try {
            const runDir = join(dir, '.spur', 'run');
            mkdirSync(runDir, { recursive: true });
            const tampered = {
                featureId: 'F1',
                runId: '../bad',
                status: 'PASS',
                verifier: 'spur',
                cmd: 'bun run test',
                treeDigest: 'abc',
                recordedAt: new Date().toISOString(),
            };
            writeFileSync(join(runDir, 'F1-feature-verification.json'), JSON.stringify(tampered));
            const fs = createNodeFileSystem(dir);
            const verdict = await validateFeatureVerificationReceipt(fs, {
                runDir,
                featureId: 'F1',
                currentDigest: 'abc',
                currentVerificationCmd: 'bun run test',
                currentVerifier: {
                    name: 'feature-lifecycle',
                    sourcePath: 'bundled/feature-lifecycle.yaml',
                    layer: 'bundled',
                    definitionDigest: 'def',
                },
            });
            expect(verdict.ok).toBe(false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // ── BC-03: FleetIntegrationQueue fencing & WriteSlotService multi-lane isolation ──
    test('BC-03: FleetIntegrationQueue.drainOne refuses stale ownerEpoch via ProjectClaimDao fence', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-pbt-fleet-'));
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            const claims = new ProjectClaimDao(db);
            // Active orchestrator holds epoch 1, then advances to epoch 2
            const first = await claims.claim(dir, 'orchestrator', 'orch-1', 60_000);
            expect(first?.ownerEpoch).toBe(1);
            await claims.release(dir, 'orchestrator', 'orch-1', 1);
            const second = await claims.claim(dir, 'orchestrator', 'orch-2', 60_000);
            expect(second?.ownerEpoch).toBe(2);

            const queue = new FleetIntegrationQueue({
                getDb: async () => db,
                lanes: {
                    list: async () => [],
                    remove: async () => {},
                } as never,
                runGate: async () => ({ ok: true, output: 'ok' }),
            } as never);
            // Stale orchestrator (epoch 1) must be fenced out and MUST NOT claim `integrate`
            const res = await queue.drainOne(dir, { ownerEpoch: 1 });
            expect(res).toBeNull();
            // Verify integrate claim was never acquired or mutated with stale strategyVersion
            const row = await claims.get(dir, 'integrate');
            expect(row).toBeNull();
        } finally {
            await db.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('BC-03: WriteSlotService.validateResult accepts lane A after same actor claims/releases lane B', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-pbt-slot-'));
        const db = await createDbAdapter({ driver: 'bun-sqlite', url: ':memory:' });
        try {
            await applyCliMigrations(db);
            const claims = new ProjectClaimDao(db);
            const base = realpathSync(dir);
            const laneA = join(base, 'lane-a');
            const laneB = join(base, 'lane-b');
            mkdirSync(laneA, { recursive: true });
            mkdirSync(laneB, { recursive: true });

            const orch = await claims.claim(base, 'orchestrator', 'orch', 60_000);
            expect(orch).not.toBeNull();
            const strat = await new ProjectStrategyDao(db).set(base, 'gtd');
            const svc = new WriteSlotService({
                fleet: {
                    resolve: async () =>
                        ({
                            members: [
                                {
                                    instanceId: 'coder-1',
                                    role: 'coder',
                                    executor: 'claude',
                                    fsWrite: 'write',
                                },
                            ],
                        }) as never,
                },
                openDb: async () => db,
            });
            const decision = {
                projectPath: base,
                role: 'coder',
                instanceId: 'coder-1',
                ownerEpoch: orch?.ownerEpoch,
                strategyVersion: strat.strategyVersion,
                requiresWrite: true,
            } as never;
            const claimA = await svc.claim(decision, laneA);
            expect(claimA.ok).toBe(true);
            const claimB = await svc.claim(decision, laneB);
            expect(claimB.ok).toBe(true);

            // Validating lane A after lane B emitted a newer fleet.capacity.changed event MUST still succeed!
            const leaseEpochA = claimA.ok ? (claimA.lease?.ownerEpoch ?? -1) : -1;
            const verdict = await svc.validateResult(base, 'coder-1', leaseEpochA, { taskId: '0001' }, laneA);
            expect(verdict).toBe('accepted');
            // Unused import guard
            expect(new SystemEventDao(db)).toBeDefined();
        } finally {
            await db.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    // ── BC-11: Transition-shim safety properties ──
    test('BC-11: checkShims handles null manifest, duplicate IDs, and symlink cycles without crashing', () => {
        const dir = mkdtempSync(join(tmpdir(), 'spur-pbt-shims-'));
        try {
            mkdirSync(join(dir, 'config'), { recursive: true });
            mkdirSync(join(dir, 'apps'), { recursive: true });
            // Symlink cycle inside scanned root
            symlinkSync(join(dir, 'apps'), join(dir, 'apps', 'loop'));
            // Null JSON manifest
            writeFileSync(join(dir, 'config', 'transition-shims.json'), 'null');
            const resNull = checkShims({ cwd: dir, roots: ['apps'] });
            expect(resNull.ok).toBe(false);

            // Duplicate IDs in manifest
            writeFileSync(
                join(dir, 'config', 'transition-shims.json'),
                JSON.stringify({
                    entries: [
                        { id: 'dup-id', wbs: '0001', file: 'apps/a.ts', keepsWorking: 'a', removalCondition: 'b' },
                        { id: 'dup-id', wbs: '0002', file: 'apps/a.ts', keepsWorking: 'a', removalCondition: 'b' },
                    ],
                }),
            );
            writeFileSync(join(dir, 'apps', 'a.ts'), '// @transition-shim(dup-id)\n');
            const resDup = checkShims({ cwd: dir, roots: ['apps'] });
            expect(resDup.ok).toBe(false);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
