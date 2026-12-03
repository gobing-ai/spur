import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { readCommandModules } from './command-modules';

/**
 * Task 0697 AC4 — the advertise-and-ignore guard, as a runnable check rather than a
 * manual sweep.
 *
 * Every verb under `apps/cli/src/commands/` that registers `SHARED_OPTIONS.jsonEnvelope`
 * advertises `--json-envelope`. A verb that advertises the flag and never routes it to an
 * envelope emitter is the exact defect this task closed: the flag is documented in `--help`
 * and silently does nothing.
 *
 * A verb passes when its `.command()` block either reaches an envelope emitter in-module
 * (`toEnvelopeJson` / `toEnvelopeError` / `writeJsonError`) or hands the decision down to a
 * `packages/app` service (`jsonEnvelope` appears in the delegated call). Anything else must
 * be named in KEPT_RAW with a reason, mirrored in `docs/04_DESIGN.md` §4.1.
 */

const COMMANDS_DIR = join(import.meta.dir, '..', 'src', 'commands');

/** Verbs that advertise the flag but deliberately do not envelope. Keep in sync with docs/04_DESIGN.md §4.1. */
const KEPT_RAW: Record<string, string> = {
    // `task verdict` writes the .spur/run verdict artifact consumed by pipeline code,
    // not CLI stdout — enveloping it would break every artifact reader (ADR-091, task 0693).
    'task verdict': 'writes the .spur/run verdict artifact, not CLI stdout',
};

interface VerbBlock {
    noun: string;
    verb: string;
    line: number;
    body: string;
    /** Whole module text — handlers routinely delegate to a module-level helper. */
    module: string;
}

function collectVerbBlocks(): VerbBlock[] {
    const blocks: VerbBlock[] = [];
    for (const { noun, src: module } of readCommandModules(COMMANDS_DIR)) {
        const lines = module.split('\n');
        let current: VerbBlock | undefined;
        for (const [index, line] of lines.entries()) {
            const match = line.match(/\.command\(\s*'([^']+)'/);
            if (match) {
                if (current) blocks.push(current);
                current = { noun, verb: match[1] as string, line: index + 1, body: '', module };
                continue;
            }
            if (current) current.body += `${line}\n`;
        }
        if (current) blocks.push(current);
    }
    return blocks;
}

const EMITTER = /toEnvelopeJson|toEnvelopeError|writeJsonError/;

/** Body of a module-level `function name(...)` declaration, brace-matched. */
function functionBody(module: string, name: string): string | undefined {
    const start = module.search(new RegExp(`^(?:export )?(?:async )?function ${name}\\b`, 'm'));
    if (start < 0) return undefined;
    const open = module.indexOf('{', start);
    if (open < 0) return undefined;
    let depth = 0;
    for (let i = open; i < module.length; i++) {
        if (module[i] === '{') depth++;
        else if (module[i] === '}' && --depth === 0) return module.slice(open, i + 1);
    }
    return undefined;
}

/**
 * A verb honors the flag when it envelopes in its own block, threads the decision to a
 * `packages/app` service, or calls a module-level helper that does either. One level of
 * indirection is enough: every command module delegates at most one hop before emitting.
 */
function honorsFlag(block: VerbBlock): boolean {
    const routes = (text: string): boolean =>
        EMITTER.test(text) || text.replace(/SHARED_OPTIONS\.jsonEnvelope/g, '').includes('jsonEnvelope');
    if (routes(block.body)) return true;
    const called = new Set(Array.from(block.body.matchAll(/\b([a-z][A-Za-z0-9_]*)\s*\(/g), (m) => m[1] as string));
    for (const name of called) {
        const body = functionBody(block.module, name);
        if (body === undefined) continue;
        if (routes(body)) return true;
        // `commanderOptionsToFlags(options)` copies EVERY commander option into the
        // flags record (kebab-cased: `jsonEnvelope` → `json-envelope`, agent.ts:223),
        // so a handler that builds its flags that way and hands them to a service has
        // wired the decision even with no literal `jsonEnvelope` token. Narrow by
        // design — one named forwarder, not a blanket exemption; the service side is
        // pinned by packages/app/tests/services/json-envelope-adoption.test.ts.
        if (/commanderOptionsToFlags/.test(block.body) && /\bsvc\.|Service\b/.test(body)) return true;
    }
    return false;
}

describe('AC4 — no CLI verb advertises --json-envelope and ignores it', () => {
    const advertising = collectVerbBlocks().filter((b) => b.body.includes('SHARED_OPTIONS.jsonEnvelope'));

    test('the scan finds the flag-registering verbs at all (guards a silently-empty sweep)', () => {
        expect(advertising.length).toBeGreaterThan(30);
    });

    test('every flag-registering verb either envelopes or is an explicit kept-raw entry', () => {
        const offenders = advertising
            .filter((b) => !honorsFlag(b))
            .filter((b) => KEPT_RAW[`${b.noun} ${b.verb}`] === undefined)
            .map((b) => `${b.noun} ${b.verb} (apps/cli/src/commands/${b.noun}[.ts or /]: block line ${b.line})`);
        expect(offenders).toEqual([]);
    });

    test('every kept-raw entry still exists and still advertises the flag', () => {
        const advertised = new Set(advertising.map((b) => `${b.noun} ${b.verb}`));
        for (const name of Object.keys(KEPT_RAW)) expect(advertised.has(name)).toBe(true);
    });

    test('the four verbs task 0697 closed now thread the flag to their service', () => {
        for (const name of ['agent list', 'agent doctor', 'rule run', 'rule validate']) {
            const [noun, verb] = name.split(' ');
            const block = advertising.find((b) => b.noun === noun && b.verb === verb);
            expect(block).toBeDefined();
            expect(honorsFlag(block as VerbBlock)).toBe(true);
        }
    });
});

/**
 * Task 0699 R1 — every flag-declaring verb's failure paths are enveloped.
 *
 * R1's property is behavioral: no verb declaring `--json-envelope` may exit non-zero while
 * writing a bare stderr line and no JSON. `tests/output-envelope.test.ts` drives a sample of
 * them end-to-end; this is the static census over **all 67**, so the guarantee is a property of
 * the source rather than of whichever verbs someone remembered to probe.
 *
 * A `context.output.error(...)` site is a *failure* site when a non-zero exit follows it
 * (`setExitCode(n>0)`, `return n>0`, `process.exit(n>0)`). A failure site is **enveloped** when
 * the JSON path cannot reach it — it is the `else` of a branch that emitted JSON, or it sits
 * after an `if (options.json …) { … return; }` guard. Everything else must call `writeJsonError`,
 * which picks the envelope or the bare stderr line from the same `options`.
 */
describe('0699 R1 — no flag-declaring verb exits non-zero without JSON', () => {
    interface Site {
        noun: string;
        verb: string;
        line: number;
    }

    /** Index of `{` matching the `}` that ends at `lines[closeIdx]`, or -1. */
    function matchingOpen(lines: string[], closeIdx: number): number {
        let depth = 0;
        for (let i = closeIdx; i >= 0; i--) {
            for (const ch of [...(lines[i] as string)].reverse()) {
                if (ch === '}') depth++;
                else if (ch === '{' && --depth === 0) return i;
            }
        }
        return -1;
    }

    /** True when the JSON path provably cannot reach this stderr line. */
    function jsonPathCannotReach(lines: string[], errIdx: number): boolean {
        const prev = (lines[errIdx - 1] ?? '').trim();
        // `} else {` — the `if` half emitted the JSON.
        if (/^\}\s*else\s*\{$/.test(prev)) return true;
        // `}` closing an `if (options.json …) { … return; }` guard.
        if (prev === '}') {
            const open = matchingOpen(lines, errIdx - 1);
            if (open >= 0) {
                const head = lines[open] as string;
                const block = lines.slice(open, errIdx - 1).join('\n');
                if (/if\s*\(\s*(?:options|flags)\.json\b/.test(head) && /\breturn\b/.test(block)) return true;
            }
        }
        return false;
    }

    function unenvelopedFailureSites(): Site[] {
        const sites: Site[] = [];
        for (const { noun, src } of readCommandModules(COMMANDS_DIR)) {
            const lines = src.split('\n');

            const blocks: Array<{ verb: string; start: number; end: number }> = [];
            let verb: string | undefined;
            let start = 0;
            for (const [i, line] of lines.entries()) {
                const m = line.match(/\.command\(\s*'([^']+)'/);
                if (!m) continue;
                if (verb !== undefined) blocks.push({ verb, start, end: i });
                verb = m[1] as string;
                start = i + 1;
            }
            if (verb !== undefined) blocks.push({ verb, start, end: lines.length });
            // Bound each registration span at the first column-0 `}` after it starts —
            // registrations live inside the module's register* function, so that brace
            // closes the span. Without this, the LAST advertising block's to-EOF span
            // swallows the whole file tail: unrelated helpers count as "called by an
            // advertising block" and their failure sites get attributed to the wrong verb.
            for (const block of blocks) {
                const close = lines.findIndex((l, idx) => idx > block.start && l === '}');
                if (close > block.start) block.end = Math.min(block.end, close);
            }
            const advertising = blocks.filter((b) =>
                lines.slice(b.start, b.end).join('\n').includes('SHARED_OPTIONS.jsonEnvelope'),
            );
            if (advertising.length === 0) continue;

            // Module-level helpers an advertising block calls are in scope too — the agent
            // and team verbs do their argument validation one hop down.
            const fns: Array<{ name: string; start: number; end: number }> = [];
            for (const [i, line] of lines.entries()) {
                const m = line.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)/);
                if (m) fns.push({ name: m[1] as string, start: i + 1, end: lines.length });
            }
            for (let k = 0; k < fns.length - 1; k++)
                (fns[k] as { end: number }).end = (fns[k + 1] as { start: number }).start - 1;
            const calledNames = new Set(
                advertising.flatMap((b) =>
                    Array.from(
                        lines
                            .slice(b.start, b.end)
                            .join('\n')
                            .matchAll(/\b([a-z][A-Za-z0-9_]*)\s*\(/g),
                        (m) => m[1] as string,
                    ),
                ),
            );
            const helpers = fns.filter((fn) => calledNames.has(fn.name));

            for (const [i, line] of lines.entries()) {
                if (!line.includes('context.output.error(')) continue;
                const ln = i + 1;
                // Attribution: a helper an ADVERTISING block calls is in scope (its verb
                // declared the flag); otherwise a site only counts when it lexically sits
                // inside the verb's own registration block. Without this guard, the LAST
                // advertising block's to-EOF span swallows unrelated helpers' failure sites.
                const helper = helpers.find((fn) => ln >= fn.start && ln <= fn.end);
                let verb: string | undefined;
                if (helper !== undefined) {
                    verb = `${helper.name}()`;
                } else {
                    const block = advertising.find((b) => ln > b.start && ln <= b.end);
                    if (block === undefined) continue;
                    const enclosing = fns.find((fn) => ln >= fn.start && ln <= fn.end);
                    if (enclosing !== undefined) continue; // belongs to another verb's helper
                    verb = block.verb;
                }
                let end = i;
                let depth = 0;
                let started = false;
                for (; end < lines.length; end++) {
                    for (const ch of lines[end] as string) {
                        if (ch === '(') {
                            depth++;
                            started = true;
                        } else if (ch === ')') depth--;
                    }
                    if (started && depth <= 0) break;
                }
                const trailer = lines.slice(end + 1, end + 7).join('\n');
                const exitsNonZero =
                    /setExitCode\(\s*[1-9]/.test(trailer) ||
                    /setExitCode\(\s*[1-9]/.test(lines[end] as string) ||
                    /^\s*return\s+[1-9]\d*\s*;/m.test(trailer) ||
                    /process\.exit\(\s*[1-9]/.test(trailer);
                if (!exitsNonZero) continue; // a warning beside a successful run, not a failure path
                if (jsonPathCannotReach(lines, i)) continue;
                sites.push({ noun, verb, line: ln });
            }
        }
        return sites;
    }

    const ENVELOPE_VERBS = new Set([
        'agent doctor',
        'agent doctor-hosts',
        'agent join',
        'agent leave',
        'agent list',
        'agent report',
        'agent run',
        'agent start',
        'agent status',
        'agent stop',
        'agent usage',
        'agent wait',
        'builder build-binaries',
        'builder bump-ver',
        'builder bundle-config',
        'builder bundle-plugins',
        'builder bundle-web',
        'builder check-deps',
        'builder drop-tags',
        'builder emit-board-types',
        'builder emit-migration-sql',
        'builder verify-pack',
        'decision list',
        'decision outcome',
        'decision run',
        'decision show',
        'decision status',
        'feature advance',
        'feature check',
        'feature create',
        'feature list',
        'feature move',
        'feature refresh',
        'feature show',
        'feature sync',
        'feature update',
        'history analyze',
        'history daily',
        'history import',
        'history report',
        'history reset',
        'message inbox',
        'message read',
        'message reply',
        'message send',
        'message show',
        'message watch',
        'projects add',
        'projects clean',
        'projects list',
        'projects remove',
        'projects signals',
        'projects start',
        'projects stop',
        'rule certify-coverage',
        'rule check-coverage-cert',
        'rule check-shims',
        'rule list',
        'rule run',
        'rule trace',
        'rule validate',
        'self init',
        'self install',
        'self maintain',
        'self migrate',
        'self search',
        'self serve',
        'self status',
        'self uninstall',
        'task batch-create',
        'task check',
        'task create',
        'task deps',
        'task list',
        'task migrate',
        'task path',
        'task record',
        'task refresh',
        'task refresh-roster',
        'task resolve',
        'task run-link',
        'task scaffold-tests',
        'task sections',
        'task show',
        'task update',
        'task verdict',
        'task verifyall-aggregate',
        'workflow cancel',
        'workflow clean',
        'workflow continue',
        'workflow eval',
        'workflow list',
        'workflow memory',
        'workflow progress',
        'workflow promote-check',
        'workflow promote-evaluate',
        'workflow promote-resolve',
        'workflow proposal-ingest',
        'workflow proposals',
        'workflow run',
        'workflow trace',
        'workflow trial-record',
        'workflow validate',
    ]);

    function checkFrozenEnvelopeVerbs(verbs: readonly { noun: string; verb: string }[]): void {
        const declared = new Set(verbs.map((b) => `${b.noun} ${b.verb}`));
        expect(declared.size).toBe(verbs.length);
        const unexpected = verbs.filter((b) => !ENVELOPE_VERBS.has(`${b.noun} ${b.verb}`));
        if (unexpected.length > 0) {
            const list = unexpected.map((b) => `${b.noun} ${b.verb}`).join(', ');
            throw new Error(
                `New verb(s) declare SHARED_OPTIONS.jsonEnvelope after the ADR-091 amendment closed the window: ${list}`,
            );
        }
        const stale = [...ENVELOPE_VERBS].filter((key) => !declared.has(key));
        if (stale.length > 0) {
            throw new Error(`Stale ENVELOPE_VERBS entry/entries with no declaring verb: ${stale.join(', ')}`);
        }
    }

    test('the census reaches every flag-declaring verb, not a sample, and freezes ENVELOPE_VERBS (F951 / ADR-091 amendment)', () => {
        const advertising = collectVerbBlocks().filter((b) => b.body.includes('SHARED_OPTIONS.jsonEnvelope'));
        checkFrozenEnvelopeVerbs(advertising);
    });

    test('F951 AC3: rejects a new verb declaring --json-envelope with noun, verb, and ADR-091 amendment pointer, and rejects stale entries', () => {
        const baseline = [...ENVELOPE_VERBS].map((key) => {
            const [noun = '', verb = ''] = key.split(' ');
            return { noun, verb };
        });
        expect(() => checkFrozenEnvelopeVerbs([...baseline, { noun: 'task', verb: 'example-new' }])).toThrow(
            /task example-new.*ADR-091 amendment|ADR-091 amendment.*task example-new/,
        );
        expect(() => checkFrozenEnvelopeVerbs(baseline.slice(1))).toThrow(/Stale ENVELOPE_VERBS/);
    });

    test('no failure path under a flag-declaring verb writes bare stderr instead of JSON', () => {
        const offenders = unenvelopedFailureSites().map(
            (s) => `${s.noun} ${s.verb} — apps/cli/src/commands/${s.noun}[.ts or /]: block line ${s.line}`,
        );
        expect(offenders).toEqual([]);
    });
});
