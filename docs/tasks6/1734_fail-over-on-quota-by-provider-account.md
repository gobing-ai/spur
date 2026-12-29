---
schema_version: 1
name: Fail over on quota by provider account
status: done
template: feature-impl
created_at: 2026-12-28T22:04:20.157Z
updated_at: "2026-12-28T22:41:07.081Z"
feature_id: B22
priority: P2
tags:
  - routing
  - failover
estimate_hours: 5

done_forced: "false"
done_reason: unforced close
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

- [x] R1. Derive an executor's account from its optional `account` field, else its model's provider prefix, else its agent's usage-provider slug.
- [x] R2. On `resource-exhaustion`, keep same-tier executors on other accounts eligible, even when they use the same CLI.
- [x] R3. Exclude every executor on an exhausted account from both the same-tier and the higher-tier selection, whatever CLI it uses.
- [x] R4. Leave failover for `auth`, `timeout` and other signals unchanged.

### Acceptance Criteria

- [x] AC1 — quota exhaustion tries the same tier first (req: R1; R2; R4)
- [x] AC2 — executors on the exhausted account are excluded together (req: R1; R3)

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

- [x] In agent-resolver.test.ts force same-tier and ladder retries, including a timeout followed by quota, an alias and a bare model. Assert the actual executor sequence. In agent-usage-producer.test.ts retain multi-provider matches with a custom account. Reject blanks in config-schemas.test.ts.
- [x] Write a failing resolver check: two `pi` executors on different providers, the first one exhausted.
- [x] Write a failing check: one shared `account` through two CLIs.
- [x] Add the field and helper, then replace both exclusion sites.
- [x] Update docs/design/executor-availability.md and mark section 3.5 account handling implemented.
- [ ] Run the focused app and config suites, then `bun run spur-check`. (Focused suites and typechecks ran green; `bun run spur-check` is the pipeline `gate` state's job, not run inside implement.)

### Solution

Goal: quota failover excludes executors by provider account, not by CLI binary. Non-goals: durable availability writes, review vendor independence, the routing policy. Addresses: AC1, AC2 (R1–R4).

| Change | Where |
| --- | --- |
| `executorAccount` (explicit `account` → model provider prefix → agent usage-provider slug) with shared `agentProviderSlug` / `modelProviderPrefix` | `packages/app/src/services/executor-tier.ts:56`, `packages/app/src/services/executor-tier.ts:65`, `packages/app/src/services/executor-tier.ts:79` |
| Usage producer imports the shared helpers; its OR mapping and severity merge are unchanged | `packages/app/src/services/agent-usage-producer.ts:50`, `packages/app/src/services/agent-usage-producer.ts:142` |
| Exhausted-account set (failed executor plus quota-failed executors) replaces the exhausted-CLI set | `packages/app/src/services/agent-resolver.ts:440` |
| Same-tier sideways failover is by account, so another account on the same CLI stays eligible | `packages/app/src/services/agent-resolver.ts:464`, `packages/app/src/services/agent-resolver.ts:491` |
| Higher-tier walk excludes whole accounts instead of canonical binaries | `packages/app/src/services/agent-resolver.ts:553` |
| Run tracks actual quota failures separately from attempted names and passes them into resolution | `packages/app/src/services/agent-run-executor.ts:408`, `packages/app/src/services/agent-run-executor.ts:476`, `packages/app/src/services/agent-run-executor.ts:999` |
| Optional `account` executor field, trimmed, blank rejected | `packages/config/src/index.ts:417`, `apps/cli/schemas/spur-config.schema.json:317`, `config/config.example.yaml:146` |
| Availability design delta and routing design §3.5 marked implemented | `docs/design/executor-availability.md:252`, `docs/design/stage-model-routing.md:97` |
| Focused tests: failover by account, shared account across CLIs, timeout-then-quota sequence, alias/bare-model accounts, `executorAccount`, blank rejection, producer multi-provider match | `packages/app/tests/services/agent-resolver.test.ts:206`, `packages/app/tests/services/agent-resolver.test.ts:312`, `packages/app/tests/services/agent-usage-producer.test.ts:383`, `packages/config/tests/config-schemas.test.ts:196` |

Non-obvious logic (`packages/app/src/services/agent-resolver.ts:440`):

```ts
const exhaustedAccounts = new Set<string>();
if (signal === 'resource-exhaustion') {
    for (const executor of executors) {
        if (executor.name === fromExecutor || (quotaExhausted?.has(executor.name) ?? false)) {
            exhaustedAccounts.add(executorAccount(executor));
        }
    }
}
```

`exclude` still removes individually attempted executors by name; only quota failures widen to their account, so a timeout-attempted executor cannot poison an account.

probe: not-applicable (no public surface changed — config key and service behavior only; schema parity and shipped-config tests cover the key)

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/executor-tier.ts:79, packages/config/src/index.ts:417, apps/cli/schemas/spur-config.schema.json:317 |
| R2 | MET | packages/app/src/services/agent-resolver.ts:464, packages/app/tests/services/agent-resolver.test.ts:221 |
| R3 | MET | packages/app/src/services/agent-resolver.ts:440, packages/app/src/services/agent-resolver.ts:554, packages/app/tests/services/agent-resolver.test.ts:236 |
| R4 | MET | packages/app/src/services/agent-resolver.ts:553, packages/app/src/services/agent-run-executor.ts:408 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts (PASS), cd packages/app && bun run typecheck (PASS) |
| AC2 | MET | command | cd packages/app && bun test --timeout 20000 --coverage --coverage-reporter=text tests/services/agent-resolver-d3.test.ts tests/services/agent-resolver.test.ts tests/services/agent-run-executor-d3.test.ts tests/services/agent-run-executor.test.ts tests/services/agent-usage-producer.test.ts tests/services/executor-tier.test.ts (PASS), cd packages/config && bun test --timeout 20000 --coverage --coverage-reporter=text tests/config-schemas.test.ts (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

| Severity | File | Finding | Recommendation |
| --- | --- | --- | --- |
| P4 | `packages/app/src/services/agent-resolver.ts:440` | A breaker-tripped executor (dispatch-level unavailability, not quota) re-enters the resolver under the `resource-exhaustion` signal, so its whole account is excluded for that walk | If breaker unavailability must stay per-executor, carry it as a per-name exclusion rather than the account signal |
| P4 | `packages/app/src/services/agent-usage-producer.ts:142` | Provider mapping now needs a `<provider>/` prefix, so a bare model string equal to a provider slug no longer maps | Note the narrowing in the producer header when the mapping is next touched |

### References

- Feature: B22

### History

- 2026-12-28T22:38:31.637Z todo → wip (system)
- 2026-12-28T22:41:06.231Z wip → testing (system)
- 2026-12-28T22:41:07.077Z testing → done (system)

