---
kind: plan
title: Any-case credential keys in the change-set secret rule — brainstorm
status: proposed
created_at: 2026-12-22
updated_at: 2026-12-22
related:
  - docs/design/change-set-secret-scan.md
tags: [plan, brainstorm, rules, security]
needs_design: false
run_id: 5831db38-59ee-4e9b-910c-a614ff2e288f
---

# Any-case credential keys in the change-set secret rule — brainstorm

## Overview

The `assigned-credential` pattern ported by C5 is case-sensitive, so `PASSWORD="…"` and `apiKey: "…"` pass the scan.

## Approaches

Stops over the last 2000 non-merge commits of this repository; today: 16.

| Approach | Stops | Trade-off |
|---|---|---|
| Existing pattern made case-insensitive | 32 | catches everything, but nearly all new stops are test fixtures |
| Require a digit in the value | 20 | misses about 12% of random 12-character passwords and every letters-only one |
| Second any-case pattern that skips word-only values | 16 | misses word-only passphrases under uppercase or mixed-case keys |

## Recommendation

The second any-case pattern. Lowercase detection stays exactly as it is.

## Design Summary

Add one custom pattern to the C5 rule file and leave the existing pattern untouched. The engine already supports a leading `(?i)`, so nothing else changes. No separate design step is needed: one rule file, no new boundary. The C5 design satellite gets the pattern and its limits when the task ships.
