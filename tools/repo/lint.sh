#!/usr/bin/env bash
# Run eslint on the TypeScript code: cli, themes, tools, and each module that has a ts/ folder.
# A Python-only module has no files for eslint, so it is skipped, never an error.
#   tools/repo/lint.sh            lint cli, themes, tools and every module with ts/
#   tools/repo/lint.sh http env   lint these modules only
set -euo pipefail
root=$(git rev-parse --show-toplevel)
targets=()
if [ "$#" -eq 0 ]; then
  targets+=("$root/cli" "$root/themes" "$root/tools")
  for d in "$root"/modules/*/; do
    if [ -d "$d/ts" ]; then targets+=("${d%/}"); fi
  done
else
  for m in "$@"; do
    d="$root/modules/$m"
    if [ ! -d "$d" ]; then
      echo "lint.sh: no module $m in $root/modules" >&2
      exit 2
    fi
    if [ -d "$d/ts" ]; then
      targets+=("$d")
    else
      echo "lint.sh: skip $m (no ts/ folder)"
    fi
  done
fi
if [ "${#targets[@]}" -eq 0 ]; then
  echo "lint.sh: nothing to lint"
  exit 0
fi
cd "$root"
pnpm exec eslint "${targets[@]}"
