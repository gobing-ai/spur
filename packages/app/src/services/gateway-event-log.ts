import { homedir } from 'node:os';
import { getEnvVar } from '@gobing-ai/spur-config';
import type { FileSystem } from '@gobing-ai/ts-runtime';
import { echoError } from '@gobing-ai/ts-utils';
import type { GatewayEvent, GatewayEventKind } from './project-gateway';

/** Default cap before rotation: 5 MiB (task 1384 R2). */
export const GATEWAY_EVENT_LOG_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Where the gateway and the stdio bridge write (task 1384): next to the launchd logs on darwin, under
 * the config dir elsewhere — a foreground gateway has no launchd log directory of its own.
 * `SPUR_GATEWAY_EVENT_LOG` overrides it, so tests never write failures into the operator's real log.
 */
export function gatewayEventLogPath(home: string = homedir()): string {
    const override = getEnvVar('SPUR_GATEWAY_EVENT_LOG');
    if (override !== undefined && override !== '') return override;
    return process.platform === 'darwin'
        ? `${home}/Library/Logs/spur/gateway.events.jsonl`
        : `${home}/.config/spur/logs/gateway.events.jsonl`;
}

// ponytail: single rotation file; add retention if one file is too short

/**
 * Append-only JSONL sink for gateway events (feature K42, task 1384).
 *
 * The gateway handler stays IO-free (ADR-151): `apps/cli/src/commands/self/serve.ts` composes this sink
 * as `GatewayDeps.onEvent` — `~/Library/Logs/spur/gateway.events.jsonl` on darwin, next to the
 * launchd logs, and `~/.config/spur/logs/gateway.events.jsonl` elsewhere. Before each write the
 * active file is statted; when the next line would cross `maxBytes`, the active file rotates to
 * `<path>.1`, overwriting any earlier `.1`. A sink failure never fails the gateway request: it is
 * reported once on stderr, then further events are dropped.
 */
export function createJsonlEventSink(opts: {
    path: string;
    maxBytes?: number;
    fs: Pick<FileSystem, 'stat' | 'appendFile' | 'rename' | 'ensureDir'>;
}): (event: GatewayEvent) => Promise<void> {
    const maxBytes = opts.maxBytes ?? GATEWAY_EVENT_LOG_MAX_BYTES;
    const dir = opts.path.slice(0, opts.path.lastIndexOf('/'));
    const encoder = new TextEncoder();
    let dirReady = false;
    let warned = false;
    // Serialize the stat→rotate→append chains: concurrent events must not all stat a size the
    // previous append has not landed yet (that would starve rotation).
    let tail: Promise<void> = Promise.resolve();
    return (event) => {
        tail = tail.then(async () => {
            try {
                const line = `${JSON.stringify(event)}\n`;
                const stat = await opts.fs.stat(opts.path);
                if (stat !== null && stat.size + encoder.encode(line).length > maxBytes) {
                    await opts.fs.rename(opts.path, `${opts.path}.1`);
                }
                if (!dirReady) {
                    await opts.fs.ensureDir(dir);
                    dirReady = true;
                }
                await opts.fs.appendFile(opts.path, line);
            } catch (err) {
                if (warned) return;
                warned = true;
                const message = err instanceof Error ? err.message : String(err);
                echoError(
                    `[spur gateway] event log write failed (${opts.path}); dropping further event-log writes: ${message}`,
                );
            }
        });
        // A short-lived writer (the stdio bridge) awaits this; the gateway ignores it.
        return tail;
    };
}

/** MCP failures no project ledger can hold: counted per source, tool and reason for this machine. */
export interface UnattributedMcpFailure {
    source: 'gateway' | 'bridge';
    tool: string | null;
    reason: string;
    total: number;
    lastAt: string;
}

const UNATTRIBUTED_KINDS: ReadonlySet<GatewayEventKind> = new Set([
    'mcp.call.failed',
    'mcp.request.rejected',
    'mcp.bridge.failed',
]);

/**
 * Aggregate the failures in `[since, until)` that never resolved to one project. A `mcp.call.failed`
 * row with a prefix belongs to that project's ledger and is skipped, except a namespace collision,
 * which by definition has no single owner. A missing log means no failures; a torn line is skipped.
 */
export async function readUnattributedMcpFailures(opts: {
    path?: string;
    since?: string;
    until: string;
    fs: Pick<FileSystem, 'exists' | 'readFile'>;
}): Promise<UnattributedMcpFailure[]> {
    const path = opts.path ?? gatewayEventLogPath();
    const sinceMs = opts.since === undefined ? Number.NEGATIVE_INFINITY : Date.parse(opts.since);
    const untilMs = Date.parse(opts.until);
    const groups = new Map<string, UnattributedMcpFailure>();
    for (const file of [`${path}.1`, path]) {
        if (!(await opts.fs.exists(file))) continue;
        for (const line of (await opts.fs.readFile(file)).split('\n')) {
            if (!line.includes('"mcp.')) continue;
            let event: GatewayEvent;
            try {
                event = JSON.parse(line) as GatewayEvent;
            } catch {
                continue;
            }
            const at = Date.parse(event.ts);
            if (!UNATTRIBUTED_KINDS.has(event.kind) || !(at >= sinceMs && at < untilMs)) continue;
            const reason = event.reason ?? 'unknown';
            if (event.prefix !== undefined && reason !== 'namespace-collision') continue;
            const source = event.kind === 'mcp.bridge.failed' ? 'bridge' : 'gateway';
            const tool = event.name ?? null;
            const key = JSON.stringify([source, tool, reason]);
            const group = groups.get(key);
            if (group === undefined) groups.set(key, { source, tool, reason, total: 1, lastAt: event.ts });
            else {
                group.total += 1;
                if (event.ts > group.lastAt) group.lastAt = event.ts;
            }
        }
    }
    return [...groups.values()].sort((a, b) => b.total - a.total || a.reason.localeCompare(b.reason));
}
