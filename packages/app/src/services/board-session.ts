import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { getEnvVars } from '@gobing-ai/spur-config';
import {
    CALLER_SCOPE_VALUES,
    type CallerPrincipal,
    type CallerScope,
    callerRegistryPath,
    currentCallerRecord,
    hasCallerScope,
    operatorPrincipal,
    resolveCallerToken,
} from './caller-registry';
import { ensureLocalToken, hasExplicitHome, readLocalToken } from './local-token';
import { normalizeProjectPath } from './project-process';
import { isSessionSignInBlocked, recordSessionSignInFailure, recordSessionSignInSuccess } from './session-rate-limit';

/**
 * Board sign-in sessions (G93 1706 R1–R4): a stateless signed cookie exchanged from an
 * operator/local/api credential at `POST /api/session`, accepted only on `/api/*` requests.
 * Every local project server verifies it from the shared operator credential (or the
 * machine-local token for local-only operation). The cookie is HttpOnly, SameSite=Strict,
 * host-only, path `/`, and expires after 12 hours.
 */

/** Cookie name shared by the server, gateway and Board browser client. */
export const BOARD_SESSION_COOKIE_NAME = 'spur_board_session';
/** Session lifetime in seconds (12 hours) and the Max-Age cookie attribute. */
export const BOARD_SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;
/** Signed claim version; a mismatch rejects the session. */
export const BOARD_SESSION_VERSION = 1;

/** Credential kind that signed a Board session. */
export type BoardSessionSource = 'operator' | 'local' | 'caller';

/** Versioned signed session claims: principal, credential generation, restrictions and expiry. */
export interface BoardSessionClaims {
    v: 1;
    source: BoardSessionSource;
    principal: string;
    /** Shared credential generation the session was issued from (rotation/revocation invalidates). */
    gen: string;
    scopes: CallerScope[];
    projects?: string[];
    iat: number;
    exp: number;
}

/** Inputs for verifying a signed session at the current request ingress. */
export interface BoardSessionVerifyInput {
    env: Record<string, string | undefined>;
    tokenEnv?: string | null;
    local: boolean;
    targetProject?: string | null;
    now?: number;
}

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

function credentialGeneration(source: BoardSessionSource, value: string): string {
    return sha256Hex(`spur-board-session-generation-v1\0${source}\0${value}`);
}

function configuredOperatorToken(
    tokenEnv: string | null | undefined,
    env: Record<string, string | undefined>,
): string | null {
    if (tokenEnv === null || tokenEnv === undefined || tokenEnv === '') return null;
    const value = env[tokenEnv];
    return value === undefined || value === '' ? null : value;
}

/** Shared signing secret: the operator credential, else the machine-local token for local-only operation. */
function signingSecret(
    env: Record<string, string | undefined>,
    tokenEnv?: string | null,
    ensureLocal = false,
): string | null {
    const operator = configuredOperatorToken(tokenEnv, env);
    if (operator !== null) return operator;
    const local = readLocalToken(env);
    if (local !== null) return local;
    return ensureLocal ? ensureLocalTokenIfPossible(env) : null;
}

function deriveKey(secret: string): Buffer {
    return createHmac('sha256', secret).update('spur-board-session-key-v1').digest();
}

function signPayload(payload: string, secret: string): string {
    return createHmac('sha256', deriveKey(secret)).update(payload).digest('base64url');
}

function constantTimeEqual(a: string, b: string): boolean {
    const left = Buffer.from(a, 'utf8');
    const right = Buffer.from(b, 'utf8');
    if (left.length !== right.length) return false;
    return timingSafeEqual(left, right);
}

function configuredTokenMatches(provided: string, expected: string | null): boolean {
    if (expected === null) return false;
    return constantTimeEqual(provided, expected);
}

function projectAllowed(projects: readonly string[] | undefined, targetProject: string | null | undefined): boolean {
    if (projects === undefined || targetProject === undefined || targetProject === null) return true;
    const target = normalizeProjectPath(targetProject);
    return projects.some((entry) => normalizeProjectPath(entry) === target);
}

function sameStringSet(left: readonly string[] | undefined, right: readonly string[] | undefined): boolean {
    if (left === undefined || right === undefined) return left === right;
    if (left.length !== right.length) return false;
    const a = [...left].map((s) => normalizeProjectPath(s)).sort();
    const b = [...right].map((s) => normalizeProjectPath(s)).sort();
    return a.every((value, index) => value === b[index]);
}

function sameScopes(left: readonly string[] | undefined, right: readonly string[]): boolean {
    if (left === undefined) return false;
    if (left.length !== right.length) return false;
    const a = [...left].sort();
    const b = [...right].sort();
    return a.every((value, index) => value === b[index]);
}

/** Read one named cookie value from a Cookie header (`undefined` when absent, `''` when empty). */
export function readCookieValue(cookieHeader: string | null | undefined, name: string): string | undefined {
    if (cookieHeader === null || cookieHeader === undefined || cookieHeader === '') return undefined;
    for (const part of cookieHeader.split(';')) {
        const separator = part.indexOf('=');
        if (separator < 0) continue;
        if (part.slice(0, separator).trim() !== name) continue;
        return part.slice(separator + 1).trim();
    }
    return undefined;
}

/** The board session cookie value from a request Cookie header, or undefined when absent. */
export function readBoardSessionCookie(cookieHeader: string | null | undefined): string | undefined {
    return readCookieValue(cookieHeader, BOARD_SESSION_COOKIE_NAME);
}

/** Serialize the session cookie (host-only: no Domain, path `/` for gateway prefix reuse). */
export function serializeBoardSessionCookie(value: string, options: { secure: boolean }): string {
    return `${BOARD_SESSION_COOKIE_NAME}=${value}; Path=/; Max-Age=${BOARD_SESSION_MAX_AGE_SECONDS}; HttpOnly; SameSite=Strict${options.secure ? '; Secure' : ''}`;
}

/** Serialize the sign-out cookie: same attributes with an immediate expiry. */
export function serializeBoardSessionClearCookie(options: { secure: boolean }): string {
    return `${BOARD_SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${options.secure ? '; Secure' : ''}`;
}

/** True when a trusted proxy reports the public scheme as HTTPS (`x-forwarded-proto` first token). */
export function isPublicHttpsRequest(request: Request): boolean {
    const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
    return proto === 'https';
}

/**
 * Cookie-write origin check (R4): refuse a cross-site `POST`/`DELETE` before any header rewrite.
 * Mirrors the server pipeline CSRF rule for the same-origin browser and rejects an explicit
 * mismatched Origin or `Sec-Fetch-Site: cross-site` regardless of content type.
 */
export function isCrossSiteCookieWrite(request: Request): boolean {
    const method = request.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
    const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
    if (secFetchSite !== undefined && secFetchSite !== 'same-origin' && secFetchSite !== 'none') return true;
    let requestHost: string;
    try {
        requestHost = new URL(request.url).host;
    } catch {
        return true;
    }
    const origin = request.headers.get('origin');
    if (origin !== null) {
        try {
            const parsed = new URL(origin);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
            return parsed.host !== requestHost;
        } catch {
            return true;
        }
    }
    const contentType = (request.headers.get('content-type') ?? 'text/plain').toLowerCase();
    const simpleForm = /^(application\/x-www-form-urlencoded|multipart\/form-data|text\/plain)/.test(contentType);
    return simpleForm;
}

/** Input for one credential exchange at `POST /api/session`. */
export interface IssueBoardSessionInput {
    token: string;
    local: boolean;
    env: Record<string, string | undefined>;
    tokenEnv?: string | null;
    targetProject?: string | null;
    now?: number;
}

/** Issue one signed session value (`payload.signature`), or null for a generic refusal. */
export function issueBoardSession(input: IssueBoardSessionInput): { value: string; claims: BoardSessionClaims } | null {
    const token = input.token;
    if (token === '') return null;
    const now = input.now ?? Date.now();
    const env = input.env;
    const secret = signingSecret(env, input.tokenEnv, true);
    if (secret === null) return null;

    const operatorToken = configuredOperatorToken(input.tokenEnv, env);
    let source: BoardSessionSource | null = null;
    let claims: BoardSessionClaims | null = null;

    if (configuredTokenMatches(token, operatorToken)) {
        source = 'operator';
        claims = {
            v: BOARD_SESSION_VERSION,
            source,
            principal: 'operator',
            gen: credentialGeneration(source, operatorToken as string),
            scopes: [...CALLER_SCOPE_VALUES],
            iat: now,
            exp: now + BOARD_SESSION_MAX_AGE_SECONDS * 1000,
        };
    } else if (input.local) {
        const localToken = readLocalToken(env) ?? ensureLocalTokenIfPossible(env);
        if (configuredTokenMatches(token, localToken)) {
            source = 'local';
            claims = {
                v: BOARD_SESSION_VERSION,
                source,
                principal: 'operator',
                gen: credentialGeneration(source, localToken as string),
                scopes: [...CALLER_SCOPE_VALUES],
                iat: now,
                exp: now + BOARD_SESSION_MAX_AGE_SECONDS * 1000,
            };
        }
    }

    if (claims === null) {
        const caller = resolveCallerToken(token, {
            registryPath: callerRegistryPath(env),
            now,
        });
        if (caller !== null && hasCallerScope(caller, 'api') && projectAllowed(caller.projects, input.targetProject)) {
            const record = currentCallerRecord(caller.callerId, { registryPath: callerRegistryPath(env), now });
            if (record !== null) {
                claims = {
                    v: BOARD_SESSION_VERSION,
                    source: 'caller',
                    principal: caller.callerId,
                    gen: credentialGeneration('caller', record.tokenHash),
                    scopes: [...caller.scopes],
                    ...(caller.projects === undefined ? {} : { projects: [...caller.projects] }),
                    iat: now,
                    exp: now + BOARD_SESSION_MAX_AGE_SECONDS * 1000,
                };
            }
        }
    }
    if (claims === null) return null;
    const encoded = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    return { value: `${encoded}.${signPayload(encoded, secret)}`, claims };
}

function ensureLocalTokenIfPossible(env: Record<string, string | undefined>): string | null {
    if (!hasExplicitHome(env)) return null;
    try {
        return ensureLocalToken(env);
    } catch {
        return null;
    }
}

/** Validate a signed session value and return its current principal, or null when invalid. */
export function verifyBoardSession(value: string, input: BoardSessionVerifyInput): CallerPrincipal | null {
    if (value === '') return null;
    const dot = value.indexOf('.');
    if (dot <= 0 || dot !== value.lastIndexOf('.')) return null;
    const encoded = value.slice(0, dot);
    const signature = value.slice(dot + 1);
    if (encoded === '' || signature === '') return null;
    if (!/^[A-Za-z0-9_-]+$/.test(encoded) || !/^[A-Za-z0-9_-]+$/.test(signature)) return null;
    const secret = signingSecret(input.env, input.tokenEnv);
    if (secret === null) return null;
    if (!constantTimeEqual(signature, signPayload(encoded, secret))) return null;

    let parsed: unknown;
    try {
        parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    } catch {
        return null;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const raw = parsed as Record<string, unknown>;
    if (raw.v !== BOARD_SESSION_VERSION) return null;
    if (raw.source !== 'operator' && raw.source !== 'local' && raw.source !== 'caller') return null;
    if (typeof raw.principal !== 'string' || raw.principal === '') return null;
    if (typeof raw.gen !== 'string' || raw.gen === '') return null;
    if (
        !Array.isArray(raw.scopes) ||
        !raw.scopes.every((scope) => (CALLER_SCOPE_VALUES as readonly string[]).includes(scope))
    ) {
        return null;
    }
    if (raw.projects !== undefined) {
        if (
            !Array.isArray(raw.projects) ||
            raw.projects.length === 0 ||
            !raw.projects.every((entry) => typeof entry === 'string' && entry.trim() !== '')
        ) {
            return null;
        }
    }
    if (typeof raw.iat !== 'number' || !Number.isFinite(raw.iat)) return null;
    if (typeof raw.exp !== 'number' || !Number.isFinite(raw.exp)) return null;
    const now = input.now ?? Date.now();
    if (raw.exp <= now) return null;
    if (raw.iat > now + 60_000) return null;
    if (raw.exp - raw.iat <= 0 || raw.exp - raw.iat > BOARD_SESSION_MAX_AGE_SECONDS * 1000) return null;

    const claims = raw as unknown as BoardSessionClaims;
    if (claims.source === 'operator') {
        if (claims.principal !== 'operator') return null;
        const operatorToken = configuredOperatorToken(input.tokenEnv, input.env);
        if (operatorToken === null) return null;
        if (!constantTimeEqual(claims.gen, credentialGeneration('operator', operatorToken))) return null;
        return operatorPrincipal();
    }
    if (claims.source === 'local') {
        if (!input.local) return null;
        if (claims.principal !== 'operator') return null;
        const localToken = readLocalToken(input.env);
        if (localToken === null) return null;
        if (!constantTimeEqual(claims.gen, credentialGeneration('local', localToken))) return null;
        return operatorPrincipal();
    }
    const record = currentCallerRecord(claims.principal, {
        registryPath: callerRegistryPath(input.env),
        now,
    });
    if (record === null) return null;
    if (!record.scopes.includes('api')) return null;
    if (!sameScopes(claims.scopes, record.scopes)) return null;
    if (!sameStringSet(claims.projects, record.projects)) return null;
    if (!constantTimeEqual(claims.gen, credentialGeneration('caller', record.tokenHash))) return null;
    if (!projectAllowed(record.projects, input.targetProject)) return null;
    return {
        callerId: record.callerId,
        scopes: [...record.scopes],
        ...(record.boundMember === undefined ? {} : { boundMember: record.boundMember }),
        ...(record.projects === undefined ? {} : { projects: [...record.projects] }),
    };
}

/** Resolve a session principal from a request Cookie header; absent/invalid both return null. */
export function resolveBoardSessionCookie(
    cookieHeader: string | null | undefined,
    input: BoardSessionVerifyInput,
): CallerPrincipal | null {
    const value = readBoardSessionCookie(cookieHeader);
    if (value === undefined) return null;
    return verifyBoardSession(value, input);
}

function genericSignInFailure(): Response {
    return Response.json(
        { error: { code: 'UNAUTHENTICATED', message: 'sign-in failed' } },
        { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="spur-session"', 'Cache-Control': 'no-store' } },
    );
}

function rateLimitedFailure(): Response {
    return Response.json(
        { error: { code: 'RATE_LIMITED', message: 'sign-in temporarily unavailable' } },
        { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
}

/** Shared endpoint inputs for `POST`/`DELETE /api/session` at the server or gateway ingress. */
export interface BoardSessionEndpointInput {
    request: Request;
    env: Record<string, string | undefined>;
    tokenEnv?: string | null;
    local: boolean;
    targetProject?: string | null;
    /** Trusted ingress client identity for sign-in throttling; null skips local throttling behind a proxy. */
    clientIdentity?: string | null;
    publicHttps?: boolean;
    now?: number;
}

/** `POST /api/session`: exchange an operator/local/api credential for the session cookie. */
export async function handleBoardSessionPost(input: BoardSessionEndpointInput): Promise<Response> {
    if (isCrossSiteCookieWrite(input.request)) {
        return Response.json(
            { error: { code: 'FORBIDDEN', message: 'cross-origin request refused' } },
            { status: 403, headers: { 'Cache-Control': 'no-store' } },
        );
    }
    const client = input.clientIdentity ?? null;
    if (client !== null && isSessionSignInBlocked(client, input.now)) return rateLimitedFailure();

    let token: unknown;
    try {
        const body = (await input.request.json()) as { token?: unknown } | null;
        token = body !== null && typeof body === 'object' ? body.token : undefined;
    } catch {
        token = undefined;
    }
    const issued =
        typeof token === 'string' && token !== ''
            ? issueBoardSession({
                  token,
                  local: input.local,
                  env: input.env,
                  tokenEnv: input.tokenEnv,
                  targetProject: input.targetProject,
                  now: input.now,
              })
            : null;
    if (issued === null) {
        if (client !== null) recordSessionSignInFailure(client, input.now);
        return genericSignInFailure();
    }
    if (client !== null) recordSessionSignInSuccess(client);
    const secure = input.publicHttps === true || isPublicHttpsRequest(input.request);
    return new Response(null, {
        status: 204,
        headers: {
            'Cache-Control': 'no-store',
            'Set-Cookie': serializeBoardSessionCookie(issued.value, { secure }),
        },
    });
}

/** `DELETE /api/session`: clear the browser's session cookie (no credential required). */
export function handleBoardSessionDelete(input: BoardSessionEndpointInput): Response {
    if (isCrossSiteCookieWrite(input.request)) {
        return Response.json(
            { error: { code: 'FORBIDDEN', message: 'cross-origin request refused' } },
            { status: 403, headers: { 'Cache-Control': 'no-store' } },
        );
    }
    const secure = input.publicHttps === true || isPublicHttpsRequest(input.request);
    return new Response(null, {
        status: 204,
        headers: {
            'Cache-Control': 'no-store',
            'Set-Cookie': serializeBoardSessionClearCookie({ secure }),
        },
    });
}

/** Default env map for shared callers (tests inject explicit maps instead). */
export function boardSessionEnv(): Record<string, string | undefined> {
    return getEnvVars();
}
