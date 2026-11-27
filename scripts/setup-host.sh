#!/bin/bash
# 实验机装环境（用户已同意清单）。可重复执行。
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
step() { echo; echo "=== $(date +%T) $*"; }

step "8GB 交换空间"
if ! swapon --show --noheadings | grep -q .; then
  fallocate -l 8G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
swapon --show

step "Ubuntu 基础工具"
apt-get -o DPkg::Lock::Timeout=900 update -qq
apt-get -o DPkg::Lock::Timeout=900 install -y -qq --no-install-recommends cmake ninja-build flex bison bc m4 zstd xz-utils e2fsprogs patch perl make gcc g++ libssl-dev libelf-dev unzip git curl ca-certificates python3 >/dev/null

step "LLVM 22（apt.llvm.org）"
install -d -m 755 /etc/apt/keyrings
curl -fsSL --max-time 60 https://apt.llvm.org/llvm-snapshot.gpg.key -o /etc/apt/keyrings/llvm.asc
echo 'deb [signed-by=/etc/apt/keyrings/llvm.asc] https://apt.llvm.org/noble/ llvm-toolchain-noble-22 main' > /etc/apt/sources.list.d/llvm.list
apt-get -o DPkg::Lock::Timeout=900 update -qq
apt-get -o DPkg::Lock::Timeout=900 install -y -qq --no-install-recommends clang-22 lld-22 llvm-22 >/dev/null
/usr/lib/llvm-22/bin/clang --version | head -1

step "Zig 0.16.0（校验官方 sha256）"
cd /tmp
if [ ! -x /opt/zig/zig ]; then
  want=$(curl -fsS --max-time 60 https://ziglang.org/download/index.json | python3 -c "import sys,json;print(json.load(sys.stdin)['0.16.0']['x86_64-linux']['shasum'])")
  curl -fsSL --retry 3 -o zig.tar.xz https://ziglang.org/download/0.16.0/zig-x86_64-linux-0.16.0.tar.xz
  echo "$want  zig.tar.xz" | sha256sum -c -
  mkdir -p /opt/zig && tar -xJf zig.tar.xz -C /opt/zig --strip-components=1 && rm zig.tar.xz
fi
/opt/zig/zig version

step "Node 24（校验官方 sha256）"
if [ ! -x /opt/node/bin/node ]; then
  base=https://nodejs.org/dist/v24.22.3; f=node-v24.22.3-linux-x64.tar.xz
  curl -fsSL --retry 3 -o "$f" "$base/$f"
  curl -fsS --max-time 60 "$base/SHASUMS256.txt" | grep " $f\$" | sha256sum -c -
  mkdir -p /opt/node && tar -xJf "$f" -C /opt/node --strip-components=1 && rm "$f"
fi
/opt/node/bin/node --version

step "done"
exit 0
step "编译用的普通用户 lab"
id lab >/dev/null 2>&1 || useradd -m -s /bin/bash lab
cat > /home/lab/env.sh <<'EOF'
export PATH=/opt/node/bin:/opt/zig:/usr/lib/llvm-22/bin:$PATH:/usr/sbin:/sbin
EOF
chown lab:lab /home/lab/env.sh
step "完成"; df -h / | tail -1
