import { getEnvVars } from '@gobing-ai/spur-config';
import { NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { loopbackFetch } from './loopback-client';

/**
 * Hub client profile + read-only doctor probe (task 1656 R6).
 *
 * A versioned profile names the hub MCP endpoint, the project, the A2A contact cards and exactly
 * one credential source (environment variable name or a Bazel-protocol credential helper argv).
 * The probe is opt-in and strictly read-only: one unauthenticated health GET to learn reachability
 * and host policy, then one `sp_hub_status` tools/call to learn the caller's own scopes/binding.
 * It never sends work, claims, completes or mutates anything, and it never echoes a token or hash.
 */

export interface HubA2aContact {
    member: string;
    cardUrl: string;
}

/** The versioned hub client profile document (schemaVersion 1). */
export interface HubClientProfile {
    schemaVersion: 1;
    hubMcpUrl: string;
    project: string;
    a2aContacts?: HubA2aContact[];
    credentialEnv?: string;
    credentialHelper?: string[];
}

/** Distinct diagnosis statuses; never a remediation action. */
export type HubProbeStatus = 'healthy' | 'unreachable' | 'host-rejected' | 'unauthenticated' | 'insufficient-scopes';

/** Result of one read-only hub profile probe: a status plus the caller's own scopes/binding. */
export interface HubProbeResult {
    status: HubProbeStatus;
    /** The caller id the hub reported for this principal, when it answered. */
    callerId?: string;
    /** The principal's own scopes as reported by sp_hub_status (never a token or hash). */
    scopes?: string[];
    boundMember?: { project: string; member: string };
    /** The read-only requests the probe made (method + pathname only). */
    requests: Array<{ method: string; target: string }>;
    detail: string;
}

/** Injectable seams for {@link probeHubProfile} (env, fetch, credential helper, timeout). */
export interface HubProbeDeps {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
    /** Override the credential helper execution (tests). */
    runHelper?: (argv: readonly string[]) => Promise<string>;
    timeoutMs?: number;
}

const PROTOCOL_VERSION = '2026-07-28';
const DEFAULT_TIMEOUT_MS = 4_000;

/** Parse and validate a hub profile file's JSON text; throws with the offending field. */
export function parseHubProfile(text: string): HubClientProfile {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        throw new Error('hub profile is not valid JSON');
    }
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('hub profile must be a JSON object');
    }
    const doc = raw as Record<string, unknown>;
    if (doc.schemaVersion !== 1) {
        throw new Error(`hub profile schemaVersion ${JSON.stringify(doc.schemaVersion)} is unsupported (expected 1)`);
    }
    if (typeof doc.hubMcpUrl !== 'string' || !/^https?:\/\//.test(doc.hubMcpUrl)) {
        throw new Error('hub profile hubMcpUrl must be an http(s) URL');
    }
    if (typeof doc.project !== 'string' || doc.project.trim() === '') {
        throw new Error('hub profile project is required');
    }
    const hasEnv = typeof doc.credentialEnv === 'string' && doc.credentialEnv !== '';
    const helper = Array.isArray(doc.credentialHelper)
        ? doc.credentialHelper.filter((item): item is string => typeof item === 'string' && item !== '')
        : [];
    if (hasEnv === helper.length > 0) {
        throw new Error('hub profile requires exactly one of credentialEnv or credentialHelper');
    }
    const contacts = Array.isArray(doc.a2aContacts)
        ? doc.a2aContacts.flatMap((item): HubA2aContact[] => {
              if (item === null || typeof item !== 'object') return [];
              const entry = item as Record<string, unknown>;
              return typeof entry.member === 'string' && typeof entry.cardUrl === 'string'
                  ? [{ member: entry.member, cardUrl: entry.cardUrl }]
                  : [];
          })
        : [];
    return {
        schemaVersion: 1,
        hubMcpUrl: doc.hubMcpUrl,
        project: doc.project,
        ...(contacts.length > 0 ? { a2aContacts: contacts } : {}),
        ...(hasEnv ? { credentialEnv: doc.credentialEnv as string } : {}),
        ...(helper.length > 0 ? { credentialHelper: helper } : {}),
    };
}

/**
 * Run a Bazel-protocol credential helper (`<argv> get`, URI JSON on stdin, JSON headers response on
 * stdout) through the sandboxed ts-runtime streaming executor with a bounded runtime.
 */
function runCredentialHelper(argv: readonly string[], uri: string, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
        const [command, ...args] = argv;
        if (command === undefined) {
            reject(new Error('credentialHelper must declare at least one argv element'));
            return;
        }
        const executor = new NodeProcessExecutor();
        const proc = executor.runStreaming({ command, args: [...args, 'get'], label: 'spur-hub-credential-helper' });
        const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
        const stdoutPromise = new Response(proc.stdout).text();
        const stderrPromise = new Response(proc.stderr).text();
        proc.writeStdin(`${JSON.stringify({ uri })}\n`);
        proc.endStdin();
        void Promise.all([stdoutPromise, stderrPromise, proc.exited]).then(([stdout, stderr, code]) => {
            clearTimeout(timer);
            if (code !== 0) {
                reject(new Error(`credential helper exited ${code === null ? 'without a status' : code}`));
                return;
            }
            let headers: Record<string, unknown> = {};
            try {
                const parsed = JSON.parse(stdout) as { headers?: Record<string, unknown> };
                headers = parsed.headers ?? {};
            } catch {
                reject(new Error(`credential helper answered no JSON response (${stderr.trim().slice(0, 120)})`));
                return;
            }
            const authorization = headers.Authorization;
            const values = Array.isArray(authorization)
                ? authorization
                : typeof authorization === 'string'
                  ? [authorization]
                  : [];
            const header = values.find((item): item is string => typeof item === 'string' && /^bearer\s+/i.test(item));
            const bearer = header?.replace(/^bearer\s+/i, '').trim();
            if (bearer === undefined || bearer === '') {
                reject(new Error('credential helper did not answer an Authorization: Bearer header'));
                return;
            }
            resolve(bearer);
        });
    });
}

async function resolveCredential(
    profile: HubClientProfile,
    env: Record<string, string | undefined>,
    deps: HubProbeDeps,
    timeoutMs: number,
): Promise<string | null> {
    if (profile.credentialEnv !== undefined) {
        const value = env[profile.credentialEnv];
        return typeof value === 'string' && value !== '' ? value : null;
    }
    const helper = profile.credentialHelper;
    if (helper === undefined) return null;
    try {
        if (deps.runHelper !== undefined) return await deps.runHelper(helper);
        return await runCredentialHelper(helper, profile.hubMcpUrl, timeoutMs);
    } catch {
        return null;
    }
}

function boundedFetch(fetchImpl: typeof fetch, timeoutMs: number): typeof fetch {
    return ((input: string | URL | Request, init?: RequestInit) =>
        fetchImpl(input, { ...init, signal: AbortSignal.timeout(timeoutMs) })) as typeof fetch;
}

/**
 * Probe a hub profile (text or parsed): health reachability first, then one read-only
 * `sp_hub_status` call. Statuses are distinct; nothing is mutated and no secret is echoed.
 */
export async function probeHubProfile(
    profileTextOrObject: string | HubClientProfile,
    deps: HubProbeDeps = {},
): Promise<HubProbeResult> {
    const profile =
        typeof profileTextOrObject === 'string' ? parseHubProfile(profileTextOrObject) : profileTextOrObject;
    const env = deps.env ?? getEnvVars();
    const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const fetchImpl = boundedFetch(loopbackFetch(deps.fetchImpl ?? fetch, { env }), timeoutMs);
    const requests: Array<{ method: string; target: string }> = [];
    const hubUrl = new URL(profile.hubMcpUrl);
    const healthUrl = `${hubUrl.origin}/api/health`;

    // 1. Unauthenticated reachability + host-policy probe (read-only GET).
    requests.push({ method: 'GET', target: '/api/health' });
    try {
        const health = await fetchImpl(healthUrl, { method: 'GET', redirect: 'manual' });
        if (health.status === 421 || health.status === 400 || health.status === 403) {
            return {
                status: 'host-rejected',
                requests,
                detail: `hub refused the probe host (HTTP ${health.status}) — configure server.gateway.allowedHosts or bind a reachable host`,
            };
        }
    } catch {
        return { status: 'unreachable', requests, detail: `hub at ${hubUrl.host} is unreachable` };
    }

    // 2. Authenticated, read-only scope/binding probe (never a send/claim/complete).
    const credential = await resolveCredential(profile, env, deps, timeoutMs);
    if (credential === null) {
        return {
            status: 'unauthenticated',
            requests,
            detail:
                profile.credentialEnv !== undefined
                    ? `credential variable ${profile.credentialEnv} is unset or empty`
                    : 'credential helper did not produce a bearer credential',
        };
    }
    requests.push({ method: 'POST', target: '/mcp' });
    let response: Response;
    try {
        response = await fetchImpl(profile.hubMcpUrl, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                accept: 'application/json',
                'mcp-protocol-version': PROTOCOL_VERSION,
                'mcp-method': 'tools/call',
                'mcp-name': 'sp_hub_status',
                authorization: `Bearer ${credential}`,
            },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 'sp_hub_status',
                method: 'tools/call',
                params: { name: 'sp_hub_status', arguments: {} },
            }),
        });
    } catch {
        return { status: 'unreachable', requests, detail: 'hub MCP endpoint did not answer the status probe' };
    }
    if (response.status === 421 || response.status === 400) {
        return { status: 'host-rejected', requests, detail: 'hub rejected the status probe host/origin' };
    }
    if (response.status === 401) {
        return { status: 'unauthenticated', requests, detail: 'hub refused the credential (unauthenticated)' };
    }
    if (response.status === 403) {
        return {
            status: 'insufficient-scopes',
            requests,
            detail: 'hub refused sp_hub_status for this credential (insufficient scope)',
        };
    }
    const body = (await response.json().catch(() => null)) as {
        result?: Record<string, unknown>;
        error?: { code?: unknown; message?: unknown };
    } | null;
    if (body === null) {
        return { status: 'unreachable', requests, detail: `hub answered HTTP ${response.status} without a JSON body` };
    }
    if (body.error !== undefined) {
        const message = typeof body.error.message === 'string' ? body.error.message : 'status probe refused';
        if (/scope/i.test(message)) {
            return { status: 'insufficient-scopes', requests, detail: message };
        }
        if (body.error.code === 'UNAUTHENTICATED' || response.status === 401) {
            return { status: 'unauthenticated', requests, detail: message };
        }
        if (response.status === 403) return { status: 'insufficient-scopes', requests, detail: message };
        return { status: 'unreachable', requests, detail: message };
    }
    // A hub older than task 1682 answers with the bare status object.
    const result = (body.result?.structuredContent ?? body.result ?? {}) as Record<string, unknown>;
    const scopes = Array.isArray(result.scopes)
        ? result.scopes.filter((item): item is string => typeof item === 'string')
        : [];
    const bound = result.boundMember as { project?: unknown; member?: unknown } | undefined;
    return {
        status: 'healthy',
        ...(typeof result.callerId === 'string' ? { callerId: result.callerId } : {}),
        scopes,
        ...(bound !== undefined && typeof bound.project === 'string' && typeof bound.member === 'string'
            ? { boundMember: { project: bound.project, member: bound.member } }
            : {}),
        requests,
        detail: 'hub reachable, credential authenticated, status tool answered',
    };
}
