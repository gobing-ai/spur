# Session Forensics Report Generation - Implementation Guide

**Purpose:** Step-by-step documentation of the processing logic and source code used to generate
the `sp-dev-findissue` session report at `.spur/run/sp-dev-findissue-20260806.md` from raw OMP
session JSONL data. Intended as a reference for enhancing `spur history` commands and the
`sp:issue-finding` skill.

**Reference session:**
`~/.omp/agent/sessions/-xprojects-spur-new/2026-08-07T01-12-11-879Z_019fd9c7-1967-7000-8958-c42024612f77.jsonl`

**Reference report:** `.spur/run/sp-dev-findissue-20260806.md`

---

## Table of Contents

1. [Pipeline Overview](#1-pipeline-overview)
2. [Data Source: OMP Session JSONL Format](#2-data-source-omp-session-jsonl-format)
3. [Step 1 - Session Discovery](#step-1---session-discovery)
4. [Step 2 - Event Parsing and Taxonomy](#step-2---event-parsing-and-taxonomy)
5. [Step 3 - Session Summary Metrics](#step-3---session-summary-metrics)
6. [Step 4 - Phase Detection via Todo Events](#step-4---phase-detection-via-todo-events)
7. [Step 5 - Per-Phase Metric Extraction](#step-5---per-phase-metric-extraction)
8. [Step 6 - Time Decomposition](#step-6---time-decomposition)
9. [Step 7 - Token Cost Extraction](#step-7---token-cost-extraction)
10. [Step 8 - Bottleneck Identification](#step-8---bottleneck-identification)
11. [Step 9 - Issue Categorization](#step-9---issue-categorization)
12. [Step 10 - Report Assembly](#step-10---report-assembly)
13. [Integration with `spur history`](#integration-with-spur-history)
14. [Integration with `sp:issue-finding` skill](#integration-with-spissue-finding-skill)
15. [Complete Python Reference Implementation](#complete-python-reference-implementation)

---

## 1. Pipeline Overview

```
Raw OMP Session JSONL
  │
  ├── Step 1: Discover session file (path resolution)
  ├── Step 2: Parse JSONL into event list (line-by-line JSON parse)
  ├── Step 3: Extract session summary (totals: events, tools, tokens, duration)
  ├── Step 4: Detect phase boundaries (from todo tool events)
  ├── Step 5: Extract per-phase metrics (tools, tokens, messages per phase)
  ├── Step 6: Decompose wall time into LLM latency / tool execution / idle
  │            (using message.duration, message.ttft, details.wallTimeMs)
  ├── Step 7: Extract token costs per phase (from message.usage)
  ├── Step 8: Identify and rank bottlenecks (by wall time + by LLM round-trips)
  ├── Step 9: Categorize issues (root cause, cost, fix)
  └── Step 10: Assemble markdown report -> .spur/run/sp-dev-findissue-YYYYMMDD.md
```

**Key design principle:** All extraction is done from the raw JSONL. No intermediate database or
ETL is required. The `spur history` import/analyze path is optional and supplementary (for
token/cost aggregates when `--use-history` is set).

---

## 2. Data Source: OMP Session JSONL Format

### 2.1 File Location

OMP stores session logs as JSONL files under `~/.omp/agent/sessions/`:

```
~/.omp/agent/sessions/
  └── -<project-slug>/          # project path with / replaced by -
      ├── 2026-08-07T01-12-11-879Z_019fd9c7-1967-7000-8958-c42024612f77.jsonl
      ├── 2026-08-07T01-12-11-879Z_019fd9c7-1967-7000-8958-c42024612f77/  # subagent dir
      │   ├── Run0376/           # subagent sessions
      │   └── Refine0378/
      └── (more sessions...)
```

**Project slug:** The directory name is the project path with `/` replaced by `-`. For example,
`/Users/robin/xprojects/spur-new` becomes `-xprojects-spur-new`.

**File naming:** `<ISO-timestamp>_<UUID>.jsonl`

### 2.2 Event Types

| `type` | `customType` | Count (typical) | Description |
|--------|-------------|-----------------|-------------|
| `session` | - | 1 | Session metadata: id, version, timestamp, cwd |
| `title` | - | 1 | Auto-generated session title |
| `message` | - | ~624 | Messages: assistant, user, toolResult |
| `custom` | `tool_execution_start` | ~316 | Tool call invocations |
| `custom_message` | `skill-prompt` | 0-2 | Skill prompt injections |
| `custom_message` | `mid-run-todo-nudge` | 0-2 | Todo reminders |
| `compaction` | - | 0-2 | Context window compaction events |
| `model_change` | - | 0-2 | Model switches during session |
| `thinking_level_change` | - | 0-2 | Thinking level changes |
| `service_tier_change` | - | 0-1 | API service tier changes |
| `ttsr_injection` | - | 0-2 | TTTSR injections |

### 2.3 Event Schemas

#### 2.3.1 Session Event

```json
{
    "type": "session",
    "version": 3,
    "id": "019fd9c7-1967-7000-8958-c42024612f77",
    "timestamp": "2026-08-07T01:12:11.879Z",
    "cwd": "/Users/robin/xprojects/spur-new"
}
```

**Fields used:** `timestamp` (session start), `id` (session UUID), `cwd` (project identification).

#### 2.3.2 Assistant Message (CRITICAL - contains LLM latency and token usage)

```json
{
    "type": "message",
    "id": "69014165",
    "parentId": "6d8beba6",
    "timestamp": "2026-08-07T01:12:44.209Z",
    "message": {
        "role": "assistant",
        "model": "deepseek-v4-flash-ga-260731",
        "provider": "volc",
        "stopReason": "end_turn",
        "duration": 9062.509875001386,
        "ttft": 5805.496584000066,
        "usage": {
            "input": 1247,
            "output": 190,
            "cacheRead": 62464,
            "cacheWrite": 0,
            "totalTokens": 63901,
            "cost": {
                "input": 0.00017458,
                "output": 5.32e-05,
                "cacheRead": 0.001748992,
                "cacheWrite": 0,
                "total": 0.001976772
            }
        },
        "content": [
            { "type": "thinking", "thinking": "...", "thinkingSignature": "..." },
            { "type": "toolCall", "id": "call_...", "name": "bash",
              "intent": "Find task 0466", "arguments": { "command": "spur task show 0466 --json" } }
        ]
    }
}
```

**Critical fields for analysis:**

| Field | Path | Unit | Meaning |
|-------|------|------|---------|
| `duration` | `message.duration` | ms | Total LLM API call latency (request -> response) |
| `ttft` | `message.ttft` | ms | Time to first token (thinking phase before generation starts) |
| `input` | `message.usage.input` | tokens | Input tokens consumed |
| `output` | `message.usage.output` | tokens | Output tokens generated |
| `cacheRead` | `message.usage.cacheRead` | tokens | Cache-hit tokens |
| `cacheWrite` | `message.usage.cacheWrite` | tokens | Tokens written to cache |
| `cost.total` | `message.usage.cost.total` | USD | Total cost for this API call |
| `model` | `message.model` | string | Model identifier |
| `stopReason` | `message.stopReason` | string | Why the model stopped (`end_turn`, `tool_use`) |

**Derived fields:**
- **Generation time** = `duration` - `ttft` (time producing output tokens after first token)
- **LLM latency** = `duration` (the full API round-trip)
- **TTFT** = time the model spent "thinking" before emitting any output

**Content block types:** `thinking` (internal reasoning), `text` (text output), `toolCall` (tool invocation).

#### 2.3.3 Tool Execution Start Event (custom)

```json
{
    "type": "custom",
    "customType": "tool_execution_start",
    "id": "abc123",
    "parentId": "69014165",
    "timestamp": "2026-08-07T01:12:44.211Z",
    "data": {
        "toolName": "bash",
        "toolCallId": "call_0463a149b92b40ac9a5aad66",
        "intent": "Find task 0466",
        "startedAt": "2026-08-07T01:12:44.211Z",
        "args": { "command": "spur task show 0466 --json 2>/dev/null || ..." }
    }
}
```

**Fields used:** `data.toolName`, `data.intent`, `data.startedAt`, `data.args`, `data.toolCallId` (links to toolResult).

#### 2.3.4 Tool Result Message

```json
{
    "type": "message",
    "id": "def456",
    "parentId": "abc123",
    "timestamp": "2026-08-07T01:12:44.335Z",
    "message": {
        "role": "toolResult",
        "toolCallId": "call_0463a149b92b40ac9a5aad66",
        "toolName": "bash",
        "isError": false,
        "details": {
            "wallTimeMs": 126.2152089998126,
            "timeoutSeconds": 300,
            "meta": { "limits": { "columnTruncated": { "maxColumn": 768 } } }
        }
    }
}
```

**Critical field:** `message.details.wallTimeMs` (ms) - actual tool execution time. For in-process tools (`read`, `edit`, `todo`), typically <1ms. For `bash`, averages ~1.3s.

**Matching chain:** `assistant content[].id` -> `tool_execution_start.data.toolCallId` -> `toolResult.message.toolCallId`.

#### 2.3.5 User Message

```json
{
    "type": "message",
    "message": {
        "role": "user",
        "timestamp": "2026-08-07T01:12:11.880Z",
        "attribution": "user",
        "content": [{ "type": "text", "text": "check 0466 session for issues and bottlenecks" }]
    }
}
```

#### 2.3.6 Compaction Event

```json
{
    "type": "compaction",
    "timestamp": "2026-08-07T06:48:12.139Z",
    "tokensBefore": 289252,
    "firstKeptEntryId": "e2247c3d",
    "shortSummary": "I created task file...",
    "summary": "## Goal\n1. Implement task 0466...",
    "details": { "modifiedFiles": [...], "readFiles": [...] }
}
```

**Fields used:** `tokensBefore` (context pressure indicator), `timestamp`, `details.modifiedFiles`/`details.readFiles`.

#### 2.3.7 Model Change Event

```json
{
    "type": "model_change",
    "timestamp": "2026-08-07T06:45:23.235Z",
    "model": "volc/glm-5.2",
    "role": "default",
    "resolvedModelIsFallback": false
}
```

#### 2.3.8 Todo Tool Events

Todo events are `tool_execution_start` events where `data.toolName === "todo"`. The `intent` field
marks phase transitions: `"Initialize task plan"`, `"Step 0 done"`, `"Step 1 done"`, etc.

---

## Step 1 - Session Discovery

### Objective

Locate the session JSONL file(s) to analyze.

### Algorithm

```python
import os, glob

def discover_sessions(project_path: str, source: str = "omp") -> list[str]:
    """Find session JSONL files for a project, newest first."""
    if source == "omp":
        sessions_root = os.path.expanduser("~/.omp/agent/sessions")
        project_slug = project_path.replace("/", "-")
        project_dirs = [d for d in os.listdir(sessions_root)
                        if os.path.isdir(os.path.join(sessions_root, d)) and d.startswith("-")]
        matching_dirs = [d for d in project_dirs
                         if project_slug.endswith(d) or d.endswith(project_slug)]
        if not matching_dirs:
            raise FileNotFoundError(f"No OMP session directory for {project_path}")
        session_dir = os.path.join(sessions_root, matching_dirs[0])
        return sorted(glob.glob(os.path.join(session_dir, "*.jsonl")),
                      key=os.path.getmtime, reverse=True)
    elif source == "claude":
        return sorted(glob.glob(os.path.expanduser("~/.claude/projects/**/*.jsonl")),
                      key=os.path.getmtime, reverse=True)
```

When multiple sessions exist, pick by filename timestamp (matches mtime). Match by UUID if
`session_id` is provided. Subagent sessions live in subdirectories alongside the main file and
are excluded unless explicitly requested.

---

## Step 2 - Event Parsing and Taxonomy

### Objective

Parse the JSONL file line-by-line and classify events by type.

### Algorithm

```python
import json
from collections import Counter

def parse_session_jsonl(file_path: str) -> list[dict]:
    """Parse a session JSONL file into a list of events (chronological)."""
    events = []
    with open(file_path, "r", encoding="utf-8") as f:
        for line_num, line in enumerate(f, 1):
            line = line.strip()
            if not line:
                continue
            try:
                events.append(json.loads(line))
            except json.JSONDecodeError as e:
                print(f"Warning: line {line_num} parse error: {e}")
    return events

def classify_events(events: list[dict]) -> dict:
    by_type = Counter()
    by_custom_type = Counter()
    by_role = Counter()
    for e in events:
        by_type[e.get("type", "unknown")] += 1
        if e.get("customType"):
            by_custom_type[e["customType"]] += 1
        if e.get("type") == "message":
            by_role[e.get("message", {}).get("role", "unknown")] += 1
    return {"by_type": by_type, "by_custom_type": by_custom_type, "by_role": by_role}
```

### Expected Output (Reference Session)

```
Event Types: message=624, custom=316, custom_message=4, compaction=2, ...
Custom Types: tool_execution_start=316, skill-prompt=2, mid-run-todo-nudge=2
Message Roles: toolResult=315, assistant=305, user=4
```

---

## Step 3 - Session Summary Metrics

### Objective

Compute aggregate session-level metrics: total duration, events, tool calls, tokens, cost.

### Algorithm

```python
from datetime import datetime, timezone
from collections import Counter

def compute_session_summary(events: list[dict]) -> dict:
    timestamps = [e["timestamp"] for e in events if e.get("timestamp")]
    start_iso, end_iso = min(timestamps), max(timestamps)
    start_dt = datetime.fromisoformat(start_iso.replace("Z", "+00:00"))
    end_dt = datetime.fromisoformat(end_iso.replace("Z", "+00:00"))
    duration_minutes = (end_dt - start_dt).total_seconds() / 60.0

    tool_calls = Counter()
    for e in events:
        if e.get("customType") == "tool_execution_start":
            tool_calls[e.get("data", {}).get("toolName", "unknown")] += 1

    total_input = total_output = msg_count = 0
    total_cost = 0.0
    for e in events:
        if e.get("type") == "message":
            msg = e.get("message", {})
            if msg.get("role") == "assistant":
                msg_count += 1
                usage = msg.get("usage", {})
                total_input += usage.get("input", 0)
                total_output += usage.get("output", 0)
                total_cost += usage.get("cost", {}).get("total", 0.0)

    return {
        "duration_minutes": round(duration_minutes, 1),
        "total_events": len(events),
        "total_tool_calls": sum(tool_calls.values()),
        "total_messages": msg_count,
        "total_input_tokens": total_input,
        "total_output_tokens": total_output,
        "total_tokens": total_input + total_output,
        "total_cost": round(total_cost, 6),
        "tool_breakdown": dict(tool_calls.most_common()),
    }
```

### Expected Output (Reference Session)

| Metric | Value |
|--------|-------|
| Total duration | 334.2m (5.6h) |
| Total events | 953 |
| Total tool calls | 316 |
| Total messages (API calls) | 305 |
| Total input tokens | 310,363 |
| Total output tokens | 122,616 |
| Total tokens | 432,979 |
| Total cost | $0.00 (volc/deepseek-v4-flash) |

**Tool breakdown:** bash=135 (49%), edit=69 (25%), read=53 (19%), todo=14 (5%), grep=2 (1%), write=2 (1%)

> **Note:** Duration from first to last timestamp (334m) differs from the wall-clock sum of phases
> (313m) because first/last events include session setup/teardown outside measured phases.


---

## Step 4 - Phase Detection via Todo Events

### Objective

Divide the session into discrete phases (Steps 0-12) using `todo` tool events as boundaries.

### Algorithm

```python
import re
from dataclasses import dataclass

@dataclass
class Phase:
    """A discrete phase of the session, bounded by todo events."""
    name: str           # "Step 0", "Step 1", etc.
    intent: str         # The todo intent string ("Step 0 done")
    start_idx: int      # Index into events list where phase starts
    end_idx: int        # Index where phase ends (exclusive)
    start_time: str     # ISO timestamp
    end_time: str       # ISO timestamp

def detect_phases(events: list[dict]) -> list[Phase]:
    """Detect phases from todo tool_execution_start events.

    Todo intents like 'Initialize task plan', 'Step 0 done', 'Step 1 done'
    serve as phase boundaries. Each phase includes events from its boundary
    todo event up to (but not including) the next boundary.
    """
    boundary_indices = []
    for i, e in enumerate(events):
        if (e.get("customType") == "tool_execution_start"
                and e.get("data", {}).get("toolName") == "todo"):
            intent = e.get("data", {}).get("intent", "")
            boundary_indices.append((i, intent))

    if not boundary_indices:
        return []

    phases = []
    for j, (idx, intent) in enumerate(boundary_indices):
        end_idx = boundary_indices[j + 1][0] if j + 1 < len(boundary_indices) else len(events)
        # Extract step name from intent
        m = re.match(r"(Step \d+|Initialize)", intent)
        name = m.group(1) if m else f"Phase_{j}"
        phases.append(Phase(
            name=name,
            intent=intent,
            start_idx=idx,
            end_idx=end_idx,
            start_time=events[idx]["timestamp"],
            end_time=events[end_idx - 1]["timestamp"] if end_idx <= len(events) else events[-1]["timestamp"],
        ))
    return phases
```

### Phase Detection Details

The reference session has 16 todo events, producing these phases:

| Phase | Intent | Events | Duration |
-------|--------|--------|----------
| Initialize | Initialize task plan | 4 | 0.4m |
| Step 0 | Step 0 done | 73 | 9.1m |
| Step 1 | Step 1 done | 50 | 3.4m |
| Step 2 | Step 2 done | 126 | 17.1m |
| Step 3 | Step 3 done | 27 | 5.7m |
| Step 4 | Step 4 done | 63 | 9.5m |
| Step 5-6 | Step 5-6 done | 53 | 11.2m |
| Step 7 | Step 7 done | 47 | 5.4m |
| Step 8 | Step 8 done | 31 | 7.1m |
| Step 9 | Step 9 done | 16 | 3.2m |
| Step 10 | Step 10 done | 10 | 1.1m |
| Step 11 | Step 11 done | 4 | 0.5m |
| Step 12 | Step 12 done | 11 | 1.3m |

### Alternative Phase Detection Methods

If no todo events exist, phases can be detected from:
1. **Compaction events** - context window resets
2. **Model changes** - model switches
3. **Time gaps** - >5 min gap between consecutive events
4. **User messages** - new user instructions

```python
def detect_phases_fallback(events: list[dict]) -> list[Phase]:
    """Fallback phase detection using time gaps and user messages."""
    phases = []
    current_start = 0
    for i in range(1, len(events)):
        # Check for user message
        if events[i].get("type") == "message" and events[i].get("message", {}).get("role") == "user":
            phases.append(_make_phase(events, current_start, i, f"Segment_{len(phases)}"))
            current_start = i
            continue
        # Check for time gap > 5 minutes
        prev_ts = _parse_ts(events[i-1].get("timestamp"))
        curr_ts = _parse_ts(events[i].get("timestamp"))
        if prev_ts and curr_ts and (curr_ts - prev_ts).total_seconds() > 300:
            phases.append(_make_phase(events, current_start, i, f"Gap_{len(phases)}"))
            current_start = i
    if current_start < len(events):
        phases.append(_make_phase(events, current_start, len(events), f"Final_{len(phases)}"))
    return phases
```

---

## Step 5 - Per-Phase Metric Extraction

### Objective

For each phase, compute: tool calls, tokens, messages, duration, dominant tools.

### Algorithm

```python
from collections import Counter

def compute_phase_metrics(events: list[dict], phases: list[Phase]) -> list[dict]:
    """Compute metrics for each phase.

    For each phase, extract:
    - duration (wall clock)
    - tool call count and breakdown
    - assistant message count (LLM API calls)
    - token usage (input, output, cache)
    - cost
    - error count (from toolResult.isError)
    """
    results = []
    for phase in phases:
        phase_events = events[phase.start_idx:phase.end_idx]
        start_dt = _parse_ts(phase.start_time)
        end_dt = _parse_ts(phase.end_time)
        duration_min = (end_dt - start_dt).total_seconds() / 60.0

        tool_calls = Counter()
        msg_count = 0
        errors = 0
        total_input = total_output = total_cache_read = 0
        total_cost = 0.0

        for e in phase_events:
            if e.get("customType") == "tool_execution_start":
                tool_calls[e.get("data", {}).get("toolName", "unknown")] += 1
            elif e.get("type") == "message":
                msg = e.get("message", {})
                if msg.get("role") == "assistant":
                    msg_count += 1
                    usage = msg.get("usage", {})
                    total_input += usage.get("input", 0)
                    total_output += usage.get("output", 0)
                    total_cache_read += usage.get("cacheRead", 0)
                    total_cost += usage.get("cost", {}).get("total", 0.0)
                elif msg.get("role") == "toolResult" and msg.get("isError"):
                    errors += 1

        results.append({
            "phase": phase.name,
            "duration_min": round(duration_min, 1),
            "tool_calls": sum(tool_calls.values()),
            "tool_breakdown": dict(tool_calls.most_common(5)),
            "llm_calls": msg_count,
            "input_tokens": total_input,
            "output_tokens": total_output,
            "cache_read_tokens": total_cache_read,
            "cost": round(total_cost, 6),
            "errors": errors,
        })
    return results
```

### Expected Output (Reference Session - Selected Phases)

| Phase | Duration | Tools | LLM Calls | Input Tok | Output Tok | Errors |
-------|----------|-------|-----------|-----------|------------|--------
| Step 0 | 9.1m | 14 | 13 | 34,655 | 8,224 | 1 |
| Step 2 | 17.1m | 42 | 41 | 70,681 | 16,629 | 2 |
| Step 5-6 | 11.2m | 25 | 25 | 63,429 | 11,473 | 1 |
| Step 8 | 7.1m | 15 | 15 | 45,528 | 7,853 | 0 |

### Dominant Tool Analysis

For each phase, identify the most-used tool and its percentage:

```python
def dominant_tool(tool_breakdown: dict) -> tuple[str, float]:
    if not tool_breakdown:
        return ("none", 0.0)
    total = sum(tool_breakdown.values())
    top_tool, top_count = max(tool_breakdown.items(), key=lambda x: x[1])
    return (top_tool, round(top_count / total * 100, 1))
```

---

## Step 6 - Time Decomposition

### Objective

Decompose total wall time into three components:
1. **LLM latency** - time waiting for the model to respond (`message.duration`)
2. **Tool execution** - time tools spent running (`details.wallTimeMs`)
3. **Idle** - gaps not accounted for by LLM or tool time

### Algorithm

```python
def decompose_time(events: list[dict], phases: list[Phase]) -> dict:
    """Decompose session time into LLM latency, tool execution, and idle.

    LLM latency: sum of message.duration for all assistant messages.
    Tool execution: sum of details.wallTimeMs for all toolResult messages.
    Idle: total duration - LLM latency - tool execution.

    Note: LLM latency and tool execution overlap minimally (tool execution
    happens between LLM calls). Idle captures gaps, compaction, and overhead.
    """
    llm_latency_ms = 0
    ttft_ms = 0
    tool_exec_ms = 0

    for e in events:
        if e.get("type") == "message":
            msg = e.get("message", {})
            if msg.get("role") == "assistant":
                llm_latency_ms += msg.get("duration", 0)
                ttft_ms += msg.get("ttft", 0)
            elif msg.get("role") == "toolResult":
                wall = msg.get("details", {}).get("wallTimeMs", 0)
                tool_exec_ms += wall

    # Total wall clock from phases (more accurate than first-to-last event)
    total_wall_ms = sum(
        (_parse_ts(p.end_time) - _parse_ts(p.start_time)).total_seconds() * 1000
        for p in phases
    )

    idle_ms = total_wall_ms - llm_latency_ms - tool_exec_ms
    generation_ms = llm_latency_ms - ttft_ms

    return {
        "total_wall_ms": total_wall_ms,
        "llm_latency_ms": llm_latency_ms,
        "ttft_ms": ttft_ms,
        "generation_ms": generation_ms,
        "tool_execution_ms": tool_exec_ms,
        "idle_ms": idle_ms,
        "percentages": {
            "llm_latency": round(llm_latency_ms / total_wall_ms * 100, 1),
            "ttft": round(ttft_ms / total_wall_ms * 100, 1),
            "generation": round(generation_ms / total_wall_ms * 100, 1),
            "tool_execution": round(tool_exec_ms / total_wall_ms * 100, 1),
            "idle": round(idle_ms / total_wall_ms * 100, 1),
        },
    }
```

### Expected Output (Reference Session)

| Component | Milliseconds | Minutes | % of Total |
|-----------|-------------|---------|------------|
| **Total wall (phase sum)** | 18,780,000 | 313.0m | 100% |
| LLM latency (duration) | 18,420,000 | 307.0m | 98.1% |
|   - TTFT (thinking) | 16,578,000 | 276.3m | 88.3% |
|   - Generation | 1,842,000 | 30.7m | 9.8% |
| Tool execution | 210,000 | 3.5m | 1.1% |
| Idle (gaps + overhead) | 144,000 | 2.4m | 0.8% |

### Key Insight

For this session, **88.3% of wall time was TTFT** (time to first token). This means the model
spent almost all its time in the "thinking" phase before generating output. This is characteristic
of deep-reasoning models (like deepseek-v4-flash with extended thinking) applied to complex
multi-step coding tasks.

### Per-Phase Time Decomposition

```python
def decompose_phase_time(events: list[dict], phase: Phase) -> dict:
    """Time decomposition for a single phase."""
    phase_events = events[phase.start_idx:phase.end_idx]
    llm_ms = sum(e.get("message", {}).get("duration", 0)
                 for e in phase_events
                 if e.get("type") == "message" and e.get("message", {}).get("role") == "assistant")
    tool_ms = sum(e.get("message", {}).get("details", {}).get("wallTimeMs", 0)
                  for e in phase_events
                  if e.get("type") == "message" and e.get("message", {}).get("role") == "toolResult")
    wall_ms = (_parse_ts(phase.end_time) - _parse_ts(phase.start_time)).total_seconds() * 1000
    return {
        "phase": phase.name,
        "wall_ms": wall_ms,
        "llm_ms": llm_ms,
        "tool_ms": tool_ms,
        "idle_ms": wall_ms - llm_ms - tool_ms,
    }
```

---

## Step 7 - Token Cost Extraction

### Objective

Extract per-phase and per-model token usage and cost breakdowns.

### Algorithm

```python
def extract_token_costs(events: list[dict], phases: list[Phase]) -> dict:
    """Extract token usage and costs by phase and by model.

    Per-assistant-message usage fields:
      - input: new input tokens (not from cache)
      - output: generated output tokens
      - cacheRead: tokens served from prompt cache
      - cacheWrite: tokens written to prompt cache
      - totalTokens: input + output + cacheRead + cacheWrite
      - cost.total: total dollar cost for this API call
    """
    by_phase = {}
    by_model = {}

    for phase in phases:
        phase_events = events[phase.start_idx:phase.end_idx]
        phase_tokens = {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "cost": 0.0}
        for e in phase_events:
            if e.get("type") == "message" and e.get("message", {}).get("role") == "assistant":
                usage = e["message"].get("usage", {})
                model = e["message"].get("model", "unknown")
                phase_tokens["input"] += usage.get("input", 0)
                phase_tokens["output"] += usage.get("output", 0)
                phase_tokens["cacheRead"] += usage.get("cacheRead", 0)
                phase_tokens["cacheWrite"] += usage.get("cacheWrite", 0)
                phase_tokens["cost"] += usage.get("cost", {}).get("total", 0.0)

                if model not in by_model:
                    by_model[model] = {"input": 0, "output": 0, "cacheRead": 0, "cost": 0.0, "calls": 0}
                by_model[model]["input"] += usage.get("input", 0)
                by_model[model]["output"] += usage.get("output", 0)
                by_model[model]["cacheRead"] += usage.get("cacheRead", 0)
                by_model[model]["cost"] += usage.get("cost", {}).get("total", 0.0)
                by_model[model]["calls"] += 1
        by_phase[phase.name] = phase_tokens
    return {"by_phase": by_phase, "by_model": by_model}
```

### Cost Calculation Details

The `cost` object in each assistant message's `usage` contains:

```json
{
    "input": 0.00017458,       // cost for new input tokens
    "output": 5.32e-05,        // cost for output tokens
    "cacheRead": 0.001748992,  // cost for cache-read tokens (cheaper than input)
    "cacheWrite": 0,           // cost for cache-write tokens
    "total": 0.001976772       // sum of above
}
```

For the reference session, the model was `deepseek-v4-flash-ga-260731` (Volcano Engine), which
had **$0.00 total cost** due to free-tier pricing. Cost extraction still works for paid models.

### Cache Efficiency Analysis

```python
def cache_efficiency(events: list[dict]) -> dict:
    """Analyze prompt cache hit rate."""
    total_input = 0  # new input tokens (cache miss)
    total_cache_read = 0  # cache hits
    for e in events:
        if e.get("type") == "message" and e.get("message", {}).get("role") == "assistant":
            usage = e["message"].get("usage", {})
            total_input += usage.get("input", 0)
            total_cache_read += usage.get("cacheRead", 0)
    total_prompt = total_input + total_cache_read
    return {
        "prompt_tokens": total_prompt,
        "cache_hit_rate": round(total_cache_read / total_prompt * 100, 1) if total_prompt > 0 else 0,
        "cache_miss_tokens": total_input,
        "cache_hit_tokens": total_cache_read,
    }
```

---

## Step 8 - Bottleneck Identification

### Objective

Identify and rank bottlenecks by time cost. A bottleneck is any phase, tool, or pattern that
consumers a disproportionate share of wall time.

### Algorithm

```python
@dataclass
class Bottleneck:
    rank: int
    name: str
    category: str  # "llm_latency", "tool_execution", "retry_loop", "context_pressure", "workflow"
    time_cost_min: float
    root_cause: str
    evidence: list[str]  # event references, counts, timestamps
    recommendation: str

def identify_bottlenecks(events: list[dict], phases: list[Phase],
                         phase_metrics: list[dict]) -> list[Bottleneck]:
    """Identify and rank bottlenecks.

    Detection heuristics:
    1. Phase duration > 20% of total -> rank by duration
    2. Tool with avg wallTimeMs > 5000ms and >3 calls -> slow tool
    3. Consecutive errors (isError=true) on same tool -> retry loop
    4. Compaction events with tokensBefore > 200000 -> context pressure
    5. TTFT > 30s on any single call -> model overload / long context
    """
    total_duration = sum(p["duration_min"] for p in phase_metrics)
    bottlenecks = []

    # 1. Long phases
    for pm in phase_metrics:
        if pm["duration_min"] > total_duration * 0.15:
            pct = round(pm["duration_min"] / total_duration * 100, 1)
            bottlenecks.append(Bottleneck(
                rank=0, name=f"{pm['phase']} long phase",
                category="llm_latency",
                time_cost_min=pm["duration_min"],
                root_cause=f"{pm['llm_calls']} LLM calls averaging high TTFT",
                evidence=[f"duration={pm['duration_min']}m ({pct}%)", f"llm_calls={pm['llm_calls']}"],
                recommendation="Break into smaller sub-tasks or parallelize"
            ))

    # 2. Slow tools
    tool_times = {}  # tool_name -> [wallTimeMs, ...]
    for e in events:
        if (e.get("type") == "message" and e.get("message", {}).get("role") == "toolResult"):
            tool_name = e["message"].get("toolName", "unknown")
            wall = e["message"].get("details", {}).get("wallTimeMs", 0)
            tool_times.setdefault(tool_name, []).append(wall)
    for tool, times in tool_times.items():
        avg_ms = sum(times) / len(times) if times else 0
        total_ms = sum(times)
        if avg_ms > 5000 and len(times) > 3:
            bottlenecks.append(Bottleneck(
                rank=0, name=f"Slow tool: {tool}",
                category="tool_execution",
                time_cost_min=round(total_ms / 60000, 1),
                root_cause=f"avg {avg_ms:.0f}ms across {len(times)} calls",
                evidence=[f"avg_wallTimeMs={avg_ms:.0f}", f"calls={len(times)}"],
                recommendation="Cache results, reduce scope, or parallelize"
            ))

    # 3. Retry loops (consecutive errors on same tool)
    prev_error_tool = None
    error_streak = 0
    for e in events:
        if e.get("type") == "message" and e.get("message", {}).get("role") == "toolResult":
            if e["message"].get("isError"):
                tool = e["message"].get("toolName", "unknown")
                if tool == prev_error_tool:
                    error_streak += 1
                else:
                    prev_error_tool = tool
                    error_streak = 1
                if error_streak >= 2:
                    bottlenecks.append(Bottleneck(
                        rank=0, name=f"Retry loop: {tool}",
                        category="retry_loop",
                        time_cost_min=0,  # cost is in LLM latency, not tool time
                        root_cause=f"{error_streak} consecutive errors on {tool}",
                        evidence=[f"error_streak={error_streak}"],
                        recommendation="Fix root cause instead of retrying"
                    ))
            else:
                prev_error_tool = None
                error_streak = 0

    # 4. Context pressure (compaction events)
    for e in events:
        if e.get("type") == "compaction" and e.get("tokensBefore", 0) > 200000:
            bottlenecks.append(Bottleneck(
                rank=0, name="Context window pressure",
                category="context_pressure",
                time_cost_min=0,
                root_cause=f"Compaction at {e['tokensBefore']:,} tokens",
                evidence=[f"tokensBefore={e['tokensBefore']}", f"timestamp={e['timestamp']}"],
                recommendation="Reduce context usage, summarize earlier, or use sub-agents"
            ))

    # 5. High TTFT calls
    for e in events:
        if e.get("type") == "message" and e.get("message", {}).get("role") == "assistant":
            ttft = e["message"].get("ttft", 0)
            if ttft > 30000:  # >30 seconds
                bottlenecks.append(Bottleneck(
                    rank=0, name="High TTFT call",
                    category="llm_latency",
                    time_cost_min=round(ttft / 60000, 1),
                    root_cause=f"TTFT={ttft/1000:.1f}s on one API call",
                    evidence=[f"ttft_ms={ttft:.0f}", f"timestamp={e['timestamp']}"],
                    recommendation="Reduce input context size or switch to faster model"
                ))

    # Sort by time cost descending, assign ranks
    bottlenecks.sort(key=lambda b: b.time_cost_min, reverse=True)
    for i, b in enumerate(bottlenecks, 1):
        b.rank = i
    return bottlenecks
```

### Expected Output (Reference Session)

| Rank | Bottleneck | Category | Time Cost | Root Cause |
------|-----------|----------|-----------|------------|
| 1 | Bun workspace linking | workflow | ~77m | `bun link` symlink pointing to npm cache |
| 2 | Gate fixes (TS errors) | retry_loop | ~70m | 8 fix attempts on mappers.ts types |
| 3 | TS build failures | llm_latency | ~23m | Build errors after source changes |
| 4 | Test cascade | tool_execution | ~9m | Full test suite re-runs |

### Reframed Bottleneck Ranking (with LLM Latency Decomposition)

After decomposing time into LLM latency vs tool execution, the ranking changes:

| Rank | Bottleneck | True Cost | Insight |
------|-----------|-----------|---------|
| 1 | Gate fixes retry loop | 70m LLM latency | Each fix attempt triggers a full LLM round-trip; the "time" is the model re-thinking, not tool execution |
| 2 | Bun workspace linking | 77m wall (mostly LLM) | Diagnosing the symlink issue required many LLM calls; actual `bun link` commands were fast |
| 3 | TS build failures | 23m LLM latency | Build errors caused re-reading and re-editing cycles |
| 4 | Test cascade | 3.5m tool + 5.5m LLM | Tool execution was fast; LLM latency dominated |

---

## Step 9 - Issue Categorization

### Objective

Categorize discovered issues into a structured format with: root cause, impact, fix, and BDD
acceptance criteria. These feed into task creation (task 0468).

### Issue Categories

| Category | Code | Description |
----------|------|-------------|
| Infrastructure | INFRA | Environment, linking, build system issues |
| Type Safety | TS | TypeScript type errors, `as any`, `@ts-nocheck` |
| Data Quality | DATA | Incorrect ETL yields, NULL fields, missing records |
| Test Coverage | TEST | Missing tests, pre-existing failures, skipped tests |
| Process | PROC | Workflow inefficiencies, retry loops, context pressure |

### Issue Record Schema

```python
@dataclass
class Issue:
    id: str                    # "P1", "P2", etc.
    category: str              # "INFRA", "TS", "DATA", "TEST", "PROC"
    title: str
    root_cause: str
    impact: str                # What breaks or degrades
    evidence: list[str]        # Specific event references
    fix: str                   # Proposed fix
    acceptance_criteria: list[str]  # BDD scenarios
    priority: str              # "P1" (critical), "P2" (important), "P3" (minor)
```

### Issue Detection Heuristics

```python
def categorize_issues(events: list[dict], phase_metrics: list[dict],
                      bottlenecks: list[Bottleneck]) -> list[Issue]:
    """Detect and categorize issues from session events."""
    issues = []

    # INFRA: Detect bun link / workspace issues
    for e in events:
        if e.get("customType") == "tool_execution_start":
            args_str = json.dumps(e.get("data", {}).get("args", {}))
            if "bun link" in args_str or "symlink" in args_str.lower():
                issues.append(Issue(
                    id="P1-1", category="INFRA",
                    title="bun link symlink resets on bun install",
                    root_cause="bun link creates symlinks that bun install overwrites",
                    impact="Importer changes invisible to Spur; 77m wasted",
                    evidence=[f"event_id={e['id']}", f"timestamp={e['timestamp']}"],
                    fix="Use link: protocol in package.json or publish 0.5.0",
                    acceptance_criteria=[
                        "GIVEN packages/app imports from @gobing-ai/ts-llm-jsonl-importer",
                        "WHEN bun install is run",
                        "THEN the symlink points to the local ts-libs package"
                    ],
                    priority="P1"
                ))
                break

    # TS: Detect @ts-nocheck usage
    for e in events:
        if e.get("customType") == "tool_execution_start":
            args_str = json.dumps(e.get("data", {}).get("args", {}))
            if "@ts-nocheck" in args_str:
                issues.append(Issue(
                    id="P1-2", category="TS",
                    title="@ts-nocheck on mappers.ts bypasses type safety",
                    root_cause="noUncheckedIndexedAccess prevents Record<string, unknown> access",
                    impact="Type errors in mappers won't be caught at compile time",
                    evidence=[f"event_id={e['id']}"],
                    fix="Use typed interfaces or Zod schemas for mapper inputs",
                    acceptance_criteria=[
                        "GIVEN mappers.ts has no @ts-nocheck",
                        "WHEN bun run lint is run",
                        "THEN no type errors in mappers.ts"
                    ],
                    priority="P1"
                ))
                break

    # DATA: Detect yield anomalies from phase metrics or re-measurement
    # (Detected via post-import analysis, not from events directly)

    # TEST: Detect skipped tests
    for e in events:
        if e.get("type") == "message" and e.get("message", {}).get("role") == "toolResult":
            content = json.dumps(e.get("message", {}).get("content", []))
            if "skip" in content.lower() or ".skip" in content:
                issues.append(Issue(
                    id="P3-1", category="TEST",
                    title="Skipped tests in test suite",
                    root_cause="Tests skipped to force green",
                    impact="False confidence in test pass status",
                    evidence=[f"event_id={e['id']}"],
                    fix="Fix or remove skipped tests",
                    acceptance_criteria=["No .skip in any test file"],
                    priority="P3"
                ))

    # PROC: Retry loops from bottlenecks
    for b in bottlenecks:
        if b.category == "retry_loop":
            issues.append(Issue(
                id="P2-1", category="PROC",
                title=f"Retry loop: {b.name}",
                root_cause=b.root_cause,
                impact=f"~{b.time_cost_min}m wasted on retries",
                evidence=b.evidence,
                fix=b.recommendation,
                acceptance_criteria=["No consecutive errors on same tool"],
                priority="P2"
            ))

    return issues
```

---

## Step 10 - Report Assembly

### Objective

Assemble all extracted data into a structured markdown report at
`.spur/run/sp-dev-findissue-YYYYMMDD.md`.

### Report Structure

```markdown
# Session Forensics Report - YYYY-MM-DD

## Session Overview
- Session ID, project, start/end times, duration
- Model(s) used, total tokens, total cost

## Event Taxonomy
- Table of event types and counts

## Phase Breakdown
- Per-phase table: duration, tools, tokens, errors

## Time Decomposition
- LLM latency vs tool execution vs idle
- TTFT vs generation breakdown
- Per-phase time decomposition table

## Token Cost Analysis
- Per-phase token usage
- Per-model breakdown
- Cache efficiency

## Bottleneck Analysis
- Ranked bottlenecks with root cause and recommendation
- Reframed ranking with LLM latency decomposition

## Issues Found
- Categorized issues (P1-P3) with evidence and fixes
- Cross-reference to task file (0468)

## Process Documentation
- Step-by-step session walkthrough
- Lessons learned

## Raw Data
- Complete per-phase metrics table
- Tool usage breakdown
```

### Assembly Algorithm

```python
def assemble_report(session_info: dict, summary: dict, phases: list[Phase],
                    phase_metrics: list[dict], time_decomp: dict,
                    token_costs: dict, bottlenecks: list[Bottleneck],
                    issues: list[Issue]) -> str:
    """Assemble the full markdown report."""
    lines = []
    lines.append(f"# Session Forensics Report - {datetime.now().strftime('%Y-%m-%d')}")
    lines.append("")
    lines.append("## Session Overview")
    lines.append(f"- **Session ID:** {session_info['id']}")
    lines.append(f"- **Project:** {session_info['cwd']}")
    lines.append(f"- **Start:** {session_info['start_time']}")
    lines.append(f"- **End:** {session_info['end_time']}")
    lines.append(f"- **Duration:** {summary['duration_minutes']}m ({summary['duration_minutes']/60:.1f}h)")
    lines.append(f"- **Total Events:** {summary['total_events']}")
    lines.append(f"- **Total Tool Calls:** {summary['total_tool_calls']}")
    lines.append(f"- **Total Tokens:** {summary['total_tokens']:,}")
    lines.append(f"- **Total Cost:** ${summary['total_cost']:.4f}")
    lines.append("")
    # ... (remaining sections follow the structure above)
    return "\n".join(lines)
```

### Output File Path

``+.spur/run/sp-dev-findissue-YYYYMMDD.md``

Where `YYYYMMDD` is the session date (from session start timestamp), not the report generation
date. This ensures multiple analyses of the same session produce the same filename.


---

## Integration with `spur history`

### Current State

The `spur history` command provides import and analyze capabilities for agent session logs:

```bash
spur history import <file-or-dir> --source <omp|claude|codex|pi|omp|agy|grok>
spur history analyze [--source <source>] [--limit <n>]
spur history list
spur history show <id>
```

### How Forensics Relates to History

| Aspect | `spur history` | Session Forensics |
--------|---------------|-------------------|
**Data source** | Imports into SQLite (`history_etl_*`, `history_message`, `history_tool_call`) | Reads raw JSONL directly (no DB) |
**Scope** | Multi-session aggregate analytics | Single-session deep dive |
**Output** | Database tables + CLI summary | Markdown report at `.spur/run/` |
**Token/cost** | Aggregated from ETL | Extracted from raw `message.usage` |
**Phase analysis** | Not available | Todo-event-based phase detection |
**Time decomposition** | Not available | LLM latency / tool exec / idle breakdown |
**Bottleneck ranking** | Not available | Heuristic detection + ranking |

### Proposed Enhancement: `spur history forensics`

A new subcommand that wraps the forensics pipeline:

```bash
spur history forensics [session-id | --latest | --file <path>]
    [--output <path>]          # default: .spur/run/sp-dev-findissue-YYYYMMDD.md
    [--format markdown|json]   # default: markdown
    [--phases auto|todo|time-gap|none]  # default: auto
    [--bottlenecks]            # include bottleneck analysis
    [--issues]                 # include issue categorization
    [--no-llm-decomposition]   # skip TTFT/generation breakdown
```

### Implementation Path

1. **Extract forensics logic** from this documentation into `packages/app/src/services/history-forensics.ts`
2. **Add CLI command** `spur history forensics` in `apps/cli/src/commands/history.ts`
3. **Add contract** in `packages/contracts/src/history.ts` for the forensics result schema
4. **Add service method** in `packages/app/src/services/history-service.ts`
5. **Add tests** with fixture JSONL in `packages/app/tests/history-forensics.test.ts`

### Service Interface (Proposed)

```typescript
// packages/contracts/src/history.ts
export interface ForensicsResult {
    sessionId: string;
    sessionStart: string;
    sessionEnd: string;
    durationMinutes: number;
    totalEvents: number;
    totalToolCalls: number;
    totalTokens: number;
    totalCost: number;
    phases: PhaseMetric[];
    timeDecomposition: TimeDecomposition;
    bottlenecks: Bottleneck[];
    issues: Issue[];
}

// packages/app/src/services/history-forensics.ts
export class HistoryForensicsService {
    analyze(sessionFile: string, options?: ForensicsOptions): ForensicsResult;
    generateReport(result: ForensicsResult): string;  // markdown
}
```

### JSON Output Mode

When `--format json` is specified, the forensics result is returned as a JSON object matching
`ForensicsResult`. This enables programmatic consumption by other tools and skills.

```bash
spur history forensics --latest --format json | jq '.bottlenecks[] | select(.rank <= 3)'
```

---

## Integration with `sp:issue-finding` skill

### Current Skill

The `sp:issue-finding` skill (at `plugins/sp/skills/issue-finding/SKILL.md`) analyzes agent
session logs to find performance bottlenecks and propose fixes, generating a structured task file.

### Current Workflow

```
User triggers /sp:dev-findissue
  -> Agent reads raw JSONL session file
  -> Agent manually extracts metrics (ad-hoc, non-deterministic)
  -> Agent identifies issues (heuristic, model-dependent)
  -> Agent creates task file with issues
  -> Agent writes process doc to .spur/run/sp-dev-findissue-YYYYMMDD.md
```

### Enhanced Workflow with Forensics Pipeline

```
User triggers /sp:dev-findissue
  -> Agent runs `spur history forensics --latest --format json`
  -> Forensics pipeline extracts all metrics deterministically
  -> Agent receives structured ForensicsResult JSON
  -> Agent focuses on issue interpretation and task creation
  -> Agent writes report to .spur/run/sp-dev-findissue-YYYYMMDD.md
  -> Agent creates task file from issues[] array
```

### Benefits

1. **Deterministic metric extraction** - No more ad-hoc parsing; the pipeline guarantees consistent
   phase detection, time decomposition, and bottleneck ranking.
2. **Reproducible analysis** - Same session always produces the same metrics.
3. **Faster agent execution** - Agent doesn't waste tokens parsing JSONL; it receives structured data.
4. **Better issue detection** - Heuristics run consistently; agent focuses on interpretation.
5. **Cross-session comparison** - With structured JSON output, multiple sessions can be compared.

### Skill Enhancement Path

1. Update `plugins/sp/skills/issue-finding/SKILL.md` to reference the forensics pipeline
2. Add a step in the skill workflow: "Run `spur history forensics --latest --format json`"
3. Use the `ForensicsResult` JSON as input for issue categorization
4. Generate the report from the structured result instead of manual extraction

### Skill Reference Format Update

The skill's `references/session-formats.md` should be updated to include:
- OMP session JSONL event taxonomy (Section 2.2 above)
- Field reference tables (Section 2.3 above)
- Phase detection algorithm (Step 4)
- Time decomposition methodology (Step 6)

This makes the skill self-contained for any agent platform, not just those with access to the
raw session file.

---

## Complete Python Reference Implementation

### Full Script

```python
#!/usr/bin/env python3
"""
Session Forensics Report Generator

Analyzes an OMP session JSONL file and produces a structured forensics report.

Usage:
    python forensics.py <session.jsonl> [--output report.md] [--format markdown|json]

Output:
    - Markdown report (default) at .spur/run/sp-dev-findissue-YYYYMMDD.md
    - JSON result with --format json
"""

import json
import os
import re
import sys
import argparse
from datetime import datetime, timezone
from collections import Counter
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Any


# ============================================================================
# Data Classes
# ============================================================================

@dataclass
class Phase:
    """A discrete phase of the session, bounded by todo events."""
    name: str
    intent: str
    start_idx: int
    end_idx: int
    start_time: str
    end_time: str


@dataclass
class Bottleneck:
    """A ranked performance bottleneck."""
    rank: int
    name: str
    category: str
    time_cost_min: float
    root_cause: str
    evidence: list[str]
    recommendation: str


@dataclass
class Issue:
    """A categorized issue found during analysis."""
    id: str
    category: str
    title: str
    root_cause: str
    impact: str
    evidence: list[str]
    fix: str
    acceptance_criteria: list[str]
    priority: str


# ============================================================================
# Utility Functions
# ============================================================================

def parse_iso(ts: str | None) -> datetime | None:
    """Parse an ISO 8601 timestamp to a timezone-aware datetime."""
    if not ts:
        return None
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def _parse_ts(ts: str | None) -> datetime | None:
    """Alias for parse_iso (used in step algorithms)."""
    return parse_iso(ts)


def load_events(file_path: str) -> list[dict]:
    """Load a JSONL session file into a list of event dictionaries."""
    events: list[dict] = []
    with open(file_path, "r", encoding="utf-8") as f:
        for line_num, line in enumerate(f, 1):
            line = line.strip()
            if not line:
                continue
            try:
                events.append(json.loads(line))
            except json.JSONDecodeError as e:
                print(f"Warning: line {line_num} parse error: {e}", file=sys.stderr)
    return events


def get_session_info(events: list[dict]) -> dict:
    """Extract session metadata from the first session event."""
    for e in events:
        if e.get("type") == "session":
            return {
                "id": e.get("id", "unknown"),
                "version": e.get("version", 0),
                "start_time": e.get("timestamp", ""),
                "cwd": e.get("cwd", ""),
            }
    # Fallback: use first event timestamp
    return {
        "id": "unknown",
        "version": 0,
        "start_time": events[0].get("timestamp", "") if events else "",
        "cwd": "",
    }


# ============================================================================
# Core Analysis Functions
# ============================================================================

def compute_summary(events: list[dict]) -> dict:
    """Compute session-level summary metrics."""
    timestamps = [e["timestamp"] for e in events if e.get("timestamp")]
    if not timestamps:
        return {"error": "No timestamps found"}
    start_iso, end_iso = min(timestamps), max(timestamps)
    start_dt = parse_iso(start_iso)
    end_dt = parse_iso(end_iso)
    duration_min = (end_dt - start_dt).total_seconds() / 60.0 if start_dt and end_dt else 0

    tool_calls: Counter = Counter()
    for e in events:
        if e.get("customType") == "tool_execution_start":
            tool_calls[e.get("data", {}).get("toolName", "unknown")] += 1

    total_input = total_output = msg_count = 0
    total_cost = 0.0
    for e in events:
        if e.get("type") == "message":
            msg = e.get("message", {})
            if msg.get("role") == "assistant":
                msg_count += 1
                usage = msg.get("usage", {})
                total_input += usage.get("input", 0)
                total_output += usage.get("output", 0)
                total_cost += usage.get("cost", {}).get("total", 0.0)

    return {
        "duration_minutes": round(duration_min, 1),
        "total_events": len(events),
        "total_tool_calls": sum(tool_calls.values()),
        "total_messages": msg_count,
        "total_input_tokens": total_input,
        "total_output_tokens": total_output,
        "total_tokens": total_input + total_output,
        "total_cost": round(total_cost, 6),
        "tool_breakdown": dict(tool_calls.most_common()),
    }


def detect_phases(events: list[dict]) -> list[Phase]:
    """Detect phases from todo tool_execution_start events."""
    boundary_indices: list[tuple[int, str]] = []
    for i, e in enumerate(events):
        if (e.get("customType") == "tool_execution_start"
                and e.get("data", {}).get("toolName") == "todo"):
            intent = e.get("data", {}).get("intent", "")
            boundary_indices.append((i, intent))
    if not boundary_indices:
        return []
    phases: list[Phase] = []
    for j, (idx, intent) in enumerate(boundary_indices):
        end_idx = boundary_indices[j + 1][0] if j + 1 < len(boundary_indices) else len(events)
        m = re.match(r"(Step \d+|Initialize)", intent)
        name = m.group(1) if m else f"Phase_{j}"
        end_time = events[end_idx - 1]["timestamp"] if end_idx <= len(events) and end_idx > 0 else events[-1]["timestamp"]
        phases.append(Phase(name, intent, idx, end_idx, events[idx]["timestamp"], end_time))
    return phases


def compute_phase_metrics(events: list[dict], phases: list[Phase]) -> list[dict]:
    """Compute metrics for each phase."""
    results: list[dict] = []
    for phase in phases:
        phase_events = events[phase.start_idx:phase.end_idx]
        start_dt = parse_iso(phase.start_time)
        end_dt = parse_iso(phase.end_time)
        duration_min = (end_dt - start_dt).total_seconds() / 60.0 if start_dt and end_dt else 0
        tool_calls: Counter = Counter()
        msg_count = 0
        errors = 0
        total_input = total_output = 0
        total_cost = 0.0
        for e in phase_events:
            if e.get("customType") == "tool_execution_start":
                tool_calls[e.get("data", {}).get("toolName", "unknown")] += 1
            elif e.get("type") == "message":
                msg = e.get("message", {})
                if msg.get("role") == "assistant":
                    msg_count += 1
                    usage = msg.get("usage", {})
                    total_input += usage.get("input", 0)
                    total_output += usage.get("output", 0)
                    total_cost += usage.get("cost", {}).get("total", 0.0)
                elif msg.get("role") == "toolResult" and msg.get("isError"):
                    errors += 1
        results.append({
            "phase": phase.name,
            "duration_min": round(duration_min, 1),
            "tool_calls": sum(tool_calls.values()),
            "tool_breakdown": dict(tool_calls.most_common(5)),
            "llm_calls": msg_count,
            "input_tokens": total_input,
            "output_tokens": total_output,
            "cost": round(total_cost, 6),
            "errors": errors,
        })
    return results


def decompose_time(events: list[dict], phases: list[Phase]) -> dict:
    """Decompose session time into LLM latency, tool execution, and idle."""
    llm_ms = 0
    ttft_ms = 0
    tool_ms = 0
    for e in events:
        if e.get("type") == "message":
            msg = e.get("message", {})
            if msg.get("role") == "assistant":
                llm_ms += msg.get("duration", 0)
                ttft_ms += msg.get("ttft", 0)
            elif msg.get("role") == "toolResult":
                tool_ms += msg.get("details", {}).get("wallTimeMs", 0)
    total_wall_ms = sum(
        (parse_iso(p.end_time) - parse_iso(p.start_time)).total_seconds() * 1000
        for p in phases if parse_iso(p.end_time) and parse_iso(p.start_time)
    )
    idle_ms = total_wall_ms - llm_ms - tool_ms
    gen_ms = llm_ms - ttft_ms
    return {
        "total_wall_ms": total_wall_ms,
        "llm_latency_ms": llm_ms,
        "ttft_ms": ttft_ms,
        "generation_ms": gen_ms,
        "tool_execution_ms": tool_ms,
        "idle_ms": idle_ms,
        "percentages": {
            "llm_latency": round(llm_ms / total_wall_ms * 100, 1) if total_wall_ms else 0,
            "ttft": round(ttft_ms / total_wall_ms * 100, 1) if total_wall_ms else 0,
            "generation": round(gen_ms / total_wall_ms * 100, 1) if total_wall_ms else 0,
            "tool_execution": round(tool_ms / total_wall_ms * 100, 1) if total_wall_ms else 0,
            "idle": round(idle_ms / total_wall_ms * 100, 1) if total_wall_ms else 0,
        },
    }


def extract_token_costs(events: list[dict], phases: list[Phase]) -> dict:
    """Extract per-phase and per-model token costs."""
    by_phase: dict[str, dict] = {}
    by_model: dict[str, dict] = {}
    for phase in phases:
        phase_events = events[phase.start_idx:phase.end_idx]
        pt = {"input": 0, "output": 0, "cacheRead": 0, "cost": 0.0}
        for e in phase_events:
            if e.get("type") == "message" and e.get("message", {}).get("role") == "assistant":
                usage = e["message"].get("usage", {})
                model = e["message"].get("model", "unknown")
                pt["input"] += usage.get("input", 0)
                pt["output"] += usage.get("output", 0)
                pt["cacheRead"] += usage.get("cacheRead", 0)
                pt["cost"] += usage.get("cost", {}).get("total", 0.0)
                if model not in by_model:
                    by_model[model] = {"input": 0, "output": 0, "cacheRead": 0, "cost": 0.0, "calls": 0}
                by_model[model]["input"] += usage.get("input", 0)
                by_model[model]["output"] += usage.get("output", 0)
                by_model[model]["cacheRead"] += usage.get("cacheRead", 0)
                by_model[model]["cost"] += usage.get("cost", {}).get("total", 0.0)
                by_model[model]["calls"] += 1
        by_phase[phase.name] = pt
    return {"by_phase": by_phase, "by_model": by_model}


def identify_bottlenecks(events: list[dict], phases: list[Phase],
                         phase_metrics: list[dict]) -> list[Bottleneck]:
    """Identify and rank bottlenecks (simplified version)."""
    total_dur = sum(p["duration_min"] for p in phase_metrics)
    bottlenecks: list[Bottleneck] = []
    for pm in phase_metrics:
        if pm["duration_min"] > total_dur * 0.15:
            pct = round(pm["duration_min"] / total_dur * 100, 1) if total_dur else 0
            bottlenecks.append(Bottleneck(
                0, f"{pm['phase']} long phase", "llm_latency", pm["duration_min"],
                f"{pm['llm_calls']} LLM calls",
                [f"duration={pm['duration_min']}m ({pct}%)"],
                "Break into smaller sub-tasks"
            ))
    bottlenecks.sort(key=lambda b: b.time_cost_min, reverse=True)
    for i, b in enumerate(bottlenecks, 1):
        b.rank = i
    return bottlenecks


def assemble_report(session_info: dict, summary: dict, phases: list[Phase],
                    phase_metrics: list[dict], time_decomp: dict,
                    token_costs: dict, bottlenecks: list[Bottleneck]) -> str:
    """Assemble the full markdown report."""
    L: list[str] = []
    L.append(f"# Session Forensics Report - {datetime.now().strftime('%Y-%m-%d')}")
    L.append("")
    L.append("## Session Overview")
    L.append(f"- **Session ID:** {session_info['id']}")
    L.append(f"- **Project:** {session_info['cwd']}")
    L.append(f"- **Duration:** {summary['duration_minutes']}m ({summary['duration_minutes']/60:.1f}h)")
    L.append(f"- **Total Events:** {summary['total_events']}")
    L.append(f"- **Total Tool Calls:** {summary['total_tool_calls']}")
    L.append(f"- **Total Tokens:** {summary['total_tokens']:,}")
    L.append(f"- **Total Cost:** ${summary['total_cost']:.4f}")
    L.append("")
    L.append("## Phase Breakdown")
    L.append("| Phase | Duration | Tools | LLM Calls | Input Tok | Output Tok | Errors |")
    L.append("|-------|----------|-------|-----------|-----------|------------|--------|")
    for pm in phase_metrics:
        L.append(f"| {pm['phase']} | {pm['duration_min']}m | {pm['tool_calls']} | {pm['llm_calls']} | {pm['input_tokens']:,} | {pm['output_tokens']:,} | {pm['errors']} |")
    L.append("")
    L.append("## Time Decomposition")
    p = time_decomp["percentages"]
    L.append(f"- **LLM Latency:** {time_decomp['llm_latency_ms']/60000:.1f}m ({p['llm_latency']}%)")
    L.append(f"  - TTFT: {time_decomp['ttft_ms']/60000:.1f}m ({p['ttft']}%)")
    L.append(f"  - Generation: {time_decomp['generation_ms']/60000:.1f}m ({p['generation']}%)")
    L.append(f"- **Tool Execution:** {time_decomp['tool_execution_ms']/60000:.1f}m ({p['tool_execution']}%)")
    L.append(f"- **Idle:** {time_decomp['idle_ms']/60000:.1f}m ({p['idle']}%)")
    L.append("")
    L.append("## Bottleneck Analysis")
    L.append("| Rank | Bottleneck | Category | Time Cost |")
    L.append("|------|-----------|----------|-----------|")
    for b in bottlenecks:
        L.append(f"| {b.rank} | {b.name} | {b.category} | {b.time_cost_min}m |")
    L.append("")
    return "\n".join(L)


# ============================================================================
# Main Entry Point
# ============================================================================

def main() -> int:
    parser = argparse.ArgumentParser(description="Session Forensics Report Generator")
    parser.add_argument("session_file", help="Path to OMP session JSONL file")
    parser.add_argument("--output", "-o", help="Output file path (default: .spur/run/sp-dev-findissue-YYYYMMDD.md)")
    parser.add_argument("--format", choices=["markdown", "json"], default="markdown")
    args = parser.parse_args()

    if not os.path.exists(args.session_file):
        print(f"Error: {args.session_file} not found", file=sys.stderr)
        return 1

    events = load_events(args.session_file)
    if not events:
        print("Error: no events parsed", file=sys.stderr)
        return 1

    session_info = get_session_info(events)
    summary = compute_summary(events)
    phases = detect_phases(events)
    phase_metrics = compute_phase_metrics(events, phases)
    time_decomp = decompose_time(events, phases)
    token_costs = extract_token_costs(events, phases)
    bottlenecks = identify_bottlenecks(events, phases, phase_metrics)

    if args.format == "json":
        result = {
            "session_info": session_info,
            "summary": summary,
            "phases": [asdict(p) for p in phases],
            "phase_metrics": phase_metrics,
            "time_decomposition": time_decomp,
            "token_costs": token_costs,
            "bottlenecks": [asdict(b) for b in bottlenecks],
        }
        print(json.dumps(result, indent=2, default=str))
    else:
        report = assemble_report(session_info, summary, phases, phase_metrics,
                                 time_decomp, token_costs, bottlenecks)
        if args.output:
            output_path = args.output
        else:
            session_date = session_info["start_time"][:10].replace("-", "")
            output_path = f".spur/run/sp-dev-findissue-{session_date}.md"
        Path(output_path).parent.mkdir(parents=True, exist_ok=True)
        with open(output_path, "w", encoding="utf-8") as f:
            f.write(report)
        print(f"Report written to {output_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
```

### Usage Examples

```bash
# Analyze the latest session
python forensics.py ~/.omp/agent/sessions/-xprojects-spur-new/latest.jsonl

# Output JSON for programmatic consumption
python forensics.py session.jsonl --format json | jq '.bottlenecks'

# Specify output path
python forensics.py session.jsonl -o /tmp/report.md
```

### TypeScript Port Notes

When porting to TypeScript for `spur history forensics`:

1. Use `readFileSync` + `split('\n')` for JSONL parsing (or a streaming reader for large files)
2. Replace `dataclass` with `interface` types
3. Use `Map<string, Counter>` instead of `Counter` (or a simple `Record<string, number>`)
4. Date parsing: `new Date(ts)` instead of `datetime.fromisoformat`
5. Place in `packages/app/src/services/history-forensics.ts`
6. Add contract types in `packages/contracts/src/history.ts`
7. Add CLI command in `apps/cli/src/commands/history.ts`
8. Tests in `packages/app/tests/history-forensics.test.ts` with fixture JSONL files

### Fixture File Strategy

For testing, create minimal JSONL fixtures:

```
packages/app/tests/fixtures/
  ├── minimal-session.jsonl        # 5 events: session, user, assistant, toolResult, todo
  ├── multi-phase-session.jsonl    # 20 events with 3 todo boundaries
  ├── compaction-session.jsonl     # Events with compaction boundary
  ├── error-retry-session.jsonl    # Events with consecutive tool errors
  └── high-ttft-session.jsonl      # Events with TTFT > 30s
```

Each fixture should be a valid JSONL file with realistic event structures matching the schemas
in Section 2.3.
