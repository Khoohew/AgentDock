// 讀取 Muse 帳號額度。
// 使用該帳號自己的容器登入狀態（session cookie）請求網站介面：不匯出、不外傳 Cookie，
// 只會連到 muse.ai 本身。只有使用者按下「額度」按鈕時才會被呼叫。
const { net } = require('electron');

const MUSE = 'https://muse.ai';
const HARK_API = 'https://app.hark.com/api';
const DEFAULT_MUSE_ACTION_ID = '40e0249eeae158685b6a8d0c3b203f53dd4f2c7d63';
let museActionId = null;

const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const pick = (o, ...ks) => { for (const k of ks) if (o[k] !== undefined && o[k] !== null) return o[k]; };

function request(ses, { method = 'GET', url, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const r = net.request({ method, url, session: ses, useSessionCookies: true, redirect: 'follow' });
    for (const [k, v] of Object.entries(headers)) r.setHeader(k, v);
    const timer = setTimeout(() => { try { r.abort(); } catch {} reject(new Error('請求逾時')); }, 15000);
    r.on('response', (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }); });
      res.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
    r.on('error', (e) => { clearTimeout(timer); reject(e); });
    if (body) r.write(body);
    r.end();
  });
}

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

function actionIdFromScript(js) {
  const pos = js.indexOf('fetchSubscriptionAction');
  if (pos < 0) return null;
  const slice = js.slice(Math.max(0, pos - 220), pos);
  const ref = Math.max(0, slice.lastIndexOf('createServerReference'));
  for (const part of slice.slice(ref).split('"').reverse()) if (/^[0-9a-fA-F]{32,64}$/.test(part)) return part;
  return null;
}

async function discoverMuseActionId(ses) {
  const html = (await request(ses, { url: MUSE + '/', headers: { accept: 'text/html' } })).text;
  const paths = [...new Set([...html.matchAll(/\/_next\/static\/[^"']+?\.js/g)].map((m) => m[0]))].slice(0, 12);
  for (const p of paths) {
    try { const id = actionIdFromScript((await request(ses, { url: MUSE + p })).text); if (id) return id; } catch {}
  }
  return null;
}

let lastStatus = 0;
async function museAction(ses, id) {
  const r = await request(ses, {
    method: 'POST', url: MUSE + '/',
    headers: { accept: 'text/x-component', 'content-type': 'text/plain;charset=UTF-8', 'next-action': id, origin: MUSE, referer: MUSE + '/' },
    body: '[{"includeAgreement":true}]',
  });
  lastStatus = r.status;
  return r.status >= 200 && r.status < 300 ? parseMuseResponse(r.text) : null;
}

async function fetchMuse(ses) {
  const chk = await request(ses, { method: 'POST', url: MUSE + '/api/auth/check', headers: { 'content-type': 'application/json', accept: 'application/json', origin: MUSE, referer: MUSE + '/' }, body: '{}' });
  if (chk.status === 401) return { ok: false, needsAuth: true, error: '未登入' };
  if (chk.status >= 400 || /^\s*</.test(chk.text)) return { ok: false, error: `網站沒有回傳資料（HTTP ${chk.status}），請先在右側頁面正常登入 Muse` };
  let res = await museAction(ses, museActionId || DEFAULT_MUSE_ACTION_ID);
  if (!res) {
    const fresh = await discoverMuseActionId(ses);
    if (fresh && fresh !== (museActionId || DEFAULT_MUSE_ACTION_ID)) { museActionId = fresh; res = await museAction(ses, fresh); }
  }
  return res ? { ok: true, ...res } : { ok: false, error: `讀不到額度（HTTP ${lastStatus}）。請確認右側已登入；仍不行請把這行字回報給開發者` };
}

async function fetchQuota(ses, kind) {
  try {
    if (kind === 'muse') return await fetchMuse(ses);
    return { ok: false, error: '不支援的站點' };
  } catch (e) {
    return { ok: false, error: '請求失敗：' + (e && e.message ? e.message : e) };
  }
}

// 解析「在頁面內發出的請求」的結果（由 probe.js 的 museFetch 取得）
function parseInPage(rawJson) {
  let o; try { o = JSON.parse(rawJson); } catch { return { ok: false, error: '頁面回傳格式錯誤' }; }
  if (o.checkStatus === 401) return { ok: false, needsAuth: true, error: '未登入，請先在右側登入 Muse' };
  const res = parseMuseResponse(o.text || '');
  if (res) { if (o.id) museActionId = o.id; return { ok: true, ...res }; }
  return { ok: false, error: `讀不到額度（檢查 HTTP ${o.checkStatus}、額度 HTTP ${o.status}、${o.diag || ''} ${o.diag2 || ''} ${String(o.head || '').replace(/\s+/g, ' ').slice(0, 80)}）。請確認右側已登入 Muse；仍不行請把這行字回報給開發者` };
}

module.exports = { parseInPage, fetchQuota, _test: { parseMuseResponse, actionIdFromScript } };
