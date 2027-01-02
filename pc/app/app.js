const VERSION = '1.9.18';
if (!window.api) {
  // 沒有 preload：不是在本程式的視窗裡執行，或 preload 沒載入成功。把現場資訊直接顯示出來。
  document.body.style.cssText = 'display:block;padding:30px;font:14px/1.7 system-ui,"Microsoft JhengHei",sans-serif';
  document.body.textContent = '';
  const box = document.createElement('div');
  box.style.cssText = 'max-width:760px;margin:0 auto;white-space:pre-wrap;word-break:break-all';
  box.textContent = ['AgentDock v' + VERSION + ' —— 介面沒有取得 preload（window.api 不存在）', '',
    '請用 start.bat 或 npm start 開啟，不要直接雙擊 index.html。', '',
    '請把下面兩行回報給開發者：', '頁面位址：' + location.href, '執行環境：' + navigator.userAgent].join('\n');
  document.body.append(box);
  throw new Error('window.api 不存在');
}

const $ = (s) => document.querySelector(s);
const PRESETS = [
  { n: 'Muse', u: 'https://muse.ai' },
  { n: '自訂', u: '' },
];
const COLORS = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#0891b2', '#dc2626', '#4b5563'];
let state = { accounts: [], active: null };
const views = new Map();
const busyQuota = new Set();
const probeTries = new Map();
let editing = null;
let busy = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uid = () => (Math.random().toString(36).slice(2, 10) + '0000').slice(0, 8);
const persist = () => api.save(state).catch((e) => toast('儲存失敗：' + e.message, true));
const partOf = (a) => 'persist:acct-' + a.id;
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return u; } };
const colorOf = (id) => COLORS[[...id].reduce((s, c) => s + c.charCodeAt(0), 0) % COLORS.length];
const cur = () => views.get(state.active);
const fixUrl = (u) => (/^https?:\/\//i.test(u) ? u : 'https://' + u);
const hhmm = (t) => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const kindOf = (a) => { const h = hostOf(a.url).toLowerCase(); return h === 'muse.ai' || h.endsWith('.muse.ai') ? 'muse' : null; };

/* ---------- 提示／錯誤顯示（不再悄悄失敗） ---------- */
let toastTimer;
function toast(msg, err) {
  const t = $('#toast'); t.textContent = msg; t.className = err ? 'err' : ''; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), err ? 9000 : 2500);
}
window.addEventListener('error', (e) => toast('發生錯誤：' + e.message, true));
window.addEventListener('unhandledrejection', (e) => toast('發生錯誤：' + (e.reason && e.reason.message ? e.reason.message : e.reason), true));

/* ---------- 左側帳號列表 ---------- */
function quotaLine(box, d) {
  const row = document.createElement('div'); row.className = 'row';
  const cell = (cls, text) => { const e = document.createElement('span'); e.className = cls; e.textContent = text; row.append(e); return e; };
  const reset = String(d.sub || '').replace(/每週上限[會將]於\s*/, '');
  row.title = [d.label, reset].filter(Boolean).join('　');
  cell('lb', String(d.label).replace(/(方案|符元)$/, ''));
  const bar = cell('bar', '');
  const vl = cell('vl', d.value);
  if (d.used != null) {
    const rem = 100 - d.used;
    const i = document.createElement('i'); i.style.width = rem + '%';
    if (rem <= 10) i.className = 'low'; else if (rem <= 30) i.className = 'mid';
    bar.append(i); vl.textContent = rem + '%';
  } else bar.classList.add('none');
  cell('rs', reset.replace(/(\d+)月(\d+)日\s*/, '$1/$2 '));
  box.append(row);
}

function quotaEl(a) {
  if (!kindOf(a)) return null;
  const box = document.createElement('div'); box.className = 'q';
  if (busyQuota.has(a.id)) { box.classList.add('err'); box.textContent = '查詢中…'; return box; }
  const r = a.quota;
  if (!r) { box.classList.add('err'); box.textContent = '按上方「額度」查詢'; return box; }
  if (!r.ok) { box.classList.add('err'); box.textContent = (r.needsAuth ? '尚未登入，登入後再按「額度」' : r.error) + (r.at ? `（${hhmm(r.at)}）` : ''); return box; }
  quotaLine(box, r.plan);
  if (r.extra) quotaLine(box, r.extra);
  return box;
}

let dragId = null;
function renderList() {
  const box = $('#list');
  box.replaceChildren();
  for (const a of state.accounts) {
    const it = document.createElement('div');
    it.className = 'item' + (a.id === state.active ? ' active' : '');
    const p = a.profile || {};
    let av;
    if (p.avatar) { av = document.createElement('img'); av.src = p.avatar; av.alt = ''; }
    else { av = document.createElement('div'); av.style.background = colorOf(a.id); av.textContent = (a.name || '?').trim().slice(0, 1).toUpperCase(); }
    av.classList.add('av');
    const info = document.createElement('div'); info.className = 'info';
    const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = a.name;
    const sub = document.createElement('div'); sub.className = 'sub'; sub.textContent = [a.note, a.proxy ? '代理' : ''].filter(Boolean).join(' · ');
    info.append(nm, sub);
    const body = document.createElement('div'); body.className = 'body';
    body.append(info);
    const q = quotaEl(a); if (q) body.append(q);
    it.append(av, body);
    it.title = [a.name, a.note, p.email, '按右鍵可修改備註'].filter(Boolean).join('\n');
    it.oncontextmenu = (e) => { e.preventDefault(); openDlg(a); $('#fNote').focus(); };
    it.onclick = () => select(a.id).catch((e) => toast('切換失敗：' + e.message, true));
    // 拖曳排序
    it.draggable = true;
    it.ondragstart = (e) => { dragId = a.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', a.id); it.classList.add('dragging'); };
    it.ondragend = () => { dragId = null; box.querySelectorAll('.dragging,.over-top,.over-bot').forEach((x) => x.classList.remove('dragging', 'over-top', 'over-bot')); };
    it.ondragover = (e) => {
      if (!dragId || dragId === a.id) return;
      e.preventDefault();
      const r = it.getBoundingClientRect(), top = e.clientY < r.top + r.height / 2;
      it.classList.toggle('over-top', top); it.classList.toggle('over-bot', !top);
    };
    it.ondragleave = () => it.classList.remove('over-top', 'over-bot');
    it.ondrop = (e) => {
      e.preventDefault();
      if (!dragId || dragId === a.id) return;
      const r = it.getBoundingClientRect(), after = e.clientY >= r.top + r.height / 2;
      const moved = state.accounts.find((x) => x.id === dragId);
      state.accounts = state.accounts.filter((x) => x !== moved);
      const i = state.accounts.findIndex((x) => x.id === a.id);
      state.accounts.splice(after ? i + 1 : i, 0, moved);
      dragId = null; renderList(); persist();
    };
    box.append(it);
  }
}

/* ---------- 自動讀取 Muse 帳號名稱與頭像 ---------- */
async function probe(a) {
  const w = views.get(a.id);
  if (!w || kindOf(a) !== 'muse') return false;
  let host = ''; try { host = new URL(w.getURL()).hostname; } catch {}
  if (!/(^|\.)muse\.ai$/i.test(host)) return false;
  try {
    const r = JSON.parse(await w.executeJavaScript('(' + probeIdentity.toString() + ')()'));
    if (!r.avatar && r.avatarSrc && api.avatar) { try { r.avatar = await api.avatar(partOf(a), r.avatarSrc); } catch {} }
    delete r.avatarSrc;
    if (!r.name && !r.email && !r.avatar) return false;
    if (a.profile && a.profile.avatarManual) delete r.avatar;
    a.profile = { ...(a.profile || {}), ...Object.fromEntries(Object.entries(r).filter(([, v]) => v)) };
    if (a.nameAuto && (a.profile.name || a.profile.email)) a.name = a.profile.name || a.profile.email;
    renderList(); persist();
    return true;
  } catch { return false; }
}

function scheduleProbe(a) {
  if (kindOf(a) !== 'muse') return;
  if (a.profile && a.profile.avatar && a.profile.name) return;
  const n = probeTries.get(a.id) || 0;
  if (n >= 20) return;
  probeTries.set(a.id, n + 1);
  setTimeout(async () => { await probe(a); scheduleProbe(a); }, 3500);
}

/* ---------- 額度：只有按下「額度」才會查詢 ---------- */
async function queryQuota() {
  const list = state.accounts.filter((a) => kindOf(a));
  if (!list.length) return toast('目前沒有可查詢額度的帳號（目前支援 Muse）', true);
  list.forEach((a) => busyQuota.add(a.id));
  renderList(); toast('正在查詢額度…');
  // 還沒開啟過的帳號：先在背景載入頁面（在頁面內查詢才不會被擋）
  const fresh = list.filter((a) => !views.has(a.id));
  for (const a of fresh) await ensureView(a);
  if (fresh.length) {
    for (const [k, w] of views) w.classList.toggle('hidden', k !== state.active);
    await sleep(6000);
  }
  await Promise.all(list.map(async (a) => {
    try {
      let r = null;
      const w = views.get(a.id);
      let host = ''; try { host = w && new URL(w.getURL()).hostname; } catch {}
      if (w && /(^|\.)muse\.ai$/i.test(host)) {
        try { r = await api.quotaParse(await w.executeJavaScript('(' + museFetch.toString() + ')(' + JSON.stringify('40e0249eeae158685b6a8d0c3b203f53dd4f2c7d63') + ')')); } catch {}
      }
      if (!r || !r.ok) { const r2 = await api.quota(partOf(a), 'muse', a.proxy || ''); if (r2.ok || !r) r = r2; }
      a.quota = { ...r, at: Date.now() }; const qt=$('#qtime'); if(qt) qt.textContent = hhmm(Date.now())+'更新';
    } catch (e) { a.quota = { ok: false, error: '讀取失敗：' + (e && e.message ? e.message : e), at: Date.now() }; }
    busyQuota.delete(a.id);
    renderList();
    await probe(a); // 順便更新帳號名稱與頭像
  }));
  persist(); renderList();
  const okN = list.filter((a) => a.quota && a.quota.ok).length;
  toast(`額度已更新：${okN}/${list.length} 個帳號成功`, okN < list.length);
}


/* IME：host與webview各有selection會讓Windows IME失效，只讓active webview持有 */
function releaseHostSelection(){
  try{
    const el=document.createElement('span');document.body.appendChild(el);
    const r=document.createRange();r.setStart(el,0);
    const sel=window.getSelection();sel.removeAllRanges();sel.addRange(r);sel.removeAllRanges();
    el.remove();
  }catch{}
}
const CLAIM_JS=`(()=>{try{const a=document.activeElement,s=window.getSelection();let ss,se,rg;if(a){ss=a.selectionStart;se=a.selectionEnd}if(s.rangeCount)rg=s.getRangeAt(0);const el=document.createElement('span');document.body.appendChild(el);const r=document.createRange();r.setStart(el,0);s.removeAllRanges();s.addRange(r);s.removeAllRanges();el.remove();requestAnimationFrame(()=>{try{if(ss>=0&&se>=0&&a){a.selectionStart=ss;a.selectionEnd=se}else if(rg)s.addRange(rg)}catch{}})}catch{}})()`;
function focusWebview(w){
  if(!w||dlg.open)return;
  const ae=document.activeElement;
  if(ae&&ae!==document.body&&ae.tagName!=='WEBVIEW'&&!/INPUT|TEXTAREA|SELECT/.test(ae.tagName))ae.blur();
  releaseHostSelection();
  try{w.focus()}catch{}
  requestAnimationFrame(()=>{try{w.executeJavaScript(CLAIM_JS)}catch{}});
}

/* ---------- 帳號頁面 ---------- */
async function ensureView(a) {
  if (views.has(a.id)) return views.get(a.id);
  // 初始化該帳號的容器；最多等 4 秒，絕不讓介面卡住
  await Promise.race([api.prepare(partOf(a), a.proxy || '').catch(() => {}), sleep(4000)]);
  if (views.has(a.id)) return views.get(a.id);
  const w = document.createElement('webview');
  w.setAttribute('partition', partOf(a));
  w.setAttribute('allowpopups', '');
  w.setAttribute('src', a.url);
  const sync = (e) => { if (a.id === state.active && e.url) $('#url').value = e.url; };
  w.addEventListener('did-navigate', sync);
  w.addEventListener('did-navigate-in-page', sync);
  w.addEventListener('did-finish-load', () => scheduleProbe(a));
  w.addEventListener('did-fail-load', (e) => {
    if (e.errorCode === -3 || !e.isMainFrame) return; // -3 = 使用者取消
    toast(`頁面載入失敗：${e.errorDescription}（${e.errorCode}）。若需要代理，請在 ⚙ 裡填代理伺服器`, true);
  });
  $('#stage').append(w);
  views.set(a.id, w);
  return w;
}

async function select(id) {
  const a = state.accounts.find((x) => x.id === id);
  if (!a) return;
  state.active = id;
  $('#empty').style.display = 'none';
  renderList(); persist();
  await ensureView(a);
  for (const [k, w] of views) w.classList.toggle('hidden', k !== state.active);
  const aw = views.get(state.active); if (aw) setTimeout(() => focusWebview(aw), 50);
  try { $('#url').value = cur().getURL() || a.url; } catch { $('#url').value = a.url; }
}

/* ---------- 工具列 ---------- */
const act = (fn) => () => { const w = cur(); if (w) try { fn(w); } catch (e) { toast(e.message, true); } };
$('#back').onclick = act((w) => w.canGoBack() && w.goBack());
$('#fwd').onclick = act((w) => w.canGoForward() && w.goForward());
$('#reload').onclick = act((w) => w.reload());
$('#ext').onclick = act((w) => api.openExternal(w.getURL()));
$('#url').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const w = cur(); const v = e.target.value.trim();
  if (w && v) w.loadURL(fixUrl(v));
});
document.title = 'AgentDock v' + VERSION;
window.addEventListener('focus', () => { const w = cur(); if (w) setTimeout(() => focusWebview(w), 50); });
document.addEventListener('mousedown', (e) => { if (e.target && e.target.tagName === 'WEBVIEW') focusWebview(e.target); }, true);
$('#qrefresh').onclick = queryQuota;
$('#dev').onclick = act((w) => w.openDevTools());
$('#edit').onclick = () => { const a = state.accounts.find((x) => x.id === state.active); if (a) openDlg(a); };

/* ---------- 新增／編輯 ---------- */
const dlg = $('#dlg');
dlg.addEventListener('close', () => { const w = cur(); if (w) setTimeout(() => focusWebview(w), 50); });
PRESETS.forEach((p, i) => { const o = document.createElement('option'); o.value = i; o.textContent = p.n; $('#preset').append(o); });
$('#preset').onchange = () => {
  const p = PRESETS[+$('#preset').value];
  if (p.u) $('#fUrl').value = p.u;
};

function openDlg(a) {
  editing = a;
  $('#dlgTitle').textContent = a ? '帳號設定' : '新增帳號';
  $('#fName').value = a ? (a.nameAuto ? '' : a.name) : '';
  $('#fName').placeholder = a && a.nameAuto ? `目前自動使用：${a.name}` : '留空＝自動使用 Muse 帳號名稱';
  $('#fNote').value = a ? a.note || '' : '';
  $('#fUrl').value = a ? a.url : PRESETS[0].u;
  $('#fProxy').value = a ? a.proxy || '' : '';
  $('#preset').value = '0';
  $('#preset').parentElement.hidden = !!a;
  $('#del').hidden = !a;
  if (!dlg.open) dlg.showModal();
}
$('#add').onclick = () => openDlg(null);
$('#cancel').onclick = () => dlg.close();

$('#form').onsubmit = (e) => {
  e.preventDefault();
  if (busy) return; // 防止連點產生重複帳號
  const typed = $('#fName').value.trim();
  const raw = $('#fUrl').value.trim();
  if (!raw) return toast('請填寫網址', true);
  const note = $('#fNote').value.trim();
  const url = fixUrl(raw); const proxy = $('#fProxy').value.trim();
  busy = true; setTimeout(() => (busy = false), 800);
  const avatarFile = $('#fAvatar').files && $('#fAvatar').files[0];
  const applyAvatar = (a) => {
    if (!avatarFile) return;
    const rd = new FileReader();
    rd.onload = () => { a.profile = { ...(a.profile || {}), avatar: rd.result, avatarManual: true }; renderList(); persist(); toast('頭像已手動設定'); };
    rd.readAsDataURL(avatarFile);
  };

  // 先同步更新列表、儲存、關掉視窗，之後的事情都在背景做
  if (editing) {
    const a = editing;
    const proxyChanged = (a.proxy || '') !== proxy, urlChanged = a.url !== url;
    if (!typed) { a.nameAuto = true; a.name = (a.profile && (a.profile.name || a.profile.email)) || a.name; }
    else if (typed !== a.name) { a.nameAuto = false; a.name = typed; }
    Object.assign(a, { url, proxy, note });
    applyAvatar(a);
    renderList(); persist(); dlg.close();
    (async () => {
      if (proxyChanged) { await api.prepare(partOf(a), proxy); try { views.get(a.id)?.reload(); } catch {} }
      if (urlChanged) { try { views.get(a.id)?.loadURL(url); } catch {} }
    })().catch((err) => toast('設定失敗：' + err.message, true));
  } else {
    const isMuse = kindOf({ url });
    const a = { id: uid(), name: typed || (isMuse ? 'Muse' : hostOf(url)), nameAuto: !typed && !!isMuse, url, proxy, note };
    state.accounts.push(a);
    applyAvatar(a);
    dlg.close();
    select(a.id).catch((err) => toast('開啟頁面失敗：' + err.message, true));
    toast(`已新增「${a.name}」。登入後會自動帶出帳號名稱與頭像`);
  }
};

$('#del').onclick = async () => {
  const a = editing; if (!a) return;
  if (!confirm(`刪除「${a.name}」？該帳號在本程式裡的登入狀態會被清除（不會登出網站上的帳號）。`)) return;
  dlg.close();
  views.get(a.id)?.remove(); views.delete(a.id);
  state.accounts = state.accounts.filter((x) => x.id !== a.id);
  if (state.active === a.id) {
    state.active = null;
    if (state.accounts[0]) select(state.accounts[0].id);
    else { $('#empty').style.display = 'grid'; $('#url').value = ''; }
  }
  renderList(); persist();
  api.wipe(partOf(a)).catch(() => {});
};

/* ---------- 啟動 ---------- */
(async () => {
  state = await api.load();
  if (!Array.isArray(state.accounts)) state = { accounts: [], active: null };
  // 舊版資料：名稱仍是預設的 Muse 者，視為「自動名稱」
  for (const a of state.accounts) if (a.nameAuto === undefined) a.nameAuto = a.name === 'Muse';
  renderList();
  const first = state.accounts.find((a) => a.id === state.active) || state.accounts[0];
  if (first) select(first.id).catch((e) => toast('開啟頁面失敗：' + e.message, true));
  // 其他帳號也在背景載入，這樣每個帳號都能自動帶出名稱與頭像
  state.accounts.filter((a) => a !== first).forEach((a, i) => setTimeout(() => ensureView(a).then(() => { for (const [k, w] of views) w.classList.toggle('hidden', k !== state.active); }).catch(() => {}), 2000 * (i + 1)));
  // 注意：啟動時不會自動查詢額度，要按左上角「額度」才會查詢
})();
