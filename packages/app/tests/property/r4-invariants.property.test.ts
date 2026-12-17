import { describe, expect, test } from 'bun:test';
import { arb, checkProperty, proveExhaustive } from '../../../domain/tests/property/pbt';
import { reviewSeverityOutcome } from '../../src/decision/decision-outcome';
import { decisionReliability } from '../../src/decision/decision-reliability';
import { resolveProjectCardTarget } from '../../src/services/a2a-member-address';
import { readRemoteDialog } from '../../src/services/a2a-remote-dialog';
import {
    type A2aTaskOutcome,
    completedOutcome,
    failedOutcome,
    notStartedOutcome,
    unknownOutcome,
} from '../../src/services/a2a-task-mapping';
import { collectBranchTopology } from '../../src/services/branch-topology';
import { renderGitGraph } from '../../src/services/branch-topology/render';
import { FleetExecutorHealth } from '../../src/services/fleet-executor-health';
import { normalizeFindings, scanHygiene } from '../../src/services/pr-review';
import { gatewayGuard, probeGatewayHealth, rebaseHtml, rebaseManifest } from '../../src/services/project-gateway';
import {
    lightScope,
    readWorkspaceGraph,
    resolveGateTimeoutMs,
    workspaceGraphFrom,
} from '../../src/services/quality-gate';
import { isProjectLane } from '../../src/services/worktree-lane-service';
import {
    commitGuardCheck,
    commitGuardStage,
    commitGuardStart,
    conflictMarkerLine,
} from '../../src/workflow/commit-guard';
import { runDecide } from '../../src/workflow/decide';

describe('Round 4 app-layer invariants (exhaustive proofs + property tests)', () => {
    test('EXHAUSTIVE PROOF: a2a-task-mapping 4-way outcome partition holds across all 24 (state x metadata.outcome) pairs', async () => {
        const states: ReadonlyArray<A2aTaskOutcome['state']> = [
            'TASK_STATE_SUBMITTED',
            'TASK_STATE_WORKING',
            'TASK_STATE_INPUT_REQUIRED',
            'TASK_STATE_COMPLETED',
            'TASK_STATE_FAILED',
            'TASK_STATE_CANCELED',
            'TASK_STATE_REJECTED',
            'TASK_STATE_UNSPECIFIED',
        ];
        const metaOutcomes: ReadonlyArray<undefined | 'not-started' | 'outcome-unknown'> = [
            undefined,
            'not-started',
            'outcome-unknown',
        ];
        const space = states.flatMap((state) => metaOutcomes.map((meta) => ({ state, meta })));

        const checked = await proveExhaustive(
            'exact 4-way mutual exclusion of A2A outcomes',
            space,
            ({ state, meta }) => {
                const outcome = {
                    state,
                    metadata: meta === undefined ? {} : { outcome: meta },
                };
                const flags = [
                    notStartedOutcome(outcome),
                    unknownOutcome(outcome),
                    completedOutcome(outcome),
                    failedOutcome(outcome),
                ];
                const trueCount = flags.filter(Boolean).length;
                expect(trueCount).toBe(1);
                // `metadata.outcome` strictly outranks `state`:
                if (meta === 'not-started') expect(notStartedOutcome(outcome)).toBe(true);
                if (meta === 'outcome-unknown') expect(unknownOutcome(outcome)).toBe(true);
            },
        );
        expect(checked.statesVerified).toBe(24);
    });

    test('P1: gatewayGuard enforces CSRF on /mcp/<subpath> and normalizes scheme-prefixed allowedHosts', async () => {
        const subpaths = arb.oneOf('/mcp/api/tasks', '/mcp/runs/1/cancel', '/mcp/settings', '/mcp/anything');
        const methods = arb.oneOf('POST', 'PUT', 'PATCH', 'DELETE');
        await checkProperty(
            'cross-origin mutation to /mcp/<subpath> is always 403',
            arb.record({ path: subpaths, method: methods }),
            ({ path, method }) => {
                const req = new Request(`http://board.example.com${path}`, {
                    method,
                    headers: {
                        host: 'board.example.com',
                        origin: 'https://evil.attacker.test',
                    },
                });
                const res = gatewayGuard(req, {
                    bindHost: '127.0.0.1',
                    allowedHosts: ['https://board.example.com'],
                });
                expect(res?.status).toBe(403);
                return undefined;
            },
            { seed: 4101, numRuns: 60 },
        );
        // Exact `/mcp` stays exempt (bearer-authenticated gateway MCP) AND scheme-prefixed host is allowed.
        const rootMcp = new Request('http://board.example.com/mcp', {
            method: 'POST',
            headers: { host: 'board.example.com', origin: 'https://other.test' },
        });
        expect(
            gatewayGuard(rootMcp, { bindHost: '127.0.0.1', allowedHosts: ['https://board.example.com'] }),
        ).toBeNull();
    });

    test('P2: rebaseHtml never injects meta inside <header>, rebases all importmaps, and is strictly idempotent', async () => {
        const prefixArb = arb.oneOf('/demo', '/my-app', '/spur');
        const docArb = arb.oneOf(
            '<header class="top"><a href="/a">A</a></header><main><img src="/i.png"></main>',
            '<HTML><HEAD data-x="1"><script TYPE="importmap">{"imports":{"/x":"/y"}}</script><script type="importmap">{"imports":{"/z":"/w"}}</script></HEAD><body><header><a href="/h">H</a></header></body></HTML>',
            '<header><h1>Hi</h1></header><head><link href="/style.css"></head>',
        );
        await checkProperty(
            'rebaseHtml is idempotent and never corrupts <header>',
            arb.record({ doc: docArb, prefix: prefixArb }),
            ({ doc, prefix }) => {
                const once = rebaseHtml(doc, prefix);
                const twice = rebaseHtml(once, prefix);
                expect(twice).toBe(once);
                expect(once).not.toMatch(/<header[^>]*><meta name="spur-base"/i);
                expect(once).toContain(`<meta name="spur-base" content="${prefix}/">`);
                return undefined;
            },
            { seed: 4102, numRuns: 60 },
        );

        // rebaseManifest never throws on non-object JSON primitives and is idempotent on objects.
        for (const prim of ['null', 'true', '42', '"str"', '[1,2]']) {
            expect(rebaseManifest(prim, '/demo')).toBe(prim);
        }
        const manifest = JSON.stringify({ start_url: '/', scope: '/', icons: [{ src: '/icon.png' }] });
        const rebased = rebaseManifest(manifest, '/demo');
        expect(rebaseManifest(rebased, '/demo')).toBe(rebased);
    });

    test('P3: probeGatewayHealth classifies non-JSON 200 responses as foreign, never free', async () => {
        const bodies = ['<html>hello</html>', 'plain text', 'null', '[]', '{"gateway":false}', '{}'];
        for (const body of bodies) {
            const probe = await probeGatewayHealth(4100, {
                fetchImpl: async () => new Response(body, { status: 200 }),
            });
            expect(probe.kind).toBe('foreign');
        }
        const ok = await probeGatewayHealth(4100, {
            fetchImpl: async () => Response.json({ gateway: true }),
        });
        expect(ok.kind).toBe('gateway');
    });

    test('P4: resolveProjectCardTarget prefers local entry over same-name remote entry', async () => {
        const resolved = await resolveProjectCardTarget({
            project: 'demo',
            member: 'coder',
            gatewayPort: 4100,
            listProjects: async () => [
                { name: 'demo', path: '', host: 'remote.example.com', port: 4100, prefix: '/demo' },
                { name: 'demo', path: '/tmp/demo', port: 4101, prefix: '/demo' },
            ],
            fetchImpl: (async () => Response.json({ gateway: true })) as unknown as typeof fetch,
        });
        expect('error' in resolved).toBe(false);
        if (!('error' in resolved)) {
            expect(resolved.url).toContain('http://localhost:4100/demo/');
        }
    });

    test('P5: readRemoteDialog strips leading slashes from project target', async () => {
        const res = await readRemoteDialog({
            member: { kind: 'project', target: '/demo/coder' },
            remoteContextId: 'ctx-1',
            gatewayPort: 4100,
            listProjects: async () => [{ name: 'demo', path: '/tmp/demo', port: 4101, prefix: '/demo' }],
            fetchImpl: async (url) => {
                if (url.endsWith('/api/health')) return Response.json({ gateway: true });
                return Response.json([]);
            },
        });
        expect(res.status).toBe('remote');
    });

    test('P6: runDecide rejects prototype keys and non-finite / out-of-range confidences', async () => {
        const baseDeps = { enabled: true, now: () => 0, readFile: async () => '' };
        const protoKeys = ['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty'];
        for (const label of protoKeys) {
            const res = await runDecide(
                {
                    id: 'test-decision',
                    method: 'choice',
                    question: 'pick',
                    choices: ['a', 'b'],
                    default: 'a',
                    resultFile: '/tmp/decide.json',
                },
                {
                    ...baseDeps,
                    decisionMaker: async () =>
                        ({
                            driver: 'stub',
                            choice: async () => ({ label, confidence: 0.99 }),
                            noul: async () => ({ probability: 0.99 }),
                        }) as never,
                },
            );
            expect(res.backend).toBe('stub');
            expect(res.degraded).toBe(true);
            expect(res.reason).toBe('error');
            expect(res.value).toBe('a');
        }

        const badConfidences = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.01, 1.01, 2.5];
        for (const bad of badConfidences) {
            const choiceRes = await runDecide(
                {
                    id: 'c',
                    method: 'choice',
                    question: 'q',
                    choices: ['a', 'b'],
                    default: 'b',
                    resultFile: '/tmp/decide.json',
                },
                {
                    ...baseDeps,
                    decisionMaker: async () =>
                        ({
                            driver: 'stub',
                            choice: async () => ({ label: 'a', confidence: bad }),
                            noul: async () => ({ probability: bad }),
                        }) as never,
                },
            );
            expect(choiceRes.backend).toBe('stub');
            expect(choiceRes.degraded).toBe(true);
            expect(choiceRes.reason).toBe('error');

            const noulRes = await runDecide(
                { id: 'n', method: 'noul', question: 'q', default: 'no', resultFile: '/tmp/decide.json' },
                {
                    ...baseDeps,
                    decisionMaker: async () =>
                        ({
                            driver: 'stub',
                            choice: async () => ({ label: 'a', confidence: bad }),
                            noul: async () => ({ probability: bad }),
                        }) as never,
                },
            );
            expect(noulRes.backend).toBe('stub');
            expect(noulRes.degraded).toBe(true);
            expect(noulRes.reason).toBe('error');
        }
    });

    test('P7: commit-guard conflictMarkerLine is CRLF/LF invariant and rejects path-traversal run ids', async () => {
        const lineArb = arb.oneOf(
            'normal line',
            '<<<<<<< HEAD',
            '=======',
            '>>>>>>> feature',
            'Title',
            '=======\nbody',
            '<<<<<<<',
            '>>>>>>>',
        );
        await checkProperty(
            'CRLF vs LF never changes conflictMarkerLine verdict',
            arb.array(lineArb, { minLength: 1, maxLength: 8 }),
            (lines) => {
                const lf = lines.join('\n');
                const crlf = lines.join('\r\n');
                expect(conflictMarkerLine(crlf)).toBe(conflictMarkerLine(lf));
                return undefined;
            },
            { seed: 4107, numRuns: 120 },
        );

        for (const badRun of ['', '.', '..', '../escape', 'a/b', 'a\\b', 'foo..bar']) {
            expect(commitGuardStart(badRun).exitCode).toBe(1);
            expect(commitGuardStage(badRun, ['file.ts']).exitCode).toBe(1);
            expect(commitGuardCheck(badRun).exitCode).toBe(1);
        }
    });

    test('P8: FleetExecutorHealth coalesced concurrent callers fail closed to [] when probe throws', async () => {
        const health = new FleetExecutorHealth({
            probe: async () => {
                await Bun.sleep(10);
                throw new Error('probe boom');
            },
        } as never);
        const executors = [{ name: 'claude', agent: 'claude' as const, disabled: false }];
        const [a, b, c] = await Promise.all([
            health.healthy(executors),
            health.healthy(executors),
            health.healthy(executors),
        ]);
        expect(a).toEqual([]);
        expect(b).toEqual([]);
        expect(c).toEqual([]);
    });

    test('P9: isProjectLane enforces sibling-project isolation across dash-containing sibling names', async () => {
        const siblingArb = arb.oneOf('app-v2', 'app-extra', 'app-prod-1');
        const wbsArb = arb.oneOf('0001', '1341', '9999');
        await checkProperty(
            'project `app` never claims sibling project `<sibling>-<wbs>-1` lane',
            arb.record({ sibling: siblingArb, wbs: wbsArb }),
            ({ sibling, wbs }) => {
                const cfg = { maxWriters: 2, laneRoot: '/tmp/lanes' };
                expect(isProjectLane('/tmp/repos/app', cfg, `/tmp/lanes/${sibling}-${wbs}-1`)).toBe(false);
                expect(isProjectLane('/tmp/repos/app', cfg, `/tmp/lanes/app-${wbs}-1`)).toBe(true);
                return undefined;
            },
            { seed: 4109, numRuns: 60 },
        );
    });

    test('P10: branch-topology never crashes on NaN/negative bounds or null gh pr list entries', () => {
        const fakeRunner = (argv: readonly string[]) => {
            const cmd = argv.join(' ');
            if (cmd.includes('rev-parse --verify')) return { code: 0, stdout: 'aaaaaaa1111111\n', stderr: '' };
            if (cmd.includes('symbolic-ref HEAD')) return { code: 0, stdout: 'refs/heads/main\n', stderr: '' };
            if (cmd.includes('rev-list --left-right --count')) return { code: 0, stdout: '0\t0\n', stderr: '' };
            if (cmd.includes('git log'))
                return { code: 0, stdout: 'aaaaaaa1111111\u00002026-06-01T00:00:00Z\u0000init\n', stderr: '' };
            if (cmd.includes('for-each-ref')) return { code: 0, stdout: '', stderr: '' };
            if (cmd.includes('worktree list')) return { code: 0, stdout: '', stderr: '' };
            if (cmd.includes('gh pr list'))
                return { code: 0, stdout: '[null, 42, "bad", {"number":1,"headRefName":"main"}]', stderr: '' };
            return { code: 1, stdout: '', stderr: '' };
        };
        for (const badLimit of [Number.NaN, -5, Number.POSITIVE_INFINITY, 0]) {
            const topo = collectBranchTopology(fakeRunner, { base: 'main', scope: 'local', limit: badLimit, pr: true });
            expect(topo.branches).toEqual([]);
            const graph = renderGitGraph(topo, { maxCommits: badLimit, hideContained: false });
            expect(graph).toContain('gitGraph');
        }
    });

    test('P11: decisionReliability resists prototype keys & NaN; reviewSeverityOutcome ignores fenced code blocks', async () => {
        const fakeDao = {
            decisionSummary: async () => [
                {
                    decisionId: 'toString',
                    maker: 'stub',
                    samples: 2,
                    accepted: 2,
                    fallbacks: {},
                    confidence: [Number.NaN, 0.9],
                    durationMs: [Number.NaN, 50],
                    firstSeen: '2026-06-01T00:00:00Z',
                    lastSeen: '2026-06-01T01:00:00Z',
                },
            ],
            decisionOutcomePairs: async () => [
                {
                    decisionId: 'toString',
                    maker: 'stub',
                    source: 'model' as const,
                    value: 'toString',
                    outcome: 'toString',
                },
            ],
        };
        const report = await decisionReliability(fakeDao as never, {
            outcomeMap: { other: { ok: ['pass'] } },
        });
        expect(report.groups).toHaveLength(1);
        expect(report.groups[0]?.p50DurationMs).toBe(50);
        expect(report.groups[0]?.p95DurationMs).toBe(50);
        expect(report.groups[0]?.medianConfidence).toBe(0.9);
        expect(Object.getOwnPropertyDescriptor(report.groups[0]?.outcomes ?? {}, 'toString')?.value).toBe(1);

        // reviewSeverityOutcome ignores fenced ### Review and recognizes backticked/bracketed severities
        const docWithFence = [
            '## Notes',
            '```markdown',
            '### Review',
            '| Sev | Note |',
            '| --- | --- |',
            '| P1 | fake inside fence |',
            '```',
            '### Review',
            '| Sev | Note |',
            '| --- | --- |',
            '| `[P2]` | real finding |',
        ].join('\n');
        expect(reviewSeverityOutcome(docWithFence)).toBe('p2');
    });

    test('P12: pr-review scanHygiene handles Markdown setext === and ++ lines, and normalizeFindings sorts chronologically', () => {
        // Markdown setext heading must not false-block
        const mdDiff = ['diff --git a/README.md b/README.md', '+++ b/README.md', '+Heading', '+======='].join('\n');
        expect(scanHygiene(mdDiff, ['README.md']).verdict).toBe('PASS');

        // Real conflict marker with opener MUST block
        const conflictDiff = [
            'diff --git a/a.ts b/a.ts',
            '+++ b/a.ts',
            '+<<<<<<< HEAD',
            '+=======',
            '+>>>>>>> main',
        ].join('\n');
        expect(scanHygiene(conflictDiff, ['a.ts']).verdict).toBe('BLOCK');

        // Added line starting with `++` carrying a secret must NOT be skipped as a `+++ ` header
        const secretDiff = ['diff --git a/a.ts b/a.ts', '+++ b/a.ts', '+++AKIA1234567890ABCDEF'].join('\n');
        expect(scanHygiene(secretDiff, ['a.ts']).verdict).toBe('BLOCK');

        // Chronological sort across mixed UTC offsets
        const findings = normalizeFindings(
            [],
            [
                {
                    user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' },
                    created_at: '2026-06-01T00:30:00-08:00', // 08:30Z (later)
                    commit_id: 'abc',
                    path: 'b.ts',
                    line: 2,
                    body: '[P2] later',
                },
                {
                    user: { login: 'chatgpt-codex-connector[bot]', type: 'Bot' },
                    created_at: '2026-06-01T05:00:00Z', // 05:00Z (earlier)
                    commit_id: 'abc',
                    path: 'a.ts',
                    line: 1,
                    body: '[P2] earlier',
                },
            ],
            [],
            '2026-06-01T00:00:00Z',
            'abc',
        );
        expect(findings.map((f) => f.path)).toEqual(['a.ts', 'b.ts']);
    });

    test('P13: quality-gate never yields 0ms timeout, rejects multi-star globs, and computes transitive dependents', () => {
        // Fractional timeout in (0, 1) must reject, never return { ok: true, ms: 0 }
        for (const raw of ['0', '0.5', '0.999', '-1', 'NaN', 'Infinity']) {
            const res = resolveGateTimeoutMs({ wbs: '0001', gateTimeoutMs: raw });
            expect(res.ok).toBe(false);
        }
        expect(resolveGateTimeoutMs({ wbs: '0001', gateTimeoutMs: '1' })).toEqual({ ok: true, ms: 1 });

        // Transitive closure of workspace dependents: a <- b <- c <- d
        const graph = workspaceGraphFrom([
            { dir: 'packages/a', name: '@x/a', dependencies: [] },
            { dir: 'packages/b', name: '@x/b', dependencies: ['@x/a'] },
            { dir: 'packages/c', name: '@x/c', dependencies: ['@x/b'] },
            { dir: 'apps/d', name: '@x/d', dependencies: ['@x/c'] },
        ]);
        const scope = lightScope(['packages/a/src/index.ts'], (p) => p === 'packages/a/package.json', graph);
        expect(scope.workspaces).toEqual(['apps/d', 'packages/a', 'packages/b', 'packages/c']);

        // Multi-star globs like `**/*` or `packages/*/*` are rejected as unsupported
        const tmp = `/tmp/spur-ws-glob-${Date.now()}`;
        const fs = require('node:fs') as typeof import('node:fs');
        fs.mkdirSync(tmp, { recursive: true });
        try {
            for (const badGlob of ['**/*', 'packages/*/*', '/*']) {
                fs.writeFileSync(`${tmp}/package.json`, JSON.stringify({ workspaces: [badGlob] }));
                const g = readWorkspaceGraph(tmp);
                expect(g.unsupported).toBeDefined();
            }
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });
});
