/**
 * `spur history anatomy-<op>` — argv glue for the history-anatomy report cache (feature I8,
 * HA-S1 0659 / ADR-079): eight ops, argv/stdout/exit pinned to the retired
 * `plugins/sp/scripts/history-anatomy-cache.ts` (script-absorption PR-6 golden). The cache core is
 * `./history-anatomy.ts`; this module only parses argv and does the op's file IO.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { NodeSyncProcessExecutor } from '@gobing-ai/ts-runtime';
import * as core from './history-anatomy';

const VALID_COMMANDS = 'digest, check, paths, assert-clean, probe, stamp, refresh, publish';
const PROBE_USAGE =
    'spur history anatomy-probe --artifact <a.json> --target <report.md> [--baseline <b.json>] [--mode daily|ad-hoc] ' +
    '[--date <YYYY-MM-DD>] [--recompute true] [--out <prov.json>] [--skill-dir <d>] [--contract <f>] [--workflow <f>] [--helper <f>]';

/** `--key value` / `--flag` → record. Bare flags become `"true"` so `--recompute` needs no value. */
function parseFlags(args: string[]): Record<string, string | undefined> {
    const out: Record<string, string | undefined> = {};
    for (let i = 0; i < args.length; i++) {
        const a = args[i] ?? '';
        if (!a.startsWith('--')) continue;
        const key = a.slice(2);
        const next = args[i + 1];
        if (next === undefined || next.startsWith('--')) {
            out[key] = 'true';
        } else {
            out[key] = next;
            i++;
        }
    }
    return out;
}

/** Read a JSON file if the flag names one; a missing file or malformed JSON reads as absent. */
function readJsonOptional(path: string | undefined): unknown {
    if (path === undefined || path === '') return undefined;
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch {
        return undefined;
    }
}

/**
 * Task 1757: the report's own cited current/baseline artifact paths, used when the check flags do
 * not name them. First match per kind only — the report identity cites one run-scoped pair.
 */
function citedArtifactPaths(markdown: string): string[] {
    const out: string[] = [];
    for (const kind of ['current', 'baseline'] as const) {
        const match = new RegExp(`((?:[A-Za-z0-9._/-]*/)?[A-Za-z0-9._-]+-history-anatomy-${kind}\\.json)`).exec(
            markdown,
        );
        const path = match?.[1];
        if (path !== undefined && !out.includes(path)) out.push(path);
    }
    return out;
}

/** Host facts the CLI adapter supplies; every field has a test-friendly default. */
export interface HistoryAnatomyCliDeps {
    /**
     * The logic identity `paths` records as `HA_HELPER` (the running spur entry). Its digest
     * feeds the cache's `logic-changed:helper` row, as the retired script's own path did.
     */
    helper?: string;
    /** Project root for the source-repo skill lookup (default: process cwd). */
    cwd?: string;
    /** Home directory for the installed skill lookup (default: `os.homedir()`). */
    home?: string;
}

/**
 * The history-anatomy skill directory `paths` records as `HA_SKILL` when neither `--skill-dir`
 * nor a legacy `--helper` names it: the source repo's `plugins/sp/skills/history-anatomy`, then
 * the superskill-installed `sp-history-anatomy` under `~/.agents/skills` or `~/.claude/skills`.
 * Falls back to the source-repo path so a missing skill digests to `not available`, never throws.
 */
export function resolveSkillDir(deps: HistoryAnatomyCliDeps = {}): string {
    const cwd = deps.cwd ?? process.cwd();
    const home = deps.home ?? homedir();
    const candidates = [
        join(cwd, 'plugins', 'sp', 'skills', 'history-anatomy'),
        join(home, '.agents', 'skills', 'sp-history-anatomy'),
        join(home, '.claude', 'skills', 'sp-history-anatomy'),
    ];
    return candidates.find((dir) => existsSync(dir)) ?? (candidates[0] as string);
}

/** `git status --porcelain` through the sync process seam (an unspawnable git reads as clean). */
function gitStatus(cwd: string | undefined): string {
    return new NodeSyncProcessExecutor().runSync({
        command: 'git',
        args: ['status', '--porcelain'],
        ...(cwd !== undefined ? { cwd } : {}),
    }).stdout;
}

/**
 * Run the CLI with captured stdout/stderr (data, not process side-effects) so unit tests invoke
 * it in-process without leaking into the test runner's own output.
 */
export function runCacheCli(argv: string[], deps: HistoryAnatomyCliDeps = {}): core.CacheCliResult {
    const [cmd, a, b] = argv;
    switch (cmd) {
        case 'digest': {
            if (a === undefined) {
                // Task 1602 retired the `spur history anatomy-digest` verb; this retained adapter
                // stays the single digest seam for package callers.
                return { exitCode: 1, stdout: '', stderr: "usage: runCacheCli(['digest', '<artifact.json>'])\n" };
            }
            let artifact: unknown;
            try {
                artifact = JSON.parse(readFileSync(a, 'utf8'));
            } catch {
                return { exitCode: 1, stdout: '', stderr: `could not parse artifact at ${a}\n` };
            }
            const digest = core.semanticArtifactDigest(artifact);
            return { exitCode: 0, stdout: `${digest}\n`, stderr: '' };
        }
        case 'check': {
            if (a === undefined) {
                return {
                    exitCode: 1,
                    stdout: '',
                    stderr: 'usage: spur history anatomy-check <report.md> [--artifact <current.json>] [--baseline <baseline.json>] [--proposals <path>] [--sim-memory <path>]\n',
                };
            }
            // 1620 R3: the optional sidecar/SIM evidence scopes the empty-sidecar guard; an absent,
            // malformed or non-array file reads as no evidence (never a blocking finding).
            // 1757: explicit artifact flags win; otherwise the report's own cited artifact paths
            // resolve against the project root so the default check still audits artifact fidelity.
            const f = parseFlags(argv.slice(1));
            const reportText = readFileSync(a, 'utf8');
            const cwd = deps.cwd ?? process.cwd();
            const explicit = [readJsonOptional(f.artifact), readJsonOptional(f.baseline)].filter(
                (value) => value !== undefined,
            );
            const cited =
                explicit.length > 0
                    ? []
                    : citedArtifactPaths(reportText)
                          .map((path) => readJsonOptional(isAbsolute(path) ? path : join(cwd, path)))
                          .filter((value) => value !== undefined);
            const artifacts = [...explicit, ...cited];
            const result = core.checkReportStructure(reportText, {
                proposals: readJsonOptional(f.proposals),
                simMemory: readJsonOptional(f['sim-memory']) as core.SimMemorySnapshot | undefined,
                repoRoot: cwd,
                ...(artifacts.length > 0 ? { artifacts } : {}),
            });
            const stdout = `${result.ok ? 'PASS' : 'FAIL'}\n${result.problems.map((p) => `- ${p}\n`).join('')}`;
            return { exitCode: result.ok ? 0 : 1, stdout, stderr: '' };
        }
        case 'publish': {
            if (a === undefined || b === undefined) {
                return {
                    exitCode: 1,
                    stdout: '',
                    stderr: 'usage: spur history anatomy-publish <candidate.md> <target.md>\n',
                };
            }
            core.publishAtomically(a, b);
            return { exitCode: 0, stdout: '', stderr: '' };
        }
        case 'assert-clean': {
            // 0676 R3: fingerprint diff around a model stage. `--baseline` holds the
            // pre-stage `git status --porcelain`; every path present now but absent there
            // must be one of the stage's declared outputs, else exit 1 naming each.
            const f = parseFlags(argv.slice(1));
            if (f.baseline === undefined) {
                return {
                    exitCode: 1,
                    stdout: '',
                    stderr: 'usage: spur history anatomy-assert-clean --baseline <porcelain.txt> [--expect <path>]...\n',
                };
            }
            const expects = new Set<string>();
            const rest = argv.slice(1);
            for (let i = 0; i < rest.length; i++) {
                const arg = rest[i] as string;
                // Both spellings: the workflow passes `--expect <path>`, parseFlags keeps only one value.
                if (arg.startsWith('--expect=')) expects.add(arg.slice('--expect='.length));
                else if (arg === '--expect' && rest[i + 1] !== undefined) expects.add(rest[++i] as string);
            }
            let now: string;
            try {
                now = gitStatus(f.cwd);
            } catch {
                return { exitCode: 0, stdout: '', stderr: 'assert-clean: git unavailable; skipped\n' };
            }
            const undeclared = core.diffPorcelain(readFileSync(f.baseline, 'utf8'), now, expects);
            if (undeclared.length > 0) {
                return {
                    exitCode: 1,
                    stdout: '',
                    stderr: undeclared.map((p) => `undeclared write: ${p}\n`).join(''),
                };
            }
            return { exitCode: 0, stdout: 'clean\n', stderr: '' };
        }
        case 'paths': {
            const f = parseFlags(argv.slice(1));
            if (f.out === undefined) {
                return {
                    exitCode: 1,
                    stdout: '',
                    stderr: 'usage: spur history anatomy-paths --out <env> [--skill-dir <d>] [--helper <p>] [--report-dir <d>] [--date <d>] [--output <p>] [--mode <m>] [--since <s>] [--until <u>] [--focus <text>] [--recompute true|false] [--run-id <id>]\n',
                };
            }
            const v = core.validateSelector({
                mode: f.mode,
                date: f.date,
                since: f.since,
                until: f.until,
                focus: f.focus,
                recompute: f.recompute,
                output: f.output,
            });
            if (!v.ok) return { exitCode: 1, stdout: '', stderr: `${v.errors.join('\n')}\n` };
            const env = core.resolvePaths({
                helper: f.helper ?? deps.helper ?? '',
                skillDir: f['skill-dir'] ?? (f.helper === undefined ? resolveSkillDir(deps) : undefined),
                reportDir: f['report-dir'] ?? 'docs/report',
                date: f.date,
                output: f.output,
                mode: v.mode,
                since: f.since,
                until: f.until,
            });
            writeFileSync(f.out, env);
            // 0920: run-scoped selector observation artifact — written only after successful
            // validation; historical selector files have incompatible shapes and are not consumed.
            if (f['run-id'] !== undefined && f['run-id'] !== '') {
                mkdirSync('.spur/run', { recursive: true });
                const envVars = Object.fromEntries(
                    env
                        .trim()
                        .split('\n')
                        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
                );
                const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
                writeFileSync(
                    `.spur/run/${f['run-id']}-selector.json`,
                    `${JSON.stringify(
                        {
                            mode: v.mode,
                            date: envVars.HA_DATE ?? null,
                            focus: v.focus,
                            since: envVars.HA_SINCE ?? null,
                            until: envVars.HA_UNTIL ?? null,
                            timezone: tz,
                        },
                        null,
                        2,
                    )}\n`,
                );
            }
            return { exitCode: 0, stdout: '', stderr: '' };
        }
        case 'probe': {
            const f = parseFlags(argv.slice(1));
            if (f.artifact === undefined || f.target === undefined) {
                return { exitCode: 1, stdout: '', stderr: `usage: ${PROBE_USAGE}\n` };
            }
            let result: ReturnType<typeof core.probe>;
            try {
                result = core.probe({
                    artifact: f.artifact,
                    target: f.target,
                    baseline: f.baseline,
                    mode: f.mode === 'ad-hoc' ? 'ad-hoc' : 'daily',
                    date: f.date,
                    recompute: f.recompute === 'true',
                    executor: f.executor,
                    model: f.model,
                    skillDir: f['skill-dir'],
                    contractFile: f.contract,
                    workflowFile: f.workflow,
                    helperFile: f.helper,
                    contractVersion: f['contract-version'],
                    runId: f['run-id'],
                    spurVersion: f['spur-version'],
                });
            } catch {
                return { exitCode: 1, stdout: '', stderr: `could not read artifact at ${f.artifact}\n` };
            }
            if (f.out !== undefined) writeFileSync(f.out, `${JSON.stringify(result.current, null, 2)}\n`);
            const reasons = result.decision.reasons.map((r) => `- ${r}\n`).join('');
            return { exitCode: 0, stdout: `${result.decision.disposition}\n${reasons}`, stderr: '' };
        }
        case 'stamp': {
            const f = parseFlags(argv.slice(1));
            if (f.candidate === undefined || f.provenance === undefined || f.out === undefined) {
                return {
                    exitCode: 1,
                    stdout: '',
                    stderr: 'usage: spur history anatomy-stamp --candidate <c.md> --provenance <p.json> --out <o.md> [--validation <v.txt> --trace <t.json>]\n',
                };
            }
            try {
                let p = JSON.parse(readFileSync(f.provenance, 'utf8')) as core.CacheProvenance;
                // 1326 R5/R6: the workflow supplies both receipts; the two flags are optional so the
                // probe/stamp unit surface keeps its pre-1326 behavior.
                if (f.validation !== undefined && f.trace !== undefined) {
                    p = core.applyFinalProvenance(p, { validationPath: f.validation, tracePath: f.trace });
                }
                writeFileSync(f.out, `${core.stampReport(readFileSync(f.candidate, 'utf8'), p)}\n`);
            } catch (err) {
                return { exitCode: 1, stdout: '', stderr: `stamp: ${(err as Error).message}\n` };
            }
            return { exitCode: 0, stdout: '', stderr: '' };
        }
        case 'refresh': {
            const f = parseFlags(argv.slice(1));
            if (f.report === undefined || f.out === undefined) {
                return {
                    exitCode: 1,
                    stdout: '',
                    stderr: 'usage: spur history anatomy-refresh --report <published.md> --out <o.md> [--disposition hit]\n',
                };
            }
            try {
                const disposition = (f.disposition ?? 'hit') as core.CacheDisposition;
                const refreshed = core.refreshReport(
                    readFileSync(f.report, 'utf8'),
                    f['validated-at'] ?? new Date().toISOString(),
                    disposition,
                );
                writeFileSync(f.out, refreshed.endsWith('\n') ? refreshed : `${refreshed}\n`);
            } catch {
                return { exitCode: 1, stdout: '', stderr: `refresh: could not read report at ${f.report}\n` };
            }
            return { exitCode: 0, stdout: '', stderr: '' };
        }
        default:
            return { exitCode: 1, stdout: '', stderr: `valid commands: ${VALID_COMMANDS}\n` };
    }
}
