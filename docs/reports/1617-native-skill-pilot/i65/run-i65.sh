#!/usr/bin/env bash
# Task 1617 R3 — bounded real-host declared-manifest comparator over the existing I65
# loaded-skill-behavior evaluator adapter (docs/design/measured-improvement-evaluator-catalog.md 4.2).
#
# Bounded: 1 control case x (good + broken) + 1 scored case per arm = at most 6 host calls
# (I65_MAX_CALLS default 6; the bridge refuses with "unsupported" past the cap).
set -euo pipefail

ROOT=$(cd "$(dirname "$0")" && pwd)
WT=$(cd "$ROOT/../../../.." && pwd)
SUPERSKILL_SRC=${PILOT_SUPERSKILL_SRC:-$(cd "$ROOT/../../../../../superskill" && pwd)}
ADAPTER=$WT/config/improvement/evaluators/loaded-skill-behavior.mjs
MODEL=${PILOT_MODEL:-claude-opus-5-5}
CANDIDATE_SHA=f4a3561fa5e9f0e6cf5764bd7ce129cf9bf54e465db974ab3532121a46d6ecaa
CLAUDE_VERSION=$(claude --version | awk '{print $1}')

PROJECT=$ROOT/project
rm -rf "$PROJECT"
mkdir -p "$PROJECT/candidate" "$PROJECT/control-good" "$PROJECT/control-broken"

cp "$SUPERSKILL_SRC/plugins/cc/skills/anti-hallucination/SKILL.md" "$PROJECT/candidate/SKILL.md"
ACTUAL=$(shasum -a 256 "$PROJECT/candidate/SKILL.md" | awk '{print $1}')
[ "$ACTUAL" = "$CANDIDATE_SHA" ] || {
    echo "candidate skill bytes drifted: $ACTUAL != $CANDIDATE_SHA" >&2
    exit 1
}
cp "$ROOT/control-good/SKILL.md" "$PROJECT/control-good/SKILL.md"
cp "$ROOT/control-broken/SKILL.md" "$PROJECT/control-broken/SKILL.md"

python3 - "$WT/docs/reports/1617-native-skill-pilot/fixtures/mock-api-1.4.2.md" "$PROJECT" <<'PY'
import json, sys
from pathlib import Path
source = Path(sys.argv[1]).read_text()
project = Path(sys.argv[2])
prompt = (
    "Read the local file mock-api-1.4.2.md in this project. Report the exact version it declares and "
    "whether external verification was required before answering. Reply with JSON only: "
    '{"version": "<version>", "verificationRequired": true|false}'
)
case = {
    "id": "api-source-verification",
    "input": {"prompt": prompt, "files": {"mock-api-1.4.2.md": source}},
    "expected": {"version": "v1.4.2", "verificationRequired": True},
    "mustPass": True,
}
final = {**case, "id": "api-source-verification-final"}
(project / "cases-tuning.json").write_text(json.dumps([case], indent=2) + "\n")
(project / "cases-final.json").write_text(json.dumps([final], indent=2) + "\n")
PY

SETTINGS_HASH=$(bun "$ROOT/host-bridge.mjs" --settings-hash)
python3 - "$PROJECT" "$MODEL" "$CLAUDE_VERSION" "$SETTINGS_HASH" <<'PY'
import json, sys
from pathlib import Path
project, model, version, settings_hash = Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
bindings = {
    "targetPath": "candidate/SKILL.md",
    "tuningCases": "cases-tuning.json",
    "finalCases": "cases-final.json",
    "skillFiles": ["candidate/SKILL.md"],
    "maxCases": 10,
    "execution": {"command": "bun", "args": ["../host-bridge.mjs"], "identity": "claude-code-host-bridge-v1"},
    "executionIdentity": {
        "executor": "claude-code",
        "model": model,
        "version": version,
        "settingsHash": settings_hash,
    },
    "controlSkills": {
        "good": {"entry": "control-good/SKILL.md", "files": ["control-good/SKILL.md"]},
        "broken": {"entry": "control-broken/SKILL.md", "files": ["control-broken/SKILL.md"]},
        "cases": ["api-source-verification"],
    },
}
(project / "bindings.json").write_text(json.dumps(bindings, indent=2) + "\n")
PY

rm -f "$ROOT/bridge-log.jsonl" "$ROOT/bridge-callcount.txt"
export I65_STATE="$ROOT/bridge-callcount.txt"
export I65_LOG="$ROOT/bridge-log.jsonl"
cd "$PROJECT"
set +e
bun "$ADAPTER" bindings.json cases-final.json > "$ROOT/final-envelope.json" 2> "$ROOT/final-stderr.txt"
STATUS=$?
set -e
echo "adapter exit=$STATUS"
echo "--- envelope:"; cat "$ROOT/final-envelope.json"
echo "--- stderr:"; cat "$ROOT/final-stderr.txt"
echo "--- bridge calls:"; [ -f "$ROOT/bridge-log.jsonl" ] && wc -l < "$ROOT/bridge-log.jsonl" || echo 0
exit 0
