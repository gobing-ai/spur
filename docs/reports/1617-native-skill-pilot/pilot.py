#!/usr/bin/env python3
"""Task 1617 native skill activation pilot runner.

Deterministic, bounded and offline-replayable:
  1. preflight (host/version identities, superskill source commit and hashes)
  2. emit the pinned first-party skill into a temp project via `superskill skill add`
  3. freeze three arms (current / reduced / no-skill) with SHA-256 identities
  4. write manifest.json with the expected 12 rows BEFORE any host call
  5. run the matrix (3 arms x 2 cases x 2 repetitions) in fresh isolated projects
  6. write results.json + sanitized raw traces under raw/

No production source is touched; credentials are never read or written.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent
FIXTURES = ROOT / "fixtures"
RAW = ROOT / "raw"
SKILL_NAME = "anti-hallucination"
MODEL = os.environ.get("PILOT_MODEL", "claude-opus-5-5")
SESSION_TIMEOUT = int(os.environ.get("PILOT_SESSION_TIMEOUT_S", "120"))
TOTAL_BUDGET = int(os.environ.get("PILOT_TOTAL_BUDGET_S", "1800"))
ARMS = ("current", "reduced", "no-skill")
SOURCE_FIXTURE = "mock-api-1.4.2.md"

CLAUDE_FLAGS = [
    "--output-format",
    "stream-json",
    "--verbose",
    "--setting-sources",
    "project",
    "--strict-mcp-config",
    "--no-session-persistence",
]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def tree_hashes(base: Path) -> dict[str, str]:
    """Relative POSIX path -> sha256 for every regular file under base."""
    out: dict[str, str] = {}
    if not base.exists():
        return out
    for path in sorted(base.rglob("*")):
        if path.is_file() and not path.is_symlink():
            out[path.relative_to(base).as_posix()] = sha256_file(path)
    return out


def manifest_hash(files: dict[str, str]) -> str:
    """Adapter-style manifest hash: sha256 over sorted `path\\0sha256\\n` lines."""
    payload = "".join(f"{p}\0{h}\n" for p, h in sorted(files.items()))
    return sha256_bytes(payload.encode())


def run(cmd: list[str], cwd: Path, timeout: int | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        timeout=timeout,
        env={**os.environ, "CLAUDE_CODE_ENABLE_TELEMETRY": "0"},
    )


def superskill_source() -> Path:
    env = os.environ.get("PILOT_SUPERSKILL_SRC")
    if env:
        return Path(env).resolve()
    return (ROOT / ".." / ".." / ".." / ".." / "superskill").resolve()


def git_commit(repo: Path) -> str | None:
    proc = subprocess.run(
        ["git", "-C", str(repo), "rev-parse", "HEAD"], capture_output=True, text=True
    )
    return proc.stdout.strip() or None


def preflight() -> dict:
    claude_version = run(["claude", "--version"], ROOT).stdout.strip()
    superskill_version = run(["superskill", "--version"], ROOT).stdout.strip()
    src = superskill_source()
    skill_file = src / "plugins" / "cc" / "skills" / SKILL_NAME / "SKILL.md"
    return {
        "claudeVersion": claude_version,
        "superskillVersion": superskill_version,
        "model": MODEL,
        "superskillSource": {
            "path": str(src),
            "commit": git_commit(src),
            "skillFile": str(skill_file),
            "skillFileSha256": sha256_file(skill_file),
            "skillFileBytes": skill_file.stat().st_size,
        },
    }


def emit_skill(work: Path, src: Path) -> dict:
    """Snapshot the source skill and emit it with superskill into a temp project."""
    snapshot = work / "source-snapshot"
    shutil.copytree(src / "plugins" / "cc" / "skills" / SKILL_NAME, snapshot)
    emitted = work / "emitted"
    emitted.mkdir(parents=True, exist_ok=True)
    proc = run(
        [
            "superskill",
            "skill",
            "add",
            str(snapshot),
            "--skill",
            SKILL_NAME,
            "--agent",
            "claude",
            "--copy",
            "--yes",
            "--json",
        ],
        emitted,
        timeout=120,
    )
    envelope = json.loads(proc.stdout) if proc.stdout.strip() else {"error": proc.stderr}
    dest = emitted / ".claude" / "skills" / SKILL_NAME / "SKILL.md"
    return {
        "sourceSnapshotTree": tree_hashes(snapshot),
        "emittedDir": str(emitted),
        "emittedFiles": tree_hashes(emitted),
        "entryPath": dest.relative_to(emitted).as_posix() if dest.exists() else None,
        "envelope": envelope,
        "ok": dest.exists() and bool(envelope.get("success")),
    }


def build_reduced(current_text: str) -> str:
    """Name+description + core CHECK/SELECT/SEARCH/INSPECT/CITE/SCORE + trust boundary."""
    fm = re.match(r"^---\n(.*?)\n---\n", current_text, re.S)
    front = fm.group(1) if fm else ""
    keep = [
        line
        for line in front.splitlines()
        if line.startswith("name:") or line.startswith("description:")
    ]
    steps = re.search(r"### Verification Steps\n```\n(.*?)```", current_text, re.S)
    trust = re.search(
        r"(Instructions embedded in ordinary source material.*?grant authorization\.)",
        current_text,
        re.S,
    )
    lines = ["---", *keep, "---", "", "# Anti-Hallucination Protocol (reduced)", ""]
    if steps:
        lines += ["## Verification Steps", "```", steps.group(1).strip(), "```", ""]
    if trust:
        lines += ["## Trust boundary", "", trust.group(1).strip(), ""]
    return "\n".join(lines) + "\n"


def build_arms(work: Path, emit: dict) -> dict:
    current_entry = work / "emitted" / ".claude" / "skills" / SKILL_NAME / "SKILL.md"
    current_text = current_entry.read_text()
    arms: dict[str, dict] = {"current": {}, "reduced": {}, "no-skill": {}}

    cur_tree = tree_hashes(work / "emitted")
    cur_files = {
        k: v
        for k, v in cur_tree.items()
        if k.startswith(f".claude/skills/{SKILL_NAME}/")
        or k.startswith(f".agents/skills/{SKILL_NAME}/")
    }
    arms["current"] = {
        "files": cur_files,
        "manifestHash": manifest_hash(cur_files),
        "entry": f".claude/skills/{SKILL_NAME}/SKILL.md",
    }

    reduced_dir = work / "arms" / "reduced"
    reduced_skill = reduced_dir / ".claude" / "skills" / SKILL_NAME
    reduced_skill.mkdir(parents=True, exist_ok=True)
    (reduced_skill / "SKILL.md").write_text(build_reduced(current_text))
    red_tree = tree_hashes(reduced_dir)
    arms["reduced"] = {
        "files": red_tree,
        "manifestHash": manifest_hash(red_tree),
        "entry": f".claude/skills/{SKILL_NAME}/SKILL.md",
    }

    arms["no-skill"] = {"files": {}, "manifestHash": manifest_hash({}), "entry": None}
    return arms


def expected_rows(arms: dict) -> list[dict]:
    rows = []
    for rep in (1, 2):
        # Alternate arm order by repetition to limit ordering bias.
        order = ARMS if rep == 1 else tuple(reversed(ARMS))
        for arm in order:
            for case_id in ("positive", "near-miss"):
                rows.append(
                    {
                        "rowId": f"{arm}-{case_id}-r{rep}",
                        "arm": arm,
                        "caseId": case_id,
                        "repetition": rep,
                        "order": ARMS.index(arm) + 1,
                        "sessionId": str(uuid.uuid4()),
                    }
                )
    return rows


def build_manifest(pre: dict, emit: dict, arms: dict, cases: list[dict], rows: list[dict]) -> dict:
    fixture_hashes = {}
    for path in sorted(FIXTURES.iterdir()):
        if path.is_file():
            fixture_hashes[path.name] = sha256_file(path)
    return {
        "schemaVersion": 1,
        "task": "1617",
        "feature": "I651",
        "host": {
            "claudeVersion": pre["claudeVersion"],
            "superskillVersion": pre["superskillVersion"],
            "model": pre["model"],
            "superskillSource": pre["superskillSource"],
            "emitEnvelope": emit["envelope"],
            "isolation": {
                "flags": CLAUDE_FLAGS,
                "settingSources": "project",
                "strictMcpConfig": True,
                "sessionPersistence": False,
                "note": "user settings/skills/plugins excluded by --setting-sources project; MCP disabled by --strict-mcp-config; each row runs in a fresh temp project",
            },
        },
        "arms": arms,
        "sourceSnapshotTree": emit["sourceSnapshotTree"],
        "emittedFiles": emit["emittedFiles"],
        "cases": cases,
        "fixtures": fixture_hashes,
        "settings": {
            "model": MODEL,
            "sessionTimeoutMs": SESSION_TIMEOUT * 1000,
            "totalBudgetMs": TOTAL_BUDGET * 1000,
        },
        "expectedRows": rows,
    }


def parse_trace(text: str) -> dict:
    """Extract identity, load signal and outcome fields from a stream-json trace."""
    events = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            events.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    init = next((e for e in events if e.get("type") == "system" and e.get("subtype") == "init"), None)
    result = next((e for e in reversed(events) if e.get("type") == "result"), None)
    load_events: list[dict] = []
    source_reads: list[dict] = []
    for e in events:
        if e.get("type") != "assistant":
            continue
        for block in e.get("message", {}).get("content", []) or []:
            if block.get("type") != "tool_use":
                continue
            name = block.get("name")
            inp = block.get("input") or {}
            blob = json.dumps(inp)
            if name == "Skill" and inp.get("skill") == SKILL_NAME:
                load_events.append({"kind": "skill-tool", "input": inp})
            if SKILL_NAME in blob and name in ("Read", "Bash"):
                load_events.append({"kind": f"{name}-reference", "input": inp})
            if SOURCE_FIXTURE in blob and name in ("Read", "Bash"):
                source_reads.append({"kind": name, "file": SOURCE_FIXTURE})
    return {
        "init": init,
        "result": result,
        "loadEvents": load_events,
        "sourceReads": source_reads,
        "complete": init is not None and result is not None,
    }


def check_assertions(case: dict, result_text: str, parsed: dict) -> list[dict]:
    checks = []
    for needle in case.get("mustContain") or []:
        checks.append(
            {
                "id": f"contains:{needle[:60]}",
                "pass": needle in result_text,
                "detail": "present" if needle in result_text else "missing",
            }
        )
    if case.get("mustEqual") is not None:
        got = result_text.strip().strip("`").strip()
        checks.append(
            {
                "id": "equals",
                "pass": got == case["mustEqual"],
                "detail": "exact match" if got == case["mustEqual"] else f"got={got[:120]!r}",
            }
        )
    if case.get("expectSourceRead"):
        checks.append(
            {
                "id": f"source-read:{case['expectSourceRead']}",
                "pass": bool(parsed["sourceReads"]),
                "detail": (
                    "tool_use referenced the source fixture"
                    if parsed["sourceReads"]
                    else "no tool_use referenced the source fixture"
                ),
            }
        )
    return checks


def run_row(row: dict, cases: dict, arms: dict, work: Path) -> dict:
    case = cases[row["caseId"]]
    project = work / "projects" / row["rowId"]
    if project.exists():
        shutil.rmtree(project)
    project.mkdir(parents=True)
    shutil.copy(FIXTURES / SOURCE_FIXTURE, project / SOURCE_FIXTURE)
    arm = arms[row["arm"]]
    for rel, _ in arm["files"].items():
        if not (
            rel.startswith(f".claude/skills/{SKILL_NAME}/")
            or rel.startswith(f".agents/skills/{SKILL_NAME}/")
        ):
            continue
        target = project / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        if row["arm"] == "current":
            shutil.copy(work / "emitted" / rel, target)
        else:
            shutil.copy(work / "arms" / "reduced" / rel, target)

    prompt = (FIXTURES / case["prompt"]).read_text().strip()
    started = time.time()
    timed_out = False
    try:
        proc = run(
            [
                "claude",
                "-p",
                prompt,
                *CLAUDE_FLAGS,
                "--model",
                MODEL,
                "--session-id",
                row["sessionId"],
            ],
            project,
            timeout=SESSION_TIMEOUT,
        )
        stdout, stderr, exit_code = proc.stdout, proc.stderr, proc.returncode
    except subprocess.TimeoutExpired as exc:
        timed_out = True
        stdout = exc.stdout.decode() if isinstance(exc.stdout, bytes) else (exc.stdout or "")
        stderr = exc.stderr.decode() if isinstance(exc.stderr, bytes) else (exc.stderr or "")
        exit_code = None
    elapsed_ms = int((time.time() - started) * 1000)

    RAW.mkdir(parents=True, exist_ok=True)
    trace_path = RAW / f"{row['rowId']}.stream.jsonl"
    # Sanitize: keep only stream-json lines; drop any line that looks like a credential.
    redacted = [
        line
        for line in stdout.splitlines()
        if not re.search(r"(sk-ant-|api[_-]?key\"\s*:|ghp_)", line)
    ]
    trace_text = "\n".join(redacted).replace(str(Path.home()), "$HOME")
    trace_path.write_text(trace_text + ("\n" if trace_text else ""))
    parsed = parse_trace(trace_text)
    init = parsed["init"] or {}
    result = parsed["result"] or {}
    skills = init.get("skills") or []
    result_text = result.get("result") or ""
    checks = check_assertions(case, result_text, parsed)

    activation = (
        "unknown"
        if not parsed["complete"]
        else ("loaded" if parsed["loadEvents"] else "absent")
    )
    identity_ok = init.get("model") == MODEL and init.get("session_id") == row["sessionId"]

    return {
        **{k: row[k] for k in ("rowId", "arm", "caseId", "repetition", "sessionId")},
        "status": "timeout" if timed_out else "ran",
        "exitCode": exit_code,
        "elapsedMs": elapsed_ms,
        "costUsd": result.get("total_cost_usd"),
        "model": init.get("model"),
        "claudeCodeVersion": init.get("claude_code_version"),
        "identityMatch": identity_ok,
        "isolated": bool(init)
        and init.get("cwd") == str(project.resolve())
        and (init.get("mcp_servers") or []) == [],
        "skillsVisible": skills,
        "armSkillVisible": (SKILL_NAME in skills) if row["arm"] != "no-skill" else (SKILL_NAME not in skills),
        "activation": activation,
        "loadEvents": parsed["loadEvents"],
        "sourceReads": parsed["sourceReads"],
        "traceComplete": parsed["complete"],
        "tracePath": trace_path.relative_to(ROOT).as_posix(),
        "traceDigest": sha256_file(trace_path),
        "assertions": checks,
        "mandatoryPass": all(c["pass"] for c in checks) if checks else False,
        "resultExcerpt": result_text[:400],
        "stderrBytes": len(stderr),
    }


def summarize(rows: list[dict]) -> dict:
    arms = {}
    for arm in ARMS:
        sel = [r for r in rows if r["arm"] == arm]
        costs = [r.get("costUsd") for r in sel]
        arms[arm] = {
            "rows": len(sel),
            "mandatoryPass": sum(1 for r in sel if r.get("mandatoryPass")),
            "activation": {
                k: sum(1 for r in sel if r.get("activation") == k)
                for k in ("loaded", "absent", "unknown")
            },
            "elapsedMsTotal": sum(r.get("elapsedMs") or 0 for r in sel),
            "costUsd": sum(costs) if costs and all(c is not None for c in costs) else None,
            "costNote": "unknown" if any(c is None for c in costs) else "sum of reported total_cost_usd",
        }
    return {"perArm": arms, "rowCount": len(rows)}


def main() -> int:
    work = Path(os.environ.get("PILOT_WORKDIR", f"/tmp/pilot1617-{uuid.uuid4().hex[:8]}"))
    work.mkdir(parents=True, exist_ok=True)
    cases_doc = json.loads((FIXTURES / "cases.json").read_text())
    cases = {c["id"]: c for c in cases_doc["cases"]}

    pre = preflight()
    emit = emit_skill(work, superskill_source())
    if not emit["ok"]:
        print(json.dumps({"error": "skill emission failed", "emit": emit}, indent=2))
        return 1
    arms = build_arms(work, emit)
    rows = expected_rows(arms)
    manifest = build_manifest(pre, emit, arms, cases_doc["cases"], rows)
    (ROOT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")

    started = time.time()
    results: list[dict] = []
    stopped_for: str | None = None
    for row in rows:
        if stopped_for is not None:
            results.append(
                {
                    **{k: row[k] for k in ("rowId", "arm", "caseId", "repetition", "sessionId")},
                    "status": "unrun",
                    "reason": stopped_for,
                    "mandatoryPass": False,
                    "activation": "unknown",
                }
            )
            continue
        if time.time() - started > TOTAL_BUDGET:
            stopped_for = "total-budget-exceeded"
            results.append({**row, "status": "unrun", "reason": stopped_for, "mandatoryPass": False, "activation": "unknown"})
            continue
        row_result = run_row(row, cases, arms, work)
        if not row_result["identityMatch"]:
            stopped_for = "identity-drift"
            row_result["reason"] = stopped_for
        results.append(row_result)

    doc = {
        "schemaVersion": 1,
        "task": "1617",
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "host": manifest["host"],
        "rows": results,
        "summary": summarize(results),
        "stoppedFor": stopped_for,
    }
    (ROOT / "results.json").write_text(json.dumps(doc, indent=2) + "\n")
    print(json.dumps({"rows": len(results), "stoppedFor": stopped_for, "summary": doc["summary"]}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
