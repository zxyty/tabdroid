// TBI 测试：带标记的指针做各种宽度的读写、原子操作、memcpy，循环足够多次让 JIT 也编到
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <stdlib.h>
#include <stdatomic.h>
#define TAG(p, t) ((__typeof__(p))((uintptr_t)(p) | ((uintptr_t)(t) << 56)))
int main(void) {
  static uint64_t buf[4096]; long bad = 0;
  volatile uint64_t *t = TAG(&buf[0], 0x02);
  for (int r = 0; r < 300; r++) for (int i = 0; i < 4096; i++) { t[i] = (uint64_t)i * 0x9e3779b97f4a7c15ull + r; if (buf[i] != (uint64_t)i * 0x9e3779b97f4a7c15ull + r) bad++; }
  volatile uint8_t *b = TAG((uint8_t *)buf, 0xb4); volatile uint32_t *w = TAG((uint32_t *)buf, 0xff);
  for (int i = 0; i < 200000; i++) { b[i & 4095] = (uint8_t)i; w[1024 + (i & 1023)] += 3; }
  if (((uint8_t *)buf)[5] != (uint8_t)(196608 + 5)) bad++;
  _Atomic uint64_t *a = TAG((_Atomic uint64_t *)&buf[100], 0x02); buf[100] = 0;
  for (int i = 0; i < 300000; i++) { atomic_fetch_add(a, 1); uint64_t e = atomic_load(a); atomic_compare_exchange_strong(a, &e, e + 1); }
  if (buf[100] != 600000) { bad++; printf("atomic %llu\n", (unsigned long long)buf[100]); }
  double *d = TAG((double *)&buf[200], 0x7f); float fsum = 0; for (int i = 0; i < 100000; i++) { d[i & 63] = i * 0.5; fsum += (float)d[i & 63]; }
  if (((double *)&buf[200])[63] != 99967 * 0.5) bad++;
  // 两个 16 字节一起存取（编译器会用 LDP/STP 和 SIMD）
  struct P { uint64_t x, y; __uint128_t z; } *p = TAG((struct P *)&buf[400], 0x02);
  for (int i = 0; i < 100000; i++) { struct P v = { i, ~(uint64_t)i, i }; p[i & 7] = v; struct P q = p[i & 7]; if (q.x != (uint64_t)i || q.y != ~(uint64_t)i) bad++; }
  printf("TBI-TEST %s bad=%ld\n", bad ? "FAIL" : "PASS", bad);
  return bad != 0;
}
