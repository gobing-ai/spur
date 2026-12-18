#!/usr/bin/env bash
# Task 1618 — offline portable-evidence qualification checker (zero model calls, no network).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")" && pwd)
python3 "$ROOT/qualify.py" --out "$ROOT/results.json"
