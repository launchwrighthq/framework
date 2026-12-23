#!/bin/bash
# A scripted devbox client for the target driver tests. A test copies it to
# <root>/node_modules/.bin/devbox, where the package manager puts the client, and writes the
# scenario into <root>/node_modules/.devbox-stub/:
#   version   the release that `devbox version` prints (default 4.15.0)
#   protocol  the protocol that `devbox version` prints (default 4)
#   stdout    the text that `devbox verify` prints on stdout
#   stderr    the text that `devbox verify` prints on stderr
#   code      the exit code of `devbox verify` (default 0)
#   local     present: the checkout has no .devbox.env. With DEVBOX_STRICT=1 the stub exits 64 as
#             devbox 4.15.0 does; without it, it runs the gate here and writes ran-locally.
#   json      the record that `devbox result --json` prints
#   norecord  present: `devbox result` finds no record and exits 1
# `devbox verify` writes its environment to the scenario file env and its arguments, one per
# line, to the scenario file args.
set -euo pipefail

scenario="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.devbox-stub"

case "${1:-}" in
  version)
    version=4.15.0
    [ ! -f "$scenario/version" ] || version="$(cat "$scenario/version")"
    protocol=4
    [ ! -f "$scenario/protocol" ] || protocol="$(cat "$scenario/protocol")"
    printf 'devbox %s\nprotocol %s\n' "$version" "$protocol"
    ;;
  verify)
    shift
    env >"$scenario/env"
    if [ "$#" -gt 0 ]; then printf '%s\n' "$@" >"$scenario/args"; else : >"$scenario/args"; fi
    if [ -f "$scenario/local" ]; then
      if [ "${DEVBOX_STRICT:-}" = 1 ]; then
        echo "devbox verify: DEVBOX_STRICT=1 refuses to run the gate on this machine: no .devbox.env in $PWD. Nothing ran." >&2
        exit 64
      fi
      touch "$scenario/ran-locally"
      exit 0
    fi
    [ ! -f "$scenario/stdout" ] || cat "$scenario/stdout"
    [ ! -f "$scenario/stderr" ] || cat "$scenario/stderr" >&2
    code=0
    [ ! -f "$scenario/code" ] || code="$(cat "$scenario/code")"
    exit "$code"
    ;;
  result)
    [ "${2:-}" = --json ] || { echo "devbox stub: result takes --json only" >&2; exit 2; }
    if [ -f "$scenario/norecord" ]; then
      echo "devbox result: no record in $PWD/.git/devbox/records; devbox verify writes one after each gate" >&2
      exit 1
    fi
    [ ! -f "$scenario/json" ] || cat "$scenario/json"
    ;;
  *)
    echo "devbox stub: unknown command ${1:-}" >&2
    exit 1
    ;;
esac
