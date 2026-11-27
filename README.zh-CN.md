# Tabdroid

**浏览器标签页里的真实安卓手机，还带一个会用手机的 AI 助手。**

打开网页，点“开机”，安卓 12 就在这个标签页里启动：不用装模拟器，也不是把远处的设备投屏过来。可以用鼠标或手指直接点，也可以告诉内置的 AI 助手要做什么，看它自己操作手机。

English: [README.md](README.md)

<p align="center"><img src="docs/images/page.png" alt="Tabdroid：左边是在标签页里运行的安卓 12，右边是 AI 助手滑动显示设置页、打开深色主题并查看屏幕确认" width="860"></p>

> **状态：实验性。** 它能开机、能跑真实应用、能被 AI 模型操作，但很慢：开机要几分钟，点一下要几秒。见[性能和限制](#性能和限制)。

## 功能

**真实的安卓 12 系统**
- 未修改的 ARM64 安卓（桌面、设置、系统服务），不是仿的界面。
- 能安装和运行 APK（在 Node.js 下验证过）。
- 支持触摸、鼠标和实体键（返回、主页、最近任务）。
- 在 Node.js 下能联网；浏览器标签页里的联网还没接通。
- 屏幕旁边有安卓命令行控制台。

**在打开网页的那台电脑上运行**
- 手机跑在标签页里，基于 WebAssembly。服务器只负责发文件。
- 也可以在 Node.js 下无界面运行，方便自动化和测试。
- 整机快照：开机一次，之后几十秒内恢复出一台就绪的手机，也可以同时开多台。

**会操作手机的 AI 助手**
- 在页面里和它对话，它记得上下文。
- 它能读屏幕（文字和布局；图片、图标则看截图）、点击、滑动、输入、按键、打开应用、读写手机里的文件。
- 在对话里上传文件或图片，会放进手机。
- 兼容任何 OpenAI 接口。基于 LangChain，加一个工具只要几行代码。
- 自带安全措施：屏幕上的文字只当数据、不当指令；看起来像付款、发送、删除、登录的操作会先问你。API 密钥只在服务器上。

<table>
<tr>
<td align="center"><img src="docs/images/home.png" width="170"><br>桌面</td>
<td align="center"><img src="docs/images/settings.png" width="170"><br>设置</td>
<td align="center"><img src="docs/images/browser.png" width="170"><br>Node.js 下打开维基百科</td>
<td align="center"><img src="docs/images/fdroid.png" width="170"><br>Node.js 下运行 F-Droid</td>
</tr>
</table>

## 上手

需要一台 Linux 机器来构建和提供服务（Ubuntu 24.04 x86-64、8 核、16GB 内存、40GB 硬盘），以及 Chrome 或 Edge 137 以上来打开页面。

```sh
git clone https://github.com/zxyty/tabdroid.git && cd tabdroid
sudo scripts/setup-host.sh        # 工具链：clang 22、Zig 0.16、Node 24 等
scripts/build-kernel.sh           # 生成 out/kernel.wasm（约 30 分钟）
sudo image/build-image.sh         # 从 redroid 12 镜像生成 out/android.img（下载 606MB）

cd web && npm install
ln -s ../out/kernel.wasm kernel.wasm && ln -s ../out/android.img android.img
node serve.mjs                    # http://127.0.0.1:8765/
```

打开页面点**开机**。服务只监听本机；从别的电脑访问用 `ssh -L 8765:127.0.0.1:8765 你的服务器`。开机要读约 850MB 镜像，请用快一点的网络。

### 使用 AI 助手

在运行 `serve.mjs` 的机器上：

```sh
echo "你的密钥" > ~/.deepseek.key && chmod 600 ~/.deepseek.key
```

默认用 DeepSeek。换别的 OpenAI 兼容服务，启动服务前设置 `LLM_BASE` 和 `LLM_MODEL`。手机开机后，在对话框里输入，例如：

- *打开设置，告诉我首页有哪些项目。*
- *写一个文件 note.txt，内容是今天的计划，然后读回来。*
- *看一下屏幕，描述壁纸。*

截图默认交给对话模型（deepseek-chat 能看图）。`~/.vision.json`（`baseURL`、`model`、`keyFile`）可以换成别的看图模型。

### 不用浏览器

```sh
scripts/boot.sh 300                       # Node 下运行 300 秒，日志在 out/boot.log
NET=1 scripts/boot.sh 600 '{300}getprop sys.boot_completed\n'
```

`--input` 脚本可以往安卓控制台输入、保存画面（`{fb=文件.ppm}`）、发送触摸、做快照（`{suspend=文件}`）；`scripts/restore.sh` 从快照恢复。

## 原理

```
浏览器标签页
 ├─ unkernel：编译成 WebAssembly 的 Linux 内核，自带 ARM64 CPU 模拟器
 │    └─ 安卓 12 用户空间（来自 redroid），由安卓自己的 init 启动
 └─ 页面：屏幕、触摸、控制台、对话
        ⇅ 工具调用
服务器：静态文件 + LangChain 代理  →  你的大模型
```

安卓本来跑不了 [unkernel](https://github.com/pithings/unkernel)。这个项目补上了缺的部分：

- **CPU 模拟器**（`patches/kwemu-tbi.patch`）：安卓 12 给堆指针打标记，依赖 ARM 的“忽略最高字节”；没有它，所有安卓程序一启动就崩。
- **内核**（`patches/linux-android.patch`）：Binder、BPF、netfilter、cgroup 等开关，安卓 init 要求的一个系统参数，让快照能完成的暂停点，以及把虚拟指针报成触摸屏的模式。
- **镜像**（`image/`）：设备权限、预先配好的网卡，以及为慢速 CPU 放宽的看门狗超时。

## 性能和限制

在 8 核云主机上测得；详细数据和所有还没验证的地方见 [docs/RESULTS.zh-CN.md](docs/RESULTS.zh-CN.md)。

| | |
|---|---|
| 开机到桌面 | Node 下约 2 分钟；无头 Chromium 里 201 秒 |
| 点击 / 按键 / 读屏幕 | 3.0 秒 / 0.25 秒 / 3.3 秒 |
| 安装 APK（13MB） | 1.6 秒；首次启动 2～3 分钟后进入主界面 |
| 快照 | 1.3GB；两台同时恢复，19～24 秒后可操作 |
| 应用代码对比原生 | 热循环慢 1.7～4.6 倍，调用密集的代码约 20 倍 |

还没做到的：只有一个模拟 CPU、软件渲染、没有谷歌服务、不支持 32 位应用、文字输入只支持 ASCII、浏览器里的联网和快照（Node 下可用）、连续运行超过 10 分钟左右的稳定性。构建脚本在开发用的那台云主机上、从全新克隆走通过（编内核、做镜像、Node 下和无头 Chromium 里开机），但工具链当时已经装好；还没在全新的机器上跑过。

蓝牙是模拟的（redroid 的虚拟控制器）：能开能关，但连不到任何真实设备，蓝牙传文件已停用。

## 仓库结构

```
patches/   模拟器和内核补丁            scripts/  装环境、编内核、启动、恢复
image/     安卓镜像构建                web/      页面、静态服务、代理服务
tests/     Binder / TBI 测试、ART 基准  docs/     实测记录和图片
```

## 许可

MIT；`patches/` 除外（GPL-2.0-or-later，因为改的是 Linux 内核和 unkernel）。安卓镜像不在这里分发，请从 redroid 镜像自行构建，其中各组件保持各自的许可。

## 致谢

[unkernel](https://github.com/pithings/unkernel)（Pooya Parsa）· [redroid](https://github.com/remote-android/redroid-doc) · [LangChain](https://github.com/langchain-ai/langchainjs)
