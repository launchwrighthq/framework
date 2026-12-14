#!/usr/bin/env bash
# Sets up one gateway from the values of the deploy run.
set -euo pipefail
echo "gateway ${GATEWAY_INDEX}: ${GATEWAY_IPS}, main key ${MAIN_PUBLIC_KEY}"
