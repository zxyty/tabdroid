#!/bin/bash
# Boot Android under Node with Android's init as PID 1. Usage: boot.sh SECONDS ['--input script'] [extra kernel args]
# Env: NET=1 (user-mode NAT), PERSIST=1 (write the image in place; needed for snapshots), MEM=3072, DISPLAY_MODE=540x960@240
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); OUT=${OUT:-$HERE/../out}; UK=${UK:-$OUT/unkernel}
export PATH=/opt/node/bin:$PATH
T=${1:-300}; IN=${2:-}; shift || true; shift || true
D=${DISPLAY_MODE:-540x960@240}; WH=${D%@*}
cd "$UK"
node js/cli.ts --kernel "$OUT/kernel.wasm" $([ -n "${NET:-}" ] || echo --no-net) --mem "${MEM:-3072}" $([ -n "${PERSIST:-}" ] || echo --snapshot) \
  --disk "${IMG:-$OUT/android.img}" --display="$D" --timeout "$T" --size 250x50 --input "$IN" \
  --append "console=hvc0 loglevel=${LOGLEVEL:-3} root=/dev/wda rw init=/init qemu=1 androidboot.hardware=redroid androidboot.console=hvc0 androidboot.use_memfd=1 androidboot.redroid_gpu_mode=guest printk.devkmsg=on kwinput.touch=1 androidboot.redroid_net_dns1=10.0.2.3 androidboot.redroid_width=${WH%x*} androidboot.redroid_height=${WH#*x} androidboot.redroid_dpi=${D#*@} androidboot.redroid_fps=15 $*" 2>&1 \
  | tr -d '\r\000' | sed -u 's/\x1b\[[0-9;?]*[a-zA-Z]//g' | tee "$OUT/boot.log"
