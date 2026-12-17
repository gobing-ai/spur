import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { arb, checkProperty } from '../../../../packages/domain/tests/property/pbt';
import { checkContextFreshness, recordToolUseEvent, scrubSecrets } from '../../lib/context-post-tool';
import { resolveActiveSession } from '../../lib/context-session-start';
import { recordSessionEnd } from '../../lib/context-session-stop';
import { classifyCommand, rmTargetsAllSafe } from '../../lib/destructive-policy';
import { couldBeTaskFile, isVerdictArtifactPath } from '../../lib/task-file-policy';

describe('Round 4 policy & hook invariants (property tests)', () => {
    test('P1: destructive-policy catches shell -c regardless of interleaved options or --', async () => {
        const shellArb = arb.oneOf('sh', 'bash', 'zsh', '/bin/sh', '/usr/bin/bash');
        const extraOptsArb = arb.oneOf('', '-e', '-x', '-u', '-e -x', '--', '-e --', '-o errexit', '-o noglob --');
        const destructiveArb = arb.oneOf(
            'rm -rf /',
            'rm -rf /etc/nginx',
            'git reset --hard',
            'git push --force origin main',
            'DROP TABLE users',
        );
        await checkProperty(
            'shell -c with arbitrary options always classifies destructive body',
            arb.record({ shell: shellArb, extraOpts: extraOptsArb, body: destructiveArb }),
            ({ shell, extraOpts, body }) => {
                const cmd = extraOpts ? `${shell} -c ${extraOpts} '${body}'` : `${shell} -c '${body}'`;
                expect(classifyCommand(cmd)).not.toBeNull();
                return undefined;
            },
            { seed: 4001, numRuns: 120 },
        );
    });

    test('P2: destructive-policy never treats env <unknown-flag> <shell> as a benign pipeline data consumer', async () => {
        const searchArb = arb.oneOf('rg', 'grep');
        const flagArb = arb.oneOf('-S', '--chdir=/tmp', '--split-string', '-v');
        const execArb = arb.oneOf('sh', 'bash', '/bin/sh', 'xargs rm');
        await checkProperty(
            'search piped into env <unknown-flag> <exec> is never exempt',
            arb.record({ search: searchArb, flag: flagArb, exec: execArb }),
            ({ search, flag, exec }) => {
                const cmd = `${search} 'rm -rf /' file.txt | env ${flag} ${exec}`;
                expect(classifyCommand(cmd)).not.toBeNull();
                return undefined;
            },
            { seed: 4002, numRuns: 60 },
        );
        // Bare `env` (prints env, never executes stdin) remains allowed.
        expect(classifyCommand("rg 'rm -rf /' . | env")).toBeNull();
    });

    test('P3: rmTargetsAllSafe respects -- option terminator so dash-prefixed unsafe targets never whitelist', async () => {
        const safeArb = arb.oneOf('node_modules', 'dist', '.cache', 'coverage', 'build');
        const unsafeDashArb = arb.oneOf('-important', '-rf-data', '--secret', '-etc');
        await checkProperty(
            'rm -rf <safe> -- <dash-target> is never safe',
            arb.record({ safe: safeArb, unsafe: unsafeDashArb }),
            ({ safe, unsafe }) => {
                expect(rmTargetsAllSafe(`-rf ${safe} -- ${unsafe}`)).toBe(false);
                expect(classifyCommand(`rm -rf ${safe} -- ${unsafe}`)).not.toBeNull();
                return undefined;
            },
            { seed: 4003, numRuns: 60 },
        );
    });

    test('P4: bundled git push force flags and ref-qualified git checkout/restore . never bypass', async () => {
        const bundledArb = arb.oneOf('-f', '-uf', '-fu', '-vf', '-qf', '-fuv', '-4f', '-6f');
        const refArb = arb.oneOf('HEAD', 'origin/main', 'HEAD~1', 'main', 'v1.0.0');
        await checkProperty(
            'bundled -f force push and ref-before--- discard always trigger warning',
            arb.record({ flags: bundledArb, ref: refArb }),
            ({ flags, ref }) => {
                expect(classifyCommand(`git push ${flags} origin main`)).not.toBeNull();
                expect(classifyCommand(`git checkout ${ref} -- .`)).not.toBeNull();
                expect(classifyCommand(`git restore --source=${ref} -- .`)).not.toBeNull();
                return undefined;
            },
            { seed: 4004, numRuns: 60 },
        );
        // Safe lease-guarded push remains allowed.
        expect(classifyCommand('git push --force-with-lease origin main')).toBeNull();
    });

    test('P5: task-file-policy is invariant under lexical normalization, slashes, and case', async () => {
        const wbsArb = arb.oneOf('0001', '0420', '1567', '9999');
        const dirArb = arb.oneOf('run', 'RUN', 'memory/evidence', 'MEMORY\\EVIDENCE');
        const prefixArb = arb.oneOf('', './', '/repo/', 'sub/../', 'a/b/../../', './/', 'foo/bar/../..\\');
        const extArb = arb.oneOf('json', 'JSON', 'Json');
        await checkProperty(
            'normalized verdict paths always match isVerdictArtifactPath',
            arb.record({ wbs: wbsArb, dir: dirArb, prefix: prefixArb, ext: extArb }),
            ({ wbs, dir, prefix, ext }) => {
                const candidate = `${prefix}.spur//./${dir}/${wbs}-verdict.${ext}`;
                expect(isVerdictArtifactPath(candidate)).toBe(true);
                return undefined;
            },
            { seed: 4005, numRuns: 120 },
        );

        const slugArb = arb.oneOf('fix-bug', 'Feature_Name', 'x');
        const mdExtArb = arb.oneOf('md', 'MD', 'Md');
        await checkProperty(
            'normalized task filenames always match couldBeTaskFile',
            arb.record({ wbs: wbsArb, slug: slugArb, prefix: prefixArb, ext: mdExtArb }),
            ({ wbs, slug, prefix, ext }) => {
                const candidate = `${prefix}docs/tasks3/./sub/../${wbs}_${slug}.${ext}`;
                expect(couldBeTaskFile(candidate)).toBe(true);
                return undefined;
            },
            { seed: 4006, numRuns: 80 },
        );
        expect(isVerdictArtifactPath('../outside/notes.json')).toBe(false);
        expect(couldBeTaskFile('../src/index.ts')).toBe(false);
    });

    test('P6: scrubSecrets redacts entire quoted secret values containing spaces', async () => {
        const keyArb = arb.oneOf('API_KEY', 'GITHUB_TOKEN', 'DB_PASSWORD', 'APP_SECRET', 'ACCESS_KEY');
        const quoteArb = arb.oneOf('"', "'");
        const wordsArb = arb.array(arb.oneOf('alpha', 'beta', 's3cr3t', 'tok99', 'val'), {
            minLength: 2,
            maxLength: 5,
        });
        await checkProperty(
            'quoted multi-word secret values never leak any inner word',
            arb.record({ key: keyArb, quote: quoteArb, words: wordsArb }),
            ({ key, quote, words }) => {
                const secret = words.join(' ');
                const input = `export ${key}=${quote}${secret}${quote} trailing=ok`;
                const scrubbed = scrubSecrets(input);
                expect(scrubbed).toContain(`${key}=***`);
                expect(scrubbed).toContain('trailing=ok');
                for (const word of words) {
                    expect(scrubbed).not.toContain(word);
                }
                return undefined;
            },
            { seed: 4007, numRuns: 100 },
        );
    });

    test('P7: context hooks fail open without throwing on non-object JSON sidecars or bad ledger rows', async () => {
        const badJsonArb = arb.oneOf('null', 'true', 'false', '42', '"hello"', '[]', '[1,2]', '{broken');
        const dir = mkdtempSync(join(tmpdir(), 'spur-pbt-hooks-'));
        try {
            await checkProperty(
                'checkContextFreshness, resolveActiveSession, recordToolUseEvent, recordSessionEnd never throw',
                badJsonArb,
                (raw) => {
                    const freshness = checkContextFreshness(raw, 'abc123');
                    expect(freshness.stale).toBe(true);

                    writeFileSync(join(dir, '.session.json'), raw);
                    expect(resolveActiveSession(dir, new Date())).toBeNull();
                    expect(
                        recordToolUseEvent(dir, { tool_name: 'Read', tool_input: { file_path: 'a.ts' } }),
                    ).toBeNull();

                    // Valid session with corrupt/non-numeric ledger lines must still compute finite totals
                    const owner = { host: 'claude' as const, sessionId: 'c1' };
                    writeFileSync(
                        join(dir, '.session.json'),
                        JSON.stringify({ session: 's-1', started: new Date().toISOString(), owner }),
                    );
                    writeFileSync(
                        join(dir, 'token-ledger.jsonl'),
                        `${raw}\n${JSON.stringify({ session: 's-1', type: 'read', tokens: 'not-a-number' })}\n${JSON.stringify({ session: 's-1', type: 'write', tokens: 12 })}\n`,
                    );
                    const stop = recordSessionEnd(dir, () => new Date(), owner);
                    const totals = stop?.totals as { reads: number; writes: number; tokens: number } | undefined;
                    expect(totals).toBeDefined();
                    expect(Number.isFinite(totals?.tokens)).toBe(true);
                    expect(totals?.tokens).toBe(12);
                    return undefined;
                },
                { seed: 4008, numRuns: 40 },
            );
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
