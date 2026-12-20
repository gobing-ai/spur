---
schema_version: 1
name: Implement deterministic refactor finding validation and preservation guards
status: todo
template: feature-impl
created_at: 2026-12-20T18:17:08.373Z
updated_at: "2026-12-20T19:21:44.616Z"
feature_id: D97
priority: P2
tags:
  - workflow
  - refactor
estimate_hours: 6

dependencies: ["1650", "1637"]
---

## 1651. Implement deterministic refactor finding validation and preservation guards

### Background

Feature D97 R1; depends on 1650 and D67 1637. Current JSON schema plugins/sp/skills/code-refactoring/references/refactor-finding.schema.json has bare array, RF ID regex, required fields and closed object; finding-schema.md:52-78 pasted validator does not check actual file realpath/line, unique IDs/focus, exact schema or output state. SKILL.md:98-104 dedupe references line span absent from evidence shape. Existing improvement-review service packages/app/src/services/improvement-review.ts:287,1260-1315 binds action/target/plan digest with explicit approval; single target, not proof of general patch apply. D67 not landed.

**Refine corrections (2026-12-20)**
- Validate actual schema plus cross-row uniqueness and scope/line against frozen content, reject malformed or stale inputs before any mutation.
- Dedupe by canonical evidence anchor set + rung, not unavailable line span; do not merge conflicting proposals/eligibility by dropping a stricter finding.
- Scope default recent working-tree changed paths, explicit scope canonical file/dir; preserve ordered globs and explicit focus order, reject empty/escape.
- Model verify field metadata only; deterministic trusted check command and exact proposal/diff approval identity. Separate report JSON lifecycle state from model-proposed findings.

### Requirements

- [ ] R1. Implement owned deterministic scope/focus resolution and validator for existing bare refactor finding JSON shape; require unique canonical RF IDs matching focus, exact enums/fields, genuine current scoped file:line and preservation/severity invariants. Reject missing/stale/out-of-scope/malformed findings before apply.
- [ ] R2. Deduplicate exact matching anchor set/rung with compatible proposal/preservation, keep higher severity and strictest eligibility, deterministic ranking, preserve distinct/conflicting proposals. Enforce fix none/blockers-first/all and objective/taste/headless eligibility; model status cannot claim applied; model verify string report-only, actual command trusted from operator/project.
- [ ] R3. Bind proposed exact patch or content edits, evidence/current tree, scope, finding and trusted check to stable plan digest for explicit approval and later revalidation; reuse existing sealed edit/fingerprint primitives where compatible. No patch execution or workflow orchestration in this task; prove validator/eligibility/approval through real fixtures.

### Acceptance Criteria

- [ ] AC1 — Refactoring scope and findings are certified before mutation (req: R1, R2, R3)

Verification: real scope fixtures and deterministic validator/eligibility plan data; workflow approval/apply acceptance is 1652.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

#### Q&A entry — 2026-12-20T19:21:44.615Z

- Can schema validate semantic preservation? No; real diff and independent check plus semantic lens review.
- Can proposed verify execute? No, trusted operator/project check only; proposal text treated as evidence.
- D67 API? Pending 1637, re-audit actual landed seam.

### Design

- Targets existing refactor-finding.schema.json plus deterministic app validator e.g. packages/app/src/services/refactor-findings.ts as narrowly owned implementation (reuse existing Zod/JSON schema mechanism, no new dependency), keep portable schema and runtime parity tests. Required existing shape bare array of fields id/focus/severity/rung/title/evidence/preservation/fix_eligibility/proposal/verify/status; validate strict fields, id RF-focus-nnn matches row focus and unique, nonempty strings, status open on ingestion, evidence existing repo-relative normalized regular text file and actual 1-based line within frozen scope/current snapshot, reject path traversal, symlink ancestors/outside root, missing/invalid line, stale snapshot. No independent source mutation via findings field. Preserve legacy artifact shape, run-owned statuses after execution only.
- Resolve default scope changed staged/unstaged/untracked paths relative HEAD; explicit path contained in current repo, file or directory; frozen nonempty regular in-scope files, ignored/generated handled by existing project policy. Ordered first-match focus globs from focus-detection.md tests→ui→api→architect, explicit comma list order and valid names, report counts before lens query. Normalize lens-native severity map per schema doc, dedupe canonical sorted anchors + rung only when compatible proposal/preservation; retain higher severity, strictest eligibility and stable IDs, preserve conflicting findings separately. Rank P1-P4 then documented lens order; policy none no apply, blockers-first only P1/P2 auto, all auto phase then confirm phase. Cutting/breaking cannot be auto or below P2, confirm always explicit human yes incl preserving confirm, headless deferred; suggest never applies. Mechanical preservation remains semantic assessment with independently inspected actual diff/tests; structural validator cannot prove behavior.
- Sealed plan digest binds run/attempt, immutable finding ID/evidence/proposal, canonical scope, actual preimage content/hash/mode, exact patch digest or before/after bytes, declared targets and trusted check identity. Existing improvement-review actionFingerprint and native edit guard precedent (improvement-review.ts:287,1260-1315) for one target; extract only actual shared primitives, no new generic engine. Model verify is descriptive evidence, never executed as shell. Approval cannot come from model/status/profile auto; only host explicit yes tied exact digest before applying. Freeze target envelope; existing auto policy limits to evidence files; proposed new/rename destination requires explicit scoped authorization and exact target plan, otherwise defer. Reject unsupported symlink/binary/mode changes unless proven supported and authorized.
- Tests packages/app/tests/services/refactor-findings.test.ts and existing schema/approval fixtures, real Git scope fixture and actual current files. Cover wrong ID/focus/duplicates, line range, nonempty, malformed/foreign/escape/symlink, conflicts, precedence, enum/rule, claimed applied, model verify injection, state drift, stale or denied approval, headless, each fix policy. No change to shared public verbs; publish validator and sealed plan/eligibility contract to 1652/1653. Re-audit actual D67 seam after 1637 lands.

### Plan

1. Require 1650 baseline and 1637 actual shared API; author failing schema, scope and approval/eligibility fixtures (R1/R2/R3).
2. Implement deterministic resolution/validation, merge and policy decisions against existing schema and actual tree (R1/R2).
3. Bind immutable target/check/patch identity using existing exact-edit/receipt primitives where applicable; verify stale/invalid/unauthorized cases (R3).
4. Publish validated operation contract and evidence to 1652; no direct patch application (R3).

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: D97

### History
