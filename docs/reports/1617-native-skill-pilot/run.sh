#!/usr/bin/env bash
# Task 1617 repeatable pilot runner.
#
#   bash run.sh            # full run: 12 native sessions + bounded I65 comparator + offline verify
#   bash run.sh --offline  # offline replay only: re-verify the committed bundle (no host calls)
#
# Host calls (full run): 12 matrix sessions (3 arms x 2 cases x 2 reps, <=120 s each, <=30 min total)
# plus <=6 I65 comparator calls (2 controls + 1 scored case, <=12 min). No credentials are read.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")" && pwd)
OFFLINE=0
[ "${1:-}" = "--offline" ] && OFFLINE=1

if [ "$OFFLINE" = "0" ]; then
    echo "== native matrix (12 sessions)"
    python3 "$ROOT/pilot.py"
    echo "== I65 bounded comparator"
    bash "$ROOT/i65/run-i65.sh"
fi

echo "== offline verification"
python3 "$ROOT/verify.py"
