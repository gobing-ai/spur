# Antigravity CLI timing feasibility, 2026-12-30

**Keep tool durations unknown.** None of 545 sampled calls supplied a per-call clock or identifier.
The sample covers 11 unique agy sessions from the top 20 sessions in each local analysis for
Dec 26–29 Pacific. Dec 28 contributes only raw data because its report failed validation.
This sample cannot establish coverage for all installations or unexamined sessions.

In each transcript variant the same counts appeared. Count one variant only. Of 279 responses
containing tools, 115 carried multiple calls (381 calls). Using the response and tool name as a
key would leave 213 calls indistinguishable from an earlier call in the same response. The only
tool fields were `name` and `args`. A parent creation time and the next message time cannot
establish when an individual call finished.

The active importer is `@gobing-ai/ts-llm-jsonl-importer@0.9.14`. Its `src/sources.ts:196–204`
selects `agySplit`. In `src/mappers.ts:1936–1948,2051–2069` it uses the parent timestamp and
leaves completion and duration unset. The optional Spur enrichment records in
`packages/domain/src/analytics/antigravity-etl.ts:39–63` have no timing fields.

Revisit when an upstream fixture carries a stable call identity and either elapsed time or
ordered endpoints. Prove unique matching, ambiguous and missing calls remaining null, measured
zero retained, repeat-import idempotence and unchanged usage on an isolated copy. Preserve a
restorable snapshot before any authorized historical write. No historical data changed here.

## Reproduction

Run from the original checkout with Python 3.11+ and retained local artifacts. Only counts
leave the process. The assertion flags vendor schema drift.

```python
import collections, datetime, json, pathlib, zoneinfo

root = pathlib.Path(".spur/run")
sessions = set()
for run in ("04e6095e", "f0f8f6e3", "330a7f78", "8d592597"):
    artifact, = root.glob(run + "*-history-anatomy-current.json")
    rows = json.loads(artifact.read_text())["bySession"]
    sessions.update(row["sessionId"] for row in rows if row["source"] == "agy")

zone = zoneinfo.ZoneInfo("America/Los_Angeles")
base = pathlib.Path.home() / ".gemini/antigravity-cli/brain"
for name in ("transcript.jsonl", "transcript_full.jsonl"):
    counts = collections.Counter()
    for session in sessions:
        assert len(session) == 36 and set(session) <= set("0123456789abcdef-")
        with (base / session / ".system_generated/logs" / name).open() as stream:
            for line in stream:
                row = json.loads(line)
                calls = row.get("tool_calls")
                if not calls or row["type"] != "PLANNER_RESPONSE":
                    continue
                when = datetime.datetime.fromisoformat(row["created_at"]).astimezone(zone)
                if not "2026-12-26" <= when.date().isoformat() <= "2026-12-29":
                    continue
                assert all(set(call) == {"name", "args"} for call in calls)
                counts.update(responses=1, calls=len(calls), multi=int(len(calls) > 1),
                              multi_calls=len(calls) if len(calls) > 1 else 0,
                              collisions=len(calls) - len({call["name"] for call in calls}))
    print(name, len(sessions), dict(counts))
```
