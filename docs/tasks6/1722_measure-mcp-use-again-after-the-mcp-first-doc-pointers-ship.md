---
schema_version: 1
name: Measure MCP use again after the MCP-first doc pointers ship
status: backlog
template: standard
created_at: 2026-12-26T00:04:33.774Z
updated_at: "2026-12-26T00:04:33.789Z"

---

## 1722. Measure MCP use again after the MCP-first doc pointers ship

### Background

Captured from the creation title: "Measure MCP use again after the MCP-first doc pointers ship".

### Requirements

- [ ] R1. Rerun docs/reports/mcp-cli-usage.ts over a window of at least 72.5 hours that starts after the plugin containing the task 1683 doc pointers is installed, contains no MCP auth or server change, and starts no earlier than 2026-12-26T00:00Z.
- [ ] R2. Add the per-agent before and after figures to docs/reports/mcp-cli-usage.md, including no change, and hand-check 20 CLI matches per agent.
- [ ] R3. If an agent stays below 50% MCP share, record its cause again and propose the next step; do not change MCP server, permission or agent configuration in this task.

### Acceptance Criteria

<!-- System-tone Given/When/Then (what the SYSTEM does), or a `- [ ]` checklist for sub-tasks. Drives UAT and L4 coverage. -->

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

<!-- Decision record — WHAT/WHY. Chosen approach + 1-line reason, rejected alternatives, key signatures (not bodies), invariants. ≤2 illustrative snippets MAX. -->

### Plan

<!-- Ordered checklist or table of implementation steps (not prose). The how-to-execute order within this one task. -->

### Solution

<!-- Change map — HOW/WHERE. A `file:line` table of every touched site, one sentence each; ≤8-line snippets only for non-obvious logic. NO full-function dumps. (Filled at `wip`/`testing`.) -->

### Testing

<!-- Test results + a numeric coverage claim, or explicit `N/A`. (Filled at `testing`.) -->

### Review

<!-- P1–P4 findings table (Severity / File / Finding / Recommendation). (Filled at `done`.) -->

### References

<!-- Links to design docs, ADRs, related tasks/features. -->

### History
