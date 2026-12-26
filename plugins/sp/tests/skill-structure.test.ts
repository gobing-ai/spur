/**
 * sp plugin structural invariants (task 0161, ADR-028).
 *
 * The functional skill split decomposed the spur-dev umbrella into a thin orchestration spine plus
 * deep competency skills (sys-architecture, code-implementation, code-testing, code-verification,
 * spec-decomposition) and a single CLI facade (spur-cli). These assertions lock the invariants the
 * split depends on, so a future edit that violates one fails the gate instead of silently rotting:
 *
 *   R13  — cross-cutting.md is single-SSOT: exactly one physical copy across the plugin.
 *   R16a — disjoint trigger surfaces: the spine and the competency skills do not share a routing
 *          keyword that would make skill selection ambiguous.
 *   R16b — every cross-skill `sp:<skill>` reference names a skill that actually exists.
 *   R16c — relative markdown links resolve to a real file and (when anchored) a heading; the
 *          root AGENTS.md doc-map rows resolve to existing docs/*.md (task 0514 R2).
 *   R16d — no retired skill/agent name is referenced anywhere in the plugin.
 *   R20  — the plugin is self-contained: no shipped file references `vendors/` or the external rd3
 *          plugin path. Research-time evidence is never a runtime/documentation dependency.
 *   R23  — repository ignore rules do not hide plugin skill entrypoints.
 *   R43  — README index tables list every shipped command/skill/agent exactly once (task 0514 R1).
 *   R3   — no exact duplicate structured catalog across shipped surfaces (task 0514 R3 / ADR-054).
 *   R1   — gate guidance names the stack-neutral `spur self exec check|lint|check-feature|autofix`
 *          action; the surviving `bun run` literals are named, justified spur-new-specific
 *          files (task 1227).
 */

import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const PLUGIN_ROOT = join(import.meta.dir, '..');
const REPO_ROOT = join(PLUGIN_ROOT, '..', '..');
const SKILLS_DIR = join(PLUGIN_ROOT, 'skills');
const AGENTS_DIR = join(PLUGIN_ROOT, 'agents');
const WORKFLOWS_DIR = join(REPO_ROOT, 'config', 'workflows');

/** Recursively collect every file under `dir` matching `pred`. */
function walk(dir: string, pred: (p: string) => boolean): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...walk(full, pred));
        } else if (pred(full)) {
            out.push(full);
        }
    }
    return out;
}

const allMarkdown = walk(PLUGIN_ROOT, (p) => p.endsWith('.md'));
const skillDirs = readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name);

/** GitHub-style heading slug — matches validate-commands.ts anchor resolution (ADR-031/038). */
function slugifyHeading(heading: string): string {
    return heading
        .toLowerCase()
        .replace(/[^\p{Letter}\p{Number} -]/gu, '')
        .replaceAll(' ', '-');
}

/**
 * Valid in-file anchors: GitHub-style heading slugs plus explicit `**Anchor:** `#id`` directives
 * (the flag-glossary.md convention that lets a shared-flag entry expose a stable `#flag-<name>`
 * anchor independent of its heading text; honored by validate-commands.ts).
 */
const anchorCache = new Map<string, Set<string>>();
function anchorSet(file: string): Set<string> {
    let anchors = anchorCache.get(file);
    if (anchors === undefined) {
        const content = readFileSync(file, 'utf8');
        anchors = new Set<string>();
        for (const line of content.split('\n')) {
            if (/^#{1,6}\s+/.test(line)) anchors.add(slugifyHeading(line.replace(/^#+\s*/, '').trim()));
        }
        for (const match of content.matchAll(/^\*\*Anchor:\*\*\s*`#([^`]+)`/gm)) {
            const anchor = match[1];
            if (anchor !== undefined) anchors.add(anchor);
        }
        anchorCache.set(file, anchors);
    }
    return anchors;
}

/**
 * The `description` an agent sees, via a real YAML parse: a regex over the raw frontmatter reads
 * block scalars (`description: >`) as one or two characters and silently unbudgets them.
 */
function frontmatterOf(file: string): Record<string, unknown> {
    const raw = readFileSync(file, 'utf8').split(/^---\s*$/m)[1] ?? '';
    return (Bun.YAML.parse(raw) as Record<string, unknown> | null) ?? {};
}

describe('sp plugin structure — functional split invariants (task 0161 / ADR-028)', () => {
    test('R13 — cross-cutting.md exists exactly once across the plugin', () => {
        const copies = allMarkdown.filter((p) => p.endsWith('cross-cutting.md'));
        expect(copies.map((p) => relative(PLUGIN_ROOT, p))).toEqual(['skills/spur-dev/references/cross-cutting.md']);
    });

    test('R16a — spine and competency skills have disjoint trigger surfaces', () => {
        // The work-unit keywords each competency owns; the spine must NOT trigger on these
        // (it dispatches the competency instead). This is the routing-ambiguity guard.
        const spineRaw = readFileSync(join(SKILLS_DIR, 'spur-dev', 'SKILL.md'), 'utf8');
        const spineDesc = (spineRaw.split('---')[1] ?? '').toLowerCase(); // frontmatter block
        // Phrases that belong to a competency's trigger, not the spine's.
        const competencyOnlyTriggers = [
            'decompose this',
            'create tasks from this',
            'write code',
            'measure coverage',
            "what's the right approach",
        ];
        for (const phrase of competencyOnlyTriggers) {
            expect(
                spineDesc.includes(phrase),
                `spine description must not trigger on competency phrase "${phrase}"`,
            ).toBe(false);
        }
    });

    test("R16b — references to this plugin's own skills name an existing skill", () => {
        // We only assert integrity of references to THIS plugin's skills/agents/commands — a
        // dangling `sp:<our-skill>` is the mis-route this guards. Cross-plugin names (e.g.
        // sp:product-management, sp:super-pm from the rd3 plugin) and slash-command names
        // (sp:dev-*, sp:rule-*, sp:workflow-*, sp:brainstorm-*, sp:prd-*) are out of scope here.
        const ownSkills = new Set(skillDirs);
        const ownAgents = new Set(
            readdirSync(AGENTS_DIR)
                .filter((f: string) => f.endsWith('.md'))
                .map((f: string) => f.replace(/\.md$/, '')),
        );
        const commandPrefixes = /^(dev|rule|workflow|brainstorm|prd|magent|agent|command|skill|hook)-/;
        const crossPluginOrCommand = (name: string) => commandPrefixes.test(name) || name === 'spur-init';
        const offenders: string[] = [];
        for (const file of allMarkdown) {
            const text = readFileSync(file, 'utf8');
            for (const match of text.matchAll(/\bsp:([a-z][a-z0-9-]+)\b/g)) {
                const name = match[1];
                if (name === undefined) continue;
                if (crossPluginOrCommand(name)) continue;
                if (ownSkills.has(name) || ownAgents.has(name)) continue;
                // A `spur-` / `code-` / `sys-` / `expert-` prefixed name is unambiguously meant to be
                // one of THIS plugin's skills/agents — if it has no home, it is a dangling reference.
                if (/^(spur-|code-|sys-|spec-|expert-)/.test(name)) {
                    offenders.push(`${relative(PLUGIN_ROOT, file)} → sp:${name}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    test('R16c — relative markdown links resolve to a file and (when anchored) a heading', () => {
        const broken: string[] = [];
        const linkRe = /\]\((?!https?:|#)([^)]+\.md)(?:#([^)]*))?\)/g;
        for (const file of allMarkdown) {
            const raw = readFileSync(file, 'utf8');
            // Strip fenced code blocks and inline-code spans: a link inside backticks documents a
            // FORMAT (e.g. the roster-row example `[0110](0110_<slug>.md)`), it is not a navigable link.
            const text = raw.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
            const dir = join(file, '..');
            for (const match of text.matchAll(linkRe)) {
                const link = match[1];
                if (link === undefined) continue;
                // Skip obvious placeholders (angle-bracket vars like <slug>).
                if (link.includes('<')) continue;
                const target = join(dir, link);
                try {
                    statSync(target);
                } catch {
                    broken.push(`${relative(PLUGIN_ROOT, file)} → ${match[1]} (missing file)`);
                    continue;
                }
                // Task 0514 R2: `#fragment` must name a GitHub-style heading slug or an explicit
                // `**Anchor:** `#id`` directive in the target file.
                const anchor = match[2];
                if (anchor && !anchorSet(target).has(anchor)) {
                    broken.push(`${relative(PLUGIN_ROOT, file)} → ${match[1]}#${anchor} (no such heading/anchor)`);
                }
            }
        }
        expect(broken).toEqual([]);
    });

    test('R16c — root AGENTS.md doc-map rows resolve to existing docs/*.md (task 0514 R2)', () => {
        const agentsMd = readFileSync(join(REPO_ROOT, 'AGENTS.md'), 'utf8');
        const docTargets = [...new Set([...agentsMd.matchAll(/`(docs\/[^`]+\.md)`/g)].map((m) => m[1] ?? ''))];
        expect(docTargets.length, 'AGENTS.md must carry a doc-map').toBeGreaterThan(0);
        const missing = docTargets.filter((target) => {
            try {
                statSync(join(REPO_ROOT, target));
                return false;
            } catch {
                return true;
            }
        });
        expect(missing, 'AGENTS.md doc-map rows must resolve to existing files').toEqual([]);
    });

    test('R16d — no retired skill/agent name is referenced anywhere in the plugin', () => {
        // Retired in Wave A (noun-skills + noun-experts + expert-dev). The spur-cli facade and
        // expert-spur subagent replaced them; the batch-driver role now lives in super-planner (0391).
        const retired = [
            'spur-tasks',
            'spur-features',
            'spur-rules',
            'spur-workflows',
            'spur-plan',
            'expert-tasks',
            'expert-features',
            'expert-rules',
            'expert-workflows',
            'expert-dev',
        ];
        const offenders: string[] = [];
        for (const file of allMarkdown.filter((p) => !p.endsWith('skill-structure.test.ts'))) {
            const text = readFileSync(file, 'utf8');
            for (const name of retired) {
                if (new RegExp(`(?:sp:)?${name}\\b`).test(text)) {
                    offenders.push(`${relative(PLUGIN_ROOT, file)} → ${name}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    test('R20 — no shipped plugin file references vendors/ or the external rd3 plugin', () => {
        const offenders: string[] = [];
        // Research-time evidence only; never a runtime/documentation dependency (ADR-028d).
        const forbidden = [/\bvendors\//i, /cc-agents\/plugins\/rd3/i, /\/plugins\/rd3\//i, /\brd3\b/i];
        const files = walk(PLUGIN_ROOT, (p) => {
            if (p.endsWith('.test.ts')) return false;
            return /\.(md|ya?ml|json|ts)$/.test(p);
        });
        for (const file of new Set(files)) {
            const text = readFileSync(file, 'utf8');
            for (const re of forbidden) {
                if (re.test(text)) {
                    offenders.push(`${relative(PLUGIN_ROOT, file)} → ${re.source}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    test('the five competency skills and the spur-cli facade all exist', () => {
        for (const name of [
            'sys-architecture',
            'code-implementation',
            'code-testing',
            'code-verification',
            'spec-decomposition',
            'spur-cli',
        ]) {
            expect(skillDirs, `missing skill: ${name}`).toContain(name);
            statSync(join(SKILLS_DIR, name, 'SKILL.md')); // throws if absent
        }
    });

    test('R21 — dev-verify contract keeps AC as a first-class gate', () => {
        const command = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-verify.md'), 'utf8');
        const skill = readFileSync(join(SKILLS_DIR, 'code-verification', 'SKILL.md'), 'utf8');
        const verdictSchema = readFileSync(
            join(SKILLS_DIR, 'code-verification', 'references', 'verdict-schema.md'),
            'utf8',
        );

        // Thin-wrapper world (0308): the command carries only the delegation line; the AC-gate
        // contract lives in the dispatched skill. Asserted via structural markers (headings,
        // table header, schema union) — the evidenceType union excludes `llm-judge` by
        // construction, so no prose sentence is pinned.
        expect(command).toContain('Skill(skill="sp:code-verification", args="verify $ARGUMENTS")');
        expect(skill).toContain('### Step 8 — Strict BDD scenario lens');
        expect(skill).toContain('### Step 5 — Acceptance Criteria guard');
        expect(skill).toContain('| AC | Status | Evidence Type | Evidence |');
        expect(verdictSchema).toContain('acceptanceCriteria?: Array');
        expect(verdictSchema).toContain("evidenceType: 'test' | 'command' | 'static-ref'");
    });

    test('dev-verify repairs before final verdict and chain decisions', () => {
        const command = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-verify.md'), 'utf8');
        const skill = readFileSync(join(SKILLS_DIR, 'code-verification', 'SKILL.md'), 'utf8');
        const glossary = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'flag-glossary.md'), 'utf8');

        expect(command).toContain('Execute the fix pass before evaluating the stop condition');
        const repair = skill.indexOf('### Step 10 — Fix pass');
        const emit = skill.indexOf('### Step 11 — Emit the verdict artifact');
        const handoff = skill.indexOf('### Step 12 — State the verdict');
        expect(repair).toBeGreaterThanOrEqual(0);
        expect(emit).toBeGreaterThan(repair);
        expect(handoff).toBeGreaterThan(emit);
        const repairBody = skill.slice(repair, emit);
        expect(repairBody).toContain('references/verify-remediation.md');
        expect(repairBody).toContain('final verdict');
        const remediation = readFileSync(
            join(SKILLS_DIR, 'code-verification', 'references', 'verify-remediation.md'),
            'utf8',
        );
        expect(remediation).toContain('spur task gate <wbs> status');
        expect(remediation).toContain('spur task gate <wbs> run --cmd');
        expect(remediation).toContain('coverage');
        expect(glossary).toContain('after authorized remediation');
        const shipGate = skill.split('### Step 13 — Shippable readiness gate')[1]?.split('### Step 14')[0] ?? '';
        expect(shipGate).toContain('feature check <featureId> --verify --json');
    });

    test('R21b — shippable readiness gate on verify/verifyall (default with --fix all)', () => {
        const verifyCmd = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-verify.md'), 'utf8');
        // 1390: `--all` is the batch scope now, so one file owns both forms; the redirect
        // forwards the same flags instead of re-declaring them.
        const verifyallCmd = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-verify.md'), 'utf8');
        const skill = readFileSync(join(SKILLS_DIR, 'code-verification', 'SKILL.md'), 'utf8');
        const ops = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'dev-operations.md'), 'utf8');

        expect(verifyCmd).toContain('--skip-shippable');
        expect(verifyCmd).toMatch(/--skip-shipable/);
        expect(verifyallCmd).toContain('/sp:dev-verify --all');
        expect(skill).toContain('### Step 13 — Shippable readiness gate');
        expect(skill).toContain('Shippable: PASS');
        expect(skill).toContain('Shippable: FAIL');
        expect(skill).toContain('spur feature check');
        expect(ops).toContain('Shippable readiness');
        expect(ops).toContain('--skip-shippable');
    });

    test('R22 — dogfood reports include always-on dual-path delivery, mandatory ledger, and computed cache methodology', () => {
        const command = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-dogfood.md'), 'utf8');
        const skill = readFileSync(join(SKILLS_DIR, 'dogfood-testing', 'SKILL.md'), 'utf8');
        const reportTemplate = readFileSync(
            join(SKILLS_DIR, 'dogfood-testing', 'references', 'report-template.md'),
            'utf8',
        );
        const monitorLedger = readFileSync(
            join(SKILLS_DIR, 'dogfood-testing', 'references', 'monitor-ledger.md'),
            'utf8',
        );

        // Protocol @1.1 — always-on dual artifacts + ledger (not gated on --save). Thin-wrapper
        // world (0308): the command delegates; the delivery contract lives in the skill.
        expect(command).toContain('Skill(skill="sp:dogfood-testing", args="$ARGUMENTS")');
        expect(skill).toContain('Always-on dual artifacts');
        expect(skill).toContain('Monitor Ledger');
        expect(skill).toContain('[Live:]');
        expect(reportTemplate).toContain('[Report:]');
        expect(skill).toContain('Monitor Ledger');
        expect(skill).toContain('finalize-or-abort');
        expect(skill).toContain('.spur/run/dogfood/');
        expect(skill).toContain('recomputable from');
        expect(reportTemplate).toContain('### 3. Monitor Ledger');
        expect(reportTemplate).toContain('Always-on dual artifacts');
        expect(reportTemplate).toContain('aggregate cache% = round((sum(Cached Tokens)');
        expect(reportTemplate).toContain('#### Cost');
        expect(monitorLedger).toContain('Anti-fiction rule');
        expect(monitorLedger).toContain('Disk SSOT');
        expect(monitorLedger).toContain('Cache % = round(Cached Tokens / (Fresh Tokens + Cached Tokens) * 100)');
        expect(monitorLedger).toContain('aggregate cache% = round(sum(Cached Tokens)');
    });

    test('R23 — ignore rules do not hide plugin skill entrypoints', () => {
        const gitignore = readFileSync(join(REPO_ROOT, '.gitignore'), 'utf8');
        const unscopedSpurCliIgnores = gitignore
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line === 'spur-cli' || line === 'spur-cli/');

        expect(unscopedSpurCliIgnores).toEqual([]);
        statSync(join(SKILLS_DIR, 'spur-cli', 'SKILL.md'));
    });

    test('R24 — parallel-execution skill and references exist (task 0164)', () => {
        const skillDir = join(SKILLS_DIR, 'parallel-execution');
        statSync(join(skillDir, 'SKILL.md'));
        statSync(join(skillDir, 'references', 'fan-out-patterns.md'));
        statSync(join(skillDir, 'references', 'result-synthesis.md'));
    });

    test('0865 — fan-out size floor, pre-dispatch permission rule, and cheap-model hint are documented', () => {
        const patterns = readFileSync(
            join(SKILLS_DIR, 'parallel-execution', 'references', 'fan-out-patterns.md'),
            'utf8',
        );

        // R1: a Size floor rule with constant thresholds, a matching decision-table row that
        // refuses fan-out, and the pattern-2 remark replaced by a link (no duplicated thresholds).
        expect(patterns).toContain('## Size floor');
        expect(patterns).toContain('single file');
        expect(patterns).toContain('under ~50 lines');
        expect(patterns).toContain('one focused question');
        expect(patterns).toContain('**Do not fan out — execute inline**');
        expect(patterns).not.toContain('For a 20-line change, one thorough review beats 3 shallow ones.');

        // R3: the pre-dispatch permission rule, the fail-fast blocker instruction, and the exact
        // run-log line — plus the read-only worker shapes named for investigation fan-out.
        expect(patterns).toContain('## Pre-dispatch permission check');
        expect(patterns).toContain('return a blocker immediately');
        expect(patterns).toContain('stage <id> permission precheck: ok | <missing capability>');
        expect(patterns).toContain('read-only worker shapes');

        // R4: the invocation-side cheap-model hint with both prohibitions and the pipeline exemption.
        expect(patterns).toContain('cheapest capable model');
        expect(patterns).toContain('Never a definition-file edit');
        expect(patterns).toContain('Never a hard pin');
        expect(patterns).toContain('plugins/sp/references/roles.md');

        // R4 cross-link: dispatch-surface.md states the hint and defers the rule to the patterns file.
        const surface = readFileSync(
            join(SKILLS_DIR, 'parallel-execution', 'references', 'dispatch-surface.md'),
            'utf8',
        );
        expect(surface).toContain('cheapest capable model');
        expect(surface).toContain('fan-out-patterns.md#cheap-model-hint-for-read-only-fan-out');
    });

    test('redesign-web-ui ships as a dispatcher with disclosed audit references', () => {
        const skillDir = join(SKILLS_DIR, 'redesign-web-ui');
        const skill = readFileSync(join(skillDir, 'SKILL.md'), 'utf8');
        statSync(join(skillDir, 'references', 'audit-checklist.md'));
        statSync(join(skillDir, 'references', 'upgrade-techniques.md'));
        expect(skill).toContain('references/audit-checklist.md');
        expect(skill).toContain('references/upgrade-techniques.md');
        for (const marker of [
            '### Step 1 — Scan',
            '### Step 2 — Diagnose',
            '### Step 3 — Plan',
            '### Step 4 — Apply',
            '### Step 5 — Verify',
            'DESIGN.md',
            '## Verification',
            '## Common Rationalizations',
            '## Red Flags',
        ]) {
            expect(skill, `redesign-web-ui SKILL.md must contain "${marker}"`).toContain(marker);
        }
    });

    test('R24b — issue-finding skill, session-formats reference, and correct GENERATE CLI recipes', () => {
        const skillDir = join(SKILLS_DIR, 'issue-finding');
        const skill = readFileSync(join(skillDir, 'SKILL.md'), 'utf8');
        const sessionFormats = readFileSync(join(skillDir, 'references', 'session-formats.md'), 'utf8');
        // 1476: the issue lens lives on dev-find (the dev-find-issue redirect is gone).
        const command = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-find.md'), 'utf8');
        const fixture = readFileSync(join(skillDir, 'examples', 'session-test-loop.jsonl'), 'utf8');
        const expected = JSON.parse(readFileSync(join(skillDir, 'examples', 'expected-findings.json'), 'utf8')) as {
            expectedCategories: Array<{ id: string; commandContains?: string; minIdenticalCommandRuns?: number }>;
        };
        statSync(join(skillDir, 'agents', 'openai.yaml'));

        // Thin command delegates to the skill SSOT (0661: now sp:history-anatomy; the legacy
        // sp:issue-finding surface is asserted separately below).
        expect(command).toContain('Skill(skill="sp:history-anatomy", args="$ARGS_WITHOUT_LENS")');
        expect(command).toMatch(/argument-hint:.*\[<focus>\]/);
        expect(command).toMatch(/argument-hint:.*--mode </);
        expect(command).toMatch(/argument-hint:.*--date </);
        expect(command).toContain('--recompute');
        expect(command).toContain('--output');
        expect(command).not.toContain('--source');
        expect(command).not.toContain('--severity');
        expect(command).not.toContain('--min-cost');
        expect(command).not.toContain('--create-task');

        // Optional topic + multi-source honesty live on the skill.
        expect(skill).toContain('[topic]');
        expect(skill).toContain('Smart positional');
        expect(skill).toContain('--source');
        expect(skill).toContain('--min-cost');
        expect(skill).toContain('Bottleneck severity');
        expect(skill).toContain('Task priority');
        expect(skill).toContain('session-formats.md');
        expect(skill).toContain('/sp:rule-scan');
        expect(skill).toContain('examples/session-test-loop.jsonl');
        expect(sessionFormats).toContain('~/.omp/agent/sessions/');
        expect(sessionFormats).toContain('~/.claude/projects/');
        // 0568 R6: bridge shell-outs route through the monorepo-safe SPUR_BIN resolver.
        expect(sessionFormats).toContain('$SPUR_BIN history import');
        // 0506 R3: schema-first history bridge — one introspection query, importer authority,
        // no copied column contract.
        expect(sessionFormats).toContain('sqlite_schema');
        expect(sessionFormats).toContain('@gobing-ai/ts-llm-jsonl-importer');
        expect(sessionFormats).toContain('HISTORY_IMPORT_SCHEMA_SQL');
        // 0507 R3: selected-file bridge — source-local CLI, force-file mode, both discovery
        // roots, and the ETL-vs-raw signal split, on the skill SSOT (not the thin wrapper).
        expect(sessionFormats).toContain('agent-sessions');
        expect(sessionFormats).toContain('--mode force-file');
        expect(sessionFormats).toContain('history analyze --session');
        expect(sessionFormats).toContain('filename stem');
        // 0556 R3: data plane primary; raw JSONL fallback gated to exactly three conditions.
        expect(skill).toContain('spur history report --mode forensics');
        expect(skill).toContain('no typed mapper');
        expect(skill).toContain('do not retain');
        expect(skill).toContain('0492 R7');
        // 0564 R5: session-formats reference records the accepted tool-call block shapes and
        // the toolResult shape, and points at mappers.ts as the single field-map authority.
        expect(sessionFormats).toContain('OMP tool-call block shapes (task 0564 R5)');
        expect(sessionFormats).toContain('legacy nested');
        expect(sessionFormats).toContain('call.input ?? call.arguments');
        expect(sessionFormats).toContain('single field-map authority');
        expect(sessionFormats).toMatch(
            /toolResult.*\n.*\{toolCallId, toolName, content, details, isError, timestamp\}/,
        );
        // Runtime-path boundary: no build-time config/{workflows,...} literals in skill packaging.
        expect(skill).not.toMatch(/config\/(plugins|rules|tasks|templates|workflows)/);
        expect(sessionFormats).not.toMatch(/config\/(plugins|rules|tasks|templates|workflows)/);

        // GENERATE must teach live CLI surface — assert only fenced bash recipes.
        const bashBlocks = [...skill.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
        expect(bashBlocks.length).toBeGreaterThan(0);
        const bashJoined = bashBlocks.join('\n');
        expect(bashJoined).toContain('--template meta');
        expect(bashJoined).not.toContain('--template.meta');
        expect(bashJoined).not.toMatch(/--name\s/);
        expect(bashJoined).not.toContain('--section."');
        expect(bashJoined).toContain('--section Background --from-file');
        expect(skill).toContain('spur task update <wbs> --priority');
        // Task priority is P0–P3 (CLI); bottleneck severity is S0–S2.
        // Table cells escape pipes as \| — accept either escaped or raw form in prose.
        expect(skill.includes('--priority <P0\\|P1\\|P2\\|P3>') || skill.includes('--priority <P0|P1|P2|P3>')).toBe(
            true,
        );
        expect(skill).toContain('**S0**');
        expect(skill).toContain('**S1**');
        expect(skill).toContain('**S2**');

        // Fixture carries IDENTIFY signals for the documented categories.
        const categoryIds = expected.expectedCategories.map((c) => c.id);
        expect(categoryIds).toContain('test-loop');
        expect(categoryIds).toContain('guard');
        expect(categoryIds).toContain('git-red-herring');
        expect(categoryIds).toContain('compaction');
        const testCmd = 'bun test packages/app/tests/services/feature-check.test.ts';
        const testCmdHits = fixture.split('\n').filter((line) => line.includes(testCmd)).length;
        expect(testCmdHits).toBeGreaterThanOrEqual(3);
        expect(
            fixture.split('\n').filter((line) => line.includes('"type":"compaction"')).length,
        ).toBeGreaterThanOrEqual(6);
        expect(fixture).toContain('spur task check 0376');
        expect(fixture).toContain('git stash');
        expect(fixture).toContain('"type":"toolCall"');
    });

    test('R25 — sys-debugging skill and protocol reference exist (task 0165)', () => {
        const d = join(SKILLS_DIR, 'sys-debugging');
        statSync(join(d, 'SKILL.md'));
        statSync(join(d, 'references', 'debugging-protocol.md'));
    });

    test('R26 — code-review skill, self-review checklist, and review-lenses exist (task 0165)', () => {
        const d = join(SKILLS_DIR, 'code-review');
        statSync(join(d, 'SKILL.md'));
        statSync(join(d, 'references', 'self-review-checklist.md'));
        statSync(join(d, 'references', 'review-lenses.md'));
    });

    test('R27 — branch-workflow skill, branch-lifecycle, and worktree-patterns exist (task 0165)', () => {
        const d = join(SKILLS_DIR, 'branch-workflow');
        statSync(join(d, 'SKILL.md'));
        statSync(join(d, 'references', 'branch-lifecycle.md'));
        statSync(join(d, 'references', 'worktree-patterns.md'));
    });

    test('R28 — bundled workflows all carry the Spur schema ref and task-pipeline answers HITL in-session', () => {
        for (const file of readdirSync(WORKFLOWS_DIR).filter((name) => name.endsWith('.yaml'))) {
            const text = readFileSync(join(WORKFLOWS_DIR, file), 'utf8');
            expect(text, `${file} should use the package schema ref`).toContain(
                '"$schema": "@gobing-ai/spur/schemas/state-machine-workflow.schema.json"',
            );
        }

        // D65 1239 R10 / ADR-140: the pipeline carries NO `pause: true` state. Its human
        // decision points answer through the decision-point responder instead, so an
        // interactive run is answered in-session and a headless one takes the responder
        // default rather than parking for `spur workflow continue`. HITL itself is unchanged:
        // the approval and the operator question are still in the graph.
        const taskPipeline = readFileSync(join(WORKFLOWS_DIR, 'task-pipeline.yaml'), 'utf8');
        expect(taskPipeline).not.toContain('    pause: true\n');
        expect(taskPipeline).toContain('kind: hitl.confirm');
        expect(taskPipeline).toContain('kind: hitl.input');
        expect(taskPipeline).not.toContain('deferred until the globally-installed');
    });

    test('R29 — parallel batch contracts are not internally contradictory', () => {
        const superPlanner = readFileSync(join(AGENTS_DIR, 'super-planner.md'), 'utf8');
        const executionBatch = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'execution-batch.md'), 'utf8');
        // 1390: the batch command was folded into `dev-run --all`; the contract follows it.
        const devRunall = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-run.md'), 'utf8');

        expect(superPlanner).toContain('sp:parallel-execution');
        expect(superPlanner).not.toContain('Never run tasks in parallel (v1)');
        expect(executionBatch).toContain('optional parallel fan-out');
        expect(devRunall).toContain('--schedule <sequential|parallel|auto>');
        expect(devRunall).toContain('--feature <id>');
        expect(executionBatch).toContain('spur task batch-plan order --tasks');
        expect(executionBatch).toContain('### 2.4a `--schedule auto` resolution');

        // 1718: the auto-schedule resolution line, its --worktree reason and the inline advisory
        // are stated by both contract files, and dev-run.md no longer cites deleted references.
        const scheduleLine = 'schedule: auto → <sequential|parallel> (<reason>)';
        const inlineAdvisory =
            'agent: inline — the host session runs every model stage; use --agent auto for an unattended batch';
        for (const [name, text] of [
            ['execution-batch.md', executionBatch],
            ['dev-run.md', devRunall],
        ] as const) {
            expect(text, `${name} should announce the auto schedule resolution`).toContain(scheduleLine);
            expect(text, `${name} should name the --worktree schedule reason`).toContain('--worktree pins one tree');
            expect(text, `${name} should name the inline schedule reason`).toContain(
                '--agent inline is the host-session driver',
            );
            expect(text, `${name} should carry the inline advisory`).toContain(inlineAdvisory);
        }
        const devRunFlat = devRunall.replace(/\s+/g, ' ');
        expect(devRunFlat).toContain('the batch report records the same line');
        expect(devRunFlat).toContain('the run continues with the selector the operator gave');
        expect(devRunFlat).toContain(
            '`--worktree --schedule parallel` is **rejected** before any task work, naming both flags; it is never resolved to `sequential`',
        );
        expect(devRunall).not.toContain('execution-worktree');
        const glossary = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'flag-glossary.md'), 'utf8');
        expect(glossary).toContain('execution-batch.md#24a---schedule-auto-resolution');
    });

    test('R30 — dev-idea, dev-wrap, dev-wrap --all command docs exist and delegate to correct workflows', () => {
        for (const [cmd, workflow] of [
            ['dev-idea', 'idea-pipeline'],
            ['dev-wrap', 'wrapup-pipeline'],
        ] as const) {
            const path = join(PLUGIN_ROOT, 'commands', `${cmd}.md`);
            const text = readFileSync(path, 'utf8');
            expect(text, `${cmd}.md should have frontmatter`).toContain('---\n');
            expect(text, `${cmd}.md should delegate to ${workflow}`).toContain(workflow);
        }
    });

    test('R31 — gate-checklists.md exists and is linked from spur-dev SKILL.md', () => {
        statSync(join(SKILLS_DIR, 'spur-dev', 'references', 'gate-checklists.md'));
        const skill = readFileSync(join(SKILLS_DIR, 'spur-dev', 'SKILL.md'), 'utf8');
        expect(skill).toContain('gate-checklists');
    });

    test('R32 — dev-operations.md registers idea, wrap, and wrapall operations', () => {
        const ops = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'dev-operations.md'), 'utf8');
        expect(ops).toContain('idea');
        expect(ops).toContain('wrap');
        expect(ops).toContain('wrapall');
    });

    test('R33 — cross-cutting.md includes all six required convention sections', () => {
        const cc = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'cross-cutting.md'), 'utf8');
        for (const section of [
            '## Auto-Decision Principles',
            '## Iron Laws',
            '## Design Approval Gate',
            '## Learning Log Convention',
            '## Session Checkpoint Convention',
            '## Pipeline Alignment',
        ]) {
            expect(cc, `cross-cutting.md should contain "${section}"`).toContain(section);
        }
    });

    test('R34 — idea-pipeline.yaml and wrapup-pipeline.yaml exist with valid schema', () => {
        for (const name of ['idea-pipeline', 'wrapup-pipeline']) {
            const path = join(WORKFLOWS_DIR, `${name}.yaml`);
            const text = readFileSync(path, 'utf8');
            expect(text, `${name}.yaml should have schema ref`).toContain(
                '"$schema": "@gobing-ai/spur/schemas/state-machine-workflow.schema.json"',
            );
            expect(text, `${name}.yaml should be kind: state-machine`).toContain('kind: state-machine');
        }
    });

    test('R35 — brainstorm SKILL.md includes Design Approval Gate and needs_design signal', () => {
        const bs = readFileSync(join(SKILLS_DIR, 'brainstorm', 'SKILL.md'), 'utf8');
        expect(bs).toContain('## Design Approval Gate');
        expect(bs).toContain('needs_design');
    });

    test('R36 — every vars.* template reference in a workflow YAML is declared in its vars block', () => {
        // The engine's template resolver THROWS on an undefined var ("Workflow variable "x" is
        // not defined") — it does not fall through to the next transition. An undeclared var in
        // any guard or action therefore crashes the run at that state. Declaring a default in the
        // YAML's `vars:` block is the only safe shape (callers may override via --vars).
        const offenders: string[] = [];
        for (const file of readdirSync(WORKFLOWS_DIR).filter((name) => name.endsWith('.yaml'))) {
            const text = readFileSync(join(WORKFLOWS_DIR, file), 'utf8');
            const varsBlock = text.match(/^vars:\n((?:[ \t]+\S.*\n)+)/m)?.[1] ?? '';
            const declared = new Set([...varsBlock.matchAll(/^[ \t]+([a-zA-Z_][a-zA-Z0-9_]*):/gm)].map((m) => m[1]));
            for (const match of text.matchAll(/\$\{vars\.([a-zA-Z_][a-zA-Z0-9_]*)\}/g)) {
                const name = match[1];
                if (!declared.has(name)) offenders.push(`${file} → \${vars.${name}}`);
            }
        }
        expect(offenders).toEqual([]);
    });

    test('R37 — idea pipeline routes HITL answers and keeps transition guards side-effect free', () => {
        const idea = readFileSync(join(WORKFLOWS_DIR, 'idea-pipeline.yaml'), 'utf8');

        expect(idea).toContain('kind: file.read.into-var');
        expect(idea).toContain('  - id: batch-create-run\n');
        expect(idea).not.toContain('$(cat .spur/run/idea-feature-id.txt)');

        const transitionBlocks = idea.split('\ntransitions:\n')[1] ?? '';
        expect(transitionBlocks).not.toContain('task batch-create --file .spur/run/idea-task-batch.json');
        expect(transitionBlocks).not.toContain('> .spur/run/idea-ac-retry-count');
        expect(transitionBlocks).not.toContain('> .spur/run/idea-decompose-retry-count');

        // Guards reference vars by name so the value reaches the shell as env rather than as
        // command text (task 0435). The routing invariants asserted below are unchanged.
        // planning-pipeline.yaml is deleted (ADR-072 accepted, task 0606 R6) — the idea
        // pipeline is the sole planning entry path and owns the HITL answer routing.
        const hitlAnswer = '$__hitlAnswer';
        expect(idea).toContain(`test "${hitlAnswer}" = yes`);
        expect(idea).toContain(`test "${hitlAnswer}" = no`);
        expect(idea).toContain(`test "${hitlAnswer}" = cancel`);
    });

    test('R38 — idea-pipeline declares agent dispatch vars used by agent.run steps', () => {
        // planning-pipeline.yaml is deleted (ADR-072 accepted, task 0606 R6); the idea
        // pipeline is the canonical planning entry path and must declare the same
        // agent-dispatch var contract for its agent.run steps.
        const idea = readFileSync(join(WORKFLOWS_DIR, 'idea-pipeline.yaml'), 'utf8');
        // stepTimeoutMs aligned with task-pipeline headroom (1800000), not the old 600s default.
        for (const line of ['  agent: "auto"', '  spurBin: "spur"', '  stepTimeoutMs: "1800000"']) {
            expect(idea).toContain(line);
        }
        const varsAgent = `$${'{vars.agent}'}`;
        const varsStepTimeout = `$${'{vars.stepTimeoutMs}'}`;
        expect(idea).toContain(`agent: "${varsAgent}"`);
        expect(idea).toContain(`timeoutMs: ${varsStepTimeout}`);
        // spurBin is consumed as a shell var ($spurBin) in action commands, and the
        // feature-create agent input names the CLI verb directly (ADR-043 pure pointer).
        expect(idea).toContain('kind: doctor.probe');
        expect(idea).toContain('resolvedAgentVar: planningAgent');
        expect(idea).toContain(`agent: \${vars.planningAgent}`);
        expect(idea).toContain('spur feature create "<name>" --json');
        // Soft precheck + expectFile reliability contract (fleet reliability pass).
        // 0425 R4: non-entity-scoped artifacts are ${vars.__runId}-prefixed.
        expect(idea).toContain('idea-precheck-doctor.status');
        const planFeatureExpect = ['expectFile: .spur/run/', '$', '{vars.__runId}', '-idea-feature-id.txt'].join('');
        expect(idea).toContain(planFeatureExpect);
        // Design satellites are written under docs/design/<slug>.md by sp:sys-architecture.
        expect(idea).toContain('docs/design/<slug>.md');
    });

    test('R39 — idea-pipeline discovery delegates needs_design criteria to sp:brainstorm', () => {
        const idea = readFileSync(join(WORKFLOWS_DIR, 'idea-pipeline.yaml'), 'utf8');
        const discovery = idea.split('  - id: discovery\n')[1]?.split('  - id: feature-create\n')[0] ?? '';
        expect(discovery).toContain(
            'The skill owns the approach-generation, design summary, and `needs_design` signal criteria',
        );
        expect(discovery).not.toContain('High / Medium / Low');
        expect(discovery).not.toContain('2-3 approaches');
    });

    test('R40 — idea-pipeline decompose prompt matches task-batch schema fields', () => {
        // 0824: the decompose prompt moved out of the idea-pipeline.yaml agent input into the
        // spec-decomposition skill; per the 0824 design table these same field pins re-anchor
        // on the decomposition.md `## Idea-pipeline emission` slice.
        const md = readFileSync(join(SKILLS_DIR, 'spec-decomposition', 'references', 'decomposition.md'), 'utf8');
        const decompose = (md.split('## Idea-pipeline emission\n')[1]?.split('\n## ')[0] ?? '').replace(/\s+/g, ' ');
        for (const field of [
            'name',
            'background',
            'requirements',
            'feature_id',
            'parent_wbs',
            'priority',
            'tags',
            'template',
        ]) {
            expect(decompose).toContain(`\`${field}\``);
        }
        expect(decompose).toContain('Schema-permitted fields per entry');
        // 0769: the prose was repaired — design/plan/acceptance_criteria ARE schema-permitted
        // (task-batch.schema.json) and normal default planning fills them; refine deepens.
        for (const field of ['design', 'plan', 'acceptance_criteria']) {
            expect(decompose).toContain(`\`${field}\``);
        }
        expect(decompose).toContain('the per-task refine step after batch-create still deepens them');
        expect(decompose).not.toContain(
            'Acceptance Criteria, Design, and Plan sections are filled in by the per-task refine step',
        );
    });

    test('R41 — task-pipeline approval routes three HITL outcomes with no always fallback (0182 R1)', () => {
        const taskPipeline = readFileSync(join(WORKFLOWS_DIR, 'task-pipeline.yaml'), 'utf8');

        // D65 1239 R1/R5: `approve` is a decision point at the end of `review`, not a state,
        // and the cancel outcome is a recorded `terminalReason` on the denial edge rather than
        // a dedicated terminal state. The three outcomes still have to be distinguishable.
        expect(taskPipeline).toContain('  - id: review\n');
        expect(taskPipeline).toContain('          - kind: hitl.confirm\n');
        expect(taskPipeline).toContain('                    mode: evidence\n');

        // __hitlAnswer must be declared in vars: (R36's undeclared-var crash guard) and
        // default to empty until the approval decision point sets it.
        expect(taskPipeline).toContain('__hitlAnswer: ""');

        const transitionBlocks = taskPipeline.split('\ntransitions:\n')[1] ?? '';
        const reviewEdges = transitionBlocks.split(/^ +- from: /m).filter((block) => block.startsWith('review\n'));

        // The approval answer is folded into one recorded token (`-approval.status`,
        // APPROVED | DENIED) and every exit from review reads it — the yes / no / cancel
        // routing lives in that fold, so assert the fold and the routes, not the old
        // per-outcome guards inside a deleted state.
        // 1608 R3: the fold is one jq projection over profile × __hitlAnswer (the shell cap
        // rewrite; the boolean contract below is unchanged: auto denies only on `no`, every other
        // profile denies unless the answer is `yes`).
        const foldLine =
            taskPipeline
                .split('\n')
                .find((line) => line.includes('$p == "auto"') && line.includes('-approval.status')) ?? '';
        expect(foldLine, 'the approval fold action must exist').toContain('$p == "auto"');
        expect(foldLine).toContain('$a == "no" then "DENIED" else "APPROVED"');
        expect(foldLine).toContain('$a == "yes" then "APPROVED" else "DENIED"');
        expect(foldLine, 'the fold must record the token the guards read').toContain('-approval.status');

        const approveEdge = reviewEdges.find((block) => block.includes('-approval.status" 2>/dev/null)" = APPROVED'));
        const denyEdge = reviewEdges.find((block) => block.includes('-approval.status" 2>/dev/null)" = DENIED'));
        expect(approveEdge, 'an approved review must have a done edge').toContain('to: done');
        expect(denyEdge, 'a denied review must route to failed').toContain('to: failed');
        // Cancel is a recorded outcome, distinct from a check failure (bug-750's concern: a
        // denial must never be silently read as an approval).
        expect(denyEdge).toContain('terminalReason: cancelled');

        // No bare `always` transition may approve: the only `always` out of review is the
        // fail-closed defense, and it never reaches `done`.
        const alwaysFromReview = reviewEdges.filter((block) => block.includes('kind: always'));
        expect(alwaysFromReview.length).toBe(1);
        expect(alwaysFromReview[0]).toContain('to: failed');
        for (const block of reviewEdges) {
            if (block.includes('to: done')) expect(block).not.toContain('kind: always');
        }

        // R2a — implement step uses its own (longer) timeout budget, not the shared
        // stepTimeoutMs, and the rationale is documented inline (bugs 742/744/746/748).
        // Raised 30 → 45 min by task 1108 (runall-P1 pilot: two 30 min kills mid-gate;
        // the same default landed independently on main in 32c529a4a).
        expect(taskPipeline).toContain('implementTimeoutMs: "2700000"');
        const implementBlock = taskPipeline.split('  - id: implement\n')[1]?.split('  - id: escalate\n')[0] ?? '';
        const varsImplementTimeout = `$${'{vars.implementTimeoutMs}'}`;
        expect(implementBlock).toContain(`timeoutMs: ${varsImplementTimeout}`);
        expect(implementBlock).not.toContain(`timeoutMs: \${vars.stepTimeoutMs}`);

        // The incremental gate is the default; the deferred mode is reachable only through the
        // var, and the guards accept DEFERRED only while the var is "true".
        expect(taskPipeline).toContain('deferQualityGate: "true"');
        const gateBlock = taskPipeline.split('  - id: gate\n')[1]?.split('  - id: remediate\n')[0] ?? '';
        // 1608 R3: the visit -> mode selection is one jq projection (the shell cap); the same
        // three tokens: first visit run, later visits recheck, and the deferred var wins.
        expect(gateBlock).toContain('"0" then "run"');
        expect(gateBlock).toContain('"recheck"');
        expect(gateBlock, 'the deferred mode is reachable only through the var').toContain('"deferred"');
        expect(gateBlock).toContain('$d == "true"');
        // The DEFERRED token is accepted on ONE edge (the opt-in lane) and only while the var
        // is "true"; the assertions live on the same gate result pair the PASS edge reads.
        const gateEdges = transitionBlocks.split(/^ +- from: /m).filter((block) => block.startsWith('gate\n'));
        const deferredEdges = gateEdges.filter((block) => block.includes('= DEFERRED'));
        expect(deferredEdges.length).toBe(1);
        expect(deferredEdges[0]).toContain('deferQualityGate" = "true"');
        expect(deferredEdges[0]).toContain('to: review');
        // The full tier is still the only PASS writer: the deferred mode never writes PASS
        // (asserted in plugins/sp/tests/quality-gate-receipt.test.ts).

        // R2c — anti-recursion (bug-742) is structural + skill-level, not YAML prose (ADR-043).
        // 1) Pipeline agent.run input is a pure slash command that already selects implement mode.
        // 2) The recursive-launch prohibition lives in the command/skill SSOT, not multi-line
        //    essays bolted onto the slash line (that fights centralized agentic structure).
        // Pure slash form (literal ${vars.wbs} in the YAML source). The 0933 escalation
        // flag is part of the pinned contract: the implement agent always receives the
        // transcript path (absent file = no prior escalations).
        const pureImplementInput = `input: /sp:dev-run --mode implement $${'{vars.wbs}'} --auto --escalation-file .spur/run/$${'{vars.wbs}'}-escalation.md`;
        expect(implementBlock).toContain(pureImplementInput);
        expect(implementBlock).toContain('requireDiff: true');
        // Input must not re-introduce free-form anti-recursion prose next to the slash.
        const inputLine =
            implementBlock
                .split('\n')
                .map((l: string) => l.trim())
                .find((l: string) => l.startsWith('input:')) ?? '';
        expect(inputLine).toBe(pureImplementInput);

        const codeImplSkill = readFileSync(join(SKILLS_DIR, 'code-implementation', 'SKILL.md'), 'utf8');
        const devRunCmd = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-run.md'), 'utf8');
        expect(codeImplSkill).toContain('NEVER invoke');
        expect(codeImplSkill).toContain('bug-742');
        expect(devRunCmd).toContain('NEVER invoke');
        expect(devRunCmd).toContain('--mode implement');

        // Quality-gate hop family (not /sp:dev-unit): one typed gate + the bounded repair hop.
        // D65 1239 R2: `test`/`test-recheck` merged into `gate`, `test-fix` is `remediate`.
        expect(taskPipeline).toContain('  - id: gate\n');
        expect(taskPipeline).toContain('  - id: remediate\n');
        expect(taskPipeline).not.toContain('  - id: test\n');
        expect(taskPipeline).not.toContain('  - id: test-recheck\n');
        expect(taskPipeline).not.toContain('  - id: test-fix\n');
        expect(taskPipeline).toContain('qualityGateCmd:');
        expect(taskPipeline).toContain('qualityGateMaxFixAttempts:');
        expect(gateBlock).not.toContain('/sp:dev-unit');
        const remediateBlock = taskPipeline.split('  - id: remediate\n')[1]?.split('  - id: review\n')[0] ?? '';
        // Pure slash fixall form (literal ${vars.qualityGateCmd} in YAML).
        const pureFixall = `input: /sp:dev-fixall "$${'{vars.qualityGateCmd}'}"`;
        expect(remediateBlock).toContain(pureFixall);
        // Green path: PASS gate → review with no extra hop (the lane decision is a decide
        // call inside the gate now, not a `triage` state).
        expect(taskPipeline).toMatch(/from: gate\n +to: review\n/);
        // Exhausted fix attempts land on the failed terminal state — from the gate and from
        // the review lane, which shares one counter.
        expect(taskPipeline).toMatch(/from: gate\n +to: failed\n +terminalReason: retry-exhausted\n/);
        expect(taskPipeline).toMatch(/from: review\n +to: failed\n +terminalReason: retry-exhausted\n/);
    });

    test('R42 — skill description budgets stay within the 0187 aggregate/per-skill caps', () => {
        // Router skills (spine + facade) get a larger budget than the 14 competency/technique
        // skills; the aggregate cap keeps total context load bounded even as skills are added.
        const ROUTER_SKILLS = new Set(['spur-dev', 'spur-cli']);
        const NON_ROUTER_BUDGET = 350;
        const ROUTER_BUDGET = 600;
        // 0820: +2 skills (spur-composer, spur-doctor) at the same per-skill allowance
        // (~287 chars/skill when the cap was frozen at 31 skills; 34 x ~287 ≈ 9750; 38 x ~287 ≈ 10900).
        const AGGREGATE_BUDGET = 11_500;

        let aggregate = 0;
        const offenders: string[] = [];
        for (const skill of skillDirs) {
            const description = frontmatterOf(join(SKILLS_DIR, skill, 'SKILL.md')).description;
            expect(typeof description, `${skill} SKILL.md must have a description field`).toBe('string');
            const desc = String(description).trim();
            aggregate += desc.length;
            const budget = ROUTER_SKILLS.has(skill) ? ROUTER_BUDGET : NON_ROUTER_BUDGET;
            if (desc.length > budget) {
                offenders.push(`${skill}: ${desc.length} chars (budget ${budget})`);
            }
        }
        expect(offenders).toEqual([]);
        expect(
            aggregate,
            `aggregate description chars (${aggregate}) must stay <= ${AGGREGATE_BUDGET}`,
        ).toBeLessThanOrEqual(AGGREGATE_BUDGET);
    });

    test('R42b — always-on description budget across skills, agents and commands (task 1562)', () => {
        // Every model-invocable skill, agent and command description is listed to the agent on
        // every turn, used or not; R42 caps only skills, and agents + commands are the other half.
        // `disable-model-invocation: true` entries load only on explicit invocation, so they are
        // excluded. Ratchet: lower the cap when descriptions shrink; raising it needs a reason here.
        // 1562: frozen at the measured 20_366 (85 entries) plus a small headroom.
        const ALWAYS_ON_BUDGET = 20_500;
        const files = [
            ...skillDirs.map((skill) => join(SKILLS_DIR, skill, 'SKILL.md')),
            ...readdirSync(AGENTS_DIR)
                .filter((f) => f.endsWith('.md'))
                .map((f) => join(AGENTS_DIR, f)),
            ...readdirSync(join(PLUGIN_ROOT, 'commands'))
                .filter((f) => f.endsWith('.md'))
                .map((f) => join(PLUGIN_ROOT, 'commands', f)),
        ];
        let total = 0;
        for (const file of files) {
            const frontmatter = frontmatterOf(file);
            if (frontmatter['disable-model-invocation'] === true) continue;
            if (typeof frontmatter.description === 'string') total += frontmatter.description.trim().length;
        }
        expect(total, `always-on description chars (${total}) must stay <= ${ALWAYS_ON_BUDGET}`).toBeLessThanOrEqual(
            ALWAYS_ON_BUDGET,
        );
    });

    test('R44 — skill BODY budgets: a SKILL.md is a dispatcher, not the whole procedure', () => {
        // The description budget above caps discovery-time cost; this caps INVOCATION-time
        // cost, which is ~100x larger and was previously unguarded. `spur-cli` (8.5KB body /
        // 211KB references) and `spur-dev` (13.6KB / 294KB) are the shape: the body routes,
        // `references/` carries the procedure.
        //
        // Two-sided, like config/transition-shims.json:
        // an unlisted skill over budget fails, AND a listed skill that grew fails, AND a
        // listed skill that has come back under budget fails so the entry is removed. The
        // baseline only exists to stop new drift while the four listed bodies are split into
        // references; it is not a permanent exemption.
        // Task 1291: every SKILL.md gained a `requires:` frontmatter token line (≤47B for the
        // largest standard set). It is metadata, not procedure, but this test measures whole
        // file size — so the whole-file budget extends by the token line's maximum, 20_000 → 20_050.
        const BODY_BUDGET = 20_050;
        const BASELINE: Record<string, number> = {
            // 0687 R12: +696B engine-driven-sandbox note (allowWrite + allowLocalBinding
            // affordances, doctor caveat). Not permanent — split into references.
            // 0689 R4: 38148 → 38800 (+609B round-trip headroom) operator-local
            // write_file(**) allow caveat — unblock-not-fix, masks shim regressions.
            // 0795 R5: 38800 → 39103 (+303B) complete PIPELINE_TOKENS inventories
            // (4 missing *refineall/*verifyall tokens + marker wrappers). Not
            // permanent — split into references.
            // 0913 R3/R5: +~160B for the evidence-based reuse + pipeline-provenance rule
            // pointers; the rule bodies live in references/monitor-ledger.md. Not permanent.
            'dogfood-testing': 39_266,
            // 0936 R3: +715B scenario-key carry-forward rule in Step 10 (record-time
            // warnings pointer). Not permanent — candidate for references/verdict-schema.md.
            // 0951 R1: +943B standalone Step 10 residual fold contract (scan+fold before
            // record, superskill script-path resolution, settle on done). Not permanent —
            // candidate for references/verdict-schema.md.
            // 0987: +331B record→scan+fold→downgrade-only re-record ordering pin across
            // the three verify surfaces. Not permanent — same split candidate.
            // 1003 R6: +22B verify-flow lint ownership pointer (spur task verdict --from-answer
            // runs the answer lint; standalone lint script deleted). Not permanent.
            // 1021: +1186B SSOT scope-recipe rewrite (Step 3 tagged-commit diff + Step 3p
            // path scope; R1/R2 of I33). Not permanent — candidate for references/ split.
            // 1022: +274B review-mode `--focus` vocabulary SSOT declaration (R4 of I33:
            // functional/architecture routing + link-back note; `--fix` dropped from the
            // review flag list). Not permanent — candidate for references/ split.
            // 1022: baseline 33_959 → 35_076, +575 B evidence-citation rule in the answer-file
            // schema contract. c95c625e2 (task 1091's feature-linked AC keying rule) then grew the
            // body to 35_468 B without bumping this baseline, leaving the ratchet red on `main` for
            // every task run — repaired by 1090 (out-of-scope, operator-approved) and carried here
            // as part of 1091's own commit. Not permanent — candidate for the references/ split
            // this comment asks for.
            // 1109/1110 R1 (H15): the basename-anchor rejection class was RELOCATED to
            // references/verdict-schema.md (§ Basename-only anchors) because this body is at its
            // baseline; the +41 B left here is the pointer inside the concrete-anchors line plus a
            // net -59 B trim of the variants note. Split, not grown.
            'code-verification': 35_520,
            // 1251 R3: +444 B absorbed, not grown — `references/pipeline-resolution.md` was the
            // retired wayfinder-resolution workflow's hop contract, so its resolution boundary and
            // evidence-anchor rules moved into the body (condensed) and the references/ dir is gone.
            // 1288 R10: +394 B identical ADR-147 Search-routing block (task AC: body placement,
            // same wording in all four locating skills; hybrid-search design §4 Skills).
            wayfinder: 27_139,
            // 0622 R9: +921B of live-matrix reconciliation (section table, SPUR_BIN
            // refusal, artifact-size discipline). Not permanent — split into references.
            // 1288 R10: +388 B identical ADR-147 Search-routing block (task AC: body placement,
            // same wording in all four locating skills; hybrid-search design §4 Skills).
            'issue-finding': 27_479,
            // 0884 R2/R4: the `## Spur contract` adapter (+~1.5–2.6KB) must live in
            // SKILL.md per task AC (≤40 lines, coordinator reads it from the skill);
            // splitting it into references would break the contract. Not permanent —
            // revisit if the lenses are ever physically split.
            'taste-refactoring-architect': 20_381,
            'taste-refactoring-tests': 21_127,
        };

        const overBudget: string[] = [];
        const grew: string[] = [];
        for (const skill of skillDirs) {
            const bytes = statSync(join(SKILLS_DIR, skill, 'SKILL.md')).size;
            const baselined = BASELINE[skill];
            if (baselined === undefined) {
                if (bytes > BODY_BUDGET) {
                    overBudget.push(`${skill}: ${bytes} bytes (budget ${BODY_BUDGET})`);
                }
                continue;
            }
            if (bytes > baselined) {
                grew.push(`${skill}: ${bytes} bytes, baselined at ${baselined} — split it, don't grow it`);
            }
        }
        expect(overBudget, 'skill bodies over budget and not baselined').toEqual([]);
        expect(grew, 'baselined skill bodies that grew').toEqual([]);

        // Ratchet: a baselined skill now under budget must drop out of BASELINE.
        const graduated = Object.keys(BASELINE).filter(
            (skill) => skillDirs.includes(skill) && statSync(join(SKILLS_DIR, skill, 'SKILL.md')).size <= BODY_BUDGET,
        );
        expect(graduated, 'baselined skills now under budget — remove them from BASELINE').toEqual([]);

        // A baseline entry for a skill that no longer exists is dead weight.
        const unknown = Object.keys(BASELINE).filter((skill) => !skillDirs.includes(skill));
        expect(unknown, 'BASELINE entries naming no shipped skill').toEqual([]);
    });

    // HA-S1 (0658 R11): history-anatomy owns interpretation only. It must contain no recipe that
    // reprocesses raw history, launches the importer, or mutates the corpus/docs/sources.
    test('history-anatomy (HA-S1) contains no import/corpus-mutation/discovery recipe', () => {
        const dir = join(SKILLS_DIR, 'history-anatomy');
        if (!existsSync(dir)) {
            // Skill not present — this task's boundary is vacuous until it ships; do not fail.
            return;
        }
        // 0680 R4: report-contract.md documents the printed handoff INVOCATION TEXT (data a
        // published report carries for accepted proposals). Printing command text is not a
        // recipe the skill executes, so the contract file is exempt from exactly that needle;
        // every other file still scans clean, as do all remaining needles everywhere.
        const md = walk(dir, (p) => p.endsWith('.md'));
        const forbidden = [
            { needle: 'spur task', skipFiles: ['report-contract.md', 'operations.md'] },
            { needle: 'spur feature', skipFiles: [] },
            { needle: 'spur rule', skipFiles: [] },
            { needle: 'spur history import', skipFiles: [] },
            { needle: '.jsonl', skipFiles: [] },
            { needle: 'readdir', skipFiles: [] },
            { needle: 'session-root', skipFiles: [] },
            { needle: 'session_formats', skipFiles: [] },
        ];
        for (const { needle, skipFiles } of forbidden) {
            for (const p of md) {
                if (skipFiles.some((skip) => p.endsWith(skip))) continue;
                const text = readFileSync(p, 'utf8');
                expect(text, `${p} — history-anatomy must not contain ${needle}`).not.toContain(needle);
            }
        }
        // The exemption is not a hole: the contract may NAME the printed invocation, but the
        // skill files never fetch, execute, or shell out.
        for (const p of ['history-anatomy/references/report-contract.md', 'history-anatomy/references/operations.md']) {
            const path = join(SKILLS_DIR, p);
            if (existsSync(path)) {
                expect(readFileSync(path, 'utf8'), `${p} must not teach execution`).not.toMatch(
                    /(execSync|child_process|spawn\(|shell:[ \t]*true)/,
                );
            }
        }
    });

    // HA-S1 (0660 R8): the workflow owns ordering/branching only. It must contain no import,
    // corpus/docs/source mutation, or discovery recipe; its only writes are run-scoped
    // intermediates, analyze artifacts, and the requested report or cache file.
    test('history-anatomy.yaml (0660 R8) contains no import/mutation/discovery recipe', () => {
        const wf = join(WORKFLOWS_DIR, 'history-anatomy.yaml');
        if (!existsSync(wf)) {
            // Workflow not yet shipped — boundary vacuous until it lands.
            return;
        }
        const text = readFileSync(wf, 'utf8');
        const forbidden = [
            'spur task',
            'spur feature',
            'spur rule',
            'spur history import',
            'spur history daily',
            '.jsonl',
            'readdir',
            'session-root',
            'session_formats',
            'task update',
            'feature update',
        ];
        for (const needle of forbidden) {
            expect(text, `history-anatomy.yaml must not contain ${needle}`).not.toContain(needle);
        }
        // Allowed writes: run-scoped intermediates + analyze --out + report render + publish.
        expect(text).toContain('--out .spur/run');
    });

    test('history-anatomy render leaves sidecar writing to history report alone (1338)', () => {
        const text = readFileSync(join(WORKFLOWS_DIR, 'history-anatomy.yaml'), 'utf8');
        const commands = text.match(/\$spurBin (?:--no-logo )?history report [^\n]+/g) ?? [];
        expect(commands).toHaveLength(2);
        for (const command of commands) {
            expect(command).not.toMatch(/\s>\s*\.spur\/run\/\$__runId-history-anatomy-(?:current|baseline)\.md/);
        }
    });

    // HA-S1 (0660 R9): workflow fixtures cover the eight cache cases. Task 1005 moved the logic
    // to packages/app; script-absorption PR-6 moved the op pins next to it (`spur history
    // anatomy`) — the union of the two fixture files must carry every case.
    test('history-anatomy workflow fixtures cover the cache decision matrix (0660 R9)', () => {
        const fixture = join(REPO_ROOT, 'packages/app/tests/services/history-anatomy-cli.test.ts');
        const text = [
            readFileSync(fixture, 'utf8'),
            readFileSync(join(REPO_ROOT, 'packages/app/tests/services/history-anatomy.test.ts'), 'utf8'),
        ].join('\n');
        const cases = [
            'identical cache is a hit',
            'changed artifact digest',
            'changed logic digest',
            'no frontmatter returns null',
            'provisional cache read after day closed',
            'degraded coverage',
            '--recompute forces',
            'failed candidate leaves the prior target',
        ];
        for (const c of cases) {
            expect(text, `fixture missing cache case: ${c}`).toContain(c);
        }
    });

    // HA-S1 (0661 R5): the bounded coexistence contract for sp:issue-finding. Writing the
    // retirement gate down is the deliverable, so pin its five clauses — an undated, un-gated
    // "deprecated" note is exactly the outcome this contract exists to prevent.
    test('README carries the sp:issue-finding retirement gate with fixtures and a review point (0661 R5)', () => {
        const readme = readFileSync(join(PLUGIN_ROOT, 'README.md'), 'utf8');
        const start = readme.indexOf('Bounded coexistence and retirement gate');
        expect(start, 'README must carry the retirement gate section').toBeGreaterThan(-1);
        const section = readme.slice(start, start + 4000);
        // 1. Parity fixtures — the eight capability areas the new contract must cover.
        for (const fixture of [
            'typed history analysis',
            'range selection',
            'error reporting',
            'evidence and confidence',
            'remediation proposals',
            'performance',
            'process observations',
            'positive patterns',
        ]) {
            expect(section, `retirement gate must list parity fixture: ${fixture}`).toContain(fixture);
        }
        // 2. Intentional exclusions are named as such, not left to read as parity gaps.
        expect(section).toMatch(/[Ii]ntentional exclusions/);
        // 3. Adoption evidence comes from existing run records — no bespoke telemetry.
        expect(section).toMatch(/[Aa]doption evidence/);
        expect(section).toMatch(/no bespoke telemetry/i);
        // 4. A concrete review point, not "eventually".
        expect(section).toMatch(/[Rr]eview point/);
        expect(section).toMatch(/30 days/);
        // 5. Retirement needs explicit operator approval and is a separate change.
        expect(section).toMatch(/operator approval/i);
        expect(section).toMatch(/separate change/i);
        // The legacy skill must still be shipped while the gate is open.
        expect(existsSync(join(SKILLS_DIR, 'issue-finding', 'SKILL.md'))).toBe(true);
    });

    // HA-S1 (0660 R2/R6): the two structural guarantees of the FSM — publication is reachable
    // ONLY behind a passing validation, and correction is capped at two total passes. These are
    // guard/edge facts, so they are pinned against the YAML rather than left to prose.
    test('history-anatomy.yaml gates publication and caps correction at two passes (0660 R2, R6; 0690)', () => {
        const wf = join(WORKFLOWS_DIR, 'history-anatomy.yaml');
        if (!existsSync(wf)) {
            return;
        }
        const text = readFileSync(wf, 'utf8');
        const edges = [...text.matchAll(/- from: (\S+)\n\s+to: (\S+)/g)].map((m) => `${m[1]}->${m[2]}`);

        // Only `stamp` and `refresh-provenance` may reach `publish`.
        expect(edges.filter((e) => e.endsWith('->publish')).sort()).toEqual([
            'refresh-provenance->publish',
            'stamp->publish',
        ]);
        // `stamp` is reachable only from `validate`, and only on a PASS verdict.
        expect(edges.filter((e) => e.endsWith('->stamp'))).toEqual(['validate->stamp']);
        expect(text).toContain('tail -n 1 .spur/run/$__runId-validation.txt 2>/dev/null | grep -qx "Verdict: PASS"'); // 0771 anchored final-line guard
        // The digest must come from a fresh analyze, so analyze precedes the probe (ADR-079).
        expect(edges).toContain('analyze->cache-probe');
        expect(edges).not.toContain('cache-probe->analyze');

        // Correction: two total passes — enough for structure then validation, still bounded.
        expect(edges).toContain('validate->correct');
        expect(edges).toContain('validate->failed');
        expect(edges).toContain('correct->structure-gate');
        expect(edges).not.toContain('correct->publish');
        expect(text, 'the correction retry edge must be bounded to two total passes').toMatch(
            /correction-count[^\n]*-lt 2/,
        );
        expect(text).toMatch(/correction-count[^\n]*-ge 2/);
        // 0690: a structure-gate FAIL detours into the same bounded correction pass
        // instead of terminating, and still can never reach publish directly.
        expect(edges).toContain('structure-gate->correct');
        expect(edges).toContain('structure-gate->failed');
        expect(edges).not.toContain('structure-gate->publish');
        expect(edges).not.toContain('structure-gate->stamp');
        // 0690 P3: the repair prompt must name the gate's extension set, not a generic
        // backticked `path` the evidence-claim-without-anchor regex would reject.
        expect(text).toMatch(/backticked `\.md`\/`\.ts`\/`\.json` path or a `path:line`/);
        // A structure-triggered correction has no validation notes yet, so the same bounded pass
        // must proactively reconcile evidence before it reaches validate (0690 re-audit).
        expect(text).toContain('verify every quantitative claim (counts, durations, percentages, distributions)');
        expect(text).toContain('ensure every problem and positive finding carries the full field set');
        expect(text).toContain('current/baseline full-digest match');
    });

    // HA-S1 (0658 R4): the report contract freezes the section names and the per-finding
    // field names. 0659's structure gate and 0660's validation stage consume them verbatim, so
    // this test pins them here so the vocabulary cannot drift.
    // Task 0669 (R5): the script-side `REPORT_SECTIONS` / `FINDING_FIELDS` constants are the
    // executable owner; this test reads THEM (not a third literal copy) and requires the markdown
    // contract to name every entry — so the two can no longer drift silently in either direction.
    // Task 1005 (R5): the executable owner moved to packages/app/src/services/history-anatomy.ts
    // (the script is now thin glue over the generated bundle); this pin follows it.
    test('history-anatomy report contract carries the frozen twelve sections and finding fields (HA-S1 0658 R4, 0669 R5)', () => {
        const contract = join(SKILLS_DIR, 'history-anatomy/references/report-contract.md');
        if (!existsSync(contract)) {
            return;
        }
        const text = readFileSync(contract, 'utf8');

        const moduleSource = readFileSync(join(REPO_ROOT, 'packages/app/src/services/history-anatomy.ts'), 'utf8');
        const extractStringArray = (name: string): string[] => {
            const match = moduleSource.match(new RegExp(`const ${name} = \\[((?:.|\\n)*?)\\];`));
            if (!match?.[1]) {
                throw new Error(`history-anatomy.ts must keep exporting const ${name}`);
            }
            return [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1] ?? '');
        };
        const sections = extractStringArray('REPORT_SECTIONS');
        // 0680 R5: standing Report-only advisories section takes the count to twelve.
        expect(sections.length).toBe(12);
        for (const s of sections) {
            expect(text, `report contract must name section: ${s}`).toContain(s);
        }
        // 0680 R1-R3: severity, reproCommand, ownerSurface join the finding field set.
        const fields = extractStringArray('FINDING_FIELDS');
        // ADR-138 (task 1221): the per-finding `confidence` field was retired.
        expect(fields).not.toContain('confidence');
        expect(fields.length).toBe(11);
        for (const f of fields) {
            expect(text, `report contract must name finding field: ${f}`).toContain(f);
        }
    });

    test('session-review owns the compact active-context report and excludes historical workflow machinery (ADR-089)', () => {
        const skill = readFileSync(join(SKILLS_DIR, 'session-review', 'SKILL.md'), 'utf8');
        const command = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-review-session.md'), 'utf8');

        for (const heading of [
            '### Outcome',
            '### Time breakdown',
            '### Resolved issues',
            '### Open issues and risks',
            '### Process and environment improvements',
            '### Next actions',
        ]) {
            expect(skill).toContain(heading);
        }
        for (const boundary of [
            'Do not delegate',
            'Do not launch a workflow',
            'import history',
            'create or update corpus items',
            'append indexed-context memory',
        ]) {
            expect(skill).toContain(boundary);
        }
        expect(skill).toContain('../../references/environment-lens.md');
        expect(skill).toContain('Format durations as `M:SS` below one hour and `H:MM:SS`');
        expect(skill).toContain('Use `n/a` for any value not supported');
        expect(command).toContain('non-overlapping time breakdown');
        expect(command).toContain('Skill(skill="sp:session-review", args="$ARGUMENTS")');
        expect(command).not.toContain('spur workflow run');
    });

    test('session-review keeps Spur fixes in one pass and gates cross-repository edits', () => {
        const skill = readFileSync(join(SKILLS_DIR, 'session-review', 'SKILL.md'), 'utf8');
        const command = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-review-session.md'), 'utf8');
        expect(skill).toContain(JSON.parse(readFileSync(join(PLUGIN_ROOT, '../../package.json'), 'utf8')).name);
        expect(skill).toContain('Skip the separate Spur prompt');
        expect(skill).toContain('Ask once for all confirmed Spur defects');
        expect(skill).toContain('Without explicit approval, leave the findings in the review');
        expect(command).toContain('without a second prompt');
        expect(command).toContain('ask once before editing a separate Spur checkout');
    });

    test('session-review --triage exception is reconciled across skill, command, design satellite, and ADR-089 (task 0913 R6)', () => {
        const skill = readFileSync(join(SKILLS_DIR, 'session-review', 'SKILL.md'), 'utf8');
        const command = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-review-session.md'), 'utf8');
        const design = readFileSync(join(PLUGIN_ROOT, '..', '..', 'docs', 'design', 'session-review.md'), 'utf8');
        const adr = readFileSync(join(PLUGIN_ROOT, '..', '..', 'docs', '00_ADR.md'), 'utf8');

        // Report-only default + the two-class triage exception, stated in skill and satellite.
        expect(command).toContain('[--fix <none|auto|all>] [--triage]');
        expect(skill).toContain('Report-only stays the default.');
        expect(skill).toContain('one or more implement-ready tasks');
        expect(design).toContain('/sp:dev-review-session [<focus>] [--fix <none|auto|all>] [--triage]');
        expect(design).toContain('bounded `--fix` exception');
        expect(design).toContain('one or more implement-ready triage tasks');

        // `--fix all` defers nothing: every actionable finding is fixed inline, no task is filed.
        for (const doc of [skill, command, design]) {
            expect(doc).toContain('`--triage` is an alias of `--fix auto`');
            expect(doc).toContain('`--fix all`');
        }
        expect(skill).toContain('creates no task');

        // ADR-089 keeps its decision history and carries a narrowly dated clarification.
        expect(adr).toContain(
            '## ADR-089: Active Session Review Is Inline and Separate from Imported-History Forensics',
        );
        expect(adr).toContain('**Amendment 2026-09-22 (task 0913) — documented `--triage` exception.**');
        expect(adr).toContain('it does not reopen the decision');
    });

    test('dogfood guidance no longer auto-emits causal cache-waste findings from fixed thresholds (task 0913 R3)', () => {
        const ledger = readFileSync(join(SKILLS_DIR, 'dogfood-testing', 'references', 'monitor-ledger.md'), 'utf8');
        const template = readFileSync(join(SKILLS_DIR, 'dogfood-testing', 'references', 'report-template.md'), 'utf8');
        for (const text of [ledger, template]) {
            expect(text).not.toContain('even if the step succeeded');
            expect(text).not.toContain('tuning candidate regardless of the');
            expect(text).not.toContain('emit a **P3** — "Low cache hit rate');
        }
        expect(ledger).toContain('never auto-generate a causal waste finding');
        expect(template).toContain('estimated reuse shares (chars/4) never auto-generate');
    });

    test('dogfood report template carries additive provenance/comparability contract (task 0913 R4)', () => {
        const template = readFileSync(join(SKILLS_DIR, 'dogfood-testing', 'references', 'report-template.md'), 'utf8');
        expect(template).toContain('**Provenance and comparability (task 0913, R4 — additive).**');
        expect(template).toContain('**Source evidence:**');
        expect(template).toContain('**Sample coverage:**');
        expect(template).toContain('**`not comparable`**');
        expect(template).toContain('remain readable and valid');
    });

    test('dogfood skill adopts supported 0912 findings with owner handoffs and preserves INSUFFICIENT_EVIDENCE limits (task 0913 R5)', () => {
        const dogfood = readFileSync(join(SKILLS_DIR, 'dogfood-testing', 'SKILL.md'), 'utf8');
        const ledger = readFileSync(join(SKILLS_DIR, 'dogfood-testing', 'references', 'monitor-ledger.md'), 'utf8');
        const review = readFileSync(join(SKILLS_DIR, 'session-review', 'SKILL.md'), 'utf8');
        // SKILL.md carries the pointer; the full rules live in monitor-ledger.md (R44 body budget).
        expect(dogfood).toContain('supported 0912 baseline findings, owner handoffs,');
        expect(ledger).toContain('docs/reports/i31/0912-workflow-baseline.md');
        expect(ledger).toContain('INSUFFICIENT_EVIDENCE');
        expect(ledger).toContain('driver adoption: D62');
        expect(ledger).toContain('row-closure defect: P');
        expect(review).toContain('docs/reports/i31/0912-workflow-baseline.md');
        expect(review).toContain('INSUFFICIENT_EVIDENCE');
    });

    test('environment-lens mapping row stays verbatim-consistent with its design satellite (task 0913 advisory)', () => {
        const lens = readFileSync(join(PLUGIN_ROOT, 'references', 'environment-lens.md'), 'utf8');
        const satellite = readFileSync(join(REPO_ROOT, 'docs', 'design', 'environment-improvement-lens.md'), 'utf8');
        const clause = 'existing evidence-based reuse-observation P3 (task 0913)';
        expect(lens).toContain(clause);
        expect(satellite).toContain(clause);
    });

    test('R43 — README index tables list every shipped command/skill/agent exactly once (task 0187 AC6, task 0514 R1)', () => {
        const readmePath = join(PLUGIN_ROOT, 'README.md');
        statSync(readmePath);
        const readme = readFileSync(readmePath, 'utf8');
        const lines = readme.split('\n');

        // Task 0514 R1: the three owning README index tables, each mapped to its shipped surface.
        // Only the first backticked name cell of each table row counts as an index entry — prose
        // mentions of a name elsewhere in the section (skill-dispatch table, pipeline routing)
        // must not register as duplicates or as indexed-without-a-target.
        const sections: Array<{
            heading: string;
            label: string;
            shipped: string[];
            hasTarget: (name: string) => boolean;
        }> = [
            {
                heading: '### Command index',
                label: 'commands',
                shipped: readdirSync(join(PLUGIN_ROOT, 'commands'))
                    .filter((f: string) => f.endsWith('.md'))
                    .map((f: string) => f.replace(/\.md$/, '')),
                hasTarget: (n) =>
                    statSync(join(PLUGIN_ROOT, 'commands', `${n}.md`), { throwIfNoEntry: false }) !== undefined,
            },
            {
                heading: '#### 1. Skills',
                label: 'skills',
                shipped: skillDirs,
                hasTarget: (n) => statSync(join(SKILLS_DIR, n, 'SKILL.md'), { throwIfNoEntry: false }) !== undefined,
            },
            {
                heading: '#### 3. Agents',
                label: 'agents',
                shipped: readdirSync(AGENTS_DIR)
                    .filter((f: string) => f.endsWith('.md'))
                    .map((f: string) => f.replace(/\.md$/, '')),
                hasTarget: (n) => statSync(join(AGENTS_DIR, `${n}.md`), { throwIfNoEntry: false }) !== undefined,
            },
        ];

        for (const { heading, label, shipped, hasTarget } of sections) {
            const startIdx = lines.findIndex((l: string) => l.trim().startsWith(heading));
            expect(startIdx, `README must have a "${heading}" section`).toBeGreaterThanOrEqual(0);
            // Command section runs to the next top-level heading; skill/agent sections run to the
            // next `#### ` subsection (they sit inside "### Entity design").
            const endIdx = lines.findIndex(
                (l: string, i: number) =>
                    i > startIdx && (heading.startsWith('### ') ? /^## /.test(l) : /^#### /.test(l)),
            );
            const sectionText = lines.slice(startIdx, endIdx === -1 ? undefined : endIdx).join('\n');

            const indexed: string[] = [];
            for (const line of sectionText.split('\n')) {
                if (!line.trim().startsWith('|')) continue;
                const firstCell = line.split('|')[1]?.trim() ?? '';
                const name = firstCell.match(/^`([^`]+)`/)?.[1];
                if (name) indexed.push(name);
            }

            const counts = new Map<string, number>();
            for (const name of indexed) counts.set(name, (counts.get(name) ?? 0) + 1);
            const missing = shipped.filter((n) => !counts.has(n));
            const duplicated = [...counts].filter(([, c]) => c > 1).map(([n, c]) => `${n} (${c}x)`);
            const noTarget = [...counts.keys()].filter((n) => !hasTarget(n));

            expect(missing, `${label} missing from README index`).toEqual([]);
            expect(duplicated, `${label} listed more than once in README index`).toEqual([]);
            expect(noTarget, `${label} indexed in README without a shipped file`).toEqual([]);
        }
    });

    test('R3 — no exact duplicate structured catalog across shipped surfaces (task 0514 R3 / ADR-054)', () => {
        // Mechanical duplication detection is limited to exact machine-comparable catalogs:
        // normalized markdown tables (>=2 data rows) and explicit lists of backticked machine
        // tokens (>=3 items). Arbitrary prose similarity is never a finding (ADR-054 amendment).
        // Test fixtures and eval samples are intentionally duplicated and are not shipped surfaces.
        const shippedMd = allMarkdown.filter(
            (p) => !p.includes(`${PLUGIN_ROOT}${sep}tests`) && !p.includes(`${PLUGIN_ROOT}${sep}evals`),
        );
        const seen = new Map<string, string[]>(); // normalized catalog -> relative paths

        for (const file of shippedMd) {
            const text = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '\n');
            const lines = text.split('\n');
            let i = 0;
            while (i < lines.length) {
                const line = lines[i] ?? '';
                const isTable = line.trim().startsWith('|');
                const isBullet = !isTable && /^\s*[-*]\s+/.test(line);
                if (!isTable && !isBullet) {
                    i++;
                    continue;
                }
                const block: string[] = [];
                if (isTable) {
                    while (i < lines.length) {
                        const row = lines[i]?.trim();
                        if (row === undefined || !row.startsWith('|')) break;
                        block.push(row);
                        i++;
                    }
                    const rows = block.map((l) =>
                        l
                            .slice(1, -1)
                            .split('|')
                            .map((c) => c.trim().replace(/\s+/g, ' ')),
                    );
                    const dataRows = rows.filter((r) => !r.every((c) => /^-+$/.test(c)));
                    if (dataRows.length >= 2) {
                        const key = JSON.stringify(dataRows);
                        const rel = relative(PLUGIN_ROOT, file);
                        if (!seen.has(key)) seen.set(key, []);
                        const seenList = seen.get(key);
                        if (seenList !== undefined && !seenList.includes(rel)) seenList.push(rel);
                    }
                } else {
                    while (i < lines.length) {
                        const m = lines[i]?.match(/^\s*[-*]\s+(.*)$/);
                        if (!m) break;
                        block.push((m[1] ?? '').trim());
                        i++;
                    }
                    if (block.length >= 3 && block.every((b) => b.startsWith('`'))) {
                        const key = JSON.stringify(block.map((c) => c.trim().replace(/\s+/g, ' ')));
                        const rel = relative(PLUGIN_ROOT, file);
                        if (!seen.has(key)) seen.set(key, []);
                        const seenList = seen.get(key);
                        if (seenList !== undefined && !seenList.includes(rel)) seenList.push(rel);
                    }
                }
            }
        }

        const duplicates = [...seen].filter(([, files]) => files.length > 1).map(([, files]) => files.join('; '));
        expect(duplicates, 'exact duplicate structured catalog on multiple shipped surfaces').toEqual([]);
    });

    test('R44 — glossary.md exists exactly once and is linked from spur-dev SKILL.md (task 0187 R7/AC7)', () => {
        const copies = allMarkdown.filter((p) => p.endsWith('/glossary.md'));
        expect(copies.map((p) => relative(PLUGIN_ROOT, p))).toEqual(['skills/spur-dev/references/glossary.md']);

        const spineSkill = readFileSync(join(SKILLS_DIR, 'spur-dev', 'SKILL.md'), 'utf8');
        expect(spineSkill).toContain('glossary.md');
    });

    test('R45 — spur-init Phase 1.6 rule glob adaptation probe is owned by sp:spur-cli init reference (task 0188 ownership contract)', () => {
        // The ownership contract (04_DESIGN.md §1.1) requires /sp:spur-init to adapt
        // recommended-pre-check globs to the project's layout instead of shipping a broken probe.
        // Thin-wrapper world (0308): the command carries only the delegation line; the Phase 1.6
        // contract lives in the skill reference.
        const initRef = readFileSync(join(SKILLS_DIR, 'spur-cli', 'references', 'init.md'), 'utf8');

        // Phase 1.6 section exists and names the probe.
        expect(initRef, 'init.md must declare a Phase 1.6 rule glob adaptation section').toContain(
            '### Phase 1.6 — Rule glob adaptation',
        );
        expect(initRef).toContain('recommended-pre-check');

        // The LLM-as-judge framing: the executing agent inspects the tree and rewrites globs.
        expect(initRef, 'Phase 1.6 must frame the agent as the LLM-as-judge').toContain('LLM-as-judge');

        // Adapted rules land as local-layer overlays, NOT scaffold files.
        expect(initRef).toContain('.spur/rules/<category>/');
        expect(initRef, 'Phase 1.6 must state the local-layer shadowing invariant (first-layer-wins)').toContain(
            'first-layer-wins',
        );

        // The old "dogfood artifact" excuse must be gone — it papered over a real probe gap.
        expect(initRef, 'init.md must NOT dismiss the probe as a dogfood artifact').not.toContain('dogfood');
        expect(initRef).not.toContain('intentionally NOT a probe');
    });

    test('R46 — gate-bearing skills carry the anti-rationalization anatomy (task 0214 R1)', () => {
        // Behavioral counter-pressure layer (0214 R1): sp has strong DETERMINISTIC gates but no
        // human-pressure counter-layer. Each load-bearing skill must carry a "Common
        // Rationalizations" table (excuse → factual rebuttal) and a "Red Flags" list (observable
        // violation signals). Structural presence + minimum row/item counts are locked here so a
        // future edit that strips the anatomy fails the gate instead of silently rotting.
        const loadBearing = [
            'code-verification',
            'test-driven-development',
            'sys-debugging',
            'code-implementation',
            'spec-decomposition',
            'code-review',
            'sys-architecture',
            'brainstorm',
            'wayfinder',
        ];
        const sectionBody = (text: string, heading: string): string | null => {
            const start = text.indexOf(`\n## ${heading}\n`);
            if (start === -1) return null;
            const after = text.indexOf('\n## ', start + 1);
            return text.slice(start, after === -1 ? undefined : after);
        };
        const offenders: string[] = [];
        for (const skill of loadBearing) {
            const text = readFileSync(join(SKILLS_DIR, skill, 'SKILL.md'), 'utf8');
            const cr = sectionBody(text, 'Common Rationalizations');
            const rf = sectionBody(text, 'Red Flags');
            if (cr === null) {
                offenders.push(`${skill}: missing "## Common Rationalizations"`);
                continue;
            }
            if (rf === null) {
                offenders.push(`${skill}: missing "## Red Flags"`);
                continue;
            }
            // Data rows = pipe-rows minus the header row and the |---| separator row.
            const pipeRows = cr.split('\n').filter((l: string) => l.trim().startsWith('|'));
            const separators = pipeRows.filter((l: string) => /^\|[\s:|-]+\|?$/.test(l.trim())).length;
            const dataRows = pipeRows.length - separators - 1; // minus header row
            if (dataRows < 3) offenders.push(`${skill}: Common Rationalizations has ${dataRows} rows (need >= 3)`);
            const flagItems = rf.split('\n').filter((l: string) => l.trim().startsWith('- ')).length;
            if (flagItems < 3) offenders.push(`${skill}: Red Flags has ${flagItems} items (need >= 3)`);
        }
        expect(offenders).toEqual([]);
    });

    test('R47 — verification-before-completion rule exists and is referenced from verify/implement/test (0214 R2)', () => {
        // Universal honesty gate (0214 R2): a cross-cutting section generalizes Iron Law 7 to every
        // completion claim, carries a Red-Flags table, and is referenced from the pipeline verify
        // step plus at least the implement and test skills.
        const cc = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'cross-cutting.md'), 'utf8');
        expect(cc).toContain('## Verification Before Completion');
        expect(cc).toContain('Red Flags — an unverified claim');
        // The section carries a Red-Flags table (a "| ... | ... |" row beyond the header).
        const vbc = cc.slice(cc.indexOf('## Verification Before Completion'));
        const tableRows = vbc.split('\n').filter((l: string) => l.trim().startsWith('|'));
        expect(tableRows.length).toBeGreaterThanOrEqual(5); // header + separator + >= 3 red-flag rows

        const anchor = 'cross-cutting.md#verification-before-completion';
        for (const skill of ['code-verification', 'code-implementation', 'code-testing']) {
            const text = readFileSync(join(SKILLS_DIR, skill, 'SKILL.md'), 'utf8');
            expect(text, `${skill} must reference ${anchor}`).toContain(anchor);
        }
    });

    test('R48 — Wave 2 competencies + review enrichment landed (0214 R4/R5/R6)', () => {
        // R4: doubt-driven-development skill — five-step loop, artifact-not-claim rule, bounded stop,
        // doubt-theater red flag.
        const doubt = readFileSync(join(SKILLS_DIR, 'doubt-driven-development', 'SKILL.md'), 'utf8');
        for (const marker of ['CLAIM', 'EXTRACT', 'DOUBT', 'RECONCILE', 'STOP']) {
            expect(doubt, `doubt-driven-development must document the ${marker} step`).toContain(marker);
        }
        expect(doubt).toContain('artifact + contract');
        expect(doubt).toContain('NOT the claim');
        expect(doubt).toContain('3 cycles');
        expect(doubt.toLowerCase()).toContain('doubt theater');

        // R5: source-driven-development is the single sp owner; the two questions are distinguished.
        const source = readFileSync(join(SKILLS_DIR, 'source-driven-development', 'SKILL.md'), 'utf8');
        expect(source).toContain('single sp owner');
        // Both questions are numbered bold labels (structured markers), not free prose.
        expect(source).toContain('**Does the API exist?**');
        expect(source).toContain('**Am I using it correctly under its contract?**');
        // Overlap resolved: brainstorm delegates to the sp owner, not the external cc: skill.
        const brainstorm = readFileSync(join(SKILLS_DIR, 'brainstorm', 'SKILL.md'), 'utf8');
        expect(brainstorm).toContain('sp:source-driven-development');
        expect(brainstorm).not.toContain('cc:anti-hallucination');

        // R6: code-review references carry the five review-depth subsections, in sp vocabulary.
        const lenses = readFileSync(join(SKILLS_DIR, 'code-review', 'references', 'review-lenses.md'), 'utf8');
        for (const section of [
            '## Structural Remedies',
            '## Change Sizing',
            '## Honesty in Review',
            '## Dead-Code Hygiene',
            '## Dependency Discipline',
        ]) {
            expect(lenses, `review-lenses.md must contain "${section}"`).toContain(section);
        }
    });

    test('the docs rule family is citation-only — no HIGH/MEDIUM/LOW level half (ADR-138, task 1221)', () => {
        // The level rules (`cited-version-strings-confidence`, `cited-api-claims-confidence`,
        // `cited-high-confidence`) were retired: a model can write HIGH as easily as the claim, so
        // the level verified nothing. The anchor is the evidence. Patterns are read from the rule
        // file (the SSOT an author edits) rather than restated, so this test cannot drift from it.
        const rule = readFileSync(join(REPO_ROOT, 'config', 'rules', 'docs', 'sourced-api-claims.yaml'), 'utf8');
        const ids = [...rule.matchAll(/^\s+- id: (\S+)$/gm)].map((match) => match[1]);
        expect(ids).toEqual(['cited-version-strings', 'cited-api-claims']);
        expect(rule).not.toContain('(?:HIGH|MEDIUM|LOW)');
        expect(rule).not.toContain('\\\\bHIGH');
        expect(rule).toContain('sp-source-driven-development');

        const rawOf = (id: string): string => {
            const block = rule.slice(rule.indexOf(`- id: ${id}`));
            const raw = /pattern: "((?:[^"\\]|\\.)*)"/.exec(block)?.[1];
            expect(raw, `${id} must declare a pattern`).toBeTruthy();
            // This file's YAML double-quoted escapes are JSON-compatible (`\\` backslash, `\"` quote).
            return JSON.parse(`"${raw ?? ''}"`) as string;
        };
        const versions = new RegExp(rawOf('cited-version-strings'));
        const claims = new RegExp(rawOf('cited-api-claims'));

        // Anchor half: an uncited claim fires, a URL or path:line anchor silences it. A level token
        // is not an anchor.
        expect(versions.test('Depends on `@scope/pkg@1.4.2`.')).toBe(true);
        expect(versions.test('Depends on `@scope/pkg@1.4.2` (HIGH).')).toBe(true);
        expect(versions.test('Depends on `@scope/pkg@1.4.2` — packages/app/src/index.ts:42')).toBe(false);
        expect(claims.test('The endpoint was deprecated since 1.2.')).toBe(true);
        expect(claims.test('The option was removed in 2.0 (HIGH).')).toBe(true);
        expect(claims.test('The option was removed in 2.0 — see https://example.com/docs')).toBe(false);

        // Version-anchored widening (measured 2026-10-16) fires; a document's own version, a heading
        // section number and a `§` cross-reference (2026-10-12 audit) do not.
        expect(claims.test('Fixers landed since 0.3.4.')).toBe(true);
        expect(claims.test('The flag is stable since v1.2.')).toBe(true);
        expect(versions.test('version: 1.69.0')).toBe(false);
        expect(versions.test('### 1.0.1 Shared option registry')).toBe(false);
        expect(versions.test('See §1.2.1 for the split.')).toBe(false);

        // Rejected by measurement: plain declarations about this repo are not external claims.
        for (const line of [
            'The runner requires Bun.',
            'The schema supports `pause`.',
            '`--from` defaults to `operator`.',
            'Those files are no longer generated.',
            'The legacy key was replaced by a value table.',
            'The finding key was renamed to `phase`.',
            'The verb was removed in task 0452.',
            '`X` was removed in favour of `Y`.',
            'Usage rose from 32.6 to 205.4.',
            'Reads are up 3.2 points since 89.6.',
        ]) {
            expect(claims.test(line), line).toBe(false);
        }

        // Family policy: advisory only, out of every preset, and the historical-record excludes keep
        // their load-bearing trailing `/**` (a bare `dir*/` excludes nothing — measured 2026-10-12).
        for (const id of ids) expect(rule.slice(rule.indexOf(`- id: ${id}`))).toContain('severity: info');
        for (const glob of [
            'docs/tasks*/**',
            'docs/report*/**',
            'docs/dogfood/**',
            'docs/plans/**',
            'docs/analysis/**',
        ]) {
            expect(rule, `the exclude list must carry ${glob}`).toContain(`  - "${glob}"`);
        }
        const excludes = rule.slice(rule.indexOf('exclude:'), rule.indexOf('\nrules:'));
        for (const match of excludes.matchAll(/^\s+- "(.*)"$/gm)) {
            expect(match[1]?.endsWith('/**'), `${match[1]} must end with /**`).toBe(true);
        }
        const preCheck = readFileSync(join(REPO_ROOT, 'config', 'rules', 'recommended-pre-check.yaml'), 'utf8');
        expect(preCheck).not.toMatch(/^\s*-\s*docs\b/m);
        expect(preCheck).toContain('DO NOT ENABLE THIS LINE');
    });

    test('R49 — Wave 3 enrichment landed (0214 R7/R8/R9)', () => {
        // R7: sys-debugging hardening — untrusted error output, non-reproducible decision tree,
        // instrumentation keep/remove — with the feedback-loop-first Phase 1 unchanged.
        const debug = readFileSync(join(SKILLS_DIR, 'sys-debugging', 'SKILL.md'), 'utf8');
        expect(debug, 'Phase 1 must remain feedback-loop-first').toContain('### Phase 1 — Build the feedback loop');
        expect(debug).toContain('Error output is untrusted data');
        expect(debug).toContain('Non-reproducible bugs — the decision tree');
        expect(debug).toContain('Instrumentation — keep vs remove');

        // R8: decision-brief SSOT exists and is referenced from the three HITL sites.
        const brief = join(SKILLS_DIR, 'spur-dev', 'references', 'decision-brief.md');
        statSync(brief);
        const briefText = readFileSync(brief, 'utf8');
        expect(briefText).toContain('# Decision-Brief Format');
        expect(briefText.toLowerCase()).toContain('recommendation'); // recommendation is mandatory
        for (const [label, p] of [
            ['brainstorm', join(SKILLS_DIR, 'brainstorm', 'SKILL.md')],
            ['dev-refine (refine op)', join(SKILLS_DIR, 'spur-dev', 'references', 'dev-operations.md')],
            ['decomposition', join(SKILLS_DIR, 'spec-decomposition', 'references', 'decomposition.md')],
        ] as const) {
            expect(readFileSync(p, 'utf8'), `${label} must reference decision-brief.md`).toContain('decision-brief.md');
        }

        // R9: the four subagent disciplines are documented in all three surfaces.
        const disciplines = ['ledger', 'cheapest model', 'pre-judge the reviewer'];
        for (const p of [
            join(SKILLS_DIR, 'parallel-execution', 'SKILL.md'),
            join(AGENTS_DIR, 'super-planner.md'),
            join(SKILLS_DIR, 'spur-dev', 'references', 'execution-batch.md'),
        ]) {
            const text = readFileSync(p, 'utf8').toLowerCase();
            expect(text, `${p} must document subagent disciplines`).toContain('subagent execution disciplines');
            expect(text).toContain('file');
            for (const d of disciplines) expect(text, `${p} missing "${d}"`).toContain(d);
        }
    });

    test('R50 — architecture-upkeep survey + behavioral eval harness landed (0215 R1/R2)', () => {
        // R1: sys-architecture carries a survey OPERATION that emits a MARKDOWN report and reuses the
        // deep-module vocabulary by reference; a thin /sp:dev-arch command exists; dev-review is unchanged.
        const sysArch = readFileSync(join(SKILLS_DIR, 'sys-architecture', 'SKILL.md'), 'utf8');
        expect(sysArch).toContain('## Survey operation');
        expect(sysArch).toContain('MARKDOWN candidate report');
        expect(sysArch).toContain('- survey'); // operations: - survey
        statSync(join(SKILLS_DIR, 'sys-architecture', 'references', 'upkeep-survey.md'));
        const survey = readFileSync(join(SKILLS_DIR, 'sys-architecture', 'references', 'upkeep-survey.md'), 'utf8');
        expect(survey).toContain('never'); // never auto-refactor
        // The markdown-only constraint is carried by its bold bullet label, not the prose after it.
        expect(survey).toContain('**Markdown only.**');
        expect(survey).toContain('decision-method.md'); // reuse-by-reference, not restated
        statSync(join(PLUGIN_ROOT, 'commands', 'dev-arch.md'));
        // /sp:dev-review is unchanged — still the SECUA per-task diff review, not a survey.
        const devReview = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-review.md'), 'utf8');
        expect(devReview).toContain('SECUA');
        expect(devReview).not.toContain('survey');

        // R2: a behavioral eval harness exists with a free (deterministic) and paid (live) tier,
        // documented, with a separate `bun run eval` entry point that is not a *.test.ts file.
        // R2 (task 1175): the eval corpus and judge live under the plugin test owner; the runner is
        // repository tooling at scripts/commands/skill-eval.ts.
        const evalsDir = join(SKILLS_DIR, '..', 'tests', 'evals');
        for (const f of ['judge.ts', 'scenarios.ts', 'judge.test.ts', 'README.md']) {
            statSync(join(evalsDir, f));
        }
        statSync(join(REPO_ROOT, 'scripts', 'commands', 'skill-eval.ts'));
        const evalReadme = readFileSync(join(evalsDir, 'README.md'), 'utf8');
        expect(evalReadme.toLowerCase()).toContain('free');
        expect(evalReadme.toLowerCase()).toContain('paid');
        expect(evalReadme).toContain('bun run eval');
        const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
            scripts: Record<string, string>;
        };
        expect(pkg.scripts.eval, 'package.json must expose a separate `eval` entry point').toBe(
            'bun scripts/spur-dev.ts skill-eval',
        );
        // The live/paid tier runner is a standalone script, NOT a test file — so the default suite
        // never picks it up (D4: behavioral evals do not entangle the always-on structural suite).
        expect(pkg.scripts.eval).not.toContain('.test.ts');
    });

    test('R51 — wayfinder skill anatomy + dev-find --lens way worktree entry (task 0216 R1/R2/R5)', () => {
        // R1: wayfinder SKILL.md exists with full anatomy.
        const wayfinder = readFileSync(join(SKILLS_DIR, 'wayfinder', 'SKILL.md'), 'utf8');
        for (const section of [
            '## Overview',
            '## When to Use',
            '## Process',
            '## Common Rationalizations',
            '## Red Flags',
            '## Verification',
        ]) {
            expect(wayfinder, `wayfinder SKILL.md must contain "${section}"`).toContain(section);
        }

        // Core wayfinding concepts expressed in sp vocabulary — no vendor tracker references.
        expect(wayfinder).toContain('spur feature');
        expect(wayfinder).toContain('spur task');
        expect(wayfinder).toContain('## Not yet specified');
        expect(wayfinder).toContain('## Out of scope');
        expect(wayfinder).toContain('## Destination');
        expect(wayfinder).toContain('## Decisions so far');
        expect(wayfinder).toContain('spur task update');
        // I7/0906 R1/R3: the tagging recipe is the frontmatter field write — `tags` is
        // not a body section, and the POSIX-sh-safe form is what CLI-only consumers run.
        expect(wayfinder).toContain('spur feature update <id> --field tags --value wayfinder-map');
        expect(wayfinder).not.toContain('--section tags');
        expect(wayfinder).not.toContain('GitHub issue');
        expect(wayfinder).not.toContain('wayfinder:map');
        expect(wayfinder).not.toContain('issue tracker');

        // R2: brainstorm never charts — its scope check stops and recommends /sp:dev-find-way.
        const brainstorm = readFileSync(join(SKILLS_DIR, 'brainstorm', 'SKILL.md'), 'utf8');
        expect(brainstorm).toContain('## Scope Check');
        expect(brainstorm).toContain('/sp:dev-find --lens way');
        expect(brainstorm).not.toContain('sp:wayfinder');

        // R3: wayfinding has its own command; dev-brainstorm is generic. Isolation is always
        // worktree + branch — never a branch switch in a shared tree.
        const devBrainstorm = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-brainstorm.md'), 'utf8');
        expect(devBrainstorm).not.toContain('--wayfind');
        expect(devBrainstorm).not.toContain('sp:wayfinder');
        // 1391: the scope-check exit names the merged command, not the one-release redirect.
        expect(devBrainstorm).toContain('/sp:dev-find --lens way');
        expect(devBrainstorm).not.toContain('/sp:dev-find-way');
        // 1476: the way lens (worktree preamble included) lives on dev-find.
        const devFindWay = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-find.md'), 'utf8');
        expect(devFindWay).toContain('Skill(skill="sp:wayfinder"');
        expect(devFindWay).toContain('--worktree');
        expect(devFindWay).toContain('--wrap');
        expect(wayfinder).toContain('**Worktree first.**');
        expect(wayfinder).not.toContain('git checkout -b wayfind/');

        // R4: "work through the map" operational mode is documented in wayfinder.
        expect(wayfinder).toContain('### Work Through the Map');
        expect(wayfinder).toContain('Never resolve more than one ticket per session');

        // R5: wayfinder carries the anti-rationalization anatomy (checked by R46 load-bearing list).
        // No vendors/ reference anywhere in the shipped files (checked by R20).
    });

    test('R52 — dev-next command wires to sp:next-router skill with routing-table reference (task 0275)', () => {
        // Command is a thin Skill() wrapper — the pass-through principle (README) forbids domain
        // logic in commands, so the wiring string + file existence is the structural contract.
        const command = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-next.md'), 'utf8');
        expect(command).toContain('Skill(skill="sp:next-router", args="$ARGUMENTS")');
        // Exact stop/plan message ids (0272 R3) — all prefixed `dev-next:`. Thin-wrapper world
        // (0308): the literal templates live in the router skill's messages reference.
        const messages = readFileSync(join(SKILLS_DIR, 'next-router', 'references', 'messages.md'), 'utf8');
        for (const id of ['U1', 'U2', 'U3', 'U4', 'U-HITL', 'U-GUARD', 'P1', 'P2', 'P3', 'W-FULL']) {
            expect(messages, `messages.md must document message ${id}`).toContain(`### ${id} `);
            expect(messages).toContain('dev-next:');
        }

        const skill = readFileSync(join(SKILLS_DIR, 'next-router', 'SKILL.md'), 'utf8');
        const frontmatter = skill.split('---')[1] ?? '';
        expect(frontmatter).toContain('name: next-router');
        // Platform Notes for non-Claude platforms (read SKILL + spur --json; no Skill() required).
        expect(skill).toContain('## Platform Notes');

        const table = readFileSync(join(SKILLS_DIR, 'next-router', 'references', 'routing-table.md'), 'utf8');
        for (const marker of ['TABLE A', 'TABLE B', 'TABLE C', 'Non-routes', 'frontier']) {
            expect(table, `routing-table.md must contain ${marker}`).toContain(marker);
        }
    });

    test('R53 — skills carry prompts only; scripts/tests live at plugin level (ADR-031)', () => {
        // The prompts-vs-code split: a skill directory holds SKILL.md + prompt-side companions
        // (references/, agents/, examples/) — never executable trees. Embedded scripts/tests
        // re-created a second layout convention twice (daily-summary, dogfood-testing) before the
        // split; this guard fails the moment a skill dir grows one again.
        const offenders: string[] = [];
        for (const skill of skillDirs) {
            for (const forbidden of ['scripts', 'tests']) {
                try {
                    statSync(join(SKILLS_DIR, skill, forbidden));
                    offenders.push(`skills/${skill}/${forbidden}/`);
                } catch {
                    // absent — expected
                }
            }
        }
        expect(offenders).toEqual([]);

        // Plugin-level trees exist and pair by skill name: scripts/<skill>/ code is exercised by
        // tests/<skill>/ (coverage gate alone can't prove the suite sits in the right tree).
        const scriptDirs = readdirSync(join(PLUGIN_ROOT, 'scripts'), { withFileTypes: true })
            .filter((e) => e.isDirectory() && !e.name.startsWith('.')) // host-tool dirs (e.g. .claude) are not skill trees
            .map((e) => e.name);
        const testsDir = join(PLUGIN_ROOT, 'tests');
        const missingSuite: string[] = [];
        for (const name of scriptDirs) {
            try {
                statSync(join(testsDir, name));
            } catch {
                missingSuite.push(`scripts/${name}/ has no tests/${name}/ suite`);
            }
        }
        expect(missingSuite).toEqual([]);
    });

    test('R54 — J4 execution-efficiency guardrails are discoverable and source-grounded (0379)', () => {
        const testingSkill = readFileSync(join(SKILLS_DIR, 'code-testing', 'SKILL.md'), 'utf8');
        expect(testingSkill).toContain('references/test-loop-breaker.md');
        expect(testingSkill).toContain('references/test-output-discipline.md');

        const loopBreaker = readFileSync(
            join(SKILLS_DIR, 'code-testing', 'references', 'test-loop-breaker.md'),
            'utf8',
        );
        for (const marker of [
            'After two identical failure signatures',
            'falsifiable hypothesis',
            'Make one source or test edit',
            'Hard cap: three executions',
            'must not exceed five test executions',
        ]) {
            expect(loopBreaker).toContain(marker);
        }

        const outputDiscipline = readFileSync(
            join(SKILLS_DIR, 'code-testing', 'references', 'test-output-discipline.md'),
            'utf8',
        );
        expect(outputDiscipline).toContain('--reporter=dots');
        expect(outputDiscipline).toContain('--test-name-pattern');
        expect(outputDiscipline).toContain('set -o pipefail');
        expect(outputDiscipline).toContain(['$', '{PIPESTATUS[0]}'].join(''));
        expect(outputDiscipline).toContain('$pipestatus[1]');
        expect(outputDiscipline).toContain('exit "$test_status"');
        // Token-budget prose pin deleted as redundant — the mechanisms asserted above
        // (--reporter=dots, --test-name-pattern) are what enforce the budget.

        const sectionEditing = readFileSync(
            join(SKILLS_DIR, 'spur-cli', 'references', 'tasks', 'section-editing.md'),
            'utf8',
        );
        expect(sectionEditing).toContain('l3-guard-cheatsheet.md');
        const cheatSheet = readFileSync(
            join(SKILLS_DIR, 'spur-cli', 'references', 'tasks', 'l3-guard-cheatsheet.md'),
            'utf8',
        );
        for (const marker of [
            'backlog → todo → wip → testing → done',
            'Solution: `file:line`',
            'Review: populated P1–P4 table',
            'Verdict artifact',
            'Canonical section names',
        ]) {
            expect(cheatSheet).toContain(marker);
        }

        const spine = readFileSync(join(SKILLS_DIR, 'spur-dev', 'SKILL.md'), 'utf8');
        expect(spine).toContain('references/section-batching.md');
        const batching = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'section-batching.md'), 'utf8');
        // F92 0593 R2: trio section-batching is removed — the protocol is one writer per
        // evidence section, and writes are sequenced against the runtime contract.
        expect(batching.indexOf('Stage complete, body-only')).toBe(-1);
        expect(batching).toContain('| `## Solution` | **implement**');
        expect(batching).toContain('| `## Review` | **review coordinator**');
        expect(batching).toContain('| `## Testing` | **`spur task record`**');
        expect(batching).toContain('spur task sections <wbs> list --json');
        expect(batching).toContain('spur task check <wbs> --json');

        const pipeline = readFileSync(join(WORKFLOWS_DIR, 'task-pipeline.yaml'), 'utf8');
        expect(pipeline).toContain('normal: backlog → todo → wip → testing → done');
        expect(pipeline).toContain('wip → testing:  spur task check <wbs>');
        expect(pipeline).toContain('testing → done: spur task check <wbs> --as done');

        const debugging = readFileSync(join(SKILLS_DIR, 'sys-debugging', 'SKILL.md'), 'utf8');
        // Heading is the structured marker; the sentence pin below it was redundant.
        expect(debugging).toContain('### Source before git state');

        const sectionMatrix = readFileSync(join(REPO_ROOT, 'config', 'tasks', 'section-matrix.yaml'), 'utf8');
        const metaMatrix = sectionMatrix.slice(
            sectionMatrix.indexOf('  meta:'),
            sectionMatrix.indexOf('  brainstorm:'),
        );
        expect(metaMatrix).toContain('Root Cause');
    });
    test('R55 - every sp: skill declared in agent frontmatter resolves to a skill directory (0389 R6)', () => {
        // Agent frontmatter `skills:` lists sp:<name> skills the agent may invoke at runtime. A
        // dangling declaration (e.g. sp:anti-hallucination, which ships under the cc: plugin, or a
        // non-existent sp:tasks) is a silent mis-route. R16b guards sp: references in body text but
        // only flags spur-/code-/sys-/spec-/expert- prefixed names; frontmatter skills: entries use
        // bare names (anti-hallucination, tasks) that R16b skips. This assertion parses the skills:
        // field directly and resolves each sp: entry to a directory under skills/.
        const offenders: string[] = [];
        for (const file of readdirSync(AGENTS_DIR).filter((f: string) => f.endsWith('.md'))) {
            const text = readFileSync(join(AGENTS_DIR, file), 'utf8');
            const frontmatter = text.split('---')[1] ?? '';
            const skillsLine = frontmatter.match(/^skills:\s*\[(.*)\]/m)?.[1] ?? '';
            for (const match of skillsLine.matchAll(/\bsp:([a-z][a-z0-9-]+)\b/g)) {
                const name = match[1];
                if (name === undefined) continue;
                if (!skillDirs.includes(name)) {
                    offenders.push(`${file} -> sp:${name}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });
    test('R56 - four-agent build/orchestration split is non-overlapping (0391)', () => {
        // H6 inversion: super-planner owns batch orchestration; super-coder owns build competencies;
        // super-reviewer owns review; expert-spur owns corpus CLI. No agent may cross into another's
        // core competency in a way that re-blends the split.
        const planner = readFileSync(join(AGENTS_DIR, 'super-planner.md'), 'utf8');
        const coder = readFileSync(join(AGENTS_DIR, 'super-coder.md'), 'utf8');
        const reviewer = readFileSync(join(AGENTS_DIR, 'super-reviewer.md'), 'utf8');
        const spur = readFileSync(join(AGENTS_DIR, 'expert-spur.md'), 'utf8');

        // All four agent files exist and are non-empty.
        expect(planner.length).toBeGreaterThan(0);
        expect(coder.length).toBeGreaterThan(0);
        expect(reviewer.length).toBeGreaterThan(0);
        expect(spur.length).toBeGreaterThan(0);

        // Non-overlap: build agent does not reference the batch SSOT; planner does not declare a
        // build competency skill; reviewer owns verification; spur owns the CLI facade.
        expect(coder).not.toContain('execution-batch.md');
        expect(planner).not.toContain('sp:code-implementation');
        expect(reviewer).toContain('sp:code-verification');
        expect(spur).toContain('sp:spur-cli');
        // AC1 mutual-exclusivity for the other two agents: reviewer must declare it never
        // implements a fix (does not cross into build); spur must declare it never drives the
        // planning/execution lifecycle (does not cross into orchestration). Without these, a
        // future edit could drop the boundary text and re-blend the four-way split with no
        // structural signal - the same failure mode R56 exists to prevent for coder/planner.
        expect(reviewer).toContain('Never implement a fix');
        expect(spur).toContain('Never drive the planning/execution lifecycle');

        // Planner owns the batch driver loop (references execution-batch.md); coder owns build
        // competencies (references the four competency skills).
        expect(planner).toContain('execution-batch.md');
        expect(coder).toContain('sp:code-implementation');
        expect(coder).toContain('sp:sys-architecture');
        expect(coder).toContain('sp:code-testing');
        expect(coder).toContain('sp:sys-debugging');

        // R3 / AC "Polling stays out of the planner body": the spur workflow trace polling loop
        // lives in the command/script layer, not as agent reasoning. Assert the planner explicitly
        // delegates polling to the script layer (positive contract) and names it as transport, not
        // reasoning. Without this, a future edit could inline a poll loop into the planner body and
        // no structural test would catch the re-blend.
        expect(planner).toContain('script layer');
        expect(planner).toContain('not planner reasoning');
        // The build agent must not describe a poll loop either.
        expect(coder).not.toMatch(/spur workflow trace/);

        // R5 / AC "Routing frontmatter matches the new charters": each agent's frontmatter
        // description must carry its own triggers and drop the other's, so the routing layer
        // selects correctly. Extract the description field from the frontmatter block.
        const fm = (file: string) => file.split('---')[1] ?? '';
        const plannerDesc = fm(planner).toLowerCase();
        const coderDesc = fm(coder).toLowerCase();
        // Planner description carries orchestration triggers, not build triggers.
        expect(plannerDesc).toMatch(/run all tasks|drive the batch|dev-run --all|execution orchestration/);
        expect(plannerDesc).not.toMatch(/\bimplement\b|\bwrite the code\b|\bdebug this\b/);
        // Coder description carries build triggers, not orchestration triggers.
        expect(coderDesc).toMatch(/\bimplement\b|\bwrite the code\b|\bfix this bug\b|\bdebug\b/);
        expect(coderDesc).not.toMatch(/run all tasks|drive the batch|dev-run --all/);

        // R7 / AC "cite the shared housekeeping and dispatch-surface references": both agents cite
        // the done-time housekeeping reference and the dispatch-surface reference by path.
        for (const [label, text] of [
            ['super-planner', planner],
            ['super-coder', coder],
        ] as const) {
            expect(text, `${label} must cite done-housekeeping.md`).toContain('done-housekeeping.md');
            expect(text, `${label} must cite dispatch-surface.md`).toContain('dispatch-surface.md');
        }

        // Positive charter ownership (AC "non-overlapping and correctly named"): planner owns
        // product/project management + execution orchestration; coder owns the build competencies.
        expect(planner.toLowerCase()).toContain('product');
        expect(planner.toLowerCase()).toContain('project management');
        expect(planner.toLowerCase()).toContain('orchestration');

        // 0821 / feature I21: expert-spur binds the spur-* skills and stays a corpus agent. The
        // charter widens (composer + doctor); the boundary does not: no batch driving, recurring
        // loop, or coordination dispatch duty; loops and coordination hand off to sp:super-planner
        // or a workflow; `spur agent loop` is a forbidden surface across all three
        // artifact-composition surfaces (the `spur team` noun was removed at the G64 cutover).
        const composer = readFileSync(join(SKILLS_DIR, 'spur-composer', 'SKILL.md'), 'utf8');
        const doctor = readFileSync(join(SKILLS_DIR, 'spur-doctor', 'SKILL.md'), 'utf8');

        // The frontmatter binds exactly the three spur-* skills.
        expect(fm(spur)).toContain('skills: [sp:spur-cli, sp:spur-composer, sp:spur-doctor]');
        // The lifecycle line stays verbatim beside the widened charter (R56 invariant).
        expect(spur).toContain('Never drive the planning/execution lifecycle');
        // One bounded campaign per dispatch: no batch-driving, recurring-loop or coordination duty.
        expect(spur).toContain('One bounded campaign per dispatch');
        expect(spur).toContain('not a coordinator, and not a');
        expect(spur).toContain('no batch driving, no recurring loops, no coordination dispatch');
        expect(spur).toContain('## Hand-offs');
        // Loops and coordination hand off to super-planner or a workflow; the forbidden surfaces
        // are named as forbidden in all three artifact-composition surfaces.
        expect(spur).toContain('hand off to `sp:super-planner` or a workflow');
        for (const [label, text] of [
            ['expert-spur', spur],
            ['spur-composer', composer],
            ['spur-doctor', doctor],
        ] as const) {
            expect(text, `${label} must name sp:super-planner as the loop/coordination owner`).toContain(
                'sp:super-planner',
            );
            expect(text, `${label} must forbid \`spur agent loop\``).toContain('`spur agent loop`');
        }
    });
});

// ─── (R57) task 0486 — conflict-finding authority-aware audit capability ─────

describe('task 0486 — conflict-finding authority-aware audit capability', () => {
    test('R57 — skill, four reference rulebooks, and the dev-find --lens conflict entry exist and delegate correctly', () => {
        const skillDir = join(SKILLS_DIR, 'conflict-finding');
        const skill = readFileSync(join(skillDir, 'SKILL.md'), 'utf8');
        // 1476: the conflict lens lives on dev-find (the dev-find-conflict redirect is gone).
        const command = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-find.md'), 'utf8');

        // Skill SSOT + the four reference rulebooks (authority, comparison, finding contract, remediation).
        for (const ref of [
            'authority-resolution.md',
            'comparison-protocol.md',
            'finding-contract.md',
            'remediation-routing.md',
        ]) {
            statSync(join(skillDir, 'references', ref));
        }

        // Thin wrapper delegates semantic logic to the skill SSOT (ADR-023/032); carries the frozen surface.
        expect(command).toContain('Skill(skill="sp:conflict-finding", args="$ARGS_WITHOUT_LENS")');
        expect(command).toContain('--pillar');
        expect(command).toContain('--mode');
        expect(command).toContain('--resolve');
        expect(command).toContain('--json');

        // The four-pillar scope + the audit-only invariant live in the skill.
        expect(skill).toContain('four pillars');
        expect(skill).toContain('source');
        expect(skill).toContain('task files');
        expect(skill).toContain('feature files');
        expect(skill).toContain('authority');
        // Audit-only guard: without --resolve, no mutation; --resolve opens a confirmation workflow.
        expect(skill).toContain('--resolve');
        expect(skill.toLowerCase()).toContain('read-only');
    });
});

// ─── (task 0510) feature-E batch-run lessons: preflight, matrix, metadata-only ──

describe('task 0510 — batch-run hardening (feature preflight, changed-path matrix, metadata-only host)', () => {
    const executionBatch = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'execution-batch.md'), 'utf8');
    const codeImpl = readFileSync(join(SKILLS_DIR, 'code-implementation', 'SKILL.md'), 'utf8');
    const crossCutting = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'cross-cutting.md'), 'utf8');
    // 1390: the batch surface (and its feature preflight contract) is `dev-run --all`.
    const devRunall = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-run.md'), 'utf8');
    const devOps = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'dev-operations.md'), 'utf8');

    test('R2 — feature-derived strict preflight runs before task resolution and aborts on failure', () => {
        // The strict check must be declared before any task-list resolution / freeze.
        expect(executionBatch).toContain('feature check <id> --strict --json');
        expect(executionBatch).toContain('before any task-list resolution, freeze');
        expect(executionBatch).toContain('before `task list`');
        // Abort shape: verdict aborted, zero attempted tasks, structured findings.
        expect(executionBatch).toContain('verdict `aborted`, zero attempted');
        // Non-feature exclusion: explicit/status/ready selectors add no check.
        expect(executionBatch).toContain('Explicit WBS lists, status pseudo-lists, and `ready` selectors add no');
        // Operator projections carry the same contract.
        expect(devRunall).toContain('feature check <id> --strict --json');
        expect(devRunall).toContain('aborts the batch with verdict `aborted`');
        expect(devOps).toContain('feature check <id> --strict --json');
    });

    test('R3 — changed-path matrix pins dependency direction and the conditional parity limit', () => {
        // Dependency direction domain → app → CLI is literal in the matrix rows.
        expect(codeImpl).toContain('| `packages/domain/src/**` public type/query |');
        expect(codeImpl).toContain('| `packages/app/src/**` public service/type |');
        expect(codeImpl).toContain('| `apps/cli/src/**` |');
        expect(codeImpl).toContain('| shared plugin flag/command/reference |');
        // Downstream consumers named (affected app service test, affected CLI command test).
        expect(codeImpl).toContain('affected app service test; affected CLI command test');
        expect(codeImpl).toContain('affected app test; affected CLI command test');
        // Typecheck surface: `bun run --filter <workspace> typecheck`.
        expect(codeImpl).toContain('bun run --filter <workspace> typecheck');
        // Parity suite only for shared flag surface changes — the conditional limit.
        expect(codeImpl).toContain('flag-contract-parity.test.ts');
        expect(codeImpl).toContain('when the shared flag surface changes');
        // Never a full project check inside implement.
        expect(codeImpl).toContain('never authorizes `spur self exec check`');
        // The matrix is linked from the targeted-test-first guidance.
        expect(crossCutting).toContain('changed-path matrix');
    });

    test('R5 — host controller projections are metadata-only on the green path and bounded on failure', () => {
        expect(executionBatch).toContain('Metadata-only host controller');
        // task-show projection shape.
        expect(executionBatch).toContain('{wbs, status, dependencies, feature_id}');
        // trace observation projection shape (task 0930 corrected the run-level jq defect).
        expect(executionBatch).toContain('.run | {runId, status, startedAt}');
        // Failure reads are bounded — never re-stream a whole trace to summarize status.
        expect(executionBatch).toContain('never streams or re-reads a full trace');
        // task 0508 native-subagent dispatch is preserved, not replaced by a cache/parser.
        expect(executionBatch).toContain("task 0508's dispatch contract is preserved unchanged");
    });
});

describe('task 0519 — idea-pipeline planning guidance names canonical artifacts and conditional handoff', () => {
    const guidance = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'planning-workflow.md'), 'utf8');

    test('Step 5.6 documents the run-scoped artifacts by canonical name', () => {
        const step = guidance.slice(guidance.indexOf('## Step 5.6'));
        // The four dogfood findings map to artifacts the guidance must name: Goal/Scope intent
        // files, the design-review feedback file, the order sidecar, and the handoff report.
        for (const artifact of [
            'idea-goal.md',
            'idea-scope.md',
            'idea-design-review.md',
            'idea-task-order.json',
            'idea-batch-create-result.json',
            'idea-handoff.md',
        ]) {
            expect(step, `planning-workflow Step 5.6 must name ${artifact}`).toContain(artifact);
        }
    });

    test('guidance pins the goal/scope and design-review contracts without shell logic', () => {
        const step = guidance.slice(guidance.indexOf('## Step 5.6'));
        // Contract prose (not commands): Goal is intent only; Scope carries boundaries; the
        // review artifact has fixed headings; rejected designs record operator feedback; the
        // revision reconciles invalidated AC through the corpus CLI; design exit re-checks.
        expect(step).toContain('Goal is intent only');
        expect(step).toContain('in-scope and out-of-scope');
        expect(step).toContain('## Proposed design');
        expect(step).toContain('## Operator feedback');
        expect(step).toContain('## Reconciliation');
        expect(step).toContain('spur feature update <id> --section');
        expect(step).toContain('"Acceptance Criteria" --from-file <file>');
        expect(step).toContain('spur feature check <id>');
    });

    test('guidance names the ordering sidecar and the conditional recommendation', () => {
        const step = guidance.slice(guidance.indexOf('## Step 5.6'));
        // 0518: ordering is applied via `spur task deps`; the roster is refreshed; the report
        // carries exactly ONE next command — refineall when any task is unready, runall otherwise.
        expect(step).toContain('depends_on_names');
        expect(step).toContain('spur task deps <wbs> set');
        expect(step).toContain('spur feature refresh --feature <id> --json');
        expect(step).toContain('spur task check <wbs> --json');
        expect(step).toContain('exactly **one** next command');
        expect(step).toContain('/sp:dev-refine --all --feature <id> --auto --depth ready');
        expect(step).toContain('otherwise `/sp:dev-run --all --feature <id> --auto`');
    });
});

describe('environment-lens single source of truth (task 0686 / R44-adjacent)', () => {
    // R1: exactly one mapping file owns the seven canonical retro names. Any other shipped
    // markdown enumerating all seven creates a second table to keep in sync.
    const SEVEN = [
        'navigation',
        'automated checks',
        'coding standards',
        'AGENTS.md placement',
        'tool economy',
        'no-ops',
        'information access',
    ];
    const mdFiles = walk(PLUGIN_ROOT, (p) => p.endsWith('.md'));
    const enumeratingAllSeven = mdFiles.filter((p) => {
        const text = readFileSync(p, 'utf8');
        return SEVEN.every((name) => text.includes(name));
    });

    test('exactly one shipped markdown lists all seven canonical names — the mapping itself', () => {
        expect(enumeratingAllSeven).toEqual([join(PLUGIN_ROOT, 'references', 'environment-lens.md')]);
    });

    test('both projection references link the mapping and do not restate its table', () => {
        const projections = ['dogfood-testing', 'history-anatomy'].map((s) => join(SKILLS_DIR, s, 'references'));
        for (const dir of projections) {
            const files = readdirSync(dir).filter((f) => ['report-template.md', 'report-contract.md'].includes(f));
            expect(files.length).toBeGreaterThanOrEqual(1);
            for (const f of files) {
                const text = readFileSync(join(dir, f), 'utf8');
                expect(text).toContain('../../../references/environment-lens.md');
                // The projection defers to the mapping — it may name one or two categories
                // inline, never the full seven-name enumeration.
                expect(SEVEN.every((name) => text.includes(name))).toBe(false);
            }
        }
    });

    test('no skill body restates the seven-name table (R44 stays the byte-budget owner)', () => {
        for (const skill of ['dogfood-testing', 'history-anatomy', 'issue-finding']) {
            const body = readFileSync(join(SKILLS_DIR, skill, 'SKILL.md'), 'utf8');
            expect(SEVEN.every((name) => body.includes(name))).toBe(false);
        }
    });

    // R5/R8/R9: the classification and mutation boundaries are contract prose with no runtime
    // parser behind them, so they regress silently unless pinned here. Each assertion names the
    // clause an AC depends on, not the whole paragraph.
    test('dogfood report-template pins the proposal-only, classification, and check-first clauses', () => {
        const text = readFileSync(join(SKILLS_DIR, 'dogfood-testing', 'references', 'report-template.md'), 'utf8');
        // R5 — environment findings are never a bounded-fix mutation target; class, not path, decides.
        expect(text).toContain('never `Edit` or `Write`');
        expect(text).toContain('Class, not the cited file path, decides whether bounded fix may mutate.');
        // R8 — navigation / dead instructions are environment, and coding standards route to review.
        expect(text).toMatch(/navigation friction and dead always-loaded instructions are likewise `environment`/);
        expect(text).toMatch(
            /`sp:code-verification`, `sp:code-review`, or pipeline review\) — never the implementer skill/,
        );
        // R9 — the recommended action is a gate, not another always-loaded sentence.
        expect(text).toMatch(
            /proposes a new-or-tighter automated check — never another sentence in an\s+always-loaded steering file/,
        );
    });

    // R7: history-anatomy section 9 stays proposal-only and names the four projected fields.
    test('history-anatomy report-contract pins the section 9 projected-candidate fields', () => {
        const text = readFileSync(join(SKILLS_DIR, 'history-anatomy', 'references', 'report-contract.md'), 'utf8');
        for (const field of ['owner surface:', 'expected impact:', 'verification method:', 'reversibility:']) {
            expect(text).toContain(field);
        }
        expect(text).toContain('no applied change, no diff, and no command the report claims to have run');
    });

    test('history-anatomy rubrics pin the recurring false-positive guards (1339)', () => {
        const contract = readFileSync(join(SKILLS_DIR, 'history-anatomy', 'references', 'report-contract.md'), 'utf8');
        const operations = readFileSync(join(SKILLS_DIR, 'history-anatomy', 'references', 'operations.md'), 'utf8');
        for (const text of [contract, operations]) {
            expect(text).toContain('coverage:spur-task-check:verified-outcome-absent');
            expect(text).toMatch(/zero denominator/i);
            expect(text).toMatch(/model (?:change|switch)/i);
            expect(text).toContain('source finding:');
        }
        const design = readFileSync(join(REPO_ROOT, 'docs', 'design', 'history-anatomy.md'), 'utf8');
        expect(design).toContain('finding-retired-key:');
        expect(design).toContain('projected-candidate-without-source-finding:');
    });
});

/**
 * Task 0786 — canonical capability guidance matches shipped behavior (audit F-08).
 *
 * Three canonical projections had drifted from their owners: expert-spur mandated a routine
 * post-batch corpus sweep (constitution T11 makes affected-input checks the ordinary path and
 * reserves the explicit `--corpus` audit for checker-policy changes, T10); the task reference
 * claimed `record` never transitions to `done` (TaskRecordService supports a guarded PASS-only
 * done with auto run-link, 0436 R4); the gate checklist described a synthetic docs PASS stub
 * (docs-pipeline verify is measured read-only verification, fail-closed on missing/non-PASS).
 * These assertions fail against the stale text so the drift cannot silently return.
 */
describe('task 0786 — canonical capability guidance matches T10/T11, guarded record-done, and measured docs verification', () => {
    test('expert-spur post-batch obligation is affected-input checks (T11), not a corpus sweep', () => {
        const text = readFileSync(join(AGENTS_DIR, 'expert-spur.md'), 'utf8');
        // The stale sweep mandate and its report field are gone.
        expect(text).not.toContain('spur task check --corpus --json` once');
        expect(text).not.toContain('refresh/corpus sweep');
        // Ordinary batch writes check changed documents + linked evidence; the explicit
        // unsuppressed audit stays reserved for checker-policy changes (T10).
        expect(text).toContain('affected-input checks');
        expect(text).toContain('required linked evidence');
        expect(text).toContain('checker-policy changes (T10)');
        // The report names the scoped validation with explicit T10 applicability.
        expect(text).toContain('scoped validation');
        expect(text).toContain('T10');
    });

    test('tasks.md documents record --transition done as guarded, not forbidden', () => {
        const text = readFileSync(join(SKILLS_DIR, 'spur-cli', 'references', 'tasks.md'), 'utf8');
        // The categorical never-done claim is gone.
        expect(text).not.toContain('never transitions to `done`');
        // The affirmative contract: PASS required, auto-walk, run-link, non-PASS errors.
        expect(text).toContain('`--transition done` is a **guarded** completion path');
        expect(text).toContain('requires a PASS verdict');
        expect(text).toContain('auto-creates the pipeline run-link');
        expect(text).toContain('non-PASS verdict to\n  `done` errors');
    });

    test('gate-checklists.md requires measured docs verification, not a synthetic PASS stub', () => {
        const text = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'gate-checklists.md'), 'utf8');
        expect(text).not.toContain('docs PASS stub');
        expect(text).toContain('read-only measured verification');
        expect(text).toContain('`.spur/run/<wbs>-verdict.json`');
        expect(text).toContain('missing or non-PASS evidence is a refusal');
    });
});

// ─── (task 0820 / feature I21 / ADR-114) spur-composer + spur-doctor skills ──

describe('task 0820 — spur-composer and spur-doctor skills compose, evaluate and evolve spur artifacts', () => {
    const composerPath = join(SKILLS_DIR, 'spur-composer', 'SKILL.md');
    const doctorPath = join(SKILLS_DIR, 'spur-doctor', 'SKILL.md');
    const composer = readFileSync(composerPath, 'utf8');
    const doctor = readFileSync(doctorPath, 'utf8');
    const operations = readFileSync(join(SKILLS_DIR, 'spur-cli', 'references', 'workflows', 'operations.md'), 'utf8');
    const fitTuning = readFileSync(
        join(SKILLS_DIR, 'spur-cli', 'references', 'workflows', 'workflow-fit-and-tuning.md'),
        'utf8',
    );

    test('R1 — spur-composer exists, covers the five nouns, and links sp:spur-cli instead of restating it', () => {
        statSync(composerPath);
        for (const row of ['| task |', '| feature |', '| rule |', '| workflow |', '| agent spec |']) {
            expect(composer, `composer must cover ${row}`).toContain(row);
        }
        for (const method of ['catalog selection', 'Composition ladder', 'Rule tuning loop']) {
            expect(composer, `composer must own its ${method} section`).toContain(method);
        }
        // Link, never restate: the facade and the taught tuning reference are linked by path.
        expect(composer).toContain('../spur-cli/SKILL.md');
        expect(composer).toContain('workflow-fit-and-tuning.md');
        // Loops route to super-planner; the forbidden surfaces are named as forbidden; agent
        // specs are reached only through the --specs verbs.
        expect(composer).toContain('sp:super-planner');
        expect(composer).toContain('`spur agent loop`');
        expect(composer).toContain('spur agent status');
    });

    test('R6 — the composition ladder gates every step on validate + dry-run; shared needs recorded consent', () => {
        expect(composer).toContain('`spur workflow validate`');
        expect(composer).toContain('`spur workflow run --dry-run`');
        expect(composer).toContain('| ephemeral |');
        expect(composer).toContain('`.spur/workflows/<name>.yaml`');
        // The shared row still names its repository location, without the shipped config path literal.
        expect(composer).toContain("the spur repository's shipped shared workflow layer");
        expect(composer).toContain('recorded operator consent');
        expect(composer).toContain('build:bundle');
    });

    test('R7 — rule tuning starts from rule trace evidence and ends with validate + re-run', () => {
        expect(composer).toContain('`spur rule trace <runId> --json`');
        expect(composer).toContain('`spur rule validate`');
        expect(composer).toContain('`spur rule run`');
        expect(composer).toContain('references/rules/fine-tuning.md');
        // Tuning starts from evidence, never from a guess.
        expect(composer).toContain('Start from trace evidence');
    });

    test('R2 — spur-doctor exists, diagnoses artifacts not runtime environments, and names evidence per noun', () => {
        statSync(doctorPath);
        const fm = doctor.split('---')[1] ?? '';
        expect(fm).toContain('not runtime environments');
        expect(fm).toContain('spur agent doctor');
        const evidence: Array<[string, string]> = [
            ['task', 'spur task check'],
            ['feature', 'spur feature check'],
            ['rule', 'spur rule trace'],
            ['workflow', 'spur workflow validate'],
            ['agent spec', 'spur agent status'],
            ['history', 'sp:history-anatomy'],
        ];
        for (const [noun, source] of evidence) {
            expect(doctor, `doctor needs ${source} as the ${noun} evidence source`).toContain(source);
        }
        // Read-only invariant + loop routing + forbidden surfaces.
        expect(doctor).toContain('writes nothing');
        expect(doctor).toContain('sp:super-planner');
        expect(doctor).toContain('`spur agent loop`');
    });

    test('R3 — doctor reflects only through history-anatomy findings and maps the five closed action classes', () => {
        for (const actionClass of ['task', 'rule candidate', 'workflow optimization', 'doc or learning', 'no-op']) {
            expect(doctor, `doctor must name the action class ${actionClass}`).toContain(actionClass);
        }
        // First-match-wins map over history-anatomy fields; raw records stay out of scope.
        expect(doctor).toContain('first matching row wins');
        expect(doctor).toContain('environment-lens.md#placement-rule');
        expect(doctor).toContain('never re-interpreted');
        expect(doctor).toContain('only history interpreter');
    });

    test('R4 — doctor proposes only (no mutating spur verb); composer applies rows and re-runs verify', () => {
        for (const forbidden of [
            'spur task create',
            'spur task update',
            'spur task record',
            'spur task deps',
            'spur feature create',
            'spur feature update',
            'spur feature refresh',
            'spur rule update',
            'spur rule add',
            'spur rule run',
            'spur workflow add',
            'spur workflow run',
            'spur workflow refine',
            'spur agent create',
            'spur agent edit',
            'spur agent delete',
        ]) {
            expect(doctor, `doctor must not name the mutating surface ${forbidden}`).not.toContain(forbidden);
        }
        expect(doctor).toContain('| `key` |');
        expect(doctor).toContain('| `verify` |');
        // Composer is the applier: each accepted row runs its apply route and re-runs its verify.
        expect(composer).toContain('Applying doctor proposals');
        expect(composer).toContain("row's `verify` evidence");
    });

    test('R5 — find-existing-workflow enumerates candidates from spur workflow list --json across all layers', () => {
        const start = operations.indexOf('## Sub-procedure: find-existing-workflow');
        expect(start).toBeGreaterThan(-1);
        const section = operations.slice(start, operations.indexOf('## Sub-procedure: validate-and-dry-run'));
        expect(section).toContain('spur workflow list --json');
        expect(section).toContain('all layers');
        // The folder glob is gone: layer enumeration is the CLI's job (ADR-113).
        expect(section).not.toContain('.spur/workflows/*.yaml');
    });

    test('R8 — workflow-fit-and-tuning teaches the consolidation and cache-window rules next to the budgets', () => {
        expect(fitTuning).toContain('### Consolidation and cache windows (ADR-115)');
        expect(fitTuning).toContain('one model step per judgment');
        expect(fitTuning).toContain('cache window');
        expect(fitTuning).toContain('`freshSession: true`');
        expect(fitTuning).toContain('independence boundary');
        // The rules link their owner instead of replacing it.
        expect(fitTuning).toContain('workflow-composition-contract.md');
        // Composer links the taught rules and applies them with the ADR-115 budgets.
        expect(composer).toContain('workflow-fit-and-tuning.md#consolidation-and-cache-windows-adr-115');
        expect(composer).toContain('Composition budgets (ADR-115)');
    });
});

// ─── (task 0827 / feature I21 / ADR-115) doctor reads the step profile ────────

describe('task 0827 — spur-doctor judges workflows by composition findings and step profiles', () => {
    const doctor = readFileSync(join(SKILLS_DIR, 'spur-doctor', 'SKILL.md'), 'utf8');

    test('R1 — the workflow evidence row names `spur workflow profile` and `workflow validate --json`', () => {
        expect(doctor).toContain('spur workflow profile <workflow> --json');
        expect(doctor).not.toContain('workflow-step-profile.mjs');
        expect(doctor).toContain('spur workflow validate --json');
        expect(doctor).toContain('findings by `level`');
    });

    test('R1 — every §10 flag id appears with its proposed change and the 300 s window', () => {
        for (const flag of ['step-over-window', 'resume-after-idle', 'resume-cold-cache', 'agent-run-over-2w']) {
            expect(doctor, `doctor must name the step-profile flag ${flag}`).toContain(flag);
        }
        // W defaults to the satellite's 300 s cache window.
        expect(doctor).toContain('300');
        expect(doctor).toContain('step-over-window` — p50 > W');
        expect(doctor).toContain('resume-after-idle` — p50 idle gap before it > W');
        expect(doctor).toContain('resume-cold-cache` — `cacheHit` p50 < 0.5');
        expect(doctor).toContain('agent-run-over-2w` — p50 > 2W');
    });

    test('R1 — findings and flags both land as workflow-optimization proposals', () => {
        expect(doctor).toContain('workflow optimization');
        expect(doctor).toContain('| Validate finding, `level: error` |');
        expect(doctor).toContain('| Validate finding, `level: warn` |');
        // A shared workflow change routes through the ladder's shared step and its consent.
        expect(doctor).toContain('§7');
        expect(doctor).toContain('recorded operator consent');
    });

    test('R1 — unknown cache evidence is reported as unknown, and raises no cache flag', () => {
        expect(doctor).toContain('cacheHit.known: 0');
        expect(doctor).toContain('never a zero');
        // Session modes and both evidence commands are named, not paraphrased.
        for (const mode of ['`fresh`', '`resumed`', '`mixed`']) {
            expect(doctor, `doctor must name the session mode ${mode}`).toContain(mode);
        }
        expect(doctor).toContain('spur workflow trace');
    });
});

// 0934 — H1 umbrella close-out invariants (legacy scenarios re-verified against
// the current tree with durable, automated evidence).
describe('0934 — legacy H1 scenario contracts', () => {
    test('AC1 — planning-workflow Step 3 states the feature-check loop-until-clean rule', () => {
        const md = readFileSync(join(SKILLS_DIR, 'spur-dev', 'references', 'planning-workflow.md'), 'utf8');
        const step3 = md.slice(md.indexOf('## Step 3'));
        expect(step3).toContain('## Step 3: Feature check gate (loop)');
        expect(step3).toContain('Loop until exit 0');
    });

    test('AC4 — test-driven-development remains a referenced discipline skill (not absorbed)', () => {
        const tdd = join(SKILLS_DIR, 'test-driven-development', 'SKILL.md');
        expect(existsSync(tdd)).toBe(true);
        for (const ref of ['code-implementation', 'code-testing']) {
            const raw = readFileSync(join(SKILLS_DIR, ref, 'SKILL.md'), 'utf8');
            expect(raw, `${ref} must reference sp:test-driven-development`).toContain('sp:test-driven-development');
        }
    });
});

// 1227 — plugin gate guidance points at `spur self exec` (docs/design/sdlc-actions.md 3.4).
// R1: every instruction that told an agent to run one of the three `bun run` gate scripts now names the
// stack-neutral action (`check`, `lint`, `check-feature`, `autofix`), so the same prose works in a
// non-bun project. R2: the literal survives only where the line is about spur-new's OWN development
// setup — a file-level exception, named here with its reason. Deliberately not a glob: a new
// candidate needs its own justified entry, and the entry must still hold (two-sided, like
// config/transition-shims.json) or it gets deleted.
const SPUR_NEW_BUN_GATE_ALLOWLIST: Record<string, string> = {
    'plugins/sp/skills/spur-dev/references/gate-checklists.md':
        'spur-new sandbox baseline — the LOCAL script exit code is the subject (port-binding denials), so an action name would hide which command misbehaves here',
    'plugins/sp/skills/spur-dev/references/done-housekeeping.md':
        'spur-new evidence capture — raw tails of its own gate scripts (lint/test/test-cf/build)',
};

describe('1227 — gate guidance uses `spur self exec`', () => {
    const BUN_GATE_LITERAL = /bun run (spur-check|lint|gate)\b/;
    const hits = (rel: string) =>
        readFileSync(join(REPO_ROOT, rel), 'utf8')
            .split('\n')
            .map((line, index) => ({ line, at: index + 1 }))
            .filter(({ line }) => BUN_GATE_LITERAL.test(line));

    test('R1 — no `bun run` gate literal outside the allowlist', () => {
        const offenders = allMarkdown
            .map((file) => relative(REPO_ROOT, file).split(sep).join('/'))
            .filter((rel) => !(rel in SPUR_NEW_BUN_GATE_ALLOWLIST))
            .flatMap((rel) => hits(rel).map(({ line, at }) => `${rel}:${at}: ${line.trim()}`));
        expect(
            offenders,
            'name the action instead (`spur self exec check|lint|check-feature|autofix`); an R2 exception is a named, justified SPUR_NEW_BUN_GATE_ALLOWLIST entry',
        ).toEqual([]);
    });

    test('R2 — each exception says spur-new where it applies, and is still needed', () => {
        for (const [rel, why] of Object.entries(SPUR_NEW_BUN_GATE_ALLOWLIST)) {
            const text = readFileSync(join(REPO_ROOT, rel), 'utf8');
            expect(text, `${rel} is exempt because ${why} — so the prose must name spur-new`).toContain('spur-new');
            expect(
                hits(rel).length,
                `${rel} no longer carries a bun literal; delete its allowlist entry`,
            ).toBeGreaterThan(0);
        }
    });
});

describe('A81 1347 — the module-shell UI contract and the composer route to it', () => {
    const design = readFileSync(join(REPO_ROOT, 'DESIGN.md'), 'utf8');
    const composer = readFileSync(join(SKILLS_DIR, 'spur-composer', 'SKILL.md'), 'utf8');
    const reference = join(SKILLS_DIR, 'spur-composer', 'references', 'board-module-ui.md');

    test('R1 — DESIGN.md owns one module-shell section covering the shared shell contract', () => {
        expect(design).toContain('## Product UI — Module Shell (built-in and downstream modules)');
        const section = design.split('## Product UI — Module Shell')[1]?.split('\n## ')[0] ?? '';
        for (const heading of [
            '### Module header anatomy',
            '### Append-only tabs',
            '### Density and width',
            '### Empty, loading and diagnostic states',
            '### Right panel and theme tokens',
            '### Downstream frame and panel rules',
        ]) {
            expect(section, `module-shell section must own ${heading}`).toContain(heading);
        }
        // The rules bind contributions, not only the modules Spur ships.
        expect(section).toContain('project-owned native modules');
    });

    test('R2 — the former downstream UI section is reconciled, and its deep links still resolve', () => {
        expect(design).not.toContain('## Product UI — Downstream Board Modules (proposed)');
        expect(design).toContain('<a id="product-ui--downstream-board-modules-proposed"></a>');
        // The frame / right-panel rules survive as their own subsection rather than being dropped.
        expect(design).toContain('right-panel resize handle');
    });

    test('R3 — spur-composer links the dedicated UI reference from its Board module step', () => {
        expect(composer).toContain('references/board-module-ui.md');
        expect(composer).toContain('DESIGN.md#product-ui--module-shell-built-in-and-downstream-modules');
        const uiReference = readFileSync(reference, 'utf8');
        for (const owner of [
            'DESIGN.md#product-ui--module-shell-built-in-and-downstream-modules',
            'docs/design/downstream-board-modules.md#6-authoring-guide',
            'docs/design/board-module-ui-kit.md',
        ]) {
            expect(uiReference, `reference must link ${owner}`).toContain(owner);
        }
    });
});

// ─── (feature I622 / task 1492) typed proposal emission + Self-Improvement Memory ──────────────
describe('task 1492 — proposal emission contracts keep the doctor read-only', () => {
    const doctor = readFileSync(join(SKILLS_DIR, 'spur-doctor', 'SKILL.md'), 'utf8');
    const contract = readFileSync(join(SKILLS_DIR, 'history-anatomy', 'references', 'report-contract.md'), 'utf8');
    const operations = readFileSync(join(SKILLS_DIR, 'history-anatomy', 'references', 'operations.md'), 'utf8');

    test('R2/AC6 — the doctor returns a typed payload and names the ingest route without running it', () => {
        expect(doctor).toContain('evolutionProposalInputSchema');
        expect(doctor).toContain('spur workflow proposal-ingest --file');
        expect(doctor).toContain('spur workflow memory --json');
        // The read-only invariant is byte-identical and the new section restates it.
        expect(doctor).toContain('The doctor **writes nothing and executes no mutating verb**');
        expect(doctor).toContain('The doctor still executes nothing');
        expect(doctor).toContain('sim-repeat-negative');
        expect(doctor).toContain('sim-cooldown');
    });

    test('R5 — the history-anatomy sidecar contract is owned by the report contract and the enrich rubric', () => {
        expect(contract).toContain('### Typed proposal sidecar');
        expect(contract).toContain('-anatomy-proposals.json');
        expect(contract).toContain('evolutionProposalInputSchema');
        expect(contract).toContain('spur workflow proposal-ingest --file');
        expect(operations).toContain('-anatomy-proposals.json');
        expect(operations).toContain('sim-memory.json');
    });

    test('R2 — both producers degrade to Markdown-only when the verbs are unavailable', () => {
        expect(doctor).toContain('Markdown-only degradation');
        expect(contract).toContain('fails validation, or a run with no sidecar at all, still publishes the report');
    });
});

// ─── dev-rsi operator command contract ──────────────────────────────────────────────────────────
describe('dev-rsi — RSI operator command contract', () => {
    const command = readFileSync(join(PLUGIN_ROOT, 'commands', 'dev-rsi.md'), 'utf8');

    test('declares read-only modes and discloses the retired mutation cycle', () => {
        expect(command).toContain('argument-hint: "[list|triage]"');
        expect(command).toContain('evolution-not-configured');
        expect(command).toContain('does not start automatic mutation');
        expect(command).not.toContain('--fix <none|auto|all>');
        // 1609 R1: the rsi-loop definition is retired — the command discloses that.
        expect(command).toContain('retired');
    });

    test('uses --json inventory reads without starting a mutation cycle', () => {
        for (const cmd of [
            'spur agent doctor --json',
            'spur workflow proposals --status queued --json',
            'spur workflow memory --json',
        ]) {
            expect(command, `dev-rsi.md must invoke ${cmd}`).toContain(cmd);
        }
        // 1609 R1: the retired rsi-loop definition is gone, so the command must not point at
        // validation or a run of it.
        expect(command).not.toContain('spur workflow validate rsi-loop');
        expect(command).not.toContain('spur workflow run rsi-loop.yaml --json');
    });

    test('preserves Tier-3 protection, Tier-2 review-only delivery, and CLI-gated corpus writes', () => {
        expect(command).toContain('Never edit Tier-3 files');
        expect(command).toContain('auto-promote a lane');
        expect(command).toContain('raw-write task/feature corpus files');
        expect(command).toContain('Normal task gates and review');
    });
});

describe('quality-gate-remediation focused skill (D68 1644)', () => {
    const raw = readFileSync(join(SKILLS_DIR, 'quality-gate-remediation', 'SKILL.md'), 'utf8');
    const fm = frontmatterOf(join(SKILLS_DIR, 'quality-gate-remediation', 'SKILL.md'));

    test('declares name, coder role metadata and required capabilities', () => {
        expect(fm.name).toBe('quality-gate-remediation');
        expect(typeof fm.description).toBe('string');
        expect(String(fm.requires ?? '')).toBeDefined();
        expect(raw).toContain('role: coder');
    });

    test('owns diagnosis and scope-safe edits only — never the full gate or final PASS', () => {
        for (const needle of [
            'Never claim final PASS',
            'No full gate inside this skill',
            'No recursive orchestration',
            'No weakening',
            'Preserve unrelated edits',
            'Coverage-only red',
            'Rule failures',
            'Targeted-test-first verification',
            'changedPaths',
            'probes',
            'residuals',
            'blocker',
        ]) {
            expect(raw).toContain(needle);
        }
        expect(raw).not.toMatch(/spur self exec check`?\s+(must|required)/i);
    });
});
