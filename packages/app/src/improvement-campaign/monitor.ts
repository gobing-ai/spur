import { basename } from 'node:path';
import {
    type DbAdapter,
    EvolutionProposalDao,
    EvolutionTrialDao,
    ImprovementCampaignDao,
    type ImprovementCampaignExperimentRow,
    RunDao,
    type RunTraceRow,
} from '@gobing-ai/spur-domain';

/**
 * Campaign monitoring and guarded claim settlement (I67 R1/R2/R3, task 1541; design §6).
 *
 * Monitoring READS the owners: the native `runs` row, the I66 trial ledger and the proposal's own
 * status. It never adopts source, never writes SIM, never opens a PR, never settles a canary and
 * never answers a child's gate — an experiment's `done` state alone proves neither improvement nor
 * adoption, and the projection says which of those it can and cannot see.
 *
 * Claim settlement is the only write, and it is deliberately conservative: a claim is released only
 * when the child is terminally observed AND the decision evidence is unambiguous. A successful
 * candidate awaiting adoption, or any missing/conflicting evidence, KEEPS the claim — an unresolved
 * child keeps its proposal owned, which is exactly what blocks a replacement experiment.
 */

/** What the evidence says about one admission. */
export type CampaignOutcome =
    | 'running'
    | 'paused'
    | 'cleanup-pending'
    | 'awaiting-decision'
    | 'adopted'
    | 'rejected'
    | 'no-improvement'
    | 'inconclusive'
    | 'blocked';

/** One monitored admission, as reported. */
export interface CampaignMonitorRow {
    admissionId: string;
    childRunId: string;
    proposalId: string;
    nativeStatus: string | null;
    outcome: CampaignOutcome;
    /** `retain` keeps the proposal claim; `close` released it in this pass. */
    action: 'retain' | 'close';
    detail: string;
    evidence: {
        trialOutcome: string | null;
        proposalStatus: string | null;
        cancelRequested: boolean;
    };
}

/** The whole projection for one activation. */
export interface CampaignMonitorReport {
    operation: 'monitor';
    activationId: string;
    /** Lifetime status AFTER this pass (a settled `stopping` lifetime reports `closed`). */
    status: string;
    rows: CampaignMonitorRow[];
    /** Monitoring never spends model/evaluator budget, whatever the activation status. */
    spending: false;
    /**
     * Non-spending monitoring is available after exhaustion/expiry — reconciling existing ownership
     * is always allowed; only new admission is not.
     */
    admitAllowed: boolean;
}

/** Monitor dependencies. */
export interface ImprovementCampaignMonitorOptions {
    getDb: () => Promise<DbAdapter>;
    now?: () => number;
}

/** Trial outcomes that record a decision, and the campaign verdict each maps to. */
const DECISION_OUTCOMES: Record<string, CampaignOutcome> = {
    promoted: 'adopted',
    'pr-opened': 'adopted',
    rejected: 'rejected',
    reverted: 'rejected',
};

/** Proposal statuses that already record a decision by themselves. */
const DECIDED_PROPOSAL_STATUSES: Record<string, CampaignOutcome> = {
    promoted: 'adopted',
    'pr-opened': 'adopted',
    rejected: 'rejected',
    reverted: 'rejected',
};

/** Read-only projection plus guarded claim settlement over an activation's owned admissions. */
export class ImprovementCampaignMonitor {
    private readonly now: () => number;

    constructor(private readonly options: ImprovementCampaignMonitorOptions) {
        this.now = options.now ?? (() => Date.now());
    }

    /**
     * Project every non-closed admission of one activation and settle the unambiguous ones.
     *
     * `admitAllowed` reports whether this activation could still admit; it is informational — the
     * dispatcher owns the admission decision and the domain bracket owns the arbitration.
     */
    async project(input: { activationId: string }): Promise<CampaignMonitorReport> {
        const db = await this.options.getDb();
        const campaignDao = new ImprovementCampaignDao(db);
        const campaign = await campaignDao.findActivation(input.activationId);
        if (campaign === undefined)
            return {
                operation: 'monitor',
                activationId: input.activationId,
                status: 'unknown',
                rows: [],
                spending: false,
                admitAllowed: false,
            };
        const now = this.now();
        const rows: CampaignMonitorRow[] = [];
        for (const experiment of await campaignDao.listOpenExperiments(input.activationId)) {
            const row = await this.projectOne(db, campaignDao, experiment);
            rows.push(row);
        }
        // "Close only when ownership is settled" (design §4): a stopped lifetime whose last claim
        // just settled closes here, which is what frees the campaignKey for a future activation. A
        // retained claim keeps the lifetime open, so `stopping` is never a dead end and never a
        // silent reopen.
        const status = await this.closeSettledStop(campaignDao, input.activationId, campaign, rows, now);
        return {
            operation: 'monitor',
            activationId: input.activationId,
            status,
            rows,
            spending: false,
            admitAllowed: status === 'active' && campaign.expires_at > now,
        };
    }

    /** Close a `stopping` lifetime whose every owned claim is settled; otherwise report status as-is. */
    private async closeSettledStop(
        campaignDao: ImprovementCampaignDao,
        activationId: string,
        campaign: { status: string; revision: number },
        rows: readonly CampaignMonitorRow[],
        now: number,
    ): Promise<string> {
        if (campaign.status !== 'stopping') return campaign.status;
        if (rows.some((row) => row.action === 'retain')) return campaign.status;
        const closed = await campaignDao.transitionStatus({
            id: activationId,
            expectedRevision: campaign.revision,
            status: 'closed',
            now,
        });
        return closed ? 'closed' : campaign.status;
    }

    private async projectOne(
        db: DbAdapter,
        campaignDao: ImprovementCampaignDao,
        experiment: ImprovementCampaignExperimentRow,
    ): Promise<CampaignMonitorRow> {
        const child = await new RunDao(db).traceRowById(experiment.child_run_id);
        const trials = await new EvolutionTrialDao(db).listForProposal(experiment.proposal_id);
        const proposal = await new EvolutionProposalDao(db).findById(experiment.proposal_id);
        const reconciliation = parseReconciliation(experiment.reconciliation_json);
        const evidence = {
            trialOutcome: trials[0]?.outcome ?? null,
            proposalStatus: proposal?.status ?? null,
            cancelRequested: reconciliation.cancelRequested === true,
        };
        const base = {
            admissionId: experiment.id,
            childRunId: experiment.child_run_id,
            proposalId: experiment.proposal_id,
            evidence,
        };
        const decide = (outcome: CampaignOutcome, action: 'retain' | 'close', detail: string): CampaignMonitorRow => ({
            ...base,
            nativeStatus: child?.status ?? null,
            outcome,
            action,
            detail,
        });
        const settle = async (row: CampaignMonitorRow): Promise<CampaignMonitorRow> => {
            if (row.action !== 'close') return row;
            await campaignDao.setExperimentState({
                id: experiment.id,
                state: 'closed',
                reconciliationJson: JSON.stringify({
                    outcome: row.outcome,
                    nativeStatus: row.nativeStatus,
                    settledAt: this.now(),
                }),
                now: this.now(),
            });
            return row;
        };

        if (child === undefined) {
            return decide(
                'cleanup-pending',
                'retain',
                'reserved child id has no native run; the claim is retained so only that id can launch',
            );
        }

        const identity = childIdentity(child);
        if (identity !== null) {
            return decide('blocked', 'retain', identity);
        }

        if (child.status === 'paused') {
            return decide('paused', 'retain', 'native child is paused; a tick never answers its gate');
        }
        // A requested cancellation is never reported as "just running": the observed state and the
        // requested action stay separate until the native owner reports terminal state (design §5/§6).
        const terminal = child.status === 'done' || child.status === 'failed' || child.status === 'cancelled';
        if (evidence.cancelRequested) {
            if (!terminal) {
                return decide(
                    'cleanup-pending',
                    'retain',
                    `cancellation was requested but the native child reports ${child.status}; cleanup is not reconciled`,
                );
            }
            // An explicit stop settles a genuinely terminal child WITHOUT inventing an outcome
            // (design §6). Process cleanup is reported, not assumed: the native owner owns it.
            return settle(
                decide(
                    'cleanup-pending',
                    'close',
                    `stop released the terminal child (${child.status}); no outcome was invented and process cleanup is the native owner's report`,
                ),
            );
        }
        if (child.status === 'pending' || child.status === 'running') {
            return decide('running', 'retain', `native child ${child.status}`);
        }

        const trialDecision = evidence.trialOutcome === null ? undefined : DECISION_OUTCOMES[evidence.trialOutcome];
        if (trialDecision === 'adopted') {
            return settle(
                decide(
                    'adopted',
                    'close',
                    `I66 trial ${evidence.trialOutcome} records adoption decision; the campaign applied nothing itself`,
                ),
            );
        }
        if (trialDecision === 'rejected') {
            return settle(
                decide('rejected', 'close', `I66 trial ${evidence.trialOutcome} records a rejection decision`),
            );
        }

        const proposalDecision =
            evidence.proposalStatus === null ? undefined : DECIDED_PROPOSAL_STATUSES[evidence.proposalStatus];
        if (proposalDecision !== undefined) {
            return settle(
                decide(
                    proposalDecision,
                    'close',
                    `proposal status ${String(evidence.proposalStatus)} already records the decision`,
                ),
            );
        }

        if (child.status === 'failed') {
            if (evidence.trialOutcome === 'error') {
                return settle(decide('no-improvement', 'close', 'the child failed and the trial records an error'));
            }
            // A bare failure is not a recorded outcome: retain so no replacement experiment can start.
            return decide('inconclusive', 'retain', 'child failed without a recorded I66 outcome; evidence is missing');
        }

        // Child done without a decision: an improved candidate awaits adoption, and a bare `done`
        // proves neither improvement nor adoption, so the claim is retained.
        if (evidence.trialOutcome === null) {
            return decide(
                'awaiting-decision',
                'retain',
                'child is done but no I66 trial/decision exists yet; an experiment result is not an adoption',
            );
        }
        return decide(
            'inconclusive',
            'retain',
            `trial outcome ${evidence.trialOutcome} is not a campaign decision; a human decision is required`,
        );
    }
}

/** A native row that is not the campaign's child, or unreadable identity, blocks the claim. */
function childIdentity(child: RunTraceRow): string | null {
    if (child.workflow_name !== null && child.workflow_name !== 'measured-improvement') {
        return `reserved id owns workflow ${child.workflow_name}, not measured-improvement`;
    }
    try {
        const metadata = JSON.parse(child.metadata_json) as { definitionSource?: { path?: string } };
        const path = metadata.definitionSource?.path;
        if (typeof path === 'string' && basename(path) !== 'measured-improvement.yaml') {
            return `reserved id was launched from ${basename(path)}`;
        }
    } catch {
        return 'native run metadata is unreadable; ownership cannot be proven';
    }
    return null;
}

function parseReconciliation(json: string | null): { cancelRequested?: boolean } {
    if (json === null) return {};
    try {
        return JSON.parse(json) as { cancelRequested?: boolean };
    } catch {
        return {};
    }
}
