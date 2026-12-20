// 在「已登入的 Muse 頁面」裡執行：讀取帳號名稱、信箱、頭像。
// 這個函式會被 .toString() 後注入 <webview>，所以必須自給自足（不能引用外部變數）。
// 讀不到時回傳空字串，不會丟錯。
async function probeIdentity() {
  const BAD_NAME = /^(?:Meta|Muse|Hark|Button|Settings|Profile|Account|User|Avatar|Loading|Unknown|Hatch|Home|Chat|New Chat|Log in|Sign up|待登录账号|已登录账号|通用|设置)$/i;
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
      const blob = await (await fetch(img.currentSrc || img.src, { credentials: 'include' })).blob();
      const bmp = await createImageBitmap(blob);
      const size = 64, c = document.createElement('canvas');
      c.width = c.height = size;
      const s = Math.min(bmp.width, bmp.height);
      c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
      avatar = c.toDataURL('image/png');
    }
  } catch (e) {}
  return JSON.stringify({ name, email, avatar });
}

// 在已登入的 Muse 頁面內發出額度請求（同源 fetch，和瀏覽器自己發的一樣，不會被網站擋 403）。
// 同樣會被 .toString() 注入，必須自給自足。
async function museFetch(defaultId) {
  const out = { checkStatus: 0, checkText: '', status: 0, text: '', id: '' };
  const hdr = (extra) => Object.assign({ accept: '*/*' }, extra);
  try {
    const c = await fetch('/api/auth/check', { method: 'POST', credentials: 'include', headers: hdr({ 'content-type': 'application/json' }), body: '{}' });
    out.checkStatus = c.status; out.checkText = (await c.text()).slice(0, 4000);
  } catch (e) { out.checkText = 'ERR ' + e; }
  const act = async (id) => {
    const r = await fetch('/', { method: 'POST', credentials: 'include', headers: { accept: 'text/x-component', 'content-type': 'text/plain;charset=UTF-8', 'next-action': id }, body: '[{"includeAgreement":true}]' });
    return { status: r.status, text: await r.text() };
  };
  const good = (r) => r.status >= 200 && r.status < 300 && /usage/.test(r.text);
  try {
    let id = defaultId, r = await act(id);
    out.diag = '';
    if (!good(r)) {
      // 找出頁面載入過的所有腳本，掃描 server action 的 id 與名稱
      const urls = new Set([...document.querySelectorAll('script[src]')].map((x) => x.src));
      for (const e of performance.getEntriesByType('resource')) if (/_next\/static.*\.js/.test(e.name)) urls.add(e.name);
      const cands = [];
      for (const u of [...urls].filter((x) => /_next\/static/.test(x)).slice(0, 80)) {
        try {
          const js = await (await fetch(u)).text();
          const re = /createServerReference\)?\(\s*"([0-9a-f]{32,64})"([^)]{0,260}?)"([A-Za-z0-9_$]{3,60})"\s*\)/g;
          let m; while ((m = re.exec(js))) cands.push([m[1], m[3]]);
        } catch (e) {}
      }
      out.diag = 'actions:' + cands.length;
      const pref = cands.filter((c) => /subscri|usage|quota|credit|billing|plan/i.test(c[1]));
      out.diag += ' match:' + pref.map((c) => c[1]).join('/').slice(0, 120);
      const seen = new Set([id]);
      for (const c of pref) {
        if (seen.has(c[0])) continue; seen.add(c[0]);
        const r2 = await act(c[0]);
        if (good(r2)) { r = r2; id = c[0]; break; }
        if (!out.diag2) out.diag2 = c[1] + ':' + r2.status;
      }
    }
    out.status = r.status; out.text = r.text.slice(0, 200000); out.id = id; out.head = r.text.slice(0, 120);
  } catch (e) { out.text = 'ERR ' + e; }
  return JSON.stringify(out);
}
