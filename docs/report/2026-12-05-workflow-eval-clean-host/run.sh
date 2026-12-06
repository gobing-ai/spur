#!/usr/bin/env bash
# Installed clean-host proof for tasks 1542 R5 and 1543 R5 (feature I68).
# Usage: run.sh <spur-tarball.tgz> <out-dir> [evidence-dir]
#   <spur-tarball.tgz>: `bun pm pack` output of apps/cli after `bun run build:bundle`
#   <out-dir>: fresh directory outside the checkout; the host install and project land here
#   [evidence-dir]: defaults to run/ beside this script (regenerated; run/receipts/ is gitignored)
#
# Nothing here imports checkout source: PATH holds only the installed `spur`, the real `bun`,
# git and coreutils. The parent measured-improvement run never measures; every phase pauses on a
# sealed request that this script services with the installed `spur workflow eval
# --improvement-request`, exactly as an operator would from a clean shell.
set -uo pipefail
TARBALL=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
OUT=$2
EV=${3:-$(cd "$(dirname "$0")" && pwd)/run}
[ -f "$TARBALL" ] || { echo "no tarball at $TARBALL" >&2; exit 2; }
[ -e "$OUT" ] && { echo "$OUT exists; pass a fresh directory" >&2; exit 2; }
BUN=$(bun -e 'console.log(process.execPath)')
mkdir -p "$OUT/host/bin" "$EV/steps"
rm -f "$EV"/steps/*.out "$EV"/*.json "$EV"/provenance.txt
RUN_ID=wfe-clean-host

# 1. Install the packed CLI into a host directory outside the checkout.
(cd "$OUT/host" && echo '{"name":"wfe-host","private":true}' > package.json && "$BUN" add "$TARBALL" > /dev/null) ||
    { echo "install failed" >&2; exit 1; }
ENTRY=$OUT/host/node_modules/@gobing-ai/spur/spur.js
printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$BUN" "$ENTRY" > "$OUT/host/bin/spur"
chmod +x "$OUT/host/bin/spur"
ln -s "$BUN" "$OUT/host/bin/bun"
export PATH="$OUT/host/bin:/usr/bin:/bin"
WORKFLOW_DEF=$OUT/host/node_modules/@gobing-ai/spur/config/workflows/measured-improvement.yaml

# 2. A fresh git project: one mutable workflow (1 s of deliberate waste), distinct tuning/holdout fixtures.
P=$OUT/project
mkdir -p "$P/workflows" "$P/fixtures" "$P/docs/tasks" "$P/.spur/run"
cat > "$P/workflows/pipeline.yaml" <<'EOF'
name: wf-eval-proof
kind: state-machine
version: "1"
vars:
  wbs: ""
  spurBin: spur
  profile: auto
initialState: run
terminalStates: [done]
states:
  - id: run
    onEnter:
      - kind: shell
        options:
          command: >-
            sleep 1 && mkdir -p .spur/run && printf 'PASS\n' > ".spur/run/$wbs-test-gate.status" &&
            printf 'Verdict: PASS\n\n| Req | Status | Evidence |\n| --- | --- | --- |\n| R1 | MET | proof |\n' > ".spur/run/$wbs-verify-answer.txt" &&
            $spurBin task verdict "$wbs" --json > /dev/null || true
  - id: done
transitions:
  - from: run
    to: done
    guard: {kind: always}
EOF
printf '### Background\n\nworkflow-eval tuning fixture.\n' > "$P/fixtures/good-tune.md"
printf '### Background\n\nworkflow-eval holdout fixture: a different case.\n' > "$P/fixtures/good-hold.md"
printf '.spur/\nnode_modules/\n' > "$P/.gitignore"
git -C "$P" init -q -b main
git -C "$P" -c user.email=p@example.invalid -c user.name=p add -A
git -C "$P" -c user.email=p@example.invalid -c user.name=p commit -q -m init
SRC=$(git -C "$P" rev-parse HEAD)
cat > "$P/.spur/config.yaml" <<EOF
tasks:
  active_folder: docs/tasks
  folders:
    docs/tasks:
      baseCounter: 1
      label: Tasks
features:
  folder: docs/features
improvement:
  profiles:
    workflow-eval:
      version: 1
      defaults:
        minGain: 0.2
        maxAttempts: 1
        maxConsecutiveMisses: 1
      bindings:
        targetPath: workflows/pipeline.yaml
        tuningCases: fixtures/good-tune.md
        finalCases: fixtures/good-hold.md
        workflowEval:
          sourceCommit: $SRC
          fixtureConfigPath: .spur/config.yaml
          supportPaths: []
          requiredGates: [test-gate, verdict]
          samples: 3
          maxRelativeSpread: 0.5
          comparator:
            entry: $ENTRY
            entryHash: $(shasum -a 256 "$ENTRY" | cut -d' ' -f1)
            version: $(jq -r .version "$OUT/host/node_modules/@gobing-ai/spur/package.json")
            runtime: $BUN
            runtimeVersion: $("$BUN" --version)
EOF
cd "$P" || exit 1

{
    echo "spur $(jq -r .version "$OUT/host/node_modules/@gobing-ai/spur/package.json") (installed from $(basename "$TARBALL"))"
    echo "tarball sha256 $(shasum -a 256 "$TARBALL" | cut -d' ' -f1)"
    echo "spur.js sha256 $(shasum -a 256 "$ENTRY" | cut -d' ' -f1)"
    echo "bun $("$BUN" --version)  git $(git --version | cut -d' ' -f3)  $(uname -sm)"
    echo "PATH=$PATH"
    echo "spur resolves to $(command -v spur)"
    echo "project sourceCommit $SRC"
} > "$EV/provenance.txt"

STEP=0
record() { # $1 label, $2 exit code, $3 file with the command's output, $4 optional jq summary
    STEP=$((STEP + 1))
    local name filter
    name=$(printf '%02d-%s' "$STEP" "$1")
    filter=${4:-'{status, finalState, pause: (.pause.kind // null)}'}
    cp "$3" "$EV/steps/$name.out"
    echo "$name exit=$2 $(jq -c "$filter" "$3" 2>/dev/null || head -c 300 "$3")"
}
expect_refusal() { # $1 label, $2 exit code, $3 file, $4 expected substring
    record "$1" "$2" "$3" '{ok, error}'
    if [ "$2" -eq 0 ] || ! grep -q -- "$4" "$3"; then echo "FAIL: $1 was not refused with $4" >&2; exit 1; fi
}

# 3. Launch the goal-first profile run with the host executor.
PREP='{"mode":"profile","profileId":"workflow-eval","targetPaths":["workflows/pipeline.yaml"]}'
VARS=$(jq -nc --arg p "$PREP" '{profileId:"workflow-eval", preparationRequest:$p, executor:"host"}')
spur workflow run "$WORKFLOW_DEF" --run-id "$RUN_ID" --vars "$VARS" --json > "$EV/last.json" 2>&1
record run $? "$EV/last.json"
cp ".spur/run/$RUN_ID-improvement-preparation/effective-contract.json" "$EV/effective-contract.json"
cp ".spur/run/$RUN_ID-improvement-preparation/resolution.json" "$EV/resolution.json"

first=1
while [ "$(jq -r .status "$EV/last.json")" = paused ]; do
    kind=$(jq -r '.pause.kind' "$EV/last.json")
    if [ "$kind" = measurement ]; then
        req=$(jq -r '.pause.request.path' "$EV/last.json")
        if [ "$first" = 1 ]; then
            first=0
            # Refusals on the very first request, before any servicing spend.
            spur workflow continue "$RUN_ID" --answer-text "$(dirname "$req")/result.json" --json > "$EV/r.json" 2>&1
            expect_refusal continue-before-receipt $? "$EV/r.json" receipt-missing
            SPUR_EVAL_PIPELINE_ACTIVE=1 spur workflow eval --improvement-request "$req" --json > "$EV/r.json" 2>&1
            expect_refusal nested-eval-caller $? "$EV/r.json" nested-origin
            SPUR_WORKFLOW_RUN_ACTIVE=1 spur workflow eval --improvement-request "$req" --json > "$EV/r.json" 2>&1
            expect_refusal workflow-child-caller $? "$EV/r.json" nested-origin
            [ -e "$(dirname "$req")/result.json" ] && { echo "FAIL: a refused caller published a receipt" >&2; exit 1; }
            spur workflow eval "$req" --improvement-request "$req" --json > "$EV/r.json" 2>&1
            expect_refusal request-with-pipeline-operand $? "$EV/r.json" "exclusive"
            # The sealed request edited in place (one more sample) is refused before any spend, then restored.
            cp "$req" "$OUT/request.sealed.json"
            jq '.samples = 4' "$OUT/request.sealed.json" > "$req"
            spur workflow eval --improvement-request "$req" --json > "$EV/r.json" 2>&1
            rc=$?
            cp "$OUT/request.sealed.json" "$req"
            expect_refusal tampered-request $rc "$EV/r.json" '"ok": false'
            grep -qE 'parent-not-paused|unmanaged-path|request-schema' "$EV/r.json" &&
                { echo "FAIL: tamper refused for the wrong reason" >&2; exit 1; }
            replay=1
        fi
        spur workflow eval --improvement-request "$req" --json > "$EV/svc.json" 2>&1
        rc=$?
        record "service-$(jq -r '.receipt.operation + "-" + .receipt.label' "$EV/svc.json")" $rc "$EV/svc.json" \
            '{status, op: .receipt.operation, label: .receipt.label, split: .receipt.split, passed: .receipt.passed, score: .receipt.score, spread: .receipt.relativeSpread, costUsd: .receipt.costUsd}'
        if [ "${replay:-0}" = 1 ]; then
            replay=0
            # Servicing the same request again replays the published receipt; no new child runs.
            spur workflow eval --improvement-request "$req" --json > "$EV/r.json" 2>&1
            record replay-same-request $? "$EV/r.json" '{status, requestId: .receipt.requestId}'
            [ "$(jq -r .status "$EV/r.json")" = replayed ] || { echo "FAIL: request did not replay" >&2; exit 1; }
        fi
        spur workflow continue "$RUN_ID" --answer-text "$(jq -r .receiptPath "$EV/svc.json")" --json > "$EV/last.json" 2>&1
        record continue $? "$EV/last.json"
    elif [ "$kind" = input ]; then
        state=$(jq -r '.pause.workItem.state' "$EV/last.json")
        prompt=$(jq -r '.pause.workItem.prompt' "$EV/last.json")
        dir=$(sed -E 's/.*--directory ([^ ]+).*/\1/' <<< "$prompt")
        marker=$(sed -E 's/.*--receipt ([^ ]+).*/\1/' <<< "$prompt")
        started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
        target=$dir/workflows/pipeline.yaml
        if [ "$state" = negative-control ]; then
            # Fast but incorrect: drop the waste AND fail the verdict. Must not look like a win.
            sed -i '' -e 's/sleep 1 && //' -e 's/Verdict: PASS/Verdict: FAIL/' -e 's/| MET |/| UNMET |/' "$target"
            hyp='negative control: skip the wait and report FAIL'
        else
            sed -i '' -e 's/sleep 1 && //' "$target"
            hyp='remove the deliberate 1 s sleep from the run state'
        fi
        jq -nc --arg phase "${state%%-*}" --arg h "$hyp" \
            '{phase:$phase, hypothesis:$h, changedTargets:["workflows/pipeline.yaml"], rationale:$h}' > "$marker"
        mkdir -p ".spur/run/$RUN_ID/receipts"
        rec=.spur/run/$RUN_ID/receipts/$state.json
        jq -nc --arg r "$RUN_ID" --arg s "$state" --arg a "$started" --arg b "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg f "$marker" \
            '{runId:$r, state:$s, executor:"host", outcome:"done", startedAt:$a, finishedAt:$b, files:[$f], reason:null}' > "$rec"
        record "edit-$state" 0 "$marker" '.'
        spur workflow continue "$RUN_ID" --answer-text "$rec" --json > "$EV/last.json" 2>&1
        record continue $? "$EV/last.json"
    else
        echo "unexpected pause kind $kind" >&2
        exit 1
    fi
    [ "$STEP" -gt 80 ] && { echo "runaway loop" >&2; exit 1; }
done

STATE_DIR=.spur/run/$RUN_ID-measured-improvement
cp "$STATE_DIR/state.json" "$EV/state.json"
mkdir -p "$EV/receipts"
for r in "$STATE_DIR"/measurements/*/result.json; do
    cp "$r" "$EV/receipts/$(basename "$(dirname "$r")").result.json"
done

# 4. A terminal parent refuses any further servicing, so no consumed request can be re-spent.
spur workflow eval --improvement-request "$STATE_DIR/measurements/1/request.json" --json > "$EV/r.json" 2>&1
expect_refusal service-after-terminal $? "$EV/r.json" parent-not-paused

jq '{status, finalState, reason}' "$EV/last.json" > "$EV/outcome.json"
echo "outcome: $(jq -c . "$EV/outcome.json")"
jq '{phase, calibration, attempts: [.attempts[] | (.decision // .outcome // .status)], incumbentScore: .incumbent.score,
    final: {verdict: .finalValidation.verdict, baseline: .finalValidation.baseline.score,
    winner: .finalValidation.winner.score, costUsd: .finalValidation.winner.costUsd}}' "$EV/state.json" > "$EV/decision.json"
echo "decision: $(jq -c . "$EV/decision.json")"
[ "$(jq -r .final.verdict "$EV/decision.json")" = pass ] || { echo "FAIL: final verdict is not pass" >&2; exit 1; }
rm -f "$EV/r.json" "$EV/svc.json" "$EV/last.json"
# Tracked evidence stays portable: the out dir and home become placeholders (receipts/ is gitignored).
for e in "$EV"/*.json "$EV"/provenance.txt "$EV"/steps/*.out; do
    sed -i '' -e "s#$OUT#\$OUT#g" -e "s#$HOME#~#g" "$e"
done
echo "PASS: installed clean-host workflow-eval loop; evidence in $EV"
