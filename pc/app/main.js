const { app, BrowserWindow, ipcMain, session, shell, dialog, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { fetchQuota, parseInPage } = require('./quota');

// 去掉 UA 裡的 Electron／應用程式名稱，降低被網站判定為「內嵌瀏覽器」的機率
app.userAgentFallback = app.userAgentFallback
  .replace(/ Electron\/\S+/, '')
  .replace(new RegExp(' ' + app.getName().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\/\\S+'), '');

const dataFile = () => path.join(app.getPath('userData'), 'accounts.json');
const readState = () => {
  try { return JSON.parse(fs.readFileSync(dataFile(), 'utf8')); }
  catch { return { accounts: [], active: null }; }
};
const PART = /^persist:acct-[a-z0-9]{1,16}$/;
const ALLOWED_PERMS = new Set(['clipboard-sanitized-write', 'notifications', 'fullscreen', 'media']);

ipcMain.handle('load', () => readState());
ipcMain.handle('save', (_e, d) => { fs.writeFileSync(dataFile(), JSON.stringify(d, null, 2)); });

// 每個帳號的容器：獨立代理 + 受限權限
async function prepare(partition, proxy) {
  if (!PART.test(partition)) return;
  const s = session.fromPartition(partition);
  try { fs.mkdirSync('H:\\Downloads', { recursive: true }); s.setDownloadPath('H:\\Downloads'); } catch {}
  s.setPermissionRequestHandler((_wc, perm, cb) => cb(ALLOWED_PERMS.has(perm)));
  const ok = typeof proxy === 'string' && /^(https?|socks5?):\/\/\S+$/i.test(proxy.trim());
  // 沒填代理就跟隨系統代理（不要強制直連）
  await s.setProxy(ok ? { proxyRules: proxy.trim() } : { mode: 'system' });
}
ipcMain.handle('prepare', (_e, partition, proxy) => prepare(partition, proxy));

// 讀取該帳號的額度（目前只支援 muse），使用帳號自己的登入狀態；只在使用者按下「額度」時才會呼叫
ipcMain.handle('quota', async (_e, partition, kind, proxy) => {
  if (!PART.test(partition) || kind !== 'muse') return { ok: false, error: '不支援' };
  await prepare(partition, proxy);
  return fetchQuota(session.fromPartition(partition), kind);
});

ipcMain.handle('quota-parse', (_e, raw) => parseInPage(raw));

// 頭像圖常被跨域擋住頁面內 fetch；改由主程序用該帳號容器下載，轉 data URL 回傳
ipcMain.handle('avatar', async (_e, partition, url) => {
  if (!PART.test(partition) || !/^https:\/\//i.test(url || '')) return '';
  try {
    const res = await net.fetch(url, { session: session.fromPartition(partition), useSessionCookies: true });
    if (!res.ok) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > 2 * 1024 * 1024) return '';
    const type = res.headers.get('content-type') || 'image/png';
    return `data:${type};base64,` + buf.toString('base64');
  } catch { return ''; }
});

// 刪除帳號時，清掉該容器的全部登入資料
ipcMain.handle('wipe', async (_e, partition) => {
  if (!PART.test(partition)) return;
  const s = session.fromPartition(partition);
  await s.clearStorageData();
  await s.clearCache();
});

ipcMain.handle('open-external', (_e, url) => {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
});

app.on('web-contents-created', (_e, c) => {
  // 帳號頁面不允許帶 preload／Node 權限
  c.on('will-attach-webview', (_ev, webPreferences) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
  });
  // 帳號頁面裡的彈出視窗（例如 OAuth 登入）允許，沿用同一個帳號容器。
  // 很多網站會先開空白視窗（about:blank）再跳到授權頁，擋掉的話網頁會提示「請允許彈出視窗」。
  // 主視窗之後在 createWindow 裡會改成一律拒絕。
  c.setWindowOpenHandler(({ url }) => (/^(https?:|about:blank)/i.test(url) || url === ''
    ? { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 700, autoHideMenuBar: true } }
    : { action: 'deny' }));
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 820, minHeight: 520,
    title: 'AgentDock', autoHideMenuBar: true, backgroundColor: '#1e2327',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, webviewTag: true, sandbox: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // preload 沒載入成功時，直接把真正原因彈出來
  win.webContents.on('preload-error', (_e, p, err) => {
    dialog.showErrorBox('preload 載入失敗', `檔案：${p}\n原因：${err && err.stack ? err.stack : err}\n程式目錄：${__dirname}`);
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    dialog.showErrorBox('介面載入失敗', `${desc} (${code})\n${url}\n程式目錄：${__dirname}`);
  });
  win.loadFile('index.html');
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
