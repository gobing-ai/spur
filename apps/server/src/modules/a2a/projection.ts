/**
 * A2A HTTP+JSON binding helpers (feature G9 task 1336; app-owned vocabulary since G81 1510).
 *
 * The HTTP+JSON binding of A2A v1.0 (specification/a2a.proto `google.api.http` annotations) uses
 * lowerCamelCase JSON with proto3 enum names. What lives here is what is genuinely HTTP: the error
 * envelope, the text-part reader, and the card-origin header interpretation. The task vocabulary and
 * the card body live in `@gobing-ai/spur-app` (`a2a-task-mapping.ts`, `a2a-task-service.ts`), so a
 * local caller and a remote one share one contract instead of two projections of it.
 */

export {
    A2A_PROTOCOL_BINDING,
    A2A_PROTOCOL_VERSION,
    A2A_TASK_STATES,
    A2A_WRITE_FENCING_EXTENSION,
    type A2AMessage,
    type A2APart,
    type A2ATask,
    type A2ATaskState,
} from '@gobing-ai/spur-app';

/**
 * The origin a card advertises (1395 R4).
 *
 * Behind the gateway the incoming `host` is the upstream loopback authority, so the card must build
 * its interface URL from the forwarded identity instead — otherwise it advertises an ephemeral serve
 * port that dies on the next restart. The upstream binds loopback only, so these headers can come
 * from a local process, and they affect the advertised URL alone: never authentication.
 */
export function cardOrigin(
    forwarded: { host?: string | null; prefix?: string | null; proto?: string | null },
    fallback: string,
): string {
    const host = forwarded.host?.trim() ?? '';
    const prefix = forwarded.prefix?.trim() ?? '';
    if (host === '' || prefix === '') return fallback;
    const proto = forwarded.proto?.split(',')[0]?.trim().toLowerCase() === 'https' ? 'https' : 'http';
    return `${proto}://${host}${prefix.replace(/\/+$/, '')}`;
}

/** The A2A error envelope (proto3 JSON `google.rpc.Status` with `ErrorInfo` details). */
export function a2aError(
    code: number,
    status: string,
    message: string,
    detail?: { reason: string; metadata?: Record<string, string> },
): { error: Record<string, unknown> } {
    return {
        error: {
            code,
            status,
            message,
            ...(detail === undefined
                ? {}
                : {
                      details: [
                          {
                              '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                              domain: 'a2a-protocol.org',
                              reason: detail.reason,
                              ...(detail.metadata === undefined ? {} : { metadata: detail.metadata }),
                          },
                      ],
                  }),
        },
    };
}

/** Join the text parts of a caller message; non-text parts are ignored by this reader. */
export function textParts(parts: unknown): string {
    if (!Array.isArray(parts)) return '';
    return parts
        .flatMap((part) =>
            typeof part === 'object' && part !== null && typeof (part as { text?: unknown }).text === 'string'
                ? [(part as { text: string }).text]
                : [],
        )
        .join('\n')
        .trim();
}

/**
 * The typed data part carrying one media type, or null (1580 R4).
 *
 * A2A v1 carries typed parts beside text; the binding reader stays here so the route asks for a
 * media type instead of reaching into the parts array itself.
 */
export function dataPart(parts: unknown, mediaType: string): Record<string, unknown> | null {
    if (!Array.isArray(parts)) return null;
    for (const part of parts) {
        if (typeof part !== 'object' || part === null) continue;
        const candidate = part as { data?: unknown; mediaType?: unknown };
        if (candidate.mediaType !== mediaType) continue;
        if (typeof candidate.data !== 'object' || candidate.data === null || Array.isArray(candidate.data)) continue;
        return candidate.data as Record<string, unknown>;
    }
    return null;
}
