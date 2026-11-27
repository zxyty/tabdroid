#!/bin/bash
# Resume a machine saved with {suspend=FILE} (boot.sh with PERSIST=1). Usage: restore.sh SNAPSHOT IMAGE SECONDS ['--input script']
# The image and its IMAGE.kwsnap must be exactly as they were when the snapshot was taken (copy both with cp -p for another instance).
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); OUT=${OUT:-$HERE/../out}; UK=${UK:-$OUT/unkernel}
export PATH=/opt/node/bin:$PATH
cd "$UK"
node js/cli.ts --kernel "$OUT/kernel.wasm" --restore "$1" --no-net --disk "$2" --display="${DISPLAY_MODE:-540x960@240}" --timeout "${3:-120}" --size 250x50 --input "${4:-}"
