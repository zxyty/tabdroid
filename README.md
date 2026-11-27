# Tabdroid

**A real Android phone in a browser tab, with an AI agent that can use it.**

Open a page, press *Boot*, and Android 12 starts inside that tab: no emulator to install, no remote device being streamed. Tap it with your mouse or finger, or tell the built-in AI assistant what to do and watch it work the phone.

中文说明：[README.zh-CN.md](README.zh-CN.md)

<p align="center"><img src="docs/images/page.png" alt="Tabdroid: Android 12 running in the tab on the left; on the right the AI assistant has scrolled the Display settings, turned on Dark theme and checked the screen" width="860"></p>

> **Status: experimental.** It boots, runs real apps and can be driven by an AI model, but it is slow: minutes to boot, seconds per tap. See [Performance and limits](#performance-and-limits).

## Features

**A real Android 12 system**
- Unmodified ARM64 Android (launcher, Settings, system services), not a look-alike.
- Install and run APKs (tested under Node.js).
- Touch, mouse and hardware keys (Back, Home, Recents).
- Network access under Node.js. Networking inside the browser tab is not connected yet.
- An Android shell console next to the screen.

**Runs where the page is open**
- The phone executes in the tab, on WebAssembly. The server only hands out files.
- Also runs headless under Node.js for automation and testing.
- Whole-machine snapshots: boot once, then restore a ready phone in seconds, or several at once.

**An AI agent that operates the phone**
- Chat with it in the page; it remembers the conversation.
- It reads the screen (text and layout, or a screenshot for images and icons), taps, swipes, types, presses keys, opens apps, and reads and writes files on the phone.
- Upload a file or an image in the chat and it lands on the phone.
- Works with any OpenAI-compatible API. Built on LangChain, so adding a tool is a few lines.
- Safety built in: text on the screen is treated as data, never as instructions, and anything that looks like paying, sending, deleting or signing in asks you first. The API key stays on the server.

<table>
<tr>
<td align="center"><img src="docs/images/home.png" width="170"><br>Launcher</td>
<td align="center"><img src="docs/images/settings.png" width="170"><br>Settings</td>
<td align="center"><img src="docs/images/browser.png" width="170"><br>Wikipedia, under Node.js</td>
<td align="center"><img src="docs/images/fdroid.png" width="170"><br>F-Droid, under Node.js</td>
</tr>
</table>

## Try it

You need a Linux machine to build and serve (Ubuntu 24.04 x86-64, 8 cores, 16 GB RAM, 40 GB disk) and Chrome or Edge 137+ to open the page.

```sh
git clone https://github.com/zxyty/tabdroid.git && cd tabdroid
sudo scripts/setup-host.sh        # toolchain: clang 22, Zig 0.16, Node 24, build tools
scripts/build-kernel.sh           # builds out/kernel.wasm (about 30 minutes)
sudo image/build-image.sh         # builds out/android.img from the redroid 12 image (606 MB download)

cd web && npm install
ln -s ../out/kernel.wasm kernel.wasm && ln -s ../out/android.img android.img
node serve.mjs                    # http://127.0.0.1:8765/
```

Open the page and press **Boot**. The server listens on localhost only; from another machine use `ssh -L 8765:127.0.0.1:8765 your-server`. Booting reads about 850 MB of the image, so use a fast link.

### Use the AI assistant

On the machine that runs `serve.mjs`:

```sh
echo "your-api-key" > ~/.deepseek.key && chmod 600 ~/.deepseek.key
```

DeepSeek is the default. For another OpenAI-compatible service set `LLM_BASE` and `LLM_MODEL` before starting the server. Then, once the phone has booted, type in the chat:

- *Open Settings and tell me what is on the first page.*
- *Write a file note.txt with today's plan, then read it back.*
- *Look at the screen and describe the wallpaper.*

Screenshots go to the chat model by default (deepseek-chat accepts images). `~/.vision.json` (`baseURL`, `model`, `keyFile`) selects a different vision model.

### Without a browser

```sh
scripts/boot.sh 300                       # boot under Node for 300 s; log in out/boot.log
NET=1 scripts/boot.sh 600 '{300}getprop sys.boot_completed\n'
```

`--input` scripts can type into the Android console, save frames (`{fb=file.ppm}`), send touches and take snapshots (`{suspend=file}`); `scripts/restore.sh` resumes one.

## How it works

```
browser tab
 ├─ unkernel: the Linux kernel compiled to WebAssembly, with a built-in ARM64 CPU emulator
 │    └─ Android 12 user space (from redroid), started by Android's own init
 └─ page: screen, touch, console, chat
        ⇅ tool calls
server: static files + LangChain agent  →  your LLM
```

Android normally cannot run on [unkernel](https://github.com/pithings/unkernel). This project adds what was missing:

- **CPU emulator** (`patches/kwemu-tbi.patch`): Android 12 tags heap pointers and relies on ARM's top-byte-ignore; without it every Android program crashes at start.
- **Kernel** (`patches/linux-android.patch`): Binder, BPF, netfilter and cgroup options, a sysctl Android's init requires, a park point so snapshots complete, and a touchscreen mode for the virtual pointer.
- **Image** (`image/`): device permissions, a pre-configured network interface, and longer watchdog timeouts for the slow CPU.

## Performance and limits

Measured on an 8-core cloud VM; details and everything not yet verified are in [docs/RESULTS.zh-CN.md](docs/RESULTS.zh-CN.md) (Chinese).

| | |
|---|---|
| Boot to launcher | about 2 min under Node, 201 s in headless Chromium |
| Tap / key / read the screen | 3.0 s / 0.25 s / 3.3 s |
| Install an APK (13 MB) | 1.6 s; first launch reaches its main screen in 2 to 3 min |
| Snapshot | 1.3 GB; two phones restored together are usable in 19 to 24 s |
| App code vs. native | hot loops 1.7 to 4.6x slower, call-heavy code about 20x |

Not there yet: one emulated CPU, software rendering, no Google services, no 32-bit apps, ASCII-only text input, networking and snapshots inside the browser (they work under Node), stability beyond about 10 minutes. The build scripts were checked from a fresh clone on the development VM (kernel build, image build, boot under Node and in headless Chromium), with the toolchain already installed; they have not been run on a brand-new machine yet.

Bluetooth is simulated (redroid's virtual controller): it turns on and off, but cannot reach real devices, and Bluetooth file transfer is disabled.

## Repository

```
patches/   emulator and kernel patches          scripts/  host setup, kernel build, boot, restore
image/     Android image builder                web/      page, static server, agent service
tests/     Binder / TBI tests, ART benchmark    docs/     results and images
```

## License

MIT, except `patches/` (GPL-2.0-or-later, because it modifies the Linux kernel and unkernel). The Android image is not distributed here; you build it from redroid's image, whose components keep their own licenses.

## Credits

[unkernel](https://github.com/pithings/unkernel) by Pooya Parsa · [redroid](https://github.com/remote-android/redroid-doc) · [LangChain](https://github.com/langchain-ai/langchainjs)
