# 实测记录

每一项都写明测了什么、数据是多少、哪些没验证。测试环境：阿里云 8 vCPU / 16GB，Ubuntu 24.04 x86-64；浏览器是无头 Chromium 159 和 Chrome 156。

## 基线（2026-11-27，云主机 8 vCPU / Ubuntu 24.04 x86-64）
原版 unkernel 0.2.0（npm 发布版，Debian，1 个虚拟 CPU，JIT 默认开）对比同一台机器直接运行。直接运行是 x86-64、unkernel 里是模拟的 ARM64，架构不同。

| 任务 | 直接运行 | unkernel | 慢 |
|---|---|---|---|
| 启动 500 个进程 | 0.19s | 0.77s | 约 4 倍 |
| `gzip -6` | 0.55s | 4.3s | 约 8 倍 |
| `sha256sum` 200MB | 0.13s | 1.07s | 约 8 倍 |
| `sort -r` 100 万行（耗时短） | 0.09s | 1.6s | 约 18 倍 |
| mawk 浮点循环 3000 万次（两边版本日期不同） | 0.70s | 15.0s（3 次里有 1 次 25.2s） | 约 21 倍 |
| bash 空循环 100 万次 | 1.04s | 30.2s | 约 29 倍 |

这比之前在 Windows 上的粗测（约 7 倍，两边 awk 不是同一种）差很多。第 2 关的 10 倍线要用 `dalvikvm` 单独测。

原版源码（fd204d3）`./setup.sh --check` 全部通过；完整编译进行到打补丁的链接工具之后、内核构建阶段时，连接断了，**原版内核还没有编出来**。

### 原版内核编译：通过
fd204d3，`./setup.sh`。`unkernel.wasm` 编出并能启动，`kwtest` 0 失败，配发布版 Debian 能启动。之后打包 Alpine 镜像时一个下载返回 403（和内核无关，Debian 镜像用发布版）。途中云平台停机一次，留下损坏的中间文件导致链接报 `undefined symbol`；删掉 `vendor/build`、`zig-out`、`.zig-cache` 重编后正常（整编约 25 分钟）。

### 第 1 关（Binder）：通过
- 只改配置，内核源码没动：`kw_defconfig` 加 `CONFIG_ANDROID_BINDER_IPC=y`、`CONFIG_ANDROID_BINDERFS=y`、`CONFIG_ANDROID_BINDER_DEVICES="binder,hwbinder,vndbinder"`。只重编单核内核：`KW_SMP=0 kernel/build.sh kernel`。多核内核还没带 Binder 重编。
- 能挂 binderfs，出现 `binder`、`hwbinder`、`vndbinder`、`binder-control`。
- 自写的两进程测试（ARM64 静态程序）：往返消息逐字节核对，0 错误。16B×5000 每次 16.3µs；4KB×2000 33.4µs；200KB×100 813µs。
- 回归：`kwtest` 0 失败，Debian 能启动。
- 还没测：文件描述符传递、死亡通知、多线程线程池（安卓会用到）。
- 云主机上的东西：`/home/lab/keep/`（原版和带 Binder 的 `unkernel.wasm`、`gate1-binder.patch`、`bindertest.c`）。

### 模拟器补丁：忽略指针最高字节（TBI）——安卓的前提
安卓 12 的内存分配器（scudo）给堆指针最高字节打标记（`orr x, #0x0200000000000000`），依赖 ARM 的 top-byte-ignore。原版 kwemu 明确不支持，所以**任何安卓程序一启动就段错误**（`toybox true` 都跑不了）。
- 补丁（约 28 行，`src/emu/kwemu.zig`、`src/emu/jitcore.zig`、`src/a64/excl.zig`）：数据访问的地址去掉最高字节，解释器和 JIT 两条路径都改；取指不变。
- 验证：自写 `tbitest`（带标记指针做各宽度读写、原子操作、浮点、成对存取）JIT 开/关都通过，旧内核上同一程序崩溃；`kwtest` 0 失败；`zig build test`（含解释器与 JIT 逐步比对）通过。
- 没做：内核系统调用接受带标记指针的 ABI（`PR_SET_TAGGED_ADDR_CTRL`）；到目前没遇到需要它的地方。

### 第 2 关（ART 速度）：没达到“10 倍以内”
同一个 `bench.jar`，同版本 redroid 12 的 `dalvikvm64`：x86-64 直接运行（chroot），对比 unkernel 里 ARM64（1 个虚拟 CPU）。单位毫秒，取稳定后的轮次。

| 项目 | x86 直接 | unkernel | 慢 | x86 `-Xint` | unkernel `-Xint` | 慢 |
|---|---|---|---|---|---|---|
| 整数循环 | 6.7 | 11.4 | 1.7 倍 | 74 | 1520 | 21 倍 |
| 数组 | 1.8 | 8.4 | 4.6 倍 | 17 | 261 | 15 倍 |
| 浮点 | 9.5 | 38.9 | 4.1 倍 | 24.5 | 625 | 25 倍 |
| 接口方法调用 | 3.3 | 58 | 18 倍 | 80 | 1974 | 25 倍 |
| 对象/字符串/HashMap | 8 | 180 | 22 倍 | 114 | 3960 | 35 倍 |

- 启动 `dalvikvm` 跑一轮：0.13s 对 1.76s，约 14 倍。五轮总时间 197ms 对 2495ms，约 13 倍（热身阶段占大头）。
- 结论：被 ART 编译过的简单热循环接近可用（2～5 倍），调用和分配密集的代码、解释执行、冷启动在 14～35 倍。两边 CPU 架构不同（x86-64 对模拟 ARM64）。
- 为跑通 `dalvikvm`：没有 init 时要自己写一份 `ld.config.txt`（官方 `linkerconfig` 缺属性服务会中止），脚本在云主机 `tests/art/`。

### 第 3 关（启动完整安卓）：通过
redroid 12 的 `/init` 作为 1 号进程直接启动（不经过容器），`sys.boot_completed=1`，开机约 2 分钟内；宿主取帧能看到桌面，`am start` 能打开设置并显示。
- 启动方式：`node js/cli.ts --kernel K --disk android.img --display=540x960@240 --append "console=hvc0 root=/dev/wda rw init=/init qemu=1 androidboot.hardware=redroid androidboot.console=hvc0 androidboot.use_memfd=1 androidboot.redroid_gpu_mode=guest ..."`；镜像用 `mke2fs -d` 从 redroid 根目录做（3GB ext4）。
- 依次解决的拦路点：
  1. TBI（上一节）。
  2. `init` 要求 `/proc/sys/vm/mmap_rnd_compat_bits`：`arch/wasm/Kconfig` 选上 `HAVE_ARCH_MMAP_RND_COMPAT_BITS`（MIN 11、MAX 16）。
  3. 内核开关：BPF_SYSCALL、CGROUP_BPF、IPV6、KEYS、MEMCG、CGROUP_SCHED/FREEZER/CPUACCT、BLK_CGROUP、DMABUF_HEAPS(+SYSTEM)、INPUT_UINPUT。CPUSETS（要 SMP）和 SW_SYNC 开不了，没影响启动。
  4. 显示：加 `--display` 才有 `/dev/fb0`；设备节点只有 root 可开，镜像里加 `lab.rc` 做 `chmod 0666 /dev/fb0`。
  5. `netd` 开不了“strict”netlink 就退出并拖着 zygote 重启：开 NETFILTER 一组（NETFILTER_NETLINK_LOG/QUEUE、XTABLES(+LEGACY)、IPv4/IPv6 的 filter/mangle/nat/raw、NF_CONNTRACK、NF_NAT、XFRM_USER、IP_MULTIPLE_TABLES、IPV6_MULTIPLE_TABLES 等）。
- 内核从 9.7MB 涨到 11.8MB。完整配置和补丁在仓库的 `patches/`、`image/`（`android.config`、`kernel-android.patch`、`tbi.patch`、`lab.rc`、各阶段的 `unkernel.*.wasm`）。
- 没验证：联网（都用 `--no-net`）、声音、GPU 加速（纯软件渲染）、多核内核。

### 稳定性：必须调大超时倍数
不调的话，开机约 4 分钟时 system_server 被安卓看门狗杀掉重启（界面线程卡超过 60 秒）。在 `/vendor/build.prop` 加 `ro.hw_timeout_multiplier=30` 后，连续运行 9 分钟没有重启，开机 6 分钟后负载降到 1 以下。更长时间没测。

### 第 4 关（画面和操作）：功能通过，速度只够“慢速操作”
540x960、软件渲染、1 个虚拟 CPU，系统空闲时测：

| 操作 | 耗时 |
|---|---|
| 宿主直接取帧（CLI 的 `{fb=文件}`） | 即时 |
| 安卓内 `screencap -p` | 10.4s |
| `uiautomator dump`（读界面文字和位置） | 3.3s |
| `input tap` | 3.0s |
| `input keyevent` | 0.25s |
| `am start` 打开设置（命令返回） | 1.4s；界面画完要十几到几十秒 |
| `pm install -r`（重装镜像自带的相册） | 1.2s |

- 宿主触摸：原版 kwinput 的绝对指针带鼠标键、没有 BTN_TOUCH，安卓直接丢弃。给驱动加了内核参数 `kwinput.touch=1`（报 BTN_TOUCH + INPUT_PROP_DIRECT），并去掉 redroid 开机时的 `rm -rf /dev/input`、给 `/dev/input/event*` 放权限后，宿主一次点击能点开相册。
- 控制台里跑 `uiautomator` 这类 Java 命令前要先导入 `/data/system/environ/classpath` 里的 BOOTCLASSPATH（控制台服务启动得早，没继承到）。
- 没达到“点一下 2 秒内有反应”。人手操作会明显卡，AI 代理按步操作可以接受。没测：滑动、文字输入、中文输入法、多核内核下的速度。

### 第 5 关（快照和双开）：通过
- 快照卡点：内核线程 `psimon`（lmkd 注册 PSI 触发器时创建）没有暂停点，给 `psi_rtpoll_worker` 加了 `kw_park_point`。磁盘不能用 `--snapshot`（内存写）模式；镜像所在目录要可写（会生成 `镜像.kwsnap`）。
- 开机后空闲时 `{suspend}`：快照 1301.6MB（3072MB 内存里 1955MB 空闲页没存），暂停并拷贝 488ms，写盘 1.5s。
- 恢复：`--restore` + 同一份磁盘（磁盘和 `.kwsnap` 用 `cp -p` 复制即可给另一台用）。两台同时恢复：约 13 秒读完快照，19～24 秒时控制台有回应，`sys.boot_completed=1`、system_server 进程号不变。互相隔离（一台里建的文件另一台没有）。两台共占宿主约 6.4GB 内存。
- 没测：单台恢复耗时、浏览器里（IndexedDB 磁盘）的快照、恢复后长时间运行。1.3GB 的快照对网页分发偏大。

### 联网：通过（需要先给网卡配地址）
- 去掉 `--no-net` 后，redroid 的 `ipconfigstore` 按 eth0 现有地址生成静态配置；eth0 没地址时生成空配置，`IpClient` 空指针，networkstack 崩溃并带着 system_server 循环重启。
- 在 `lab.rc` 的 `on init` 里先配 `10.0.2.15/24`、默认路由 `10.0.2.2`，并加 `androidboot.redroid_net_dns1=10.0.2.3` 后：系统认到默认网络，ping 网关通，自带浏览器打开 `http://example.com/` 显示正文。
- 这是 Node 下用宿主套接字的网络；浏览器里要走 Wisp 代理，没测。HTTPS、下载大文件没测。shell 用户直接 `ping 域名` 解析失败，应用里解析正常。

### 安装运行第三方 APK：通过，首次启动很慢
用 F-Droid 客户端（`https://f-droid.org/F-Droid.apk`，12.8MB，三个 dex 共约 20MB，带一个 arm64 原生库；没核对官方签名文件）。
- `pm install` 成功，1.6 秒；重启后应用还在。
- `monkey -p org.fdroid.fdroid -c android.intent.category.LAUNCHER 1` 启动：约 105 秒时屏幕还是空白，约 195 秒时主界面已画出（“Fetching app repositories…”，说明它在走网络），进程存活，crash 日志里没有 FATAL。启动期间负载 6～9。
- 没测：在应用里继续操作、拉取完成后的列表、第二次启动的耗时、带大量原生代码或 WebView 的应用、检测模拟器的应用。

### 搬进浏览器页面：还没通（2026-11-27）
页面 `/home/lab/web/index.html` + 带 Range 的静态服务 `serve.mjs`（云主机 127.0.0.1:8765，靠 SSH 隧道访问；发了 COOP/COEP 头）。用 npm 包 `unkernel@0.2.0` 的 `dist/web.mjs` + 自己编的 `kernel.wasm`，磁盘是 `{ kind: "http" }` 按需读镜像，Worker 模式。在 Claude 应用内置浏览器（Chrome 156）里测：
- 通的：内核启动；最小系统（base shell）里循环、多进程、sleep 正常；挂安卓磁盘连续读盘正常；安卓 `init` 能跑到第二阶段。
- **卡点**：安卓开机固定停在 `init: Created socket '/dev/socket/property_service'` 之后（内核时间约 54 秒），之后不再发读盘请求、sysrq 无反应、统计不再更新；不开 Worker 时整个页面被卡死——是内核线程里的死循环，不是崩溃。开/关 JIT、内存 1024/2048、关缓存都一样。有一次因为前面的块被浏览器缓存、读得快，越过了这一点，停在后面 `SetupCgroups`（缓存用完处）。
- Node 下同一内核、同一 HTTP 磁盘、Worker 模式，加 600ms 延迟或限速到 250KB/s 都能开机，复现不了。所以是浏览器特有的，推测和“多线程进程 + 慢速异步读盘”时内核拿不到宿主事件循环有关，没证实。
- 另一个硬限制：云主机出口 5Mbps，经隧道实测读盘约 0.25MB/s，光是 `init` 起来就要 45 秒，即使不卡，开机也要几十分钟。
- 定位需要能暂停 Worker 看调用栈的浏览器（例如在云主机装无头 Chromium 用调试协议），还没做。

### 浏览器页面：通了（同日更新）
- 卡死的原因：页面在安卓控制台还没人读的时候就往里写探测命令；挂着的输入让 SDK 的 `poll_oneoff` 每次立即返回（`poller.idle()` / stdin 可读），内核空闲循环打转，宿主事件循环得不到运行，读盘的 fetch 永远完不成。靠无头 Chromium + 调试协议暂停 Worker 看到 `do_idle → wasm_idle → poll_oneoff` 才定位到。改成等输出里出现 `console:/ ` 提示符后再写控制台。读盘快时不触发，所以 Node 下复现不了。
- 无头 Chromium 159（云主机本地读盘）：安卓 201 秒开机，随后桌面画出；页面上鼠标点击能点开相册。开机共读镜像约 800～880MB。
- 调试脚本 `dbg.mjs`（开页面、开机、卡住时取 Worker 调用栈、截图）。
- 没验证：经 5Mbps 隧道在用户自己的浏览器里完整开机（按 0.25～0.4MB/s 估计要 40 分钟以上）；浏览器里联网（Wisp）；快照。

### 页面里的 AI 代理：链路通了，真实模型没测
- `agent.js`：OpenAI 兼容 `chat/completions` + 工具调用。工具：`get_ui`、`tap`、`swipe`、`type_text`（仅 ASCII）、`press_key`、`list_apps`、`open_app`、`wait`、`ask_user`、`finish`。命令经安卓控制台执行，用前后标记截取输出。
- 安全：系统提示里写明屏幕文字只是数据、敏感动作先 `ask_user`；代码里对点击目标和输入文字再做一次关键词拦截（付款、发送、删除、登录、密码等）弹确认框。
- 密钥：用户自己在页面输入，只在浏览器内存里；请求经本站 `/llm/*` 原样转发到 `x-llm-base` 指定的 https 地址，不记录。接口地址和模型名存 localStorage，密钥不存。
- 测试：用服务里的假模型 `/mock`（固定剧本：`open_app` 设置 → `wait` 30 → `get_ui` → `finish`）在无头 Chromium 里跑通，63 秒，读到设置首页 10 个元素（Settings、Search settings、Network & internet…）。界面还在加载时 `uiautomator dump` 会失败，已加重试。
- 没测：真实模型（DeepSeek）的决策质量和多步任务；`tap`/`swipe`/`type_text` 在代理循环里的实际使用；确认弹窗。

### 服务端代理（LangChain）+ 真实 DeepSeek：通了
- 结构：`agentd.mjs`（云主机，`@langchain/openai` + `@langchain/langgraph` 的 `createReactAgent` + `MemorySaver` 做多轮记忆）↔ 设备桥（页面长轮询 `/agent/poll` 领工具调用、`/agent/result` 交结果）↔ 页面 `agent.js` 在标签页里的安卓上执行。密钥从服务器 `~/.deepseek.key` 读，页面不接触。页面是对话界面，可上传文件（经控制台 base64 写进 `/sdcard/Download/`，上限约 400KB）。
- 工具：`get_ui`、`tap`、`swipe`、`type_text`、`press_key`、`list_apps`、`open_app`、`write_file`、`read_file`、`list_files`、`ask_user`、`wait`、`look_at_screen`。
- 实测（无头 Chromium 里的安卓 + deepseek-chat，三轮连续对话）：
  1. “打开设置，告诉我首页有哪些项目”：模型自己打开设置、关掉弹出的“Bluetooth keeps stopping”对话框、反复滑动读取，读全了 14 项（Network & internet … Safety & emergency）；但到底后还在滑，352 秒时撞到 60 步上限报错（结果在下一轮回答里补上了）。之后把上限调到 120，并在提示词里加了“内容不变就停止滑动”，**这个改动没重测**。
  2. “写 note.txt 再读回”：成功，控制台确认内容为 `hello from agent`。
  3. “第一轮看到的第一个项目叫什么”（不操作手机）：答对 Network & internet，多轮记忆有效。
- 图片识别：通了。同一把密钥下 `deepseek-chat` 接受 `image_url`（直接请求：对 F-Droid 截图 0.8 秒答出应用名、文字和按钮；同次测试 `deepseek-flash` 返回空内容、`deepseek-v4-pro` 说图片没加载）。`look_at_screen` 默认用对话模型，`~/.vision.json` 可换。端到端（无头 Chromium 里的安卓）：第一轮描述桌面——紫色渐变壁纸、底部山丘、Google 搜索栏、Gallery 和联系人图标（第一次截图是黑屏，它自己等几秒重截），53 秒；第二轮打开相册后描述界面（Albums 标题栏、内容为空），101 秒。回答里多说了一个画面上没有的“Home”文字。对话里上传图片附件这条路径没单独测。
- 没测：敏感动作确认弹窗、`ask_user`、上传文件后让模型读、中文输入、长对话的上下文长度和费用。蓝牙进程会崩溃弹窗（模拟环境里没有蓝牙）；后来在镜像里去掉了蓝牙应用（见下）。

### 第 6 关（AI 代理接口）：四个动作都单独验证过，封装没做
`screen`（宿主取帧）、`ui`（`uiautomator dump`）、`act`（`input` 或宿主触摸）、`app`（`am`/`pm`）都通过安卓控制台实测可用，耗时见上表。还没有把它们包成一个 JS 接口，也没有接大模型跑完整任务。

### 干净目录验证与页面改版（2026-11-27）
- 新建用户、从 GitHub 全新克隆，按 README 走：`setup-host.sh`（工具链此前已装，验证的是可重复执行）→ `build-kernel.sh` → `build-image.sh`。内核和镜像都产出；`setup.sh` 最后的 Alpine 镜像步骤照旧返回 403，脚本按设计继续。两个补丁确认打上。
- 修了两处脚本问题：补丁打不上时以前会不吭声跳过，现在直接报错（已打过则识别并跳过）；去掉镜像脚本一条无害的报错。
- 镜像里去掉 `system/app/Bluetooth`（没有蓝牙硬件，原先反复崩溃弹窗挡屏幕）。
- 用这套全新产物：Node 下开机，内核时间 176 秒时 `sys.boot_completed=1`，崩溃日志 0 条；网页版（`npm install` + `serve.mjs`）在无头 Chromium 里 201 秒开机，AI 打开设置、截图查看、正确说出第一屏项目（121 秒，含脚本里额外等的 38 秒）。
- 页面重新设计（熄屏开机键、开机进度环、随屏幕取色的环境光、触摸涟漪、AI 步骤时间线、对话/控制台/状态三页），桌面和 375 宽度检查过。
- 没验证：全新机器（没装过工具链）；改版后在用户自己的浏览器里经隧道开机。

### 蓝牙：之前删应用是错的，已改为保留（2026-11-27）
- 之前的判断“没有蓝牙硬件所以崩溃”不对。redroid 自带模拟蓝牙控制器（`bluetooth@1.1-service.sim`），Node 下开机时蓝牙能正常开启、0 崩溃。
- 浏览器里开机时的真实原因：解锁后系统挂载共享存储，媒体存储进程冷启动太慢，约 20 秒后系统判定超时（`Failed to start session`）并拆掉挂载，十几到二十秒后重试成功。蓝牙的文件传输组件 `BluetoothOppFileProvider` 恰好在空档里读 `/storage/emulated/0`，得到 `Connection refused`，整个蓝牙进程连崩两次，弹出“蓝牙屡次停止运行”。
- 修法：保留蓝牙应用，用 `sysconfig` 的 `component-override` 只停用这一个组件。存储挂载超时本身还在（约晚二十秒后自动恢复），其他开机时就读共享存储的应用理论上也可能撞上。代价：没有蓝牙文件传输（没有真实无线电，本来也传不了）。
- 连带修掉：设置里“已连接的设备”页打开即崩（`UsbManager` 为空指针，因为没声明 USB 功能，系统不启动 USB 服务）。加 `android.hardware.usb.host` 声明后能打开。蓝牙入口在这一页。
- 蓝牙是模拟的：能开启、有地址，但连不到任何真实设备。
- 验证：修复后无头 Chromium 里多次开机，蓝牙应用 0 次崩溃，其中几次同样出现了存储挂载超时（偶发，不是每次都有）。用仓库脚本重做的镜像开机正常；让 AI 在设置界面里关、开蓝牙，系统状态按 ON → OFF → ON 变化（`bluetooth_on` 1 → 0 → 1）。`svc bluetooth disable` 在这里返回 0 但不起作用。

### 发布文件实测与截图重拍（2026-11-27）
- 只用从 Release 页面下到空目录的内核和网页包：空缓存 `npm install` 后，无头 Chromium 201 秒开机进安卓 12，命令行有响应；没配密钥时对话框提示没有密钥。镜像不在发布里，用的是同一台云主机上早前用 main 脚本做的那份。只有内核 `.wasm` 跑不起来。
- 页面显示“已开机”后，进度圈要等桌面画出非黑画面才撤掉（最多再等 120 秒），所以两者可能短暂不一致。
- README 主图、设置图改用“显示”页；浏览器图改为 Node 下打开维基百科。联网和装 APK 只在 Node 下验证过，功能列表和图说已写明。
- 已知偶发问题：一次重拍里 AI 打开深色主题后没有停下，撞到 120 步上限；同类任务重跑正常结束。出错那次的完整步骤没记下来，原因未查明。
