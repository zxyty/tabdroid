#!/bin/bash
# Build out/kernel.wasm: unkernel at the pinned commit + the patches in patches/. Run as a normal user after setup-host.sh.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$HERE/..; OUT=${OUT:-$ROOT/out}; UK=${UK:-$OUT/unkernel}
UNKERNEL_COMMIT=fd204d3130309c45ce51795c753c3b8ec1eaddfd
export PATH=/opt/node/bin:/opt/zig:/usr/lib/llvm-22/bin:$PATH:/usr/sbin:/sbin
mkdir -p "$OUT"
[ -d "$UK/.git" ] || git clone https://github.com/pithings/unkernel.git "$UK"
git -C "$UK" fetch -q origin "$UNKERNEL_COMMIT" || true; git -C "$UK" checkout -q "$UNKERNEL_COMMIT"
cd "$UK"
./setup.sh --check
git apply --check "$ROOT/patches/kwemu-tbi.patch" 2>/dev/null && git apply "$ROOT/patches/kwemu-tbi.patch"
# The full setup builds the patched linker, fetches the kernel tree and builds the base initramfs.
# Its last step (the Alpine distro image) may fail on a download; the kernel bundle is built before that.
./setup.sh || echo "setup.sh did not finish (often the distro image step); continuing with the kernel"
K=vendor/src/linux-wasm-kernel
git -C $K apply --check "$ROOT/patches/linux-android.patch" 2>/dev/null && git -C $K apply "$ROOT/patches/linux-android.patch"
KW_SMP=0 kernel/build.sh kernel
cp vendor/build/bundle/unkernel.wasm "$OUT/kernel.wasm"
echo "wrote $OUT/kernel.wasm"
