#!/usr/bin/env bash
# Run mypy --strict on every Python module package.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
args=()
for d in "$root"/modules/*/py/src/launchwright/*/; do args+=(-p "launchwright.$(basename "$d")"); done
cd "$root" && uv run --no-sync mypy --strict "${args[@]}"
