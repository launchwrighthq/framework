#!/usr/bin/env bash
# Prints the public key of this node as the step output public_key.
set -euo pipefail
echo "lw-output public_key=$(cat /var/lib/playground/node.pub)"
