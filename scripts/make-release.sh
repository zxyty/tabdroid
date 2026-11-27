#!/bin/bash
# Collect release assets from a finished build. Usage: scripts/make-release.sh v0.1.0  ->  out/release/v0.1.0/
# Run after scripts/build-kernel.sh. The Android image is deliberately not a release asset (third-party licenses).
set -euo pipefail
VER=${1:?usage: make-release.sh vX.Y.Z}
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/.." && pwd); OUT=${OUT:-$ROOT/out}; UK=${UK:-$OUT/unkernel}
export PATH=/opt/node/bin:/opt/zig:/usr/lib/llvm-22/bin:$PATH
[ -f "$OUT/kernel.wasm" ] || { echo "no $OUT/kernel.wasm: run scripts/build-kernel.sh first" >&2; exit 1; }
git -C "$UK" apply --reverse --check "$ROOT/patches/kwemu-tbi.patch" || { echo "emulator patch is not applied in $UK" >&2; exit 1; }
git -C "$UK/vendor/src/linux-wasm-kernel" apply --reverse --check "$ROOT/patches/linux-android.patch" || { echo "kernel patch is not applied" >&2; exit 1; }
D="$OUT/release/$VER"; rm -rf "$D"; mkdir -p "$D"
cp "$OUT/kernel.wasm" "$D/tabdroid-kernel-$VER.wasm"
S=$(mktemp -d); trap 'rm -rf "$S"' EXIT
mkdir -p "$S/tabdroid-web-$VER" "$S/tabdroid-patches-$VER"
cp -r "$ROOT"/web/{index.html,agent.js,agentd.mjs,serve.mjs,dbg.mjs,package.json} "$ROOT/LICENSE" "$S/tabdroid-web-$VER/"
cp -r "$ROOT"/patches/. "$ROOT/scripts/build-kernel.sh" "$ROOT/scripts/setup-host.sh" "$UK/THIRD-PARTY.md" "$S/tabdroid-patches-$VER/"
{
  echo "Tabdroid $VER - how the kernel asset was built"
  echo "unkernel commit:   $(git -C "$UK" rev-parse HEAD)  (https://github.com/pithings/unkernel)"
  echo "Linux base commit: $(grep -m1 '^LINUX_BASE=' "$UK/kernel/build.sh" | cut -d= -f2)  (https://git.kernel.org/pub/scm/linux/kernel/git/stable/linux.git)"
  echo "tabdroid commit:   $(git -c safe.directory="$ROOT" -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
  echo "build:             KW_SMP=0 (one emulated CPU)"
  echo "clang:             $(clang --version | head -1)"
  echo "zig:               $(zig version)"
  echo "node:              $(node --version)"
  echo "built on:          $(. /etc/os-release; echo "$PRETTY_NAME $(uname -m)"), $(date -u +%Y-%m-%d)"
  echo
  echo "The kernel is GPL-2.0. Its source is the Linux commit above, plus unkernel's patch series (kernel/patches/linux"
  echo "at the unkernel commit), plus patches/linux-android.patch from this archive. The bundle also contains a base"
  echo "initramfs (Alpine's static busybox, GPL-2.0, and unkernel's tools); see THIRD-PARTY.md."
} > "$S/tabdroid-patches-$VER/BUILD-INFO.txt"
cp "$S/tabdroid-patches-$VER/BUILD-INFO.txt" "$D/BUILD-INFO.txt"
for n in web patches; do tar -C "$S" -czf "$D/tabdroid-$n-$VER.tar.gz" "tabdroid-$n-$VER"; done
(cd "$D" && sha256sum * > SHA256SUMS)
ls -l "$D"
