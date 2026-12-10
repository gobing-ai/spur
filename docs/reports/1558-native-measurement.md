# Task 1558: CLI-first native measurement

The complete installed-Codex comparison is **unqualified**. All eight tasks landed, but the
parallel/serial ratio and orchestration-overhead targets were missed. This receipt does not itself
permit task completion; task 1558 owns any explicit operator-approved scope decision.

| Measure | Observed | Frozen target |
| --- | ---: | ---: |
| Serial wall time | 793,614.784 ms | Measured |
| Parallel wall time | 501,608.208 ms | Measured |
| Parallel / serial | 0.632055 | ≤ 0.60 |
| Orchestration overhead | 17.01% | < 5% |
| Full gates per landed task | 1 | ≤ 1.2 |
| Median input tokens, native-window scoped | 825,385 | Finite and positive |
| Linear landings | 4 serial + 4 parallel | Complete workload |

Source: [native receipt](fleet-perf-batch-2026-12-09.json). This is one paired trial, using the
installed Codex 0.174.0 and observed `gpt-6.1-sol`, with the original workload, settings/provenance
rules and qualification thresholds. `measurementError` is null; the negative result is a measured
miss, not missing evidence. The qualifier returns nonzero. No universal speed claim follows.

The parallel native intervals leave approximately 85 seconds outside accepted agent execution:
8 seconds initially, 36 between waves and 41 at the tail. These are observed gaps, not a proven
root cause or permission to reorder integration, skip gates or extend native execution intervals.

## Attribution repairs

Codex stores sessions from different workspaces under one shared root. Session observation now
excludes transcripts whose `session_meta` record has an absolute cwd identifying another workspace,
using canonical paths.
Unknown metadata remains a candidate and ambiguity stays unresolved. The real comparison retained
exact session links for every run, including native-ID resume across successive member tasks.

The CLI interval collector uses paired native `task_started` / `task_complete` timestamps and turn
IDs within the claimed execution window. It rejects missing or ambiguous boundaries. Token and
model observations come from exact history links restricted to that interval, so resuming one
session does not repeat its whole-session token total for every task.

The original measurement used whole-session token totals. After execution, the corrected query
re-scored the same retained history through the existing qualifier. The comparison's native times,
intervals, identities, gate executions, landings, workload, provenance and thresholds did not
change. The application runtime fingerprint was also unchanged. Both original failed Claude
receipts and their retained raw copies remained byte-identical.

Reproducible local evidence is retained in `.spur/run/1558-real-batch-native-initial.json`,
`1558-token-attribution-corrections.json`, `1558-measured-runtime-fingerprint.json`,
`1558-preserved-negative-receipts.json` and `1558-rescore-native-batch.ts`. Failure-first executable
regressions live in `scripts/commands/fleet-e2e-perf.test.ts` and
`packages/app/tests/services/run-session-observer.test.ts`.

## Optional warm comparison and repetition

The comparison predates subsequent deadline handoff and metadata-validation repairs: Spur now
forwards the executor's effective timeout to the injected SDK turn, and the observer leaves
non-metadata or relative-cwd records ambiguous. The receipt retains its original source provenance;
it is not a post-repair performance measurement. A real pool/action/replay-process regression
verifies the handoff separately in
`packages/app/tests/workflow/codex-warm-work-item.heavy.test.ts`.

The installed Codex 0.174.0 is outside the SDK App Server driver's qualified version 0.164.0.
The optional native warm comparison is unavailable; no historical binary, version spoofing or
qualification bypass was used. Replay-process warm tests certify action/correlation contracts,
not installed-agent warm performance or live native approval equivalence.

Repeat the complete comparison with the existing producer:

```sh
bun scripts/spur-dev.ts fleet-e2e --perf --trials 1 --real-agents --agents codex --modes batch --keep
```

The producer now collects native-window token/model facts directly. A fresh run has its own native
durations and may still miss the unchanged targets. Code-gate receipts and the task's shipping
decision are recorded in task 1558, independently of performance qualification.
