package com.infitac.n5;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Standalone Offline Android Host for INFI-TAC (Infinity N5.3 + ITS18 Harness).
 *  - Virtual HTTPS asset routing (zero external server required)
 *  - Raw PDF & multi-image staging to WebView for DeepSeek Native Vision / PDF direct parsing
 *  - Native PdfRenderer + Bundled ML Kit Chinese OCR strictly as offline fallback when no API key is set
 */
public class MainActivity extends Activity {

    private static final String VIRTUAL_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + VIRTUAL_HOST + "/index.html";
    private static final int FILE_CHOOSER_REQ = 4201;
    private static final int NATIVE_OCR_PICK_REQ = 4202;

    private static final class PickedMedia {
        final File file;
        final String fileName;
        final String mimeType;
        final String kind; // "pdf" | "image" | "text"

        PickedMedia(File file, String fileName, String mimeType, String kind) {
            this.file = file;
            this.fileName = fileName;
            this.mimeType = mimeType;
            this.kind = kind;
        }
    }

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private OcrLayoutEngine ocrEngine;
    private ExecutorService ocrExecutor;
    private AppUpdater appUpdater;
    private volatile File lastPickedPdfFile = null;
    private volatile String lastPickedPdfName = "list.pdf";
    private volatile List<PickedMedia> lastPickedMedia = Collections.emptyList();
    private long lastBackPressMs = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        ocrEngine = new OcrLayoutEngine();
        ocrExecutor = Executors.newSingleThreadExecutor();
        appUpdater = new AppUpdater(this, payload -> emitJsCall("window.__onAppUpdateEvent", payload));
        appUpdater.cleanupOldApks();

        Window win = getWindow();
        if (win != null) {
            win.setStatusBarColor(Color.parseColor("#0b1220"));
            win.setNavigationBarColor(Color.parseColor("#0b1220"));
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#080d17"));
        root.setFitsSystemWindows(true);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#080d17"));
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        root.addView(webView);
        setContentView(root);

        configureWebView(webView);

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(START_URL);
        }
    }

    private final class AndroidOcrBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public void pickAndScanDocument() {
            runOnUiThread(() -> openNativeDocumentPicker(NATIVE_OCR_PICK_REQ));
        }

        /**
         * Offline fallback triggered by JS ONLY when no DeepSeek API key is configured
         * (or user explicitly falls back offline) — runs bundled offline ML Kit OCR on the cached PDF.
         */
        @JavascriptInterface
        public void scanLastPickedPdf() {
            runOcrOnLastPickedMedia();
        }

        /**
         * Offline fallback triggered by JS ONLY when no DeepSeek API key is configured —
         * runs bundled offline ML Kit OCR across the staged PDF or image(s).
         */
        @JavascriptInterface
        public void scanLastPickedMedia() {
            runOcrOnLastPickedMedia();
        }

        /**
         * Open an external http(s) URL (e.g. DeepSeek Open Platform API Keys page)
         * in the device's system browser.
         */
        @JavascriptInterface
        public void openExternalUrl(String url) {
            if (url == null) return;
            final String trimmed = url.trim();
            if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) return;
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(trimmed));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "无法打开浏览器，请复制链接手动访问", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }

    private final class AndroidUpdaterBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public String getVersionInfo() {
            return appUpdater != null ? appUpdater.getVersionInfoJson() : "{}";
        }

        @JavascriptInterface
        public void startUpdateDownload(String candidatesJson, String versionTag, double expectedSize, String expectedSha256) {
            if (appUpdater != null) {
                long sizeLong = expectedSize > 0 ? (long) expectedSize : -1L;
                appUpdater.startDownload(candidatesJson, versionTag, sizeLong, expectedSha256);
            }
        }

        @JavascriptInterface
        public void cancelUpdateDownload() {
            if (appUpdater != null) {
                appUpdater.cancelDownload();
            }
        }

        @JavascriptInterface
        public void retryInstall() {
            if (appUpdater != null) {
                appUpdater.retryPendingInstall();
            }
        }
    }

    private void openNativeDocumentPicker(int reqCode) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                "application/pdf",
                "image/png",
                "image/jpeg",
                "image/webp",
                "image/*",
                "text/plain"
        });
        try {
            startActivityForResult(
                    Intent.createChooser(intent, "选择军表 PDF 或截图（支持多选）"),
                    reqCode
            );
        } catch (Exception e) {
            try {
                Intent fb = new Intent(Intent.ACTION_GET_CONTENT);
                fb.addCategory(Intent.CATEGORY_OPENABLE);
                fb.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                fb.setType("*/*");
                startActivityForResult(fb, reqCode);
            } catch (Exception e2) {
                Toast.makeText(this, "无法打开系统文件选择器", Toast.LENGTH_SHORT).show();
                if (reqCode == NATIVE_OCR_PICK_REQ) {
                    emitNativeOcrError("无法打开系统文件选择器");
                }
            }
        }
    }

    private void configureWebView(WebView wv) {
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setTextZoom(100);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        }

        wv.addJavascriptInterface(new AndroidOcrBridge(), "AndroidOcr");
        wv.addJavascriptInterface(new AndroidUpdaterBridge(), "AndroidUpdater");

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null || !VIRTUAL_HOST.equalsIgnoreCase(uri.getHost())) {
                    return null;
                }
                return serveAsset(uri.getPath());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && VIRTUAL_HOST.equalsIgnoreCase(uri.getHost())) {
                    return false;
                }
                if (uri != null && ("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme()))) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                        return true;
                    } catch (Exception ignored) {
                    }
                }
                return false;
            }
        });

        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams params
            ) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                openNativeDocumentPicker(FILE_CHOOSER_REQ);
                return true;
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                return super.onConsoleMessage(cm);
            }
        });
    }

    private void clearCachedPickedMedia() {
        List<PickedMedia> prev = lastPickedMedia;
        lastPickedMedia = Collections.emptyList();
        if (prev != null) {
            for (PickedMedia pm : prev) {
                if (pm.file != null && pm.file.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    pm.file.delete();
                }
            }
        }
        lastPickedPdfFile = null;
        lastPickedPdfName = "list.pdf";
    }

    private static String inferMediaKind(String fileName, String mimeType) {
        String lowerName = fileName == null ? "" : fileName.toLowerCase(Locale.ROOT);
        String lowerMime = mimeType == null ? "" : mimeType.toLowerCase(Locale.ROOT);
        if (lowerName.endsWith(".pdf") || lowerMime.contains("pdf")) return "pdf";
        if (lowerName.endsWith(".txt") || lowerMime.startsWith("text/")) return "text";
        return "image";
    }

    private static String normalizeMimeType(String fileName, String rawMime, String kind) {
        if (rawMime != null && !rawMime.trim().isEmpty() && !"*/*".equals(rawMime.trim())) {
            return rawMime.trim();
        }
        if ("pdf".equals(kind)) return "application/pdf";
        if ("text".equals(kind)) return "text/plain";
        String lower = fileName == null ? "" : fileName.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".webp")) return "image/webp";
        return "image/jpeg";
    }

    private void handleNativePickedUris(List<Uri> uris) {
        ocrExecutor.execute(() -> {
            try {
                if (uris == null || uris.isEmpty()) {
                    emitNativeOcrProgress("");
                    return;
                }
                emitNativeOcrProgress("正在读取所选文件（共 " + uris.size() + " 个）...");
                clearCachedPickedMedia();

                int limit = Math.min(uris.size(), 8);
                List<PickedMedia> staged = new ArrayList<>();
                JSONArray itemsJson = new JSONArray();
                long ts = System.currentTimeMillis();

                for (int i = 0; i < limit; i++) {
                    Uri uri = uris.get(i);
                    String fileName = OcrLayoutEngine.resolveDisplayName(MainActivity.this, uri);
                    String rawMime = getContentResolver().getType(uri);
                    String kind = inferMediaKind(fileName, rawMime);
                    String mimeType = normalizeMimeType(fileName, rawMime, kind);

                    File cached = new File(getCacheDir(), "infi_picked_" + ts + "_" + i + ("pdf".equals(kind) ? ".pdf" : ".bin"));
                    try (InputStream in = getContentResolver().openInputStream(uri);
                         FileOutputStream out = new FileOutputStream(cached)) {
                        if (in == null) throw new IllegalStateException("无法打开选中的文件：" + fileName);
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            out.write(buf, 0, n);
                        }
                    }

                    PickedMedia pm = new PickedMedia(cached, fileName, mimeType, kind);
                    staged.add(pm);
                    if ("pdf".equals(kind) && lastPickedPdfFile == null) {
                        lastPickedPdfFile = cached;
                        lastPickedPdfName = fileName;
                    }

                    JSONObject item = new JSONObject();
                    item.put("index", i);
                    item.put("kind", kind);
                    item.put("fileName", fileName);
                    item.put("mimeType", mimeType);
                    item.put("url", "https://" + VIRTUAL_HOST + "/__picked_media/" + i + "?t=" + ts);
                    itemsJson.put(item);
                }

                lastPickedMedia = staged;

                JSONObject payload = new JSONObject();
                payload.put("ok", true);
                payload.put("items", itemsJson);
                emitJsCall("window.__onNativeMediaPicked", payload.toString());
            } catch (Exception e) {
                String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                emitNativeOcrError("文件读取失败：" + msg);
            }
        });
    }

    private void runOcrOnLastPickedMedia() {
        ocrExecutor.execute(() -> {
            try {
                List<PickedMedia> items = lastPickedMedia;
                if (items == null || items.isEmpty()) {
                    emitNativeOcrError("未找到已选文件，请重新选择");
                    return;
                }
                StringBuilder combined = new StringBuilder();
                int totalPages = 0;
                String firstName = items.get(0).fileName;
                String method = "mlkit_ocr";

                for (int i = 0; i < items.size(); i++) {
                    PickedMedia pm = items.get(i);
                    if (pm.file == null || !pm.file.exists()) continue;
                    OcrLayoutEngine.ScanResult res;
                    if ("pdf".equals(pm.kind)) {
                        res = ocrEngine.scanPdfFile(pm.file, pm.fileName, this::emitNativeOcrProgress);
                        method = res.method;
                    } else if ("image".equals(pm.kind)) {
                        emitNativeOcrProgress("正在离线 OCR 识别第 " + (i + 1) + " / " + items.size() + " 张图...");
                        res = ocrEngine.scanImageFile(pm.file, pm.fileName, this::emitNativeOcrProgress);
                        method = res.method;
                    } else {
                        continue;
                    }
                    totalPages += res.pageCount;
                    if (res.text != null && !res.text.trim().isEmpty()) {
                        if (combined.length() > 0) combined.append("\n\n");
                        combined.append(res.text.trim());
                    }
                }
                emitNativeOcrResult(new OcrLayoutEngine.ScanResult(firstName, method, totalPages, combined.toString()));
            } catch (Exception e) {
                String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                emitNativeOcrError("离线 OCR 识别失败：" + msg);
            }
        });
    }

    private void emitNativeOcrResult(OcrLayoutEngine.ScanResult result) throws Exception {
        JSONObject obj = new JSONObject();
        obj.put("ok", true);
        obj.put("fileName", result.fileName);
        obj.put("method", result.method);
        obj.put("pageCount", result.pageCount);
        obj.put("text", result.text);
        emitJsCall("window.__onNativeOcrComplete", obj.toString());
    }

    private void emitNativeOcrProgress(String message) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("message", message);
            emitJsCall("window.__onNativeOcrProgress", obj.toString());
        } catch (Exception ignored) {
        }
    }

    private void emitNativeOcrError(String errorMsg) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("ok", false);
            obj.put("error", errorMsg);
            emitJsCall("window.__onNativeOcrComplete", obj.toString());
        } catch (Exception ignored) {
        }
    }

    private void emitJsCall(String fnName, String jsonPayload) {
        String quoted = JSONObject.quote(jsonPayload);
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript(
                        "if (typeof " + fnName + " === 'function') { " + fnName + "(JSON.parse(" + quoted + ")); }",
                        null
                );
            }
        });
    }

    private WebResourceResponse serveAsset(String rawPath) {
        String path = (rawPath == null || rawPath.isEmpty() || "/".equals(rawPath))
                ? "index.html"
                : rawPath.replaceFirst("^/+", "");

        if (path.contains("..")) {
            return makeErrorResponse(403, "Forbidden");
        }

        if (path.startsWith("__picked_media/")) {
            try {
                int idx = Integer.parseInt(path.substring("__picked_media/".length()));
                List<PickedMedia> items = lastPickedMedia;
                if (items == null || idx < 0 || idx >= items.size()) {
                    return makeErrorResponse(404, "No picked media");
                }
                PickedMedia pm = items.get(idx);
                if (pm.file == null || !pm.file.exists()) {
                    return makeErrorResponse(404, "Picked media missing");
                }
                Map<String, String> headers = new HashMap<>();
                headers.put("Access-Control-Allow-Origin", "https://" + VIRTUAL_HOST);
                headers.put("Cache-Control", "no-store");
                return new WebResourceResponse(pm.mimeType, null, 200, "OK", headers, new FileInputStream(pm.file));
            } catch (Exception e) {
                return makeErrorResponse(500, "Failed to read picked media");
            }
        }

        if ("__picked_pdf".equals(path)) {
            File pdf = lastPickedPdfFile;
            if (pdf == null || !pdf.exists()) {
                return makeErrorResponse(404, "No picked PDF");
            }
            try {
                Map<String, String> headers = new HashMap<>();
                headers.put("Access-Control-Allow-Origin", "https://" + VIRTUAL_HOST);
                headers.put("Cache-Control", "no-store");
                return new WebResourceResponse("application/pdf", null, 200, "OK", headers, new FileInputStream(pdf));
            } catch (IOException e) {
                return makeErrorResponse(500, "Failed to read picked PDF");
            }
        }

        AssetManager am = getAssets();
        try {
            InputStream stream = am.open("www/" + path);
            String mime = guessMimeType(path);
            String encoding = isTextMime(mime) ? "utf-8" : null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Access-Control-Allow-Origin", "https://" + VIRTUAL_HOST);
            headers.put("Cache-Control", "no-cache");
            return new WebResourceResponse(mime, encoding, 200, "OK", headers, stream);
        } catch (IOException e) {
            return makeErrorResponse(404, "Not Found: " + path);
        }
    }

    private WebResourceResponse makeErrorResponse(int code, String msg) {
        byte[] bytes = msg.getBytes(StandardCharsets.UTF_8);
        return new WebResourceResponse(
                "text/plain",
                "utf-8",
                code,
                msg,
                new HashMap<String, String>(),
                new ByteArrayInputStream(bytes)
        );
    }

    private static String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".wasm")) return "application/wasm";
        if (lower.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    private static boolean isTextMime(String mime) {
        return mime.startsWith("text/")
                || "application/javascript".equals(mime)
                || "application/json".equals(mime)
                || "image/svg+xml".equals(mime);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);

        if (requestCode == AppUpdater.INSTALL_PERMISSION_REQ) {
            if (appUpdater != null) {
                appUpdater.onInstallPermissionResult();
            }
            return;
        }

        if (requestCode == NATIVE_OCR_PICK_REQ) {
            if (resultCode == Activity.RESULT_OK && data != null) {
                List<Uri> picked = new ArrayList<>();
                if (data.getClipData() != null) {
                    ClipData clip = data.getClipData();
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        Uri u = clip.getItemAt(i).getUri();
                        if (u != null) picked.add(u);
                    }
                } else if (data.getData() != null) {
                    picked.add(data.getData());
                }
                if (!picked.isEmpty()) {
                    handleNativePickedUris(picked);
                } else {
                    emitNativeOcrProgress("");
                }
            } else {
                emitNativeOcrProgress("");
            }
            return;
        }

        if (requestCode == FILE_CHOOSER_REQ && filePathCallback != null) {
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                Uri single = data.getData();
                if (single != null) {
                    results = new Uri[]{single};
                } else if (data.getClipData() != null) {
                    ClipData clip = data.getClipData();
                    results = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        results[i] = clip.getItemAt(i).getUri();
                    }
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    @Override
    public void onBackPressed() {
        long now = System.currentTimeMillis();
        if (now - lastBackPressMs < 2000L) {
            super.onBackPressed();
        } else {
            lastBackPressMs = now;
            Toast.makeText(this, "再按一次退出 INFI-TAC", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    protected void onDestroy() {
        clearCachedPickedMedia();
        if (appUpdater != null) appUpdater.shutdown();
        if (ocrExecutor != null) ocrExecutor.shutdownNow();
        if (ocrEngine != null) ocrEngine.close();
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
