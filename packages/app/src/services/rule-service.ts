import { homedir } from 'node:os';
import { delimiter, join, relative, resolve } from 'node:path';
import { getEnvVar } from '@gobing-ai/spur-config';
import { bundledConfigRoot } from '@gobing-ai/spur-config/loader';
import {
    createId,
    type DbAdapter,
    RuleEvalRunDao,
    type RuleEvalRunRow,
    RuleRunDao,
    type RuleRunRow,
} from '@gobing-ai/spur-domain';
import { EventBus } from '@gobing-ai/ts-infra';
import {
    bundledRulesRoot,
    type ConstraintFinding,
    type ConstraintRule,
    DbRulePersistenceAdapter,
    type Fix,
    type FixApplicationResult,
    type FixMode,
    loadPresetRules,
    loadRuleFile,
    RuleEngine,
    type RuleEngineEvents,
    type RuleEngineOptions,
    type RuleEngineResult,
} from '@gobing-ai/ts-rule-engine';
import type { FileSystem } from '@gobing-ai/ts-runtime';
import { configuredSecretValues, redactAndBound } from '../observability/agent-execution';
import { toEnvelopeJson } from '../output/envelope';
import { coverageCertEvaluator, transitionShimsEvaluator } from '../rules/builtin-evaluators';
import {
    type SystemEventAction,
    type SystemEventProjectContext,
    systemEventProjectContext,
} from './system-event-envelope';

/** Local project rules root, relative to the working directory. */
const LOCAL_RULES_DIR = join('.spur', 'rules');

/** Global user rules root, relative to the home directory. */
const GLOBAL_RULES_DIR = join('.config', 'spur', 'rules');

/** Directories pruned at any depth during rule evaluation walks (gitignored/tool state + read-only vendors). */
const RULE_WALK_EXCLUDES = new Set(['.spur', 'vendors', '.rulesync', '.tmp', '.zvec-grep']);

/**
 * Wrap a FileSystem for one read-only rule-engine run: memoizes `readDir`, `stat`, and `readFile`
 * across all rules in the preset and prunes `.spur/`, `vendors/`, `.rulesync/`, `.tmp/`, and
 * `.zvec-grep/` at any depth so `discoverFiles` never walks gitignored or vendor subtrees.
 */
function createCachedRuleFileSystem(base: FileSystem, _cwd: string): FileSystem {
    const existsCache = new Map<string, Promise<boolean>>();
    const dirCache = new Map<string, Promise<string[]>>();
    const statCache = new Map<string, Promise<Awaited<ReturnType<FileSystem['stat']>>>>();
    const fileCache = new Map<string, Promise<string>>();

    const readFileStream = base.readFileStream?.bind(base);
    const realPath = base.realPath?.bind(base);
    const invalidate = (path: string): void => {
        const key = resolve(path);
        existsCache.delete(key);
        fileCache.delete(key);
        statCache.delete(key);
    };

    return {
        exists: (path) => {
            const key = resolve(path);
            let cached = existsCache.get(key);
            if (cached === undefined) {
                cached = Promise.resolve(base.exists(path));
                existsCache.set(key, cached);
            }
            return cached;
        },
        readFile: (path) => {
            const key = resolve(path);
            let cached = fileCache.get(key);
            if (cached === undefined) {
                cached = Promise.resolve(base.readFile(path));
                fileCache.set(key, cached);
            }
            return cached;
        },
        ...(readFileStream ? { readFileStream } : {}),
        writeFile: (path, content) => {
            invalidate(path);
            return base.writeFile(path, content);
        },
        appendFile: (path, content) => {
            invalidate(path);
            return base.appendFile(path, content);
        },
        ensureDir: (path) => {
            invalidate(path);
            return base.ensureDir(path);
        },
        readDir: (path) => {
            const key = resolve(path);
            let cached = dirCache.get(key);
            if (cached === undefined) {
                cached = Promise.resolve(base.readDir(path)).then((entries) =>
                    entries.filter((name) => !RULE_WALK_EXCLUDES.has(name)),
                );
                dirCache.set(key, cached);
            }
            return cached;
        },
        deleteFile: (path) => {
            invalidate(path);
            return base.deleteFile(path);
        },
        rename: (src, dest) => {
            invalidate(src);
            invalidate(dest);
            return base.rename(src, dest);
        },
        copy: (src, dest) => {
            invalidate(dest);
            return base.copy(src, dest);
        },
        stat: (path) => {
            const key = resolve(path);
            let cached = statCache.get(key);
            if (cached === undefined) {
                cached = Promise.resolve(base.stat(path));
                statCache.set(key, cached);
            }
            return cached;
        },
        createWriteStream: (path) => base.createWriteStream(path),
        ...(realPath ? { realPath } : {}),
        resolve: (...segments) => base.resolve(...segments),
        getProjectRoot: () => base.getProjectRoot(),
    };
}

/** Severity threshold accepted by --fail-on. */
export type FailOnSeverity = 'error' | 'warning' | 'info';

const SEVERITY_RANK: Record<FailOnSeverity, number> = {
    info: 0,
    warning: 1,
    error: 2,
};

/** Output sink consumed by RuleService for human and machine output. */
export interface RuleServiceOutput {
    write(message: string): void;
    error(message: string): void;
}

/** Colorize helpers passed from the caller for verbose runs. */
export interface Colorize {
    enabled: boolean;
    dim(text: string): string;
    red(text: string): string;
    green(text: string): string;
    yellow(text: string): string;
    cyan(text: string): string;
}

/** Construction context for RuleService — mirrors CliContext without DB. */
export interface RuleServiceContext {
    cwd: string;
    env: Record<string, string | undefined>;
    fs: FileSystem;
    output: RuleServiceOutput;
    /** Optional lazy DB adapter for persistence and trace queries. */
    getDb?: () => Promise<DbAdapter>;
    /**
     * Optional canonical server EventBus. When provided, every rule-engine
     * emit (`rule.run.start`, `rule.eval.start`, etc.) is also forwarded onto
     * this bus so the server's `system_events` tap/SSE stream can observe it.
     * The bus shape matches the canonical server `Record<string, listener>`
     * map, identical to the `SystemEventBus` in `system-event-tap.ts`.
     */
    events?: EventBus<Record<string, (event: unknown) => void>>;
}

/** Options for RuleService.evaluate(). */
export interface RuleEvaluateOptions {
    preset: string;
    failOn: FailOnSeverity;
    stopOnFirst?: FailOnSeverity;
    file?: string;
    rule?: string;
    json: boolean;
    /** ADR-091 opt-in envelope decision threaded from `--json-envelope` (undefined → env). */
    enveloped?: boolean;
    verbose: boolean;
    color: Colorize;
    /** Fix collection/apply mode: 'none' (default) | 'suggest' | 'auto'. */
    fixMode?: FixMode;
    /** Preview fixes without writing (only meaningful with fixMode='auto'). */
    dryRun?: boolean;
    /**
     * Write the human/JSON summary to `context.output` (default `true`). A programmatic caller
     * that only wants the result — the MCP `sp_rule_run` tool — passes `false`; the returned
     * result is unchanged either way (task 1392 R3).
     */
    emit?: boolean;
}

/** Structured result returned by RuleService.evaluate(). */
export interface RuleEvaluationServiceResult {
    preset: string;
    ruleCount: number;
    findings: ConstraintFinding[];
    fixes: Fix[];
    /** Present when fixMode='auto' and fixes were applied (not a dry-run). */
    applied?: FixApplicationResult;
    exitCode: number;
}

/** Additive, trace-safe projection of one persisted rule run. */
export interface RuleTraceRun extends RuleRunRow {
    project: SystemEventProjectContext;
    source: { kind: string; value: string };
    timing: { startedAt: string; completedAt: string | null; durationMs: number | null };
    policy: { failOn: string; stopOnFirst: string; fixMode: string; dryRun: boolean };
    outcome: string;
    nextAction?: SystemEventAction;
}

/** Additive, trace-safe projection of one persisted rule evaluation. */
export interface RuleTraceEvaluation extends RuleEvalRunRow {
    timing: { startedAt: string; completedAt: string | null; durationMs: number | null };
    findings: number;
    fixes: number;
}

/** Persisted rule trace detail returned to human and JSON formatters. */
export interface RuleTraceDetail {
    run: RuleTraceRun;
    evaluations: RuleTraceEvaluation[];
}

/** Options for RuleService.validate(). */
export interface RuleValidateOptions {
    source: { kind: 'file' | 'preset'; value: string };
    validateSchema?: boolean;
    json: boolean;
    /** ADR-091 opt-in envelope decision threaded from `--json-envelope` (undefined → env). */
    enveloped?: boolean;
}

/** Structured result returned by RuleService.validate(). */
export interface RuleValidateServiceResult {
    valid: boolean;
    kind: 'file' | 'preset';
    source: string;
    ruleCount?: number;
    rules?: string[];
    errors?: string[];
    exitCode: number;
}

/** One entry in the rule list. */
export interface RuleListEntry {
    id: string;
    description: string;
    severity: FailOnSeverity;
    enabled: boolean;
    evaluator: string;
    file: string;
}

/** One rule source layer in a file inventory listing. */
export interface RuleSourceLayerEntry {
    id: string;
    path: string;
    priority: number;
}

/** One rule file in a file inventory listing. */
export interface RuleListFileEntry {
    path: string;
    source: string;
    valid: boolean;
    ruleCount: number;
    ruleIds: string[];
    error?: string;
}

/** Rule files grouped under one category directory. */
export interface RuleListCategoryEntry {
    name: string;
    files: RuleListFileEntry[];
}

/** Structured result returned by RuleService.list(). */
export interface RuleListServiceResult {
    preset: string | undefined;
    ruleCount: number;
    rules: RuleListEntry[];
    mode: 'layered' | 'flat' | 'empty' | 'preset';
    layers: RuleSourceLayerEntry[];
    totalFiles: number;
    categories: RuleListCategoryEntry[];
    uncategorized: RuleListFileEntry[];
    presets: RuleListPresetEntry[];
}
/** One available preset with its resolved rules. */
export interface RuleListPresetEntry {
    name: string;
    ruleCount: number;
    rules: RuleListEntry[];
}

interface RuleSourceLayer {
    id: string;
    path: string;
    priority: number;
}

/**
 * Build a RuleEngine with Spur's in-process evaluators registered, so the shipped
 * `coverage-cert` and `transition-shims` rules run inside the current process instead of
 * spawning a nested `spur rule ...` child (task 1610).
 */
export function createRuleEngine(options?: RuleEngineOptions): RuleEngine {
    const engine = new RuleEngine(options);
    engine.registerEvaluator('coverage-cert', coverageCertEvaluator);
    engine.registerEvaluator('transition-shims', transitionShimsEvaluator);
    return engine;
}

/**
 * Application-layer service encapsulating all rule evaluation, validation, and
 * listing logic. Thin CLI wrappers in apps/cli/src/commands/rule.ts delegate
 * flag parsing and output formatting to this class.
 */
export class RuleService {
    private readonly context: RuleServiceContext;

    constructor(context: RuleServiceContext) {
        this.context = context;
    }

    /**
     * Evaluate rules and write formatted output to context.output.
     * Returns a structured result including the exit code the CLI should use.
     */
    async evaluate(opts: RuleEvaluateOptions): Promise<RuleEvaluationServiceResult> {
        const {
            preset,
            failOn,
            stopOnFirst,
            file,
            rule,
            json,
            verbose,
            color,
            fixMode = 'none',
            dryRun = false,
        } = opts;

        const rules =
            file !== undefined
                ? (await loadRuleFile(file)).rules
                : await loadPresetRules(preset, { roots: await this.ruleRoots() });
        const selectedRule = rule;
        const filteredRules = selectedRule === undefined ? rules : rules.filter((r) => r.id === selectedRule);

        let enabledCount = filteredRules.filter((r) => r.enabled !== false).length;

        // Persist run history when a DB is available. Spur stamps the run id
        // (R1.4) so the run can be re-queried via `spur rule trace <run-id>`.
        const db = await this.context.getDb?.();
        const persistence = db ? new DbRulePersistenceAdapter(db) : undefined;
        const runId = createId('rule');
        const runMeta: Record<string, unknown> = {
            preset: file === undefined ? preset : undefined,
            sourceKind: file !== undefined ? 'file' : 'preset',
            sourceValue: file ?? preset,
            failOn,
            stopOnFirst,
            dryRun,
            metadataJson: JSON.stringify(
                selectedRule === undefined ? { cwd: this.context.cwd } : { cwd: this.context.cwd, rule: selectedRule },
            ),
        };
        const ruleEvents = new EventBus<RuleEngineEvents>();
        this.forwardRuleEvents(ruleEvents, runId, filteredRules);
        const ruleFs = createCachedRuleFileSystem(this.context.fs, this.context.cwd);
        const engineOptions = {
            persistence,
            runId,
            runMeta,
            fileSystem: ruleFs,
            events: ruleEvents,
        };
        const engine = createRuleEngine(engineOptions);
        let result: RuleEngineResult;
        if (verbose && !json) {
            const [engineResult, enabled] = await this.evaluateVerbose(
                engine,
                filteredRules,
                color,
                stopOnFirst,
                fixMode,
                ruleEvents,
            );
            result = engineResult;
            enabledCount = enabled;
        } else if (fixMode !== 'none') {
            result = await engine.evaluateWithFixes(filteredRules, this.context.cwd, fixMode, stopOnFirst);
        } else {
            result = await engine.evaluate(filteredRules, this.context.cwd, stopOnFirst);
        }

        // Apply fixes when fixMode='auto' and fixes were collected.
        let applied: FixApplicationResult | undefined;
        if (fixMode === 'auto' && result.fixes.length > 0) {
            applied = await createRuleEngine({ fileSystem: this.context.fs }).applyFixes(
                this.context.cwd,
                result.fixes,
                dryRun,
            );
            // The engine finalizes the run row before fixes are applied
            // (applied_fix_count=0, by contract); stamp the real applied count
            // once application completes. Dry runs record no applied writes.
            if (persistence && db && !dryRun) {
                const row = await new RuleRunDao(db).byId(runId);
                if (row) {
                    await persistence.updateRunStatus(
                        runId,
                        row.status === 'failed' ? 'failed' : 'done',
                        row.finding_count,
                        row.fix_count,
                        applied.applied.length,
                        row.duration_ms ?? 0,
                    );
                }
            }
        }

        const serviceResult: RuleEvaluationServiceResult = {
            preset,
            ruleCount: enabledCount,
            findings: result.findings,
            fixes: result.fixes,
            applied,
            exitCode: 0,
        };

        const emit = opts.emit !== false;
        if (!emit) {
            // 1392 R3: a silent call returns the same result and writes nothing.
        } else if (json) {
            const payload: Record<string, unknown> = { preset, ruleCount: enabledCount, ...result };
            if (applied) payload.applied = applied;
            this.context.output.write(toEnvelopeJson(payload, { enveloped: opts.enveloped }));
        } else if (verbose) {
            // Verbose already streamed per-rule findings inline; print only a summary line.
            this.context.output.write(this.verboseSummary(result.findings, enabledCount));
            if (fixMode !== 'none' && result.fixes.length > 0) {
                this.writeFixSummary(result.fixes, applied, dryRun, color);
            }
        } else if (result.findings.length > 0) {
            this.context.output.write(engine.host.formatters.get('text').format(result));
            if (fixMode !== 'none' && result.fixes.length > 0) {
                this.writeFixSummary(result.fixes, applied, dryRun, color);
            }
        } else {
            this.context.output.write(this.emptyResultMessage(file, preset, selectedRule, enabledCount));
        }

        if (enabledCount === 0) {
            serviceResult.exitCode = 1;
        } else if (
            result.findings.some((f) => f.kind === 'error' || SEVERITY_RANK[f.severity] >= SEVERITY_RANK[failOn])
        ) {
            serviceResult.exitCode = 1;
        }

        return serviceResult;
    }

    /**
     * Validate a rule source (file or preset) and write results to context.output.
     * Returns a structured result including the exit code the CLI should use.
     */
    async validate(opts: RuleValidateOptions): Promise<RuleValidateServiceResult> {
        const { source, validateSchema, json, enveloped } = opts;

        const validation = await this.loadForValidation(source, validateSchema);
        if (!validation.ok) {
            const jsonPayload = { valid: false, kind: source.kind, source: source.value, errors: validation.errors };
            if (json) {
                this.context.output.write(toEnvelopeJson(jsonPayload, { enveloped }));
            } else {
                this.context.output.error(
                    `invalid ${source.kind}: ${source.value}\n${validation.errors.map((e) => `  - ${e}`).join('\n')}`,
                );
            }
            return { ...jsonPayload, exitCode: 1 };
        }

        const loadedRules = validation.rules;

        const ruleIds = loadedRules.map((r) => r.id).sort();
        const jsonPayload = {
            valid: true,
            kind: source.kind,
            source: source.value,
            ruleCount: loadedRules.length,
            rules: ruleIds,
        };

        this.context.output.write(
            json
                ? toEnvelopeJson(jsonPayload, { enveloped })
                : `valid ${jsonPayload.kind}: ${jsonPayload.source}\nrules: ${jsonPayload.ruleCount}${
                      ruleIds.length > 0 ? `\n${ruleIds.join('\n')}` : ''
                  }`,
        );

        return { ...jsonPayload, exitCode: 0 };
    }

    /**
     * List rules discovered in the project or a specific preset.
     * Returns a structured result. Output writing is left to the caller.
     */
    async list(preset?: string): Promise<RuleListServiceResult> {
        if (preset === undefined) {
            const files = await this.listDiscoveredRuleFiles();
            const presets = await this.listAvailablePresets();
            return { ...files, presets };
        }
        const entries = await this.listPresetRules(preset);
        return {
            preset,
            ruleCount: entries.length,
            rules: entries,
            mode: 'preset',
            layers: await this.ruleSourceLayers({ includeBundled: true }),
            totalFiles: 0,
            categories: [],
            uncategorized: [],
            presets: [],
        };
    }

    // ── Trace ──────────────────────────────────────────────────────────

    /** List recent rule runs with optional filters. */
    async traceList(filter: {
        preset?: string;
        status?: string;
        since?: string;
        limit: number;
    }): Promise<{ runs: RuleTraceRun[] }> {
        const db = await this.context.getDb?.();
        if (!db) return { runs: [] };
        const dao = new RuleRunDao(db);
        const runs = await dao.list(filter);
        const secretValues = configuredSecretValues(this.context.env);
        return { runs: runs.map((run) => projectRuleTraceRun(run, this.context.cwd, secretValues)) };
    }

    /** Show per-run detail including eval rows. */
    async traceDetail(runId: string): Promise<RuleTraceDetail> {
        const db = await this.context.getDb?.();
        if (!db) throw new Error('Run not found');
        const runDao = new RuleRunDao(db);
        const evalDao = new RuleEvalRunDao(db);
        const run = await runDao.byId(runId);
        if (!run) throw new Error('Run not found');
        const evaluations = await evalDao.byRunId(runId);
        const secretValues = configuredSecretValues(this.context.env);
        return {
            run: projectRuleTraceRun(run, this.context.cwd, secretValues),
            evaluations: evaluations.map((evaluation) => projectRuleTraceEvaluation(evaluation, secretValues)),
        };
    }

    // ── Private helpers ────────────────────────────────────────────────

    private async ruleRoots(): Promise<string[]> {
        const layers = await this.ruleSourceLayers({ includeBundled: true });
        return layers.map((layer) => layer.path);
    }

    private async ruleSourceLayers(opts: { includeBundled: boolean }): Promise<RuleSourceLayer[]> {
        const { cwd, env } = this.context;
        const layers: RuleSourceLayer[] = [];
        const envValue = env.SPUR_RULES_PATH;
        if (envValue !== undefined && envValue.length > 0) {
            for (const entry of envValue.split(delimiter)) {
                if (entry.length > 0) {
                    layers.push({ id: 'env-override', path: resolve(cwd, entry), priority: -10 });
                }
            }
        }
        layers.push({ id: 'local', path: resolve(cwd, LOCAL_RULES_DIR), priority: 0 });
        const globalOverride = env.SPUR_GLOBAL_RULES_DIR;
        const hasGlobalOverride = globalOverride !== undefined && globalOverride.length > 0;
        // `SPUR_SKIP_GLOBAL_CONFIG=true` skips `~/.config/spur/config.yaml` in the config loader;
        // the global rules dir lives under the same root and must honour the same switch, or a
        // stale operator `~/.config/spur/rules` silently shadows the bundled presets.
        const skipGlobal = (env.SPUR_SKIP_GLOBAL_CONFIG ?? getEnvVar('SPUR_SKIP_GLOBAL_CONFIG')) === 'true';
        if (hasGlobalOverride || !skipGlobal) {
            layers.push({
                id: 'global',
                path: hasGlobalOverride ? resolve(cwd, globalOverride) : join(homedir(), GLOBAL_RULES_DIR),
                priority: 10,
            });
        }
        if (opts.includeBundled && !hasGlobalOverride) {
            // Spur's own bundled config presets (recommended-pre-check, etc.) at priority 15,
            // between global and the ts-rule-engine demo categories at priority 20.
            const bundledConfig = bundledConfigRoot();
            if (bundledConfig !== null) {
                layers.push({ id: 'bundled-config', path: join(bundledConfig, 'rules'), priority: 15 });
            }
            // Generic demo rules from ts-rule-engine (categories: typescript, quality, structure).
            const bundled = await bundledRulesRoot();
            if (bundled !== null) layers.push({ id: 'bundled', path: bundled, priority: 20 });
        }
        return layers;
    }

    /**
     * Spur-owned enrichment bridge for upstream rule events. The engine keeps
     * its domain-local contract; the Board bus receives the run correlation and
     * evaluator context only Spur knows, with complete finding objects omitted.
     */
    private forwardRuleEvents(
        localBus: EventBus<RuleEngineEvents>,
        runId: string,
        rules: readonly ConstraintRule[],
    ): void {
        const serverBus = this.context.events;
        if (!serverBus) return;
        const byId = new Map(rules.map((rule) => [rule.id, rule]));
        const at = (): string => new Date().toISOString();
        const evaluationContext = (ruleId: string): { severity: FailOnSeverity; evaluator: string } => {
            const rule = byId.get(ruleId);
            return { severity: rule?.severity ?? 'warning', evaluator: rule?.evaluator.type ?? 'unknown' };
        };

        localBus.on('rule.run.start', (detail) => {
            void serverBus.emit('rule.run.start', {
                ...detail,
                runId,
                at: at(),
                severity: 'info',
                evaluator: 'rule-engine',
            });
        });
        localBus.on('rule.eval.start', (detail) => {
            void serverBus.emit('rule.eval.start', {
                ...detail,
                ...evaluationContext(detail.ruleId),
                runId,
                at: at(),
            });
        });
        localBus.on('rule.eval.done', ({ details: _details, ...detail }) => {
            void serverBus.emit('rule.eval.done', {
                ...detail,
                ...evaluationContext(detail.ruleId),
                runId,
                at: at(),
            });
        });
        localBus.on('rule.eval.error', (detail) => {
            void serverBus.emit('rule.eval.error', {
                ...detail,
                ...evaluationContext(detail.ruleId),
                severity: 'error',
                runId,
                at: at(),
            });
        });
        localBus.on('rule.run.done', (detail) => {
            void serverBus.emit('rule.run.done', {
                ...detail,
                runId,
                at: at(),
                severity: detail.findings > 0 ? highestRuleSeverity(rules) : 'info',
                evaluator: 'rule-engine',
            });
        });
    }

    /**
     * Evaluate all rules in a single engine call, streaming per-rule progress via
     * the engine's EventBus. Progress goes to stderr (`output.error`) to keep
     * stdout clean for the final result. Returns the same aggregate shape as a batch run.
     */
    private async evaluateVerbose(
        engine: RuleEngine,
        rules: readonly ConstraintRule[],
        color: Colorize,
        stopOnFirst?: FailOnSeverity,
        fixMode: FixMode = 'none',
        localBus: EventBus<RuleEngineEvents> = new EventBus<RuleEngineEvents>(),
    ): Promise<[RuleEngineResult, number]> {
        const enabledRules = rules.filter((r) => r.enabled !== false);
        const disabledRules = rules.filter((r) => r.enabled === false);
        const enabledCount = enabledRules.length;
        const totalCount = rules.length;
        const rulesById = new Map(rules.map((r) => [r.id, r]));

        // Header: show total rule count (enabled + disabled).
        const noun = totalCount === 1 ? 'rule' : 'rules';
        const suffix = disabledRules.length > 0 ? color.dim(` (${disabledRules.length} disabled)`) : '';
        this.context.output.error(`Evaluating ${totalCount} ${noun}…${suffix}`);

        // Emit progress lines for disabled rules up front, numbered before enabled rules.
        for (const [index, rule] of disabledRules.entries()) {
            const counter = color.dim(`[${index + 1}/${totalCount}]`);
            const type = color.dim(`(${rule.evaluator.type})`);
            this.context.output.error(`${color.dim('▶')} ${counter} ${rule.id} ${type}`);
            this.context.output.error(`  ${color.dim('⊘ disabled')} — skipped`);
        }

        localBus.on('rule.eval.start', ({ ruleId, index, total }) => {
            // Shift index past the disabled rules so counter is continuous across all rules.
            const shifted = index + disabledRules.length;
            const counter = color.dim(`[${shifted}/${total + disabledRules.length}]`);
            const rule = rulesById.get(ruleId);
            const type = color.dim(rule ? `(${rule.evaluator.type})` : '');
            this.context.output.error(`${color.dim('▶')} ${counter} ${ruleId} ${type}`);
        });

        localBus.on('rule.eval.done', ({ findings, durationMs, details }) => {
            const elapsed = (durationMs / 1000).toFixed(2);
            if (findings === 0) {
                this.context.output.error(`  ${color.green('✓ passed')} - ${elapsed}s`);
            } else {
                // `details` carries the actual finding objects, so outcome + detail
                // lines render inline under the rule's progress line — not deferred
                // to a batch after all rules finish.
                this.context.output.error(`  ${this.verboseOutcome(details, color)} - ${elapsed}s`);
                for (const line of this.verboseFindingLines(details, color)) {
                    this.context.output.error(line);
                }
            }
        });

        localBus.on('rule.eval.error', ({ ruleId, error }) => {
            // R6: surface evaluator crash distinctly from normal violation findings.
            this.context.output.error(`  ${color.yellow(`! evaluator error in ${ruleId}: ${error}`)}`);
        });
        const result =
            fixMode !== 'none'
                ? await engine.evaluateWithFixes([...rules], this.context.cwd, fixMode, stopOnFirst)
                : await engine.evaluate([...rules], this.context.cwd, stopOnFirst);

        // When stopOnFirst short-circuits, emit the stop message.
        if (
            stopOnFirst !== undefined &&
            result.findings.some((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[stopOnFirst])
        ) {
            this.context.output.error(color.dim(`Stopping: first ${stopOnFirst}+ finding reached.`));
        }

        return [result, enabledCount];
    }

    /**
     * Format a single rule's outcome line for verbose progress.
     *
     * An evaluator error (the rule could not run) is surfaced as "misconfigured",
     * not as a policy violation. Otherwise color tracks the worst severity present:
     * red for errors, yellow for warnings, cyan for info-only, green when it passed.
     */
    private verboseOutcome(findings: readonly ConstraintFinding[], color: Colorize): string {
        if (findings.length === 0) return color.green('✓ passed');
        if (findings.some((f) => f.kind === 'error')) {
            return color.yellow('⚠ misconfigured');
        }
        const counts: Record<FailOnSeverity, number> = { error: 0, warning: 0, info: 0 };
        for (const f of findings) counts[f.severity] += 1;
        const parts = (['error', 'warning', 'info'] as const)
            .filter((s) => counts[s] > 0)
            .map((s) => `${counts[s]} ${s}${counts[s] === 1 ? '' : 's'}`);
        const tint = counts.error > 0 ? color.red : counts.warning > 0 ? color.yellow : color.cyan;
        return tint(`✗ ${parts.join(', ')}`);
    }

    /** Indented, colored detail lines for a rule's findings under its progress line. */
    private verboseFindingLines(findings: readonly ConstraintFinding[], color: Colorize): string[] {
        return findings.map((f) => {
            const location = this.findingLocation(f);
            const tint = f.kind === 'error' ? color.yellow : this.severityTint(f.severity, color);
            if (f.kind === 'error') {
                return `    ${tint(`! ${f.message}`)}`;
            }
            return `    ${color.dim('-')} ${location} ${color.dim(f.message)}`;
        });
    }

    /** Map a finding's path + line to a compact location label. */
    private findingLocation(finding: ConstraintFinding): string {
        if (finding.filePath === null) return '<workspace>';
        return finding.line ? `${finding.filePath}:${finding.line}` : finding.filePath;
    }

    /** Pick the color helper for a severity. */
    private severityTint(severity: FailOnSeverity, color: Colorize): (text: string) => string {
        if (severity === 'error') return color.red;
        if (severity === 'warning') return color.yellow;
        return color.cyan;
    }

    /**
     * One-line stdout summary for a verbose run.
     *
     * Counts policy violations by severity and reports misconfigured rules separately,
     * since the per-rule detail was already streamed to stderr.
     */
    private verboseSummary(findings: readonly ConstraintFinding[], ruleCount: number): string {
        const violations = findings.filter((f) => f.kind !== 'error');
        const errored = findings.filter((f) => f.kind === 'error').length;
        const rulesNoun = ruleCount === 1 ? 'rule' : 'rules';
        if (violations.length === 0 && errored === 0) {
            return `All ${ruleCount} ${rulesNoun} passed — no violations found.`;
        }
        const counts: Record<FailOnSeverity, number> = { error: 0, warning: 0, info: 0 };
        for (const f of violations) counts[f.severity] += 1;
        const parts = (['error', 'warning', 'info'] as const)
            .filter((s) => counts[s] > 0)
            .map((s) => `${counts[s]} ${s}${counts[s] === 1 ? '' : 's'}`);
        if (errored > 0) parts.push(`${errored} misconfigured ${errored === 1 ? 'rule' : 'rules'}`);
        return `${parts.join(', ')} across ${ruleCount} ${rulesNoun}.`;
    }

    /** Write a human-readable summary of collected/applied fixes to stdout. */
    private writeFixSummary(
        fixes: readonly Fix[],
        applied: FixApplicationResult | undefined,
        dryRun: boolean,
        color: Colorize,
    ): void {
        if (!applied) {
            // suggest mode — candidates only.
            const noun = fixes.length === 1 ? 'fix' : 'fixes';
            this.context.output.write(color.cyan(`${fixes.length} ${noun} suggested (not applied).`));
            return;
        }
        if (dryRun) {
            this.context.output.write(color.cyan('Dry-run fix preview:'));
            if (applied.diff) this.context.output.write(applied.diff);
        } else {
            const files = applied.changedFiles.length === 1 ? 'file' : 'files';
            this.context.output.write(
                color.green(`${applied.applied.length} fixes applied across ${applied.changedFiles.length} ${files}.`),
            );
            if (applied.deferred.length > 0) {
                const noun = applied.deferred.length === 1 ? 'fix' : 'fixes';
                this.context.output.write(color.yellow(`${applied.deferred.length} ${noun} deferred (overlapping).`));
            }
        }
    }

    /**
     * Build the human message for a run that produced no findings.
     *
     * Distinguishes "nothing was evaluated" (no rules resolved — likely a missing or
     * mis-scoped preset/rule file) from "rules ran and the project passed".
     */
    private emptyResultMessage(
        file: string | undefined,
        preset: string,
        selectedRule: string | undefined,
        ruleCount: number,
    ): string {
        if (ruleCount > 0) {
            const noun = ruleCount === 1 ? 'rule' : 'rules';
            return `All ${ruleCount} ${noun} passed — no violations found.`;
        }
        if (file !== undefined) {
            return `No rules evaluated — "${file}" defined no rules.`;
        }
        if (selectedRule !== undefined) {
            return `No rules evaluated — rule "${selectedRule}" was not found in preset "${preset}".`;
        }
        return `No rules evaluated — preset "${preset}" resolved to no rule files (check .spur/rules or ~/.config/spur/rules).`;
    }

    /**
     * Validate and load the source in a single pass so valid callers do not parse the file/preset twice.
     */
    private async loadForValidation(
        source: { kind: 'file' | 'preset'; value: string },
        validateSchema: boolean | undefined,
    ): Promise<{ ok: true; rules: ConstraintRule[] } | { ok: false; errors: string[] }> {
        const { cwd, fs } = this.context;
        if (source.kind === 'file') {
            const absolute = resolve(cwd, source.value);
            if (!(await fs.exists(absolute))) return { ok: false, errors: [`File not found: ${absolute}`] };
            try {
                const { rules } = await loadRuleFile(
                    absolute,
                    validateSchema === undefined ? undefined : { validateSchema },
                );
                return { ok: true, rules };
            } catch (error) {
                return { ok: false, errors: [this.errorText(error)] };
            }
        }

        const roots = await this.ruleRoots();
        if (!(await this.presetFileExists(source.value, roots))) {
            return {
                ok: false,
                errors: [`Preset "${source.value}" not found in any rules root (${roots.join(', ')})`],
            };
        }
        try {
            const rules = await loadPresetRules(source.value, { roots, validateSchema });
            return { ok: true, rules };
        } catch (error) {
            return { ok: false, errors: [this.errorText(error)] };
        }
    }

    /** True when a `<name>.{yaml,yml,json}` preset file exists in any configured root. */
    private async presetFileExists(name: string, roots?: readonly string[]): Promise<boolean> {
        const { fs } = this.context;
        for (const root of roots ?? (await this.ruleRoots())) {
            for (const ext of ['yaml', 'yml', 'json']) {
                if (await fs.exists(join(root, `${name}.${ext}`))) return true;
            }
        }
        return false;
    }

    /** Extract a readable message from a thrown value. */
    private errorText(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }

    private formatPresetRules(preset: string, rules: readonly ConstraintRule[]): RuleListEntry[] {
        return rules
            .map((rule) => ({
                id: rule.id,
                description: rule.description,
                severity: rule.severity,
                enabled: rule.enabled,
                evaluator: rule.evaluator.type,
                file: `preset:${preset}`,
            }))
            .sort(compareRuleEntries);
    }

    private async listPresetRules(preset: string): Promise<RuleListEntry[]> {
        const rules = await loadPresetRules(preset, { roots: await this.ruleRoots() });
        return this.formatPresetRules(preset, rules);
    }
    /**
     * Discover all root-level preset files across rule roots, resolve their rules in a single pass,
     * and return a sorted list. Skipped presets (load failure) are silently omitted.
     */
    private async listAvailablePresets(): Promise<RuleListPresetEntry[]> {
        const candidates = new Set<string>();
        for (const layer of await this.existingRuleSourceLayers()) {
            const entries = await this.context.fs.readDir(layer.path);
            const named = entries
                .map((entry) => ({ entry, name: entry.match(/^([\w-]+)\.(?:ya?ml|json)$/i)?.[1] ?? '' }))
                .filter(({ name }) => name.length > 0);
            const stats = await Promise.all(named.map(({ entry }) => this.context.fs.stat(join(layer.path, entry))));
            named.forEach(({ name }, i) => {
                if (stats[i]?.isFile()) candidates.add(name);
            });
        }
        const roots = await this.ruleRoots();
        const entries: RuleListPresetEntry[] = [];
        for (const name of [...candidates].sort()) {
            try {
                const rawRules = await loadPresetRules(name, { roots });
                const rules = this.formatPresetRules(name, rawRules);
                entries.push({ name, ruleCount: rules.length, rules });
            } catch {
                // not a valid preset — skip
            }
        }
        return entries;
    }

    private async listDiscoveredRuleFiles(): Promise<RuleListServiceResult> {
        const layers = await this.existingRuleSourceLayers();
        const merged = new Map<string, { absolutePath: string; source: string }>();
        for (const layer of layers) {
            for (const file of await this.listRuleFilesInLayer(layer.path)) {
                if (!merged.has(file)) merged.set(file, { absolutePath: join(layer.path, file), source: layer.id });
            }
        }

        const files: RuleListFileEntry[] = [];
        for (const [file, entry] of [...merged.entries()].sort(([left], [right]) => left.localeCompare(right))) {
            try {
                const { rules } = await loadRuleFile(entry.absolutePath);
                files.push({
                    path: file,
                    source: entry.source,
                    valid: true,
                    ruleCount: rules.length,
                    ruleIds: rules.map((rule) => rule.id).sort(),
                });
            } catch (error) {
                files.push({
                    path: file,
                    source: entry.source,
                    valid: false,
                    ruleCount: 0,
                    ruleIds: [],
                    error: this.errorText(error),
                });
            }
        }

        const byCategory = new Map<string, RuleListFileEntry[]>();
        const uncategorized: RuleListFileEntry[] = [];
        for (const file of files) {
            const cat = this.categoryName(file.path);
            if (cat === null) {
                uncategorized.push(file);
            } else {
                const list = byCategory.get(cat) ?? [];
                list.push(file);
                byCategory.set(cat, list);
            }
        }
        const categoryNames = [...byCategory.keys()].sort();
        const categories = categoryNames.map((name) => ({
            name,
            files: byCategory.get(name) ?? [],
        }));

        return {
            preset: undefined,
            ruleCount: files.reduce((count, file) => count + file.ruleCount, 0),
            rules: [],
            mode: files.length === 0 ? 'empty' : categoryNames.length > 0 ? 'layered' : 'flat',
            layers: layers.map((layer, index) => ({ id: layer.id, path: layer.path, priority: index })),
            totalFiles: files.length,
            categories,
            uncategorized,
            presets: [],
        };
    }

    private async existingRuleSourceLayers(): Promise<RuleSourceLayer[]> {
        const layers: RuleSourceLayer[] = [];
        for (const layer of (await this.ruleSourceLayers({ includeBundled: false })).sort(
            (a, b) => a.priority - b.priority,
        )) {
            if (await this.context.fs.exists(layer.path)) layers.push(layer);
        }
        return layers;
    }

    private async listRuleFilesInLayer(root: string): Promise<string[]> {
        const categoryDirs = await this.listCategoryDirs(root);
        if (categoryDirs.length > 0) {
            const files: string[] = [];
            for (const category of categoryDirs) {
                files.push(...(await this.listRuleFiles(root, category)));
            }
            return files.sort();
        }
        return (await this.listRuleFiles(root, '')).sort();
    }

    private async listCategoryDirs(root: string): Promise<string[]> {
        const entries = (await this.context.fs.readDir(root)).filter((e) => e !== 'presets').sort();
        const stats = await Promise.all(entries.map((entry) => this.context.fs.stat(join(root, entry))));
        return entries.filter((_, i) => stats[i]?.isDirectory());
    }

    private async listRuleFiles(root: string, relativeDir: string): Promise<string[]> {
        const { fs } = this.context;
        const dir = join(root, relativeDir);
        const entries = (await fs.readDir(dir)).sort();
        const stats = await Promise.all(
            entries.map((entry) => fs.stat(join(root, relativeDir.length === 0 ? entry : join(relativeDir, entry)))),
        );
        const files: string[] = [];
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            if (entry === undefined) continue;
            const stat = stats[i];
            const relativePath = relativeDir.length === 0 ? entry : join(relativeDir, entry);
            if (stat?.isDirectory()) {
                files.push(...(await this.listRuleFiles(root, relativePath)));
            } else if (stat?.isFile() && /\.(ya?ml|json)$/i.test(entry)) {
                files.push(relativePath);
            }
        }
        return files;
    }

    private categoryName(path: string): string | null {
        const normalized = relative('.', path);
        const separatorIndex = normalized.indexOf('/');
        return separatorIndex > 0 ? normalized.slice(0, separatorIndex) : null;
    }
}

const TRACE_PRESET = /^[A-Za-z0-9._-]+$/;

function projectRuleTraceRun(run: RuleRunRow, cwd: string, secretValues: readonly string[]): RuleTraceRun {
    const sourceValue = traceSourceValue(run, secretValues);
    const nextAction = ruleTraceNextAction(run.source_kind, sourceValue);
    const startedAt = ruleTraceTimestamp(run.started_at);
    const completedAt = run.completed_at === null ? null : ruleTraceTimestamp(run.completed_at);
    return {
        ...run,
        started_at: startedAt,
        completed_at: completedAt,
        metadata_json: safeRuleMetadata(run.metadata_json, secretValues),
        project: systemEventProjectContext(cwd),
        source: { kind: boundedTraceText(run.source_kind, secretValues), value: sourceValue },
        timing: { startedAt, completedAt, durationMs: run.duration_ms },
        policy: {
            failOn: run.fail_on ?? 'unavailable',
            stopOnFirst: run.stop_on_first ?? 'none',
            fixMode: run.fix_mode,
            dryRun: run.dry_run === 1,
        },
        outcome: run.status === 'done' ? 'success' : run.status === 'failed' ? 'failure' : 'unavailable',
        ...(nextAction !== undefined ? { nextAction } : {}),
    };
}

function projectRuleTraceEvaluation(evaluation: RuleEvalRunRow, secretValues: readonly string[]): RuleTraceEvaluation {
    const startedAt = ruleTraceTimestamp(evaluation.started_at);
    const completedAt = evaluation.completed_at === null ? null : ruleTraceTimestamp(evaluation.completed_at);
    return {
        ...evaluation,
        started_at: startedAt,
        completed_at: completedAt,
        error: evaluation.error === null ? null : redactAndBound(evaluation.error, secretValues, 512),
        findings_json: safeRuleArrayJson(evaluation.findings_json, 'finding', secretValues),
        fixes_json: safeRuleArrayJson(evaluation.fixes_json, 'fix', secretValues),
        timing: {
            startedAt,
            completedAt,
            durationMs: evaluation.duration_ms,
        },
        findings: evaluation.finding_count,
        fixes: evaluation.fix_count,
    };
}

function traceSourceValue(run: RuleRunRow, secretValues: readonly string[]): string {
    const value = run.source_value ?? run.preset;
    return typeof value === 'string' && value.length > 0 ? boundedTraceText(value, secretValues, 512) : 'unavailable';
}

function ruleTraceNextAction(sourceKind: string, sourceValue: string): SystemEventAction | undefined {
    if (sourceKind === 'preset' && TRACE_PRESET.test(sourceValue)) {
        return { label: 'Run preset', kind: 'command', value: `spur rule run --preset ${sourceValue}` };
    }
    if (sourceKind === 'file' && sourceValue !== 'unavailable' && !/[\0\r\n]/.test(sourceValue)) {
        return { label: 'Inspect rule source', kind: 'path', value: sourceValue };
    }
    return undefined;
}

function safeRuleMetadata(metadataJson: string, secretValues: readonly string[]): string {
    try {
        const parsed = JSON.parse(metadataJson);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '{}';
        const source = parsed as Record<string, unknown>;
        const projected: Record<string, string> = {};
        for (const field of ['cwd', 'rule']) {
            if (typeof source[field] === 'string')
                projected[field] = boundedTraceText(source[field], secretValues, 512);
        }
        return JSON.stringify(projected);
    } catch {
        return '{}';
    }
}

function safeRuleArrayJson(
    json: string | null,
    kind: 'finding' | 'fix',
    secretValues: readonly string[],
): string | null {
    if (!json) return null;
    try {
        const parsed = JSON.parse(json);
        if (!Array.isArray(parsed)) return null;
        const fields =
            kind === 'finding'
                ? ['ruleId', 'severity', 'filePath', 'line', 'column', 'code', 'kind']
                : ['ruleId', 'filePath', 'start', 'end', 'mode'];
        const projected = parsed.slice(0, 100).map((item) => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) return {};
            const source = item as Record<string, unknown>;
            const out: Record<string, string | number | boolean | null> = {};
            for (const field of fields) {
                const value = source[field];
                if (typeof value === 'string') out[field] = boundedTraceText(value, secretValues, 512);
                else if (typeof value === 'number' || typeof value === 'boolean' || value === null) out[field] = value;
            }
            return out;
        });
        return JSON.stringify(projected);
    } catch {
        return null;
    }
}

function boundedTraceText(value: string, secretValues: readonly string[], limit = 256): string {
    return redactAndBound(value.replace(/[\r\n]+/g, ' '), secretValues, limit);
}

function ruleTraceTimestamp(value: string): string {
    return Number.isFinite(Date.parse(value)) ? value : 'unavailable';
}

function compareRuleEntries(left: RuleListEntry, right: RuleListEntry): number {
    return left.file.localeCompare(right.file) || left.id.localeCompare(right.id);
}

function highestRuleSeverity(rules: readonly ConstraintRule[]): FailOnSeverity {
    return rules.reduce<FailOnSeverity>(
        (highest, rule) => (SEVERITY_RANK[rule.severity] > SEVERITY_RANK[highest] ? rule.severity : highest),
        'info',
    );
}
