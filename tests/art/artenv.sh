#!/bin/sh
# 在根目录 R 上准备能跑 dalvikvm 的最小环境（不启动安卓）。用法：artenv.sh R ；之后 chroot R /system/bin/sh /artrun.sh ...
R=$1
mountpoint -q $R/apex || {
  mount -t tmpfs tmpfs $R/apex
  for d in $R/system/apex/*; do n=${d##*/}; mkdir $R/apex/$n; mount -o bind $d $R/apex/$n; done
}
mountpoint -q $R/linkerconfig || mount -t tmpfs tmpfs $R/linkerconfig
mountpoint -q $R/proc || mount -t proc proc $R/proc
mountpoint -q $R/sys || mount -t sysfs sysfs $R/sys
mountpoint -q $R/dev || {
  mount -t tmpfs tmpfs $R/dev
  mknod -m 666 $R/dev/null c 1 3; mknod -m 666 $R/dev/zero c 1 5; mknod -m 666 $R/dev/random c 1 8; mknod -m 666 $R/dev/urandom c 1 9; mknod -m 666 $R/dev/tty c 5 0
  mkdir $R/dev/__properties__
}
mountpoint -q $R/data || mount -t tmpfs tmpfs $R/data
mkdir -p $R/data/dalvik-cache/arm64 $R/data/dalvik-cache/x86_64 $R/data/local/tmp $R/data/misc
cp $R/bench.jar $R/data/local/tmp/
P=/apex/com.android.runtime/lib64/bionic:/system/lib64; for d in $R/apex/*/lib64; do P=$P:/apex/${d#$R/apex/}; done
mkdir -p $R/linkerconfig/com.android.art
NS=""; EXTRA=""; for d in $R/apex/*/; do n=$(basename $d | tr . _); NS="$NS,$n"; EXTRA="$EXTRA
namespace.$n.isolated = false
namespace.$n.visible = true
namespace.$n.links = system
namespace.$n.link.system.allow_all_shared_libs = true"; done
cat > $R/linkerconfig/ld.config.txt <<EOT
dir.all = /apex
dir.all = /system
dir.all = /data
[all]
additional.namespaces = system$NS
namespace.default.isolated = false
namespace.default.links = system
namespace.default.link.system.allow_all_shared_libs = true
namespace.system.isolated = false
namespace.system.visible = true
namespace.system.search.paths = $P
namespace.system.permitted.paths = /
$EXTRA
EOT
cp $R/linkerconfig/ld.config.txt $R/linkerconfig/com.android.art/
