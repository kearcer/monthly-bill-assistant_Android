package com.kearcer.monthlybill;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * 月度账单助手 —— 原生外壳。
 * 业务界面（由微信小程序源码编译得到）运行在 WebView 中，账单数据保存在应用私有的 SharedPreferences，
 * 不申请网络权限，所有数据只留在本机。
 */
public class MainActivity extends Activity {
    private static final String APP_HOST = "appassets.local";
    private static final String START_URL = "https://" + APP_HOST + "/www/index.html";
    private static final int REQ_SAVE_TEXT = 1001;
    private static final int REQ_PICK_TEXT = 1002;
    private static final int REQ_PERM_STORAGE = 1003;
    private static final int REQ_PICK_PDF = 1004;

    private WebView webView;
    private SharedPreferences prefs;

    private String pendingSaveContent;
    private String pendingSaveCb;
    private String pendingPickCb;
    private String pendingPdfCb;
    private String pendingImgB64;
    private String pendingImgName;
    private String pendingImgCb;
    private volatile String lastPickedText = "";
    private volatile String pendingExternalImport = "";
    private volatile String pendingExternalPdf = "";
    private volatile boolean jsReady = false;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("mba_store", MODE_PRIVATE);

        webView = new WebView(this);
        webView.setBackgroundColor(0xFFF4F7FC);
        webView.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMediaPlaybackRequiresUserGesture(true);

        webView.addJavascriptInterface(new Bridge(), "NativeBridge");
        webView.setWebViewClient(new AssetClient());
        webView.loadUrl(START_URL);
        handleIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    @Override
    protected void onPause() {
        super.onPause();
        evalJs("window.__wxOnHide && window.__wxOnHide()");
    }

    @Override
    protected void onResume() {
        super.onResume();
        evalJs("window.__wxOnShow && window.__wxOnShow()");
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript("(function(){return window.__wxBack ? window.__wxBack() : false;})()", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (!"true".equals(value)) {
                    MainActivity.super.onBackPressed();
                }
            }
        });
    }

    /* ------------------------------------------------------------------ JS helpers */
    private void evalJs(final String js) {
        if (webView == null) return;
        webView.post(new Runnable() {
            @Override
            public void run() {
                if (webView != null) webView.evaluateJavascript(js, null);
            }
        });
    }

    private void callback(String cbId, JSONObject payload) {
        evalJs("window.__nativeCb(" + JSONObject.quote(cbId) + "," + JSONObject.quote(payload.toString()) + ")");
    }

    private void callbackOk(String cbId) {
        JSONObject o = new JSONObject();
        try { o.put("ok", true); } catch (Exception ignored) { }
        callback(cbId, o);
    }

    private void callbackFail(String cbId, String error) {
        JSONObject o = new JSONObject();
        try { o.put("ok", false); o.put("error", error); } catch (Exception ignored) { }
        callback(cbId, o);
    }

    /* ------------------------------------------------------------------ activity results */
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_SAVE_TEXT) {
            final String cb = pendingSaveCb;
            final String content = pendingSaveContent;
            pendingSaveCb = null;
            pendingSaveContent = null;
            if (cb == null) return;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                callbackFail(cb, "cancel");
                return;
            }
            final Uri uri = data.getData();
            new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        OutputStream os = getContentResolver().openOutputStream(uri, "wt");
                        if (os == null) throw new Exception("无法写入文件");
                        try {
                            os.write(content.getBytes("UTF-8"));
                            os.flush();
                        } finally {
                            os.close();
                        }
                        callbackOk(cb);
                    } catch (Exception e) {
                        callbackFail(cb, String.valueOf(e.getMessage()));
                    }
                }
            }).start();
        } else if (requestCode == REQ_PICK_TEXT) {
            final String cb = pendingPickCb;
            pendingPickCb = null;
            if (cb == null) return;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                callbackFail(cb, "cancel");
                return;
            }
            final Uri uri = data.getData();
            new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        String name = "file.txt";
                        Cursor c = getContentResolver().query(uri, null, null, null, null);
                        if (c != null) {
                            try {
                                if (c.moveToFirst()) {
                                    int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                                    if (i >= 0) name = c.getString(i);
                                }
                            } finally {
                                c.close();
                            }
                        }
                        String text = readTextFromUri(uri);
                        lastPickedText = text;
                        JSONObject o = new JSONObject();
                        o.put("ok", true);
                        o.put("name", name);
                        o.put("hasText", true);
                        callback(cb, o);
                    } catch (Exception e) {
                        callbackFail(cb, String.valueOf(e.getMessage()));
                    }
                }
            }).start();
        } else if (requestCode == REQ_PICK_PDF) {
            final String cb = pendingPdfCb;
            pendingPdfCb = null;
            if (cb == null) return;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                callbackFail(cb, "cancel");
                return;
            }
            final Uri uri = data.getData();
            new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        String name = queryDisplayName(uri, "statement.pdf");
                        byte[] bytes = readBytesFromUri(uri);
                        String payload;
                        if (isPdfBytes(bytes)) {
                            payload = PdfTextExtractor.extractStructuredJson(bytes);
                        } else {
                            String txt = new String(bytes, "UTF-8");
                            if (txt.length() > 0 && txt.charAt(0) == '\uFEFF') txt = txt.substring(1);
                            JSONObject raw = new JSONObject();
                            raw.put("text", txt);
                            payload = raw.toString();
                        }
                        lastPickedText = payload;
                        JSONObject o = new JSONObject();
                        o.put("ok", true);
                        o.put("name", name);
                        o.put("hasText", true);
                        callback(cb, o);
                    } catch (Exception e) {
                        callbackFail(cb, String.valueOf(e.getMessage()));
                    }
                }
            }).start();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_PERM_STORAGE) {
            String b64 = pendingImgB64, name = pendingImgName, cb = pendingImgCb;
            pendingImgB64 = null;
            pendingImgName = null;
            pendingImgCb = null;
            if (cb == null) return;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                writeImage(b64, name, cb);
            } else {
                callbackFail(cb, "auth deny");
            }
        }
    }

    /* ------------------------------------------------------------------ 外部打开/分享备份或 PDF 流水直接导入 */
    private String queryDisplayName(Uri uri, String fallback) {
        Cursor c = getContentResolver().query(uri, null, null, null, null);
        if (c != null) {
            try {
                if (c.moveToFirst()) {
                    int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (i >= 0) {
                        String n = c.getString(i);
                        if (n != null && !n.isEmpty()) return n;
                    }
                }
            } finally {
                c.close();
            }
        }
        return fallback;
    }

    private byte[] readBytesFromUri(Uri uri) throws Exception {
        InputStream is = getContentResolver().openInputStream(uri);
        if (is == null) throw new Exception("无法读取文件");
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        try {
            byte[] buf = new byte[16384];
            int n, total = 0;
            while ((n = is.read(buf)) > 0) {
                total += n;
                if (total > 30 * 1024 * 1024) throw new Exception("文件过大（超过 30MB）");
                bos.write(buf, 0, n);
            }
        } finally {
            is.close();
        }
        return bos.toByteArray();
    }

    private static boolean isPdfBytes(byte[] b) {
        if (b == null || b.length < 5) return false;
        for (int i = 0; i < Math.min(b.length - 4, 1024); i++) {
            if (b[i] == '%' && b[i + 1] == 'P' && b[i + 2] == 'D' && b[i + 3] == 'F' && b[i + 4] == '-') return true;
        }
        return false;
    }

    private String readTextFromUri(Uri uri) throws Exception {
        String text = new String(readBytesFromUri(uri), "UTF-8");
        if (text.length() > 0 && text.charAt(0) == '\uFEFF') text = text.substring(1);
        return text;
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            final Uri uri = intent.getData();
            if (uri == null) return;
            intent.setData(null);
            loadExternalUri(uri);
        } else if (Intent.ACTION_SEND.equals(action)) {
            Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            String extraText = intent.getStringExtra(Intent.EXTRA_TEXT);
            intent.removeExtra(Intent.EXTRA_STREAM);
            intent.removeExtra(Intent.EXTRA_TEXT);
            if (stream != null) {
                loadExternalUri(stream);
            } else if (extraText != null && !extraText.trim().isEmpty()) {
                pendingExternalImport = extraText;
                notifyExternalImportIfReady();
            }
        }
    }

    private void loadExternalUri(final Uri uri) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    byte[] bytes = readBytesFromUri(uri);
                    if (isPdfBytes(bytes)) {
                        pendingExternalPdf = PdfTextExtractor.extractStructuredJson(bytes);
                        notifyExternalImportIfReady();
                    } else {
                        String text = new String(bytes, "UTF-8");
                        if (text.length() > 0 && text.charAt(0) == '\uFEFF') text = text.substring(1);
                        if (!text.trim().isEmpty()) {
                            pendingExternalImport = text;
                            notifyExternalImportIfReady();
                        }
                    }
                } catch (final Exception e) {
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            Toast.makeText(MainActivity.this, "读取文件失败：" + e.getMessage(), Toast.LENGTH_LONG).show();
                        }
                    });
                }
            }
        }).start();
    }

    private void notifyExternalImportIfReady() {
        if (!jsReady) return;
        if (pendingExternalPdf != null && !pendingExternalPdf.isEmpty()) {
            evalJs("window.__wxOnExternalPdf && window.__wxOnExternalPdf()");
        }
        if (pendingExternalImport != null && !pendingExternalImport.isEmpty()) {
            evalJs("window.__wxOnExternalImport && window.__wxOnExternalImport()");
        }
    }

    /* ------------------------------------------------------------------ 保存图片到相册 */
    private void writeImage(final String b64, final String name, final String cb) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                    if (Build.VERSION.SDK_INT >= 29) {
                        ContentValues v = new ContentValues();
                        v.put(MediaStore.Images.Media.DISPLAY_NAME, name);
                        v.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                        v.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/月度账单助手");
                        v.put(MediaStore.Images.Media.IS_PENDING, 1);
                        Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                        if (uri == null) throw new Exception("无法创建图片文件");
                        OutputStream os = getContentResolver().openOutputStream(uri);
                        if (os == null) throw new Exception("无法写入图片");
                        try {
                            os.write(bytes);
                            os.flush();
                        } finally {
                            os.close();
                        }
                        v.clear();
                        v.put(MediaStore.Images.Media.IS_PENDING, 0);
                        getContentResolver().update(uri, v, null, null);
                    } else {
                        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "月度账单助手");
                        if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建目录");
                        File f = new File(dir, name);
                        FileOutputStream os = new FileOutputStream(f);
                        try {
                            os.write(bytes);
                            os.flush();
                        } finally {
                            os.close();
                        }
                        MediaScannerConnection.scanFile(MainActivity.this, new String[]{f.getAbsolutePath()}, new String[]{"image/png"}, null);
                    }
                    callbackOk(cb);
                } catch (Exception e) {
                    callbackFail(cb, String.valueOf(e.getMessage()));
                }
            }
        }).start();
    }

    /* ------------------------------------------------------------------ WebView 加载本地资源 */
    private class AssetClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri != null && APP_HOST.equals(uri.getHost())) {
                String path = uri.getPath();
                if (path != null && path.startsWith("/")) path = path.substring(1);
                if (path == null || path.isEmpty()) path = "www/index.html";
                try {
                    InputStream is = AppUpdater.openPatchedAssetIfPresent(MainActivity.this, path);
                    if (is == null) is = getAssets().open(path);
                    String mime = mimeOf(path);
                    String enc = (mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json")) ? "UTF-8" : null;
                    return new WebResourceResponse(mime, enc, is);
                } catch (Exception e) {
                    return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null);
                }
            }
            return super.shouldInterceptRequest(view, request);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            return uri == null || !APP_HOST.equals(uri.getHost()); // 不允许跳转到外部网页
        }

        private String mimeOf(String path) {
            String p = path.toLowerCase();
            if (p.endsWith(".html")) return "text/html";
            if (p.endsWith(".css")) return "text/css";
            if (p.endsWith(".js")) return "application/javascript";
            if (p.endsWith(".json")) return "application/json";
            if (p.endsWith(".png")) return "image/png";
            if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
            if (p.endsWith(".svg")) return "image/svg+xml";
            return "application/octet-stream";
        }
    }

    /* ------------------------------------------------------------------ JS <-> 原生桥 */
    private class Bridge {
        @JavascriptInterface
        public String getAllStorage() {
            JSONObject o = new JSONObject();
            try {
                for (Map.Entry<String, ?> e : prefs.getAll().entrySet()) {
                    if (e.getValue() instanceof String) o.put(e.getKey(), e.getValue());
                }
            } catch (Exception ignored) { }
            return o.toString();
        }

        @JavascriptInterface
        public void setItem(String key, String value) {
            prefs.edit().putString(key, value).commit();
        }

        @JavascriptInterface
        public void removeItem(String key) {
            prefs.edit().remove(key).commit();
        }

        @JavascriptInterface
        public String consumePickedText() {
            String t = lastPickedText;
            lastPickedText = "";
            return t != null ? t : "";
        }

        @JavascriptInterface
        public String consumeExternalImport() {
            String t = pendingExternalImport;
            pendingExternalImport = "";
            return t != null ? t : "";
        }

        @JavascriptInterface
        public String consumeExternalPdf() {
            String t = pendingExternalPdf;
            pendingExternalPdf = "";
            return t != null ? t : "";
        }

        @JavascriptInterface
        public void pickPdfFile(final String cbId) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        pendingPdfCb = cbId;
                        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                        i.addCategory(Intent.CATEGORY_OPENABLE);
                        i.setType("application/pdf");
                        i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/pdf", "text/plain"});
                        startActivityForResult(i, REQ_PICK_PDF);
                    } catch (Exception e) {
                        pendingPdfCb = null;
                        callbackFail(cbId, String.valueOf(e.getMessage()));
                    }
                }
            });
        }

        @JavascriptInterface
        public void copyText(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("月度账单助手", text));
                }
            });
        }

        @JavascriptInterface
        public String pasteText() {
            final String[] out = new String[]{""};
            final CountDownLatch latch = new CountDownLatch(1);
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                        if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null && cm.getPrimaryClip().getItemCount() > 0) {
                            CharSequence t = cm.getPrimaryClip().getItemAt(0).coerceToText(MainActivity.this);
                            if (t != null) out[0] = t.toString();
                        }
                    } catch (Exception ignored) {
                    } finally {
                        latch.countDown();
                    }
                }
            });
            try { latch.await(3, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
            return out[0];
        }

        @JavascriptInterface
        public void saveTextFile(final String name, final String content, final String cbId) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        pendingSaveContent = content;
                        pendingSaveCb = cbId;
                        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                        i.addCategory(Intent.CATEGORY_OPENABLE);
                        i.setType("text/plain");
                        i.putExtra(Intent.EXTRA_TITLE, name);
                        startActivityForResult(i, REQ_SAVE_TEXT);
                    } catch (Exception e) {
                        pendingSaveCb = null;
                        callbackFail(cbId, String.valueOf(e.getMessage()));
                    }
                }
            });
        }

        @JavascriptInterface
        public void pickTextFile(final String cbId) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        pendingPickCb = cbId;
                        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                        i.addCategory(Intent.CATEGORY_OPENABLE);
                        i.setType("*/*");
                        startActivityForResult(i, REQ_PICK_TEXT);
                    } catch (Exception e) {
                        pendingPickCb = null;
                        callbackFail(cbId, String.valueOf(e.getMessage()));
                    }
                }
            });
        }

        @JavascriptInterface
        public void saveImage(final String b64, final String name, final String cbId) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                        pendingImgB64 = b64;
                        pendingImgName = name;
                        pendingImgCb = cbId;
                        requestPermissions(new String[]{android.Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_PERM_STORAGE);
                    } else {
                        writeImage(b64, name, cbId);
                    }
                }
            });
        }

        @JavascriptInterface
        public void openAppSettings() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        i.setData(Uri.parse("package:" + getPackageName()));
                        startActivity(i);
                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "请在系统设置中打开应用权限", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }

        @JavascriptInterface
        public String getAppVersion() {
            return AppUpdater.getInstalledVersion(MainActivity.this).toString();
        }

        @JavascriptInterface
        public void checkAppUpdate(final String owner, final String repo, final String cbId) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    JSONObject res = AppUpdater.checkLatestRelease(MainActivity.this, owner, repo);
                    callback(cbId, res);
                }
            }).start();
        }

        @JavascriptInterface
        public void startWebPatchUpdate(final String patchUrl, final String patchVersion, final int patchCode) {
            AppUpdater.downloadAndApplyPatch(MainActivity.this, patchUrl, patchVersion, patchCode, new AppUpdater.ProgressCallback() {
                @Override
                public void onProgress(int percent, long downloadedBytes, long totalBytes) {
                    JSONObject o = new JSONObject();
                    try { o.put("percent", percent); o.put("downloaded", downloadedBytes); o.put("total", totalBytes); } catch (Exception ignored) { }
                    evalJs("window.__onUpdateProgress && window.__onUpdateProgress(" + JSONObject.quote(o.toString()) + ")");
                }

                @Override
                public void onDone(boolean ok, String message) {
                    JSONObject o = new JSONObject();
                    try { o.put("ok", ok); o.put("message", message); } catch (Exception ignored) { }
                    evalJs("window.__onUpdateDone && window.__onUpdateDone(" + JSONObject.quote(o.toString()) + ")");
                }
            });
        }

        @JavascriptInterface
        public void startApkUpdate(final String apkUrl) {
            AppUpdater.downloadAndInstall(MainActivity.this, apkUrl, new AppUpdater.ProgressCallback() {
                @Override
                public void onProgress(int percent, long downloadedBytes, long totalBytes) {
                    JSONObject o = new JSONObject();
                    try { o.put("percent", percent); o.put("downloaded", downloadedBytes); o.put("total", totalBytes); } catch (Exception ignored) { }
                    evalJs("window.__onUpdateProgress && window.__onUpdateProgress(" + JSONObject.quote(o.toString()) + ")");
                }

                @Override
                public void onDone(boolean ok, String message) {
                    JSONObject o = new JSONObject();
                    try { o.put("ok", ok); o.put("message", message); } catch (Exception ignored) { }
                    evalJs("window.__onUpdateDone && window.__onUpdateDone(" + JSONObject.quote(o.toString()) + ")");
                }
            });
        }

        @JavascriptInterface
        public void reloadWebView() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (webView != null) {
                        webView.clearCache(true);
                        webView.loadUrl(START_URL);
                    }
                }
            });
        }

        @JavascriptInterface
        public boolean clearWebPatch() {
            return AppUpdater.clearActivePatch(MainActivity.this);
        }

        @JavascriptInterface
        public void onReady() {
            jsReady = true;
            notifyExternalImportIfReady();
        }
    }
}
