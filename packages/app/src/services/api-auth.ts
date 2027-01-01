import { readBoardSessionCookie, verifyBoardSession } from './board-session';
import type { CallerPrincipal, CallerScope } from './caller-registry';
import {
    anonymousPrincipal,
    callerRegistryPath,
    hasCallerScope,
    operatorPrincipal,
    projectReaderPaths,
    resolveCallerToken,
} from './caller-registry';
import { extractBearerToken } from './local-ingress';
import { readLocalToken } from './local-token';
import { normalizeProjectPath } from './project-process';

/**
 * Shared `/api/*` authorization (G93 1705 R1/R2/R3/R6): one policy used by the project server
 * middleware and the gateway. The `api` scope or an operator credential authorizes; a strictly
 * local uncredentialed call passes only under `server.auth.localApi: warn` (with one deprecation
 * record per client and route per process); every external, tunnel or unknown-provenance call
 * needs a credential. Scope or project mismatch never falls back to warn.
 */

export type LocalApiPolicy = 'warn' | 'require';

/** Why an `/api/*` call was allowed or refused (the deprecation warning carries `local-warn`). */
export type ApiAuthReason =
    | 'operator'
    | 'local-token'
    | 'task-reader'
    | 'summary-reader'
    | 'caller'
    | 'session'
    | 'local-warn'
    | 'missing-credential'
    | 'invalid-credential'
    | 'insufficient-scope'
    | 'project-forbidden'
    | 'local-require';

/** Inputs for one `/api/*` authorization decision: credential, ingress facts, policy and env. */
export interface ApiAuthRequest {
    /** The raw Authorization header, if any. */
    authorization?: string | null;
    /** The raw Cookie header, if any (Board session cookie is accepted on `/api/*` only). */
    cookie?: string | null;
    /** True only when listener, socket address and Host are loopback with no forwarding header. */
    local: boolean;
    /** `server.auth.localApi` policy (defaults to `require`). */
    localApi: LocalApiPolicy;
    /** NAME of the unified operator token variable (`server.auth.tokenEnv`); never its value. */
    tokenEnv?: string | null;
    /** Environment the token variables, caller registry path and local token are read from. */
    env: Record<string, string | undefined>;
    /** Scope a caller credential must hold (default `api`; the imported MCP/A2A routes pass theirs). */
    scope?: CallerScope;
    /** Canonical target project identity for a project-scoped API call, when known. */
    targetProject?: string | null;
    /** Exact project-relative GET path including search. Omit for root, peer and non-GET routes. */
    projectGet?: string;
    /** Optional caller-resolution seam; defaults to the caller registry file in `env`. */
    resolveCaller?: (token: string) => CallerPrincipal | null;
    /** Client identifier for the deprecation record (remote address, never a secret or payload). */
    client?: string;
    /** Test clock for session expiry checks. */
    now?: number;
    /** Route label for the deprecation record (`METHOD /path`). */
    route: string;
}

/** One deprecation record key for an uncredentialed local call (client + route, never a secret). */
export interface DeprecatedLocalApiAccess {
    /** One-record-per-process ledger key: client and route. */
    key: string;
    client: string;
    route: string;
}

/** One authorization decision: allow/deny, resolved principal, reason, denial status and warning. */
export interface ApiAuthOutcome {
    allowed: boolean;
    principal: CallerPrincipal | null;
    reason: ApiAuthReason;
    /** HTTP status for a denial (401 or 403). */
    status?: 401 | 403;
    /** Present only for an uncredentialed local call allowed under `warn`. */
    deprecation?: DeprecatedLocalApiAccess;
}

/** Constant-time comparison: never short-circuit on the first differing byte. */
function sameToken(provided: string, expected: string): boolean {
    const a = new TextEncoder().encode(provided);
    const b = new TextEncoder().encode(expected);
    let diff = a.length ^ b.length;
    for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
    return diff === 0;
}

function configuredToken(tokenEnv: string | null | undefined, env: Record<string, string | undefined>): string | null {
    if (tokenEnv === null || tokenEnv === undefined || tokenEnv === '') return null;
    const value = env[tokenEnv];
    return value === undefined || value === '' ? null : value;
}

/** Decide one `/api/*` request: allow with the resolved principal, or deny with 401/403. */
export function authorizeApiRequest(input: ApiAuthRequest): ApiAuthOutcome {
    const token = extractBearerToken(input.authorization);
    const localApi = input.localApi;
    if (token === undefined) {
        const sessionCookie = readBoardSessionCookie(input.cookie);
        if (sessionCookie !== undefined) {
            const principal = verifyBoardSession(sessionCookie, {
                env: input.env,
                tokenEnv: input.tokenEnv,
                local: input.local,
                targetProject: input.targetProject,
                now: input.now,
            });
            if (principal !== null) {
                return { allowed: true, principal, reason: 'session' };
            }
            return { allowed: false, principal: null, reason: 'invalid-credential', status: 401 };
        }
        if (input.local && localApi === 'warn') {
            const client = input.client === undefined || input.client === '' ? 'unknown' : input.client;
            return {
                allowed: true,
                principal: anonymousPrincipal(),
                reason: 'local-warn',
                deprecation: { key: `${client}|${input.route}`, client, route: input.route },
            };
        }
        return {
            allowed: false,
            principal: null,
            reason: input.local ? 'local-require' : 'missing-credential',
            status: 401,
        };
    }

    const operatorToken = configuredToken(input.tokenEnv, input.env);
    if (operatorToken !== null && sameToken(token, operatorToken)) {
        return { allowed: true, principal: operatorPrincipal(), reason: 'operator' };
    }

    const localToken = readLocalToken(input.env);
    if (localToken !== null && sameToken(token, localToken)) {
        if (input.local) return { allowed: true, principal: operatorPrincipal(), reason: 'local-token' };
        return { allowed: false, principal: null, reason: 'invalid-credential', status: 401 };
    }

    const caller =
        input.resolveCaller !== undefined
            ? input.resolveCaller(token)
            : resolveCallerToken(token, { registryPath: callerRegistryPath(input.env) });
    if (caller === null) {
        return { allowed: false, principal: null, reason: 'invalid-credential', status: 401 };
    }
    const reader = caller.scopes.find((scope) => projectReaderPaths[scope] !== undefined);
    if (reader) {
        if (!input.targetProject || caller.projects?.length !== 1) {
            return { allowed: false, principal: null, reason: 'project-forbidden', status: 403 };
        }
        if ((input.scope ?? 'api') !== 'api' || !projectReaderPaths[reader]?.includes(input.projectGet ?? '')) {
            return { allowed: false, principal: null, reason: 'insufficient-scope', status: 403 };
        }
    } else if (!hasCallerScope(caller, input.scope ?? 'api')) {
        return { allowed: false, principal: null, reason: 'insufficient-scope', status: 403 };
    }
    if (input.targetProject !== undefined && input.targetProject !== null && caller.projects !== undefined) {
        const target = normalizeProjectPath(input.targetProject);
        const allowed = caller.projects.some((entry) => normalizeProjectPath(entry) === target);
        if (!allowed) {
            return { allowed: false, principal: null, reason: 'project-forbidden', status: 403 };
        }
    }
    return {
        allowed: true,
        principal: caller,
        reason: reader === 'tasks:read' ? 'task-reader' : reader ? 'summary-reader' : 'caller',
    };
}

const warnedLocalApi = new Set<string>();

/** Emit a deprecation record at most once per client and route per process; never carries secrets. */
export function recordDeprecatedLocalApiAccess(
    deprecation: DeprecatedLocalApiAccess | undefined,
    emit: (message: string, detail: Record<string, unknown>) => void,
): void {
    if (deprecation === undefined) return;
    if (warnedLocalApi.has(deprecation.key)) return;
    warnedLocalApi.add(deprecation.key);
    emit(
        `unauthenticated local API call ${deprecation.route} from ${deprecation.client} is deprecated; set server.auth.localApi: require and send a bearer credential`,
        {
            deprecated: 'server.auth.localApi',
            replacement: 'server.auth.localApi: require with server.auth.tokenEnv or a machine-local token',
            route: deprecation.route,
            client: deprecation.client,
        },
    );
}

/** Test seam: reset the per-process local-API deprecation ledger. */
export function resetLocalApiDeprecationLedgerForTests(): void {
    warnedLocalApi.clear();
}

/** True when an outcome carries a real principal (operator or caller), not the warn fallback. */
export function isCredentialedOutcome(outcome: ApiAuthOutcome): boolean {
    return outcome.allowed && outcome.principal !== null && outcome.principal.callerId !== 'anonymous';
}
