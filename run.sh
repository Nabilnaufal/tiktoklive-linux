#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd "$root/port/tiktok-live-studio"
exec ./tiktok-live-studio --no-sandbox "$@"
