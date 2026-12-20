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

// 在已登入的 Muse 頁面內發出額度請求（同源 fetch，和瀏覽器自己發的一樣，不會被網站擋 403）。
// 同樣會被 .toString() 注入，必須自給自足。
async function museFetch(defaultId) {
  const out = { checkStatus: 0, checkText: '', status: 0, text: '', id: '', diag: '', diag2: '' };
  try {
    const c = await fetch('/api/auth/check', { method: 'POST', credentials: 'include', headers: { accept: '*/*', 'content-type': 'application/json' }, body: '{}' });
    out.checkStatus = c.status; out.checkText = (await c.text()).slice(0, 4000);
  } catch (e) { out.checkText = 'ERR ' + e; }
  // 1) 頁面 flight 資料裡可能已帶 usage，直接用，免打 server action
  try {
    const nf = Array.isArray(self.__next_f) ? self.__next_f : [];
    const joined = nf.map((e) => Array.isArray(e) && typeof e[1] === 'string' ? e[1] : '').join('\n');
    if (/percentUsed|percent_used|usageRowLabel|topupBalance/.test(joined)) {
      out.status = 200; out.text = joined.slice(0, 200000); out.diag = 'flight';
      return JSON.stringify(out);
    }
  } catch (e) {}
  // 2) 訂閱頁 server-render 帶 usage：抓 RSC 與 HTML 兩種
  for (const u of ['/subscriptions', '/settings/subscription', '/settings']) {
    try {
      const r = await fetch(u, { credentials: 'include', headers: { accept: 'text/x-component', RSC: '1' } });
      const t = await r.text();
      if (/percentUsed|percent_used|usageRowLabel|topupBalance/.test(t)) {
        out.status = r.status; out.text = t.slice(0, 200000); out.diag = 'page:' + u;
        return JSON.stringify(out);
      }
      out.diag2 = u + ':' + r.status + ':' + t.length;
    } catch (e) {}
  }
  // 3) 攔截頁面自己發的訂閱請求：裝 fetch 鉤子，點開設定讓頁面自己查，截回應
  try {
    if (!window.__adHook) {
      window.__adHook = true; window.__adCap = '';
      const of = window.fetch;
      window.fetch = async function (...args) {
        const r = await of.apply(this, args);
        try {
          const h = (args[1] && args[1].headers) || {};
          const na = h['next-action'] || h['Next-Action'] || (h.get && h.get('next-action'));
          if (na) { const t = await r.clone().text(); if (/percentUsed|topupBalance|usageRowLabel/.test(t)) window.__adCap = t; }
        } catch (e) {}
        return r;
      };
    }
    window.__adCap = '';
    const btns = [...document.querySelectorAll('button,[role="button"],a')];
    const t = btns.find((b) => /settings|設定|設置/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')))
      || document.querySelector('[data-hatch-avatar-host], [class*="avatar" i]');
    if (t) {
      t.click();
      for (let i = 0; i < 12 && !window.__adCap; i++) await new Promise((r) => setTimeout(r, 500));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
    if (window.__adCap) {
      out.status = 200; out.text = window.__adCap.slice(0, 200000); out.diag = 'intercept';
      return JSON.stringify(out);
    }
    out.diag2 = 'intercept:miss';
  } catch (e) { out.diag2 = 'intercept:err'; }
  const paths = [...new Set([location.pathname || '/', '/subscriptions', '/'])];
  const act = async (id) => {
    let last = { status: 0, text: '' };
    for (const path of paths) {
      const r = await fetch(path, { method: 'POST', credentials: 'include', headers: { accept: 'text/x-component', 'content-type': 'text/plain;charset=UTF-8', 'next-action': id }, body: '[{"includeAgreement":true}]' });
      last = { status: r.status, text: await r.text() };
      if (last.status !== 404 && last.status !== 409) break;
    }
    return last;
  };
  const good = (r) => r.status >= 200 && r.status < 300 && /percentUsed|percent_used|usageRowLabel|topupBalance|"usage"/.test(r.text);
  try {
    let id = defaultId, r = await act(id);
    if (!good(r)) {
      const urls = new Set([...document.querySelectorAll('script[src]')].map((x) => x.src));
      for (const e of performance.getEntriesByType('resource')) if (/_next\/static.*\.js/.test(e.name)) urls.add(e.name);
      const cands = [];
      for (const u of [...urls].filter((x) => /_next\/static/.test(x)).slice(0, 120)) {
        try {
          const js = await (await fetch(u)).text();
          // 寬鬆版：createServerReference("id", ... "name") 各種壓縮寫法
          let m;
          const re1 = /createServerReference\)?\s*\(\s*["']([0-9a-f]{32,64})["']([\s\S]{0,300}?)[,"']([A-Za-z_$][\w$]{2,60})["']\s*\)/g;
          while ((m = re1.exec(js))) cands.push([m[1], m[3]]);
          // 名稱在 id 附近：fetchSubscriptionAction 等關鍵字前後找 40 位 hex
          const re2 = /(fetchSubscription\w*|SubscriptionAction|getSubscription\w*|fetchUsage\w*|getUsage\w*)/g;
          while ((m = re2.exec(js))) {
            const win = js.slice(Math.max(0, m.index - 400), m.index + 400);
            for (const h of win.matchAll(/["']([0-9a-f]{40})["']/g)) cands.push([h[1], m[1]]);
          }
        } catch (e) {}
      }
      // 設定 chunk 是懶載入的，不在頁面 script 裡：從已掃 JS 裡找它引用的 chunk 再掃一層
      if (!cands.some((c) => /fetchSubscriptionAction/.test(c[1]))) {
        const extra = new Set();
        for (const u of [...urls].filter((x) => /_next\/static/.test(x)).slice(0, 120)) {
          try {
            const js = await (await fetch(u)).text();
            for (const m of js.matchAll(/["']([^"']*_next\/static\/(?:immutable\/)?chunks\/[^"']+\.js)["']/g)) extra.add(new URL(m[1], location.origin).href);
            for (const m of js.matchAll(/["'](static\/(?:immutable\/)?chunks\/[^"']+\.js)["']/g)) extra.add(location.origin + '/_next/' + m[1]);
          } catch (e) {}
          if (extra.size > 60) break;
        }
        for (const u of [...extra].slice(0, 60)) {
          try {
            const js = await (await fetch(u)).text();
            let m;
            const re1 = /createServerReference\)?\s*\(\s*["']([0-9a-f]{32,64})["']([\s\S]{0,300}?)[,"']([A-Za-z_$][\w$]{2,60})["']\s*\)/g;
            while ((m = re1.exec(js))) cands.push([m[1], m[3]]);
          } catch (e) {}
        }
        out.diag2 = 'lazy:' + extra.size;
      }
      // 點開設定對話框會觸發懶載入 settings chunk，載入後再掃 performance 資源
      if (!cands.some((c) => /fetchSubscriptionAction/.test(c[1]))) {
        try {
          const btns = [...document.querySelectorAll('button,[role="button"],a')];
          const t = btns.find((b) => /settings|設定|設置/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')))
            || document.querySelector('[data-hatch-avatar-host], [class*="avatar" i]');
          if (t) { t.click(); await new Promise((r) => setTimeout(r, 2500)); }
          const urls2 = new Set();
          for (const e of performance.getEntriesByType('resource')) if (/_next\/static.*\.js/.test(e.name)) urls2.add(e.name);
          out.diag2 = (out.diag2 || '') + ' res:' + urls2.size;
          for (const u of [...urls2].slice(-40)) {
            try {
              const js = await (await fetch(u)).text();
              let m;
              const re1 = /createServerReference\)?\s*\(\s*["']([0-9a-f]{32,64})["']([\s\S]{0,300}?)[,"']([A-Za-z_$][\w$]{2,60})["']\s*\)/g;
              while ((m = re1.exec(js))) cands.push([m[1], m[3]]);
              if (/fetchSubscriptionAction/.test(js)) {
                const i = js.indexOf('fetchSubscriptionAction');
                const win = js.slice(Math.max(0, i - 500), i + 100);
                for (const h of win.matchAll(/["']([0-9a-f]{40})["']/g)) cands.push([h[1], 'fetchSubscriptionAction']);
              }
            } catch (e) {}
          }
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        } catch (e) {}
      }
      const uniq = [...new Map(cands.map((c) => [c[0], c])).values()];
      out.diag = 'actions:' + uniq.length;
      const pref = uniq.filter((c) => /subscri|usage|quota|credit|billing|plan/i.test(c[1]));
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
