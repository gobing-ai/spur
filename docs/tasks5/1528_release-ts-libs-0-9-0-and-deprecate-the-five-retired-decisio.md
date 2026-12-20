---
schema_version: 1
name: Release ts-libs 0.9.0 and deprecate the five retired decision packages
status: done
template: feature-impl
created_at: 2026-12-03T03:58:01.452Z
updated_at: "2026-12-20T01:03:58.056Z"

tags: ["release", "npm", "ts-libs"]
priority: P2
estimate_hours: 1
feature_id: D96112
ac_altitude: task-local
done_forced: "false"
done_reason: unforced close
---

## 1528. Release ts-libs 0.9.0 and deprecate the five retired decision packages

### Background

`ts-libs` has the breaking 0.9.0 lockstep release built on `main` but **not published**. The decision plane consolidated into `@gobing-ai/ts-ai-decision` (feature O4), the five per-backend packages left the workspace — `packages/` holds exactly the ten survivors — and both the release notes and the retirement runbook are committed. Publishing is a tag push: `publish.yml` builds and publishes every package via OIDC Trusted Publishing, and `bump-ver` is the only release entry point in the root manifest (`docs/PACKAGE_RELEASE.md:5-36`).

The npm deprecation those five packages need is blocked on that release. ts-libs task 0130 is `wip` because its precondition (a) — `npm view @gobing-ai/ts-ai-decision@0.9.0 version` — fails until 0.9.0 publishes, and its R3 forbids the agent from running any npm write. Nothing in ts-libs will notice its own publish, so the deprecation needs a trigger outside the releasing project.

This task is that trigger: one reviewed sequence from a green ts-libs tree to a verified npm deprecation. It implements no Spur capability — it is a coordination record for an external project, which is why it lives here and not in the ts-libs corpus.

Discovery 2026-12-02 (`ts-libs` `main` @ `900fb4bb`):

| Check | Result |
| --- | --- |
| root `package.json` version | `0.8.9` |
| `packages/` | ai-decision, ai-runner, browser-automation, db, dual-workflow-engine, infra, llm-jsonl-importer, rule-engine, runtime, utils — the five retired directories are absent |
| `bun run gate` | exit 0: Biome + per-package `tsc`, 54 rules, 3,246 tests, 60/60 rule-fixture pairs |
| `CHANGELOG.md` | an open `## [0.9.0]` section with the breaking-migration table |

**Refine corrections (2026-12-02)**

- The release has happened, so the "not published" premise is stale.
  - ts-libs `main` is at `18ef019d chore(release): bump all packages to 0.9.0` (2026-12-02 20:06 -0800), root version `0.9.0`, with per-package `-v0.9.0` tags (e.g. `@gobing-ai/ts-ai-decision-v0.9.0`).
  - The npm registry reports `@gobing-ai/ts-ai-decision` dist-tag `latest` = `0.9.0` (registry JSON, queried 2026-12-02).
  - R1 and R2 therefore reduce to recording evidence. The `publish.yml` run id was not retrieved, because `gh` failed TLS verification in the agent sandbox; the operator records it.
- Precondition (c) holds today. `ts-decision-fm`, `ts-laya-mlx`, `ts-decision-clef`, `ts-decision-gemini` and `ts-decision-openai` all report `latest` = `0.8.9`, with no `0.9.0` version and no deprecation message yet. ts-libs task 0130 is still `wip`.
- The Q&A rationale for `backlog` ("every step is blocked on an operator publish") no longer holds, so the task is promoted to `todo`. The remaining work is R4–R6: operator `npm deprecate`, verify, close 0130.
- Estimate re-set from 2h to 1h, because the release half is done. The title still names "Release ts-libs 0.9.0", which is now done scope; the CLI cannot rename a task.
- *(Superseded 2026-12-02, see below.)* Out of scope, recorded for routing: Spur's working tree carries an uncommitted adoption of 0.9.0 (`package.json` catalog, `bun.lock`, `packages/app/package.json` drop the five retired packages). It does not build: `packages/app/src/workflow/decide.ts:1` and `packages/app/tests/workflow/decide.test.ts:2` import `DecisionTimeoutError` from `@gobing-ai/ts-ai-runner`, which 0.9.0 no longer exports. This task is an external coordination record and does not own that adoption, which needs its own Spur task.

**Feature link (2026-12-02, operator directive):** linked to P12 (decision library served-model line) with `ac_altitude: task-local`. P12 R3 requires that callers of `@gobing-ai/ts-ai-decision` "compile and behave unchanged". The 0.9.0 release (1528) ships that library consolidated, and the Spur adoption (1529) is what keeps P12's logged-model path (`askWithMeta`, tasks 1466/1467) compiling on 0.9.0. No open feature owns ts-libs adoption itself.

**Refine corrections (2026-12-02, 0.9.1)**

- **ts-libs shipped 0.9.1.** `main` is at `26bce3f0 chore(release): bump all packages to 0.9.1`, with tag `@gobing-ai/ts-ai-decision-v0.9.1`, and the npm registry reports `latest` = `0.9.1`. R1 records the 0.9.1 evidence as well as the 0.9.0 evidence. 0.9.1 adds no package and retires no package, so the deprecation set and the `<=0.8.9` range are unchanged.
- **Precondition (c) re-checked 2026-12-02 against the npm registry JSON:** all five retired packages still report `latest` = `0.8.9`, publish no 0.9.x version, and carry no deprecation. ts-libs 0130 is still `wip`.
- **The stale out-of-scope note is corrected.** The Spur adoption is no longer uncommitted: the operator committed `48107b686` (0.9.0 catalog) and `92183e02f` (0.9.1 catalog), and task 1529 owns the code adoption.
- **Deprecation message for ts-laya-mlx (routed to ts-libs).** The runbook message (`docs/PACKAGE_RELEASE.md` §3) points ts-laya-mlx users at `createLayaProvider` and cites CHANGELOG 0.9.0. From 0.9.1 that provider loads its own ONNX model from `modelDir`/`LAYA_MODEL_DIR`. In 0.9.0 it needed a caller-loaded agent. Done 2026-12-02 (operator-directed): the ts-libs `docs/PACKAGE_RELEASE.md` §3 table and the ts-laya-mlx `npm deprecate` message now name `>=0.9.1` and CHANGELOG 0.9.1. The change is uncommitted in ts-libs and must be committed there before R4. R4 runs the runbook's text as written.
- The remaining work is still R4–R6, all run by the operator. The estimate stays at 1h.

### Requirements

- [x] R1. Record the release evidence: ts-libs commits `18ef019d` (0.9.0) and `26bce3f0` (0.9.1), the per-package `v0.9.0` and `v0.9.1` tags, and `npm view @gobing-ai/ts-ai-decision@0.9.0 version` printing `0.9.0`. The ts-libs pre-release gate already ran before the bump; no re-run is needed now that the release is published.
- [x] R2. The operator records the green `publish.yml` run id for the 0.9.0 tags. The agent neither pushes tags nor publishes (`docs/PACKAGE_RELEASE.md:7`).
- [x] R3. Re-run the three retirement preconditions verbatim (`docs/PACKAGE_RELEASE.md:198-211`): (a) the replacement version exists, (b) the retired directories are gone, (c) every retired name's latest is `0.8.9`. If (c) prints anything at or above `0.9.0` for a retired name, stop and widen the range by hand.
- [x] R4. The operator logs in with 2FA and runs the five `npm deprecate @gobing-ai/<pkg>@"<=0.8.9" "<message>"` commands (`docs/PACKAGE_RELEASE.md:238-247`). The message is `Retired in 0.9.0 — use @gobing-ai/ts-ai-decision (<factory>). See CHANGELOG 0.9.0.`, with one factory per retired package: `createFmProvider`, `createLayaProvider`, `createClefProvider`, `createGeminiProvider`, `createOpenAIProvider`.
- [x] R5. Verify (`docs/PACKAGE_RELEASE.md:255-266`): `npm view … deprecated` prints the message for all five packages, and for the `0.0.0-stage` pre-releases of `ts-decision-clef`, `ts-decision-gemini` and `ts-decision-openai`.
- [x] R6. Record the verification output and the publish run id in ts-libs task 0130 § Solution, close 0130 through `spur task update`, and keep the same evidence here. The agent runs no `npm login`, `npm deprecate` or `npm unpublish` (0130 R3). The undo is the same spec with an empty `""` message (`docs/PACKAGE_RELEASE.md:271-277`).

### Acceptance Criteria

- [x] AC1 — The 0.9.0 lockstep release is published: the `publish.yml` run is green and `@gobing-ai/ts-ai-decision@0.9.0` resolves on npm.
- [x] AC2 — All five retired packages report the deprecation message, including the `0.0.0-stage` pre-releases of clef, gemini and openai.
- [x] AC3 — ts-libs task 0130 is `done` with the verification output recorded in its Solution section, and this task carries the same evidence.

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

#### Q&A entry — 2026-12-03T03:58:51.847Z

- **Why here and not in ts-libs?** A published release is the trigger, and the releasing repository cannot notice its own publish. ts-libs feature O6 keeps 0130 `wip` with AC2 open; this task is the durable cross-project reminder plus the ordered sequence.
- **Why one task instead of two (release, then deprecation)?** The deprecation is invalid before the release publishes and unverified after it, so splitting adds a handoff and lets the first half read `done` on an assumption.
- **Why `backlog`?** Every step is blocked on an operator publish. A `todo` would invite a dispatch whose first requirement can only fail.
- **What if 0.9.0 publishes but a retired name ships later?** Precondition (c) exists for that: the `<=0.8.9` range would miss it, so the runbook says stop and widen by hand rather than deprecate blindly.

### Design

Chosen: one coordination task with two operator checkpoints and no automation.

- The release is a tag push plus an OIDC publish in another repository (`docs/PACKAGE_RELEASE.md:5-36`); no Spur workflow or job here can own it, and the agent's share stops at a green `bun run gate`.
- The deprecation is five npm writes that need the owner's 2FA. The ts-libs runbook already owns the commands, the `<=0.8.9` range and the undo, so this task orders them and holds the trigger instead of restating the runbook as a second authority.

Rejected:

- a task only in ts-libs: 0130 already exists there and cannot fire on its own publish;
- an agent-run `npm deprecate`: forbidden by 0130 R3 (npm writes are operator-run);
- a scheduled `npm view` poller: the release is operator-initiated, so a poll would report the same "not published" until a human acts.

Invariants:

- the agent never runs an npm write;
- the five commands and their range come from `docs/PACKAGE_RELEASE.md`, never from this task's paraphrase;
- the task closes only on the R5 output, not on the five commands returning exit 0.

### Plan

1. Record the R1 evidence (`git -C /Users/robin/xprojects/ts-libs log -1 18ef019d` and `26bce3f0`, tags, `npm view`), and confirm that the ts-libs runbook's laya message reflects 0.9.1; the operator adds the `publish.yml` run id (R2).
2. Operator: R3 preconditions. Stop and widen the range if any retired name is at or above `0.9.0`.
3. Operator: R4's five `npm deprecate` commands, prefixing `NPM_CONFIG_OTP=<code>` when the shell is non-interactive.
4. Run the R5 verification queries; paste the output into ts-libs 0130 § Solution and into this task's Solution.
5. Close 0130 (`spur task update 0130 done`) and run this task's verify.

### Solution

Agent-side evidence (2026-12-03, updated after the operator npm steps):

- R1: ts-libs `18ef019d` "chore(release): bump all packages to 0.9.0" and `26bce3f0` "… to 0.9.1"; tags `@gobing-ai/ts-ai-decision-v0.9.0` / `-v0.9.1` (and siblings) point at them; registry `@gobing-ai/ts-ai-decision@0.9.0` → `0.9.0`, latest `0.9.1`. (`npm view` replaced by `curl registry.npmjs.org | jq` — local `~/.npm` ownership fault.)
- R2: `publish.yml` run `47032886511` (`@gobing-ai/ts-libs-v0.9.0`, success) and `47060579329` (`-v0.9.1`, success), read via the public GitHub API.
- R3: (a) `0.9.0` resolves; (b) `ls packages | grep …retired…` prints nothing; (c) ts-decision-fm, ts-laya-mlx, ts-decision-clef, ts-decision-gemini, ts-decision-openai all latest `0.8.9`, highest stable `0.8.9`, none deprecated → the `<=0.8.9` range is correct.
- R4: operator-run `npm login` (2FA) and the five `npm deprecate` commands from ts-libs `docs/PACKAGE_RELEASE.md` §3; the runbook laya message (`>=0.9.1`, CHANGELOG 0.9.1) supersedes the R4 paraphrase, per the Design invariant.
- R5/R6: verification below; ts-libs 0130 recorded the same evidence (`docs/tasks/0130_…md` line 140) and is `done` (wip → testing → done after a PASS verdict).

**Operator execution recorded 2026-12-03 (R3 / AC2).** The operator published 0.9.0 and 0.9.1 and ran `npm login` (2FA) and the five `npm deprecate` commands from `docs/PACKAGE_RELEASE.md` §3. The agent ran no npm write; it ran the read-only checks via `curl https://registry.npmjs.org/... | jq`, because `npm view` hits a local `~/.npm` ownership fault.

| Check | Result |
| --- | --- |
| `publish.yml` 0.9.0 / 0.9.1 | run `47032886511` (`@gobing-ai/ts-libs-v0.9.0`, success, 2026-12-03T04:07:40Z); run `47060579329` (`-v0.9.1`, success, 2026-12-03T07:45:34Z) |
| (a) `@gobing-ai/ts-ai-decision@0.9.0` | `0.9.0` |
| (b) retired directories | none |
| (c) retired latest before deprecation | `0.8.9` for all five |
| ts-decision-fm deprecated | `Retired in 0.9.0 — use @gobing-ai/ts-ai-decision (createFmProvider). See CHANGELOG 0.9.0.` |
| ts-laya-mlx deprecated | `Retired in 0.9.0 — use @gobing-ai/ts-ai-decision >=0.9.1 (createLayaProvider loads its own ONNX model). See CHANGELOG 0.9.1.` |
| ts-decision-clef deprecated (latest and `0.0.0-stage`) | `Retired in 0.9.0 — use @gobing-ai/ts-ai-decision (createClefProvider). See CHANGELOG 0.9.0.` |
| ts-decision-gemini deprecated (latest and `0.0.0-stage`) | `Retired in 0.9.0 — use @gobing-ai/ts-ai-decision (createGeminiProvider). See CHANGELOG 0.9.0.` |
| ts-decision-openai deprecated (latest and `0.0.0-stage`) | `Retired in 0.9.0 — use @gobing-ai/ts-ai-decision (createOpenAIProvider). See CHANGELOG 0.9.0.` |
| versions left undeprecated | `[]` for all five packages |

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `docs/tasks5/1528_release-ts-libs-0-9-0-and-deprecate-the-five-retired-decisio.md:115` — ts-libs 18ef019d / 26bce3f0, tags `@gobing-ai/ts-ai-decision-v0.9.0`/`-v0.9.1` (git tag --points-at, this run), https://registry.npmjs.org/@gobing-ai/ts-ai-decision/0.9.0 → `0.9.0`. |
| R2 | MET | `docs/tasks5/1528_release-ts-libs-0-9-0-and-deprecate-the-five-retired-decisio.md:116` — https://api.github.com/repos/gobing-ai/ts-libs/actions/workflows/publish.yml/runs → run 47032886511 `@gobing-ai/ts-libs-v0.9.0` success; agent pushed no tag and published nothing. |
| R3 | MET | `docs/tasks5/1528_release-ts-libs-0-9-0-and-deprecate-the-five-retired-decisio.md:117` — (a) 0.9.0 resolves, (b) no retired directory in ts-libs `packages/`, (c) all five latest 0.8.9 and highest stable 0.8.9, so `<=0.8.9` covers every version. |
| R4 | MET | `docs/tasks5/1528_release-ts-libs-0-9-0-and-deprecate-the-five-retired-decisio.md:118` — operator ran the five commands from @gobing-ai/ts-libs `docs/PACKAGE_RELEASE.md` line 238; the agent ran no npm write. |
| R5 | MET | `docs/tasks5/1528_release-ts-libs-0-9-0-and-deprecate-the-five-retired-decisio.md:121` — registry read this run: every version of all five packages carries its message (undeprecated list empty), including clef/gemini/openai `0.0.0-stage`. |
| R6 | MET | @gobing-ai/ts-libs `docs/tasks/0130_document-and-run-npm-deprecation-of-the-five-retired-decisio.md` line 140 holds the same evidence; 0130 transitioned wip → testing → done after verdict PASS; undo documented at @gobing-ai/ts-libs `docs/PACKAGE_RELEASE.md` line 271. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 — The 0.9.0 lockstep release is published: the `publish.yml` run is green and `@gobing-ai/ts-ai-decision@0.9.0` resolves on npm | MET | command | GitHub API run 47032886511 conclusion `success`; registry `@gobing-ai/ts-ai-decision@0.9.0` → `0.9.0` (this run). |
| AC2 — All five retired packages report the deprecation message, including the `0.0.0-stage` pre-releases of clef, gemini and openai | MET | command | `curl https://registry.npmjs.org/@gobing-ai/ts-<pkg> \| jq` this run: latest deprecated with the pointer for all five; `0.0.0-stage` deprecated for clef, gemini, openai; no undeprecated version remains (`docs/tasks5/1528_release-ts-libs-0-9-0-and-deprecate-the-five-retired-decisio.md:121`). |
| AC3 — ts-libs task 0130 is `done` with the verification output recorded in its Solution section, and this task carries the same evidence | MET | command | `spur task update 0130 done` → `task.transitioned testing → done`; @gobing-ai/ts-libs `docs/tasks/0130_document-and-run-npm-deprecation-of-the-five-retired-decisio.md` line 140; `docs/tasks5/1528_release-ts-libs-0-9-0-and-deprecate-the-five-retired-decisio.md:121`. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

<!-- Links to the parent feature, design docs, related tasks, or external references. -->

### History

- 2026-12-03T04:43:24.128Z backlog → todo (system)
- 2026-12-03T20:12:36.732Z todo → wip (system)
- 2026-12-03T20:12:37.776Z wip → testing (system)
- 2026-12-03T20:12:51.068Z testing → done (system)
- 2026-12-20T01:03:58.056Z feature_id P12 → D96112 (system)

