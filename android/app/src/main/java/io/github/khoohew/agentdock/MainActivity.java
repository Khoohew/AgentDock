package io.github.khoohew.agentdock;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.text.InputType;
import android.text.TextUtils;
import android.util.Base64;
import android.view.DragEvent;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** 每個帳號一個 WebView Profile：Cookie 與本機儲存彼此隔離。 */
public class MainActivity extends Activity {
    private static final String HOME = "https://muse.ai";
    private static final int PICK_FILE = 1;
    private static final int PICK_AVATAR = 2;
    private static final int ACCENT = 0xFF2563EB;

    private SharedPreferences prefs;
    private JSONArray accounts = new JSONArray();
    private String active = "";
    private final Map<String, WebView> views = new HashMap<>();
    private final Set<String> loaded = new HashSet<>();
    private final Set<String> waitingQuota = new HashSet<>();
    private ValueCallback<Uri[]> fileCallback;
    private String museScript;

    // 看頁面左側實際的背景色判斷深淺，有變化才回報
    private static final String THEME_WATCHER = "(() => { if (window.__adTheme) return; window.__adTheme = 1;"
            + "const c = document.createElement('canvas'); c.width = c.height = 1;"
            + "const x = c.getContext('2d', { willReadFrequently: true }); let last;"
            + "setInterval(() => { let el = document.elementFromPoint(4, innerHeight / 2) || document.body, dark;"
            + "for (; el; el = el.parentElement) { x.clearRect(0, 0, 1, 1); x.fillStyle = 'transparent';"
            + "x.fillStyle = getComputedStyle(el).backgroundColor; x.fillRect(0, 0, 1, 1);"
            + "const p = x.getImageData(0, 0, 1, 1).data;"
            + "if (p[3] > 128) { dark = p[0] * 0.3 + p[1] * 0.6 + p[2] * 0.1 < 128; break; } }"
            + "if (dark === undefined) dark = matchMedia('(prefers-color-scheme: dark)').matches;"
            + "if (dark !== last) { last = dark; agentdockBridge.postMessage(JSON.stringify({ type: 'theme', data: { dark } })); }"
            + "}, 1500); })()";

    private final Map<String, Boolean> darkById = new HashMap<>();
    private final Map<String, WebView> probes = new HashMap<>();
    private final List<WebView> popups = new ArrayList<>();
    private final List<TextView> buttons = new ArrayList<>();
    private boolean dark;
    private TextView brand;
    private LinearLayout main;

    private FrameLayout stage;
    private LinearLayout drawer, list;
    private View shade;
    private TextView title;
    private EditText urlBar;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
                || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // 不支援多配置文件時絕不退回共用模式，否則帳號會混在一起
            TextView t = text("這支手機的「Android System WebView」不支援多帳號隔離。\n\n"
                    + "請在應用商店更新 Android System WebView 或 Chrome，再重新開啟。", 16, Color.BLACK);
            t.setPadding(dp(24), dp(48), dp(24), dp(24));
            t.setBackgroundColor(Color.WHITE);
            setContentView(t);
            return;
        }
        prefs = getSharedPreferences("agentdock", MODE_PRIVATE);
        try {
            accounts = new JSONArray(prefs.getString("accounts", "[]"));
        } catch (JSONException e) {
            accounts = new JSONArray();
        }
        active = prefs.getString("active", "");
        deletePendingProfiles();
        museScript = readAsset("muse.js");
        boolean systemDark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        dark = prefs.getBoolean("dark", systemDark);
        buildUi();
        applyTheme();
        if (accounts.length() == 0) addAccount();
        else select(find(active) != null ? active : accounts.optJSONObject(0).optString("id"));
    }

    /* ---------- 介面 ---------- */
    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);

        main = column();
        LinearLayout bar = row();
        bar.addView(button("☰", v -> showDrawer(true)), barButton());
        title = text("AgentDock", 16, Color.BLACK);
        title.setSingleLine();
        title.setPadding(dp(8), 0, dp(8), 0);
        title.setEllipsize(TextUtils.TruncateAt.END);
        bar.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        bar.addView(button("⟳", v -> { WebView w = views.get(active); if (w != null) w.reload(); }), barButton());
        bar.addView(button("⚙", v -> accountMenu()), barButton());
        main.addView(bar, new LinearLayout.LayoutParams(-1, dp(42))); // 上一頁用系統返回手勢

        // 網址列：郵件裡的登入連結要貼在這裡開啟，才會登入到目前這個帳號
        urlBar = new EditText(this);
        urlBar.setSingleLine();
        urlBar.setTextSize(13);
        urlBar.setTextColor(Color.BLACK);
        urlBar.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlBar.setImeOptions(EditorInfo.IME_ACTION_GO);
        urlBar.setSelectAllOnFocus(true);
        urlBar.setOnEditorActionListener((v, action, ev) -> {
            WebView w = views.get(active);
            String u = urlBar.getText().toString().trim();
            if (w != null && !u.isEmpty()) w.loadUrl(u.matches("(?i)^https?://.*") ? u : "https://" + u);
            urlBar.clearFocus();
            urlBar.setVisibility(View.GONE);
            return true;
        });
        urlBar.setVisibility(View.GONE); // 平常隱藏，從 ⚙ 選單打開
        main.addView(urlBar, new LinearLayout.LayoutParams(-1, -2));

        stage = new FrameLayout(this);
        main.addView(stage, new LinearLayout.LayoutParams(-1, 0, 1));
        root.addView(main);

        shade = new View(this);
        shade.setBackgroundColor(0x88000000);
        shade.setOnClickListener(v -> showDrawer(false));
        root.addView(shade);

        drawer = column();
        drawer.setClickable(true);
        drawer.setPadding(dp(8), dp(8), dp(8), dp(8));
        drawer.addView(text("By 邱少華 & Claude & Muse", 10, Color.GRAY));
        brand = text("AgentDock", 18, Color.BLACK);
        drawer.addView(brand);
        drawer.addView(button("額度", v -> queryQuota()), wide());
        ScrollView scroll = new ScrollView(this);
        list = column();
        scroll.addView(list);
        drawer.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        drawer.addView(button("＋ 新增帳號", v -> addAccount()), wide());
        int width = Math.min(dp(224), getResources().getDisplayMetrics().widthPixels * 7 / 10);
        root.addView(drawer, new FrameLayout.LayoutParams(width, -1, Gravity.START));

        setContentView(root);
        showDrawer(false);
    }

    private void showDrawer(boolean show) {
        int v = show ? View.VISIBLE : View.GONE;
        drawer.setVisibility(v);
        shade.setVisibility(v);
        if (show) renderList();
    }

    private void renderList() {
        list.removeAllViews();
        for (int i = 0; i < accounts.length(); i++) {
            JSONObject a = accounts.optJSONObject(i);
            String id = a.optString("id");

            LinearLayout item = column();
            item.setPadding(dp(6), dp(8), dp(6), dp(8));
            if (id.equals(active)) item.setBackgroundColor(0x332563EB);

            LinearLayout head = row();
            head.addView(avatar(a), new LinearLayout.LayoutParams(dp(36), dp(36)));
            LinearLayout names = column();
            names.setPadding(dp(8), 0, 0, 0);
            names.addView(line(a.optString("name"), 14, fg()));
            names.addView(line(a.optString("email", "muse.ai"), 10, Color.GRAY));
            head.addView(names, new LinearLayout.LayoutParams(0, -2, 1));
            item.addView(head);
            addQuota(item, a, id);

            item.setOnClickListener(v -> { select(id); showDrawer(false); });
            // 長按後上下拖動可排序
            item.setOnLongClickListener(v -> v.startDragAndDrop(null, new View.DragShadowBuilder(v), id, 0));
            item.setOnDragListener(this::onDragAccount);
            list.addView(item);
        }
    }

    private boolean onDragAccount(View target, DragEvent e) {
        if (!(e.getLocalState() instanceof String)) return false;
        if (e.getAction() == DragEvent.ACTION_DRAG_LOCATION) {
            // 拖到清單上下邊緣時自動捲動
            ScrollView scroll = (ScrollView) list.getParent();
            float y = target.getTop() + e.getY() - scroll.getScrollY();
            if (y < dp(48)) scroll.scrollBy(0, -dp(10));
            else if (y > scroll.getHeight() - dp(48)) scroll.scrollBy(0, dp(10));
        } else if (e.getAction() == DragEvent.ACTION_DROP) {
            moveAccount((String) e.getLocalState(), list.indexOfChild(target));
        }
        return true;
    }

    private void moveAccount(String id, int to) {
        List<JSONObject> order = new ArrayList<>();
        JSONObject moved = null;
        for (int i = 0; i < accounts.length(); i++) {
            JSONObject a = accounts.optJSONObject(i);
            if (a.optString("id").equals(id)) moved = a;
            else order.add(a);
        }
        if (moved == null || to < 0) return;
        order.add(Math.min(to, order.size()), moved);
        accounts = new JSONArray(order);
        save();
        list.post(this::renderList); // 等拖放事件處理完再重畫
    }

    private void chooseAvatar() {
        prefs.edit().putString("avatarFor", active).apply();
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("image/*");
        try {
            startActivityForResult(i, PICK_AVATAR);
        } catch (ActivityNotFoundException e) {
            toast("找不到可開啟的應用程式");
        }
    }

    /** 置中裁成正方形，縮小後存起來。 */
    private void setAvatar(Uri uri) {
        JSONObject a = find(prefs.getString("avatarFor", ""));
        if (a == null) return;
        try {
            Bitmap bmp = readImage(uri);
            if (bmp == null) { toast("讀不到這張圖片"); return; }
            int side = Math.min(bmp.getWidth(), bmp.getHeight());
            Bitmap square = Bitmap.createBitmap(bmp, (bmp.getWidth() - side) / 2, (bmp.getHeight() - side) / 2, side, side);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            Bitmap.createScaledBitmap(square, 192, 192, true).compress(Bitmap.CompressFormat.PNG, 100, out);
            a.put("avatar", "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
            save();
            if (drawer.getVisibility() == View.VISIBLE) renderList();
            toast("頭像已更新");
        } catch (IOException | JSONException | RuntimeException e) {
            toast("讀不到這張圖片");
        }
    }

    private Bitmap readImage(Uri uri) throws IOException {
        if (Build.VERSION.SDK_INT >= 28) { // 會自動處理照片方向
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(getContentResolver(), uri), (d, info, src) -> {
                d.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                int longest = Math.max(info.getSize().getWidth(), info.getSize().getHeight());
                d.setTargetSampleSize(Math.max(1, longest / 768));
            });
        }
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inSampleSize = 4;
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            return BitmapFactory.decodeStream(in, null, o);
        }
    }

    private View avatar(JSONObject a) {
        String data = a.optString("avatar");
        if (data.startsWith("data:")) {
            try {
                byte[] b = Base64.decode(data.substring(data.indexOf(',') + 1), Base64.DEFAULT);
                Bitmap bmp = BitmapFactory.decodeByteArray(b, 0, b.length);
                if (bmp != null) {
                    ImageView img = new ImageView(this);
                    img.setImageBitmap(bmp);
                    img.setScaleType(ImageView.ScaleType.CENTER_CROP);
                    img.setBackground(circle(Color.LTGRAY));
                    img.setClipToOutline(true);
                    return img;
                }
            } catch (IllegalArgumentException ignored) { }
        }
        String n = a.optString("name", "?");
        TextView t = text(n.isEmpty() ? "?" : n.substring(0, n.offsetByCodePoints(0, 1)), 20, Color.WHITE);
        t.setGravity(Gravity.CENTER);
        t.setBackground(circle(ACCENT));
        return t;
    }

    private void addQuota(LinearLayout item, JSONObject a, String id) {
        if (waitingQuota.contains(id)) {
            item.addView(text("查詢中…", 12, Color.GRAY));
            return;
        }
        JSONObject q = a.optJSONObject("quota");
        if (q == null) {
            item.addView(text("按上方「額度」查詢", 12, Color.GRAY));
            return;
        }
        String at = new SimpleDateFormat("MM/dd HH:mm", Locale.TAIWAN).format(new Date(q.optLong("at")));
        if (!q.optBoolean("ok")) {
            item.addView(text(q.optString("error") + "（" + at + "）", 12, Color.GRAY));
            return;
        }
        for (String key : new String[] {"plan", "extra"}) {
            JSONObject d = q.optJSONObject(key);
            if (d == null) continue;
            String value = d.isNull("used") ? d.optString("value") : "剩餘 " + (100 - d.optInt("used")) + "%";
            item.addView(text(d.optString("label") + "　" + value, 12, fg()));
            if (!d.isNull("used")) item.addView(quotaBar(100 - d.optInt("used")), barLayout());
            String sub = d.isNull("sub") ? "" : d.optString("sub").replaceFirst("每週上限[會將]於\\s*", "");
            if (!sub.isEmpty()) item.addView(text(sub, 10, Color.GRAY));
        }
        item.addView(text(at + " 更新", 10, Color.GRAY));
    }

    /* ---------- 帳號 ---------- */
    private JSONObject find(String id) {
        for (int i = 0; i < accounts.length(); i++) {
            JSONObject a = accounts.optJSONObject(i);
            if (a.optString("id").equals(id)) return a;
        }
        return null;
    }

    private void save() {
        prefs.edit().putString("accounts", accounts.toString()).putString("active", active).apply();
    }

    private void addAccount() {
        String id = Long.toString(System.currentTimeMillis(), 36);
        try {
            accounts.put(new JSONObject().put("id", id).put("name", "Muse " + (accounts.length() + 1)));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        select(id);
        showDrawer(false);
    }

    private void select(String id) {
        active = id;
        save();
        WebView current = ensureView(id);
        for (WebView w : views.values()) w.setVisibility(w == current ? View.VISIBLE : View.INVISIBLE);
        for (WebView p : popups) p.setVisibility(id.equals(p.getTag()) ? View.VISIBLE : View.INVISIBLE);
        title.setText(find(id).optString("name"));
        urlBar.setText(current.getUrl() == null ? HOME : current.getUrl());
        Boolean d = darkById.get(id);
        if (d != null) setDark(d);
    }

    private void accountMenu() {
        if (find(active) == null) return;
        dialog()
                .setItems(new String[] {"改名", "從相簿選頭像", "從 Muse 讀取名稱和頭像", "開啟網址／貼上登入連結", "刪除帳號"}, (d, which) -> {
                    if (which == 0) rename();
                    else if (which == 1) chooseAvatar();
                    else if (which == 2) { startProbe(active); toast("讀取中，最長約 30 秒"); }
                    else if (which == 3) { urlBar.setVisibility(View.VISIBLE); urlBar.requestFocus(); }
                    else confirmDelete();
                })
                .show();
    }

    private void rename() {
        JSONObject a = find(active);
        AlertDialog.Builder builder = dialog();
        EditText input = new EditText(builder.getContext());
        input.setText(a.optString("name"));
        builder.setTitle("改名").setView(input)
                .setNegativeButton("取消", null)
                .setPositiveButton("儲存", (d, w) -> {
                    String n = input.getText().toString().trim();
                    if (n.isEmpty()) return;
                    try {
                        a.put("name", n);
                    } catch (JSONException ignored) { }
                    save();
                    title.setText(a.optString("name"));
                })
                .show();
    }

    private void confirmDelete() {
        String id = active;
        dialog()
                .setMessage("刪除「" + find(id).optString("name") + "」？本程式裡的登入狀態會被清除。")
                .setNegativeButton("取消", null)
                .setPositiveButton("刪除", (d, w) -> delete(id))
                .show();
    }

    private void delete(String id) {
        WebView w = ensureView(id);
        Profile p = WebViewCompat.getProfile(w);
        p.getCookieManager().removeAllCookies(null);
        p.getCookieManager().flush();
        p.getWebStorage().deleteAllData();
        w.clearCache(true);
        stopProbe(id);
        destroyView(id);
        darkById.remove(id);
        for (int i = 0; i < accounts.length(); i++) {
            if (accounts.optJSONObject(i).optString("id").equals(id)) { accounts.remove(i); break; }
        }
        // 本次執行中用過的 Profile 不能立刻刪除，下次啟動時再刪
        Set<String> pending = new HashSet<>(prefs.getStringSet("pending", Collections.emptySet()));
        pending.add("acct-" + id);
        prefs.edit().putStringSet("pending", pending).apply();
        active = "";
        save();
        if (accounts.length() == 0) addAccount();
        else select(accounts.optJSONObject(0).optString("id"));
    }

    private void deletePendingProfiles() {
        for (String name : prefs.getStringSet("pending", Collections.emptySet())) {
            try { ProfileStore.getInstance().deleteProfile(name); } catch (IllegalStateException ignored) { }
        }
        prefs.edit().remove("pending").apply();
    }

    /* ---------- 帳號頁面 ---------- */
    @SuppressLint("SetJavaScriptEnabled")
    private WebView ensureView(String id) {
        WebView existing = views.get(id);
        if (existing != null) return existing;
        WebView w = new WebView(this);
        WebViewCompat.setProfile(w, "acct-" + id); // 必須在任何其他操作之前
        CookieManager cookies = WebViewCompat.getProfile(w).getCookieManager();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(w, true);

        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setUserAgentString(s.getUserAgentString().replace("; wv", "").replace("Version/4.0 ", ""));
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true); // 與電腦版一致：允許網頁自己開子視窗

        // 只有 muse.ai 的頁面能把資料傳回程式
        WebViewCompat.addWebMessageListener(w, "agentdockBridge", Collections.singleton(HOME),
                (view, message, origin, isMainFrame, reply) -> {
                    if (isMainFrame) onMessage(id, message.getData());
                });

        w.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (isPageScheme(u)) return false;
                if (req.hasGesture() && !"intent".equals(u.getScheme())) open(new Intent(Intent.ACTION_VIEW, u));
                return true;
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
                if (id.equals(active) && !urlBar.hasFocus()) urlBar.setText(url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!isMuse(url)) return;
                loaded.add(id);
                view.evaluateJavascript(THEME_WATCHER, null);
                view.postDelayed(() -> {
                    if (views.get(id) == view && waitingQuota.contains(id)) run(view, "quota");
                }, 3500);
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                destroyView(id);
                if (id.equals(active)) stage.post(() -> select(id));
                return true;
            }
        });
        w.setWebChromeClient(chromeClient(id));
        w.setDownloadListener((url, ua, disposition, mime, length) -> {
            if (!url.startsWith("http")) { toast("這種下載方式暫不支援"); return; }
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            String cookie = cookies.getCookie(url);
            if (cookie != null) r.addRequestHeader("Cookie", cookie);
            r.addRequestHeader("User-Agent", ua);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            try {
                r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, URLUtil.guessFileName(url, disposition, mime));
                ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
                toast("開始下載");
            } catch (RuntimeException e) {
                toast("下載失敗：" + e.getMessage());
            }
        });

        stage.addView(w, new FrameLayout.LayoutParams(-1, -1));
        views.put(id, w);
        w.loadUrl(HOME);
        return w;
    }

    private static boolean isPageScheme(Uri u) {
        String s = u.getScheme();
        return "http".equals(s) || "https".equals(s) || "about".equals(s) || "blob".equals(s) || "data".equals(s);
    }

    private WebChromeClient chromeClient(String id) {
        return new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    startActivityForResult(pickIntent(params), PICK_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message result) {
                WebView popup = newPopup(id);
                ((WebView.WebViewTransport) result.obj).setWebView(popup);
                result.sendToTarget();
                return true;
            }

            @Override
            public void onCloseWindow(WebView window) {
                closePopup(window);
            }
        };
    }

    /** 網頁開的子視窗：蓋在該帳號頁面上，用同一份登入資料，按返回關閉。 */
    @SuppressLint("SetJavaScriptEnabled")
    private WebView newPopup(String id) {
        WebView w = new WebView(this);
        WebViewCompat.setProfile(w, "acct-" + id);
        WebViewCompat.getProfile(w).getCookieManager().setAcceptThirdPartyCookies(w, true);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setUseWideViewPort(true);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setUserAgentString(s.getUserAgentString().replace("; wv", "").replace("Version/4.0 ", ""));
        w.setBackgroundColor(Color.WHITE);
        w.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return !isPageScheme(req.getUrl());
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                closePopup(view);
                return true;
            }
        });
        w.setWebChromeClient(chromeClient(id));
        w.setTag(id);
        popups.add(w);
        stage.addView(w, new FrameLayout.LayoutParams(-1, -1));
        if (!id.equals(active)) w.setVisibility(View.INVISIBLE);
        return w;
    }

    private void closePopup(WebView w) {
        if (!popups.remove(w)) return;
        stage.removeView(w);
        stage.post(w::destroy); // 可能正從它自己的回呼裡呼叫
    }

    private WebView topPopup() {
        for (int i = popups.size() - 1; i >= 0; i--) {
            if (active.equals(popups.get(i).getTag())) return popups.get(i);
        }
        return null;
    }

    private void destroyView(String id) {
        for (WebView p : new ArrayList<>(popups)) {
            if (id.equals(p.getTag())) closePopup(p);
        }
        WebView w = views.remove(id);
        loaded.remove(id);
        if (w == null) return;
        ((ViewGroup) w.getParent()).removeView(w);
        w.destroy();
    }

    private static boolean isMuse(String url) {
        if (url == null) return false;
        Uri u = Uri.parse(url);
        return "https".equals(u.getScheme()) && "muse.ai".equals(u.getHost());
    }

    private void run(WebView w, String method) {
        if (isMuse(w.getUrl())) w.evaluateJavascript(museScript + "\nwindow.__agentdock." + method + "();", null);
    }

    /* ---------- 額度：只有按下「額度」才會查詢 ---------- */
    private void queryQuota() {
        for (int i = 0; i < accounts.length(); i++) {
            String id = accounts.optJSONObject(i).optString("id");
            waitingQuota.add(id);
            WebView w = views.get(id);
            if (w == null) {
                ensureView(id).setVisibility(View.INVISIBLE); // 載入完成後查詢
            } else if (loaded.contains(id) && isMuse(w.getUrl())) {
                run(w, "quota");
            } else {
                w.loadUrl(HOME);
            }
            stage.postDelayed(() -> {
                if (waitingQuota.contains(id)) setQuota(id, failure("查詢逾時，請開啟該帳號確認已登入"));
            }, 45000);
        }
        renderList();
    }

    private static JSONObject failure(String message) {
        try {
            return new JSONObject().put("ok", false).put("error", message);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private void setQuota(String id, JSONObject quota) {
        waitingQuota.remove(id);
        JSONObject a = find(id);
        if (a == null) return;
        try {
            a.put("quota", quota.put("at", System.currentTimeMillis()));
        } catch (JSONException ignored) { }
        save();
        renderList();
    }

    private void onMessage(String id, String json) {
        JSONObject a = find(id);
        if (a == null || json == null) return;
        try {
            JSONObject m = new JSONObject(json);
            JSONObject data = m.getJSONObject("data");
            if ("theme".equals(m.optString("type"))) {
                darkById.put(id, data.optBoolean("dark"));
                if (id.equals(active)) setDark(data.optBoolean("dark"));
                return;
            }
            if ("quota".equals(m.optString("type"))) {
                if (waitingQuota.contains(id)) setQuota(id, data);
                return;
            }
            String name = data.optString("name");
            String email = data.optString("email");
            String avatar = data.optString("avatar");
            if (!email.isEmpty()) a.put("email", email);
            if (!(name + email).isEmpty()) a.put("name", name.isEmpty() ? email : name);
            if (!avatar.isEmpty()) a.put("avatar", avatar);
            else if (data.optString("avatarSrc").startsWith("https://")) fetchAvatar(id, data.optString("avatarSrc"));
            save();
            if (!name.isEmpty() && (!avatar.isEmpty() || !data.optString("avatarSrc").isEmpty())) {
                stopProbe(id);
                toast("已讀取名稱和頭像");
            }
            if (id.equals(active)) title.setText(a.optString("name"));
            if (drawer.getVisibility() == View.VISIBLE) renderList();
        } catch (JSONException ignored) { }
    }

    /** 頭像常被跨域擋住頁面內 fetch，改由程式用該帳號的 Cookie 下載。 */
    private void fetchAvatar(String id, String src) {
        WebView w = views.get(id);
        if (w == null) return;
        String cookie = WebViewCompat.getProfile(w).getCookieManager().getCookie(src);
        new Thread(() -> {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(src).openConnection();
                c.setInstanceFollowRedirects(false); // 避免 Cookie 被帶到別的網域
                c.setConnectTimeout(10000);
                c.setReadTimeout(10000);
                if (cookie != null) c.setRequestProperty("Cookie", cookie);
                if (c.getResponseCode() != 200) return;
                byte[] bytes;
                try (InputStream in = c.getInputStream()) { bytes = readAll(in, 2 * 1024 * 1024); }
                Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (bmp == null) return;
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                Bitmap.createScaledBitmap(bmp, 192, 192, true).compress(Bitmap.CompressFormat.PNG, 100, out);
                String data = "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                runOnUiThread(() -> {
                    JSONObject a = find(id);
                    if (a == null) return;
                    try { a.put("avatar", data); } catch (JSONException ignored) { }
                    save();
                    if (drawer.getVisibility() == View.VISIBLE) renderList();
                });
            } catch (IOException ignored) { }
        }).start();
    }

    /* ---------- 系統事件 ---------- */
    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == PICK_AVATAR) {
            if (result == RESULT_OK && data != null && data.getData() != null) setAvatar(data.getData());
            return;
        }
        if (request != PICK_FILE || fileCallback == null) return;
        Uri[] picked = pickedFiles(result, data);
        fileCallback.onReceiveValue(picked);
        fileCallback = null;
        if (result == RESULT_OK && picked == null) toast("沒有取得檔案，請換一個選擇方式（例如「檔案管理」）");
    }

    private static Intent pickIntent(WebChromeClient.FileChooserParams params) {
        List<String> types = new ArrayList<>();
        for (String accept : params.getAcceptTypes()) {
            for (String t : accept.split(",")) {
                t = t.trim();
                if (t.startsWith(".")) t = MimeTypeMap.getSingleton().getMimeTypeFromExtension(t.substring(1).toLowerCase(Locale.ROOT));
                if (t != null && t.contains("/")) types.add(t);
            }
        }
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(types.size() == 1 ? types.get(0) : "*/*");
        if (types.size() > 1) i.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
        if (params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
            i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        return i;
    }

    /** 有些相簿把結果放在 ClipData 而不是 data，系統預設的解析會漏掉。 */
    private static Uri[] pickedFiles(int result, Intent data) {
        if (result != RESULT_OK || data == null) return null;
        ClipData clip = data.getClipData();
        if (clip != null && clip.getItemCount() > 0) {
            List<Uri> uris = new ArrayList<>();
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri u = clip.getItemAt(i).getUri();
                if (u != null) uris.add(u);
            }
            if (!uris.isEmpty()) return uris.toArray(new Uri[0]);
        }
        return data.getData() == null ? null : new Uri[] {data.getData()};
    }

    @Override
    public void onBackPressed() {
        WebView w = views.get(active);
        if (drawer != null && drawer.getVisibility() == View.VISIBLE) showDrawer(false);
        else if (urlBar != null && urlBar.getVisibility() == View.VISIBLE) urlBar.setVisibility(View.GONE);
        else if (topPopup() != null) {
            WebView p = topPopup();
            if (p.canGoBack()) p.goBack();
            else closePopup(p);
        }
        else if (w != null && w.canGoBack()) w.goBack();
        else moveTaskToBack(true);
    }

    @Override
    protected void onPause() {
        for (WebView w : views.values()) WebViewCompat.getProfile(w).getCookieManager().flush();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        for (String id : probes.keySet().toArray(new String[0])) stopProbe(id);
        for (String id : views.keySet().toArray(new String[0])) destroyView(id);
        super.onDestroy();
    }

    /* ---------- 小工具 ---------- */
    private void open(Intent i) {
        try { startActivity(i); } catch (ActivityNotFoundException | SecurityException e) { toast("找不到可開啟的應用程式"); }
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            return new String(readAll(in, 1024 * 1024), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static byte[] readAll(InputStream in, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        for (int n; (n = in.read(buf)) > 0; ) {
            out.write(buf, 0, n);
            if (out.size() > max) throw new IOException("too large");
        }
        return out.toByteArray();
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_SHORT).show(); }

    private LinearLayout column() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    private LinearLayout row() {
        LinearLayout l = new LinearLayout(this);
        l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        return t;
    }

    private TextView button(String s, View.OnClickListener click) {
        TextView b = text(s, 14, fg());
        b.setGravity(Gravity.CENTER);
        b.setMinWidth(dp(40));
        b.setMinHeight(dp(34));
        b.setPadding(dp(8), 0, dp(8), 0);
        b.setClickable(true);
        b.setOnClickListener(click);
        buttons.add(b);
        return b;
    }

    /** 剩餘額度指示條，顏色門檻與電腦版一致。 */
    private View quotaBar(int remaining) {
        LinearLayout track = row();
        track.setBackgroundColor(0x40808080);
        View fill = new View(this);
        fill.setBackgroundColor(remaining <= 10 ? 0xFFDC2626 : remaining <= 30 ? 0xFFD97706 : 0xFF16A34A);
        track.setWeightSum(100);
        track.addView(fill, new LinearLayout.LayoutParams(0, -1, remaining));
        return track;
    }

    private LinearLayout.LayoutParams barLayout() {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, dp(4));
        p.setMargins(0, dp(2), 0, dp(2));
        return p;
    }

    private LinearLayout.LayoutParams barButton() {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-2, -1);
        p.setMargins(dp(3), dp(3), dp(3), dp(3));
        return p;
    }

    private LinearLayout.LayoutParams wide() {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
        p.setMargins(0, dp(6), 0, dp(6));
        return p;
    }

    private TextView line(String s, int sp, int color) {
        TextView t = text(s, sp, color);
        t.setSingleLine();
        t.setEllipsize(TextUtils.TruncateAt.END);
        return t;
    }

    /* ---------- 深淺色：跟著目前帳號的 Muse 頁面 ---------- */
    private int bg() { return dark ? 0xFF141414 : Color.WHITE; }

    private int fg() { return dark ? 0xFFEDEDED : 0xFF111111; }

    private void setDark(boolean value) {
        if (dark == value) return;
        dark = value;
        prefs.edit().putBoolean("dark", value).apply();
        applyTheme();
    }

    private void applyTheme() {
        main.setBackgroundColor(bg());
        drawer.setBackgroundColor(bg());
        title.setTextColor(fg());
        urlBar.setTextColor(fg());
        urlBar.setBackgroundColor(bg());
        brand.setTextColor(fg());
        for (TextView b : buttons) {
            b.setTextColor(fg());
            GradientDrawable shape = new GradientDrawable();
            shape.setCornerRadius(dp(8));
            shape.setColor(dark ? 0xFF2A2A2A : 0xFFEDEEF0);
            b.setBackground(shape);
        }
        getWindow().setStatusBarColor(bg());
        getWindow().setNavigationBarColor(bg());
        int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        getWindow().getDecorView().setSystemUiVisibility(dark ? 0 : light);
        if (drawer.getVisibility() == View.VISIBLE) renderList();
    }

    private AlertDialog.Builder dialog() {
        return new AlertDialog.Builder(this, dark
                ? android.R.style.Theme_DeviceDefault_Dialog_Alert
                : android.R.style.Theme_DeviceDefault_Light_Dialog_Alert);
    }

    /* ---------- 背景讀取名稱和頭像 ---------- */
    /** 手機版網頁上看不到名稱和頭像，所以在背景用電腦版版面讀一次，讀到或超時後就關掉。 */
    @SuppressLint("SetJavaScriptEnabled")
    private void startProbe(String id) {
        if (probes.containsKey(id) || find(id) == null) return;
        WebView w = new WebView(this);
        WebViewCompat.setProfile(w, "acct-" + id);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setUseWideViewPort(true);
        s.setUserAgentString(s.getUserAgentString()
                .replaceFirst("\\(Linux; Android[^)]*\\)", "(X11; Linux x86_64)")
                .replace("Version/4.0 ", "").replace(" Mobile", ""));
        WebViewCompat.addWebMessageListener(w, "agentdockBridge", Collections.singleton(HOME),
                (view, message, origin, isMainFrame, reply) -> {
                    if (isMainFrame) onMessage(id, message.getData());
                });
        w.setWebViewClient(new WebViewClient() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                stopProbe(id);
                return true;
            }
        });
        w.setVisibility(View.INVISIBLE);
        stage.addView(w, 0, new FrameLayout.LayoutParams(dp(1280), dp(900)));
        probes.put(id, w);
        w.loadUrl(HOME);
        for (int i = 1; i <= 5; i++) {
            stage.postDelayed(() -> { if (probes.get(id) == w) run(w, "identity"); }, i * 5000L);
        }
        stage.postDelayed(() -> {
            if (probes.get(id) != w) return;
            stopProbe(id);
            toast("沒有讀到完整資料，可用「改名」「從相簿選頭像」手動設定");
        }, 30000);
    }

    private void stopProbe(String id) {
        WebView w = probes.remove(id);
        if (w == null) return;
        stage.removeView(w);
        stage.post(w::destroy); // 延後銷毀：可能正從它的訊息回呼裡呼叫
    }

    private GradientDrawable circle(int color) {
        GradientDrawable d = new GradientDrawable();
        d.setShape(GradientDrawable.OVAL);
        d.setColor(color);
        return d;
    }
}
