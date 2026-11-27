#!/system/bin/sh
# 在 chroot 里：artrun.sh [dalvikvm 额外参数...] -- 轮数
export ANDROID_ROOT=/system ANDROID_DATA=/data ANDROID_ART_ROOT=/apex/com.android.art ANDROID_I18N_ROOT=/apex/com.android.i18n ANDROID_TZDATA_ROOT=/apex/com.android.tzdata
export PATH=/system/bin:/apex/com.android.art/bin
A=/apex/com.android.art/javalib
BCP=$A/core-oj.jar:$A/core-libart.jar:$A/okhttp.jar:$A/bouncycastle.jar:$A/apache-xml.jar:/apex/com.android.i18n/javalib/core-icu4j.jar
export BOOTCLASSPATH=$BCP DEX2OATBOOTCLASSPATH=$BCP
opts=""; while [ "$1" != "--" ]; do opts="$opts $1"; shift; done; shift
exec /apex/com.android.art/bin/dalvikvm64 -Xbootclasspath:$BCP -Ximage:$A/boot.art $opts -cp /data/local/tmp/bench.jar Bench ${1:-5}
