# tabdroid

**Real Android 12 booting inside a browser tab, with an AI agent that operates it.** Experimental.

Android's user space (from [redroid](https://github.com/remote-android/redroid-doc)) runs on a real Linux kernel compiled to WebAssembly ([unkernel](https://github.com/pithings/unkernel)), whose built-in CPU emulator runs the unmodified ARM64 binaries. No remote emulator, no streaming: the phone runs where the page is open. A LangChain agent (any OpenAI-compatible API) reads the screen, taps, types and manages files through a small tool set.

中文说明见 [README.zh-CN.md](README.zh-CN.md)。

> **This is a research prototype, not a usable emulator.** Boot takes minutes, a tap takes seconds, rendering is software-only. Everything below says what was measured and what was not.

## What works (measured)

| | Result |
|---|---|
| Boot to launcher under Node | `sys.boot_completed=1` in about 2 minutes |
| Boot to launcher in a browser tab | 201 s in headless Chromium 159 (disk served locally) |
| Apps | Settings, Gallery, the WebView browser; a third-party APK (F-Droid client) installs in 1.6 s and reaches its main screen after 2 to 3 minutes |
| Input | `input tap` 3.0 s, key 0.25 s; host touch and mouse clicks reach Android |
| Reading the UI | `uiautomator dump` 3.3 s |
| Network (Node) | default network up, a web page loads in the browser app |
| Snapshot / multi-instance (Node) | 1.3 GB snapshot, two instances restored together are usable after 19 to 24 s |
| AI agent | deepseek-chat through LangChain: opened Settings, dismissed a crash dialog, scrolled and listed all 14 entries; wrote and read back a file; answered a follow-up from memory; described live screenshots (wallpaper, icons, the Gallery screen) |
| ART speed vs. native x86-64 | hot loops 1.7 to 4.6x slower; call- and allocation-heavy code 18 to 22x; cold start about 14x |

Full numbers, the list of obstacles and everything **not** verified: [docs/RESULTS.zh-CN.md](docs/RESULTS.zh-CN.md) (Chinese).

## What it took

- **CPU emulator**: Android 12's allocator tags heap pointers and relies on ARM's top-byte-ignore, which unkernel's emulator does not implement, so every Android binary segfaults at start. `patches/kwemu-tbi.patch` (28 lines) adds it for data accesses.
- **Kernel**: Binder, BPF, netfilter, cgroup and other options (`patches/linux-android.patch`), plus three small changes: `mmap_rnd_compat_bits` for Android's init, a park point for the `psimon` thread so snapshots complete, and a touchscreen mode for the virtual pointer (`kwinput.touch=1`).
- **Image**: device permissions, a pre-configured `eth0`, and `ro.hw_timeout_multiplier=30` so Android's watchdog does not kill the slow system (`image/`).

## Layout

```
patches/   emulator and kernel patches (GPL-2.0-or-later)
image/     build the Android disk image from the redroid image
scripts/   host setup, kernel build, boot and restore under Node
web/       the page, the static server and the agent service
tests/     Binder / TBI test programs and the ART benchmark
docs/      results
```

## Quick start

Tested on Ubuntu 24.04 x86-64, 8 cores, 16 GB RAM, 40 GB disk. **The scripts were assembled from a working session and have not yet been run end to end on a clean machine**; expect to fix small things.

```sh
sudo scripts/setup-host.sh        # toolchain: clang 22, Zig 0.16, Node 24, build tools
scripts/build-kernel.sh           # unkernel at the pinned commit + patches -> out/kernel.wasm (about 30 min)
sudo image/build-image.sh         # pulls redroid 12 arm64 (606 MB) -> out/android.img
scripts/boot.sh 300               # boot under Node for 300 s, log in out/boot.log
```

Web page (Chrome or Edge 137+):

```sh
cd web && npm install
ln -s ../out/kernel.wasm kernel.wasm && ln -s ../out/android.img android.img
node serve.mjs                    # http://127.0.0.1:8765/
```

The server listens on localhost only. Open it on the same machine or through `ssh -L 8765:127.0.0.1:8765 host`. Booting reads about 850 MB of the image over HTTP, so a slow link makes it very slow.

AI agent: put an API key in `~/.deepseek.key` on the machine that runs `serve.mjs` (or set `LLM_BASE` and `LLM_MODEL` for another OpenAI-compatible service), boot the phone, then chat in the page. The key never reaches the browser. Screen text is treated as data, and taps or text that look like paying, sending, deleting or signing in ask for confirmation first. Screenshots and image attachments go to the same model by default (deepseek-chat accepts images; tested: it described the launcher wallpaper and icons, and the Gallery screen, from live screenshots). `~/.vision.json` (`baseURL`, `model`, `keyFile`) selects another vision model; `VISION=0` turns it off.

## Known limits

Single emulated CPU; software rendering; no Google services; no 32-bit apps; text input is ASCII only; networking inside the browser (needs a Wisp proxy) and snapshots inside the browser are untested; the Bluetooth process crashes and shows a dialog; long-running stability is untested beyond about 10 minutes.

## License

`patches/` is GPL-2.0-or-later (it modifies the Linux kernel and unkernel). Everything else is MIT. The Android image is not distributed here; build it from redroid's image, whose components keep their own licenses.

## Credits

[unkernel](https://github.com/pithings/unkernel) by Pooya Parsa, [redroid](https://github.com/remote-android/redroid-doc), [LangChain](https://github.com/langchain-ai/langchainjs).
