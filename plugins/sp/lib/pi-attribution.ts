import { writeSync } from 'node:fs';

interface PiHost {
    on(
        name: 'provider_stream_event',
        listener: (event: { api: string; provider: string; data: unknown }) => void,
    ): void;
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Capture the final OpenCode usage chunk before Pi replaces it with local price calculations. */
export default function observe(pi: PiHost, emit: (fd: number, line: string) => void = writeSync): void {
    pi.on('provider_stream_event', ({ api, provider, data }) => {
        if (api !== 'openai-completions' || provider !== 'opencode' || !record(data)) return;
        const { id, model, usage } = data;
        if (
            typeof id !== 'string' ||
            !id.trim() ||
            id.length > 256 ||
            typeof model !== 'string' ||
            !/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,159}$/.test(model)
        )
            return;
        if (
            !record(usage) ||
            !record(usage.opencode) ||
            (usage.opencode.estimated !== undefined && usage.opencode.estimated !== false)
        )
            return;
        const costUsd = usage.cost;
        if (typeof costUsd !== 'number' || !Number.isFinite(costUsd) || costUsd < 0) return;
        // Pi redirects extension console output to stderr in JSON mode.
        emit(1, `${JSON.stringify({ type: 'spur_provider_usage', provider, id, model, costUsd })}\n`);
    });
}
