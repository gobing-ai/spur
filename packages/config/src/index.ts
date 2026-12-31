import { getEnvVars } from '@gobing-ai/ts-utils';
import { z } from 'zod';
import { boardModuleDeclarationsSchema } from './board-modules';
import { improvementConfigSchema } from './improvement';
import { isRfc3339Timestamp } from './rfc3339';

// NOTE: this is the CF-safe CORE entry of @gobing-ai/spur-config.
// It has ZERO runtime deps beyond zod — no `yaml`, no `node:fs`, no `node:path`.
// Node-only concerns (bundled-config, template-renderer, the loader, folder resolution,
// embedded-schema resolution) live in the `./loader` subpath. The Cloudflare Workers
// bundle imports ONLY this core (ADR-027).

/** Spur environment variable names consumed by app-layer packages. */
export const SPUR_ENV_VARS = {
    nodeEnv: 'NODE_ENV',
    port: 'PORT',
    host: 'HOST',
    publicApiUrl: 'PUBLIC_API_URL',
    databaseUrl: 'DATABASE_URL',
    a2aEnabled: 'SPUR_A2A_ENABLED',
    authTokenEnv: 'SPUR_AUTH_TOKEN_ENV',
    authLocalApi: 'SPUR_AUTH_LOCAL_API',
    mcpEnabled: 'SPUR_MCP_ENABLED',
    mcpNamespace: 'SPUR_MCP_NAMESPACE',
    gatewayPort: 'SPUR_GATEWAY_PORT',
    gatewayAllowedHosts: 'SPUR_GATEWAY_ALLOWED_HOSTS',
    requireCoverageCert: 'SPUR_REQUIRE_COVERAGE_CERT',
} as const;

export * from './env-registry';

/**
 * Retired per-surface G93 auth selectors rejected by the loader and env adapter (G94).
 * Maps each retired variable to the unified config key that replaces it; the vocabulary is
 * kept internal to the rejection diagnostic and never prints a value.
 */
export const RETIRED_SERVER_AUTH_ENV_VARS: Readonly<Record<string, string>> = {
    SPUR_MCP_AUTH_ENV: 'server.auth.tokenEnv',
    SPUR_A2A_AUTH_ENV: 'server.auth.tokenEnv',
};

/**
 * Refuse the retired per-surface selectors (G94 R2). Presence is `!== undefined`, so a defined
 * empty string counts and `undefined` is absent. Checked after effective env population so
 * process exports and loaded dotenv both obey it; the message names the replacement only.
 */
export function assertNoRetiredServerAuthEnv(env: Record<string, string | undefined>): void {
    const offenders = Object.entries(RETIRED_SERVER_AUTH_ENV_VARS)
        .filter(([name]) => env[name] !== undefined)
        .map(([name, replacement]) => `${name} (use ${replacement})`);
    if (offenders.length === 0) return;
    throw new RetiredServerAuthConfigError(
        `Retired server auth environment settings are no longer supported: ${offenders.join(', ')}. ` +
            'Set server.auth.tokenEnv to the variable holding the operator token, remove the retired variable, and restart.',
    );
}

/**
 * A config load refused because it still names a retired G94 server auth setting.
 *
 * The loader and env adapter fail with this class; service startup treats it as fatal instead
 * of the ordinary env-only degradation (G94 R3/R4 require the process to refuse before bind).
 */
export class RetiredServerAuthConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'RetiredServerAuthConfigError';
    }
}

/** True when a config load failure is the retired-server-auth refusal (never degrade it). */
export function isRetiredServerAuthConfigError(error: unknown): boolean {
    return (
        error instanceof RetiredServerAuthConfigError ||
        (error instanceof Error &&
            /^Retired server auth (?:settings|environment settings) are no longer supported/.test(error.message))
    );
}

/** Valid MCP project namespace grammar: 2–16 lowercase alphanumeric characters starting with a letter. */
export const MCP_NAMESPACE_PATTERN = /^[a-z][a-z0-9]{1,15}$/;

/** Logging levels accepted by Spur app configuration. */
export const SPUR_LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

/**
 * Canonical default task folder — the SINGLE source of truth for this literal.
 * Every other surface derives from `.spur/config.yaml` or falls back to this constant.
 * Duplicated only as an explicit CF-safe literal (see planning-folder-hardcode rule).
 */
export const DEFAULT_TASKS_DIR = 'docs/tasks';

/**
 * Canonical default feature folder — the SINGLE source of truth for this literal.
 * Every other surface derives from `.spur/config.yaml` or falls back to this constant.
 * Duplicated only as an explicit CF-safe literal (see planning-folder-hardcode rule).
 */
export const DEFAULT_FEATURES_DIR = 'docs/features';

/** Canonical default SQLite database path for local Spur projects. */
export const DEFAULT_DATABASE_URL = '.spur/spur.db';

/** Explicit in-memory SQLite URL. Intended for tests and caller-injected ephemeral runs only. */
export const IN_MEMORY_DATABASE_URL = ':memory:';

// ---- Shared config sub-schemas ----

/** Zod schema for a single task-folder entry: base counter + optional label. */
export const folderConfigSchema = z.object({
    baseCounter: z.number().int().nonnegative().default(0),
    label: z.string().optional(),
});

/** Inferred type for {@link folderConfigSchema}. */
export type FolderConfig = z.infer<typeof folderConfigSchema>;

/**
 * A required-with-default folder path that tolerates an explicit YAML `null`.
 * An empty YAML key (`active:` with no value) parses to `null`; treat that the same
 * as a missing key — "use the default" — rather than a type error. Without this, a
 * blank `active:`/`dir:` line would throw a ZodError and wedge config loading; the
 * contract is that a malformed/blank folder value degrades to the canonical default.
 */
function folderPathWithDefault(defaultPath: string) {
    return z.preprocess((v) => (v == null ? undefined : v), z.string().default(defaultPath));
}

import { ALL_FINDING_CODES, FINDING_CODES, type FindingCode, isFindingCode } from './finding-codes';

export { ALL_FINDING_CODES, FINDING_CODES, type FindingCode, isFindingCode };

/**
 * Zod schema for the `tasks:` config block (design §9).
 *
 * ```yaml
 * tasks:
 *   folders:
 *     docs/tasks: { baseCounter: 0, label: Core }
 *   active: docs/tasks
 *   severity:
 *     L3.plan-format: off
 * ```
 *
 * `folders` is a map of folder path → {@link folderConfigSchema} (absorbs the
 * legacy `docs/.tasks/config.json` folders + baseCounter); `active` is the
 * default folder for `create`; `severity` overrides rule severities by code.
 */
export const tasksConfigSchema = z
    .object({
        folders: z.record(z.string(), folderConfigSchema).default({}),
        active: folderPathWithDefault(DEFAULT_TASKS_DIR),
        severity: z.record(z.string(), z.enum(['error', 'warning', 'off'])).optional(),
    })
    .superRefine((data, ctx) => {
        if (data.severity) {
            for (const code of Object.keys(data.severity)) {
                if (!isFindingCode(code)) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        path: ['severity', code],
                        message: `Unknown finding code "${code}" in severity overrides map`,
                    });
                }
            }
        }
    });

/** Inferred type for {@link tasksConfigSchema}. */
export type TasksConfig = z.infer<typeof tasksConfigSchema>;

// ---- Features config ----

/** Zod schema for the `features:` config block (design §9). */
export const featuresConfigSchema = z.object({
    dir: folderPathWithDefault(DEFAULT_FEATURES_DIR),
});

/** Inferred type for {@link featuresConfigSchema}. */
export type FeaturesConfig = z.infer<typeof featuresConfigSchema>;

// ---- Agent config (app section) ----

/**
 * Executor capability tiers (0343). Live vocabulary is five values:
 * `cheap | standard | capable-1 | capable-2 | capable-3`.
 * Bare `capable` is accepted during the deprecation window as a synonym for
 * `capable-1` (must stay in lockstep with domain `capabilityTierSchema`).
 * CF-safe core cannot import domain — the enum + preprocess are mirrored here.
 */
export const EXECUTOR_CAPABILITY_TIERS = ['cheap', 'standard', 'capable-1', 'capable-2', 'capable-3'] as const;

/** Executor capability tier (canonical post-0343 values only). */
export type ExecutorCapabilityTier = (typeof EXECUTOR_CAPABILITY_TIERS)[number];

/** Normalize legacy bare `capable` → `capable-1` (strings only; callers pass non-strings through). */
function normalizeExecutorTier(value: string): string {
    return value === 'capable' ? 'capable-1' : value;
}

/**
 * Zod schema for an executor `tier` field.
 * Missing/null → undefined (optional). Legacy bare `capable` → `capable-1`.
 */
export const executorCapabilityTierSchema = z.preprocess((value) => {
    if (value === undefined || value === null) return undefined;
    // Non-strings pass through unchanged so the enum rejects them with a hard error.
    return typeof value === 'string' ? normalizeExecutorTier(value) : value;
}, z.enum(EXECUTOR_CAPABILITY_TIERS).optional());

/**
 * Layer-1 role ids (task 0535) — the closed `--agent` role vocabulary (0536).
 * The role table's SSOT is `agent.roles` in `config/config.global.yaml`
 * (0647/ADR-078); `DEFAULT_AGENT_ROLES` and `plugins/sp/references/roles.md`
 * are parity-gated projections (`plugins/sp/tests/roles.test.ts` R9). Kept as a
 * CF-safe literal so the config-load collision guard (0537 R4) can prove the
 * role / executor / spec-id selector namespaces pairwise disjoint.
 */
export const AGENT_ROLE_NAMES = ['scribe', 'coder', 'reviewer', 'planner'] as const;

/** A Layer-1 role id (`--agent` role selector vocabulary). */
export type AgentRoleName = (typeof AGENT_ROLE_NAMES)[number];

/** A role's tier + folded canonical stages — the Layer-1 row shape (0572). */
export interface AgentRoleSpec {
    tier: ExecutorCapabilityTier;
    stages: readonly string[];
}

/**
 * The Layer-1 role table FALLBACK (ADR-078, task 0647 — was the SSOT under
 * ADR-061): role → tier + folded stages. The SSOT is now the config layer's
 * `agent.roles`, shipped in `config/config.global.yaml`; this constant applies
 * only when no config layer supplies a table at all, which the CF-safe core
 * requires since it must resolve roles with no filesystem access. Its values
 * must stay BYTE-IDENTICAL to the shipped table — a fallback that differed
 * would turn a missing config file into a silent behavior change. The markdown
 * table survives as a second parity-gated projection; edit the shipped config
 * SSOT first, then update both projections. `stages` is load-bearing: it is how a role-only dispatch reaches
 * the stage registry's `model_policy` (`AgentService.resolveCanonicalStage`);
 * a role's `tier` must not sit below the highest `min_tier` among its folded
 * stages (enforced against the projection by `plugins/sp/tests/roles.test.ts` R4).
 */
export const DEFAULT_AGENT_ROLES: ReadonlyMap<AgentRoleName, AgentRoleSpec> = new Map([
    ['scribe', { tier: 'cheap', stages: ['changelog'] }],
    ['coder', { tier: 'standard', stages: ['implement', 'test', 'wrap'] }],
    ['reviewer', { tier: 'capable-1', stages: ['verify', 'review', 'dogfood'] }],
    ['planner', { tier: 'capable-2', stages: ['plan', 'refine', 'brainstorm'] }],
]);

/**
 * Per-field override for a role under `agent.roles` (0572): a present field
 * replaces the `DEFAULT_AGENT_ROLES` value for that role; an omitted field
 * keeps the default. A role absent from the override map uses the default
 * wholesale. The vocabulary is closed — re-tier/re-stage only, never invent
 * roles (0536).
 */
export interface AgentRoleOverride {
    tier?: ExecutorCapabilityTier;
    stages?: readonly string[];
}

/**
 * Schema for a single named executor profile under `agent.executors`.
 *
 * An executor pairs a canonical coding-agent (`agent`) with an optional opaque
 * `model` override. `name` is the selector key referenced from `agent.default`
 * and stage-registry model_policy (`default-by-phase` removed in task 0452).
 * `agent`/`model` are validated as non-empty strings here; canonicalization and
 * usability checks happen at resolution time.
 *
 * `tier` (0343): declare `cheap | standard | capable-1 | capable-2 | capable-3`.
 * Never invent capable-2/3 via inference — only declare those explicitly.
 */
// ---- Executor capability attestation (task 0706) ----

/**
 * Closed capability axes (0706 R1): what the native platform enforces around a
 * dispatched child process. Deliberately independent of the model `tier` —
 * tier is a cost/quality signal and must never imply a permission (0706 Q&A).
 */
export const EXECUTION_CAPABILITY_AXES = [
    'fsRead',
    'fsWrite',
    'networkEgress',
    'processSpawn',
    'externalMutationApproval',
] as const;

/** A closed capability axis id. */
export type ExecutionCapabilityAxis = (typeof EXECUTION_CAPABILITY_AXES)[number];

/**
 * Session-capability axes (B8 R4): per-agent dispatch abilities declared by the
 * runner's capability record (`@gobing-ai/ts-ai-runner` `getAgentSessionCapability`),
 * not attested by operator config. Unlike execution axes there is no `enforced`
 * state to observe — a `true` record satisfies both requirement levels, `false`
 * or a missing record satisfies neither (fail-closed).
 */
export const SESSION_CAPABILITY_AXES = ['resumeById', 'sessionDir', 'persistentStdin', 'structuredOutput'] as const;

/** A session-capability axis id. */
export type SessionCapabilityAxis = (typeof SESSION_CAPABILITY_AXES)[number];

/** Closed axis vocabulary an `agent.run` stage may require (execution + session axes). */
export const AGENT_RUN_CAPABILITY_AXES = [...EXECUTION_CAPABILITY_AXES, ...SESSION_CAPABILITY_AXES] as const;

/** Any capability axis id a stage requirement may name. */
export type AgentRunCapabilityAxis = (typeof AGENT_RUN_CAPABILITY_AXES)[number];

/**
 * Observed enforcement state of one axis (0706 R2). The ordering that matters
 * is monotonic satisfaction: `enforced` satisfies any requirement, `available`
 * satisfies availability-only requirements, `unavailable`/`unknown` satisfy
 * nothing. Missing data resolves to `unknown` — never a permissive default.
 */
export const EXECUTION_CAPABILITY_STATES = ['enforced', 'available', 'unavailable', 'unknown'] as const;

/** An observed enforcement state. */
export type ExecutionCapabilityState = (typeof EXECUTION_CAPABILITY_STATES)[number];

/** Who asserted a capability fact (0706 R2/R7). `unattested` = no data. */
export const EXECUTION_CAPABILITY_PROVENANCES = ['native-known', 'operator-configured', 'unattested'] as const;

/** A capability provenance id. */
export type ExecutionCapabilityProvenance = (typeof EXECUTION_CAPABILITY_PROVENANCES)[number];

/** One axis attestation: state plus the provenance that asserts it. */
export const ExecutionCapabilityAttestationSchema = z.object({
    state: z.enum(EXECUTION_CAPABILITY_STATES),
    provenance: z.enum(EXECUTION_CAPABILITY_PROVENANCES),
});

/** One axis attestation. */
export type ExecutionCapabilityAttestation = z.infer<typeof ExecutionCapabilityAttestationSchema>;

/**
 * Executor-side attestation block (0706 R1/R3): closed, versioned vocabulary.
 * Partial axis maps are valid — any axis absent here resolves to `unknown`
 * at comparison time (0706 R2).
 */
export const ExecutionCapabilitiesSchema = z.object({
    version: z.literal(1),
    // .partial(): Zod v4 record-with-enum-keys is exhaustive by default; the
    // contract here is explicitly partial — undeclared axes resolve to `unknown`
    // at comparison time (0706 R2).
    axes: z.partialRecord(z.enum(EXECUTION_CAPABILITY_AXES), ExecutionCapabilityAttestationSchema),
});

/** Executor-side attestation block. */
export type ExecutionCapabilities = z.infer<typeof ExecutionCapabilitiesSchema>;

/**
 * Stage-side minimum requirement per axis (0706 R4): the least state that
 * satisfies the stage. `enforced` demands the control be enforced; `available`
 * demands at least availability. `unknown` can never satisfy either.
 */
export const EXECUTION_CAPABILITY_REQUIREMENTS = ['available', 'enforced'] as const;

/** A stage-side capability requirement level. */
export type ExecutionCapabilityRequirement = (typeof EXECUTION_CAPABILITY_REQUIREMENTS)[number];

/** `agent.run` `requiresCapabilities` option shape (0706 R4, B8 R4) — axis → minimum state. Partial: an action declares only the axes it requires. Session axes (B8) compare against the runner's capability record instead of executor attestation. */
export const RequiresCapabilitiesSchema = z.partialRecord(
    z.enum(AGENT_RUN_CAPABILITY_AXES),
    z.enum(EXECUTION_CAPABILITY_REQUIREMENTS),
);

/** `agent.run` `requiresCapabilities` option. */
export type RequiresCapabilities = z.infer<typeof RequiresCapabilitiesSchema>;

/** Who last wrote an executor's `disabled` state (B6 0890 R1): humans vs automatic writers. */
export const executorAvailabilityOwnerSchema = z.enum(['operator', 'quota', 'probe']);

/**
 * Ownership object form of `agent.executors[].disabled` (B6 0890 R1). `since`
 * and `reason` are required so an object disable always documents when and why;
 * a bare `true` (operator-owned) stays the human shortcut without provenance.
 */
export const executorDisabledObjectSchema = z.object({
    owner: executorAvailabilityOwnerSchema,
    /** RFC 3339 timestamp of when this state was written. */
    since: z.string().refine(isRfc3339Timestamp, { message: 'since must be an RFC 3339 timestamp' }),
    /** Cause label, e.g. `agent.quota.exhausted <executor>`. */
    reason: z.string().min(1),
    /** 1740: optional UTC reset time the quota window recovers at; absent = unknown. */
    resets_at: z.string().refine(isRfc3339Timestamp, { message: 'resets_at must be an RFC 3339 timestamp' }).optional(),
});

/** Stored `disabled` value: bare boolean (operator-owned when `true`) or ownership object. */
export type ExecutorDisabledValue = boolean | z.infer<typeof executorDisabledObjectSchema>;

/**
 * Schema for a single named executor profile under `agent.executors`.
 *
 * An executor pairs a canonical coding-agent (`agent`) with an optional opaque
 * `model` override. `name` is the selector key referenced from `agent.default`
 * and stage-registry model_policy (`default-by-phase` removed in task 0452).
 * `agent`/`model` are validated as non-empty strings here; canonicalization and
 * usability checks happen at resolution time.
 *
 * `tier` (0343): declare `cheap | standard | capable-1 | capable-2 | capable-3`.
 * Never invent capable-2/3 via inference — only declare those explicitly.
 * `executionCapabilities` (0706) is orthogonal to `tier`: it attests what the
 * native platform enforces, not model quality.
 *
 * `disabled` (111 R1/R2; ownership widened B6 0890 R1): routing kill-switch.
 * Accepts a boolean or an ownership object (`{owner, since, reason}` — see
 * {@link executorDisabledObjectSchema}). The zod default applies `false` AFTER
 * the global/project raw merge, so a project layer omitting the field inherits
 * the global `true` and an explicit project `false` overrides it. Other shapes
 * fail validation (no `"true"`/`1` coercion). Readers never inspect the raw
 * shape — {@link normalizeExecutorAvailability} is the single reader.
 */
export const AgentExecutorConfigSchema = z.object({
    name: z.string().min(1),
    agent: z.string().min(1),
    model: z.string().min(1).optional(),
    // 1734: optional quota-account override; blank or whitespace-only rejected.
    account: z.string().trim().min(1).optional(),
    // 1738: optional review-vendor override; blank or whitespace-only rejected.
    vendor: z.string().trim().min(1).optional(),
    tier: executorCapabilityTierSchema.optional(),
    executionCapabilities: ExecutionCapabilitiesSchema.optional(),
    disabled: z.union([z.boolean(), executorDisabledObjectSchema]).default(false),
});

/**
 * `agent.routing` — the operator-owned stage-tier policy (feature B22, task 1736).
 * Absent means current behaviour; a present block is enabled unless `enabled: false`.
 * Nested objects are closed: an unknown key fails the load naming the key and the
 * keys it accepts. Lists replace on layer merge (project wins, `[]` included).
 */
const ROUTING_TIER = z.enum(EXECUTOR_CAPABILITY_TIERS);
/** Design §4 names the repair escalation key `then`; computed here so the lint rule for thenable literals does not fire on a data key. */
const REPAIR_ESCALATION_KEY = 'then' as const;
const ROUTING_PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const;
const routingNonNegativeInt = z.number().int().min(0);

function rucUnknownKeys(
    value: Record<string, unknown>,
    accepted: readonly string[],
    ctx: z.RefinementCtx,
    what: string,
): void {
    for (const key of Object.keys(value)) {
        if (!accepted.includes(key)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: [key],
                message: `Unknown ${what} "${key}" — accepted: ${accepted.join(', ')}`,
            });
        }
    }
}

const routingDesignSchema = z
    .object({
        feature: ROUTING_TIER.default('capable-3'),
        task: ROUTING_TIER.default('capable-2'),
        approve: z.array(z.enum(ROUTING_PRIORITIES)).default(['P0', 'P1']),
    })
    .catchall(z.unknown())
    .superRefine((value, ctx) => rucUnknownKeys(value, ['feature', 'task', 'approve'], ctx, 'design key'));

const routingImplementSchema = z
    .object({
        simple: ROUTING_TIER.default('standard'),
        normal: ROUTING_TIER.default('capable-1'),
        complex: ROUTING_TIER.default('capable-2'),
    })
    .catchall(z.unknown())
    .superRefine((value, ctx) => rucUnknownKeys(value, ['simple', 'normal', 'complex'], ctx, 'implement complexity'));

const routingVerifySchema = z
    .object({
        default: ROUTING_TIER.default('capable-2'),
        P0: ROUTING_TIER.default('capable-3'),
        P1: ROUTING_TIER.default('capable-3'),
        prefer_other_vendor: z.boolean().default(true),
    })
    .catchall(z.unknown())
    .superRefine((value, ctx) =>
        rucUnknownKeys(value, ['default', 'P0', 'P1', 'prefer_other_vendor'], ctx, 'verify key'),
    );

const routingRepairSchema = z
    .object({
        same_tier: routingNonNegativeInt.default(1),
        [REPAIR_ESCALATION_KEY]: ROUTING_TIER.default('capable-2'),
    })
    .catchall(z.unknown())
    .superRefine((value, ctx) => rucUnknownKeys(value, ['same_tier', 'then'], ctx, 'repair key'));

const routingQuotaSchema = z
    .object({
        climb: z.array(z.enum(ROUTING_PRIORITIES)).default(['P0', 'P1']),
        max_wait_minutes: routingNonNegativeInt.default(60),
        max_climbs: routingNonNegativeInt.default(3),
    })
    .catchall(z.unknown())
    .superRefine((value, ctx) => rucUnknownKeys(value, ['climb', 'max_wait_minutes', 'max_climbs'], ctx, 'quota key'));

/**
 * `agent.routing` policy block (task 1736): closed nested objects with the §4 defaults.
 * Absent = legacy routing; `{}` = enabled with these defaults.
 */
export const RoutingPolicySchema = z
    .object({
        enabled: z.boolean().default(true),
        design: routingDesignSchema.default({ feature: 'capable-3', task: 'capable-2', approve: ['P0', 'P1'] }),
        implement: routingImplementSchema.default({ simple: 'standard', normal: 'capable-1', complex: 'capable-2' }),
        verify: routingVerifySchema.default({
            default: 'capable-2',
            P0: 'capable-3',
            P1: 'capable-3',
            prefer_other_vendor: true,
        }),
        repair: routingRepairSchema.default({ same_tier: 1, [REPAIR_ESCALATION_KEY]: 'capable-2' }),
        quota: routingQuotaSchema.default({ climb: ['P0', 'P1'], max_wait_minutes: 60, max_climbs: 3 }),
    })
    .catchall(z.unknown())
    .superRefine((value, ctx) =>
        rucUnknownKeys(value, ['enabled', 'design', 'implement', 'verify', 'repair', 'quota'], ctx, 'routing key'),
    );

/** Inferred shape of the `agent.routing` policy block (task 1736). */
export type RoutingPolicy = z.infer<typeof RoutingPolicySchema>;

/**
 * Thrown by {@link resolveExecutor} when the referenced executor profile is
 * explicitly disabled (111 R4). Distinct from the unknown-reference error so
 * spawn paths can name the fix (enable the profile) instead of mislabeling it
 * as a dangling reference.
 */
export class ExecutorDisabledError extends Error {
    constructor(name: string) {
        super(`Executor "${name}" is disabled by config (agent.executors.${name}.disabled)`);
        this.name = 'ExecutorDisabledError';
    }
}

/** A single executor profile entry. */
export type AgentExecutorConfig = z.infer<typeof AgentExecutorConfigSchema>;

/** Normalized availability view (B6 0890 R1) — the only shape code may inspect. */
export interface ExecutorAvailability {
    disabled: boolean;
    /** `operator` for bare booleans, the object's owner otherwise; undefined when enabled. */
    owner: z.infer<typeof executorAvailabilityOwnerSchema> | undefined;
    since: string | undefined;
    reason: string | undefined;
    /** 1740: optional UTC reset time carried on a quota disable; undefined = unknown. */
    resetsAt?: string | undefined;
}

/**
 * The single reader of the raw `agent.executors[].disabled` shape (B6 0890 R1).
 * A bare `true` is operator-owned because only humans write booleans; automatic
 * writers always emit the object form, which carries its own owner. A bare
 * `false` (or an enabled entry) carries no owner at all.
 */
export function normalizeExecutorAvailability(raw: ExecutorDisabledValue | undefined): ExecutorAvailability {
    // Absent `disabled` (legacy executor entries, raw fixtures built without zod
    // parse) means enabled with no owner — the raw shape predates the 0890 object
    // form, and absence must not crash the object fallthrough below.
    if (raw === undefined || raw === null) {
        return { disabled: false, owner: undefined, since: undefined, reason: undefined, resetsAt: undefined };
    }
    if (typeof raw === 'boolean') {
        return raw
            ? { disabled: true, owner: 'operator', since: undefined, reason: undefined, resetsAt: undefined }
            : { disabled: false, owner: undefined, since: undefined, reason: undefined, resetsAt: undefined };
    }
    return { disabled: true, owner: raw.owner, since: raw.since, reason: raw.reason, resetsAt: raw.resets_at };
}

/**
 * Schema for one role's override under `agent.roles.<roleId>` (task 0572).
 * Per-field merge over `DEFAULT_AGENT_ROLES` — an omitted field keeps the
 * default. The record key is validated to the closed role vocabulary on the
 * `roles` field of {@link AgentConfigSchema}; unknown role ids fail config
 * load naming the accepted four.
 */
export const AgentRoleConfigSchema = z.object({
    tier: z.enum(EXECUTOR_CAPABILITY_TIERS).optional(),
    // `.min(1)`: an explicit empty array must not un-stage a role — an omitted
    // field keeps the default, so `[]` can only be an authoring error (0572 R10).
    stages: z.array(z.string().min(1)).min(1).optional(),
});

/** Inferred type for one role override — mirrors {@link AgentRoleOverride}. */
export type AgentRoleConfig = z.infer<typeof AgentRoleConfigSchema>;

// ---- Member identity (the project fleet's member fields) ----

/**
 * Agent-id format mirrored from `@gobing-ai/ts-ai-runner` `validateAgentId`
 * (`agent-spec.ts`: `^[a-z][a-z0-9_-]{1,63}$`). Mirrored — not imported — to keep this
 * CF-safe core free of a ts-ai-runner dependency (ADR-027). Keep in sync if the
 * runner's id format ever changes.
 */
// 0848: exported for the `spur task update --assignee` boundary — the same format
// check the retired team roster applied, now that assignment lives under `spur task`.
export const AGENT_ID_REGEX = /^[a-z][a-z0-9_-]{1,63}$/;

/**
 * The member fields identity derives from — the shape `memberLocalId` consumes and
 * the project fleet declaration carries (0857: the retired team roster and its
 * normalizing union are gone; `FleetMember` is the only member source).
 */
export interface MemberIdentity {
    /** Explicit stable id — wins outright in {@link memberLocalId} (0835 R3). */
    id?: string;
    /**
     * Executor name — optional since 0543: a role-only member (no executor)
     * resolves one through the tier ladder at materialization (R1).
     */
    executor?: string;
    /** Layer-1 role id (scribe | coder | reviewer | planner); typed routing field (0538 R3). */
    role?: AgentRoleName;
}

/**
 * Local member id (0251 + 0543 R3). `id` wins, then `executor`; a role-only
 * member (neither) derives from its role plus a 1-based declaration-order index
 * among role-only members sharing that role: `<role>-<n>`. Derived ids are
 * append-stable; arbitrary roster reordering is intentionally not stable.
 * The neither-role-nor-executor case yields `''` — R4 validation rejects that
 * member before it reaches materialization; callers treat `''` as invalid.
 */
/**
 * Local member id (0251 + 0543 R3 + 1075 R3). `id` wins, then ROLE — a member
 * declaring a role derives `<role>-<n>` over its role peers in declaration
 * order, and only a role-less member derives from its executor (with the
 * existing `-<position>` dedup). Role and executor no longer compete: pinning an
 * executor on a role member used to rename it (ADR-126 A4), so the executor
 * became part of the member's ADDRESS and an executor swap silently moved
 * occupancy. Derived ids are append-stable; arbitrary roster reordering is
 * intentionally not stable. The neither-role-nor-executor case yields `''` — R4
 * validation rejects that member before it reaches materialization; callers
 * treat `''` as invalid.
 */
export function memberLocalId(member: MemberIdentity, roster: readonly MemberIdentity[], index: number): string {
    if (member.id !== undefined) return member.id;
    // 0685 R4: one allocator covers every shape. Every derived id is checked
    // against the ids already allocated, so a derived id never collides with an
    // explicit id or another derived base — role ids included, which is new in
    // 1075 and why the role branch now runs the same collision guard as the
    // executor branch. Rosters without duplicates are byte-identical to the
    // pre-0685 derivation.
    // ponytail: prefix scan keeps append stability without persisted ids;
    // index allocations only if team rosters ever become large.
    const used = new Set<string>();
    const executorSeen = new Map<string, number>();
    const roleSeen = new Map<string, number>();
    for (let i = 0; i <= index; i++) {
        const current = i === index ? member : roster[i];
        if (current === undefined) continue;
        let localId: string;
        if (current.id !== undefined) {
            localId = current.id;
        } else if (current.role !== undefined) {
            let n = (roleSeen.get(current.role) ?? 0) + 1;
            localId = `${current.role}-${n}`;
            while (used.has(localId)) {
                n += 1;
                localId = `${current.role}-${n}`;
            }
            roleSeen.set(current.role, n);
        } else if (current.executor !== undefined) {
            const base = current.executor;
            let suffix = (executorSeen.get(base) ?? 0) + 1;
            executorSeen.set(base, suffix);
            localId = suffix === 1 ? base : `${base}-${suffix}`;
            while (used.has(localId)) {
                suffix += 1;
                localId = `${base}-${suffix}`;
            }
            executorSeen.set(base, suffix);
        } else {
            localId = '';
        }
        if (i === index) return localId;
        used.add(localId);
    }
    return '';
}

// ---- Project fleet declaration (0835, moved under `agent.fleet` by 0858) ----

/**
 * Schema for one member of a project fleet declaration
 * (`agent.fleet.members` in `<projectPath>/.spur/config.yaml`). Same member
 * fields the team roster carries that identity needs — `id`/`role`/`executor`
 * feed the frozen {@link memberLocalId} allocator unchanged — plus `enabled`: a
 * member set to `false` keeps its derived `<role>-<n>` index (deleting would
 * free the index and silently reallocate later members' ids) but is not
 * materialized. Deliberately minimal: no process/liveness fields ever (0835 R5
 * — desired state only; liveness is read from occupant/supervisor surfaces).
 */
/**
 * Source-owned metadata for a MANAGED fleet member (G95 1748). A managed member is reconciled from
 * an external source owner; unmanaged members stay operator-owned and are never rewritten.
 */
export const ManagedFleetMetadataSchema = z.object({
    /** Authorized source that owns this declaration; only it may plan/apply changes. */
    sourceOwner: z.string().min(1),
    /** Stable logical bot id grouping deployments across members. */
    logicalBotId: z.string().min(1),
    /** Advertised capability vocabulary. */
    capabilities: z.array(z.string().min(1)).optional(),
    /** Policy reference handed to G95 policy enforcement. */
    policyRef: z.string().min(1).optional(),
    /** Set when the source omitted the member: no new claims, heartbeat/completion retained. */
    draining: z.boolean().optional(),
});

/** Inferred type for {@link ManagedFleetMetadataSchema}. */
export type ManagedFleetMetadata = z.infer<typeof ManagedFleetMetadataSchema>;

/**
 * Schema for one project fleet member (`agent.fleet.members[]`), including the optional
 * source-owned `managed` metadata added by G95 1748. Shared by the declaration entry schema.
 */
export const FleetMemberSchema = z.object({
    /** Explicit stable id — wins outright in {@link memberLocalId} (0835 R3). */
    id: z.string().min(1).optional(),
    /** G95 1748: source-owned metadata; present only on managed entries. */
    managed: ManagedFleetMetadataSchema.optional(),
    /** Layer-1 role id; the closed vocabulary is shared with team members. */
    role: z
        .enum(AGENT_ROLE_NAMES, {
            error: (issue) =>
                new Error(`Unknown role "${issue.input}" — expected one of: ${AGENT_ROLE_NAMES.join(', ')}`),
        })
        .optional(),
    executor: z.string().min(1).optional(),
    /**
     * 1656 R3: pull-lane member — it has no local executor and no push transport; a bound remote
     * worker polls the hub for keyed requests. Requires an explicit `id` and is mutually exclusive
     * with executor, a2a, a2aEnv, project, authEnv, tokenCommand and gtdGitRemote.
     */
    remote: z.literal('pull').optional(),
    /** Agent Card host, URL or local path. Presence makes this an A2A-driven member (ADR-148). */
    a2a: z.string().min(1).optional(),
    /**
     * Registered local project (registry name or gateway prefix) owning the target member (1395 R1).
     * Resolved to the gateway's card URL at dispatch time, so a re-prefixed project keeps working.
     */
    project: z.string().min(1).optional(),
    /** Target member's local id inside `project` — the `-<member>` half of the remote instance id. */
    member: z.string().min(1).optional(),
    /**
     * NAME of the environment variable holding the card address — the machine-local form of `a2a`.
     * The roster is a project fact, but where a peer lives is a fact of each machine (ADR-116
     * amendment): the value comes from `~/.config/spur/.env` or the process environment, and a
     * host without it sees the member disabled instead of failing the load.
     */
    a2aEnv: z
        .string()
        .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'a2aEnv must be an environment variable name (for example PEER_A2A_URL)')
        .optional(),
    /** Sender-local Git remote authorized to supply this peer's GTD commits. */
    gtdGitRemote: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
        .optional(),
    /** NAME of the environment variable holding the A2A credential — never the credential itself. */
    authEnv: z
        .string()
        .regex(
            /^[A-Za-z_][A-Za-z0-9_]*$/,
            'authEnv must be an environment variable name (for example REMOTE_A2A_TOKEN)',
        )
        .optional(),
    /**
     * Pluggable credential COMMAND (G82 1546): an argv array executed WITHOUT a shell, whose trimmed
     * stdout is the bearer token — e.g. `["gcloud", "auth", "print-identity-token"]` for Cloud Run
     * OIDC. Mutually exclusive with `authEnv`; the token is cached in memory only and redacted from
     * every error, log and receipt.
     */
    tokenCommand: z.array(z.string().min(1)).min(1).optional(),
    purpose: z.string().optional(),
    /**
     * `<type>.<action>` globs this member accepts (G84 1581 R2), e.g. `["task.*"]`. Absent accepts
     * every registered SpurOp. Matching is enforced by the RECEIVER, and an entry matching no
     * registered row fails load naming the offending glob.
     */
    accepts: z.array(z.string().min(1)).optional(),
    /** Default true. `false` preserves the member's derived id index. */
    enabled: z.boolean().optional(),
});

/** Inferred type for {@link FleetMemberSchema}. */
export type FleetMember = z.infer<typeof FleetMemberSchema>;

/**
 * The closed dispatch-strategy vocabulary (0858 R1). Config owns the tuple so
 * the app can derive its `StrategyName` from it — `packages/app` may import
 * `packages/config`, never the reverse, and a second hand-written union in the
 * app would be a vocabulary fork.
 */
export const FLEET_STRATEGIES = ['rest', 'gtd'] as const;

/** One dispatch strategy name (`rest` | `gtd`). */
export type FleetStrategy = (typeof FLEET_STRATEGIES)[number];

/**
 * A fleet member entry: {@link FleetMemberSchema} plus the "at least one of
 * role/executor" rule (0543 R4).
 *
 * The refinements sits on the ENTRY, not on `AgentFleetSchema`: R8 requires one
 * load error to list EVERY issue, and a container-level `superRefine` never runs
 * when a sibling field of the container fails to parse (a non-boolean `enabled`
 * would hide the member issue). An item-level check is collected independently,
 * so all three issues of an invalid section surface together with their full
 * `agent.fleet.members.<n>` paths.
 */
export const FleetMemberEntrySchema = FleetMemberSchema.superRefine((member, ctx) => {
    // G95 1748: a managed entry is owned by an external source and must carry an explicit stable id.
    if (member.managed !== undefined && (member.id === undefined || member.id.trim() === '')) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['id'],
            message: 'a managed fleet member requires an explicit stable id',
        });
    }
    // 1656 R3: `remote: 'pull'` requires an explicit id and conflicts with every push/local target.
    if (member.remote === 'pull') {
        if (member.id === undefined || member.id.trim() === '') {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['id'],
                message: "a remote: 'pull' member requires an explicit stable id",
            });
        }
        for (const other of [
            'executor',
            'a2a',
            'a2aEnv',
            'project',
            'authEnv',
            'tokenCommand',
            'gtdGitRemote',
        ] as const) {
            if (member[other] !== undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: [other],
                    message: `remote: 'pull' and ${other} are mutually exclusive — a pull member is claimed by its bound worker, not dispatched to`,
                });
            }
        }
    }
    if (
        member.gtdGitRemote !== undefined &&
        ((member.a2a === undefined && member.a2aEnv === undefined) ||
            (member.authEnv === undefined && member.tokenCommand === undefined))
    ) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['gtdGitRemote'],
            message: 'gtdGitRemote requires an explicit A2A address and bearer credential',
        });
    }
    if (member.a2aEnv !== undefined) {
        for (const other of ['a2a', 'executor', 'project'] as const) {
            if (member[other] === undefined) continue;
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['a2aEnv'],
                message: `a2aEnv and ${other} are mutually exclusive — a2aEnv names where the member's card lives, so declare one target`,
            });
        }
    }
    if (member.a2a !== undefined && member.executor !== undefined) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['a2a'],
            message:
                'a2a and executor are mutually exclusive — an A2A member is driven by its Agent Card, not a local executor',
        });
    }
    if (member.a2a !== undefined && member.project !== undefined) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['project'],
            message:
                'project and a2a are mutually exclusive — a project-addressed member resolves its own card, so declare one target',
        });
    }
    if (member.project !== undefined && member.executor !== undefined) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['project'],
            message: 'project and executor are mutually exclusive — a project-addressed member runs in its own install',
        });
    }
    if (member.project !== undefined && member.member === undefined) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['member'],
            message: 'a project member needs the target member id (member: <id>) to address it',
        });
    }
    if (member.member !== undefined && member.project === undefined) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['project'],
            message: 'member is only meaningful with project — declare the project it belongs to',
        });
    }
    if (member.authEnv !== undefined && member.tokenCommand !== undefined) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['tokenCommand'],
            message:
                'authEnv and tokenCommand are mutually exclusive — declare the credential variable name OR the command that prints the token',
        });
    }
    if (member.project !== undefined && member.authEnv === undefined && member.tokenCommand === undefined) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['authEnv'],
            message:
                'a project member needs authEnv or tokenCommand — the credential for the target project A2A endpoint',
        });
    }
    if (
        member.role === undefined &&
        member.executor === undefined &&
        member.a2a === undefined &&
        member.a2aEnv === undefined &&
        member.project === undefined &&
        member.remote !== 'pull'
    ) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'must declare a role or an executor (or an a2a card, or a project) — at least one is required',
        });
    }
}).transform((member) => {
    if (member.a2aEnv === undefined) return member;
    // Resolved at load, so every consumer keeps reading `a2a`; the variable stays for diagnostics.
    const address = getEnvVars()[member.a2aEnv]?.trim();
    return address ? { ...member, a2a: address } : { ...member, enabled: false };
});

/**
 * Schema for the project fleet section `agent.fleet` (0858 R1) — project layer
 * only, enforced by the loader (`loader.ts`), which rejects a global-layer
 * `agent.fleet` rather than merging it. Replaces the `fleet.json` declaration
 * (0835/ADR-116 carrier change) and the retired `agent.team` roster.
 *
 * - `enabled` — the single fleet switch; gates materialization and autostart at
 *   `spur self serve`. Default `false`: declaring a roster must not start processes
 *   by accident.
 * - `strategy` — the dispatch-strategy SSOT, reconciled into `project_strategy`
 *   at serve start (0859).
 * - `orchestrator` — 0836 R1/R2: the `memberLocalId` of the one planner-role
 *   member carrying `purpose: 'orchestrator'` that may act as the project's
 *   orchestrator. Absent = no orchestrator declared (resolves `missing`, never
 *   inferred — Q&A: error, never search).
 * - `members` — may be empty; a project with no enabled members resolves to a
 *   fleet whose `missing` names the fix (R7), it is not a schema error.
 *
 * Zod paths stay `agent.fleet.<field>`, so an invalid section names every issue
 * with its declaration path (R8).
 */
/** G95 1750: managed-access intent vocabulary (G96 exchanges + worker lane). */
export const MANAGED_FLEET_INTENTS = [
    'request',
    'notification',
    'question',
    'answer',
    'chat',
    'continue',
    'cancel',
    'claim',
    'settle',
] as const;

/** One managed-access intent. */
export type ManagedFleetIntent = (typeof MANAGED_FLEET_INTENTS)[number];

/**
 * G95 1750: trusted project policy a managed member's `managed.policyRef` names. Deny by default:
 * empty arrays permit nothing; `'*'` is the only wildcard.
 */
export const ManagedFleetPolicySchema = z.object({
    /** Verified caller ids (principals) permitted; `'*'` allows any authenticated principal. */
    callers: z.array(z.string().min(1)).default([]),
    /** Destination member instance ids permitted; `'*'` allows any visible member. */
    destinations: z.array(z.string().min(1)).default([]),
    /** Intents permitted (requests, conversation events, worker lane actions). */
    intents: z.array(z.enum(MANAGED_FLEET_INTENTS)).default([]),
    /**
     * `<type>.<action>` globs for typed work. Named exactly, never by wildcard: `text.request` (accept
     * plain-text requests), `task.publish`, and code operations sent to a pull member.
     */
    operations: z.array(z.string().min(1)).default([]),
    /** Typed operations requiring an explicit approval/live write fence before dispatch. */
    approvedOperations: z.array(z.string().min(1)).default([]),
    /** Artifact rights granted (`read`/`write`); a bounded exchange needs the matching right. */
    artifacts: z.array(z.enum(['read', 'write'])).default([]),
    /** Maximum delegation depth (root assignment = depth 0). */
    maxDepth: z.number().int().min(0).default(0),
});

/** Inferred type for {@link ManagedFleetPolicySchema}. */
export type ManagedFleetPolicy = z.infer<typeof ManagedFleetPolicySchema>;

/**
 * Schema for the project fleet section `agent.fleet` — the declaration of composition and the
 * single fleet switch, plus the trusted managed-access `policies` map (G95 1750).
 */
export const AgentFleetSchema = z.object({
    enabled: z.boolean().default(false),
    strategy: z.enum(FLEET_STRATEGIES).default('rest'),
    orchestrator: z.string().min(1).optional(),
    members: z.array(FleetMemberEntrySchema).default([]),
    /** G95 1750: trusted managed-access policies keyed by `managed.policyRef`. */
    policies: z.record(z.string(), ManagedFleetPolicySchema).optional(),
    /**
     * Idle budget for a pooled warm member session (G82 1550 R1): a session with no in-flight turn
     * is closed after this long, which is what makes the pool "on demand" instead of a daemon.
     * 1558 R6: accepted for compatibility only — ordinary loops no longer allocate a pool, so this
     * field does not enable warm execution.
     */
    warmIdleTtlMs: z.number().int().min(30_000).max(86_400_000).default(900_000),
    /**
     * Synthesize default local members from healthy `spur agent doctor` probes when `members` is
     * empty (G82 1550 R1). Opt-in: a project that declares members is never modified.
     */
    autoSynthesizeFromDoctor: z.boolean().default(false),
    /**
     * G76 (ADR-149): concurrent write lanes. PRESENT turns lane mode on (`1` = one lane);
     * absent keeps the in-tree single-writer path unchanged.
     */
    maxWriters: z.number().int().min(1).optional(),
    /** Lane parent dir, resolved against the project; default `../<repo>.spur-lanes`. Must lie outside the repo. */
    laneRoot: z.string().min(1).optional(),
});

/** Inferred type for {@link AgentFleetSchema}. */
export type AgentFleet = z.infer<typeof AgentFleetSchema>;

/** A resolved executor: a canonical agent plus an optional model override. */
export interface ResolvedExecutor {
    agent: string;
    model?: string;
}

/** Options for {@link resolveExecutor}. */
export interface ResolveExecutorOptions {
    /**
     * Predicate recognizing a raw canonical agent type (e.g. `claude`, `codex`).
     * Injected rather than hardcoded: the Spur monorepo deliberately keeps a single
     * canonical-agent list in `@gobing-ai/ts-ai-runner` and consumes it from there, so
     * the CF-safe config core stays free of any duplicate list.
     *
     * When omitted, any non-empty name is accepted as a raw agent and no "unknown
     * reference" error is raised — canonical validation is the caller's job (the
     * materialization layer in 0258 injects `isAgentName` from ts-ai-runner). Inject
     * the predicate to fail unknown references at the config boundary.
     */
    isCanonicalAgent?: (name: string) => boolean;
}

/**
 * Resolve a member's `executor` to `{ agent, model? }` (0250 R5).
 *
 * Executors-first: a name matching `agent.executors[].name` returns that entry's
 * `{ agent, model? }`. Otherwise the name is treated as a raw canonical agent type and
 * returned as `{ agent: name }` (model omitted). When `isCanonicalAgent` is provided
 * and returns `false` for an unmatched name, this throws — the name is neither a
 * configured executor nor a known agent.
 */
export function resolveExecutor(
    name: string,
    agentConfig: AgentConfig | undefined,
    opts?: ResolveExecutorOptions,
): ResolvedExecutor {
    const exec = agentConfig?.executors?.find((entry) => entry.name === name);
    if (exec !== undefined) {
        // 111 R4: a disabled profile is never a spawnable target — an explicit
        // pin to it must fail here, before any process spawns, and must not
        // fall through to a same-named bare binary (executors-first collision
        // precedence keeps the reference pointing at the profile).
        if (normalizeExecutorAvailability(exec.disabled).disabled) throw new ExecutorDisabledError(name);
        return { agent: exec.agent, model: exec.model };
    }
    if (opts?.isCanonicalAgent === undefined || opts.isCanonicalAgent(name)) {
        return { agent: name };
    }
    throw new Error(`Unknown executor or agent reference: "${name}"`);
}

/** Schema for the agent output-capture section (per-run live log sink, task 0414). */
export const AgentOutputConfigSchema = z.object({
    /** Hard cap on captured bytes for the per-run output artifact (default 1 MiB). */
    'max-bytes': z.number().int().positive().optional(),
    /** Hard cap on captured lines for the per-run output artifact (default unbounded). */
    'max-lines': z.number().int().positive().optional(),
});

/**
 * Schema for the `agent` section.
 *
 * Vocabulary decision (task 0405, R1): the operator surface says **agent**
 * (the CLI `--agent` flag, this `agent:` config key, the `agent` field inside
 * each executor naming the canonical coding-agent tool — omp, claude, codex);
 * the domain surface says **executor** (the named profile that fills a stage
 * role at a capability tier — `AgentExecutorConfig`, `resolveExecutor`,
 * `getExecutorTier`, `FleetMember.executor`). This split is
 * deliberate layering, not drift: the operator picks *an agent* (a concrete
 * tool); the registry reasons about *an executor* (a role filled by whichever
 * agent meets the tier). The two vocabularies meet here — an `agent:`
 * section whose `executors[]` each carry an `agent` field — and the boundary
 * is stated explicitly so it does not decay back into looking like drift. No
 * alias is retained and no migration is required: both spellings are
 * authoritative within their own layer.
 *
 * - `default` — executor selector first, legacy direct agent name second.
 * - `executors` — named `{ name, agent, model? }` profiles; names must be unique.
 * - `roles` — optional per-role tier/stage values (0647/ADR-078); keys are the
 *   closed role vocabulary, values merge per-field over the fallback.
 * - `output` — per-run output-capture bounds for pipeline agent runs (task 0414).
 * - `fleet` — the project's agent fleet (`agent.fleet`, 0858); the only carrier
 *   of composition and the fleet's on/off switch.
 *
 * The retired team roster key is gone (0857): a leftover block fails the load in
 * `loader.ts` rather than being silently stripped by this schema. The retired
 * `fleet.json` file is gone too (0858): the loader fails the load when one still
 * exists, naming `agent.fleet` as the replacement.
 */
export const AgentConfigSchema = z
    .object({
        default: z.string().optional(),
        executors: z.array(AgentExecutorConfigSchema).optional(),
        // default-by-phase removed (0452 / ADR-033 retirement) — use stage model_policy
        // `roles` keys are validated to the closed vocabulary in the superRefine
        // below (naming the offending value + accepted four — the record schema
        // itself only shapes values, so the key diagnostic stays actionable).
        roles: z.record(z.string(), AgentRoleConfigSchema).optional(),
        output: AgentOutputConfigSchema.optional(),
        sessionAffinity: z.boolean().optional(),
        fleet: AgentFleetSchema.optional(),
        // Task 1736 (feature B22): optional stage-tier policy; absent keeps today's routing.
        routing: RoutingPolicySchema.optional(),
    })
    .superRefine((value, ctx) => {
        // agent.roles key closure (0572): the vocabulary is closed (0536) — an
        // override may re-tier/re-stage a known role but never invent one.
        // Message names the offending key and the accepted four (0543 R5 shape).
        for (const key of Object.keys(value.roles ?? {})) {
            if (!(AGENT_ROLE_NAMES as readonly string[]).includes(key)) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['roles', key],
                    message: `Unknown role "${key}" — expected one of: ${AGENT_ROLE_NAMES.join(', ')}`,
                });
            }
        }
        const executors = value.executors;
        const executorNames = new Set<string>();
        if (executors !== undefined) {
            const seen = new Set<string>();
            for (const [index, executor] of executors.entries()) {
                if (seen.has(executor.name)) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        message: `Duplicate executor name: ${executor.name}`,
                        path: ['executors', index, 'name'],
                    });
                }
                // R4 (task 0413): `inline` and `auto` are reserved selector
                // values — `inline` = current session, `auto` = tier-resolved
                // subprocess. An executor claiming either silently shadows the
                // selector semantics the command surface promises, so reject
                // at config-load with a diagnostic naming both the reserved
                // value and the offending entry.
                if (executor.name === 'inline' || executor.name === 'auto') {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        message: `Executor name "${executor.name}" is reserved (the --agent selector value '${executor.name}' has fixed semantics); rename executor at index ${index}.`,
                        path: ['executors', index, 'name'],
                    });
                }
                // Selector namespace disjointness (0537 R4): `--agent` accepts
                // role names, executor names, and spec ids in one flag. An
                // executor claiming a role id (scribe/coder/reviewer/planner)
                // shadows the role branch (0536) — reject at config-load naming
                // both the role and the offending entry.
                if ((AGENT_ROLE_NAMES as readonly string[]).includes(executor.name)) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        message: `Executor name "${executor.name}" collides with the role selector namespace ("${executor.name}"); rename executor at index ${index}.`,
                        path: ['executors', index, 'name'],
                    });
                }
                seen.add(executor.name);
                executorNames.add(executor.name);
            }
        }
        // Member-id namespace disjointness (1333 R1, ADR-148): `--agent <member>` resolves a
        // fleet member id BEFORE the executor and reserved-selector rungs, so an id claiming
        // either silently shadows it. Reject at config-load naming both sides. A member id may
        // equal a ROLE name (the design's own `{ id: coder }` example): the member rung wins
        // there, which is the same member an operator naming the role would reach. Binary names
        // are checked at the app boundary — this CF-safe core cannot know ts-ai-runner's list.
        for (const [index, member] of (value.fleet?.members ?? []).entries()) {
            if (member.id === undefined) continue;
            // `{ id: writer, executor: writer }` is the same target whichever rung wins — allowed.
            const collision =
                executorNames.has(member.id) && member.executor !== member.id
                    ? 'executor'
                    : member.id === 'auto' || member.id === 'inline'
                      ? 'reserved --agent selector'
                      : undefined;
            if (collision !== undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['fleet', 'members', index, 'id'],
                    message: `Fleet member id "${member.id}" collides with the ${collision} selector namespace ("${member.id}"); rename the member id or the ${collision} entry — --agent "${member.id}" would otherwise be ambiguous.`,
                });
            }
        }
    });

/** Schema for the `rules` section. */
export const RulesConfigSchema = z.object({
    paths: z.array(z.string()).optional(),
});

/**
 * One `workflows.implementScopeAllowlist` entry (task 1720): a repo-relative exact file or a
 * `dir/**` prefix the implement scope guard always admits. An absolute entry, a `..` segment, or a
 * `*` anywhere except a final `/**` is a config error.
 */
export const ImplementScopeAllowlistEntrySchema = z.string().superRefine((entry, ctx) => {
    const fail = (message: string): void => {
        ctx.addIssue({ code: 'custom', message });
    };
    if (entry.length === 0) return fail('implementScopeAllowlist entry must not be empty');
    if (entry.startsWith('/') || /^[A-Za-z]:/.test(entry)) {
        return fail('implementScopeAllowlist entry must be repo-relative, never absolute');
    }
    const body = entry.endsWith('/**') ? entry.slice(0, -3) : entry;
    if (body === '') return fail('implementScopeAllowlist entry needs a directory before "/**"');
    if (body.includes('*')) return fail('implementScopeAllowlist entry allows "*" only as a final "/**"');
    if (entry.split('/').includes('..')) return fail('implementScopeAllowlist entry must not contain ".."');
});

/**
 * Schema for the `workflows` section: workflow catalog `paths` plus the
 * workflow-runtime switches (catalog location and engine policy live together,
 * singular `workflow` section retired during decision-feature development —
 * no shipped configs carried the singular form).
 */
export const WorkflowsConfigSchema = z.object({
    paths: z.array(z.string()).optional(),
    /**
     * Repo-relative paths the implement scope guard always admits (task 1720), each an exact file or
     * a `dir/**` prefix. Absent or empty keeps the task-body-only guard.
     */
    implementScopeAllowlist: z.array(ImplementScopeAllowlistEntrySchema).optional(),
    /** Opt-in DecisionMaker responder; false preserves existing interactive/default answers. */
    hitlDecisionMaker: z.boolean().optional(),
    /** Opt-in DecisionMaker backend for the non-pausing decide action (0941 R4); false keeps the degraded default. */
    decideDecisionMaker: z.boolean().optional(),
    /**
     * Opt-in catalog rescue for an agent-dispatch failure no `FAILURE_RULES` entry matched
     * (task 1264 R4). Absent/false keeps the narrow rule-based behaviour and makes no model call;
     * true routes only that residue through `executor-failure-class`.
     */
    executorFailureDecisionMaker: z.boolean().optional(),
    /**
     * How old a retained `.spur/memory/runs/<RUNID>.log` must be (mtime) before
     * `spur workflow clean` reclaims it. Default 30. Config units are days here
     * because retention is a policy; the stale-run `--older-than` flag stays
     * minutes and is never reused for log age.
     */
    logRetentionDays: z.number().int().positive().default(30),
});

/**
 * Schema for the `decisions` section (feature D961 / task 1092, ADR-134): optional
 * extra catalog folders for the registered decision layer, the default
 * DecisionMaker for every decision point and per-decision-point overrides.
 * An unregistered maker name is a config error, never a silent fallback
 * (design §3.6).
 *
 * `disabled` (task 1723) turns off single workflow decisions: a listed id writes its catalog
 * fallback without a maker call, as `workflows.decideDecisionMaker: false` does for all of them.
 *
 * `log` (task 1100) controls the Board's decision-log persistence: `full`
 * stores the redacted input beside the served result, `metadata` stores the
 * keys and evidence digest without the input or inline question, `off` writes
 * no rows. Default `full` — the logs are redacted and bounded, and retention
 * is capped at the newest 10,000 invocations.
 *
 * `outcomeMap` (task 1263 R5) is Spur's reading of Spur's own artifacts: per decision id, which
 * recorded outcomes count as correct for each served value (`String(value)` keys, so a noul
 * `true`/`false` matches `"true"`/`"false"`). It lives here rather than in the catalog because the
 * catalog schema belongs to ts-libs (ADR-033) and this mapping is not a property of the decision.
 * Without an entry the reliability report reports `accuracy: null` instead of guessing.
 */
export const DecisionsConfigSchema = z.object({
    paths: z.array(z.string()).optional(),
    maker: z.string().optional(),
    makers: z.record(z.string(), z.string()).optional(),
    disabled: z.array(z.string()).optional(),
    log: z.enum(['full', 'metadata', 'off']).optional(),
    outcomeMap: z.record(z.string(), z.record(z.string(), z.array(z.string()))).optional(),
});

/** Schema for the `redaction` section. */
export const RedactionConfigSchema = z.object({
    enabled: z.boolean().optional(),
});

/**
 * Schema for the `history.refresh` section (task 0549 — completion-triggered refresh).
 *
 * - `on_completion` — opt-in trigger: enqueue a coalesced history refresh when work
 *   completes (task → done, workflow run reaching terminal status). Default `false`:
 *   the constitution rules out hidden automation, and task 0550's watermark is the
 *   gate for enabling it by default.
 * - `debounce_ms` — coalescing window. Default 600000 (10 min) is not a guess: it
 *   follows task 0548's measured figures (`docs/tasks4/0548-import-cost-measurement.md`),
 *   where the steady-state all-fanout import is ~20.6 s and scan-bound — a 10-minute
 *   window bounds import duty to ≈3.4 % of wall clock with ≤10 min staleness.
 */
export const HistoryRefreshConfigSchema = z.object({
    on_completion: z.boolean().default(false),
    debounce_ms: z.number().int().min(1000).default(600_000),
});

/** Schema for the `history` section. */
export const HistoryConfigSchema = z.object({
    refresh: HistoryRefreshConfigSchema.optional(),
});

/**
 * Schema for the `builder.bump-ver` section (release automation knobs for
 * `spur builder bump-ver` / `drop-tags`). Every field has a zod default equal
 * to the previous hardcoded value, so a project without a `builder` section
 * keeps the built-in behavior; projects with different release conventions
 * (tag format, publish workflow, commit style) configure them in
 * `.spur/config.yaml` instead of patching release scripts.
 */
/** One entry of `builder.bump-ver.versionCarriers`: an open object whose `type` names a registered carrier type. */
const VersionCarrierEntrySchema = z.looseObject({ type: z.string().min(1) });

/** Schema for the `builder.bump-ver` section — release knobs plus open `versionCarriers` instances. */
export const BuilderBumpVerConfigSchema = z.object({
    /** Release tag format: `<package><separator><version>` (default `-v` → `pkg-v1.2.3`). */
    tagVersionSeparator: z.string().min(1).default('-v'),
    /** Package whose own release tag is the publish trigger for the aggregate (`--all`) path,
     * as an unscoped package id (`spur` for `@gobing-ai/spur`). Default: the package whose full
     * name equals the workspace root manifest name — which no repo can satisfy when that root
     * name is unscoped (root `knowledge-kit` never matches `@gobing-ai/knowledge-kit`). Set this
     * when the root manifest name is not the publishable package name. */
    aggregatePackage: z.string().min(1).optional(),
    /** GitHub Actions workflow file the pushed release tag triggers. */
    publishWorkflow: z.string().min(1).default('publish.yml'),
    releaseCommitType: z.string().min(1).default('chore'),
    releaseCommitScope: z.string().min(1).default('release'),
    /** `gh run list --limit` used to point at the triggered publish run. */
    ghRunListLimit: z.number().int().positive().default(5),
    /** Extra version carriers beyond workspace package.json files. Default: none.
     *
     * Deliberately open here: `type` selects a carrier type registered in
     * `apps/cli/src/version-carriers.ts` (`registerCarrierType`), which owns the
     * per-type schema and validates instances at release time — new types need
     * no edit to this schema. */
    versionCarriers: z.array(VersionCarrierEntrySchema).default([]),
});

/**
 * The closed SDLC action vocabulary (A92, ADR-139): kebab-case intents a project binds to
 * stack-specific commands via `builder.actions` / `builder.preset`. Closed in code — the
 * resolver (`apps` layer, `services/sdlc-actions.ts`) and the light gate share this list,
 * so adding a reserved action is a schema change with a consumer.
 */
export const SDLC_ACTIONS = [
    'build',
    'dev',
    'clean',
    'format',
    'autofix',
    'lint',
    'typecheck',
    'test',
    'test-full',
    'test-heavy',
    'rules-pre',
    'rules-post',
    'check',
    'check-full',
    'check-feature',
    'lint-changed',
    'typecheck-changed',
    'test-changed',
] as const;

/** One reserved SDLC action name. */
export type SdlcAction = (typeof SDLC_ACTIONS)[number];

/**
 * Stack presets. `bun` (default) binds every reserved action to the legacy bun scripts, so a
 * project with no `builder` block keeps working; `none` binds only the stack-neutral rule
 * presets and leaves every other undeclared reserved action unbound.
 */
export const SDLC_PRESETS = ['bun', 'none'] as const;

/** One stack preset name. */
export type SdlcPreset = (typeof SDLC_PRESETS)[number];

/**
 * Stack-neutral defaults: the reserved actions that resolve under `preset: none`, and the only
 * commands a preset supplies without a project declaration. Spur's own rule presets, so no project
 * script name is involved. Single source for both the schema's resolvable set
 * ({@link SDLC_PRESET_ACTIONS}) and the app-layer resolver — keeping one copy here is what stops a
 * stack-neutral default added in `packages/app` from being rejected at load time as
 * "resolves to no action".
 */
export const SDLC_STACK_NEUTRAL_ACTIONS: Readonly<Partial<Record<SdlcAction, string>>> = {
    'rules-pre': 'spur rule run --preset recommended-pre-check --fail-on warning --no-logo',
    'rules-post': 'spur rule run --preset recommended-post-check --fail-on warning --no-logo',
};

/** Actions each preset resolves with no declaration in `builder.actions`. */
export const SDLC_PRESET_ACTIONS: Readonly<Record<SdlcPreset, readonly SdlcAction[]>> = {
    bun: SDLC_ACTIONS,
    none: Object.keys(SDLC_STACK_NEUTRAL_ACTIONS) as SdlcAction[],
};

/** `builder.actions` key grammar: kebab-case, no `cmd-` prefix (the map already scopes names). */
export const SDLC_ACTION_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

/** Actions whose command may carry a `{files}` / `{paths}` / `{workspace}` placeholder. */
export const SDLC_SCOPED_ACTIONS: readonly SdlcAction[] = ['lint-changed', 'typecheck-changed', 'test-changed'];

/**
 * Placeholders each scoped action may carry — exactly the values the light-gate planner supplies
 * for it (`quality-gate.ts` `planLightChecks`); any other one would throw in `renderScoped`.
 */
const SDLC_SCOPED_PLACEHOLDERS: Readonly<Record<string, readonly string[]>> = {
    'lint-changed': ['{files}'],
    'typecheck-changed': ['{workspace}'],
    'test-changed': ['{workspace}', '{paths}'],
};

/** The placeholder scan used by the schema (misplacement); `renderScoped` substitutes the same set. */
const SDLC_PLACEHOLDER_PATTERN = /\{(?:files|paths|workspace)\}/g;

/** One `builder.actions` value: a shell command, or a composite of action names run in order. */
/**
 * Parallel action form (A94 wave 6a): 2+ shell commands started together, supervised as one unit.
 * Entries are commands, never action names — nesting is rejected at load.
 */
export const ParallelActionSchema = z
    .object({
        parallel: z.array(z.string().min(1)).min(2),
        graceMs: z.number().int().positive().optional(),
    })
    .strict();

/** One `builder.actions.<name>` binding: a command, a composite step list, or a parallel group. */
const BuilderActionValueSchema = z.union([z.string(), z.array(z.string()), ParallelActionSchema]);

/**
 * Load-time validation of the `builder.actions` binding (R2). Every failure names the key path
 * `builder.actions.<name>`: name grammar, empty values, misplaced placeholders, composite steps
 * that resolve to no action, and composite cycles rendered as `a → b → a`.
 */
function refineBuilderActions(
    value: {
        preset: SdlcPreset;
        actions: Record<string, string | string[] | { parallel: string[]; graceMs?: number }>;
    },
    ctx: z.RefinementCtx,
): void {
    const declared = new Set(Object.keys(value.actions));
    const resolvable = new Set<string>([...SDLC_PRESET_ACTIONS[value.preset], ...declared]);
    const issue = (name: string, message: string): void => {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['actions', name],
            message: `builder.actions.${name} ${message}`,
        });
    };

    for (const [name, entry] of Object.entries(value.actions)) {
        if (!SDLC_ACTION_NAME_PATTERN.test(name)) {
            issue(name, `is not a valid action name — expected ${SDLC_ACTION_NAME_PATTERN.source}`);
        }
        if (typeof entry === 'string') {
            if (entry.trim().length === 0) {
                issue(name, 'must not be empty');
                continue;
            }
            const allowed = SDLC_SCOPED_PLACEHOLDERS[name];
            const misplaced = entry.match(SDLC_PLACEHOLDER_PATTERN)?.find((found) => !allowed?.includes(found));
            if (misplaced !== undefined) {
                issue(
                    name,
                    allowed === undefined
                        ? `uses placeholder ${misplaced} — placeholders are only allowed in ${SDLC_SCOPED_ACTIONS.join(', ')}`
                        : `uses placeholder ${misplaced} — ${name} accepts only ${allowed.join(', ')}`,
                );
            }
            continue;
        }
        // A parallel group runs shell commands side by side; its entries are never action names.
        if (!Array.isArray(entry)) {
            if (entry.parallel.some((command) => command.trim().length === 0)) {
                issue(name, 'parallel entries must not be blank commands');
            }
            for (const command of entry.parallel) {
                if (resolvable.has(command)) {
                    issue(name, `parallel entry "${command}" is an action name — parallel entries are shell commands`);
                }
            }
            continue;
        }
        if (entry.length === 0) {
            issue(name, 'must not be an empty list');
            continue;
        }
        for (const step of entry) {
            if (!resolvable.has(step)) {
                issue(
                    name,
                    `lists step "${step}", which resolves to no action — declare it in builder.actions or drop it`,
                );
            }
        }
    }

    // Cycle detection over the composite graph; each cycle is reported once, by its first member.
    // `finished` memoizes fully explored nodes, so a dense composite DAG is walked once, not per path.
    const reported = new Set<string>();
    const finished = new Set<string>();
    const walk = (name: string, path: string[]): void => {
        const entry = value.actions[name];
        if (!Array.isArray(entry)) return;
        const at = path.indexOf(name);
        if (at >= 0) {
            const cycle = [...path.slice(at), name];
            if (!cycle.some((member) => reported.has(member))) {
                for (const member of cycle) reported.add(member);
                issue(name, `forms a cycle: ${cycle.join(' → ')}`);
            }
            return;
        }
        if (finished.has(name)) return;
        for (const step of entry) walk(step, [...path, name]);
        finished.add(name);
    };
    for (const name of declared) walk(name, []);
}

/**
 * One `builder.scopeTestMap` entry: `when` is a regular expression matched against each
 * repo-relative changed path, `tests` are repo-relative suites that guard those paths (1474 R1).
 */
export const ScopeTestMapEntrySchema = z.object({
    when: z.string().min(1),
    tests: z.array(z.string().min(1)).min(1),
});

/** Effective `builder.scopeTestMap` entry. */
export type ScopeTestMapEntry = z.infer<typeof ScopeTestMapEntrySchema>;

/**
 * Validate the declared path regexes at load (1474 R4): a malformed `when` would otherwise surface
 * only when a change happens to match, i.e. as a gate crash inside `lightScope`. The `tests` entries
 * are deliberately NOT checked against the filesystem — a renamed test degrades to "not selected".
 */
function refineScopeTestMap(value: { scopeTestMap: ScopeTestMapEntry[] }, ctx: z.RefinementCtx): void {
    value.scopeTestMap.forEach((entry, index) => {
        try {
            new RegExp(entry.when);
        } catch (error) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['scopeTestMap', index, 'when'],
                message: `builder.scopeTestMap.${index}.when: invalid regular expression: ${(error as Error).message}`,
            });
        }
    });
}

/**
 * Schema for the `builder` section: release plumbing knobs plus the SDLC action binding.
 *
 * `preset` defaults to `bun`, so an existing project resolves every reserved action to today's
 * command with no config edit (ADR-139). A declared `actions` entry replaces the preset entry
 * whole — preset and declared composites are never merged.
 */
export const BuilderConfigSchema = z
    .object({
        'bump-ver': BuilderBumpVerConfigSchema.optional(),
        /** Stack preset supplying undeclared actions. `bun` = legacy bun scripts (default). */
        preset: z.enum(SDLC_PRESETS).default('bun'),
        /** `action name → shell command | composite step list` (see {@link SDLC_ACTIONS}). */
        actions: z.record(z.string(), BuilderActionValueSchema).default({}),
        /**
         * Package globs `spur builder check-deps` reports on (stale `bun link` dist + lockfile
         * drift). Empty skips both checks; a downstream project names its own scope instead of
         * inheriting `@gobing-ai/*` (A94 1411).
         */
        dependencyScope: z.array(z.string()).default([]),
        /**
         * Declared corpus→test mappings (1474): a change to a non-code path (workflow YAML, presets,
         * manifests) selects the suites that guard it, which the `src → tests` mapping cannot see.
         */
        scopeTestMap: z.array(ScopeTestMapEntrySchema).default([]),
    })
    .superRefine(refineBuilderActions)
    .superRefine(refineScopeTestMap);

/** Effective `builder` configuration after schema defaults apply. */
export type BuilderConfig = z.infer<typeof BuilderConfigSchema>;

/** Effective `builder.bump-ver` configuration after schema defaults apply. */
export type BuilderBumpVerConfig = z.infer<typeof BuilderBumpVerConfigSchema>;

/**
 * Resolve the effective `builder.bump-ver` config from a (possibly absent) config.
 * The zod defaults above are the single source; a missing section parses to the
 * built-in release conventions (`-v`, `publish.yml`, `chore(release)`, limit 5).
 */
export function resolveBuilderBumpVerConfig(
    config: Pick<SpurConfig, 'builder'> | null | undefined,
): BuilderBumpVerConfig {
    return BuilderBumpVerConfigSchema.parse(config?.builder?.['bump-ver'] ?? {});
}

/** Effective history-refresh trigger configuration after schema defaults apply. */
export interface HistoryRefreshTriggerConfig {
    onCompletion: boolean;
    debounceMs: number;
}

/**
 * Resolve the effective `history.refresh` trigger config from a (possibly absent or
 * partial) config. The zod defaults above are the single source; a missing `history`
 * section parses to `on_completion: false`, `debounce_ms: 600000`.
 */
export function resolveHistoryRefreshTrigger(
    config: Pick<SpurConfig, 'history'> | null | undefined,
): HistoryRefreshTriggerConfig {
    const parsed = HistoryRefreshConfigSchema.parse(config?.history?.refresh ?? {});
    return {
        onCompletion: parsed.on_completion,
        debounceMs: parsed.debounce_ms,
    };
}

// ---- Unified Spur project config (top-level) ----

/**
 * Zod schema shared by the global and project config layers (design §9). Merges BOTH
 * the planning section (`tasks`/`features`) and the
 * app section (`agent`/`rules`/`workflows`/`workflow`/`redaction`) into one validated shape.
 *
 * All fields are optional — a missing key means "use the default" rather than "error",
 * preserving partial-config tolerance and forward-compatible additions. YAML keys are
 * preserved verbatim (R3 — no drift from the existing `.spur/config.yaml`).
 *
 * `version` is a **string** label (recommended `"1.2"`; older strings remain accepted). There is
 * no hard migrator keyed on this field yet — unquoted YAML numbers fail validation.
 */
/** Zod schema for the `bootstrap.options` runtime-option bag read via {@link getAppOptions}. */
export const bootstrapOptionsSchema = z.object({
    /**
     * Free-form runtime options keyed by name — the typed replacement surface for
     * config-carrying environment variables (task 0902). Consumers validate their
     * own keys at the read site via {@link getAppOptions} + coercion.
     */
    options: z.record(z.string(), z.unknown()).optional(),
});

/**
 * One `bootstrap.scheduler.jobs` entry, preserved shape-only (task 1615): `@gobing-ai/ts-infra`
 * `runNodeApplication` stays the validator of record for the cron/interval XOR and the bounds, so
 * this sub-schema carries no cross-field rule and keeps an invalid entry visible to it.
 */
export const bootstrapSchedulerJobSchema = z.object({
    name: z.string(),
    enabled: z.boolean().optional(),
    command: z.string(),
    cron: z.string().optional(),
    intervalMinutes: z.number().optional(),
    timeoutMs: z.number().nullable().optional(),
    // Task 1616: server-boot misfire catch-up window. Positive integer ms; omitted = no catch-up.
    misfireWindowMs: z.number().int().positive().optional(),
});

/**
 * The `bootstrap.scheduler` block, read by the project gateway to decide which projects to
 * auto-warm at startup (task 1615). Without it a plain zod object stripped the block from every
 * `loadSpurConfig` result, so no Spur consumer could tell a scheduled project from an idle one.
 */
export const bootstrapSchedulerSchema = z.object({
    enabled: z.boolean().optional(),
    jobs: z.array(bootstrapSchedulerJobSchema).optional(),
});

/**
 * The merged `bootstrap` section: runtime options, the shape-only scheduler block (task 1615) and
 * the explicit downstream Board module declarations (task 0989 R1).
 *
 * `modules` is absent when the key is absent; the empty default is resolved by
 * `declaredBoardModules` so a partial config never has to restate it. `bootstrap.options`
 * is preserved untouched for every existing reader (task 0902). Cross-declaration rules (duplicate ids, host collisions)
 * need the host inventory and are applied by {@link validateBoardModuleDeclarations} on the
 * serve path, which is where that inventory exists.
 */
export const bootstrapSectionSchema = bootstrapOptionsSchema.extend({
    scheduler: bootstrapSchedulerSchema.optional(),
    modules: boardModuleDeclarationsSchema.optional(),
});

/** Inferred type for the merged {@link bootstrapSectionSchema}. */
export type BootstrapSection = z.infer<typeof bootstrapSectionSchema>;

const boardAuthHostSchema = z
    .string()
    .regex(/^(?:[a-zA-Z0-9-]+\.)+[a-zA-Z][a-zA-Z0-9-]*$/)
    .optional();

/**
 * Optional `server:` block in `.spur/config.yaml` / `~/.config/spur/config.yaml` for protocol
 * surface switches (`mcp`, `a2a`, `gateway`). Environment variables (`SPUR_MCP_*`, `SPUR_A2A_*`,
 * `SPUR_GATEWAY_*`) override these values in {@link buildConfigFromEnv}.
 */
export const serverProtocolConfigSchema = z
    .object({
        port: z.coerce.number().int().positive().optional(),
        host: z.string().optional(),
        /**
         * Unified auth settings (G93 1704): `tokenEnv` names the one operator token variable every
         * protocol surface accepts; `localApi` selects the local `/api/*` policy (`require` default).
         * G94 retired the per-surface `authEnv`/`allowUnauthenticated` keys and
         * `allowUnauthenticatedApi`; the loader rejects them before schema parse.
         */
        auth: z
            .object({
                tokenEnv: z.string().min(1).optional(),
                localApi: z.enum(['warn', 'require']).default('require'),
            })
            .optional(),
        a2a: z
            .object({
                enabled: z.boolean().optional(),
            })
            .optional(),
        mcp: z
            .object({
                enabled: z.boolean().optional(),
                namespace: z
                    .string()
                    .regex(
                        MCP_NAMESPACE_PATTERN,
                        `invalid ${SPUR_ENV_VARS.mcpNamespace}: expected ${MCP_NAMESPACE_PATTERN.toString()}`,
                    )
                    .optional(),
            })
            .optional(),
        gateway: z
            .object({
                port: z.coerce.number().int().positive().optional(),
                /** Gateway bind address only (e.g. `::` for LAN peers); project serves keep `server.host`. */
                host: z.string().min(1).optional(),
                allowedHosts: z.array(z.string().min(1)).optional(),
                boardAuthHost: boardAuthHostSchema,
                /** Peer listener port; defaults to the gateway port (G93 1707). */
                peerPort: z.coerce.number().int().positive().optional(),
            })
            .optional(),
    })
    .superRefine((server, ctx) => {
        // Fail the load, not the first request: an enabled surface with no operator token variable
        // can only ever reject every caller, and G94 has no surface-bound token alternative.
        const unifiedTokenEnv = server.auth?.tokenEnv;
        for (const surface of ['a2a', 'mcp'] as const) {
            if (server[surface]?.enabled === true && unifiedTokenEnv === undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['auth', 'tokenEnv'],
                    message: `is required when server.${surface}.enabled is true — name the variable holding the operator bearer token`,
                });
            }
        }
    });

/**
 * External-job admission limits (D95 R1, task 1484).
 *
 * `resources` maps a resource name to its maximum live slots, so limits live in project config and
 * a workflow cannot disagree with them: a `job.await` declares `resource: <name>` and the runner
 * reads the bound here. A resource absent from this map is not admitted at all — the runner refuses
 * before submit and names the config key.
 */
export const externalJobsConfigSchema = z
    .object({
        resources: z.record(z.string().min(1), z.number().int().positive()).default({}),
    })
    .default({ resources: {} });

/** External-job admission config resolved from `.spur/config.yaml`. */
export type ExternalJobsConfig = z.infer<typeof externalJobsConfigSchema>;

/**
 * Evolution / RSI caps (feature I623 R3/R5).
 *
 * The nightly loop's bounds live in config, not in the loop's YAML, so one project setting governs
 * every cycle: how many trials may run, what a cycle may cost in USD and wall clock, how long a
 * rejected proposal cools down, and how much evidence a canary promotion window needs.
 *
 * `tier2Pr` (1494) lets a Tier-2 shared-surface change open a PR instead of being refused; it
 * defaults `false`, so autonomy stays local-override-only until an operator opts in.
 * `crossProject` (1499, cross-task from I624) gates the loop's cross-project ingest step.
 *
 * Defaults are applied to the whole block, so a config with no `evolution` key still resolves
 * concrete caps (AC3); a non-positive cap fails load naming its `evolution.rsi.<key>` path.
 */
export const EVOLUTION_RSI_DEFAULTS = {
    maxTrialsPerCycle: 3,
    maxCostUsdPerCycle: 2.0,
    maxWallClockMsPerCycle: 1_200_000,
    cooldownHours: 72,
    canaryWindowRuns: 5,
    canaryWindowHours: 48,
    tier2Pr: false,
    crossProject: false,
} as const;

/** Caps and switches for the scheduled RSI loop (I623 R3/R5/R6). */
export const evolutionRsiConfigSchema = z
    .object({
        maxTrialsPerCycle: z.number().int().positive().default(EVOLUTION_RSI_DEFAULTS.maxTrialsPerCycle),
        maxCostUsdPerCycle: z.number().positive().default(EVOLUTION_RSI_DEFAULTS.maxCostUsdPerCycle),
        maxWallClockMsPerCycle: z.number().int().positive().default(EVOLUTION_RSI_DEFAULTS.maxWallClockMsPerCycle),
        cooldownHours: z.number().positive().default(EVOLUTION_RSI_DEFAULTS.cooldownHours),
        canaryWindowRuns: z.number().int().positive().default(EVOLUTION_RSI_DEFAULTS.canaryWindowRuns),
        canaryWindowHours: z.number().positive().default(EVOLUTION_RSI_DEFAULTS.canaryWindowHours),
        tier2Pr: z.boolean().default(EVOLUTION_RSI_DEFAULTS.tier2Pr),
        crossProject: z.boolean().default(EVOLUTION_RSI_DEFAULTS.crossProject),
    })
    .default(EVOLUTION_RSI_DEFAULTS);

/** The `evolution` root section: absent yields the defaults rather than no caps. */
export const evolutionConfigSchema = z
    .object({ rsi: evolutionRsiConfigSchema })
    .default({ rsi: EVOLUTION_RSI_DEFAULTS });

/** Resolved evolution caps for a parsed config. */
export type EvolutionConfig = z.infer<typeof evolutionConfigSchema>;
/** Resolved RSI caps for a parsed config. */
export type EvolutionRsiConfig = z.infer<typeof evolutionRsiConfigSchema>;

/**
 * Root schema for a merged `.spur/config.yaml` document (global + project layers,
 * loaded exclusively by {@link loadSpurConfig} per ADR-027).
 */
export const spurConfigSchema = z.object({
    version: z.string().optional(),
    name: z.string().optional(),
    bootstrap: bootstrapSectionSchema.optional(),
    server: serverProtocolConfigSchema.optional(),
    agent: AgentConfigSchema.optional(),
    rules: RulesConfigSchema.optional(),
    workflows: WorkflowsConfigSchema.optional(),
    decisions: DecisionsConfigSchema.optional(),
    redaction: RedactionConfigSchema.optional(),
    history: HistoryConfigSchema.optional(),
    builder: BuilderConfigSchema.optional(),
    tasks: tasksConfigSchema.optional(),
    features: featuresConfigSchema.optional(),
    externalJobs: externalJobsConfigSchema.optional(),
    evolution: evolutionConfigSchema.optional(),
    improvement: improvementConfigSchema.optional(),
});

/** Inferred type for the unified {@link spurConfigSchema}. */
export type SpurConfig = z.infer<typeof spurConfigSchema>;

/** Inferred type for the `bootstrap.options` runtime-option bag. */
export type BootstrapOptions = z.infer<typeof bootstrapOptionsSchema>;

/**
 * Env/app-options gateway, single-sourced from `@gobing-ai/ts-utils` (`packages/utils/src/env.ts`).
 * Re-exported here so `packages/config` stays the one import surface: direct environment
 * access is banned everywhere in this repo — packages/config included — and every
 * surviving read (host contracts, deployment plane, invocation contracts — documented
 * in `.env.example`) stays greppable through this funnel. Signatures and contracts live in
 * ts-libs; the standalone plugin hooks use the vendored `plugins/sp/lib/env.ts` mirror instead.
 */
export {
    getAppOptions,
    getEnvVar,
    getEnvVars,
    removeEnvVar,
    setEnvVar,
} from '@gobing-ai/ts-utils';
export {
    BOARD_MODULE_ID_PATTERN,
    BOARD_MODULE_ROUTE_PREFIX,
    BoardModuleConfigError,
    type BoardModuleDeclaration,
    type BoardModuleReservedIdentity,
    boardModuleDeclarationSchema,
    boardModuleDeclarationsSchema,
    boardModuleRoute,
    isBoardModuleConfigError,
    isSafeFrameUrl,
    parseBoardModuleDeclarations,
    validateBoardModuleDeclarations,
} from './board-modules';
export {
    IMPROVEMENT_DEFAULT_KEYS,
    IMPROVEMENT_PROFILE_KINDS,
    type ImprovementConfig,
    type ImprovementDefaultKey,
    type ImprovementDefaults,
    type ImprovementExecutionIdentity,
    type ImprovementLineageRequest,
    type ImprovementProfileEntry,
    type ImprovementProfileKind,
    type ImprovementRssControlPaths,
    type ImprovementSkillControls,
    type ImprovementSkillManifest,
    improvementConfigSchema,
    improvementDefaultsSchema,
    improvementLineageRequestSchema,
    improvementProfileEntrySchema,
    WORKFLOW_EVAL_METRIC,
    type WorkflowEvalBindings,
    type WorkflowEvalComparator,
    type WorkflowEvalMeasurementReceipt,
    type WorkflowEvalMeasurementRequest,
    type WorkflowEvalObservation,
    type WorkflowEvalProfileBinding,
    workflowEvalBindingsSchema,
    workflowEvalComparatorSchema,
    workflowEvalMeasurementReceiptSchema,
    workflowEvalMeasurementRequestSchema,
    workflowEvalObservationSchema,
    workflowEvalProfileBindingSchema,
} from './improvement';
export {
    IMPROVEMENT_CAMPAIGN_EXPERIMENT_STATES,
    IMPROVEMENT_CAMPAIGN_KEY_PATTERN,
    IMPROVEMENT_CAMPAIGN_MAX_LIFETIME_MS,
    IMPROVEMENT_CAMPAIGN_MAX_WALL_MS,
    IMPROVEMENT_CAMPAIGN_OPERATIONS,
    IMPROVEMENT_CAMPAIGN_STATUSES,
    IMPROVEMENT_CAMPAIGN_TARGET_SURFACES,
    type ImprovementCampaignBinding,
    type ImprovementCampaignChild,
    type ImprovementCampaignDefinition,
    type ImprovementCampaignExperimentState,
    type ImprovementCampaignLimits,
    type ImprovementCampaignOperation,
    type ImprovementCampaignProposalFilter,
    type ImprovementCampaignStatus,
    type ImprovementCampaignTargetSurface,
    improvementCampaignBindingSchema,
    improvementCampaignDefinitionSchema,
    improvementCampaignLimitsSchema,
    improvementCampaignOperationSchema,
    improvementCampaignProposalFilterSchema,
} from './improvement-campaign';

/**
 * Top-level keys that belong at the project layer, never the global layer, per the
 * 0641 project/global split (task 0649 R4). These resolve against a project's own
 * folder structure and have no meaning as a machine-wide default.
 */
const PROJECT_SHAPED_GLOBAL_KEYS = ['name', 'bootstrap', 'rules', 'redaction', 'tasks', 'features'] as const;

/**
 * Classify a parsed global config's top-level keys against the 0641 project/global
 * split and return every project-shaped key present at the global layer.
 *
 * Pure over parsed YAML so it is unit-testable without a filesystem (task 0649 R4).
 * Detection reports, it never auto-fixes — R2 forbids writing the global config
 * without the operator's opt-in.
 *
 * Global-shaped keys are `agent.default`, `agent.executors`, `agent.roles` and
 * `workflows`; `agent` itself is global-shaped. (0857 retired the project-shaped
 * team sub-key branch along with the roster runtime, so a leftover block is now
 * rejected at load by the loader guard rather than classified here.)
 */
export function misplacedGlobalKeys(parsed: Record<string, unknown>): string[] {
    const misplaced: string[] = [];
    for (const key of PROJECT_SHAPED_GLOBAL_KEYS) {
        if (key in parsed) misplaced.push(key);
    }
    return misplaced;
}

/** Inferred type for the `agent` config section. */
export type AgentConfig = z.infer<typeof AgentConfigSchema>;

/** Inferred type for the `agent.output` config section (per-run output capture bounds). */
export type AgentOutputConfig = z.infer<typeof AgentOutputConfigSchema>;

/** Inferred type for the `history` config section (task 0549). */
export type HistoryConfig = z.infer<typeof HistoryConfigSchema>;

/** Inferred type for the `history.refresh` config section (task 0549). */
export type HistoryRefreshConfig = z.infer<typeof HistoryRefreshConfigSchema>;

/**
 * Back-compat type for the app-layer (non-planning) section of the config.
 * Kept so existing consumers that operate on `SpurAppConfig` continue to type-check.
 */
export type SpurAppConfig = Pick<
    SpurConfig,
    'version' | 'name' | 'agent' | 'rules' | 'workflows' | 'decisions' | 'redaction'
>;

// ---- App-layer (runtime) config ----

/** Zod schema for app-layer runtime configuration that remains local to Spur. */
export const configSchema = z.object({
    database: z
        .object({
            url: z.string().default(DEFAULT_DATABASE_URL),
        })
        .default({ url: DEFAULT_DATABASE_URL }),
    server: z
        .object({
            port: z.coerce.number().int().positive().default(3000),
            host: z.string().default('localhost'),
            /** Unified auth settings (G93 1704): one operator token variable and local API policy. */
            auth: z
                .object({
                    tokenEnv: z.string().min(1).optional(),
                    localApi: z.enum(['warn', 'require']).default('require'),
                })
                .optional(),
            openBrowser: z.boolean().default(true),
            webDistPath: z.string().nullable().default(null),
            /**
             * A2A listener (feature G9, ADR-148): off by default, and bearer-only when on.
             * G94 removed the per-surface token variable and unauthenticated switch; the
             * unified operator token (`server.auth.tokenEnv`) authenticates every surface.
             */
            a2a: z
                .object({
                    enabled: z.boolean().default(false),
                })
                .default({ enabled: false }),
            /**
             * Embedded MCP 2.0+ server (feature B9): same contract as `a2a` — off by default,
             * bearer-only when on. One block for both MCP endpoints (K44 1450): each project's
             * `/<prefix>/mcp` and the gateway root `/mcp` share this switch and the unified token.
             */
            mcp: z
                .object({
                    enabled: z.boolean().default(false),
                    namespace: z
                        .string()
                        .regex(
                            MCP_NAMESPACE_PATTERN,
                            `invalid ${SPUR_ENV_VARS.mcpNamespace}: expected ${MCP_NAMESPACE_PATTERN.toString()}`,
                        )
                        .optional(),
                })
                .default({ enabled: false }),
            /**
             * One-port project gateway (feature K4, ADR-151): the fixed port every local project is
             * routed under by path prefix, and the tunnel hostnames allowed through its host guard.
             */
            gateway: z
                .object({
                    port: z.coerce.number().int().positive().default(3000),
                    host: z.string().min(1).optional(),
                    allowedHosts: z.array(z.string().min(1)).default([]),
                    boardAuthHost: boardAuthHostSchema,
                    peerPort: z.coerce.number().int().positive().optional(),
                })
                .default({ port: 3000, allowedHosts: [] }),
        })
        .default({
            port: 3000,
            host: 'localhost',
            openBrowser: true,
            webDistPath: null,
            a2a: { enabled: false },
            mcp: { enabled: false },
            gateway: { port: 3000, allowedHosts: [] },
        })
        .superRefine((server, ctx) => {
            // Fail the load, not the first request: an enabled endpoint with no unified operator
            // token variable can only ever reject every caller.
            if (server.auth?.tokenEnv !== undefined) return;
            for (const surface of ['a2a', 'mcp'] as const) {
                if (server[surface].enabled) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        path: ['auth', 'tokenEnv'],
                        message: `is required when server.${surface}.enabled is true — name the variable holding the operator bearer token`,
                    });
                }
            }
        }),
    telemetry: z
        .object({
            enabled: z.boolean().default(false),
            endpoint: z.string().optional(),
        })
        .default({ enabled: false }),
    logging: z
        .object({
            level: z.enum(SPUR_LOG_LEVELS).default('info'),
        })
        .default({ level: 'info' }),
});

/** App-layer configuration inferred from the validated config schema. */
export type Config = z.infer<typeof configSchema>;

/** Parse boolean-like environment values without treating "false" as truthy. */
export function parseEnvBoolean(value: string | undefined): boolean | undefined {
    if (value === undefined || value === '') return undefined;

    const normalized = value.toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;

    throw new Error(`Invalid boolean environment value: expected true/false, received ${value}`);
}

/** Parse the local API policy (`SPUR_AUTH_LOCAL_API`): `warn` or `require`; malformed values fail the load. */
export function parseLocalApiPolicy(value: string | undefined): 'warn' | 'require' | undefined {
    if (value === undefined || value === '') return undefined;
    if (value === 'warn' || value === 'require') return value;
    throw new Error(`Invalid ${SPUR_ENV_VARS.authLocalApi} value: expected warn or require`);
}

/**
 * Parse a comma-separated hostname list (`SPUR_GATEWAY_ALLOWED_HOSTS`). Blank entries are dropped so
 * a trailing comma or a spaces-only value degrades to the loopback-only default instead of a
 * schema error at boot.
 */
export function parseAllowedHosts(value: string | undefined): string[] {
    return (value ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '');
}

/** Read process-like bindings without coupling config parsing to Node globals. */
export function buildConfigFromEnv(
    env: Record<string, string | undefined> = getEnvVars(),
    spurConfig?: Pick<SpurConfig, 'server'> | null,
): Config {
    assertNoRetiredServerAuthEnv(env);
    const fileServer = spurConfig?.server;
    const envAllowedHosts = parseAllowedHosts(env[SPUR_ENV_VARS.gatewayAllowedHosts]);
    const authTokenEnv = env[SPUR_ENV_VARS.authTokenEnv] ?? fileServer?.auth?.tokenEnv;
    const authLocalApi = parseLocalApiPolicy(env[SPUR_ENV_VARS.authLocalApi]) ?? fileServer?.auth?.localApi;
    const auth =
        authTokenEnv === undefined && authLocalApi === undefined && fileServer?.auth === undefined
            ? undefined
            : {
                  ...(authTokenEnv === undefined ? {} : { tokenEnv: authTokenEnv }),
                  localApi: authLocalApi ?? 'require',
              };
    return configSchema.parse({
        database: {
            url: env[SPUR_ENV_VARS.databaseUrl],
        },
        server: {
            port: env[SPUR_ENV_VARS.port] ?? fileServer?.port,
            host: env[SPUR_ENV_VARS.host] ?? fileServer?.host,
            ...(auth === undefined ? {} : { auth }),
            a2a: {
                enabled: parseEnvBoolean(env[SPUR_ENV_VARS.a2aEnabled]) ?? fileServer?.a2a?.enabled,
            },
            mcp: {
                enabled: parseEnvBoolean(env[SPUR_ENV_VARS.mcpEnabled]) ?? fileServer?.mcp?.enabled,
                namespace: env[SPUR_ENV_VARS.mcpNamespace] ?? fileServer?.mcp?.namespace,
            },
            gateway: {
                port: env[SPUR_ENV_VARS.gatewayPort] ?? fileServer?.gateway?.port,
                host: fileServer?.gateway?.host,
                allowedHosts: envAllowedHosts.length > 0 ? envAllowedHosts : (fileServer?.gateway?.allowedHosts ?? []),
                boardAuthHost: fileServer?.gateway?.boardAuthHost,
                peerPort: fileServer?.gateway?.peerPort,
            },
        },
        telemetry: {
            enabled: parseEnvBoolean(env.SPUR_TELEMETRY_ENABLED),
            endpoint: env.SPUR_TELEMETRY_ENDPOINT,
        },
        logging: {
            level: env.SPUR_LOG_LEVEL,
        },
    });
}
