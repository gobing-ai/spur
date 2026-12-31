# Report contract — `sp:history-anatomy` (HA-S1, 0658)

The published report is the skill's contract. This reference owns the twelve sections (in order),
the per-finding field set, the closed category vocabulary, the stable-key grammar, the evidence
rules, comparison semantics, recurrence classes, and the positive-pattern / remediation standards.

## Twelve required sections (in order, frozen)

1. Scope and provenance
2. Executive summary
3. Baseline comparison
4. Findings
5. Recurrence ledger
6. Telemetry gaps
7. Remediation options
8. Performance analysis
9. Workflow and process improvements
10. Report-only advisories (0680 R5)
11. Positive patterns
12. Evidence ledger

These names are consumed verbatim by 0659's structure gate and 0660's validation stage. Do not
rename, reorder, omit, or restate them.

### Scope and provenance

Section 1 names the exact current and baseline artifact paths (the baseline may be `not available`),
the normalized mode/window and source selector, and the run, binary, schema, and import-coverage
identity used to produce them. The path is the evidence identity: a report must not substitute the
mutable `latest.json` pointer or silently widen a selector. If the artifact does not carry a
dimension, render `not available` rather than reconstructing it from raw history files.

## Closed category vocabulary (frozen)

- Categories: `reliability` | `repetition` | `workflow` | `performance` | `coverage` |
  `telemetry` | `positive`.

Every finding's category is drawn from this closed set. No category is invented — explicit
`category` values outside it fail the structure gate (`finding-invalid-category:<value>`), and so
do stable keys whose first segment falls outside it (`finding-invalid-key-category:<value>`,
task 0686). Environment-lens retro category names are encoded only in `<signal>` or the
owner-surface segment — never as a category. The authoritative seven-name projection table lives
in the [environment-improvement mapping](../../../references/environment-lens.md), which this
reference defers to rather than restates.

## Stable finding key (frozen)

Each finding carries a stable key of the form:

```
<category>:<owner-surface>:<signal>
```

- `category` — one of the closed vocabulary above.
- `owner-surface` — the surface that would own a change (e.g. a module, command, or skill; free
  text is allowed but must be stable across runs).
- `signal` — a concise, stable machine-readable identifier of the finding.

The key is the recurrence identity. Rewording a finding's title must **never** reclassify it.

### Surface findings (task 1399, feature H85)

Two keys are fixed for the authored-surface and protocol surfaces, and each cites the artifact path
it reads (`protocolUsage` / `surfaceUsage`) as its evidence anchor:

| Key | Condition | Artifact path |
| --- | --- | --- |
| `reliability:mcp-tool:<tool>:failure-rate` | `calls >= 20 && failureRate >= 0.2` for that tool | `protocolUsage.tools[]` |
| `coverage:<kind>:<name>:zero-use` | the item appears in `zeroUse`, and the window is at least 30 days | `surfaceUsage.zeroUse[]` |
| `repetition:mcp-tool:<tool>:<errorCode>` | a `failureClusters[]` entry (`count >= 3`) — one finding per cluster, anchored on its `sampleEventIds` | `protocolUsage.failureClusters[]` |

A window shorter than 30 days renders zero-use as `not comparable (window < 30d)` and emits **no**
`zero-use` finding. MCP tool zero-use is never asserted: the tool catalog is not in the artifact, so
it is reported as a telemetry gap naming that reason instead. A `request`-only invocation row counts
as use — a command request is not non-use.

## Per-finding field set

Every finding — problem and positive alike — carries the full field set:

| Field | Requirement |
| --- | --- |
| `key` | Stable `<category>:<owner-surface>:<signal>` key. |
| `category` | From the closed vocabulary, matching the key's first segment. |
| `impact` | What the situation costs or enables (qualitative, or a concrete number where supported). |
| `trend` | `new` / `recurring` / `regressed` / `improved` / `resolved` / `not-comparable` (see recurrence). |
| `observation` | What the artifacts show — evidence, not interpretation. |
| `inference` | What the observation is reasoned to mean; names its supporting observations. |
| `contradictions` | Any contradicting signal shown beside the finding, not silently reconciled. |
| `evidenceAnchor` | At least one anchor to the forensics artifact or cited `file:line`. An entry with no anchor is invalid. |
| `severity` | Closed vocabulary `P1` / `P2` / `P3` — how much the finding matters. Severity orders work (0680 R1); how well a finding is supported lives in its `observation`, `inference`, `contradictions` and `evidenceAnchor`, never a confidence label (ADR-138). The structure gate fails a finding without one. |
| `reproCommand` | The invocation that reproduces the observation — one command a reader can run verbatim (0680 R2). Gate-enforced. |
| `ownerSurface` | The concrete surface that owns the fix (a file path, package, or command), consistent with the key's `<owner-surface>` segment but named as a target rather than a slug (0680 R3). Gate-enforced. |

## Arithmetic assertions (`calc:`) — task 1326

A field that makes a **derived numeric claim** must carry its arithmetic next to it, in the same
field, as a machine-checkable line. The deterministic structure gate (`checkReportStructure`)
rejects a false assertion and a derived claim that has none — before independent validation, so the
model validator is never the only arithmetic check.

Grammar (frozen; no `eval`, no parentheses, no unit suffixes, no arbitrary JavaScript):

```text
calc: <number> <+|-> [number ...] = <number>      # left-associative sums and deltas
calc: <number> * <number> = <number>              # product
calc: <number> / <number> = <number>              # ratio
calc: <number> <|<=|>|>= <number>                 # ordering claim
```

- Integers are exact; a non-integer result uses a relative tolerance of `1e-4` (round ratios to 4–6 significant digits).
- The label may be written bare (`calc: …`) or as inline code (`` `calc`: … ``) — the gate accepts
  both, and both must parse.
- **Detection is deterministic and vocabulary-based.** An `observation` or `inference` field counts
  as derived when it contains `%` or one of `larger|smaller|higher|lower|more than|less than|above|
  below|exceeds|dominates|gap|delta|difference|sum|sums|sum of|share|ratio|mean|average`
  (case-insensitive). Naming a raw artifact field alone (`totals.inputTokens`) is not a derived
  claim. A grammar failure is `arithmetic-invalid-assertion`; a false assertion is
  `arithmetic-contradiction`; a derived field with no assertion is `arithmetic-evidence-missing`.
- The assertion names the arithmetic; general operand ownership stays with independent validation.
  The deterministic gate now also checks named-field range claims and exact tool identifiers when
  artifacts are supplied (task 1757, below). The gate never silently corrects a report.

## Artifact operand ownership and exact identifiers (task 1757)

When `spur history anatomy-check` has the cited artifacts (`--artifact <current.json>` and optional
`--baseline <baseline.json>`, or the report's own cited `*-history-anatomy-current.json` /
`*-history-anatomy-baseline.json` paths resolved from the project root), the deterministic structure
gate enforces two artifact-fidelity rules before independent validation:

- **Named-field range ownership** — a claim of the form `` `<field>` ranging from `<low>` … to
  `<high>` `` (e.g. `previousGapMs` ranging from `31454` ms to `38014604` ms) must match that
  field's actual min/max across the supplied artifact(s). A mismatch fails
  `artifact-range-mismatch:<field>:<low>..<high>`; the Dec 28 candidate's `885591` lower bound
  against an artifact min of `31454` fails this check. A field absent from the artifact is not
  range-checked.
- **Verbatim tool identifiers** — a backticked identifier that matches an artifact `toolName`/`tool`
  after case and separator normalization must use the artifact's exact spelling. `to-do` fails
  `tool-identifier-not-verbatim:to-do:todo` when the artifact records `todo`. The backticked lowercase
  tool name `todo` and phase label `todo-tool` are valid. Unfinished `TODO`, `PLACEHOLDER` and
  `FIXME` markers fail `placeholder-or-todo-present` regardless of case.

Both checks degrade cleanly when no artifact is available: the legacy structure rules still run.

## Evidence rules

Enforcement rail for every claim:

1. **Causality needs two independent signals.** A causal claim supported by two or more
   independent signals passes. Exactly one signal is not causation — it must be labelled a
   **hypothesis** with a stated confirmation path.
2. **A process/workflow change needs recurrence** across two independent sessions, or a single
   **high-impact contract violation cited at `file:line`**.
3. **Unsupported dimensions read `not available`** and are mirrored into the telemetry-gaps
   section. Never a fabricated value, never a raw history-file fallback.
4. **Focus biases ranking, not collection.** A focus string changes finding ranking and emphasis;
   it never suppresses material off-topic findings within the window.
5. **Every inference names its supporting observations.** An inference that does not name its
   observations fails validation.
6. **Every finding has an evidence anchor.** No anchor, no finding — no row may be dropped because
   it "lacks evidence" while still appearing in a summary.
7. **A model-switch cold start is not re-send waste.** The first low-reuse assistant step after a
   known model change is expected cold-cache behavior and is excluded from `cacheWaste`. Do not
   reintroduce it as a finding from a duration/token ranking. A later low-reuse step in the same
   model remains eligible.
8. **Verified-outcome absence is not a current-completion defect.** `verifiedOutcome` is legacy
   under ADR-140; a zero denominator means `not available`, not a finding. The retired key
   `coverage:spur-task-check:verified-outcome-absent` fails the structure gate
   (`finding-retired-key:<key>`). Current completion evidence is the tree-hash gate receipt plus
   the review verdict, never a proposed revival of the proof-digest chain.

## Owning history-contract interpretation (task 1663)

- **UTC daily buckets vs local-day selection (1663 R1):** `daily` buckets are labeled by UTC
  calendar day while selection windows use the local-day instant bounds (`docs/design/history-cli-contracts.md`
  § daily buckets). Do not propose a timezone-offset query change; explain in the report that a
  local-day total legitimately spans two UTC bucket labels (e.g. 19,209 + 17,041 = 36,250 `calc: 19209 + 17041 = 36250`)
  and cite local-day totals for daily comparison.
- **Raw import coverage vs analytics counts (1660):** raw coverage/sourceSummary is import-faithful;
  analytics `totals`/`bySource` are watermarked and request-ID deduplicated. Cite the artifact's
  `messageAccounting` identity (`raw = watermarkExcluded + requestDedupExcluded + folded`) instead of
  claiming a mismatch defect. A timeout/degraded import is a telemetry-gap observation, not a silent
  reconciliation.
- **Missing telemetry and denominators (1661):** unmeasured tool/assistant durations render
  `not available`/`n/a` (never zero); source/model composition comes from `unknownModelRecordsBySource`
  and `byModel.unknown.records`; raw watermarked `stepSupport.assistantSteps` and folded
  duration/usage denominators differ and must be named separately. No fabricated TTL/prefix/compaction
  cause from low cache reuse; cold/no-known-previous-model and pi alias duplicates stay hypotheses
  (`1662`), not asserted waste.
- **Prior model/identity uncertainty:** a low-reuse step without a known previous model or a suspected
  session/transcript alias pair is an observation with an explicit confirmation path, never a
  verified duplicate or caused waste. Report-only advisories and positive patterns keep their
  existing evidence standard and comparability rules.

## Comparison semantics

The baseline comparison states an explicit comparability verdict.

- **Daily** compares against the **immediately preceding local calendar day**.
- **Ad-hoc** compares against the **immediately preceding equal-duration window**.
- **Insufficient or materially different coverage** renders **`not comparable`**.
- A `not comparable` baseline states no trend, no delta, and no percentage. An unsupported
  comparison is never fabricated.

## Recurrence ledger

Every finding is classified against the baseline using the **stable key**:

- `new` — not present in the baseline.
- `recurring` — present in the baseline with comparable severity.
- `regressed` — present but worse (severity, count, or impact increased).
- `improved` — present but better.
- `resolved` — present in the baseline but absent now.
- `not-comparable` — the baseline was `not comparable`.

Matching is on the stable key, never the prose title. Rewording a title between two runs must not
reclassify a recurring finding as new.

## Positive patterns

Positive entries are held to the **same evidence standard as problems**: they carry observation,
inference, and at least one evidence anchor. An entry without an anchor is invalid. The
section renders successful workflows, resolved past issues that stay resolved, and healthy,
repeating behavior worth keeping.

## Remediation options (proposals only)

Each option is a **proposal** that names:

- **owner surface** — who would apply it.
- **expected impact** — what it is expected to change.
- **verification method** — how the change would be confirmed.
- **reversibility** — whether and how it can be rolled back.

### Keyed remediation option block (1620 R3)

An option that answers a section-4 finding carries a frozen, machine-readable keyed block — the
structure gate parses these labels deterministically:

```text
- **finding key:** `workflow:history-anatomy:observed-navigation`
  **target path:** `AGENTS.md`
  **hypothesis:** <what change and why it should move the metric>
  **owner surface:** ...
  **expected impact:** ...
  **verification method:** ...
  **reversibility:** ...
```

- `finding key` — a backticked stable key **declared in section 4 (Findings)**.
- `target path` — a backticked concrete owning path, never a glob. Existing targets must carry an
  explicit `**target intent:** existing` and exist in the repository; new-file task-route proposals
  declare `**target intent:** new` and stay valid without an existing file. An unannotated missing
  target is a task/reconciliation item (`remediation-target-intent-missing` in the structure gate),
  never a blanket rejection of new files.
- `hypothesis` — text; the same hypothesis the sidecar item carries.
- `target intent` (task 1663 R2) — `existing` | `new`; determines the deterministic path audit.
  Evidence references are confined to repo-root paths (or `path:line` anchors); `current #/...` or
  paths escaping the repository fail reconciliation.
- Optional `**override hypothesis:** true` states a deliberately new hypothesis beside a cooled-down
  target or a prior failed hypothesis (the sidecar's `overrideHypothesis` rule).

An option without a finding key needs no sidecar item and no keyed block.

**Empty-sidecar gate (1620 R3).** When the run's own sibling sidecar `.spur/run/<runId>-anatomy-proposals.json` is a
syntactically valid **empty array `[]`**, the structure gate
(`spur history anatomy-check <report.md> [--artifact <current.json>] [--baseline <baseline.json>] [--proposals <path>] [--sim-memory <path>]`) fails
`remediation-sidecar-empty:<findingKey>` for every deterministically eligible keyed option (a keyed
block whose key is declared in section 4, with a target path and hypothesis) that the run snapshot
does not suppress. Suppressed means an active cooldown for the exact `(finding key, target path)`
(`cooldownUntil` later than now) or a matching normalized negative hypothesis (`case-folded`,
whitespace-collapsed) for the same `(key, path)`; either is cleared only by an explicit
`**override hypothesis:** true` over a hypothesis no prior negative trial carries — the same rule as
`EvolutionService`'s suppression. A missing, malformed or non-array sidecar, an omitted flag, or a
non-empty sidecar adds no blocking finding; a genuinely empty or fully suppressed option set
legitimately ships `[]`. The correct stage may repair only the candidate and this run's own sibling
sidecar.

The report must contain **no applied change, no diff, and no command it claims to have run**. The
skill never applies a fix; it proposes one.

### Remediation handoff route (0680 R4)

For each proposal an operator accepts, the report supplies — printed in the report itself, never
executed — the `spur task create` invocation that lands it, carrying the proposal's finding
`key` in the task body so the next report classifies that finding as `resolved`. Auto-writing
to the task corpus from a model-authored report would bypass the CLI-gated write contract; the
operator remains the gate.

### Typed proposal sidecar (I622 / 1492 R5)

The workflow's publish stage ingests a sibling JSON array, `.spur/run/<runId>-anatomy-proposals.json`,
written by `enrich` next to the candidate report. It is the machine-readable half of section 8 —
the report stays the product, the sidecar only feeds the proposal ledger.

- **One item per remediation option that has a stable finding key.** An option without one gets no
  item (the report still carries it). `[]` is a legitimate sidecar: no qualifying option.
- **Shape** — each item matches `evolutionProposalInputSchema`: `source: "history-anatomy"`,
  `findingKey` (the section-4 finding key the option answers), `targetSurface`
  (`rule` | `workflow` | `decision` | `skill` | `budget` | `code`), `targetPath` (the concrete
  owning path, not a glob), `autonomyTier` `0..3` (0 = propose only … 3 = safe to auto-apply),
  `hypothesis` (what change and why it should move the metric), `expectedDelta` (metric → expected
  delta object), and `evidenceRef` (this run's report path or run id). Whenever section 7 includes
  a remediation option with a stable finding key that is not suppressed by SIM memory, emit a
  matching item here — do not punt to `[]`. Minimal valid item:
  ```json
  [
    {
      "source": "history-anatomy",
      "findingKey": "telemetry:claude-importer:unmeasured-durations",
      "targetSurface": "code",
      "targetPath": "packages/app/src/services/history-service.ts",
      "autonomyTier": 1,
      "hypothesis": "Derive claude assistant/tool durations from transcript timestamps to eliminate unmeasured spans.",
      "expectedDelta": { "unmeasuredToolCalls": -100 },
      "evidenceRef": "docs/report/2026-12-17-history-anatomy.md"
    }
  ]
  ```
- **Consult memory and active proposals first.** Read `.spur/run/<runId>-sim-memory.json` (the `spur workflow memory
  --json` capture the enrich stage makes) and do not emit an item whose `(findingKey, targetPath)`
  is inside an active cooldown or whose hypothesis already failed there. Emitting it anyway needs a
  distinctly new hypothesis plus `overrideHypothesis: true`; a verbatim retry is
  `sim-repeat-negative` and a cooled-down target is `sim-cooldown`, both of which the ingest reports
  back as suppressed. If `.spur/run/<runId>-active-proposals.json` is present, reuse the existing
  `findingKey` for recurring issues instead of minting near-duplicate keys.
- **Never hand-write the ledger.** Only `spur workflow proposal-ingest --file <sidecar> --json`
  persists an item (the workflow runs it after publication and never gates on it). A sidecar that
  fails validation, or a run with no sidecar at all, still publishes the report.

### Report-only advisories (0680 R5)

Section 10 is the standing home for observations that inform workflow hygiene but must never
trigger automatic interruption: repeated identical tool-and-argument signatures are surfaced
here with their repetition counts, proposing at most human-decided process changes. Nothing in
this section may drive automated behavior.

### Run-cost reporting (0680 R6)

Performance analysis states what the run itself cost: per-pairing `totalCostUsd` /
`meanDurationMs` figures flow from the pairing analytics fold (0679 repaired the payload
paths), so chained `agent.run` stages are reportable instead of "~unknown". Where no cost
signal exists for a pairing it renders `not available`, never zero.

Performance analysis also cites `protocolUsage` (task 1398): per-tool MCP calls, failures,
failure rate, nearest-rank p50/p95 over measured `durationMs` and a `durationUnmeasured` count
(a row with no numeric duration is counted there, never treated as 0), plus per-resource reads,
per-actor call attribution (`unknown` when the shared bearer hides the agent), the A2A intake
split (`received` / `replayed` / `conflict` / `cancelled`) and bearer refusals by surface and
reason. An empty window renders `not available (no protocol events in window)` — never zeros.
A report whose artifact carries no `protocolUsage` reports that absence in section 6 (Telemetry
gaps); it is a gap, not a clean bill of health.

## Projected candidates — section 9 (environment lens, task 0686)

Section 9 (Workflow and process improvements) stays additive report grammar: unprojected numbered
prose remains valid and gains no required fields. A candidate **projected** through the
[environment-improvement lens](../../../references/environment-lens.md) is a bullet beginning with
a backticked stable key (retro name in `<signal>` or owner surface, closed category first — e.g.
`workflow:agents-md:navigation`) and carries a **source finding** plus the four bold remediation
fields. The source finding is mandatory and must name a key declared in section 4; an illustrative
example is never an observation to copy into a report:

```text
- `workflow:agents-md:navigation` — **source finding:** `workflow:history-anatomy:observed-navigation`.
  **owner surface:** `AGENTS.md` see_also. **expected impact:** shorter file hunt.
  **verification method:** subsequent daily report key `resolved` or absent.
  **reversibility:** revert the pointer.
```

A projected candidate with no cited section-4 finding fails the structure gate
(`projected-candidate-without-source-finding:<key>`).
Reports remain proposal-only: no applied change, no diff, and no command the report claims to have run.

## Evidence ledger

The final section lists, for every finding, the artifact anchor(s) and any cited `file:line`,
so a reader can verify the report's claims against the evidence plane.

Every row MUST name the artifact path in backticks — the deterministic structure gate's
`evidence-claim-without-anchor` check matches `` `[^`]+\.(md|ts|json)` `` or a
`path:line` — never a bare `current`/`baseline` label. Write each anchor as:

```text
`telemetry:history-analyze:duration-coverage-gap` | `.spur/run/<runId>-history-anatomy-current.json` — `#/warnings/0`, `#/derived/timeDecomposition`, `#/stepSupport`
```

## Truthfulness invariants

- `not available` is the true rendering for an unsupported dimension, never a masked gap.
- `not comparable` is the true rendering for an unsupported comparison, never a computed delta.
- No bounded leaderboard length is presented as a population total (see 0657 / ADR-080: the
  coverage section reads `artifact.population` and renders `top N of M`).

## Engineering failure clusters (`artifact.failureClusters`, task 1622)

`history analyze` folds deterministic engineering failure clusters over the project SQLite planes into
the additive top-level `failureClusters[]` field (absent on pre-1622 artifacts and on narrowed
selectors — a session/tool/source/model/skill/run/task selector omits the fold with a warning rather
than widening). Each cluster carries:

| Field | Meaning |
| --- | --- |
| `key` | Canonical cluster key `<category>:<owner-surface>:<tool-or-stage>:<signature-hash>` (`category` = `workflow` / `rule` / `telemetry`). |
| `errorSignature` | Redacted, bounded normalized failure label (`normalizeFailureSignature`). |
| `ownerSurface` / `toolOrStage` | Workflow name, rule id or tool name, and the link kind / action stage / evaluator. |
| `count` | Distinct failure events (native row identity deduplicated; clusters need `count >= 2`). |
| `failingRunIds` / `passingRunIds` | Up to three actual workflow run ids (failing) and contrastive passing run ids from the same producer/owner/stage — bounded, never fabricated (native rule runs and tool calls appear only in the typed refs). |
| `failureRefs` / `passingRefs` | Typed refs `{ kind: workflow-run \| rule-run \| tool-call, id }`. A failed workflow run also carries `reason` when one was recorded (redacted, at most 300 characters); quote it instead of guessing a cause. |
| `firstSeen` / `lastSeen` | Deterministic window bounds of the events. |
| `truncated` | Producer row cap or top-cluster cap was reached. |

Enrich cites the canonical `key` and anchors the artifact evidence as
`.spur/run/<runId>-history-anatomy-current.json#failureClusters/<key>` when a cluster drives a
finding or a remediation option. A missing optional source table or a capped read is reported in the
artifact `warnings` (`code: failure-clusters`) — never rendered as an exact zero.
