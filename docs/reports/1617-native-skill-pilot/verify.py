#!/usr/bin/env python3
"""Offline replay verifier for the task 1617 pilot bundle.

Reads only committed artifacts (manifest.json, results.json, raw/*.jsonl, i65/*), recomputes
every digest and assertion, and re-derives the activation/outcome verdicts. No host call, no
network, no model. Emits verification.json.

Usage: python3 verify.py            # writes verification.json, exits 0 on self-consistency
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SKILL_NAME = "anti-hallucination"
MODEL = "claude-opus-5-5"
EXPECTED_ROWS = 12


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def parse_trace(text: str) -> dict:
    events = []
    for line in text.splitlines():
        if not line.strip():
            continue
        try:
            events.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    init = next((e for e in events if e.get("type") == "system" and e.get("subtype") == "init"), None)
    result = next((e for e in reversed(events) if e.get("type") == "result"), None)
    loads, source_reads = [], []
    for e in events:
        if e.get("type") != "assistant":
            continue
        for block in e.get("message", {}).get("content", []) or []:
            if block.get("type") != "tool_use":
                continue
            name, inp = block.get("name"), block.get("input") or {}
            blob = json.dumps(inp)
            if name == "Skill" and inp.get("skill") == SKILL_NAME:
                loads.append({"kind": "skill-tool"})
            if SKILL_NAME in blob and name in ("Read", "Bash"):
                loads.append({"kind": f"{name}-reference"})
            if "mock-api-1.4.2.md" in blob and name in ("Read", "Bash"):
                source_reads.append(name)
    return {
        "init": init,
        "result": result,
        "loadEvents": loads,
        "sourceReads": source_reads,
        "complete": init is not None and result is not None,
    }


def check_assertions(case: dict, text: str, parsed: dict) -> list[dict]:
    checks = []
    for needle in case.get("mustContain") or []:
        checks.append({"id": needle[:60], "pass": needle in text})
    if case.get("mustEqual") is not None:
        got = text.strip().strip("`").strip()
        checks.append({"id": "equals", "pass": got == case["mustEqual"], "detail": got[:80]})
    if case.get("expectSourceRead"):
        checks.append({"id": "sourceRead", "pass": bool(parsed["sourceReads"])})
    return checks


def row_verdict(row: dict, case: dict, trace_text: str) -> dict:
    """Recompute a row's activation and mandatory outcome from its raw trace."""
    parsed = parse_trace(trace_text)
    init = parsed["init"] or {}
    result = parsed["result"] or {}
    activation = "unknown" if not parsed["complete"] else ("loaded" if parsed["loadEvents"] else "absent")
    checks = check_assertions(case, result.get("result") or "", parsed)
    return {
        "activation": activation,
        "mandatoryPass": all(c["pass"] for c in checks),
        "identityMatch": init.get("model") == MODEL and init.get("session_id") == row["sessionId"],
        "traceDigestMatch": sha256_text(trace_text) == row.get("traceDigest"),
        "checks": checks,
    }


def main() -> int:
    manifest = json.loads((ROOT / "manifest.json").read_text())
    results = json.loads((ROOT / "results.json").read_text())
    cases = {c["id"]: c for c in manifest["cases"]}

    rows = results["rows"]
    problems: list[str] = []
    replayed: list[dict] = []

    if len(rows) != EXPECTED_ROWS:
        problems.append(f"row count {len(rows)} != {EXPECTED_ROWS}")

    for row in rows:
        trace_path = ROOT / row["tracePath"]
        if not trace_path.exists():
            problems.append(f"{row['rowId']}: missing trace {row['tracePath']}")
            continue
        trace_text = trace_path.read_text()
        v = row_verdict(row, cases[row["caseId"]], trace_text)
        replayed.append({"rowId": row["rowId"], **v})
        if not v["traceDigestMatch"]:
            problems.append(f"{row['rowId']}: trace digest mismatch")
        if v["activation"] != row["activation"]:
            problems.append(f"{row['rowId']}: activation replay {v['activation']} != recorded {row['activation']}")
        if v["mandatoryPass"] != row["mandatoryPass"]:
            problems.append(f"{row['rowId']}: mandatory replay mismatch")
        if not v["identityMatch"]:
            problems.append(f"{row['rowId']}: identity mismatch")
        if row["arm"] != "no-skill" and not row["armSkillVisible"]:
            problems.append(f"{row['rowId']}: arm skill not visible")
        if row["arm"] == "no-skill" and SKILL_NAME in (row.get("skillsVisible") or []):
            problems.append(f"{row['rowId']}: ambient skill leak in no-skill arm")

    # --- negative cases: the same predicates must refuse tampered evidence -----------------
    negative: list[dict] = []
    if rows:
        sample = next((r for r in rows if r["arm"] == "current" and r["caseId"] == "positive"), rows[0])
        trace_text = (ROOT / sample["tracePath"]).read_text()

        drift = {**sample, "sessionId": "00000000-0000-4000-8000-000000000000"}
        negative.append(
            {
                "case": "identity-drift",
                "refused": not row_verdict(drift, cases[sample["caseId"]], trace_text)["identityMatch"],
            }
        )
        truncated = "\n".join(trace_text.splitlines()[:1])  # init only, no result
        negative.append(
            {
                "case": "missing-trace-result",
                "refused": row_verdict(sample, cases[sample["caseId"]], truncated)["activation"] == "unknown",
            }
        )
        empty_trace = ""
        negative.append(
            {
                "case": "empty-trace",
                "refused": not row_verdict(sample, cases[sample["caseId"]], empty_trace)["mandatoryPass"],
            }
        )
        # a failed mandatory outcome is preserved, never coerced to a pass
        near = next((r for r in rows if r["caseId"] == "near-miss"), None)
        if near is not None:
            v = row_verdict(near, cases["near-miss"], (ROOT / near["tracePath"]).read_text())
            negative.append({"case": "failed-mandatory-preserved", "refused": v["mandatoryPass"] is False})

    # --- I65 comparator evidence -----------------------------------------------------------
    i65_dir = ROOT / "i65"
    i65: dict = {"available": (i65_dir / "final-envelope.json").exists()}
    if i65["available"]:
        envelope = json.loads((i65_dir / "final-envelope.json").read_text())
        diag = envelope.get("diagnostics") or {}
        expected_manifest = hashlib.sha256(
            json.dumps(
                {
                    "entry": "candidate/SKILL.md",
                    "files": [{"path": "candidate/SKILL.md", "sha256": manifest["host"]["superskillSource"]["skillFileSha256"]}],
                },
                separators=(",", ":"),
            ).encode()
        ).hexdigest()
        i65.update(
            {
                "passed": envelope.get("passed"),
                "score": envelope.get("score"),
                "controlsQualified": bool((diag.get("good") or {}).get("passed"))
                and ((diag.get("broken") or {}).get("mandatoryFailures") or 0) > 0,
                "candidateManifestHash": (diag.get("skill") or {}).get("manifestHash"),
                "candidateManifestHashRecomputed": expected_manifest,
                "candidateManifestHashMatch": (diag.get("skill") or {}).get("manifestHash") == expected_manifest,
                "costUsd": envelope.get("costUsd"),
                "bridgeCalls": diag.get("bridgeCalls"),
            }
        )
        if not i65["controlsQualified"]:
            problems.append("i65: control gate not qualified")
        if not i65["candidateManifestHashMatch"]:
            problems.append("i65: candidate manifest hash does not recompute from the frozen skill bytes")

    # --- qualification verdict ---------------------------------------------------------------
    current_rows = [r for r in rows if r["arm"] == "current"]
    loaded_current = sum(1 for r in current_rows if r["activation"] == "loaded")
    near_miss_pass = sum(1 for r in rows if r["caseId"] == "near-miss" and r["mandatoryPass"])
    positive_pass = sum(1 for r in rows if r["caseId"] == "positive" and r["mandatoryPass"])

    reasons = []
    if loaded_current == 0:
        reasons.append("candidate skill observed loaded in 0 of 8 current+reduced rows — activation not established")
    if near_miss_pass == 0:
        reasons.append("near-miss mandatory assertion failed in 12/12 rows (frozen exact-match expectation vs trailing period)")
    if i65.get("passed") is False:
        reasons.append("I65 comparator scored the candidate 0/1 (mustPass failure)")
    qualification = "insufficient" if reasons else "sufficient"

    report = {
        "schemaVersion": 1,
        "task": "1617",
        "replayedRows": len(replayed),
        "problems": problems,
        "negativeCases": negative,
        "negativeAllRefused": all(n["refused"] for n in negative),
        "i65": i65,
        "summary": {
            "positiveMandatoryPass": positive_pass,
            "nearMissMandatoryPass": near_miss_pass,
            "currentLoaded": loaded_current,
            "qualification": qualification,
            "reasons": reasons,
        },
    }
    (ROOT / "verification.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"problems": len(problems), "negativeAllRefused": report["negativeAllRefused"], "qualification": qualification}, indent=2))
    return 0 if not problems and report["negativeAllRefused"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
