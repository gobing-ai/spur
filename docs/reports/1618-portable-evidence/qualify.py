#!/usr/bin/env python3
"""Task 1618 — offline portable-evidence qualification checker.

Deterministic, no network, no model. Applies the evidence predicates a prospective Superskill
consumer needs before it could accept Spur measured-improvement / pilot evidence, returns
`sufficient` | `insufficient` | `unsupported` with reasons, and writes results.json.

Inputs:
  cases.json                       synthetic fixtures + the actual 1617 evidence case
  ../1617-native-skill-pilot/*     the actual pilot bundle (read-only)

Usage: python3 qualify.py [--out results.json]
"""

from __future__ import annotations

import hashlib
import json
import sys
import runpy
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PILOT = ROOT.parent / "1617-native-skill-pilot"
ARMS = ("current", "reduced", "no-skill")
CASES = ("positive", "near-miss")
REPS = (1, 2)


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# ── synthetic complete bundle (the positive control) ─────────────────────────

SYNTHETIC_SKILL = "---\nname: synthetic-skill\ndescription: synthetic fixture\n---\nbody\n"
SYNTHETIC_CANDIDATE = "---\nname: synthetic-skill\ndescription: synthetic fixture\n---\nbody\n# candidate edit\n"
SYNTHETIC_SKILL_SHA = sha256_text(SYNTHETIC_SKILL)
SYNTHETIC_CANDIDATE_SHA = sha256_text(SYNTHETIC_CANDIDATE)


def synthetic_bundle() -> dict:
    rows = []
    for rep in REPS:
        for arm in ARMS:
            for case_id in CASES:
                loaded = arm != "no-skill"
                rows.append(
                    {
                        "rowId": f"{arm}-{case_id}-r{rep}",
                        "arm": arm,
                        "caseId": case_id,
                        "repetition": rep,
                        "sessionId": f"00000000-0000-4000-8000-{rep}{ARMS.index(arm)}{CASES.index(case_id)}000000".ljust(36, "0")[:36],
                        "model": "synthetic-model",
                        "claudeCodeVersion": "0.0.0",
                        "identityMatch": True,
                        "traceComplete": True,
                        "traceDigest": sha256_text(f"trace-{arm}-{case_id}-{rep}"),
                        "traceDigestMatch": True,
                        "activation": "loaded" if loaded else "absent",
                        "loadEvents": [{"kind": "skill-tool"}] if loaded else [],
                        "assertions": [{"id": "mandatory", "pass": True}],
                        "mandatoryPass": True,
                        "costUsd": 0.01,
                        "elapsedMs": 1000,
                    }
                )
    bundle = {
        "label": "synthetic",
        "manifest": {
            "path": "synthetic/manifest.json",
            "digest": sha256_text("manifest"),
            "host": {"model": "synthetic-model", "claudeVersion": "0.0.0"},
            "sourceBytes": {"SKILL.md": SYNTHETIC_SKILL},
            "sourceHashes": {"SKILL.md": SYNTHETIC_SKILL_SHA},
            "candidateBytes": {"SKILL.md": SYNTHETIC_CANDIDATE},
            "emittedFiles": {"SKILL.md": SYNTHETIC_CANDIDATE_SHA},
            "arms": {arm: {"manifestHash": sha256_text(arm)} for arm in ARMS},
        },
        "results": {"path": "synthetic/results.json", "digest": sha256_text("results"), "rows": rows},
        "workflowReceipt": {
            "schemaVersion": 1,
            "runId": "synthetic-run",
            "contractHash": sha256_text("contract"),
            "sourceHashes": {"SKILL.md": SYNTHETIC_SKILL_SHA},
            "baselineHashes": {"SKILL.md": SYNTHETIC_SKILL_SHA},
            "incumbentHashes": {"SKILL.md": SYNTHETIC_CANDIDATE_SHA},
            "calibration": "pass",
            "finalValidation": {
                "verdict": "pass",
                "baseline": {"score": 0.0, "passed": True},
                "winner": {"score": 1.0, "passed": True},
            },
        },
        "adapterEnvelope": {"present": True, "passed": True, "score": 1.0},
        "adoptionEvidence": None,
    }
    bundle["bundleDigest"] = bundle_digest(bundle)
    return bundle


def bundle_digest(bundle: dict) -> str:
    payload = json.dumps({key: value for key, value in bundle.items() if key != "bundleDigest"}, sort_keys=True)
    return sha256_text(payload)


# ── predicates ───────────────────────────────────────────────────────────────

def recompute_source_hashes(manifest: dict) -> dict:
    return {path: sha256_text(content) for path, content in manifest.get("sourceBytes", {}).items()}


def qualify(bundle: dict) -> dict:
    """Return {verdict, reasons[], predicates{name: pass|fail|unsupported}}."""
    preds: dict[str, str] = {}
    reasons: list[str] = []

    def fail(name: str, reason: str, kind: str = "fail") -> None:
        preds[name] = kind
        reasons.append(f"{name}: {reason}")

    manifest = bundle.get("manifest") or {}
    results = bundle.get("results") or {}
    rows = results.get("rows") or []

    # P1 — evidence digest binding (the bundle must be the one the manifest names)
    recorded = bundle.get("bundleDigest")
    actual = bundle_digest(bundle)
    if recorded is None or recorded != actual:
        fail("P1-evidence-digest", "bundle digest does not recompute from manifest/results identities")
    else:
        preds["P1-evidence-digest"] = "pass"

    # P2 — source bytes vs recorded source hashes
    source_hashes = manifest.get("sourceHashes") or {}
    recomputed = recompute_source_hashes(manifest)
    if not source_hashes or source_hashes != recomputed:
        fail("P2-source-bytes", "source hash map is missing or does not recompute from the source bytes")
    else:
        preds["P2-source-bytes"] = "pass"

    # P3 — candidate/emitted bytes vs recorded emitted tree
    emitted = manifest.get("emittedFiles") or {}
    arms = manifest.get("arms") or {}
    candidate_files = {k: v for k, v in emitted.items() if k.endswith("SKILL.md")}
    candidate_bytes = manifest.get("candidateBytes") or {}
    recomputed_candidate = {path: sha256_text(content) for path, content in candidate_bytes.items()}
    if not candidate_files and not any(k.endswith("SKILL.md") for k in emitted):
        fail("P3-candidate-bytes", "no candidate/emitted file identity is declared")
    elif not candidate_bytes or not recomputed_candidate or any(emitted.get(path) != digest for path, digest in recomputed_candidate.items()):
        fail("P3-candidate-bytes", "candidate bytes do not recompute to the recorded emitted hashes")
    elif not arms or not all(arm in arms and arms[arm].get("manifestHash") for arm in ARMS):
        fail("P3-candidate-bytes", "arm manifests are missing (current/reduced/no-skill)")
    else:
        preds["P3-candidate-bytes"] = "pass"

    # P4 — native matrix completeness (paired repetitions, one row per arm × case × rep)
    expected = {
        f"{arm}-{case_id}-r{rep}" for rep in REPS for arm in ARMS for case_id in CASES
    }
    present = {row.get("rowId") for row in rows}
    if expected != present or len(rows) != len(expected):
        fail("P4-matrix-complete", "missing, unexpected or duplicate row IDs")
    elif any(row.get("rowId") != f"{row.get('arm')}-{row.get('caseId')}-r{row.get('repetition')}" for row in rows):
        fail("P4-matrix-complete", "a row lacks its repetition index (unpaired)")
    else:
        preds["P4-matrix-complete"] = "pass"

    # P5 — execution identity (model + host version pinned, session id matches)
    model = (manifest.get("host") or {}).get("model")
    version = (manifest.get("host") or {}).get("claudeVersion")
    drift = [
        row.get("rowId")
        for row in rows
        if not row.get("identityMatch") or row.get("model") != model or row.get("claudeCodeVersion") != version
    ]
    if not model or not version or len({row.get("sessionId") for row in rows if row.get("sessionId")}) != len(rows) or drift:
        fail("P5-execution-identity", f"identity drift in rows: {drift[:4]}")
    else:
        preds["P5-execution-identity"] = "pass"

    # P6 — trace completeness and availability
    incomplete = [row.get("rowId") for row in rows if not row.get("traceComplete")]
    if any(row.get("traceDigestMatch") is not True for row in rows):
        fail("P6-trace-completeness", "trace digest mismatch or unverified digest")
    elif incomplete:
        fail("P6-trace-completeness", f"trace unavailable/incomplete for {incomplete[:4]}", kind="unsupported")
    else:
        preds["P6-trace-completeness"] = "pass"

    # P7 — mandatory outcomes
    failed = [row.get("rowId") for row in rows if not row.get("mandatoryPass")]
    if failed:
        fail("P7-mandatory-outcome", f"mandatory assertion failed in {failed[:4]}")
    else:
        preds["P7-mandatory-outcome"] = "pass"

    # P8 — activation claims must carry a load signal (never inferred from outcome)
    lying = [
        row.get("rowId")
        for row in rows
        if row.get("activation") == "loaded" and not row.get("loadEvents")
    ]
    if lying:
        fail("P8-activation-signal", f"activation claimed without a load event in {lying[:4]}")
    elif any(row.get("activation") not in ("loaded", "absent") for row in rows):
        fail("P8-activation-signal", "activation unavailable", kind="unsupported")
    else:
        preds["P8-activation-signal"] = "pass"

    # P9 — genuine workflow receipt with calibration + finalValidation (direct adapter envelopes do not qualify)
    receipt = bundle.get("workflowReceipt")
    if not receipt:
        fail("P9-workflow-receipt", "no measured-improvement workflow receipt (calibration/finalValidation) is present")
    elif receipt.get("calibration") != "pass" or (receipt.get("finalValidation") or {}).get("verdict") != "pass":
        fail("P9-workflow-receipt", "workflow receipt calibration/finalValidation is not pass")
    elif not all(receipt.get(k) for k in ("contractHash", "sourceHashes", "baselineHashes", "incumbentHashes")):
        fail("P9-workflow-receipt", "workflow receipt lacks contract/source/baseline/incumbent hash maps")
    elif not all((receipt["finalValidation"].get(k) or {}).get("passed") is True for k in ("baseline", "winner")):
        fail("P9-workflow-receipt", "final baseline and winner must both pass")
    elif receipt["sourceHashes"] != source_hashes or receipt["baselineHashes"] != source_hashes or receipt["incumbentHashes"] != recomputed_candidate:
        fail("P9-workflow-receipt", "receipt source, baseline or winner is not bound to supplied bytes")
    else:
        preds["P9-workflow-receipt"] = "pass"

    # P10 — the candidate bytes must differ from the baseline/incumbent (a no-op cannot qualify)
    baseline_hashes = (receipt or {}).get("baselineHashes") or {}
    candidate_digests = list(recomputed_candidate.values()) or list(candidate_files.values())
    if not receipt or not candidate_digests or not baseline_hashes or all(digest in baseline_hashes.values() for digest in candidate_digests):
        fail("P10-candidate-distinct", "candidate distinctness from a bound baseline is not established")
    else:
        preds["P10-candidate-distinct"] = "pass"

    # P11 — adoption evidence (I66) is required for promotion, absent by design pre-adoption
    if bundle.get("adoptionEvidence") is None:
        preds["P11-adoption"] = "absent"
        reasons.append("P11-adoption: no adopted-target bytes or settlement evidence — sufficient evidence still grants no apply permission")
    else:
        preds["P11-adoption"] = "present"

    statuses = set(preds.values())
    if "fail" in statuses:
        verdict = "insufficient"
    elif "unsupported" in statuses:
        verdict = "unsupported"
    else:
        verdict = "sufficient"
    return {"verdict": verdict, "reasons": reasons, "predicates": preds}


# ── mutations (single-field failures applied to the positive synthetic bundle) ──

def apply_mutation(bundle: dict, mutation: str | None) -> dict:
    if mutation is None:
        return bundle

    def touch(b: dict) -> None:
        b["bundleDigest"] = bundle_digest(b)

    if mutation == "missing-base":
        bundle["manifest"]["sourceBytes"] = {}
        bundle["manifest"]["sourceHashes"] = {}
    elif mutation == "missing-candidate":
        bundle["manifest"]["emittedFiles"] = {}
        bundle["manifest"]["arms"] = {}
    elif mutation == "mutated-source":
        bundle["manifest"]["sourceBytes"]["SKILL.md"] += "# tampered\n"
    elif mutation == "mutated-candidate":
        bundle["manifest"]["candidateBytes"]["SKILL.md"] = "tampered candidate bytes\n"
    elif mutation == "identity-drift":
        bundle["results"]["rows"][0]["model"] = "other-model"
    elif mutation == "mandatory-failure":
        bundle["results"]["rows"][1]["mandatoryPass"] = False
    elif mutation == "incomplete-pair":
        bundle["results"]["rows"] = bundle["results"]["rows"][:-1]
    elif mutation == "unknown-trace":
        bundle["results"]["rows"][0]["traceComplete"] = False
    elif mutation == "changed-evidence-digest":
        bundle["bundleDigest"] = sha256_text("stale-bundle-digest")
        return bundle
    elif mutation == "missing-candidate-bytes":
        bundle["manifest"].pop("candidateBytes")
    elif mutation == "duplicate-row":
        bundle["results"]["rows"].append(bundle["results"]["rows"][0])
    elif mutation == "failed-final-baseline":
        bundle["workflowReceipt"]["finalValidation"]["baseline"]["passed"] = False
    elif mutation == "unknown-activation":
        bundle["results"]["rows"][0]["activation"] = "unknown"
    elif mutation == "wrong-receipt-winner":
        bundle["workflowReceipt"]["incumbentHashes"]["SKILL.md"] = "wrong"
    elif mutation == "forged-trace-digest":
        bundle["results"]["rows"][0]["traceDigestMatch"] = False
    elif mutation == "changed-row-digest":
        bundle["results"]["rows"][0]["mandatoryPass"] = False
        return bundle
    elif mutation == "missing-receipt":
        bundle["workflowReceipt"] = None
    else:
        raise ValueError(f"unknown mutation: {mutation}")
    touch(bundle)
    return bundle


# ── actual 1617 bundle (real host evidence, read-only) ───────────────────────

def actual_bundle() -> dict:
    manifest_path = PILOT / "manifest.json"
    results_path = PILOT / "results.json"
    if not manifest_path.exists() or not results_path.exists():
        return {
            "label": "actual-1617",
            "manifest": {"path": str(manifest_path), "digest": "", "host": {}, "sourceBytes": {}, "sourceHashes": {}, "emittedFiles": {}, "arms": {}},
            "results": {"path": str(results_path), "digest": "", "rows": []},
            "bundleDigest": None,
            "workflowReceipt": None,
            "adoptionEvidence": None,
            "missingInputs": ["manifest.json", "results.json"],
        }
    manifest = json.loads(manifest_path.read_text())
    results = json.loads(results_path.read_text())
    candidate_path = PILOT / "i65/project/candidate/SKILL.md"
    candidate_bytes = candidate_path.read_text() if candidate_path.exists() else ""
    # The frozen comparator snapshot is the original skill, independently bound to its source digest.
    source_bytes = candidate_bytes
    replay = runpy.run_path(str(PILOT / "verify.py"))
    cases = {case["id"]: case for case in manifest["cases"]}
    rows = []
    for row in results["rows"]:
        trace_path = PILOT / row["tracePath"]
        trace_text = trace_path.read_text() if trace_path.is_file() else ""
        verdict = replay["row_verdict"](row, cases[row["caseId"]], trace_text)
        complete = bool(trace_text) and verdict["activation"] != "unknown"
        rows.append(
            {
                **row,
                "model": row.get("model"),
                "claudeCodeVersion": row.get("claudeCodeVersion"),
                "traceComplete": complete,
                "traceDigestMatch": verdict["traceDigestMatch"],
                "mandatoryPass": verdict["mandatoryPass"],
                "activation": verdict["activation"],
                "identityMatch": verdict["identityMatch"] and row.get("identityMatch", False),
            }
        )
    envelope_path = PILOT / "i65" / "final-envelope.json"
    envelope = json.loads(envelope_path.read_text()) if envelope_path.exists() else None
    emitted_skill_keys = [k for k in manifest["emittedFiles"] if k.startswith(".claude/") and k.endswith("SKILL.md")]
    bundle = {
        "label": "actual-1617",
        "manifest": {
            "path": str(manifest_path.relative_to(PILOT.parent.parent.parent.parent)),
            "digest": sha256_file(manifest_path),
            "host": {
                "model": manifest["host"]["model"],
                "claudeVersion": manifest["host"]["claudeVersion"].split()[0],
            },
            "sourceBytes": {"plugins/cc/skills/anti-hallucination/SKILL.md": source_bytes} if source_bytes else {},
            "sourceHashes": {"plugins/cc/skills/anti-hallucination/SKILL.md": manifest["host"]["superskillSource"]["skillFileSha256"]},
            "candidateBytes": {emitted_skill_keys[0]: candidate_bytes} if candidate_bytes and emitted_skill_keys else {},
            "emittedFiles": manifest["emittedFiles"],
            "arms": manifest["arms"],
        },
        "results": {
            "path": str(results_path.relative_to(PILOT.parent.parent.parent.parent)),
            "digest": sha256_file(results_path),
            "rows": rows,
        },
        "adapterEnvelope": {"present": envelope is not None, "passed": (envelope or {}).get("passed"), "score": (envelope or {}).get("score")},
        "workflowReceipt": None,
        "adoptionEvidence": None,
    }
    bundle["bundleDigest"] = bundle_digest(bundle)
    return bundle


def main() -> int:
    out_path = ROOT / "results.json"
    if "--out" in sys.argv:
        out_path = Path(sys.argv[sys.argv.index("--out") + 1])
    cases = json.loads((ROOT / "cases.json").read_text())["cases"]

    results = []
    for case in cases:
        if case["source"] == "synthetic":
            bundle = apply_mutation(synthetic_bundle(), case["mutation"])
            label = "synthetic"
        else:
            bundle = actual_bundle()
            label = "actual-1617"
        verdict = qualify(bundle)
        results.append(
            {
                "caseId": case["id"],
                "source": label,
                "expected": case["expect"],
                "verdict": verdict["verdict"],
                "matchesExpectation": verdict["verdict"] == case["expect"],
                "predicates": verdict["predicates"],
                "reasons": verdict["reasons"],
            }
        )

    doc = {
        "schemaVersion": 1,
        "task": "1618",
        "generatedAt": __import__("time").strftime("%Y-%m-%dT%H:%M:%SZ", __import__("time").gmtime()),
        "note": "synthetic cases are labeled and can never qualify a real host; only the actual-1617 case reports on real evidence",
        "cases": results,
        "allMatchExpectation": all(r["matchesExpectation"] for r in results),
    }
    out_path.write_text(json.dumps(doc, indent=4) + "\n")
    print(json.dumps({"cases": len(results), "allMatchExpectation": doc["allMatchExpectation"]}, indent=2))
    return 0 if doc["allMatchExpectation"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
