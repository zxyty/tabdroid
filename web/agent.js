// 页面这一侧：① 设备执行器——服务端代理（LangChain）派来的工具调用，在这里通过安卓控制台执行；② 对话界面。
// 屏幕上的文字只当数据；付款、发送、删除、登录这类动作在这里再拦一次，弹确认框。密钥在服务器文件里，页面不接触。
const $ = (id) => document.getElementById(id);
const dec = new TextDecoder();
let buf = '', seq = 0, chain = Promise.resolve(), envReady = false, hooked = false;
const sid = (() => { try { let s = sessionStorage.getItem('phonelab.sid'); if (!s) sessionStorage.setItem('phonelab.sid', (s = 's' + crypto.randomUUID().replace(/-/g, '').slice(0, 20))); return s; } catch { return 's' + Math.random().toString(36).slice(2, 14) + Date.now().toString(36); } })();

function hook() { if (hooked || !window.vm) return; hooked = true; window.vm.onOutput((b) => { buf = (buf + dec.decode(b, { stream: true })).slice(-600000); }); }
/** 在安卓控制台执行一条命令，返回输出（串行；标记在命令里拆开写，回显不会误中）。 */
export function sh(cmd, timeoutMs = 60000) {
  const run = async () => {
    if (!window.vm) throw new Error('手机还没开机');
    hook(); const id = ++seq, B = `__KB${id}__`, E = `__KE${id}__`; const start = buf.length;
    window.vm.write(`echo __K""B${id}__; ${cmd}; echo __K""E${id}__\n`);
    const t0 = performance.now();
    for (;;) {
      const s = buf.slice(Math.max(0, start - 50)); const a = s.indexOf(B), e = s.indexOf(E);
      if (a >= 0 && e > a) return s.slice(a + B.length, e).replace(/\r/g, '').trim();
      if (performance.now() - t0 > timeoutMs) throw new Error('命令超时：' + cmd.slice(0, 60));
      await new Promise((r) => setTimeout(r, 150));
    }
  };
  const p = chain.then(run, run); chain = p.catch(() => {}); return p;
}
async function ensureEnv() { if (envReady) return; await sh('eval $(su 0 cat /data/system/environ/classpath | sed "s/^export \\([A-Z0-9_]*\\) /export \\1=/")', 30000); envReady = true; }
const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const SENSITIVE = /付款|支付|购买|下单|转账|发送|删除|卸载|登录|登入|注册|pay|purchase|buy|send|delete|uninstall|sign ?in|log ?in|password|密码/i;
let lastUi = [];
const confirmIfSensitive = async (what) => !SENSITIVE.test(what) || window.confirm('AI 代理要执行一个敏感动作：\n\n' + what + '\n\n允许吗？');
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const safeName = (n) => String(n).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_').slice(0, 80) || 'file';

/** 把字节写进手机 /sdcard/Download/<name>（经控制台分块 base64；适合几百 KB 以内的文件）。 */
export async function putFile(name, bytes) {
  if (bytes.length > 400000) throw new Error('文件太大（上限约 400KB）');
  const dst = '/sdcard/Download/' + safeName(name), tmp = '/data/local/tmp/up.b64', data = b64(bytes);
  await sh(`mkdir -p /sdcard/Download; rm -f ${tmp}`);
  for (let i = 0; i < data.length; i += 3000) await sh(`echo ${data.slice(i, i + 3000)} >> ${tmp}`, 30000);
  const out = await sh(`base64 -d ${tmp} > '${dst}'; rm -f ${tmp}; ls -l '${dst}'`, 60000);
  return { ok: out.includes(safeName(name)), path: dst, bytes: bytes.length, ls: out.slice(0, 160) };
}

async function getUi() {
  await ensureEnv();
  const top = await sh('dumpsys activity activities | grep -m1 mResumedActivity', 30000).catch(() => '');
  const activity = (/u0 (\S+)/.exec(top) || [])[1] || top.slice(0, 80);
  let xml = '', why = ''; // 界面还在动（动画、加载）时 dump 会失败，隔几秒重试
  for (let n = 0; n < 4 && !xml.includes('<node'); n++) {
    if (n) await new Promise((r) => setTimeout(r, 6000));
    xml = await sh('rm -f /data/local/tmp/u.xml; uiautomator dump /data/local/tmp/u.xml 2>&1 | tail -n 1; cat /data/local/tmp/u.xml 2>/dev/null', 120000);
    why = xml.split('\n')[0].slice(0, 160);
  }
  if (!xml.includes('<node')) return { ok: false, error: '读不到界面（可能还在加载）：' + why, activity };
  const els = [];
  for (const m of xml.matchAll(/<node\b([^>]*?)\/?>/g)) {
    const a = {}; for (const k of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) a[k[1]] = unesc(k[2]);
    const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(a.bounds || ''); if (!b) continue;
    const text = a.text || '', desc = a['content-desc'] || '', clickable = a.clickable === 'true';
    if (!text && !desc && !clickable) continue;
    const [x1, y1, x2, y2] = b.slice(1).map(Number); if (x2 <= x1 || y2 <= y1) continue;
    els.push({ text: text.slice(0, 80), desc: desc.slice(0, 60), id: (a['resource-id'] || '').split('/').pop(), clickable, editable: (a.class || '').endsWith('EditText'), x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) });
    if (els.length >= 70) break;
  }
  lastUi = els; return { activity, screen: [540, 960], elements: els };
}

const EXEC = {
  get_ui: () => getUi(),
  tap: async ({ x, y }) => {
    const near = lastUi.filter((e) => Math.abs(e.x - x) < 40 && Math.abs(e.y - y) < 40).map((e) => e.text || e.desc).join(' ');
    if (!(await confirmIfSensitive('点击“' + (near || `${x},${y}`) + '”'))) return { ok: false, error: '用户拒绝了这个动作' };
    await sh(`input tap ${x | 0} ${y | 0}`); return { ok: true };
  },
  swipe: async ({ x1, y1, x2, y2 }) => { await sh(`input swipe ${x1 | 0} ${y1 | 0} ${x2 | 0} ${y2 | 0} 400`); return { ok: true }; },
  type_text: async ({ text }) => {
    if (!/^[\x20-\x7e]{1,200}$/.test(text)) return { ok: false, error: '只支持可见 ASCII 字符' };
    if (!(await confirmIfSensitive('输入文字：' + text))) return { ok: false, error: '用户拒绝了这个动作' };
    await sh(`input text '${text.replace(/'/g, '').replace(/ /g, '%s')}'`); return { ok: true };
  },
  press_key: async ({ key }) => { const c = { home: 3, back: 4, enter: 66, recents: 187 }[key]; if (!c) return { ok: false, error: '不认识的键' }; await sh(`input keyevent ${c}`); return { ok: true }; },
  list_apps: async () => ({ packages: (await sh('pm list packages | sed "s/package://" | grep -v -E "overlay|\\.cts|auto_generated"')).split('\n').slice(0, 120) }),
  open_app: async ({ package: pkg }) => {
    if (!/^[\w.]+$/.test(pkg)) return { ok: false, error: '包名不合法' }; await ensureEnv();
    const o = await sh(`monkey -p ${pkg} -c android.intent.category.LAUNCHER 1 2>&1 | tail -n 2`, 60000); return { ok: /injected: 1/.test(o), output: o.slice(0, 200) };
  },
  write_file: async ({ name, content }) => putFile(name, new TextEncoder().encode(String(content))),
  read_file: async ({ path }) => { if (!/^\/[\w.\/\-\u4e00-\u9fa5 ]+$/.test(path)) return { ok: false, error: '路径不合法' }; return { path, content: (await sh(`head -c 8000 '${path}' 2>&1`, 60000)).slice(0, 8200) }; },
  list_files: async ({ dir }) => { const d = dir || '/sdcard/Download'; if (!/^\/[\w.\/\-]+$/.test(d)) return { ok: false, error: '目录不合法' }; return { dir: d, files: (await sh(`ls -l '${d}' 2>&1 | tail -n 40`, 60000)).split('\n') }; },
  ask_user: async ({ question }) => ({ answer: window.prompt('AI 代理问你：\n\n' + question) ?? '（用户没有回答）' }),
  screenshot: async () => { const c = $('scr'); const dataUrl = c.toDataURL('image/jpeg', 0.8); addMsg('shotm', '<img class="shot" src="' + dataUrl + '" alt="屏幕截图">', true); return { dataUrl }; },
};

// ── 设备桥：长轮询领活 ──
async function bridge() {
  for (;;) {
    try {
      const r = await fetch('./agent/poll?sid=' + sid, { cache: 'no-store' });
      if (r.status === 200) {
        const job = await r.json(); let result;
        try { result = EXEC[job.name] ? await EXEC[job.name](job.args || {}) : { ok: false, error: '没有这个工具' }; } catch (e) { result = { ok: false, error: String(e.message || e) }; }
        await fetch('./agent/result?sid=' + sid, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: job.id, result }) });
      } else if (r.status !== 204) await new Promise((res) => setTimeout(res, 3000));
    } catch { await new Promise((res) => setTimeout(res, 3000)); }
  }
}

// ── 对话界面 ──
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const md = (s) => esc(s).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
function addMsg(kind, html, raw = false) {
  $('empty')?.remove(); const chat = $('chat'); let d;
  if (kind === 'tool' || kind === 'tool note') { // 执行步骤归到一条时间线里
    let t = chat.lastElementChild; if (!t || !t.classList.contains('trace')) { t = document.createElement('div'); t.className = 'trace'; chat.appendChild(t); }
    d = document.createElement('div'); if (kind === 'tool note') d.className = 'note';
    d.innerHTML = raw ? html : kind === 'tool' ? esc(html).replace(/^([\w]+)\(/, '<b>$1</b>(') : esc(html); t.appendChild(d);
  } else {
    d = document.createElement('div'); d.className = 'm ' + kind; d.innerHTML = raw ? html : kind === 'ai' ? md(html) : esc(html).replace(/\n/g, '<br>'); chat.appendChild(d);
  }
  chat.scrollTop = chat.scrollHeight; return d;
}
let busy = false, pendingFiles = [], pendingImage = null;
export async function send(text) {
  if (busy || !text.trim()) return null;
  if (!window.phoneReady) { addMsg('err', '手机还没开机。先点左边的“开机”，等右上角显示“已开机”。'); return null; }
  busy = true; $('cSend').disabled = true;
  const files = pendingFiles.map((f) => f.name), image = pendingImage; let answer = null;
  addMsg('user', text + (files.length ? '\n附件：' + files.join('、') : ''));
  try {
    for (const f of pendingFiles) { const r = await putFile(f.name, f.bytes); addMsg('tool note', (r.ok ? '已放进手机：' : '放进手机失败：') + r.path); }
    pendingFiles = []; pendingImage = null; $('cFiles').textContent = '';
    const r = await fetch('./agent/chat?sid=' + sid, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, files, image }) });
    const rd = r.body.getReader(); let acc = '';
    for (;;) {
      const { value, done } = await rd.read(); if (done) break; acc += dec.decode(value, { stream: true });
      let i; while ((i = acc.indexOf('\n')) >= 0) {
        const line = acc.slice(0, i); acc = acc.slice(i + 1); if (!line.trim()) continue; const e = JSON.parse(line);
        if (e.type === 'tool') addMsg('tool', e.name + '(' + JSON.stringify(e.args).slice(1, -1).slice(0, 120) + ')');
        else if (e.type === 'thought') addMsg('tool note', e.text);
        else if (e.type === 'answer') { answer = e.text; addMsg('ai', e.text); }
        else if (e.type === 'error') { answer = 'ERROR ' + e.text; addMsg('err', '出错：' + e.text); }
      }
    }
  } catch (e) { answer = 'ERROR ' + (e.message || e); addMsg('err', '出错：' + (e.message || e)); }
  busy = false; $('cSend').disabled = false; return answer;
}
$('cForm').onsubmit = (e) => { e.preventDefault(); const t = $('cText').value; $('cText').value = ''; send(t); };
$('cFile').onchange = async () => {
  for (const f of $('cFile').files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (bytes.length > 400000) { addMsg('err', f.name + ' 太大（上限约 400KB）'); continue; }
    pendingFiles.push({ name: safeName(f.name), bytes });
    if (f.type.startsWith('image/') && !pendingImage) pendingImage = 'data:' + f.type + ';base64,' + b64(bytes);
  }
  $('cFiles').textContent = pendingFiles.length ? '待发送附件：' + pendingFiles.map((f) => f.name).join('、') : ''; $('cFile').value = '';
};
fetch('./agent/info?sid=' + sid).then((r) => r.json()).then((i) => { $('cInfo').textContent = i.key ? i.model + (i.vision ? ' · 可看图' : '') : '服务器上没有配置密钥'; }).catch(() => {});
for (const b of document.querySelectorAll('.cards button')) b.onclick = () => send(b.dataset.q);
bridge();
window.agent = { sh, getUi, send, putFile, EXEC, sid };
