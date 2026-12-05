#!/usr/bin/env bash
# The scripted dry run of the lw-brand skill. It runs the command steps of the
# skill on a brief, in a project folder of its own, and exits 0 only when lw brand check passes.
#   dry-run.sh [BRIEF] [FOLDER]
# BRIEF defaults to dry-run/brief.json beside this file; FOLDER to a new temp folder.
# The brand module's tests run the lw lines of this file, so keep one command per line.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
brief="$(realpath "${1:-$here/dry-run/brief.json}")"
root="${2:-$(mktemp -d)}"
slug="dry-run"

lw brand new "$slug" --root "$root" --brief "$brief" --force
lw brand book "$slug" --root "$root" --brief "$brief" --force
lw brand build --root "$root"
lw brand check --root "$root"

echo "lw-brand dry run passed: brand.json, masters and brand book in $root"
