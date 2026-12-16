import { realpathSync } from 'node:fs';
import { basename, isAbsolute, join, normalize, relative, sep } from 'node:path';
import {
    IMPROVEMENT_CAMPAIGN_OPERATIONS,
    IMPROVEMENT_CAMPAIGN_TARGET_SURFACES,
    type ImprovementCampaignDefinition,
    type ImprovementCampaignLimits,
    type ImprovementCampaignOperation,
    type ImprovementCampaignStatus,
    improvementCampaignDefinitionSchema,
} from '@gobing-ai/spur-config';
import {
    createId,
    type DbAdapter,
    type EvolutionTargetSurface,
    ImprovementCampaignDao,
    type RunTraceRow,
} from '@gobing-ai/spur-domain';
import { createNodeFileSystem, type FileSystem, parseYamlObject } from '@gobing-ai/ts-runtime';
import { canonicalJson, sha256 } from '../workflow/improvement/contract';

/**
 * Improvement campaign activation and aggregate admission (I67 R1/R2/R4, task 1539; ADR-158).
 *
 * The application layer owns POLICY: definition loading, path/symlink safety, freeze/refusal
 * decisions and the operation vocabulary. The domain `ImprovementCampaignDao` owns SQL and
 * transactional arbitration; I64 preparation owns contract qualification and I66 lineage owns
 * proposal binding — this service never re-implements either.
 *
 * Inertness is a deliverable, not a nicety: `preview` performs no database write and no
 * model/evaluator work, and `activate` persists a frozen lifetime without launching an experiment,
 * editing config or enabling a scheduler. Nothing here can grant source-adoption authority.
 */

/** The operation vocabulary, owned once by config so the action, the service and the YAML agree. */
export { IMPROVEMENT_CAMPAIGN_OPERATIONS };

/**
 * Compile-time lockstep with the domain's proposal-surface union: a surface added on either side
 * without the other fails here instead of at runtime.
 */
const _targetSurfaceLockstep: readonly EvolutionTargetSurface[] = IMPROVEMENT_CAMPAIGN_TARGET_SURFACES;
void _targetSurfaceLockstep;

/** Reason codes the caller (workflow action / operator) reports verbatim. */
export type ImprovementCampaignRefusalCode =
    | 'unknown-operation'
    | 'missing-definition'
    | 'invalid-definition'
    | 'unsafe-path'
    | 'missing-binding'
    | 'binding-unresolved'
    | 'unknown-target'
    | 'proposal-not-allowed'
    | 'unattended-executor-required'
    | 'limits-do-not-fit'
    | 'definition-conflict'
    | 'unknown-activation'
    | 'invalid-transition'
    | 'expired';

/** A refused campaign operation. The message is operator-facing and names the offending value. */
export class ImprovementCampaignError extends Error {
    constructor(
        readonly code: ImprovementCampaignRefusalCode,
        message: string,
    ) {
        super(message);
        this.name = 'ImprovementCampaignError';
    }
}

/** A validated, path-checked definition plus its freeze material. */
export interface LoadedCampaignDefinition {
    definition: ImprovementCampaignDefinition;
    /** Project-relative path the definition was read from. */
    definitionPath: string;
    /** Key-sorted canonical JSON — the frozen bytes, not the file's incidental formatting. */
    canonicalJson: string;
    definitionHash: string;
    /** Hash of the definition file itself, so a later edit is detectable. */
    sourceHash: string;
    /** Declared binding files hashed at activation (definition file included). */
    assetHashes: Record<string, string>;
}

/** One admission the service admits on behalf of dispatch (slice 2 consumes this). */
export interface CampaignAdmissionInput {
    activationId: string;
    proposalId: string;
    /** The proposal's target path, resolved by the caller; membership is verified, never inferred. */
    targetPath: string;
    childRunId: string;
    ordinal: number;
    expectedRevision: number;
    reservedAttempts: number;
    reservedWallMs: number;
    launchSpec: unknown;
}

/** Read-only view of an activation; the shape every operation returns. */
export interface CampaignView {
    activationId: string;
    campaignKey: string;
    status: string;
    revision: number;
    activatedAt: number;
    expiresAt: number;
    expired: boolean;
    definitionHash: string;
    limits: ImprovementCampaignLimits;
    reserved: { experiments: number; attempts: number; wallMs: number };
    /** Non-closed admissions still owning a proposal claim. */
    openAdmissions: number;
}

/** Service dependencies; everything is injected so tests own the clock and the database. */
export interface ImprovementCampaignServiceOptions {
    /** Project root every declared path resolves against. */
    cwd: string;
    /** Lazy project DB accessor — no database is opened for a `preview`. */
    getDb: () => Promise<DbAdapter>;
    /** Injected epoch-ms clock. */
    now?: () => number;
    fileSystem?: FileSystem;
    /** Symlink resolution used by the path guard; injectable so a test can prove the escape check. */
    realpath?: (path: string) => string;
    /**
     * Bundled config root that owns `improvement/profiles/*.json` and the evaluator assets.
     * Activation freezes the resolved profile descriptor + evaluator asset from here; without it a
     * `profileId` binding cannot be frozen and activation refuses (`binding-unresolved`).
     */
    assetsRoot?: string;
    /** Already-merged project `improvement` slice, used only to detect a pinned-version drift. */
    improvement?: { profiles?: Record<string, { version?: number }> };
}

/** Campaign activation and admission policy. */
export class ImprovementCampaignService {
    private readonly fileSystem: FileSystem;
    private readonly now: () => number;
    private readonly realpath: (path: string) => string;

    constructor(private readonly options: ImprovementCampaignServiceOptions) {
        this.fileSystem = options.fileSystem ?? createNodeFileSystem();
        this.now = options.now ?? (() => Date.now());
        this.realpath = options.realpath ?? ((path: string) => realpathSync(path));
    }

    /** One operation dispatch, so the workflow action and tests share exactly one entry point. */
    async run(input: {
        operation: string;
        campaignPath?: string;
        activationId?: string;
    }): Promise<Record<string, unknown>> {
        const operation = input.operation.trim();
        if (!IMPROVEMENT_CAMPAIGN_OPERATIONS.includes(operation as ImprovementCampaignOperation)) {
            throw new ImprovementCampaignError(
                'unknown-operation',
                `unknown campaign operation ${JSON.stringify(operation)}; expected one of ${IMPROVEMENT_CAMPAIGN_OPERATIONS.join('|')}`,
            );
        }
        switch (operation as ImprovementCampaignOperation) {
            case 'preview':
                return await this.preview({ campaignPath: input.campaignPath });
            case 'activate':
                return await this.activate({ campaignPath: input.campaignPath });
            case 'tick':
                return await this.tick({ activationId: input.activationId });
            case 'pause':
                return await this.control({ activationId: input.activationId, status: 'paused' });
            case 'resume':
                return await this.control({ activationId: input.activationId, status: 'active' });
            case 'stop':
                return await this.control({ activationId: input.activationId, status: 'stopping' });
        }
    }

    /**
     * Validate a definition and report what activation would freeze. No database write, no model or
     * evaluator call, no config edit.
     */
    async preview(input: { campaignPath?: string }): Promise<Record<string, unknown>> {
        const loaded = await this.loadDefinition(input.campaignPath);
        return {
            operation: 'preview',
            campaignKey: loaded.definition.campaignKey,
            definitionPath: loaded.definitionPath,
            definitionHash: loaded.definitionHash,
            sourceHash: loaded.sourceHash,
            limits: loaded.definition.limits,
            child: loaded.definition.child,
            targets: loaded.definition.targetAllowlist,
            bindings: Object.keys(loaded.definition.bindingsByTarget).sort(),
            candidateScanLimit: loaded.definition.proposalFilter.candidateScanLimit,
            assetHashes: loaded.assetHashes,
            persisted: false,
        };
    }

    /**
     * Persist one frozen activation lifetime.
     *
     * A duplicate activation of the same campaign key returns the existing identity when the
     * definition is identical and refuses on drift — never fresh credits.
     */
    async activate(input: { campaignPath?: string }): Promise<Record<string, unknown>> {
        const loaded = await this.loadDefinition(input.campaignPath);
        const { definition } = loaded;
        if (definition.child.executor === 'host') {
            throw new ImprovementCampaignError(
                'unattended-executor-required',
                'a campaign cannot activate with child.executor "host": host-session editing cannot run unattended',
            );
        }
        if (
            definition.child.maxAttempts > definition.limits.maxCandidateAttempts ||
            definition.child.maxWallClockMs > definition.limits.maxReservedWallMs ||
            definition.child.maxWallClockMs > definition.limits.lifetimeMs
        ) {
            throw new ImprovementCampaignError(
                'limits-do-not-fit',
                `the declared child bound (maxAttempts ${definition.child.maxAttempts}, maxWallClockMs ${definition.child.maxWallClockMs}) does not fit the campaign limits (maxCandidateAttempts ${definition.limits.maxCandidateAttempts}, maxReservedWallMs ${definition.limits.maxReservedWallMs}, lifetimeMs ${definition.limits.lifetimeMs})`,
            );
        }

        const dao = await this.dao();
        const existing = await dao.findOpenActivationByKey(definition.campaignKey);
        if (existing !== undefined) {
            if (existing.definition_hash === loaded.definitionHash) {
                return {
                    operation: 'activate',
                    activationId: existing.id,
                    status: existing.status,
                    revision: existing.revision,
                    definitionHash: existing.definition_hash,
                    activatedAt: existing.activated_at,
                    expiresAt: existing.expires_at,
                    replayed: true,
                };
            }
            throw new ImprovementCampaignError(
                'definition-conflict',
                `campaign ${definition.campaignKey} already owns a non-closed activation ${existing.id} with a different definition hash; close it before activating a changed definition`,
            );
        }

        const activatedAt = this.now();
        const row = {
            id: createId('imc'),
            campaign_key: definition.campaignKey,
            definition_json: loaded.canonicalJson,
            definition_hash: loaded.definitionHash,
            asset_hashes_json: JSON.stringify(loaded.assetHashes),
            status: 'active' as ImprovementCampaignStatus,
            revision: 1,
            activated_at: activatedAt,
            expires_at: activatedAt + definition.limits.lifetimeMs,
            updated_at: activatedAt,
            max_experiments: definition.limits.maxExperiments,
            max_candidate_attempts: definition.limits.maxCandidateAttempts,
            max_reserved_wall_ms: definition.limits.maxReservedWallMs,
        };
        await dao.insertActivation(row);
        return {
            operation: 'activate',
            activationId: row.id,
            status: 'active',
            revision: 1,
            definitionHash: loaded.definitionHash,
            activatedAt: row.activated_at,
            expiresAt: row.expires_at,
            assetHashes: loaded.assetHashes,
            replayed: false,
        };
    }

    /** pause | resume | stop, each guarded on the revision the caller observed. */
    async control(input: {
        activationId?: string;
        status: 'active' | 'paused' | 'stopping';
    }): Promise<Record<string, unknown>> {
        const activationId = this.requireActivationId(input.activationId);
        const dao = await this.dao();
        const current = await dao.findActivation(activationId);
        if (current === undefined) {
            throw new ImprovementCampaignError('unknown-activation', `no campaign activation ${activationId}`);
        }
        const now = this.now();
        const expired = current.expires_at <= now;
        if (input.status === 'active') {
            if (expired) {
                // Expiry is never extended — not by process restart, pause or resume.
                throw new ImprovementCampaignError(
                    'expired',
                    `activation ${activationId} expired at ${current.expires_at}; resume cannot extend it`,
                );
            }
            if (current.status !== 'paused') {
                throw new ImprovementCampaignError(
                    'invalid-transition',
                    `resume requires status "paused", activation ${activationId} is "${current.status}"`,
                );
            }
        } else if (input.status === 'paused') {
            if (current.status !== 'active') {
                throw new ImprovementCampaignError(
                    'invalid-transition',
                    `pause requires status "active", activation ${activationId} is "${current.status}"`,
                );
            }
        } else if (current.status !== 'active' && current.status !== 'paused' && current.status !== 'exhausted') {
            throw new ImprovementCampaignError(
                'invalid-transition',
                `stop requires status "active", "paused" or "exhausted", activation ${activationId} is "${current.status}"`,
            );
        }

        const applied = await dao.transitionStatus({
            id: activationId,
            expectedRevision: current.revision,
            status: input.status,
            now,
        });
        if (!applied) {
            throw new ImprovementCampaignError(
                'invalid-transition',
                `activation ${activationId} changed revision ${current.revision} concurrently; re-read before retrying`,
            );
        }
        return {
            operation: input.status === 'active' ? 'resume' : input.status === 'paused' ? 'pause' : 'stop',
            activationId,
            status: input.status,
            revision: current.revision + 1,
            expiresAt: current.expires_at,
        };
    }

    /**
     * Read-only observation of one activation.
     *
     * Slice 1 admits no experiment here: selection, dispatch and reconciliation are tasks 1540/1541.
     * A missing, stopped or expired activation is a non-spending observation, never a reactivation.
     */
    async tick(input: { activationId?: string }): Promise<Record<string, unknown>> {
        const activationId = this.requireActivationId(input.activationId);
        const dao = await this.dao();
        const view = await this.view(dao, activationId);
        return {
            operation: 'tick',
            ...view,
            admittedThisTick: false,
            spending: false,
        };
    }

    /**
     * Admit one experiment (the API the dispatch task consumes; design §4/§5).
     *
     * Reserves the proposal claim, one experiment and the child's whole declared attempts/wall.
     * Reservations are never refunded, including a failed launch.
     */
    async admit(input: CampaignAdmissionInput): Promise<Record<string, unknown>> {
        const dao = await this.dao();
        const activation = await dao.findActivation(input.activationId);
        if (activation === undefined) {
            throw new ImprovementCampaignError('unknown-activation', `no campaign activation ${input.activationId}`);
        }
        const definition = improvementCampaignDefinitionSchema.parse(JSON.parse(activation.definition_json));
        if (
            definition.proposalFilter.proposalIds !== undefined &&
            !definition.proposalFilter.proposalIds.includes(input.proposalId)
        ) {
            throw new ImprovementCampaignError(
                'proposal-not-allowed',
                `proposal ${input.proposalId} is not in campaign ${definition.campaignKey}'s proposalIds filter`,
            );
        }
        const target = normalize(input.targetPath);
        if (!definition.targetAllowlist.some((entry) => normalize(entry) === target)) {
            throw new ImprovementCampaignError(
                'unknown-target',
                `proposal ${input.proposalId} targets ${input.targetPath}, which campaign ${definition.campaignKey} does not allowlist`,
            );
        }
        if (definition.bindingsByTarget[target] === undefined) {
            throw new ImprovementCampaignError(
                'missing-binding',
                `target ${input.targetPath} has no preparation binding in campaign ${definition.campaignKey}`,
            );
        }
        const admissionId = `${activation.id}-${input.ordinal}`;
        const launchSpecJson = canonicalJson(input.launchSpec);
        const outcome = await dao.admitExperiment({
            activationId: activation.id,
            admissionId,
            childRunId: input.childRunId,
            proposalId: input.proposalId,
            ordinal: input.ordinal,
            expectedRevision: input.expectedRevision,
            reservedAttempts: input.reservedAttempts,
            reservedWallMs: input.reservedWallMs,
            launchSpecJson,
            launchSpecHash: sha256(launchSpecJson),
            now: this.now(),
        });
        return { operation: 'admit', admissionId, ...outcome };
    }

    /** Parse a frozen definition snapshot read back out of an activation row. */
    parseDefinition(definitionJson: string): ImprovementCampaignDefinition {
        return improvementCampaignDefinitionSchema.parse(JSON.parse(definitionJson));
    }

    /**
     * Qualify one binding before dispatch (design §5): a missing asset is a visible
     * `needs-input` skip, never a model guess. Returns `null` when the binding is usable.
     */
    async qualifyBinding(
        binding: ImprovementCampaignDefinition['bindingsByTarget'][string],
        definition: ImprovementCampaignDefinition,
        targetPath: string,
    ): Promise<string | null> {
        if (!definition.targetAllowlist.includes(targetPath)) {
            return `target ${targetPath} is not allowlisted`;
        }
        try {
            if (binding.contractPath !== undefined) {
                const resolved = this.requireProjectPath(binding.contractPath, 'contractPath');
                await this.fileSystem.readFile(join(this.root(), resolved));
                return null;
            }
            if (binding.profileId !== undefined) {
                await this.freezeProfileAssets(binding.profileId, 'profileId');
                return null;
            }
        } catch (error) {
            return error instanceof Error ? error.message : String(error);
        }
        return 'binding declares neither profileId nor contractPath';
    }

    /**
     * Load + validate + path-guard one definition.
     *
     * Everything refused here is refused before any database write, so a bad definition cannot
     * leave a half-frozen activation behind.
     */
    async loadDefinition(campaignPath?: string): Promise<LoadedCampaignDefinition> {
        const raw = (campaignPath ?? '').trim();
        if (raw === '') {
            throw new ImprovementCampaignError('missing-definition', 'a campaign definition path is required');
        }
        const definitionPath = this.requireProjectPath(raw, 'campaignPath');
        const root = this.root();
        let text: string;
        try {
            text = await this.fileSystem.readFile(join(root, definitionPath));
        } catch (error) {
            throw new ImprovementCampaignError(
                'missing-definition',
                `cannot read campaign definition ${definitionPath}: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
        let parsed: unknown;
        try {
            parsed = parseYamlObject(text);
        } catch (error) {
            throw new ImprovementCampaignError(
                'invalid-definition',
                `campaign definition ${definitionPath} is not valid YAML/JSON: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
        const validated = improvementCampaignDefinitionSchema.safeParse(parsed);
        if (!validated.success) {
            const detail = validated.error.issues
                .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
                .join('; ');
            throw new ImprovementCampaignError(
                'invalid-definition',
                `campaign definition ${definitionPath} is invalid: ${detail}`,
            );
        }
        const definition = validated.data;
        this.requireSafeTargets(definition);

        const assetHashes: Record<string, string> = { [definitionPath]: sha256(text) };
        for (const [target, binding] of Object.entries(definition.bindingsByTarget).sort(([a], [b]) =>
            a.localeCompare(b),
        )) {
            if (binding.contractPath !== undefined) {
                const resolved = this.requireProjectPath(
                    binding.contractPath,
                    `bindingsByTarget.${target}.contractPath`,
                );
                assetHashes[resolved] = sha256(await this.fileSystem.readFile(join(root, resolved)));
                continue;
            }
            if (binding.profileId !== undefined) {
                Object.assign(
                    assetHashes,
                    await this.freezeProfileAssets(binding.profileId, `bindingsByTarget.${target}.profileId`),
                );
            }
        }
        const canonical = canonicalJson(definition);
        return {
            definition,
            definitionPath,
            canonicalJson: canonical,
            definitionHash: sha256(canonical),
            sourceHash: assetHashes[definitionPath] as string,
            assetHashes,
        };
    }

    /**
     * Freeze a bundled profile binding: the descriptor AND the evaluator asset it names.
     *
     * This is the I64 resolution chain read for freezing only — the descriptor comes from the
     * bundled assets root, and the merged project `improvement.profiles.<id>.version` pin must
     * agree with it. A missing root, an unreadable descriptor or a version drift refuses activation
     * instead of freezing nothing (later ticks must never re-resolve live config).
     */
    private async freezeProfileAssets(profileId: string, field: string): Promise<Record<string, string>> {
        const assetsRoot = this.options.assetsRoot?.trim() ?? '';
        if (assetsRoot === '') {
            throw new ImprovementCampaignError(
                'binding-unresolved',
                `${field}: profile ${profileId} cannot be frozen without the bundled assets root`,
            );
        }
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(profileId)) {
            throw new ImprovementCampaignError('binding-unresolved', `${field}: ${profileId} is not a profile id`);
        }
        const descriptorRel = `improvement/profiles/${profileId}.json`;
        let text: string;
        try {
            text = await this.fileSystem.readFile(join(assetsRoot, descriptorRel));
        } catch (error) {
            throw new ImprovementCampaignError(
                'binding-unresolved',
                `${field}: bundled profile ${profileId} is unreadable (${descriptorRel}): ${error instanceof Error ? error.message : String(error)}`,
            );
        }
        let descriptor: { id?: unknown; version?: unknown; evaluatorAsset?: unknown };
        try {
            descriptor = JSON.parse(text) as typeof descriptor;
        } catch {
            throw new ImprovementCampaignError('binding-unresolved', `${field}: ${descriptorRel} is not JSON`);
        }
        if (descriptor.id !== profileId || typeof descriptor.evaluatorAsset !== 'string') {
            throw new ImprovementCampaignError(
                'binding-unresolved',
                `${field}: ${descriptorRel} does not describe profile ${profileId}`,
            );
        }
        const pinned = this.options.improvement?.profiles?.[profileId]?.version;
        if (typeof pinned === 'number' && pinned !== descriptor.version) {
            throw new ImprovementCampaignError(
                'binding-unresolved',
                `${field}: project pins ${profileId} v${pinned} but the bundled descriptor is v${String(descriptor.version)}`,
            );
        }
        const evaluatorRel = descriptor.evaluatorAsset;
        let evaluatorText: string;
        try {
            evaluatorText = await this.fileSystem.readFile(join(assetsRoot, evaluatorRel));
        } catch (error) {
            throw new ImprovementCampaignError(
                'binding-unresolved',
                `${field}: evaluator asset ${evaluatorRel} is unreadable: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
        return { [descriptorRel]: sha256(text), [evaluatorRel]: sha256(evaluatorText) };
    }

    /**
     * Every allowlisted target must be a project-relative, non-escaping path that really exists,
     * and every target must carry its binding — no model inference of a missing binding.
     */
    private requireSafeTargets(definition: ImprovementCampaignDefinition): void {
        const allowlist = new Set<string>();
        for (const raw of definition.targetAllowlist) {
            const safe = this.requireProjectPath(raw, 'targetAllowlist');
            allowlist.add(safe);
        }
        for (const target of Object.keys(definition.bindingsByTarget)) {
            if (!allowlist.has(normalize(target))) {
                throw new ImprovementCampaignError(
                    'unknown-target',
                    `bindingsByTarget.${target} is not in targetAllowlist; declare it explicitly`,
                );
            }
        }
        for (const target of allowlist) {
            if (definition.bindingsByTarget[target] === undefined) {
                throw new ImprovementCampaignError(
                    'missing-binding',
                    `targetAllowlist entry ${target} has no binding; no evaluator is ever inferred`,
                );
            }
        }
    }

    /**
     * Project-relative path guard: no absolute paths, no `..` escape, and the resolved real path
     * (symlinks included) must stay inside the project root.
     */
    /** Absolute, symlink-resolved project root every declared path is read against. */
    private root(): string {
        return this.realpath(this.options.cwd);
    }

    private requireProjectPath(raw: string, field: string): string {
        const value = raw.trim();
        if (value === '') throw new ImprovementCampaignError('unsafe-path', `${field} is empty`);
        if (isAbsolute(value)) {
            throw new ImprovementCampaignError('unsafe-path', `${field} must be project-relative, got ${value}`);
        }
        const normalized = normalize(value);
        if (normalized === '..' || normalized.startsWith(`..${sep}`)) {
            throw new ImprovementCampaignError('unsafe-path', `${field} escapes the project root: ${value}`);
        }
        const root = this.root();
        const absolute = join(root, normalized);
        let real: string;
        try {
            real = this.realpath(absolute);
        } catch {
            throw new ImprovementCampaignError('unsafe-path', `${field} does not exist: ${value}`);
        }
        const rel = relative(root, real);
        if (rel !== '' && (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))) {
            throw new ImprovementCampaignError(
                'unsafe-path',
                `${field} resolves outside the project root (${value} -> ${real})`,
            );
        }
        return rel.split(sep).join('/');
    }

    private requireActivationId(activationId?: string): string {
        const id = (activationId ?? '').trim();
        if (id === '') throw new ImprovementCampaignError('unknown-activation', 'an activationId is required');
        return id;
    }

    private async dao(): Promise<ImprovementCampaignDao> {
        return new ImprovementCampaignDao(await this.options.getDb());
    }

    private async view(dao: ImprovementCampaignDao, activationId: string): Promise<CampaignView> {
        const row = await dao.findActivation(activationId);
        if (row === undefined) {
            throw new ImprovementCampaignError('unknown-activation', `no campaign activation ${activationId}`);
        }
        const experiments = await dao.listExperiments(activationId);
        const definition = improvementCampaignDefinitionSchema.parse(JSON.parse(row.definition_json));
        return {
            activationId: row.id,
            campaignKey: row.campaign_key,
            status: row.status,
            revision: row.revision,
            activatedAt: row.activated_at,
            expiresAt: row.expires_at,
            expired: row.expires_at <= this.now(),
            definitionHash: row.definition_hash,
            limits: definition.limits,
            reserved: {
                experiments: row.reserved_experiments,
                attempts: row.reserved_attempts,
                wallMs: row.reserved_wall_ms,
            },
            openAdmissions: experiments.filter((experiment) => experiment.state !== 'closed').length,
        };
    }
}

/** The child workflow every improvement campaign dispatches. */
export const CAMPAIGN_CHILD_WORKFLOW = 'measured-improvement.yaml';

/**
 * Verify a native run row matches the expected measured-improvement child workflow.
 * Returns `null` when valid, or an explanatory reason string when mismatched/unreadable.
 */
export function verifyCampaignChildIdentity(
    child: RunTraceRow,
    expectedWorkflow = CAMPAIGN_CHILD_WORKFLOW,
): string | null {
    if (child.workflow_name !== null && child.workflow_name !== 'measured-improvement') {
        return `reserved id owns workflow ${child.workflow_name}, not measured-improvement`;
    }
    try {
        const metadata = JSON.parse(child.metadata_json) as { definitionSource?: { path?: string } };
        const path = metadata.definitionSource?.path;
        if (typeof path === 'string' && basename(path) !== expectedWorkflow) {
            return `reserved id was launched from ${basename(path)}, not ${expectedWorkflow}`;
        }
    } catch {
        return 'native run metadata is unreadable; ownership cannot be proven';
    }
    return null;
}
