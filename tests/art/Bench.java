import java.util.*;

/** ART 基准：几类应用常见的活，每类跑多轮（前几轮含预热和 JIT 编译）。每行：R 名称 轮次 毫秒 校验值 */
public class Bench {
  interface Shape { int area(int k); }
  static final class Sq implements Shape { public int area(int k) { return k * k; } }
  static final class Tri implements Shape { public int area(int k) { return (k * (k + 1)) >>> 1; } }
  static final class Rect implements Shape { public int area(int k) { return k * 3; } }

  static long ints() {
    int h = 0x811c9dc5;
    for (int i = 0; i < 4_000_000; i++) { h ^= i; h *= 16777619; h = Integer.rotateLeft(h, 5) + (i >>> 3); }
    return h;
  }
  static long arrays() {
    int[] a = new int[1 << 16]; long s = 0;
    for (int r = 0; r < 20; r++) { for (int i = 0; i < a.length; i++) a[i] = (i * 31 + r) ^ a[(i * 7) & 0xffff]; for (int v : a) s += v; }
    return s;
  }
  static long calls() {
    Shape[] sh = { new Sq(), new Tri(), new Rect() }; long s = 0;
    for (int i = 0; i < 2_000_000; i++) s += sh[i % 3].area(i & 1023);
    return s;
  }
  static long objects() {
    HashMap<String, Integer> m = new HashMap<>(); long s = 0;
    for (int i = 0; i < 40_000; i++) { String k = "key" + (i % 5000); Integer old = m.get(k); m.put(k, old == null ? 1 : old + 1); }
    ArrayList<String> keys = new ArrayList<>(m.keySet()); Collections.sort(keys);
    StringBuilder sb = new StringBuilder(); for (String k : keys) sb.append(k).append('=').append(m.get(k)).append(';');
    s = sb.toString().hashCode(); return s;
  }
  static long floats() {
    double x = 0.5, y = 0.25; float f = 1f;
    for (int i = 0; i < 1_000_000; i++) { x = x * 0.999999 + Math.sqrt(y + i % 17) * 1e-3; y = y * 0.5 + x * 0.1; f = f * 0.9999f + 0.01f; }
    return Double.doubleToLongBits(x + y + f);
  }

  public static void main(String[] args) {
    int rounds = args.length > 0 ? Integer.parseInt(args[0]) : 5;
    String[] names = { "ints", "arrays", "calls", "objects", "floats" };
    long start = System.nanoTime();
    for (String n : names) {
      for (int r = 1; r <= rounds; r++) {
        long t0 = System.nanoTime(); long v;
        switch (n) { case "ints": v = ints(); break; case "arrays": v = arrays(); break; case "calls": v = calls(); break; case "objects": v = objects(); break; default: v = floats(); }
        System.out.println("R " + n + " " + r + " " + String.format(Locale.US, "%.1f", (System.nanoTime() - t0) / 1e6) + " " + v);
        System.out.flush();
      }
    }
    System.out.println("TOTAL " + (System.nanoTime() - start) / 1_000_000 + " ms");
  }
}
