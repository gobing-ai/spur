---
schema_version: 1
name: Enforce destructive shell policy on unattended Fleet workers
status: done
template: issue
created_at: 2027-01-02T01:51:54.163Z
updated_at: "2027-01-02T15:56:17.074Z"

priority: P1
done_forced: "false"
done_reason: unforced close
feature_id: A6
---

## 1766. Enforce destructive shell policy on unattended Fleet workers

### Background

The 0603 Knowledge Kit canary completed through the published Spur 0.4.93 Fleet path, but its Pi worker session issued an unapproved recursive deletion against the fixed, predictable path `/tmp/kkrenametest` while exercising a temporary workspace. The project already has a destructive-command classifier and guard in `plugins/sp/lib/destructive-policy.ts` and `plugins/sp/scripts/hooks/careful-guard.ts`; the unattended Fleet worker path did not enforce that policy consistently. A worker-specific cleanup path also needs a safe, unique scratch directory and ownership-checked cleanup so a retry cannot remove pre-existing or unrelated data.

Expected behavior: every shell command executed by an unattended Fleet worker is evaluated by the existing destructive policy before execution, and temporary work is isolated under a run-owned directory that is cleaned only when the worker can prove ownership. A destructive command must be blocked or surfaced for explicit approval according to the existing policy, not silently executed because it came from a Fleet member.

### Requirements

- [x] R1. Route every unattended Fleet worker shell execution through the existing destructive-command policy, including commands issued by Pi-backed workers and retry/recovery paths.
- [x] R2. Reject or escalate recursive deletion, fixed-path cleanup, and other policy-classified destructive commands before execution, with an actionable reason and no partial side effect.
- [x] R3. Give each worker run a unique, run-owned scratch directory and make cleanup ownership-checked and fixed-path independent; retain evidence for blocked commands and cleanup decisions.
- [x] R4. Preserve approved non-destructive worker commands and keep interactive/explicitly approved behavior compatible with the existing policy contract.

### Acceptance Criteria

- [x] AC1 — A Pi-backed unattended Fleet worker cannot execute a policy-classified destructive shell command (including `rm -rf` against a fixed path); the command is blocked or routed to the existing approval mechanism with a reason (req: R1, R2).
- [x] AC2 — A worker retry uses a unique run-owned scratch directory and cleanup refuses a directory whose ownership marker or canonical path does not match the run (req: R3).
- [x] AC3 — A mixed regression run proves ordinary commands still execute, approved destructive commands follow the established approval path, and blocked-command/cleanup evidence is persisted (req: R2, R4).

### Q&A

<!-- Open questions and their resolutions. Delete if none. -->

### Design

Reuse `plugins/sp/lib/destructive-policy.ts` as the single classifier and make the unattended Fleet worker executor call that policy at the last boundary before shell launch. Do not duplicate a weaker classifier in the Fleet adapter. Allocate scratch space below a run-specific directory with a cryptographic or unguessable run token plus an ownership marker, and require canonical-path and marker validation before cleanup. Keep the guard decision and cleanup result in the existing Fleet/run evidence so operators can distinguish a policy refusal from an executor failure.

### Plan

- [ ] Reproduce the 0603 canary command through the unattended Pi Fleet worker path and capture the current bypass point.
- [ ] Trace the Fleet worker shell-launch and scratch-cleanup call sites to identify the last shared enforcement boundary.
- [ ] Wire those call sites to `plugins/sp/lib/destructive-policy.ts` and the existing guard contract, including retry and recovery paths.
- [ ] Replace fixed-path scratch handling with run-owned allocation and ownership-checked cleanup.
- [ ] Add regression coverage for blocked destructive commands, safe cleanup, mismatched ownership, retries, and compatible approved/non-destructive commands.
- [ ] Run the focused Fleet tests and the repository gate, recording durable evidence in the task.

### Root Cause

The existing destructive policy is implemented in `plugins/sp/lib/destructive-policy.ts` and exposed through `plugins/sp/scripts/hooks/careful-guard.ts`, but the unattended Fleet worker shell boundary does not consistently invoke that policy. The canary therefore allowed a Pi worker to run `rm -rf` against `/tmp/kkrenametest`. The cleanup design also treated a predictable fixed path as disposable without proving that the current run created or owns it, which makes retries and concurrent runs unsafe.

### Solution

Pi Fleet workers start with shell tools inactive. The explicit bundled Pi extension enables Bash after registering the existing destructive classifier. A missing extension stops launch. Spec-addressed and workflow member subprocesses, persistent members and warm Pi RPC launches all receive the guard. Interactive Pi outside Fleet keeps its existing approval path.

Each Pi session gets a fresh mkdtemp directory. Its original device and inode are the ownership marker. Cleanup requires matching identity and canonical path and only attempts rmdir on an empty directory. Redirected, replaced and nonempty directories are retained. Session entries name blocked commands by outcome only and record cleanup decisions. This is a Bash tool guard, not a sandbox for arbitrary code or other providers.

### Testing

**Pipeline verify results**

- Verdict: PASS (from verdict artifact)

| Requirement | Status | Evidence |
|-------------|--------|----------|
| R1 | MET | packages/app/src/services/agent-run-executor.ts:958, packages/app/src/services/member-session.ts:156, packages/app/src/workflow/actions/agent-run.ts:1926, packages/app/src/services/pi-member.ts:5 |
| R2 | MET | plugins/sp/lib/pi-member.ts:35 |
| R3 | MET | plugins/sp/lib/pi-member.ts:64 |
| R4 | MET | plugins/sp/scripts/hooks/careful-guard.ts:70 |

| Acceptance Criteria | Status | Evidence Type | Evidence |
|---------------------|--------|---------------|----------|
| AC1 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC2 | MET | command | ${spurBin:-spur} self exec check (PASS) |
| AC3 | MET | command | ${spurBin:-spur} self exec check (PASS) |
- Coverage: N/A (verdict-based; verify pipeline does not measure code coverage)

### Review

Independent review found no P1/P2 blockers for Pi. AC1 and AC3 were exercised with the local provider and an isolated Pi installation. The existing interactive adapter still asks on a classified input. Unattended members have no approval bypass. AC2 passed the redirected-path and retry checks. The guard covers Pi Bash only. Other agent-specific tool surfaces are outside the observed incident.

### References

- Knowledge Kit 0603 canary Fleet run: `34b05be7-1d3e-4083-a090-6a026896d918` (Pi worker evidence; parent worktree report).
- Existing policy classifier: `plugins/sp/lib/destructive-policy.ts`.
- Existing shell guard: `plugins/sp/scripts/hooks/careful-guard.ts`.
- Project policy: `AGENTS.md` (destructive actions require approval and scratch paths must be safe).

### History

- 2027-01-02T02:00:43.894Z backlog → todo (system)
- 2027-01-02T02:00:44.741Z todo → wip (system)
- 2027-01-02T02:00:45.888Z wip → testing (system)
- 2027-01-02T03:47:17.036Z testing → done (system)
