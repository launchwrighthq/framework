#!/usr/bin/env bash
# Installs the test binaries of module.toml [testing] that the ubuntu-24.04 runner image lacks:
# ffmpeg and ffprobe (renderer, qa, playground) and promtool (monitoring). The workflow jobs that
# run lw test call it. It needs sudo and network.
set -euo pipefail

PROMETHEUS_VERSION=3.15.1
PROMETHEUS_SHA256=6a726885328ad9efebbf36e876ce2fb6225468a71fd1e7ce3ba666d5f4d97a84

sudo apt-get update
sudo apt-get install -y --no-install-recommends ffmpeg

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
name="prometheus-${PROMETHEUS_VERSION}.linux-amd64"
curl -fsSL -o "$tmp/$name.tar.gz" \
  "https://github.com/prometheus/prometheus/releases/download/v${PROMETHEUS_VERSION}/$name.tar.gz"
echo "${PROMETHEUS_SHA256}  $tmp/$name.tar.gz" | sha256sum -c -
tar -xzf "$tmp/$name.tar.gz" -C "$tmp" "$name/promtool"
sudo install -m 0755 "$tmp/$name/promtool" /usr/local/bin/promtool

ffmpeg -version | head -1
ffprobe -version | head -1
promtool --version | head -1
