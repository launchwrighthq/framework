#!/usr/bin/env bash
# Builds LaunchwrightSans-Regular.ttf and LaunchwrightSans-Bold.ttf from Noto Sans 2.004,
# Noto Sans Arabic UI 2.005 and Noto Sans Hebrew 3.000 (SIL OFL 1.1, no Reserved Font Name).
# Usage: build.sh <folder with the Noto TTF files> [output folder]
set -euo pipefail
SRC="${1:?usage: build.sh <noto folder> [out folder]}"
OUT="${2:-$(cd "$(dirname "$0")" && pwd)}"
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

LATIN="U+0020-007E,U+00A0-024F,U+0300-036F,U+0370-03FF,U+0400-052F,U+1E00-1EFF,U+2000-206F,U+20A0-20CF,U+2100-214F,U+2190-21FF,U+2212,U+2215,U+A789,U+FFFD"
ARABIC="U+0600-06FF,U+0750-077F,U+08A0-08FF,U+FB50-FDFF,U+FE70-FEFF"
HEBREW="U+0590-05FF,U+FB1D-FB4F"
COMMON=(--layout-features='*' --no-hinting --desubroutinize --notdef-outline --name-IDs='*' --drop-tables+=DSIG)

for WEIGHT in Regular Bold; do
  uvx --from fonttools pyftsubset "$SRC/NotoSans-$WEIGHT.ttf" --unicodes="$LATIN" "${COMMON[@]}" --output-file="$WORK/latin.ttf"
  uvx --from fonttools pyftsubset "$SRC/NotoSansArabicUI-$WEIGHT.ttf" --unicodes="$ARABIC" "${COMMON[@]}" --output-file="$WORK/arabic.ttf"
  uvx --from fonttools pyftsubset "$SRC/NotoSansHebrew-$WEIGHT.ttf" --unicodes="$HEBREW" "${COMMON[@]}" --output-file="$WORK/hebrew.ttf"
  uvx --from fonttools pyftmerge --output-file="$WORK/merged.ttf" "$WORK/latin.ttf" "$WORK/arabic.ttf" "$WORK/hebrew.ttf"
  uvx --from fonttools python "$HERE/rename.py" "$WORK/merged.ttf" "$OUT/LaunchwrightSans-$WEIGHT.ttf" "$WEIGHT"
done
