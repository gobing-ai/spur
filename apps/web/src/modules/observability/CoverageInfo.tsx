import type { ObservabilityRetention } from '@gobing-ai/spur-contracts';
import { type ReactNode, useEffect, useState } from 'react';
import { PinnableTooltip } from '../../components/ui/PinnableTooltip';
import { formatLocalTime } from '../../lib/format';
import { fetchWithTimeout, resolveApiUrl } from '../../lib/rpc-client';
import { timeRangeSince } from './ObservabilityFilters';
import type { ObservabilityTimeRange } from './tabs';

type TrimmedSource = ObservabilityRetention['trimmed'][number];

/** Trimmed sources whose oldest kept row is newer than the range start, i.e. the view is missing rows. */
export function partialSources(trimmed: readonly TrimmedSource[], since: string | undefined): TrimmedSource[] {
    return trimmed.filter((entry) => since === undefined || Date.parse(since) < Date.parse(entry.oldestAt));
}

/** Row-limited sources of one kind (or just `name`) that lost rows inside the range; `null` until known or when the check failed. */
export function usePartialSources(
    source: TrimmedSource['source'],
    timeRange: ObservabilityTimeRange,
    name?: string,
): TrimmedSource[] | null {
    const [partial, setPartial] = useState<TrimmedSource[] | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        setPartial(null);
        const url = `${resolveApiUrl()}/observability/retention`;
        fetchWithTimeout(new Request(url, { signal: controller.signal }), 10_000)
            .then(async (res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const { trimmed } = (await res.json()) as ObservabilityRetention;
                if (controller.signal.aborted) return;
                setPartial(
                    partialSources(
                        trimmed.filter(
                            (entry) => entry.source === source && (name === undefined || entry.name === name),
                        ),
                        timeRangeSince(timeRange),
                    ),
                );
            })
            .catch(() => {
                // Unknown is shown as such in the tooltip; it must not break the tab.
            });
        return () => controller.abort();
    }, [source, timeRange, name]);
    return partial;
}

/** "Recorded since" line shared by the aggregate tabs. */
export function RecordedSince({ since }: { since: string | null }) {
    return <p>{since === null ? 'Nothing recorded yet.' : `Recorded since ${formatLocalTime(since)}.`}</p>;
}

/** Which kept rows start inside the range, or that the check could not be made. */
export function PartialSourceLines({ partial }: { partial: TrimmedSource[] | null }) {
    if (partial === null) return <p>Row-limit status is unknown right now.</p>;
    return partial.map((entry) => (
        <p key={entry.name}>
            <span className="font-mono">{entry.name}</span>: older rows removed, kept since{' '}
            {formatLocalTime(entry.oldestAt)}
        </p>
    ));
}

/**
 * The one data-coverage control for every Observability tab (1681 R9): a quiet icon whose tooltip says
 * what the numbers cover. It turns amber, with a visible label, only when rows inside the range are gone.
 */
export default function CoverageInfo({
    tab,
    partial = false,
    children,
}: {
    tab: string;
    partial?: boolean;
    children: ReactNode;
}) {
    return (
        <PinnableTooltip
            trigger={
                <>
                    <span aria-hidden="true">ⓘ</span>
                    {partial ? <span className="text-xs font-medium">Partial data</span> : null}
                </>
            }
            triggerLabel={partial ? 'Partial data: coverage details' : 'Data coverage details'}
            title="Data coverage"
            minWidth={320}
            testId={`observability-${tab}-coverage-panel`}
            triggerTestId={`observability-${tab}-coverage-info`}
            triggerClassName={`inline-flex items-center gap-1 rounded px-1 text-sm leading-none cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary ${
                partial ? 'text-warning' : 'text-base-content/60 hover:text-base-content'
            }`}
        >
            <div className="flex flex-col gap-1 font-sans font-normal normal-case tracking-normal">{children}</div>
        </PinnableTooltip>
    );
}
