#!/usr/bin/env bash
# Vendors GramJS 2.26.22 on the API layer of a TDLib commit, as the npm package
# @launchwrighthq/gramjs. The schema text, LAYER, the generated types, the manifest and the sample API
# hashes change. The library code does not. gramjs-layer-patch.mjs makes the changes and writes PATCHES.md.
#
#   bash tools/vendor/gramjs-layer.sh <td commit, 40 hex digits> <layer>
#
# The same arguments give the same tarball, byte for byte. A new layer replaces the old version
# folder: point the file: references of modules/telegram/ts and modules/qa/ts at the new file, then
# run pnpm install.
set -euo pipefail

TD="${1:?usage: gramjs-layer.sh <td commit> <layer>}"
LAYER="${2:?usage: gramjs-layer.sh <td commit> <layer>}"
BASE=2.26.22
# The integrity of telegram@2.26.22 on npmjs.com. Another tarball of that version stops the build.
INTEGRITY="sha512-EIj7Yrjiu0Yosa3FZ/7EyPg9s6UiTi/zDQrFmR/2Mg7pIUU+XjAit1n1u9OU9h2oRnRM5M+67/fxzQluZpaJJg=="
VERSION="$BASE-layer$LAYER"
NAME="launchwrighthq-gramjs-$VERSION.tgz"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENDOR="$(cd "$HERE/../.." && pwd)/vendor/gramjs"
RAW="https://raw.githubusercontent.com/tdlib/td/$TD"

[[ "$TD" =~ ^[0-9a-f]{40}$ ]] || { echo "the TDLib commit must be a full id of 40 hex digits, not $TD" >&2; exit 2; }
[[ "$LAYER" =~ ^[0-9]+$ ]] || { echo "the layer must be a number, not $LAYER" >&2; exit 2; }

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK:?}"' EXIT
cd "$WORK"

npm pack "telegram@$BASE" --silent --ignore-scripts >/dev/null
SUM="sha512-$(openssl dgst -sha512 -binary "telegram-$BASE.tgz" | openssl base64 -A)"
[[ "$SUM" == "$INTEGRITY" ]] || { echo "telegram@$BASE has the integrity $SUM, not $INTEGRITY" >&2; exit 1; }
tar xzf "telegram-$BASE.tgz"

curl -fsS -o td.tl "$RAW/td/generate/scheme/telegram_api.tl"
curl -fsS -o Version.h "$RAW/td/telegram/Version.h"
grep -q "MTPROTO_LAYER = $LAYER;" Version.h || { echo "tdlib/td $TD is not on layer $LAYER" >&2; exit 1; }

# The type generator of GramJS loads the dependencies of GramJS. npm pack leaves node_modules out.
(cd package && npm install --omit=dev --omit=optional --ignore-scripts --no-package-lock --no-audit --no-fund --silent >/dev/null)
node "$HERE/gramjs-layer-patch.mjs" "$WORK/package" "$WORK/td.tl" "$TD" "$LAYER" "$VERSION"
(cd package/tl/types-generator && node generate.js)
(cd package && npm pack --silent --ignore-scripts >/dev/null)

rm -rf "${VENDOR:?}"
mkdir -p "$VENDOR/$VERSION"
mv "package/$NAME" "$VENDOR/$VERSION/"
(cd "$VENDOR/$VERSION" && sha256sum "$NAME" > SHA256SUMS)
echo "vendored vendor/gramjs/$VERSION/$NAME"
