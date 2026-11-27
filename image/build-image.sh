#!/bin/bash
# Build out/android.img (3 GB ext4) from redroid 12 arm64. Run as root: ownership, device nodes and xattrs must survive.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); OUT=${OUT:-$HERE/../out}; W=${WORK:-$OUT/redroid-arm64}
mkdir -p "$OUT"
[ -d "$W/system" ] || python3 "$HERE/pull_image.py" redroid/redroid 12.0.0_64only-latest arm64 "$W"
# 1. device permissions, eth0 preconfigured for unkernel's NAT (10.0.2.15), see lab.rc
install -m 644 "$HERE/lab.rc" "$W/vendor/etc/init/lab.rc"
# 2. redroid removes /dev/input at boot; keep it so the host's touch device reaches Android
sed -i '/exec -- \/bin\/rm -rf \/dev\/input/d' "$W/vendor/etc/init/redroid.common.rc"
# 3. slow emulated CPU: stretch Android's watchdog and ANR timeouts
grep -q hw_timeout_multiplier "$W/vendor/build.prop" || printf '\n# tabdroid: slow emulated CPU\nro.hw_timeout_multiplier=30\n' >> "$W/vendor/build.prop"
grep -qs '^/dev/fb0' "$W/vendor/ueventd.rc" || printf '\n/dev/fb0 0666 root graphics\n' >> "$W/vendor/ueventd.rc"
# 4. Bluetooth runs on redroid's simulated controller. Disable only the file-transfer provider, which reads shared
#    storage right after unlock and crashes the app when the slow CPU makes the first storage mount time out
[ -d "$W/system/app/Bluetooth" ] || { echo "$W was prepared by v0.1.0, which removed the Bluetooth app: delete it and run again" >&2; exit 1; }
install -D -m 644 "$HERE/tabdroid-bluetooth.xml" "$W/system/etc/sysconfig/tabdroid-bluetooth.xml"
# 5. declare USB host so the USB service starts; without it Settings > Connected devices crashes
install -D -m 644 "$HERE/tabdroid.hardware.usb.xml" "$W/vendor/etc/permissions/tabdroid.hardware.usb.xml"
rm -f "$OUT/android.img"
mke2fs -q -t ext4 -L android -d "$W" "$OUT/android.img" 3G
echo "wrote $OUT/android.img"
