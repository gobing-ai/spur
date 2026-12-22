---
name: stacks/rust
description: Rust testing and project-configured coverage mechanics for Cargo projects.
---

# Stack adapter — Rust

Use the [unit-testing spine](../unit-testing.md) and [test-output discipline](../test-output-discipline.md).
Resolve the owning crate or workspace from `Cargo.toml`. Follow the project's existing feature,
target, and environment settings.

## Test and coverage commands

- Run the existing test action when configured. The native baseline is `cargo test` in the owning
  crate or workspace; narrow with `cargo test <test-name>` or `cargo test -p <crate>` from the
  workspace root. Preserve existing feature flags and custom targets.
- Discover the configured coverage command from project manifests, scripts, or existing reports.
  If the project already uses `cargo llvm-cov`, confirm its actual version and options with its
  local help before running the project's coverage command. Do not install it as part of gap-filling.
- Map uncovered functions and branches to the actual source paths in the available report. Record
  the metric and its denominator. If coverage is unavailable, report test results separately and
  leave numerical coverage unverified.

## Test conventions

- Use the crate's existing `#[cfg(test)]` module and `#[test]` cases for private behavior. Use
  integration tests under `tests/` for public crate behavior and boundary contracts.
- Prefer public behavior and explicit error assertions. Exercise `Result` and `Option` branches,
  bounds, invalid input, error propagation, and concurrency where applicable.
- Follow existing fixture and async-runtime conventions. Use temporary directories for filesystem
  tests and the project's existing dependency seams for network or database behavior.

Use the narrowest appropriate test during iteration, then the project's trusted final gate.
Never count excluded crates/features or unexecuted coverage reports as measured coverage.
