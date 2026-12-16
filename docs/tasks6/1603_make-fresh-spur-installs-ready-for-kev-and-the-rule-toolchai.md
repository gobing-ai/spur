---
schema_version: 1
name: Make fresh Spur installs ready for Kev and the rule toolchain
status: done
template: standard
created_at: 2026-12-15T21:46:54.064Z
updated_at: "2026-12-16T00:07:28.573Z"

ac_altitude: task-local
ac_numbering: task-local
done_forced: "false"
done_reason: unforced close
feature_id: A93
---

## 1603. Make fresh Spur installs ready for Kev and the rule toolchain

### Background

Captured from the creation title: "Make fresh Spur installs ready for Kev and the rule toolchain".

### Requirements

- [x] R1. Route agent-assisted, verified standalone and Bun package installs through documented machine setup and live readiness checks.
- [x] R2. Provision or report actionable prerequisites for Kev, ripgrep and ast-grep on macOS and Linux/WSL without replacing existing settings.
- [x] R3. Validate shipped global and project YAML against the current loader and editor schema, with consistent Kev-first defaults.

### Acceptance Criteria

```gherkin
Scenario: AC1 — Both distributions run the same machine setup (req: R1)
Given a verified standalone release fixture and an installed Bun package in separate homes
When the shell or agent install instructions run machine setup
Then each seeds the machine config and reports whether each selected component is ready

Scenario: AC2 — A setup retry preserves ready components (req: R2)
Given an existing machine config and either available tools or an unavailable Kev endpoint
When setup is run repeatedly
Then the config stays intact, ready tools are reused, and failures identify the missing component

Scenario: AC3 — Shipped YAML loads with the current schemas (req: R3)
Given the global defaults and project example
When the CLI validates them against the runtime and shipped JSON schemas
Then each loads without dropped keys and the project example inherits Kev-first defaults
```

### Q&A

<!-- CLOSED decisions from refinement: what was chosen and why, what was deferred and on what
     condition. Not a parking lot for open questions — an unanswered question here means the task
     is not ready to hand off. Keep empty if none. -->

### Design

Use the existing self-install service for machine setup. Keep the first binary download and checksum verification in the shell bootstrap. Bun global package and Superskill adapter installation are followed by an explicit self-install command. Embed the existing Kev script as a build asset. Reuse reachable endpoints, retain launchd on macOS, and use a flock-protected background process on Linux and WSL. Preserve seeded files and report failed selected tools. Validate shipped YAML through the runtime and editor contracts.

### Plan

1. Trace packaging, setup, and configuration contracts.
2. Exercise failing installer paths and implement the shared setup.
3. Verify clean-home setup, retries, and shipped config.

### Solution

The shell and package setups delegate their machine work to self install. The standalone installer no longer requests the retired external A2A tool. Its verified binary embeds the same Kev installer as the Bun package. Search tools are checked by version, and Kev setup reuses a running endpoint or starts one on macOS/Linux/WSL. The decision registry uses the configured Kev bearer for actual decisions and probes. Both shipped YAML layers are tested against the runtime and published schemas. The install guide covers plugin setup, credentials and live verification.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | `docs/install.md:10`, `docs/install.md:32`, `scripts/commands/install-sh.test.ts:130`, `.github/workflows/publish.yml:117`. Separate clean homes proved the documented Bun and Superskill setup and the checksummed standalone installer. The installed package answered a live Kev decision and the MCP bridge discovered 38 tools. A fresh standalone replay without Bun on PATH seeded config and matched the package version. All six release checksums matched and actionlint passed. GitHub Actions run 49678759537 passed the native Linux installer smoke and published 0.4.65. A clean macOS home installed 0.4.65 from the public download without Bun on PATH and received a live Kev decision. The published npm 0.4.65 package also passed both Superskill installs, shared machine setup and a live Kev decision in a separate home. |
| R2 | MET | `apps/cli/tests/commands/self/install.e2e.test.ts:158`, `apps/cli/tests/commands/self/install.e2e.test.ts:179`, `packages/app/tests/decision/decision-service.test.ts:619`. Verified tool versions, executable Linux fixture paths, a live local Kev answer, and a bearer-protected fixture decision and probe. All 14,480 repository tests, certified coverage, lint, typechecks, pre-check, post-check, Cloudflare tests and plugin smoke passed. |
| R3 | MET | `apps/cli/tests/config/shipped-config-alignment.test.ts:83`, `config/config.global.yaml:180`. Both YAMLs passed the runtime and shipped JSON schemas and the stripped-key check. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | test | `scripts/commands/install-sh.test.ts:135`. The packed and compiled CLI separately seeded clean homes. |
| AC2 | MET | test | `apps/cli/tests/commands/self/install.e2e.test.ts:179`. A retry reused the running endpoint and preserved settings. |
| AC3 | MET | test | `apps/cli/tests/config/shipped-config-alignment.test.ts:83`. Both schemas validated the shipped files. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PASS)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P4 | — | — | No findings (verify verdict PASS) |

### References

- [A93 — Concrete Spur self installation and readiness](../features/A93_concrete-spur-self-installation-consolidated-readiness-and-tooling-absorption.md). Task AC1 follows A93 R5 for verified bootstrap and machine setup. Task AC2 follows A93 R6 for repeatable setup and retries.
- [Spur install guide](../install.md).

### History

- 2026-12-15T21:54:03.423Z backlog → todo (system)
- 2026-12-15T21:54:04.519Z todo → wip (system)
- 2026-12-15T21:59:18.988Z wip → testing (system)
- 2026-12-15T22:37:36.301Z testing → done (system)

