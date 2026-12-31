# Operations — `sp:history-anatomy` (HA-S1, 0658)

The skill exposes exactly two operations, invoked by `history-anatomy.yaml` (0660):

- `enrich` — the model is given the rendered forensics artifacts (current + baseline) and authors
  the model half of the report.
- `validate` — the model is given a candidate report and independently checks its evidence claims
  against the artifacts.

Both are **skill operations**, not workflows. **Neither operation launches a workflow** — that is
the recursion guard. This is why the rubric lives here, single-sourced, rather than being
duplicated into the YAML: the rubric cannot recurse.

## Invocation contract

| Operation | Input | Output |
| --- | --- | --- |
| `enrich` | current forensics artifact + baseline artifact (plain `HistoryArtifact` JSON) | the model-authored report sections (Baseline comparison, Findings, Recurrence ledger, Remediation options, Performance analysis, Workflow and process improvements, Report-only advisories, Positive patterns) meeting the report contract |
| `validate` | a candidate report + the current/baseline artifacts | a PASS / FAIL verdict with per-finding and per-section evidence checks, naming any failing rule |

Freeze these operation names and this input/output contract — 0660 consumes them verbatim.

## `enrich` rubric

Given the current and baseline artifacts, author the model half of the report. Apply, in order:

1. **Complete twelve-section output:** `.spur/run/<runId>-candidate.md` must contain **all twelve**
   frozen sections in canonical order (structure-gate rejects missing or reordered sections).
   Populate **Scope and provenance**, **Executive summary**, and **Evidence ledger** directly from
   the current/baseline artifacts without inventing numbers, and author the analytical sections
   below. Copy the provenance `executor` and `model` values **verbatim** — they may be pending
   tokens the stamp resolves; never paraphrase them.
2. **Baseline comparison** — apply the comparison semantics: daily → immediately preceding local
   calendar day; ad-hoc → immediately preceding equal-duration window. If baseline coverage is
   insufficient or materially different, emit `not comparable` and **no** trend/delta/percentage.
   Apply the owning history contract (task 1663): `daily` buckets are UTC-labeled while the
   selection window is the local day (explain both UTC bucket labels and cite the local-day total);
   raw import coverage is import-faithful while analytics totals are watermarked/request-deduplicated
   (cite `messageAccounting` identity, not a mismatch defect); missing timing/model identity renders
   `not available`/explicit composition with named denominators; Q13/cache and repeated-call causes
   without evidence remain labeled hypotheses (model switch, cold start, prefix/TTL, compaction,
   pi alias identity) and repeated-call advisories stay report-only.
   Existing-vs-new target intent: every keyed remediation option declares `**target intent:**
   existing` or `new`; an existing path must exist in the repository, a missing existing target is a
   task/reconciliation note, a legitimate new-file task-route proposal remains valid, and evidence
   references stay confined repo-root paths or `path:line` anchors.
3. **Findings** — each with the full per-finding field set (key, category, impact, trend,
   observation, inference, contradictions, evidenceAnchor, severity, reproCommand,
   ownerSurface). Categories from the closed vocabulary; stable keys of the form
   `<category>:<owner-surface>:<signal>`. Severity is the closed P1/P2/P3 vocabulary; reproCommand reproduces the observation verbatim; ownerSurface names
   the concrete owning surface (file/package/command), consistent with the key's middle segment.
   **Every derived numeric comparison, delta, ratio, or sum in `observation`/`inference` carries an
   adjacent `calc:` assertion** (grammar in `report-contract.md`). Write the arithmetic, do not
   assert the conclusion: a claim that one figure is larger needs `calc: <a> > <b>`, a gap needs
   `calc: <a> - <b> = <gap>`. The deterministic structure gate fails a false assertion
   (`arithmetic-contradiction`), a missing one on a derived field (`arithmetic-evidence-missing`),
   and an unparsable one (`arithmetic-invalid-assertion`) before validation runs — the observed
   2026-11-08 inversion (`719,838,772` called larger than `725,707,709`) burned a full correction
   pass precisely because no gate could see it.
4. **Recurrence ledger** — classify every finding against the baseline on the **stable key**.
5. **Telemetry gaps** — every dimension the artifact cannot support, rendered `not available`.
6. **Remediation options** — proposals only (owner surface, expected impact, verification method,
   reversibility), plus the printed `spur task create` handoff invocation carrying the finding's
   stable key for accepted proposals. No applied change/diff/auto-write to the corpus. Read the
   stage's `.spur/run/<runId>-sim-memory.json` capture first (Self-Improvement Memory): do not
   re-propose an option whose target is inside an active cooldown or whose hypothesis already
   failed, unless you state a distinctly new hypothesis. Then read
   `.spur/run/<runId>-active-proposals.json` (the queued-proposal snapshot; when
   `.spur/run/<runId>-proposals-snapshot-bounded.txt` exists the snapshot is bounded, never evidence
   that an unlisted key does not exist) and reuse an existing `findingKey` for a recurring issue
   instead of minting a near-duplicate. Every option that names a finding key uses the
   [keyed block](report-contract.md#keyed-remediation-option-block-1620-r3) labels (`**finding key:**`,
   `**target path:**`, `**hypothesis:**`) beside the four remediation fields — the deterministic
   structure gate fails `remediation-sidecar-empty:<findingKey>` when the run's own sidecar is `[]`
   while such a non-suppressed option exists (absent/malformed sidecars and fully suppressed options
   stay valid with `[]`). Then write the typed sidecar
   `.spur/run/<runId>-anatomy-proposals.json` — one `evolutionProposalInputSchema` item per option
   with a stable finding key, `[]` when none qualifies. The contract is
   [report-contract.md § Typed proposal sidecar](report-contract.md#typed-proposal-sidecar-i622--1492-r5).
   The `correct` pass may repair only the candidate and this run's own sibling sidecar.
7. **Report-only advisories** — repeated identical tool-and-argument signatures surfaced with
   repetition counts; proposes no automatic interruption (report-only, 0680 R5).
8. **Positive patterns** — same evidence standard as problems.
9. **False-positive guards** — exclude the first low-reuse step after a known model change/switch
   from cache-waste findings while retaining later same-model offenders. A zero denominator in
   `verifiedOutcome` is `not available`, never a defect or remediation; reject the retired key
   `coverage:spur-task-check:verified-outcome-absent` and do not revive ADR-140's retired
   proof-digest chain. Every projected candidate carries **source finding:** naming a section-4
   finding key; if no observed finding supports one, omit the candidate.

Run-cost note (0680 R6): Performance analysis reports what this run's chained `agent.run`
stages cost using the pairing analytics fold (totalCostUsd / meanDurationMs per pairing); a
pairing without cost signal renders `not available`, never zero.

Protocol-usage note (1398): Performance analysis also cites `protocolUsage` from the same
selector window — MCP tool calls/failures with nearest-rank p50/p95 and a `durationUnmeasured`
count, resource reads, per-actor attribution (`unknown` when the shared bearer hides the agent),
the A2A `received`/`replayed`/`conflict`/`cancelled` split and bearer refusals by surface and
reason. An absent `protocolUsage` is a section-6 telemetry gap and an empty window renders
`not available (no protocol events in window)`; neither is ever reported as zeros.

Never fabricate a value, a trend, an anchor, or an applied fix. Never launch a workflow.

## `validate` rubric

Given a candidate report and the artifacts, independently verify:

- **Twelve-section completeness and order** — all twelve section names present in the frozen
  order; none renamed/omitted.
- **Per-finding fields** — every finding (problem and positive) carries key, category, impact,
  trend, observation, inference, contradictions, evidenceAnchor, severity (P1/P2/P3),
  reproCommand, ownerSurface; category in the closed vocabulary; stable-key grammar. A finding
  missing any triage field FAILs (the deterministic gate enforces the same set).
- **Remediation handoff** — each accepted-proposal handoff carries a `spur task create`
  invocation naming the finding's stable key; no auto-written tasks.
- **Evidence anchors** — every finding has at least one verifiable anchor; no anchor → FAIL.
- **Causality gate** — a causal claim with one signal must be labelled a hypothesis with a
  confirmation path; otherwise FAIL.
- **Inference names observations** — an inference that does not name its supporting observations
  FAILs.
- **Comparability** — a `not comparable` baseline must state no trend/delta/percentage; a stated
  trend must be supported by a comparable baseline.
- **History-contract interpretation (1663)** — UTC daily buckets are explained against the local-day
  selector (no timezone-offset query remedy); raw-vs-watermarked/dedup counts reconcile through
  `messageAccounting`; raw stepSupport vs folded duration denominators are named; low-reuse/cache
  and repeated-call attributions are labeled hypotheses/observations with confirmation paths, not
  verified waste.
- **Target intent and evidence shape (1663 R2)** — keyed remediation options state existing-vs-new
  target intent; existing targets verify against the repository; missing existing targets are
  reconciled for the task route (no blanket new-file rejection); evidence refs are confined
  repo-root paths or `path:line` anchors; empty-sidecar guard and direct-plan validation stay
  authoritative.
- **Recurrence integrity** — classification is consistent with the stable keys (a rewording must
  not flip a recurring finding to new).
- **Positive patterns** — held to the same standard; an anchor-less entry FAILs.
- **Remediation** — proposals only; any applied change, diff, or command the report claims to have
  run FAILs.
- **Sidecar consistency** — a `[]` sidecar beside a non-SIM-suppressed keyed remediation option
  FAILs (`remediation-sidecar-empty:<key>`); a fully suppressed or genuinely empty option set validly
  ships `[]`.
- **Arithmetic** — every `calc:` assertion recomputes (integers exact; non-integers within `1e-4`
  relative tolerance); a claim whose assertion does not hold, or a derived claim with no assertion,
  is a finding against the report. Independent validation owns whether general operands belong to
  the cited artifact; the deterministic gate owns the math (do not FAIL on sub-`1e-4` rounding
  noise) plus the artifact-fidelity rules below.
- **Artifact fidelity (1757)** — a named-field range claim (`` `<field>` ranging from `<low>` … to
  `<high>` ``) must match the field's actual min/max in the cited artifact(s); the Dec 28
  `previousGapMs` lower bound `885591` against the artifact's `31454` FAILs (the deterministic gate
  reports `artifact-range-mismatch:<field>:<low>..<high>`). Tool identifiers quoted from the
  artifact must be verbatim: `to-do` FAILs when the artifact records `todo`
  (`tool-identifier-not-verbatim:<token>:<expected>`). Quote the lowercase tool name `todo` in backticks.
  The phase label `todo-tool` is also valid. Reject unfinished markers regardless of case.
- **False-positive guards** — FAIL a cache-waste finding for the first low-reuse step after a
  known model change/switch; FAIL the retired key
  `coverage:spur-task-check:verified-outcome-absent` or any remediation that treats a zero denominator
  as a defect instead of `not available`; FAIL a projected candidate whose
  **source finding:** does not name a section-4 finding key.

Emit `PASS` only when every rule holds. On FAIL, name the section, the finding key, and the rule
violated. Never launch a workflow.

## Engineering failure clusters (task 1622)

`history analyze` emits an additive top-level `failureClusters[]` (workflow runs, action runs, native
rule evaluations and tool calls) with canonical keys and typed evidence refs. In `enrich`, prefer
these verifier-grounded clusters over inferred patterns: cite the canonical cluster key and anchor the
artifact as `.spur/run/<runId>-history-anatomy-current.json#failureClusters/<key>` when a cluster
drives a finding or a remediation option, and carry the cluster's failing run ids (never guessed from
prose) into the sidecar's `evidenceRef`. A `failure-clusters` warning means a source was missing or
capped — state it as a telemetry gap, never as zero failures.
