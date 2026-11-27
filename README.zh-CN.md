# tabdroid

**在浏览器标签页里启动真实的安卓 12，并让 AI 代理来操作它。** 实验项目。

安卓的用户空间来自 [redroid](https://github.com/remote-android/redroid-doc)，跑在编译成 WebAssembly 的真实 Linux 内核（[unkernel](https://github.com/pithings/unkernel)）上，内核自带的 CPU 模拟器直接运行未修改的 ARM64 程序。没有远端模拟器，也不是投屏：页面在哪台电脑打开，手机就在哪台电脑上运行。AI 代理用 LangChain 写，接任何 OpenAI 兼容接口，通过一小组工具读屏幕、点击、输入、管理文件。

> **这是研究原型，不是能日常使用的模拟器。** 开机要几分钟，点一下要几秒，纯软件渲染。下面每一项都写明测了什么、没测什么。

## 已经测通的

| 项目 | 结果 |
|---|---|
| Node 下开机到桌面 | 约 2 分钟 `sys.boot_completed=1` |
| 浏览器标签页里开机到桌面 | 无头 Chromium 159 里 201 秒（磁盘本地提供） |
| 应用 | 设置、相册、自带浏览器；第三方 APK（F-Droid 客户端）1.6 秒装上，2～3 分钟后进入主界面 |
| 操作 | `input tap` 3.0 秒，按键 0.25 秒；宿主触摸和鼠标点击能进到安卓 |
| 读界面 | `uiautomator dump` 3.3 秒 |
| 联网（Node 下） | 默认网络建立，浏览器应用能打开网页 |
| 快照和多开（Node 下） | 快照 1.3GB，两台同时恢复后 19～24 秒可操作 |
| AI 代理 | deepseek-chat 经 LangChain：打开设置、关掉崩溃弹窗、滑动读全 14 项；写文件并读回；凭记忆回答追问；看实时截图描述画面（壁纸、图标、相册界面） |
| ART 速度（对比原生 x86-64） | 热循环慢 1.7～4.6 倍；调用和分配密集的代码慢 18～22 倍；冷启动约 14 倍 |

完整数据、踩过的坑和**没验证**的清单见 [docs/RESULTS.zh-CN.md](docs/RESULTS.zh-CN.md)。

## 做了哪些改动

- **CPU 模拟器**：安卓 12 的内存分配器给堆指针最高字节打标记，依赖 ARM 的“忽略最高字节”，unkernel 的模拟器不支持，所有安卓程序一启动就崩。`patches/kwemu-tbi.patch`（28 行）补上了数据访问这部分。
- **内核**：打开 Binder、BPF、netfilter、cgroup 等（`patches/linux-android.patch`），外加三处小改动：安卓 init 要的 `mmap_rnd_compat_bits`、让快照能完成的 `psimon` 线程暂停点、把虚拟指针报成触摸屏的模式（`kwinput.touch=1`）。
- **镜像**：设备权限、预先配好的 `eth0`、`ro.hw_timeout_multiplier=30`（否则安卓看门狗会把慢吞吞的系统杀掉），见 `image/`。

## 目录

```
patches/   模拟器和内核补丁（GPL-2.0-or-later）
image/     从 redroid 镜像生成安卓磁盘镜像
scripts/   装环境、编内核、Node 下启动和恢复
web/       页面、静态服务、代理服务
tests/     Binder / TBI 测试程序和 ART 基准
docs/      实测记录
```

## 快速开始

在 Ubuntu 24.04 x86-64、8 核、16GB 内存、40GB 硬盘上测试。**这些脚本是从一次实验过程里整理出来的，还没有在干净机器上从头跑通过**，可能要修些小问题。

```sh
sudo scripts/setup-host.sh        # 工具链：clang 22、Zig 0.16、Node 24 等
scripts/build-kernel.sh           # 固定提交的 unkernel + 补丁 -> out/kernel.wasm（约 30 分钟）
sudo image/build-image.sh         # 拉 redroid 12 arm64（606MB）-> out/android.img
scripts/boot.sh 300               # Node 下启动 300 秒，日志在 out/boot.log
```

网页（Chrome 或 Edge 137 以上）：

```sh
cd web && npm install
ln -s ../out/kernel.wasm kernel.wasm && ln -s ../out/android.img android.img
node serve.mjs                    # http://127.0.0.1:8765/
```

服务只监听本机。在同一台机器上打开，或者用 `ssh -L 8765:127.0.0.1:8765 主机` 转发。开机要通过 HTTP 读约 850MB 镜像，网络慢就会非常慢。

AI 代理：在运行 `serve.mjs` 的机器上把密钥写进 `~/.deepseek.key`（或用 `LLM_BASE`、`LLM_MODEL` 换成别的 OpenAI 兼容服务），开机后在页面里对话。密钥不会到浏览器。屏幕文字只当数据；点击或输入看起来像付款、发送、删除、登录时会先弹确认。截图和图片附件默认交给同一个模型（deepseek-chat 能看图；实测它对着实时截图说出了桌面壁纸和图标、相册界面）。`~/.vision.json`（`baseURL`、`model`、`keyFile`）可以换成别的看图模型，`VISION=0` 关闭。

## 已知限制

只有一个模拟 CPU；软件渲染；没有谷歌服务；不支持 32 位应用；文字输入只支持 ASCII；浏览器里联网（要 Wisp 代理）和浏览器里快照没测；蓝牙进程会崩溃弹窗；连续运行超过 10 分钟左右的稳定性没测。

## 许可

`patches/` 是 GPL-2.0-or-later（改的是 Linux 内核和 unkernel）。其余是 MIT。安卓镜像不在这里分发，请从 redroid 镜像自行构建，其中各组件保持各自的许可。

## 致谢

[unkernel](https://github.com/pithings/unkernel)（Pooya Parsa）、[redroid](https://github.com/remote-android/redroid-doc)、[LangChain](https://github.com/langchain-ai/langchainjs)。
