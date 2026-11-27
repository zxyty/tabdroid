// 静态文件服务：支持 Range（镜像按需读取）、跨源隔离头。只监听本机，靠 SSH 隧道访问。
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = import.meta.dirname, PORT = +(process.env.PORT ?? 8765);
const agentd = await import('./agentd.mjs');
const TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.img': 'application/octet-stream' };
let bytes = 0, reqs = 0;
http.createServer(async (req, res) => {
  let rate = 0; if (req.url.startsWith('/slow2/')) { req.url = req.url.slice(6); rate = 250000; await new Promise((r) => setTimeout(r, 150)); }
  if (req.url.startsWith('/slow/')) { req.url = req.url.slice(5); await new Promise((r) => setTimeout(r, 600)); }
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') { p = '/index.html'; bytes = 0; reqs = 0; }
  if (p.startsWith('/mock/') || p.startsWith('/llm/')) {
    const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks);
    if (p.startsWith('/mock/')) { // 假模型：按已有的工具结果条数走一段固定剧本，用来测代理链路
      const j = JSON.parse(body.toString('utf8') || '{}'), tools = (j.messages ?? []).filter((m) => m.role === 'tool'), n = tools.length;
      const call = (name, args) => ({ role: 'assistant', content: null, tool_calls: [{ id: 'call_' + n, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
      let msg;
      if (n === 0) msg = call('open_app', { package: 'com.android.settings' });
      else if (n === 1) msg = call('wait', { seconds: 30 });
      else if (n === 2) msg = call('get_ui', {});
      else { let ui = {}; try { ui = JSON.parse(tools.at(-1).content); } catch { /* 截断了 */ } msg = call('finish', { summary: `前台是 ${ui.activity}，读到 ${ui.elements?.length ?? '?'} 个元素：` + (ui.elements ?? []).map((e) => e.text).filter(Boolean).slice(0, 8).join('、') }); }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ index: 0, message: msg, finish_reason: 'tool_calls' }] })); return;
    }
    const base = String(req.headers['x-llm-base'] ?? '').replace(/\/+$/, '');
    if (!/^https:\/\/[\w.-]+(:\d+)?(\/[\w.\/-]*)?$/.test(base) && !/^http:\/\/127\.0\.0\.1:8765\/mock$/.test(base)) { res.writeHead(400).end('接口地址要以 https:// 开头'); return; }
    try { // 只转发，不记录密钥和内容
      const r = await fetch(base + p.slice(4), { method: 'POST', headers: { 'content-type': 'application/json', ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) }, body, signal: AbortSignal.timeout(120000) });
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'application/json' }).end(Buffer.from(await r.arrayBuffer()));
    } catch (e) { res.writeHead(502).end('转发失败：' + String(e.message ?? e).slice(0, 120)); }
    return;
  }
  if (p.startsWith('/agent/')) { try { await agentd.handle(req, res, p, new URL(req.url, 'http://x')); } catch (e) { console.log('agent error', String(e?.message ?? e).slice(0, 200)); if (!res.headersSent) res.writeHead(500).end('agent error'); else res.end(); } return; }
  if (p === '/__stats') { res.end(JSON.stringify({ bytes, reqs })); return; }
  const f = path.join(ROOT, path.normalize(p));
  if (!f.startsWith(ROOT + '/')) { res.writeHead(403).end(); return; }
  let st; try { st = fs.statSync(f); if (!st.isFile()) throw 0; } catch { res.writeHead(404).end('not found'); return; }
  const h = { 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'ETag': `"${st.size}-${Math.round(st.mtimeMs)}"`,
    'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store' };
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? ''); reqs++;
  if (p.endsWith('.img')) { const t = Date.now(); res.on('close', () => console.log(req.method, req.headers.range ?? '-', res.statusCode, res.writableFinished ? 'done' : 'ABORTED', Date.now() - t, 'ms')); }
  if (req.method === 'HEAD') { res.writeHead(200, { ...h, 'Content-Length': st.size }).end(); return; }
  if (m) { const a = +m[1], b = Math.min(m[2] ? +m[2] : st.size - 1, st.size - 1); if (a > b) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end(); return; }
    res.writeHead(206, { ...h, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Content-Length': b - a + 1 }); bytes += b - a + 1;
    if (rate) { const fd = fs.openSync(f, 'r'); let pos = a; const step = () => { if (pos > b || res.destroyed) { fs.closeSync(fd); res.end(); return; } const n = Math.min(25000, b - pos + 1), buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, pos); pos += n; res.write(buf); setTimeout(step, 1000 * n / rate); }; step(); }
    else fs.createReadStream(f, { start: a, end: b }).pipe(res); }
  else { res.writeHead(200, { ...h, 'Content-Length': st.size }); bytes += st.size; fs.createReadStream(f).pipe(res); }
}).listen(PORT, '127.0.0.1', () => console.log('listening 127.0.0.1:' + PORT));
