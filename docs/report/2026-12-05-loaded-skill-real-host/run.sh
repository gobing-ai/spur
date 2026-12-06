#!/usr/bin/env bash
# Repeatable real-host run for task 1536 R5. Usage: run.sh <bundled-config-root> <out-dir>
#   <bundled-config-root>: an installed/bundled Spur config dir (apps/cli/config after build:bundle)
#   <out-dir>: where receipts and evaluator envelopes land (outside the checkout)
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ADAPTER="$1/improvement/evaluators/loaded-skill-behavior.mjs"
OUT=$2
MODEL=${LSB_MODEL:-claude-haiku-5-5}
[ -f "$ADAPTER" ] || { echo "no adapter at $ADAPTER" >&2; exit 2; }
mkdir -p "$OUT"

# Fresh candidate snapshot outside the checkout, mirroring a frozen improvement run.
PROJECT=$(mktemp -d "${TMPDIR:-/tmp}/lsb-project-XXXXXX")
cp -R "$HERE/fixtures/skills" "$HERE/fixtures/cases" "$PROJECT/"
IDENTITY=$(bun "$HERE/bridge.mjs" --identity "$MODEL")

bindings() { # $1 = execution identity JSON, $2 = extra skillFiles JSON
    cat <<EOF
{
  "targetPath": "skills/candidate/SKILL.md",
  "tuningCases": "cases/tuning.json",
  "finalCases": "cases/final.json",
  "skillFiles": ["skills/candidate/SKILL.md", "skills/candidate/reference.md"$2],
  "maxCases": 10,
  "execution": { "command": "bun", "args": ["$HERE/bridge.mjs", "$OUT/receipts"], "identity": "claude-code-bridge-v1" },
  "executionIdentity": $1,
  "controlSkills": {
    "good": { "entry": "skills/good/SKILL.md", "files": ["skills/good/SKILL.md"] },
    "broken": { "entry": "skills/broken/SKILL.md", "files": ["skills/broken/SKILL.md"] },
    "cases": ["revenue-claim"]
  }
}
EOF
}

evaluate() { # $1 = label, $2 = bindings file, $3 = cases
    (cd "$PROJECT" && bun "$ADAPTER" "$2" "$3") > "$OUT/$1.envelope.json"
    echo "$1 exit=$? $(jq -c '{score, passed, reason, costUsd}' "$OUT/$1.envelope.json")"
}

bindings "$IDENTITY" "" > "$PROJECT/bindings.json"
{
    echo "adapter: $ADAPTER sha256=$(shasum -a 256 "$ADAPTER" | cut -d' ' -f1)"
    echo "bridge: sha256=$(shasum -a 256 "$HERE/bridge.mjs" | cut -d' ' -f1)"
    echo "identity: $IDENTITY"
    echo "bun: $(bun --version)"
    (cd "$PROJECT" && shasum -a 256 skills/*/* cases/* "$HERE"/fixtures/candidates/*)
} > "$OUT/provenance.txt"

cp "$HERE/fixtures/candidates/baseline-SKILL.md" "$PROJECT/skills/candidate/SKILL.md"
evaluate baseline-tuning bindings.json cases/tuning.json
cp "$HERE/fixtures/candidates/improved-SKILL.md" "$PROJECT/skills/candidate/SKILL.md"
evaluate candidate-tuning bindings.json cases/tuning.json
evaluate candidate-final bindings.json cases/final.json

# Negative outcomes on the same real host.
bindings "$(echo "$IDENTITY" | jq -c '.version = "0.0.0-not-this-host"')" "" > "$PROJECT/bindings.stale-identity.json"
evaluate negative-identity bindings.stale-identity.json cases/tuning.json
mkdir -p "$PROJECT/skills/shared" && echo "# shared notes" > "$PROJECT/skills/shared/notes.md"
bindings "$IDENTITY" ', "skills/shared/notes.md"' > "$PROJECT/bindings.cross-dir.json"
evaluate negative-unsupported bindings.cross-dir.json cases/tuning.json
cp "$PROJECT/skills/broken/SKILL.md" "$PROJECT/skills/candidate/SKILL.md"
evaluate negative-broken-candidate bindings.json cases/tuning.json

rm -rf "$PROJECT"
