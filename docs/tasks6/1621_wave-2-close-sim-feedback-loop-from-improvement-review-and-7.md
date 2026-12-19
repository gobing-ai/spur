---
schema_version: 1
name: "Wave 2: Close SIM feedback loop from improvement-review and 7-day recurrence attribution"
status: done
template: feature-impl
created_at: 2026-12-18T21:26:03.528Z
updated_at: "2026-12-19T02:53:34.018Z"
feature_id: I628
priority: P1
tags:
  - self-improvement
  - sim
  - improvement-review
  - wave-2

dependencies: ["1620"]
estimate_hours: 8
done_forced: "false"
done_reason: unforced close
---

## 1621. Wave 2: Close SIM feedback loop from improvement-review and 7-day recurrence attribution

### Background

The 2026-12-18 live CLI audit returned 40 queued proposals (spur workflow proposals --status queued --json), 0 positive / 8 negative trials and 0 cooldowns (spur workflow memory --json). ImprovementReviewService persists operator/claim/application receipts but never touches EvolutionService; daily publish ingests only proposal sidecars. Wave 1 provides validated published daily reports, stable finding keys, and host-only review. Covers I628 R4/R5/R10.

**Refine corrections (2026-12-18)**
- Writeback valid: improvement-review.ts:370-422,499-568,766-865 owns approval, exact-edit checks, tasks and finalization; actions/improvement-review.ts:43 constructs service with fs only. DB is available through workflow-engine-factory.ts:154 and builtins.ts:172-175 lazy options.evolution.getDb, not ActionRunContext.getDb. Inject a narrow lazy service from that existing seam.
- Existing recordTrial at evolution-service.ts:435 generates new IDs and moves proposal status; repeated workflow stages would duplicate trials and extend cooldowns. Reuse DAO recordOnceWithStatus (evolution-trial-dao.ts:174) with deterministic effect IDs and expected state. recordMeasuredOutcome is I66-specific and refuses a second distinct experiment; don't repurpose it. Exact key+target matching only; no fallback by key alone.
- File-task is an intake, not a measured success. Existing outcomes classify promoted/pr-opened positive and rejected/reverted/error negative; add neutral evaluating trial for filed/linked tasks, excluded from both recall queries, and preserve evaluating status until real certification.
- Recurrence premise needs a storage seam: evolution-proposal-dao.ts:200 touches only latest evidence_ref and updated_at, so the deduped ledger cannot reconstruct occurrences or an absent day. Capture validated daily finding-key presence (including suppressed findings) in an additive SQLite observation table; compare complete windows prospectively and skip insufficient historical coverage. No LLM attribution or invented zero days.
- History publication at YAML 460-485 is the correct cache-hit/non-hit seam; do not add a new public verb or mutate history analysis reads. Missing optional ledger/observation data produces explicit advisory/no-op; unexpected DB errors are visible. No WIP overlap at audit; depends on 1620, leaves stable writeback/observation contract for 1622.

### Requirements

- [x] R1. Persist explicit rejected review dispositions as exactly one rejected SIM trial per review action with a reason and default 336-hour cooldown; deferred/stale/pending decisions do not learn. Replay never extends cooldown or duplicates trials.
- [x] R2. After successful exact-edit checks or created/linked task receipt, update the exact matching active proposal to promoted or evaluating, respectively, and persist one initial trial with effect evidence; filing is a neutral evaluating trial. Skip missing/mismatched/ineligible proposals without broad key-only matching; maintain host approval and claims.
- [x] R3. Persist one validated daily observation of stable §4 finding keys, including an explicit empty observed day. Measure recurrence using seven complete local days before and seven after a certified direct application (exclude application day), evaluating in the 7–14-day post-fix interval. Record one measured positive or negative attribution trial per application from SQLite alone, without changing historical effect status or fabricating missing coverage.
- [x] R4. Run the observation/attribution pass after validated daily publication (including cache-hit); no LLM or new public CLI. Missing optional tables, unmatched proposals, empty data or incomplete windows skip with typed diagnostics; report publication survives.

### Acceptance Criteria

- [x] AC1 — Improvement review writes approve, reject, apply-direct, and file-task outcomes back to SIM (req: R1, R2)
- [x] AC2 — Deterministic 7-day post-fix recurrence check records positive or negative SIM trials (req: R3, R4)
- [x] AC3 — SIM writeback and failure clustering degrade safely when optional tables or matches are absent (req: R2, R4)

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-18T22:45:45.086Z

- Closed: approval/effect receipt remains SSOT; replay-safe SIM trial transaction follows it. Evaluating is neutral, not positive feedback; reject cooldown defaults to 336h.
- Closed: add prospective daily observation storage; missing historical days are unknown. Measure only complete nonzero-baseline windows; preserve effect status and no automatic reversion.

### Design

**Receipt-first writeback.** In ImprovementReviewServiceOptions add optional lazy evolution accessor returning EvolutionService|null; wire ImprovementReviewActionRunner constructor from builtins.ts existing options.evolution.getDb / openEvolutionService seam, production workflow-engine-factory unchanged. Preserve host refusal, sealed fingerprint, lock, freshness and exclusive claim before any DB effect. Freeze internal helper reconcileReviewOutcomes(receipt): persist receipt first at approve (rejected), fileTask (tasked/linked), applyDirect (applied with result.status=passed and passing checks), finalize (replay all terminal effects). Approve alone creates no positive trial; pending/deferred/stale/failed checks no trial. Exact active row via EvolutionProposalDao.findActive(action.findingKey, normalized targetPath), require matching normalized hypothesis; no update for mismatched/missing row. Use receipt action taskWbs/check receipt and approval reason where available; rejected without free-text reason uses factual "operator rejected review action <actionKey>". Default rejection cooldown 336h, configurable internal workflow var reviewCooldownHours (validate finite nonnegative integer, no new CLI verb); preserve cooldown on retries.

Freeze EvolutionService.recordReviewTrialOnce input { reviewId, actionKey, disposition, findingKey, targetPath, hypothesis, effect metadata, runId?, cooldownHours?, now? } or equivalent explicit typed internal method. Deterministic trial ID from hash of (reviewId, actionKey, terminal disposition); check existing trial before active lookup so replay works after row leaves active set. Use EvolutionTrialDao.recordOnceWithStatus with expected status/updated_at; transaction moving row and inserting trial; collision re-read winner, bounded re-read on harmless evidence touch, refuse stale mismatched material proposal. Extend EvolutionTrialOutcome with neutral evaluating (file-task/linked), keep it out of existing positive/negative sets; update relevant validators/docs without changing old outcome behavior. Direct verified effect = promoted, rejected = rejected, neutral = evaluating; measuredDelta envelope kind review-effect-v1, review/action/task/check evidence and effectiveAt for applied effect. Only typed matching evidence may learn. DB missing/unmigrated -> explicit advisory and receipt stays authoritative; unexpected failure report diagnostics and retry on finalize, never replay external effect. Preserve durable idempotency across cancellation/continue and competing review runs. No raw SQL writes in app; no resurrection of I626.

**Observation and attribution.** Add next additive migration + mirrored packages/domain/src/migrations.ts entry and DAO EvolutionDailyObservationDao for evolution_daily_observations(day TEXT PRIMARY KEY, time_zone TEXT, since TEXT, until TEXT, report_digest TEXT, run_id TEXT, finding_keys_json TEXT, recorded_at TEXT). Store sorted unique exact §4 finding keys (not only unsuppressed §7 sidecar items); empty JSON array is a real observed day, missing row is unknown. Validate published report provenance (validatedAt/runId and daily selector bounds from 1620, full completed local calendar day); ad hoc/partial/unvalidated ignored. First validated observation per local date is immutable, same digest/cache-hit replays; differing subsequent report digest is diagnostic, no rewrite of prior attribution basis. Scope one project DB/timezone; mixed timezone/bounds skip. Add indexed/bounded DAO queries for exact day range and eligible promoted review-effect-v1 trials using created_at and kind; do not infer occurrence from overwritten evidence_ref/updated_at. Historical missing days and window truncation skip, no retrospective fabricated baseline.

Add packages/app/src/services/evolution-attribution.ts, new deterministic action runner evolution.daily-attribution registered via existing lazy evolution deps in builtins.ts/actions/evolution.ts. YAML history-anatomy publish onEnter after successful publish runs action (including cache-hit) before done; pass published report path/run ID/date and validated bounds. No new public noun/verb or LLM. For certified applied effect local day D, baseline D-7..D-1, post D+1..D+7 (exclude day D; DST calendar days), eligible on complete day D+7 through D+14. Require all 14 observed days same timezone and baseline presence >=1; count days containing exact findingKey using SQLite JSON or bounded DAO row fold. Compare post<pre => positive promoted trial, post>=pre => negative rejected trial with measured rootCause; measured_delta_json carries kind recurrence-v1, original effect trial ID, bounds, pre/post counts, delta and source report digests. Deterministic ID by effect trial ID; reuse guarded DAO atomic write with current proposal status/cooldown preserved (negative recurrence is evidence, not an automatic revert/cooldown or new operator rejection). Skip non-applied evaluating tasks; missing/incomplete window, zero baseline, missing table or unmatched proposal diagnostic no-op; genuine DB error advisory visible without failing report publication. New data is prospective, no claim that today's DB contains historical complete windows.

**Verification and handoff.** Domain migration + DAO tests in-memory (including replay/concurrency/stale state, 14 days, missing tables); service tests improvement-review.test.ts with rejected/approved/stale/deferred/direct failure/task linked and retry; actions/improvement-review.test.ts verifies lazy injection/host refusal; actual CLI improvement-review E2E and history-anatomy publish action fixture, no live operator consent or mutation. Update docs/design/improvement-review.md, rsi-proposal-queue-and-sim.md and closed-loop-self-improvement.md. Wave 3 reuses the exact proposal key/path and existing ingest/SIM semantics; Wave 4 consumes existing effect receipt task handoff. No dependencies besides 1620.

### Plan

1. Verify source/lockfile and 1620 contract at implementation start. Before code, add failing in-memory DAO and service cases for exact match, repeat/retry/collision, stale/deferred/failed checks, neutral filed/linked trial and default rejection cooldown.
2. Implement idempotent EvolutionService/DAO transaction and optional lazy receipt-first writeback (R1/R2); exercise real operation branches and prove no duplicate external effects or bogus positive recall.
3. Write observation/attribution migration and tests first: 14 complete daily windows, missing/empty/mixed timezone, no baseline, positive/negative, repeated date, repeated measurement and pending task exclusion. Implement DAO, deterministic service and typed publish action (R3/R4). Keep error/no-op observable and publication independent.
4. Update owning docs and verify migration parity, focused domain/app/CLI/workflow tests, source-local workflow validate/composition, bundle/link, lint/typecheck and spur-check. Record receipt/trial IDs and fixture evidence.

### Solution

**Change map (line numbers at the wip write, execution worktree `spur-new-runall-i628-cd97`)**

| Site | Change |
| --- | --- |
| `packages/domain/src/dao/evolution-trial-dao.ts:5-7,56-66,225-242,140-175` | `EvolutionTrialOutcome` gains the neutral `evaluating` intake outcome (kept out of `NEGATIVE_TRIAL_OUTCOMES` / `POSITIVE_TRIAL_OUTCOMES`) and `EvolutionTrialDao.listByOutcomeInRange` adds the bounded `[from, to)` attribution read (tolerates missing tables). |
| `packages/domain/src/dao/evolution-daily-observation-dao.ts:1-90` | New `EvolutionDailyObservationDao` over `evolution_daily_observations`: immutable first observation per local day (`insertOnce`), `findByDay`, bounded `listRange`; missing table degrades to unknown/no-op with `missing: true`. |
| `drizzle/0067_spur_cli_evolution_daily_observations.sql` + `packages/domain/src/migrations.ts:1509-1524,1962-1966` | Additive migration `0067_spur_cli_evolution_daily_observations` byte-mirrored in the embedded migration list and re-exported from the domain index (`packages/domain/src/dao/index.ts:57-63`). |
| `packages/app/src/services/evolution-service.ts:74-116,475-560` | `ReviewTrialInput`/`ReviewTrialResult`/`reviewTrialId` and `recordReviewTrialOnce`: deterministic trial id (`evt_` + SHA-256 of review/action/disposition), exact active-proposal match with normalized hypothesis, guarded `recordOnceWithStatus`, rejected → cooldown (default 336h) + factual root cause, applied → promoted, tasked/linked → neutral `evaluating`, replay-safe with one bounded retry on a harmless evidence touch. |
| `packages/app/src/services/evolution-attribution.ts:1-330` | New deterministic attribution service: `validatedDailyProvenance` (closed, validated daily report only), `extractSection4FindingKeys` (sorted unique exact §4 keys), `recordObservation` (immutable per local day, `[]` is a real observed day), `attribute` (D-7..D-1 vs D+1..D+7, DST-safe local days, one timezone across 14 days, D+7..D+14 eligibility, zero-baseline/incomplete/mixed/unknown skips, deterministic trial id by effect trial, status/cooldown preserved, `recurrence-v1` delta envelope). |
| `packages/app/src/services/improvement-review.ts:91-97,159-171,336-393,412-420,1062-1101,644,839,921,950` | Receipt-first SIM writeback: optional lazy `evolution` accessor + `reviewCooldownHours` (validated finite nonnegative integer, default 336); `reviewTrialInputFor` maps only terminal learning dispositions; `reconcileReviewOutcomes` runs at `fileTask`/`approve`/`applyDirect`/`finalize`, returns advisories on the result (`simDiagnostics`) and never fails the review or replays an external effect. |
| `packages/app/src/workflow/actions/improvement-review.ts:32-62` | `ImprovementReviewActionDeps` threads the optional `evolution` accessor and reads the `reviewCooldownHours` workflow option into the service; host refusal unchanged. |
| `packages/app/src/workflow/actions/evolution.ts:190-240` + `packages/app/src/workflow/builtins.ts:27,161,204-209` | New `EvolutionDailyAttributionActionRunner` (`evolution.daily-attribution`), registered from `options.evolution`; `ImprovementReviewActionRunner` registered with `evolution: openEvolutionService` when `getDb` exists. |
| `config/workflows/history-anatomy.yaml:487-495` | `publish` runs `evolution.daily-attribution` (report path + run id) after the publish gate and sidecar ingest — advisory, never gates `published`, runs on the cache-hit path too. |
| `config/workflows/improvement-review.yaml:17,99,112,122,130` | Declares `reviewCooldownHours` var and threads it into `decide` (approve), `apply`, `file-task` and `done` (finalize). |
| `docs/design/rsi-proposal-queue-and-sim.md`, `docs/design/improvement-review.md:§8`, `docs/design/closed-loop-self-improvement.md:36-52` | Owning designs document the review-effect writeback table, the observation ledger, the recurrence attribution windows and the `evaluating` outcome. |
| `packages/domain/tests/dao/evolution-daily-observation-dao.test.ts` + `migrations.test.ts` + `packages/app/tests/services/{evolution-attribution,evolution-service,improvement-review}.test.ts` + `tests/workflow/actions/improvement-review.test.ts` + `tests/workflow/catalog-outcome-wiring.test.ts` | In-memory DAO + migration byte-parity, review-trial semantics (replay/concurrency/cooldown/exact match), 14-day window matrix, review-service writeback (reject/deferred/stale/applied/unavailable seam), runner deps, YAML wiring pins. |

**Scope boundary.** No new `spur` noun/verb and no LLM hop; `recordMeasuredOutcome` (I66) untouched; no raw SQL writes in app code; the observation ledger is prospective and never back-fills history.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `packages/app/tests/services/evolution-service.test.ts:436`; `packages/app/tests/services/improvement-review.test.ts:563`; App focused suite: 320 passed, exit 0; Post-fix service suite: 100 passed, exit 0 |
| R2 | MET | `packages/app/tests/services/evolution-service.test.ts:479`; `packages/app/tests/services/evolution-service.test.ts:503`; `packages/app/tests/services/evolution-service.test.ts:524`; App focused suite: 320 passed, exit 0 |
| R3 | MET | `packages/app/tests/services/evolution-attribution.test.ts:185`; `packages/app/tests/services/evolution-attribution.test.ts:235`; `packages/app/tests/services/evolution-attribution.test.ts:268`; App focused suite: 320 passed, exit 0 |
| R4 | MET | `packages/app/tests/services/evolution-attribution.test.ts:298`; `packages/app/tests/workflow/catalog-outcome-wiring.test.ts:457`; App focused suite: 320 passed, exit 0 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | `packages/app/tests/services/evolution-service.test.ts:436`; `packages/app/tests/services/evolution-service.test.ts:479`; `packages/app/tests/services/evolution-service.test.ts:503`; `packages/app/tests/services/improvement-review.test.ts:563`; `packages/app/tests/services/improvement-review.test.ts:599`; Current shared-tree feature gate: PASS (13/13 stages), `.spur/memory/evidence/run_dd960131-460c-4d21-bffe-0e2243a8423a-feature-verification.json`. |
| AC2 | MET | command | `packages/app/tests/services/evolution-attribution.test.ts:185`; `packages/app/tests/services/evolution-attribution.test.ts:235`; `packages/app/tests/services/evolution-attribution.test.ts:268`; `packages/app/tests/workflow/catalog-outcome-wiring.test.ts:457`; Current shared-tree feature gate: PASS (13/13 stages), `.spur/memory/evidence/run_dd960131-460c-4d21-bffe-0e2243a8423a-feature-verification.json`. |
| AC3 | MET | command | `packages/app/tests/services/evolution-service.test.ts:524`; `packages/app/tests/services/evolution-attribution.test.ts:224`; `packages/app/tests/services/improvement-review.test.ts:652`; `packages/app/tests/workflow/actions/evolution.test.ts:278`; Current shared-tree feature gate: PASS (13/13 stages), `.spur/memory/evidence/run_dd960131-460c-4d21-bffe-0e2243a8423a-feature-verification.json`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

**Verdict:** PASS — all four requirements and three ACs trace to verified evidence; no P1–P3 findings.

| Priority | Dimension | Finding | Location | Disposition | Enforce |
| --- | --- | --- | --- | --- | --- |
| P4 (advisory) | Test coverage | The first full-gate run found the new `evolution.daily-attribution` action runner below the measured-file coverage threshold (lines 69.57%); added real-SQLite runner cases (skip paths, observation recorded, failing DB open) so the full gate passes. | `packages/app/tests/workflow/actions/evolution.test.ts:185` | ACCEPTED | test |

**Functional traceability**

- **R1 (MET).** Rejected dispositions write exactly one `rejected` SIM trial per review action with a factual root cause and default 336h cooldown (`evolution-service.ts:475`, deterministic id from review/action/disposition at `:115`); replay never extends the cooldown or duplicates the trial, and deferred/stale/pending decisions never learn (`improvement-review.ts:336`). Pinned by `evolution-service.test.ts:423` and `improvement-review.test.ts:457`.
- **R2 (MET).** Receipt-first writeback at `fileTask`/`approve`/`applyDirect`/`finalize` (`improvement-review.ts:1073`): certified applied effects promote, filed/linked tasks write the neutral `evaluating` intake trial (kept out of both recall sets at `evolution-trial-dao.ts:7`), and only the exact active proposal with a matching normalized hypothesis learns. Host refusal, approval, claim and fingerprint checks are unchanged; the heavy improvement-review E2E stays 10/10.
- **R3 (MET).** Additive `evolution_daily_observations` table (migration 0067, byte-mirrored) stores one immutable validated daily observation (empty array is a real day, missing row unknown); the attribution service measures 7 pre + 7 post local days (application day excluded) once complete in one timezone, records one deterministic positive/negative trial per effect trial without touching status or cooldown, and skips incomplete/zero-baseline/mixed/unknown windows with typed diagnostics.
- **R4 (MET).** `history-anatomy.yaml` `publish` runs the deterministic `evolution.daily-attribution` action after the publish gate and sidecar ingest (also the cache-hit path); missing tables, unmatched proposals, empty data or incomplete windows become diagnostics and publication survives. No new CLI verb or LLM hop.

**Architecture / SECUA notes**

- DAO transaction and guard semantics reuse `recordOnceWithStatus` (no raw SQL in app code); the observation DAO tolerates a missing table; the recurrence pass is evidence-only (no automatic revert/cooldown).
- Composition: both workflows validate with zero errors; the runner is registered only when `options.evolution.getDb` is supplied, so installations without the evolution stack degrade silently.

### References

- Feature: I628

### History

- 2026-12-18T23:45:32.664Z todo → wip (system)
- 2026-12-18T23:54:16.814Z wip → testing (system)
- 2026-12-18T23:54:17.814Z testing → done (system)

