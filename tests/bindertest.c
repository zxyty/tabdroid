// 两个进程经 Binder 往返发消息：一个当上下文管理者回话，另一个发请求并逐字节核对回话。
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <fcntl.h>
#include <unistd.h>
#include <time.h>
#include <signal.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/wait.h>
#include <linux/android/binder.h>

#define DEV "/dev/binderfs/binder"
#define MAPSZ (1024 * 1024)
#define MAXPAY (200 * 1024)
#define DIE(m) do { perror(m); exit(1); } while (0)

static int open_binder(void) {
  int fd = open(DEV, O_RDWR | O_CLOEXEC);
  if (fd < 0) DIE("open " DEV);
  struct binder_version v;
  if (ioctl(fd, BINDER_VERSION, &v) < 0) DIE("BINDER_VERSION");
  if (v.protocol_version != BINDER_CURRENT_PROTOCOL_VERSION) { printf("protocol %d != %d\n", v.protocol_version, BINDER_CURRENT_PROTOCOL_VERSION); exit(1); }
  if (mmap(NULL, MAPSZ, PROT_READ, MAP_PRIVATE, fd, 0) == MAP_FAILED) DIE("mmap");
  return fd;
}

static void bwr(int fd, void *w, size_t wn, void *r, size_t rn, size_t *got) {
  struct binder_write_read b = {0};
  b.write_buffer = (uintptr_t)w; b.write_size = wn; b.read_buffer = (uintptr_t)r; b.read_size = rn;
  if (ioctl(fd, BINDER_WRITE_READ, &b) < 0) DIE("BINDER_WRITE_READ");
  if (got) *got = b.read_consumed;
}

struct __attribute__((packed)) txn { uint32_t cmd; struct binder_transaction_data tr; };
struct __attribute__((packed)) freebuf { uint32_t cmd; binder_uintptr_t ptr; };

static void fill(struct txn *t, uint32_t cmd, uint32_t code, const void *data, size_t n) {
  memset(t, 0, sizeof *t);
  t->cmd = cmd; t->tr.target.handle = 0; t->tr.code = code;
  t->tr.data_size = n; t->tr.data.ptr.buffer = (uintptr_t)data;
}

// 读到指定的 BR_ 为止，把事务内容带回来
static void wait_for(int fd, uint32_t want, struct binder_transaction_data *out) {
  static uint8_t rd[512]; static size_t len = 0, pos = 0;
  for (;;) {
    if (pos >= len) { bwr(fd, NULL, 0, rd, sizeof rd, &len); pos = 0; }
    while (pos < len) {
      uint32_t cmd; memcpy(&cmd, rd + pos, 4); pos += 4;
      const uint8_t *p = rd + pos; pos += _IOC_SIZE(cmd);
      if (cmd == BR_DEAD_REPLY || cmd == BR_FAILED_REPLY || cmd == BR_ERROR) { printf("binder error reply 0x%x\n", cmd); exit(1); }
      if (cmd == want) { if (out) memcpy(out, p, sizeof *out); return; }
    }
  }
}

static uint8_t pat(unsigned seed, size_t i) { return (uint8_t)(seed * 31 + i * 7 + 3); }

static void server(int ready) {
  int fd = open_binder();
  int zero = 0;
  if (ioctl(fd, BINDER_SET_CONTEXT_MGR, &zero) < 0) DIE("SET_CONTEXT_MGR");
  uint32_t enter = BC_ENTER_LOOPER; bwr(fd, &enter, 4, NULL, 0, NULL);
  if (write(ready, "x", 1) != 1) DIE("pipe");
  static uint8_t reply[MAXPAY];
  for (;;) {
    struct binder_transaction_data tr; wait_for(fd, BR_TRANSACTION, &tr);
    const uint8_t *in = (const uint8_t *)(uintptr_t)tr.data.ptr.buffer;
    size_t n = tr.data_size; unsigned code = tr.code;
    for (size_t i = 0; i < n; i++) reply[i] = in[i] ^ 0x5a;
    struct __attribute__((packed)) { struct freebuf f; struct txn t; } w;
    w.f.cmd = BC_FREE_BUFFER; w.f.ptr = tr.data.ptr.buffer;
    fill(&w.t, BC_REPLY, 0, reply, n);
    bwr(fd, &w, sizeof w, NULL, 0, NULL);
    if (code == 2) { wait_for(fd, BR_TRANSACTION_COMPLETE, NULL); exit(0); }
  }
}

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }

static void run(int fd, size_t n, int rounds) {
  static uint8_t out[MAXPAY];
  double t0 = now(); long bad = 0;
  for (int r = 0; r < rounds; r++) {
    for (size_t i = 0; i < n; i += (n > 4096 ? 509 : 1)) out[i] = pat(r, i);
    struct txn t; fill(&t, BC_TRANSACTION, 1, out, n);
    bwr(fd, &t, sizeof t, NULL, 0, NULL);
    struct binder_transaction_data tr; wait_for(fd, BR_REPLY, &tr);
    const uint8_t *in = (const uint8_t *)(uintptr_t)tr.data.ptr.buffer;
    if (tr.data_size != n) bad++;
    else for (size_t i = 0; i < n; i++) if (in[i] != (uint8_t)(out[i] ^ 0x5a)) { bad++; break; }
    struct freebuf f = { BC_FREE_BUFFER, tr.data.ptr.buffer }; bwr(fd, &f, sizeof f, NULL, 0, NULL);
  }
  double dt = now() - t0;
  printf("payload %6zu B x %5d: bad=%ld, %.1f us per round trip\n", n, rounds, bad, dt / rounds * 1e6);
  if (bad) exit(1);
}

int main(void) {
  int p[2]; if (pipe(p)) DIE("pipe");
  fflush(stdout);
  pid_t pid = fork(); if (pid < 0) DIE("fork");
  if (!pid) server(p[1]);
  close(p[1]);
  char c; if (read(p[0], &c, 1) != 1) { printf("server did not start\n"); return 1; }
  alarm(60);
  int fd = open_binder();
  printf("protocol ok, mmap ok\n");
  run(fd, 16, 5000);
  run(fd, 4096, 2000);
  run(fd, 200 * 1024, 100);
  struct txn t; uint32_t z = 0; fill(&t, BC_TRANSACTION, 2, &z, 4); bwr(fd, &t, sizeof t, NULL, 0, NULL);
  wait_for(fd, BR_REPLY, NULL);
  int st = 0; waitpid(pid, &st, 0);
  printf("server exit %d\nBINDER-TEST PASS\n", WIFEXITED(st) ? WEXITSTATUS(st) : -1);
  return 0;
}
