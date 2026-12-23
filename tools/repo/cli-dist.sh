#!/usr/bin/env bash
# Builds cli/dist when the workspace has no build of the current CLI sources, else reuses it.
# The gate builds the CLI once: the cli step of .devbox/steps runs this first, and the steps that
# run the built CLI after it (ts:tools, playground) find the stamp and skip the build. A step that
# devbox carries leaves no cli/dist in a new workspace, so a later step builds it there.
#
#   tools/repo/cli-dist.sh [--root <dir>]
#
# The stamp is the sha256 of the build inputs: the CLI sources, every module file that esbuild or
# scripts/catalogue.mjs reads (the module tests and the Python sides are left out), skeleton/, templates/,
# codemods/ and pnpm-lock.yaml. It lives in cli/node_modules, which no package carries.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
while [ "$#" -gt 0 ]; do
  case "$1" in
    --root) root=$(cd "$2" && pwd); shift 2 ;;
    *) echo "cli-dist.sh: unknown argument $1" >&2; exit 2 ;;
  esac
done

inputs=(cli/src cli/scripts cli/package.json modules skeleton codemods templates pnpm-lock.yaml)
cache="$root/cli/node_modules/.cache"
stamp="$cache/lw-cli-dist.sha256"

# Each input file of the worktree, tracked or new, that exists on disk, NUL-separated.
input_files() {
  local file
  git -C "$root" ls-files -z -co --exclude-standard -- "${inputs[@]}" |
    while IFS= read -r -d '' file; do
      case "$file" in modules/*/ts/tests/* | modules/*/py/*) continue ;; esac
      if [ -f "$root/$file" ]; then printf '%s\0' "$file"; fi
    done
}

# Steps that run at once start this script at once in a workspace with no build. The lock lets the
# first one build, and the others then find its stamp. macOS has no flock, and no gate runs there.
mkdir -p "$cache"
if command -v flock >/dev/null; then
  exec 9>"$cache/lw-cli-dist.lock"
  flock 9
fi

sources=$(cd "$root" && input_files | xargs -0 -r sha256sum | sha256sum | cut -d' ' -f1)
if [ -f "$root/cli/dist/main.mjs" ] && [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$sources" ]; then
  echo "cli-dist: cli/dist matches the CLI sources ($sources), no build"
  exit 0
fi
pnpm --dir "$root/cli" build
printf '%s\n' "$sources" >"$stamp"
echo "cli-dist: built cli/dist ($sources)"
