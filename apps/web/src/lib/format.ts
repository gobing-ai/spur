/** Shared date, duration, and status badge formatters across Board modules. */

/** Format a timestamp as local ISO "YYYY-MM-DD HH:mm:ss"; falls back to raw input when unparseable. */
export function formatLocalTime(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const pad = (n: number) => String(n).padStart(2, '0');
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Format milliseconds into a compact human-readable duration string.
 * Returns null for non-numeric / non-finite values so callers can drop the pair.
 */
export function formatDuration(ms: unknown): string | null {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
}

/** Map lifecycle/run/job status labels onto the shared semantic badge variant palette. */
export function statusBadgeVariant(status: string): 'neutral' | 'info' | 'success' | 'warning' | 'error' {
    const s = status.toLowerCase();
    if (s === 'completed' || s === 'done' || s === 'succeeded' || s === 'passed') return 'success';
    if (s === 'failed' || s === 'error' || s === 'cancelled') return 'error';
    if (s === 'running' || s === 'active' || s === 'processing') return 'info';
    if (s === 'paused' || s === 'pending' || s === 'waiting' || s === 'interrupted') return 'warning';
    return 'neutral';
}
