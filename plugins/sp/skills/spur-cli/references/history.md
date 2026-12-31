---
name: spur-cli-history
description: "spur-cli noun reference: operate `spur history` to import coding-agent transcripts, aggregate versioned forensic artifacts, render an artifact without database access, or run the checkpoint-resumed daily pipeline."
see_also:
  - spur-cli
---

# spur history - local forensic analytics

`spur history` is the local history data plane: import transcripts into SQLite, aggregate a
versioned artifact, render that artifact, or run the daily composition. Command registration and
CLI guards live in `apps/cli/src/commands/history/` (`registerHistoryCommand` in `index.ts`, one file per verb); payload contracts
live in `packages/app/src/services/history-service.ts` (`FanOutResult`, `DailyResult`,
`HistoryService`, `runHistoryReport`) and `packages/domain/src/analytics/artifact.ts`
(`HistoryArtifact`).

## Verb map

<!-- generated:inventory:noun:history -->
| Verb | Purpose | Key flags |
| --- | --- | --- |
| `analyze` | Aggregate imported history with SQL and write a versioned JSON artifact (Q1-Q10 forensic query set). | `--json` `--json-envelope` `--out` `--run` `--session` `--since` `--source` `--task` `--top` `--until` |
| `anatomy-assert-clean` | *Plumbing (hidden).* history-anatomy cache op (ADR-079): assert-clean --baseline <porcelain> [--expect <path>]... — fail on undeclared writes Exit: 0 ok, 1 usage or op failure. | — |
| `anatomy-check` | *Plumbing (hidden).* history-anatomy cache op (ADR-079): check <report.md> [--artifact <current.json>] [--baseline <baseline.json>] [--proposals <path>] [--sim-memory <path>] — report-contract structure gate (PASS/FAIL) Exit: 0 ok, 1 usage or op failure. | — |
| `anatomy-paths` | *Plumbing (hidden).* history-anatomy cache op (ADR-079): paths --out <env> [--skill-dir d] ... — resolve the run paths into an env file Exit: 0 ok, 1 usage or op failure. | — |
| `anatomy-probe` | *Plumbing (hidden).* history-anatomy cache op (ADR-079): probe --artifact a --target t ... — cache disposition + provenance Exit: 0 ok, 1 usage or op failure. | — |
| `anatomy-publish` | *Plumbing (hidden).* history-anatomy cache op (ADR-079): publish <candidate.md> <target.md> — atomic publish Exit: 0 ok, 1 usage or op failure. | — |
| `anatomy-refresh` | *Plumbing (hidden).* history-anatomy cache op (ADR-079): refresh --report r --out o — refresh a cache-hit report Exit: 0 ok, 1 usage or op failure. | — |
| `anatomy-stamp` | *Plumbing (hidden).* history-anatomy cache op (ADR-079): stamp --candidate c --provenance p --out o — stamp provenance frontmatter Exit: 0 ok, 1 usage or op failure. | — |
| `daily` | Run-once daily pipeline: import-all (fan-out, per-source isolation) → analyze → write artifact → prune reports older than 90 days (task 0470 R6). Import uses checkpoint resume, so a missed night self-heals on the next run with no gap and no double-count. | `--json` `--json-envelope` `--mode` `--root` `--since` `--source-timeout` `--until` |
| `import` | Import agent conversation JSONL. `--source all` fans out across all sources with per-source failure isolation (task 0470). A single source is the n=1 case of the same contract — never two import paths. For one session's evidence, use `--file`; a full replay can exceed the per-source budget. | `--capability-origin` `--dry-run` `--file` `--json` `--json-envelope` `--mode` `--root` `--source` `--source-timeout` |
| `report` | Render a previously-generated history artifact as a spend + forensic report. Never opens the database — pure renderer of the analyze JSON. --task / --top narrow the already-loaded artifact client-side (0564 R3). | `--json` `--json-envelope` `--mode` `--task` `--top` |
| `reset` | *Plumbing (hidden).* Destructively wipe every history_* table: normalized rows, per-source ETL, board rollups, daily stats, and importer checkpoints/ledger. Requires --yes. Task corpus and run provenance (task_run_links) are untouched; a full `spur history import` rebuilds everything. | `--json` `--json-envelope` `--yes` |
| `status` | Read-only history ledger readiness (read-only; never creates or migrates the project database). | `--json` `--json-envelope` |
| `summary` | Generate the day’s Markdown summary and write it to docs/daily/summary_<YYYYMMDD>.md (or --output). Prompts for learnings / issues / pending unless SP_DAILY_SUMMARY_NO_PROMPT=1 (non-TTY stdin supplies the three answers as lines). Exit: 0 written, 1 generation failed. | `--all-projects` `--date` `--dry-run` `--no-ccusage` `--no-git` `--output` |
| `timeline` | Read the active host transcript read-only (CLAUDE_CODE_SESSION_ID under ~/.claude/projects, PI_SESSION_FILE, CODEX_SESSION_ID, or --transcript) and print one JSON timeline: a segment per operator prompt, optional --group stages, and totals. No transcript → {"available":false,...}, exit 0. Exit: 0 timeline (or unavailable), 2 invalid --group or unreadable transcript. | `--group` `--json` `--transcript` |
<!-- /generated:inventory:noun:history -->

Every JSON-capable verb also advertises `--json-envelope`; use the facade's machine-output contract.

## `import` - isolated fan-out

```bash
spur history import --source all --dry-run --json
spur history import --source codex --mode incremental --json
spur history import --source codex --file session.jsonl --mode force-file --json
```

- `--source all` and a single source use the same per-source fan-out path. A failed/timed-out source
  does not abort its siblings.
- Modes are `incremental`, `full`, and `force-file`. `--file` with the default `all` source is a
  usage error. `--file --mode full` requires `--dry-run`; use `force-file` for a real single-file
  write.
- JSON contains `entries`, `warnings`, `exitCode`, and CLI/importer `provenance`. Record that
  provenance for any real-data validation. **When developing Spur itself**, invoke the source-local
  CLI (`bun run apps/cli/src/index.ts history import …`) instead of a global `spur` that may be a
  stale published bundle; in every other project the installed `spur` is the CLI.
- Exit `0` when every source is clean/empty, `2` for a mixed failure or any degraded source, and `1`
  when all sources fail. CLI usage guards also exit `1` on this noun.

## `analyze` - artifact writer

`analyze` performs SQL aggregation over imported history and writes a stable, versioned
`HistoryArtifact`. Selectors combine with AND. `--top` bounds leaderboards, not totals. `--out`
overrides the dated report path; otherwise the service writes under `.spur/reports/history/` and
updates `latest.json`. Human mode renders a summary; `--json` emits the artifact. Diagnostic
consumers should pass a unique run-scoped `--out` path and give that same path to `report`; the
pointer is a convenience resolver, not evidence identity. Retain the artifact's `selector`,
`spurVersion`, `schemaVersion`, `coverage`, and import provenance with the report.

## `report` - pure artifact renderer

`report` never opens the database. It reads an explicit artifact or the `latest.json` pointer,
validates the schema version, optionally narrows the loaded artifact with `--task` / `--top`, and
renders `default` or `forensics` mode. Unknown modes, invalid `--top`, missing/mismatched task
dimensions, missing artifacts, and schema mismatches exit `1` instead of silently widening output.

## `daily` - run-once composition

`daily` runs incremental import-all, analyze, artifact write, and report-directory pruning in one
process. `--since` / `--until` scope analysis only, not import. Checkpoints make a missed run resume
without double-counting. The result carries `{ fanOut, artifact, pruned, coverage, reportPath? }`;
its exit code is the fan-out exit code. `--mode` adds a rendered sidecar after analysis.

For the full artifact and data-plane contracts, use `docs/04_DESIGN.md` history sections and
`docs/design/history-data-processing.md`; do not infer fields from rendered prose.
