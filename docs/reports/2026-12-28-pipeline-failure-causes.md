# Pipeline failure causes — wrapup-pipeline and task-pipeline (through 2026-12-28)

Read-only analysis of every failed `wrapup-pipeline` and `task-pipeline` run in two windows.

- **Data source:** `/Users/robin/xprojects/spur-new/.spur/spur.db`, opened read-only as
  `file:/Users/robin/xprojects/spur-new/.spur/spur.db?mode=ro` (URI `mode=ro`); no row was changed.
  Run logs were read from `/Users/robin/xprojects/spur-new/.spur/memory/runs/`.
- **Baseline window:** `2026-12-01T00:00:00Z` through `2026-12-22T23:59:59Z` (query bound
  `< 2026-12-23T00:00:00Z`).
- **Later window:** from `2026-12-23T00:00:00Z` through the query cutoff
  `< 2026-12-29T00:00:00Z`; the newest in-scope run in the database is `2026-12-26T17:23:22Z`.
- **Query rerun:** see [Rerun command](#rerun-command). The query outputs below were produced by the
  same SQL text and matched a direct count of the `runs` table before the report was written.

## Method and definitions

- **Pipelines in scope:** `wrapup-pipeline` and `task-pipeline` only.
- **Failed run:** `runs.status = 'failed'`. The engine stores operator-cancelled and approval-denied
  runs with `status = 'failed'` and `terminal_reason = 'cancelled'`; those are reported as
  `cancelled @ <state>` and called out as cancellations, not gate rejections.
- **Dry runs excluded:** a run is dry when `json_type(metadata_json, '$.dryRun') = 'true'`. Dry runs
  are excluded from every total and cause count; the five excluded dry-run ids are listed below.
- **Test-fixture runs listed separately:** runs whose `metadata_json.definitionSource.workdir` is a
  temp directory (`%/T/spur-%` on macOS or `/tmp/spur-%`). These are the three `spur-1249-*`
  fixture runs from `packages/app/tests/workflow/wrapup-pipeline-e2e.test.ts`; they are excluded
  from the live totals and listed in their own table. This is why the raw live wrapup count of
  60 runs / 24 failures includes the fixture failed run, while the non-fixture table reports
  57 runs / 23 failures (baseline 49 total / 18 failed; later 8 total / 5 failed).
- **Timestamp normalization:** `runs.started_at` mixes ISO text and integer epoch values (seconds
  below `100000000000`, milliseconds otherwise); the query normalizes both to UTC ISO text.
- **Failing state:** the `from_state` of the transition whose `to_state = 'failed'`; for a cancelled
  run that never reached `failed`, the last `to_state` entered; then the last `workflow_states`
  state as a fallback. For a normal failed run this is the state that failed, not the terminal
  `failed` state itself.
- **Cause bucket (query):** `terminal_reason || ' @ ' || failing_state`. This is the coarse bucket
  the single query groups by; the per-run tables give the finer cause from stored transitions,
  action output, and run logs.
- **Rejection correct?** `Yes` means the failure enforced a real gate/check/guard (real inventory
  drift, real review failure, or a genuine prerequisite); `N/A` means it was not a gate rejection
  (operator cancel, dispatch/config failure, or harness input error); `Unverified` means the
  failing check log is gone and correctness cannot be confirmed from stored output.
- **Logs gone:** a run's `.spur/memory/runs/<run-id>.md` log is missing when its worktree was
  removed. Of the 43 live non-fixture failed runs, 16 have no log file. Causes for 12 of those are
  still evidenced by stored `action_runs` output, `metadata_json`, or `.spur/run` artifacts; the
  four task-pipeline gate failures (`7af34be8-153d-4056-8509-d87b376d2b5b`,
  `db3d9925-59c5-4d21-ae94-9a16e5781f8d`, `502cbc1d-6005-4df3-8dae-980dcec05c4b`,
  `2fae51a6-a323-40e6-9737-a682f604a833`) store only the summary `light gate FAIL (...)` and their
  gate logs lived in removed worktrees, so their finer cause is **unrecoverable (log gone)**.

## Read-only query

```sql
WITH norm AS (
  SELECT r.id, r.workflow_name, r.status, r.terminal_reason, r.metadata_json, r.started_at,
    CASE typeof(r.started_at)
      WHEN 'integer' THEN CASE
        WHEN r.started_at < 100000000000
          THEN strftime('%Y-%m-%dT%H:%M:%SZ', r.started_at, 'unixepoch')
        ELSE strftime('%Y-%m-%dT%H:%M:%SZ', r.started_at / 1000, 'unixepoch') END
      ELSE strftime('%Y-%m-%dT%H:%M:%SZ', replace(replace(r.started_at, 'T', ' '), 'Z', ''))
    END AS started_iso
  FROM runs r
  WHERE r.workflow_name IN ('wrapup-pipeline', 'task-pipeline')
),
scoped AS (
  SELECT n.id, n.workflow_name, n.status, n.terminal_reason,
    CASE WHEN json_type(n.metadata_json, '$.dryRun') = 'true' THEN 1 ELSE 0 END AS is_dry,
    CASE WHEN coalesce(json_extract(n.metadata_json, '$.definitionSource.workdir'), '') LIKE '%/T/spur-%'
           OR coalesce(json_extract(n.metadata_json, '$.definitionSource.workdir'), '') LIKE '/tmp/spur-%'
         THEN 1 ELSE 0 END AS is_fixture,
    COALESCE(
      (SELECT tr.from_state FROM transition_runs tr
        WHERE tr.run_id = n.id AND tr.to_state = 'failed'
        ORDER BY tr.created_at DESC, tr.rowid DESC LIMIT 1),
      (SELECT tr.to_state FROM transition_runs tr
        WHERE tr.run_id = n.id
        ORDER BY tr.created_at DESC, tr.rowid DESC LIMIT 1),
      (SELECT ws.state FROM workflow_states ws
        WHERE ws.run_id = n.id
        ORDER BY ws.rowid DESC LIMIT 1),
      '(unknown)') AS failing_state
  FROM norm n
  WHERE n.started_iso >= :win_from AND n.started_iso < :win_to
),
live AS (
  SELECT * FROM scoped WHERE is_dry = 0 AND is_fixture = 0
),
failed AS (
  SELECT workflow_name, id, failing_state,
    coalesce(nullif(terminal_reason, ''), '(none)') || ' @ ' || failing_state AS cause_bucket
  FROM live WHERE status = 'failed'
)
SELECT workflow_name AS pipeline, 'pipeline' AS level, '(all)' AS cause,
       SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_runs,
       COUNT(*) AS total_runs
FROM live GROUP BY workflow_name
UNION ALL
SELECT f.workflow_name, 'cause', f.cause_bucket,
       COUNT(*) AS failed_runs,
       (SELECT COUNT(*) FROM live l WHERE l.workflow_name = f.workflow_name) AS total_runs
FROM failed f
GROUP BY f.workflow_name, f.cause_bucket
ORDER BY pipeline, level DESC, failed_runs DESC, cause;
```

### Baseline query output (2026-12-01 through 2026-12-22)

```text
   pipeline       level               cause             failed_runs  total_runs
---------------  --------  ---------------------------  -----------  ----------
task-pipeline    pipeline  (all)                                 12         115
task-pipeline    cause     failed-check @ gate                    4         115
task-pipeline    cause     cancelled @ implement                  2         115
task-pipeline    cause     cancelled @ review                     2         115
task-pipeline    cause     failed-agent @ implement               2         115
task-pipeline    cause     failed-check @ remediate               1         115
task-pipeline    cause     retry-exhausted @ review               1         115
wrapup-pipeline  pipeline  (all)                                 18          49
wrapup-pipeline  cause     failed-check @ doc-tripwire           14          49
wrapup-pipeline  cause     failed-check @ task-resolve            2          49
wrapup-pipeline  cause     cancelled @ doc-sync                   1          49
wrapup-pipeline  cause     failed-check @ doc-sync                1          49
```

### Later query output (2026-12-23 through 2026-12-28)

```text
   pipeline       level               cause             failed_runs  total_runs
---------------  --------  ---------------------------  -----------  ----------
task-pipeline    pipeline  (all)                                  8          33
task-pipeline    cause     retry-exhausted @ review               4          33
task-pipeline    cause     failed-agent @ implement               2          33
task-pipeline    cause     cancelled @ escalate                   1          33
task-pipeline    cause     cancelled @ implement                  1          33
wrapup-pipeline  pipeline  (all)                                  5           8
wrapup-pipeline  cause     failed-check @ doc-tripwire            3           8
wrapup-pipeline  cause     cancelled @ doc-sync                   1           8
wrapup-pipeline  cause     failed-check @ doc-sync                1           8
```

### Totals and rates

| Window | Pipeline | Failed | Total | Failure rate |
| --- | --- | ---: | ---: | ---: |
| Baseline 2026-12-01..2026-12-22 | task-pipeline | 12 | 115 | 10.4% |
| Baseline 2026-12-01..2026-12-22 | wrapup-pipeline | 18 | 49 | 36.7% |
| Later 2026-12-23..2026-12-28 | task-pipeline | 8 | 33 | 24.2% |
| Later 2026-12-23..2026-12-28 | wrapup-pipeline | 5 | 8 | 62.5% |

The baseline + later totals match the direct count: task-pipeline 148 live non-fixture runs
(20 failed), wrapup-pipeline 57 live non-fixture runs (23 failed), plus 5 dry runs (3 task,
2 wrapup) excluded and 3 wrapup test-fixture runs (2 done, 1 failed) listed separately.

## Baseline failed runs (18 wrapup, 12 task)

Finer causes below come from recorded transitions, `action_runs` stored output, run metadata, and
the run log when present. `Log` says `present` or `gone` (missing `.spur/memory/runs/<id>.md`).

### Baseline wrapup-pipeline failures (18)

| Run id | Started (UTC) | Failing state | Cause (finer) | Log | Rejection correct? |
| --- | --- | --- | --- | --- | --- |
| `db714ef1-5a34-4578-a8f6-6bfb9cc009fb` | 2026-12-01 17:11 | task-resolve | `tasks` input rejected: expected JSON array of canonical four-digit WBS, got scalar (`wrapup-drift-probe` failed safe) | gone — stored output | Yes — input validation |
| `baf4a6ff-1551-4476-bbb6-42fdf82d1e12` | 2026-12-01 17:12 | doc-sync | doc-supersession failed: `adr-supersession.test.ts` G72 R4 — superseded team-mode design still linked from the design index | gone — stored output | Yes — real doc drift |
| `cb0b84b0-50fe-4439-995a-6cecba5141cb` | 2026-12-02 06:35 | doc-tripwire | test-lanes manifest missing spawning file `apps/cli/tests/commands/feature/verify.test.ts` | gone — stored output | Yes — real drift (avoidable inventory gap) |
| `4d3778f0-6406-44c6-824a-ba48e84598e2` | 2026-12-03 08:53 | doc-tripwire | test-lanes manifest missing heavy file `packages/app/tests/workflow/decide.heavy.test.ts` | gone — stored output | Yes — real drift (avoidable inventory gap) |
| `baf27114-abb3-4428-b3fa-314323f7e16d` | 2026-12-05 07:09 | doc-tripwire | test-lanes manifest missing spawning files `improvement-code-latency-e2e.test.ts`, `improvement-structured-prompt-e2e.test.ts` | gone — stored output | Yes — real drift (avoidable inventory gap) |
| `ee9e6774-143c-41e6-bf8c-69bba4de2fad` | 2026-12-05 17:42 | doc-tripwire | test-lanes manifest absent/invalid (`config/test-lanes.json` missing; `heavy[30].lane` not a string) | gone — stored output | Yes — real drift (avoidable inventory gap) |
| `b29fd98f-31e7-49f5-bea9-ec855bd0173b` | 2026-12-14 16:55 | doc-tripwire | test-lanes manifest missing spawning files `apps/cli/tests/commands/task/verdict.test.ts`, `verification-evidence-evaluation.e2e.test.ts` | gone — stored output | Yes — real drift (avoidable inventory gap) |
| `9d63e17c-06c7-42ed-a652-d8bf37508c10` | 2026-12-14 23:39 | doc-tripwire | a94 shipped-surface: `plugins/sp/skills/spur-cli/SKILL.md` invokes repository aliases `mcp-agent-interop`, `reference-inventory-check` | gone — stored output | Yes — real drift (avoidable inventory gap) |
| `3b852349-0aee-4dc4-8f22-2d3859159005` | 2026-12-18 00:17 | doc-tripwire | test-lanes manifest missing spawning file `packages/app/tests/rules/builtin-evaluators.test.ts` | present | Yes — real drift (avoidable inventory gap) |
| `800c856a-9c2e-4662-8ff7-f2a4cc0f74a6` | 2026-12-19 03:20 | doc-tripwire | test-lanes manifest missing heavy file `apps/web/tests/settings-tabs.heavy.test.ts` | present | Yes — real drift (avoidable inventory gap) |
| `b7987f63-b9fa-4da8-8dd0-2171d7113f26` | 2026-12-20 00:20 | doc-tripwire | test-lanes manifest missing spawning files `apps/server/tests/modules/settings/status-parity.test.ts`, `packages/app/tests/settings/noun-status.test.ts` | present | Yes — real drift (avoidable inventory gap) |
| `52488ad2-3bca-4c84-9307-96bf11b89bac` | 2026-12-20 20:00 | doc-tripwire | test-lanes manifest missing spawning files `d67-verification-baseline.test.ts`, `verify-pipeline.test.ts` | present | Yes — real drift (avoidable inventory gap) |
| `1dd6aaf7-29d8-41f5-82ed-b82e51b75c2b` | 2026-12-20 20:32 | doc-sync | cancelled by operator (`spur workflow cancel`) during doc-sync agent run | present | N/A — operator cancel |
| `3b7bdf63-e52b-46a0-8d30-ca521a25188c` | 2026-12-20 21:58 | doc-tripwire | test-lanes manifest missing spawning file `packages/app/tests/services/quality-gate-fixall-baseline.test.ts` | present | Yes — real drift (avoidable inventory gap) |
| `bb74a7a2-6963-4cc2-acd2-b8d1c51ce9e9` | 2026-12-20 23:07 | doc-tripwire | test-lanes manifest missing spawning files `dogfood/workflow-cli.test.ts`, `dogfood-pipeline.test.ts` | present | Yes — real drift (avoidable inventory gap) |
| `581f638a-b243-4015-a6cf-868a1ef881c7` | 2026-12-21 03:42 | doc-tripwire | test-lanes manifest missing spawning files `refactor-run-branches.test.ts`, `refactor-pipeline.test.ts` | present | Yes — real drift (avoidable inventory gap) |
| `33f73f8a-9b76-4a76-a630-0d1aa0e26746` | 2026-12-21 20:53 | task-resolve | harness invocation defect: `.spur/bin/spur` missing (`No such file or directory`), mode capture failed | present | N/A — harness/invocation defect |
| `9b48c2b5-9124-4f57-8c24-b08c805fab7b` | 2026-12-21 23:34 | doc-tripwire | test-lanes missing spawning file `apps/cli/tests/config/shipped-config-alignment.test.ts`; changelog-confidence L1503 states HIGH but anchors support LOW (`apps/web/src/modules/search/index.tsx:144`) | present | Yes — real drift (avoidable inventory gap) |

### Baseline task-pipeline failures (12)

| Run id | Started (UTC) | Failing state | Cause (finer) | Log | Rejection correct? |
| --- | --- | --- | --- | --- | --- |
| `0d82fa0e-43eb-46c3-8c53-caa27546d91d` | 2026-12-02 03:47 | implement | cancelled by operator (`spur workflow cancel`) during implement | gone — metadata `staleReason` | N/A — operator cancel |
| `7af34be8-153d-4056-8509-d87b376d2b5b` | 2026-12-03 22:54 | gate | **unrecoverable (log gone)**: light gate FAIL (46 changed files, 10 checks); gate log in removed worktree absent, stored output has no failing-check detail | gone | Unverified — log gone |
| `052d7630-14b7-40a4-bcbb-b4e3fe8835bb` | 2026-12-05 16:57 | review | 3 review verdicts FAIL (5 requirements, 2 checks); blocking R5/AC5 requires an operator-configured bridge/model; repair reports no lint/type/test defect to fix; retries exhausted | gone — stored verdicts + `.spur/run` artifacts | Yes — review rejection correct; avoidable retry burn |
| `db3d9925-59c5-4d21-ae94-9a16e5781f8d` | 2026-12-05 17:11 | gate | **unrecoverable (log gone)**: light gate FAIL (24 changed files, 10 checks); no failing-check detail stored | gone | Unverified — log gone |
| `502cbc1d-6005-4df3-8dae-980dcec05c4b` | 2026-12-05 17:28 | gate | **unrecoverable (log gone)**: light gate FAIL (31 changed files, 14 checks); no failing-check detail stored | gone | Unverified — log gone |
| `2fae51a6-a323-40e6-9737-a682f604a833` | 2026-12-07 00:51 | gate | **unrecoverable (log gone)**: light gate FAIL (15 changed files, 8 checks); no failing-check detail stored | gone | Unverified — log gone |
| `4cb8e808-401c-40ae-8bb7-81666a7ef1d9` | 2026-12-13 20:34 | implement | fleet work-item failed: member run `d10da355-b30d-42a1-adac-d0d1b4cc03bc` dispatch blocked — executor `pi-dsv4.1-flash-opencode` cannot satisfy `processSpawn` (actual unknown, unattested) | gone — stored member output | N/A — config/harness defect (avoidable) |
| `integrations-fleet-1574-preflight` | 2026-12-13 20:44 | implement | fleet preflight dispatch blocked — same capability attestation failure: `pi-dsv4.1-flash-opencode` lacks attested `processSpawn` | gone — metadata `failureReason` | N/A — config/harness defect (avoidable) |
| `452f33b3-d1fa-41a9-8165-bff4b7d8a810` | 2026-12-17 23:59 | remediate | review verdict PARTIAL (3 requirements, 0 checks) routed to remediation; guard rejected repair: task `mutationPolicy: none` vs run `code` forbids automatic code repair | present | Yes — policy guard upheld; review not certified |
| `c6acef0a-7400-4dfd-b819-f408b23eadee` | 2026-12-18 00:19 | implement | cancelled by operator (`spur workflow cancel`) during implement | present | N/A — operator cancel |
| `dfc96029-49a5-4d43-b8ee-262967a897b0` | 2026-12-21 18:28 | review | review verdict FAIL (7 requirements, 3 checks); approval decision denied (`__hitlAnswer = no`) → terminal `cancelled` | present | Yes — review rejection; operator denial |
| `d4aeb52a-bf98-4b76-99b2-fabbc79b9638` | 2026-12-21 20:10 | review | review verdict FAIL (7 requirements, 3 checks); approval decision denied (`__hitlAnswer = no`) → terminal `cancelled` | present | Yes — review rejection; operator denial |

Baseline finer-cause roll-up: wrapup — 13 stale test-lanes manifest, 1 shipped-surface repo alias,
1 adr-supersession drift, 1 malformed task-list input, 1 missing `spur` binary, 1 operator cancel;
task — 4 unrecoverable light-gate failures, 2 fleet capability-attestation blocks, 2 operator
cancels, 2 review FAIL + approval denials, 1 review PARTIAL blocked by `mutationPolicy: none`,
1 review FAIL retry-exhausted on an external prerequisite.

## Later failed runs (5 wrapup, 8 task)

### Later wrapup-pipeline failures (5)

| Run id | Started (UTC) | Failing state | Cause (finer) | Log | Rejection correct? |
| --- | --- | --- | --- | --- | --- |
| `10fc5d63-72e2-47ff-8b09-9fbbc8c21d48` | 2026-12-23 02:18 | doc-sync | cancelled by operator (`spur workflow cancel`) during doc-sync agent run | present | N/A — operator cancel |
| `5143cee5-456f-4e81-b03c-60b43a44acb4` | 2026-12-25 00:35 | doc-tripwire | a94 script-ownership report missing new scripts `scripts/commands/g94-auth-retirement-lane.ts`, `peer-auth-lane-harness.ts`, `peer-auth-lane.ts` | present | Yes — real drift (avoidable inventory gap) |
| `95253814-26cf-405a-a2f2-e67e4d96f281` | 2026-12-25 00:42 | doc-sync | doc-sync-scope and doc-supersession failed closed: retired server auth keys in `/Users/robin/.config/spur/config.yaml` (`server.mcp.authEnv`, `server.a2a.authEnv`) | present | Yes — fail-closed on invalid host config (avoidable) |
| `bf6107d8-a79e-4bc7-b7a2-7c2b3fdbccaa` | 2026-12-25 05:14 | doc-tripwire | changelog-confidence L23 states HIGH but anchors support LOW (`McpReadiness.tsx:19`, `A2aMembers.tsx:146`); a94 script-ownership missing `scripts/commands/spawn-exit-race.heavy.test.ts` (doc-sync agent also logged capability-denied for unattested `minimax`, workflow continued) | present | Yes — real drift (avoidable inventory gap) |
| `cbfa5502-bcb7-429c-8c56-bef9da05d6a4` | 2026-12-25 05:15 | doc-tripwire | changelog-confidence L23 states HIGH but anchors support LOW (`McpReadiness.tsx:19`, `A2aMembers.tsx:146`); a94 script-ownership missing `scripts/commands/spawn-exit-race.heavy.test.ts` | present | Yes — real drift (avoidable inventory gap) |

### Later task-pipeline failures (8)

| Run id | Started (UTC) | Failing state | Cause (finer) | Log | Rejection correct? |
| --- | --- | --- | --- | --- | --- |
| `45cf6f6a-eecc-4309-9600-94c583bb976b` | 2026-12-23 01:30 | review | 3 review verdicts PARTIAL (5 requirements); gate PASS each cycle; each repair attempt received one review anchor; review never certified; retries exhausted | present | Yes — review rejection correct; avoidable retry burn |
| `bdc2e17a-5ea3-4c6c-95e3-7152e28e5ca5` | 2026-12-23 02:03 | review | 3 review verdicts PARTIAL (5 requirements, 0 checks); gate PASS each cycle; repair findings 5 anchors first attempt then empty; retries exhausted | present | Yes — review rejection correct; avoidable retry burn |
| `aecd3219-748d-423a-8afa-05f0dcbed645` | 2026-12-24 08:20 | implement | implement `agent.run` executor `pi-dsv4.1-flash-cc` exited with code 3; partial work preserved | present | N/A — agent/executor crash (avoidable) |
| `410729ff-ab7a-4059-a0db-5353845683a0` | 2026-12-24 09:06 | implement | implement scope guard rejected out-of-scope edits for task 1705: `config/test-lanes.json`, `docs/help/cmd_agent.md`, `docs/help2/agent.md` | present | Yes — guard rejection correct |
| `1e902451-0077-4139-83e6-1635e9fa986c` | 2026-12-24 14:24 | escalate | implementation escalated unmet G94 prerequisite (no release tag containing G93); escalation unanswered (empty HITL input) → `escalate > failed` with terminal `cancelled` | present | Yes — genuine unmet prerequisite; no operator answer |
| `7f6c351e-2beb-4be8-9f3c-03e9a66ca591` | 2026-12-24 19:17 | review | 3 review verdicts PARTIAL (R1/AC1 shipped G93 release tag and provenance pending); gate PASS each cycle; repair documented the blocker is an external release prerequisite it cannot fix; retries exhausted | present | Yes — review rejection correct; avoidable retry burn |
| `d244d875-a8a4-4252-bbc0-57869c257b4e` | 2026-12-25 04:57 | implement | cancelled by operator (`spur workflow cancel`) during implement | present | N/A — operator cancel |
| `devrun-20261225-1683` | 2026-12-25 19:26 | review | 3 review verdicts FAIL/PARTIAL on task 1683 (R1 measurement window 2026-12-26..2027-01-02 not yet open; R3/R4/R6 deferred; P3 hand-check sample); gate PASS each cycle; repair could not fix; retries exhausted | present | Yes — review rejection correct; avoidable retry burn |

Later finer-cause roll-up: wrapup — 3 doc-tripwire drift failures (2 changelog/script-ownership,
1 script-ownership), 1 retired-host-config doc-sync failure, 1 operator cancel; task —
4 review retry-exhausted on non-repairable findings, 2 implement agent/guard failures
(1 executor crash, 1 correct scope-guard rejection), 1 escalation on G94 prerequisite,
1 operator cancel.

## Excluded runs

### Dry runs excluded (5 failed, 0 other statuses)

| Run id | Pipeline | Status | Started (UTC) |
| --- | --- | --- | --- |
| `e0f6aeda-4161-4d50-845e-4c18473fd33c` | task-pipeline | failed (dry) | 2026-12-01 00:25 |
| `53017456-2dd5-457b-92db-ece6c4208d04` | task-pipeline | failed (dry) | 2026-12-01 22:06 |
| `cdafe6e9-deb3-4068-a763-4991b00d11a1` | wrapup-pipeline | failed (dry) | 2026-12-01 22:06 |
| `8c66bba2-96cd-4647-9007-742e13ee9f15` | task-pipeline | failed (dry) | 2026-12-01 22:09 |
| `e66c2d7c-8ecc-4d2f-b1dd-aa709672f058` | wrapup-pipeline | failed (dry) | 2026-12-01 22:09 |

### Test-fixture runs listed separately (3 wrapup-pipeline, not in totals)

| Run id | Status | Started (UTC) | Fixture workdir | Detail |
| --- | --- | --- | --- | --- |
| `3270ab16-d961-4954-ba93-9f694b159090` | done | 2026-12-24 04:16 | `/private/var/folders/.../T/spur-1249-empty-BNagVA` | fixture `empty` case |
| `4e52b009-08dc-448f-b7e9-7a2b5f9581be` | done | 2026-12-24 04:16 | `/private/var/folders/.../T/spur-1249-fast-xEOvGk` | fixture `fast` case |
| `07466dee-fe42-475e-9b07-0d67730dcfe3` | failed | 2026-12-24 04:16 | `/private/var/folders/.../T/spur-1249-unresolvable-EPLFki` | task-resolve rejected fixture input `["abc"]`: expected canonical four-digit WBS JSON array; failing state task-resolve; terminal reason failed-check; log gone (temp dir); rejection correct — fixture asserting invalid input |

## Sample limits

- **Later window is small.** The later window has only 33 task-pipeline runs (8 failed, 24.2%)
  and 8 non-fixture wrapup runs (5 failed, 62.5%), versus 115 task runs (12 failed, 10.4%) and
  49 wrapup runs (18 failed, 36.7%) in the baseline. Rates cannot prove improvement or regression
  on their own; the query must be rerun on a larger window after changes settle.
- **Not a controlled comparison.** Runs span multiple workflow definition digests and versions
  (for example task-pipeline failures use version 10 with different digests and wrapup uses
  version 12), changing executor/model routing, and operator interventions. The later window also
  includes the 2026-12-23 test-lanes pre-check coverage change; notably no later wrapup failure is
  a stale test-lanes manifest (0 of 5 vs 13 of 18 baseline wrapup failures), but the sample is too
  small to attribute the drop to that change alone.
- **Cancelled runs are included in `status = 'failed'`.** 8 live failed runs are engine
  cancellations/approval denials (`terminal_reason = 'cancelled'`): 4 baseline task
  (`0d82fa0e-43eb-46c3-8c53-caa27546d91d`, `c6acef0a-7400-4dfd-b819-f408b23eadee`,
  `dfc96029-49a5-4d43-b8ee-262967a897b0`, `d4aeb52a-bf98-4b76-99b2-fabbc79b9638`), 2 later task
  (`1e902451-0077-4139-83e6-1635e9fa986c`, `d244d875-a8a4-4252-bbc0-57869c257b4e`), 1 baseline
  wrapup (`1dd6aaf7-29d8-41f5-82ed-b82e51b75c2b`), and 1 later wrapup
  (`10fc5d63-72e2-47ff-8b09-9fbbc8c21d48`). They are not gate rejections.
- **Logs are gone for removed worktrees.** 16 of 43 live non-fixture failed runs have no
  `.spur/memory/runs/<run-id>.md`; 4 baseline task-pipeline gate failures have fully unrecoverable
  finer causes. Preserving the failing gate log in a durable run artifact would make future
  windows diagnosable.
- **Fixture and dry-run handling changes the raw denominator.** The feature-background figure
  "24 of 60 wrapup runs failed" counts the 2 done + 1 failed `spur-1249-*` fixture runs and
  excludes dry runs; this report excludes the 3 fixture runs (57 live non-fixture runs, 23 failed)
  while listing them separately as required. Task-pipeline has no fixture runs (148 live runs,
  20 failed).
- **Timestamps:** windows are UTC from normalized `started_at`; local report date is 2026-12-28.

## Candidate avoidable cause: repair after review PARTIAL/FAIL

Candidate: "after a review verdict of PARTIAL or FAIL, repair receives the gate log rather than
the review findings, so review-only findings use up the retries."

**Verdict: mechanism rejected as literally stated; the retry-burn effect is confirmed and
proposed as follow-up work.**

- Rejection of the literal mechanism: the workflow appends the review answer to the gate log
  (`config/workflows/task-pipeline.yaml:780`) and extracts the review answer's `path:line`
  anchors into `--findings` (`config/workflows/task-pipeline.yaml:790`,
  dispatch at `config/workflows/task-pipeline.yaml:812`), and the stored remediation prompts
  confirm both inputs reached repair (`--gate-log .spur/run/<wbs>-test-gate.log --findings "..."`).
  The repair answers in `052d7630-14b7-40a4-bcbb-b4e3fe8835bb`, `7f6c351e-2beb-4be8-9f3c-03e9a66ca591`,
  and `devrun-20261225-1683` explicitly discuss the review requirements/findings (R5/AC5 bridge,
  R1/AC1 release tag, R1 measurement window and P3), so repair did receive review findings via the
  appended review verdict in the gate log and anchor list.
- Confirmed avoidable effect: those review verdicts were non-repairable inside the task (external
  release prerequisite, unopened measurement window, missing operator-configured bridge, or
  documentation/evidence rows with no code defect). The workflow still routed each PARTIAL/FAIL
  into the bounded repair hop, which ran and re-reviewed the unchanged tree until the 2-attempt
  review cap exhausted (`retry-exhausted @ review`): baseline `052d7630-14b7-40a4-bcbb-b4e3fe8835bb`
  and later `45cf6f6a-eecc-4309-9600-94c583bb976b`, `bdc2e17a-5ea3-4c6c-95e3-7152e28e5ca5`,
  `7f6c351e-2beb-4be8-9f3c-03e9a66ca591`, `devrun-20261225-1683`. The `7f6c351e` repair answer
  states the review→remediate loop would exhaust its retry budget on an external prerequisite;
  `bdc2e17a` attempts 2 and 3 had empty `--findings`; `devrun` repair answer lists the deferred
  items it cannot repair in the window.
- Proposed follow-up (not fixed here): give review→remediate a non-repairable outcome (or let the
  repair leaf report "blocked/no repair possible" back to the pipeline) so a review verdict whose
  findings are external prerequisites or deferred rows escalates/stops instead of consuming the
  bounded retry budget and ending `retry-exhausted`. A second small follow-up: persist the failing
  gate log for failed task-pipeline runs so the 4 unrecoverable baseline gate causes become
  diagnosable.

## Rerun command

The query takes `:win_from` (inclusive) and `:win_to` (exclusive) UTC ISO bounds; replace the
bounds below to query another window:

```bash
# Extract the SQL block from this report, run from the repo root.
awk '/^```sql$/{p=1;next} /^```$/{p=0} p' docs/reports/2026-12-28-pipeline-failure-causes.md > /tmp/query.sql

sqlite3 -header -column "file:/Users/robin/xprojects/spur-new/.spur/spur.db?mode=ro" \
  -cmd ".parameter set :win_from '2026-12-01T00:00:00Z'" \
  -cmd ".parameter set :win_to '2026-12-23T00:00:00Z'" < /tmp/query.sql

# Later window:
sqlite3 -header -column "file:/Users/robin/xprojects/spur-new/.spur/spur.db?mode=ro" \
  -cmd ".parameter set :win_from '2026-12-23T00:00:00Z'" \
  -cmd ".parameter set :win_to '2026-12-29T00:00:00Z'" < /tmp/query.sql
```

`/tmp/query.sql` is the SQL block under [Read-only query](#read-only-query). Each run is read-only; no
`runs` row is updated.
