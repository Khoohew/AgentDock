// 注入到已登入的 muse.ai 頁面執行。內容擷取自 pc/app/quota.js 與 pc/app/probe.js，
// 網站改版時兩邊需一起更新。
(() => {
if (window.__agentdock) return;
const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const pick = (o, ...ks) => { for (const k of ks) if (o[k] !== undefined && o[k] !== null) return o[k]; };

function fmtReset(targetSecs) {
  const diff = targetSecs - Math.floor(Date.now() / 1000);
  if (diff <= 60) return '即將重置';
  const mins = Math.ceil(diff / 60);
  if (mins < 60) return `約 ${mins} 分鐘後重置`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `約 ${hours} 小時${mins % 60 ? (mins % 60) + '分' : ''}後重置`;
  return `約 ${Math.round(hours / 24)} 天後重置`;
}
const fmtResetEpoch = (t) => fmtReset(t > 1e12 ? t / 1000 : t);
const fmtResetIso = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? fmtReset(t / 1000) : null; };

/* ---------------- Muse ---------------- */
function mapMuse(node) {
  if (!node || typeof node !== 'object') return null;
  const s = node.subscription && node.subscription.usage ? node.subscription : node;
  const u = s.usage;
  if (!u || typeof u !== 'object') return null;
  if (!['state', 'percentUsed', 'percent_used', 'quotaStatus', 'quota_status'].some((k) => k in u)) return null;

  const subType = str(pick(s, 'subscriptionType', 'subscription_type')) || '';
  const label = str(pick(s, 'usageRowLabel', 'usage_row_label')) || str(s.tier && s.tier.name)
    || ({ PAID: '訂閱版', COMPLIMENTARY: '贈送版', FREE: '免費版' }[subType]) || '基本額度';
  const state = u.state || '';
  const qs = pick(u, 'quotaStatus', 'quota_status') || '';
  const raw = pick(u, 'percentUsed', 'percent_used');
  let used = null;
  if (state !== 'UNLIMITED') {
    if (typeof raw === 'number' && Number.isFinite(raw)) used = clamp(raw);
    else if (qs === 'DEPLETED') used = 100;
  }
  const value = str(pick(s, 'usageRowValueLabel', 'usage_row_value_label'))
    || (state === 'UNLIMITED' ? '無限額度' : used != null ? `已使用 ${used}%` : qs === 'DEPLETED' ? '已用盡' : qs === 'LOW' ? '額度偏低' : '額度充足');
  let sub = str(pick(s, 'statusSubtitle', 'status_subtitle', 'usageRowFooter', 'usage_row_footer'));
  if (!sub) { const ts = pick(u, 'resetsAt', 'resets_at'); if (typeof ts === 'number') sub = fmtResetEpoch(ts); }

  const topVal = str(pick(s, 'topupRowValueLabel', 'topup_row_value_label'));
  const topBal = pick(s, 'topupBalance', 'topup_balance');
  const topTot = pick(s, 'topupTotal', 'topup_total');
  let extra = null;
  if (topVal || (typeof topTot === 'number' && topTot > 0)) {
    const eu = typeof topTot === 'number' && topTot > 0 && typeof topBal === 'number' ? clamp(((topTot - topBal) / topTot) * 100) : null;
    extra = {
      label: str(pick(s, 'topupRowLabel', 'topup_row_label')) || '額外的使用額度',
      value: topVal || (eu != null ? `已使用 ${eu}%` : ''),
      sub: '永不過期', used: eu,
    };
  }
  return { plan: { label, value, sub, used }, extra };
}

function findMuse(val, depth = 0) {
  if (depth > 4) return null;
  const hit = mapMuse(val);
  if (hit) return hit;
  if (val && typeof val === 'object') {
    for (const c of Object.values(val)) { const r = findMuse(c, depth + 1); if (r) return r; }
  }
  return null;
}

function parseMuseResponse(body) {
  for (const line of String(body).split(/\r?\n/)) {
    const m = line.match(/[{[]/);
    if (!m) continue;
    try { const r = findMuse(JSON.parse(line.slice(m.index))); if (r) return r; } catch {}
  }
  return null;
}

// 在「已登入的 Muse 頁面」裡執行：讀取帳號名稱、信箱、頭像。
// 這個函式會被 .toString() 後注入 <webview>，所以必須自給自足（不能引用外部變數）。
// 讀不到時回傳空字串，不會丟錯。
async function probeIdentity() {
  const BAD_NAME = /^(?:Meta|Muse|Hark|Button|Settings|Profile|Account|User|Avatar|Loading|Unknown|Hatch|Home|Chat|New Chat|Log in|Sign up|待登录账号|已登录账号|通用|设置|闲置|閒置|正在处理|正在處理|处理中|處理中|在线|在線|离线|離線)$/i;
  const BAD_MAIL = /^(support|privacy|help|legal|press|noreply|no-reply|info|security|contact|abuse|feedback|sales|terms|hello|team|admin|postmaster|notifications)@/i;
  let name = '', email = '';
  try {
    const nf = Array.isArray(self.__next_f) ? self.__next_f : [];
    const keyedName = /\\?"(?:display_name|displayName|full_name|fullName|preferred_username)\\?"\s*:\s*\\?"([^"\\]{2,60})\\?"/;
    const keyedMail = /\\?"(?:email|user_email|userEmail|primary_email|primaryEmail|email_address|emailAddress)\\?"\s*:\s*\\?"([^"\\\s]+@[^"\\\s]+)\\?"/;
    for (const entry of nf) {
      const s = Array.isArray(entry) && typeof entry[1] === 'string' ? entry[1] : (typeof entry === 'string' ? entry : '');
      if (!s || s.length > 180000) continue;
      if (!name && /user_id|userId|viewer|profile|account|email/i.test(s)) {
        const m = keyedName.exec(s);
        if (m) {
          const c = m[1].replace(/\s+/g, ' ').trim();
          if (c.length >= 2 && !/^https?:/i.test(c) && !/^\d+$/.test(c) && !BAD_NAME.test(c)) name = c;
        }
      }
      if (!email) {
        const m = keyedMail.exec(s);
        if (m && !BAD_MAIL.test(m[1])) email = m[1].toLowerCase();
      }
    }
  } catch (e) {}
  let avatar = '';
  let domImg = null;
  try {
    // 退而求其次：頁面上最大的圓形頭像，名稱取它下方最近的一行文字
    let best = 0;
    for (const el of document.querySelectorAll('img')) {
      const r = el.getBoundingClientRect(), src = el.currentSrc || el.src;
      if (!src || r.width < 40 || Math.abs(r.width - r.height) > 4 || r.bottom < 0 || r.top > innerHeight) continue;
      if (/logo|icon|emoji|spinner/i.test(src)) continue;
      const round = parseFloat(getComputedStyle(el).borderTopLeftRadius) >= r.width / 2 - 2 || /50%/.test(getComputedStyle(el).borderRadius) || !!el.closest('[class*="avatar" i]');
      if (round && r.width > best) { best = r.width; domImg = el; }
    }
    if (domImg && !name) {
      const ir = domImg.getBoundingClientRect();
      let cand = null, dist = 1e9;
      for (const el of document.querySelectorAll('h1,h2,h3,h4,div,span,p')) {
        if (el.children.length) continue;
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (t.length < 1 || t.length > 30 || BAD_NAME.test(t) || /@/.test(t)) continue;
        const r = el.getBoundingClientRect();
        const dy = r.top - ir.bottom, dx = Math.abs((r.left + r.width / 2) - (ir.left + ir.width / 2));
        if (dy < -4 || dy > 90 || dx > 120) continue;
        const d = dy + dx / 4;
        if (d < dist) { dist = d; cand = t; }
      }
      if (cand) name = cand;
    }
  } catch (e) {}
  let avatarSrc = '';
  try {
    const sels = [
      '[data-hatch-avatar-host] img', '[data-hatch-avatar-media-static] img', '[class*="hatch-avatar"] img',
      '[data-testid*="avatar" i] img', 'header [class*="avatar" i] img', 'nav [class*="avatar" i] img',
      '[class*="avatar" i] img', 'img[alt*="avatar" i]', 'img[src*="avatar" i]',
    ];
    const BAD_SRC = /(?:default[-_]?avatar|placeholder|fallback|anonymous|guest|blank|empty|no[-_]?avatar|spinner|loading)/i;
    let img = domImg;
    for (const sel of (domImg ? [] : sels)) {
      for (const el of document.querySelectorAll(sel)) {
        if (!(el instanceof HTMLImageElement)) continue;
        const src = el.currentSrc || el.src;
        if (!src) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 16 || r.height < 16) continue;
        if (BAD_SRC.test(src + ' ' + (el.alt || ''))) continue;
        img = el; break;
      }
      if (img) break;
    }
    if (img) {
      avatarSrc = img.currentSrc || img.src || '';
      const blob = await (await fetch(img.currentSrc || img.src, { credentials: 'include' })).blob();
      const bmp = await createImageBitmap(blob);
      const size = 256, c = document.createElement('canvas');
      c.width = c.height = size;
      const s = Math.min(bmp.width, bmp.height);
      c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
      avatar = c.toDataURL('image/png');
    }
  } catch (e) {}
  return JSON.stringify({ name, email, avatar, avatarSrc });
}

// 在已登入的 Muse 頁面內發出額度請求（同源 fetch，和瀏覽器自己發的一樣）。
// 會被 .toString() 注入，必須自給自足。
// 做法照成品 CodexBar 的 museai.js：POST server action fetchSubscriptionAction，
// id 每次部署都變，失效時從首頁 chunk 的 settings 懶載入模組裡重新發現。
async function museFetch(defaultId) {
  const out = { checkStatus: 0, checkText: '', status: 0, text: '', id: '', diag: '', diag2: '' };
  try {
    const c = await fetch('/api/auth/check', { method: 'POST', credentials: 'include', headers: { accept: '*/*', 'content-type': 'application/json' }, body: '{}' });
    out.checkStatus = c.status; out.checkText = (await c.text()).slice(0, 4000);
  } catch (e) { out.checkText = 'ERR ' + e; }
  const act = async (id) => {
    const r = await fetch('/', { method: 'POST', credentials: 'include', headers: { accept: 'text/x-component', 'content-type': 'text/plain;charset=UTF-8', 'next-action': id }, body: '[{"includeAgreement":true}]' });
    return { status: r.status, text: await r.text() };
  };
  const good = (r) => r.status >= 200 && r.status < 300 && /percentUsed|topupBalance|usageRowLabel/.test(r.text);
  try {
    let id = defaultId, r = await act(id);
    if (!good(r)) {
      const chunkPaths = (text) => [...new Set((text.match(/static\/(?:immutable\/)?chunks\/[\w~.-]+\.js/g) || []).map((x) => '/_next/' + x))];
      const fetchChunks = (paths) => Promise.all(paths.map((path) => fetch(path).then((x) => x.status === 200 ? x.text() : '').catch(() => '')));
      const page = await (await fetch('/', { credentials: 'include', headers: { accept: 'text/html' } })).text();
      const paths = chunkPaths(page).slice(0, 192);
      let text = '', found = '', loader = null;
      for (let i = 0; i < paths.length && !found; i += 8) {
        const batch = (await fetchChunks(paths.slice(i, i + 8))).join('\n');
        const m = /"([0-9a-f]{40,})",[^"]{0,200}"fetchSubscriptionAction"/.exec(batch);
        if (m) { found = m[1]; break; }
        if (loader) continue;
        text += '\n' + batch;
        const mod = /\.A\((\d+)\)\.then\(\(\{[^}]*Settings/.exec(text)?.[1];
        loader = mod && new RegExp('[,{\\[]' + mod + ',\\w+=>\\{\\w+\\.v\\(\\w+=>Promise\\.all\\(\\[([^\\]]*)').exec(text);
      }
      if (!found && loader) {
        const settingsPaths = chunkPaths(loader[1]).slice(0, 32);
        out.diag = 'loader:' + settingsPaths.length;
        for (let j = 0; j < settingsPaths.length && !found; j += 8) {
          const m = /"([0-9a-f]{40,})",[^"]{0,200}"fetchSubscriptionAction"/.exec((await fetchChunks(settingsPaths.slice(j, j + 8))).join('\n'));
          if (m) found = m[1];
        }
      }
      if (!found) out.diag = (out.diag || '') + ' nofound paths:' + paths.length;
      if (found && found !== id) {
        const r2 = await act(found);
        if (good(r2)) { r = r2; id = found; }
        else out.diag2 = 'found:' + r2.status;
      }
    }
    out.status = r.status; out.text = r.text.slice(0, 200000); out.id = id; out.head = r.text.slice(0, 120);
  } catch (e) { out.text = 'ERR ' + e; }
  return JSON.stringify(out);
}

const send = (o) => agentdockBridge.postMessage(JSON.stringify(o));
window.__agentdock = {
  async quota() {
    let data;
    try {
      const o = JSON.parse(await museFetch('40e0249eeae158685b6a8d0c3b203f53dd4f2c7d63'));
      const res = parseMuseResponse(o.text || '');
      if (o.checkStatus === 401) data = { ok: false, error: '尚未登入' };
      else if (res) data = { ok: true, ...res };
      else data = { ok: false, error: `讀不到額度（檢查 HTTP ${o.checkStatus}、額度 HTTP ${o.status}）` };
    } catch (e) { data = { ok: false, error: '讀取失敗：' + e }; }
    send({ type: 'quota', data });
  },
  async identity() {
    try { send({ type: 'identity', data: JSON.parse(await probeIdentity()) }); } catch (e) {}
  },
};
})();
