// 无头 Chromium 里开页面、开机；内核不再前进时暂停 Worker 取调用栈。用法：node dbg.mjs '查询串' 最长秒数 [静止几秒算卡死]
import { spawn } from 'node:child_process';
const qs = process.argv[2] ?? 'loglevel=7&img=/slow2/android.img', maxSec = +(process.argv[3] ?? 240), stallSec = +(process.argv[4] ?? 25);
const BIN = process.env.CHROME ?? 'chrome-headless-shell'; // e.g. from: npx playwright-core install chromium-headless-shell
const ch = spawn(BIN, ['--remote-debugging-port=9333', '--no-sandbox', '--user-data-dir=/tmp/dbgprof' + Date.now(), '--window-size=1280,820', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = async (p) => (await fetch('http://127.0.0.1:9333' + p)).json();
for (let i = 0; i < 50; i++) { try { await J('/json/version'); break; } catch { await sleep(200); } }
function cdp(url) {
  const ws = new WebSocket(url); let id = 0; const pend = new Map(), evs = [];
  const ready = new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { pend.get(d.id)?.(d); pend.delete(d.id); } else evs.push(d); };
  return { ready, evs, send: (method, params = {}, sessionId) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })); }), close: () => ws.close() };
}
const page = (await J('/json/list')).find((t) => t.type === 'page');
const P = cdp(page.webSocketDebuggerUrl); await P.ready;
await P.send('Runtime.enable'); await P.send('Page.enable');
await P.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
const workers = new Set();
setInterval(() => { for (const e of P.evs) if (e.method === 'Target.attachedToTarget' && !workers.has(e.params.sessionId)) { workers.add(e.params.sessionId); console.log('attached', e.params.targetInfo.type); P.send('Debugger.enable', {}, e.params.sessionId); P.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, e.params.sessionId); } }, 200);
await P.send('Page.navigate', { url: 'http://127.0.0.1:8765/?' + qs }); await sleep(1500);
const ev = async (expression) => (await P.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
console.log('click:', await ev("document.getElementById('go').click(); navigator.userAgent.match(/Chrome\\/[0-9]+/)[0] + ' coi=' + crossOriginIsolated"));
let last = '', lastT = Date.now(), t0 = Date.now(), stalled = false;
while (Date.now() - t0 < maxSec * 1000) {
  await sleep(2000);
  const s = await ev("window.vm ? JSON.stringify([vm.stats().switches, vm.stats().block.reads, document.getElementById('sState').innerText, document.getElementById('sFb').innerText]) : 'novm:' + document.getElementById('sState').innerText");
  if (s !== last) { last = s; lastT = Date.now(); if ((Date.now() - t0) % 20000 < 2100) console.log(Math.round((Date.now() - t0) / 1000) + 's', s); }
  if (/安卓已开机/.test(s ?? '')) { console.log('BOOTED', s); await sleep(1000 * +(process.env.WAIT ?? 0)); if (process.env.AFTER) { const t1 = Date.now(); console.log('after:', await ev(process.env.AFTER), '(' + Math.round((Date.now() - t1) / 1000) + 's)'); } if (process.env.TAP) { const [x, y] = process.env.TAP.split(',').map(Number); for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) { await P.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, pointerType: 'mouse' }); await sleep(120); } console.log('tapped', x, y, await ev('JSON.stringify(vm.stats().evdev)')); await sleep(1000 * +(process.env.WAIT2 ?? 60)); } break; }
  if (s?.startsWith('[') && Date.now() - lastT > stallSec * 1000) { stalled = true; console.log('STALLED at', Math.round((Date.now() - t0) / 1000) + 's', s); break; }
}
console.log('log tail:\n' + await ev("document.getElementById('log').textContent.split('\\n').filter(l=>!/echo BOOTED|Parsing file|DM_DEV|ReadDefaultFstab|import list|Unable to read/.test(l)).slice(-4).map(l=>l.slice(0,160)).join('\\n')"));
if (stalled || process.env.STACK) {
  for (const sid of workers) {
    console.log('== worker session', sid.slice(0, 8));
    for (let n = 0; n < 5; n++) {
      const before = P.evs.length; P.send('Debugger.pause', {}, sid); await sleep(2000);
      const p = P.evs.slice(before).find((e) => e.method === 'Debugger.paused' && e.sessionId === sid);
      if (!p) { console.log('  (没停下来)'); continue; }
      console.log('  -- sample', n); for (const f of p.params.callFrames.slice(0, 30)) console.log('   ', (f.functionName || '(anon)').slice(0, 90), '@', (f.url || '').split('/').pop().slice(0, 24) + ':' + f.location.lineNumber + ':' + f.location.columnNumber);
      await P.send('Debugger.resume', {}, sid); await sleep(800);
    }
  }
}
if (process.env.SHOT) { const r = await P.send('Page.captureScreenshot', { format: 'png' }); (await import('node:fs')).writeFileSync(process.env.SHOT, Buffer.from(r.result.data, 'base64')); console.log('shot', process.env.SHOT); }
P.close(); ch.kill(); process.exit(0);
