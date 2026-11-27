Patches against unkernel fd204d3130309c45ce51795c753c3b8ec1eaddfd (Linux base 7595a62d45ee1a2297eafa5f2ef5d0a45142d84d).

- kwemu-tbi.patch: apply in the unkernel checkout (`git apply`). Top-byte-ignore for data accesses.
- linux-android.patch: apply in `vendor/src/linux-wasm-kernel` after unkernel's own patch series (`git apply`). It already contains the config lines of android.config, appended to `arch/wasm/configs/kw_defconfig`.
- android.config: the kernel options on their own, for reference.

License: GPL-2.0-or-later (see COPYING in the Linux kernel and LICENSE in unkernel).
