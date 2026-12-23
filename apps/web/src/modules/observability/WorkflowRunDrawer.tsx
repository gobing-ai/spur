import { useEffect, useState } from 'react';
import { Badge, Button, DetailDrawer } from '@/ui';
import { statusBadgeVariant } from '../../lib/format';
import { LOADING_RUN_DETAIL, loadRunDetail, RunDetailBody, type RunDetailState, type TraceRunEntry } from './TraceTab';
import type { ObservabilityNavIntent } from './tabs';

/** Right-docked detail of one workflow run: the Trace tab's run detail, opened in place. */
export default function WorkflowRunDrawer({
    run,
    onClose,
    onNavigate,
}: {
    run: TraceRunEntry;
    onClose: () => void;
    onNavigate?: (intent: ObservabilityNavIntent) => void;
}) {
    const [detail, setDetail] = useState<RunDetailState>(LOADING_RUN_DETAIL);

    useEffect(() => {
        const controller = new AbortController();
        setDetail(LOADING_RUN_DETAIL);
        void loadRunDetail(run.id, controller.signal).then((state) => {
            if (!controller.signal.aborted) setDetail(state);
        });
        return () => controller.abort();
    }, [run.id]);

    return (
        <DetailDrawer
            ariaLabel={`Workflow run details for ${run.id}`}
            testId="workflow-run-drawer"
            closeTestId="close-workflow-run-drawer"
            onClose={onClose}
            headerLeft={
                <>
                    <Badge variant={statusBadgeVariant(run.status)} size="sm">
                        {run.status}
                    </Badge>
                    <span className="font-mono text-sm font-semibold text-base-content truncate max-w-xs">
                        {run.id}
                    </span>
                </>
            }
            headerActions={
                onNavigate && (
                    <Button
                        variant="outline"
                        size="xs"
                        data-testid="workflow-run-drawer-open-trace"
                        onClick={() => onNavigate({ tab: 'trace', runId: run.id })}
                    >
                        Open in Trace
                    </Button>
                )
            }
        >
            <RunDetailBody run={run} detail={detail} wbs={null} taskStatus={null} onNavigate={onNavigate} />
        </DetailDrawer>
    );
}
