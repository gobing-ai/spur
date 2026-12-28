---
schema_version: 1
name: Fail over on quota by provider account
status: todo
template: feature-impl
created_at: 2026-12-28T22:04:20.157Z
updated_at: "2026-12-28T22:26:20.044Z"
feature_id: B22
priority: P2
tags:
  - routing
  - failover
estimate_hours: 5

---

## 1734. Fail over on quota by provider account

### Background

Quota failover treats every executor that uses the same CLI as one account, so one exhausted `pi` provider also removes the healthy ones. This is a defect fix and applies with or without a routing policy.

Implements:
- R13 — quota exhaustion tries the same tier first
- R14 — executors on the exhausted account are excluded together

Feature contract: docs/design/stage-model-routing.md (section numbers below refer to it).

Rubric: E5 D1 L2 C1 R1 = 10; separate because it ships and reverts alone.

**Refine corrections (2026-12-28)**

- The resolver excludes binaries twice (agent-resolver.ts:428,528). The usage producer matches multiple providers (agent-usage-producer.ts:146), so replacing that mapping with one account would lose observations. Preserve telemetry while changing retry identity.

### Requirements

- [ ] R1. Derive an executor's account from its optional `account` field, else its model's provider prefix, else its agent's usage-provider slug.
- [ ] R2. On `resource-exhaustion`, keep same-tier executors on other accounts eligible, even when they use the same CLI.
- [ ] R3. Exclude every executor on an exhausted account from both the same-tier and the higher-tier selection, whatever CLI it uses.
- [ ] R4. Leave failover for `auth`, `timeout` and other signals unchanged.

### Acceptance Criteria

- [ ] AC1 — quota exhaustion tries the same tier first (req: R1; R2; R4)
- [ ] AC2 — executors on the exhausted account are excluded together (req: R1; R3)

Focused checks: `packages/app/tests/services/agent-resolver.test.ts`, `packages/app/tests/services/agent-usage-producer.test.ts` and `packages/config/tests/config-schemas.test.ts`.

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Approach (section 3.5): one shared `executorAccount(executor): string` in `packages/app/src/services/executor-tier.ts`, used by both exclusion sites in `agent-resolver.ts` (about lines 419-443 and 529-546) and by the usage producer, whose `PROVIDER_ALIASES` moves with it.

Reason: both sites encode the same wrong assumption, so one key fixes both.

Rejected: excluding by model prefix only, because executors without a prefix would have no account.

Invariants: disabled and already-attempted executors stay excluded; `account` is optional.

Config surface: `account` in `AgentExecutorConfigSchema`, `apps/cli/schemas/spur-config.schema.json` and the config example.

Keep provider telemetry separate from account identity. Share agentProviderSlug and prefix parsing with the producer, preserving its existing OR mapping and severity merge. Use executorAccount only for quota identity. Reject blank overrides, trim explicit opaque IDs, lowercase inferred slugs, require a nonempty prefix before a slash and resolve aliases before fallback. A shared alias can deliberately join different agents. Track actual quota failures across retries separately from ordinary attempted names. Apply the account set in both candidate walks and correct the binary-specific diagnostic at line 468. Hand account identity to 1736, 1738 and 1740.

### Plan

1. In agent-resolver.test.ts force same-tier and ladder retries, including a timeout followed by quota, an alias and a bare model. Assert the actual executor sequence. In agent-usage-producer.test.ts retain multi-provider matches with a custom account. Reject blanks in config-schemas.test.ts.
2. Write a failing resolver check: two `pi` executors on different providers, the first one exhausted.
3. Write a failing check: one shared `account` through two CLIs.
4. Add the field and helper, then replace both exclusion sites.
5. Update docs/design/executor-availability.md and mark section 3.5 account handling implemented.
6. Run the focused app and config suites, then `bun run spur-check`.

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

- Feature: B22

### History
