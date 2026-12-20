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
  try {
    const sels = [
      '[data-hatch-avatar-host] img', '[data-hatch-avatar-media-static] img', '[class*="hatch-avatar"] img',
      '[data-testid*="avatar" i] img', 'header [class*="avatar" i] img', 'nav [class*="avatar" i] img',
      '[class*="avatar" i] img', 'img[alt*="avatar" i]', 'img[src*="avatar" i]',
    ];
    const BAD_SRC = /(?:default[-_]?avatar|placeholder|fallback|anonymous|guest|blank|empty|no[-_]?avatar|spinner|loading)/i;
    let img = null;
    for (const sel of sels) {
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
