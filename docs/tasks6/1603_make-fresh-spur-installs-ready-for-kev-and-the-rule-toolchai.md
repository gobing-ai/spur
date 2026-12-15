---
schema_version: 1
name: Make fresh Spur installs ready for Kev and the rule toolchain
status: testing
template: standard
created_at: 2026-12-15T21:46:54.064Z
updated_at: "2026-12-15T22:21:25.864Z"

ac_altitude: task-local
ac_numbering: task-local
---

## 1603. Make fresh Spur installs ready for Kev and the rule toolchain

### Background

Captured from the creation title: "Make fresh Spur installs ready for Kev and the rule toolchain".

### Requirements

- [ ] R1. Route agent-assisted, verified standalone and Bun package installs through documented machine setup and live readiness checks.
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

- Verdict: PARTIAL (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | PARTIAL | `docs/install.md:32`, `scripts/commands/install-sh.test.ts:135`. From separate temporary homes, installed both Superskill plugins from the package directory, initialized a project, listed the live MCP catalog, and installed a checksummed standalone binary through the same shell script using a local release. The public GitHub SHA256SUMS endpoint still returns HTTP 404. All six local release checksums matched. |
| R2 | MET | `apps/cli/tests/commands/self/install.e2e.test.ts:158`, `apps/cli/tests/commands/self/install.e2e.test.ts:179`, `packages/app/tests/decision/decision-service.test.ts:619`. Verified tool versions, executable Linux fixture paths, a live local Kev answer, and a bearer-protected fixture decision and probe. All 14,480 repository tests, certified coverage, lint, typechecks, pre-check, post-check, Cloudflare tests and plugin smoke passed. |
| R3 | MET | `apps/cli/tests/config/shipped-config-alignment.test.ts:83`, `config/config.global.yaml:180`. Both YAMLs passed the runtime and shipped JSON schemas and the stripped-key check. |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC3 | MET | test | `apps/cli/tests/config/shipped-config-alignment.test.ts:83`. Both schemas validated the shipped files. |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

<!-- spur:record-review -->

**SECU findings** (pipeline verify step — verdict: PARTIAL)

| Priority | Dimension | Location | Finding |
|----------|-----------|----------|----------|
| P1 | ac-row-dropped | — | 2 AC row(s) could not be parsed and were omitted from the verdict: AC1 (unrecognised evidence type "e2e"); AC2 (unrecognised evidence type "e2e"). Accepted evidence types: test, command, static-ref (aliases: static, doc, docs, documentation), manual-review, llm-judge, n/a. Accepted statuses: MET, PARTIAL, UNMET, N/A. |

### References

<!-- Links to features, docs, ADRs, related tasks, or external references. -->

### History

- 2026-12-15T21:54:03.423Z backlog → todo (system)
- 2026-12-15T21:54:04.519Z todo → wip (system)
- 2026-12-15T21:59:18.988Z wip → testing (system)

