package com.infitac.n5;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native APK downloader and installer for INFI-TAC self-update.
 * - Multi-candidate automatic failover (China mirror proxies <-> GitHub official release)
 * - Manual redirect handling across hosts/protocols
 * - APK ZIP-header validation, exact-size verification, and optional SHA-256 verification
 * - Android 7+ FileProvider content:// install & Android 8+ unknown-sources permission flow
 */
public class AppUpdater {

    public static final int INSTALL_PERMISSION_REQ = 4203;
    private static final int CONNECT_TIMEOUT_MS = 12000;
    private static final int READ_TIMEOUT_MS = 25000;
    private static final int MAX_REDIRECTS = 6;
    private static final long MIN_VALID_APK_BYTES = 1024L * 1024L; // 1 MB sanity floor

    public interface EventCallback {
        void onEvent(String jsonPayload);
    }

    private static final class Candidate {
        final String url;
        final String label;

        Candidate(String url, String label) {
            this.url = url;
            this.label = label;
        }
    }

    private final Activity activity;
    private final EventCallback callback;
    private final ExecutorService executor;
    private final AtomicBoolean downloading = new AtomicBoolean(false);
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);

    private volatile HttpURLConnection activeConn = null;
    private volatile File pendingInstallFile = null;

    public AppUpdater(Activity activity, EventCallback callback) {
        this.activity = activity;
        this.callback = callback;
        this.executor = Executors.newSingleThreadExecutor();
    }

    public String getVersionInfoJson() {
        JSONObject obj = new JSONObject();
        try {
            PackageInfo pi = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
            String versionName = pi.versionName != null ? pi.versionName : "0.0.0";
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? pi.getLongVersionCode()
                    : pi.versionCode;
            obj.put("versionName", versionName);
            obj.put("versionCode", versionCode);
            obj.put("packageName", activity.getPackageName());
        } catch (Exception e) {
            try {
                obj.put("versionName", "0.0.0");
                obj.put("versionCode", 0);
                obj.put("packageName", activity.getPackageName());
            } catch (Exception ignored) {
            }
        }
        return obj.toString();
    }

    public void cleanupOldApks() {
        executor.execute(() -> {
            File dir = getUpdatesDir();
            if (!dir.exists() || !dir.isDirectory()) return;
            File[] files = dir.listFiles();
            if (files == null) return;
            for (File f : files) {
                if (f != null && f.isFile()) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        });
    }

    public void startDownload(String candidatesJson, String versionTag, long expectedSize, String expectedSha256) {
        if (!downloading.compareAndSet(false, true)) {
            emitSimple("busy", "正在下载更新包，请稍候");
            return;
        }
        cancelRequested.set(false);

        final List<Candidate> candidates = parseCandidates(candidatesJson);
        if (candidates.isEmpty()) {
            downloading.set(false);
            emitSimple("error", "未提供有效的安装包下载地址");
            return;
        }

        final String safeTag = sanitizeTag(versionTag);
        final String cleanSha = expectedSha256 == null ? "" : expectedSha256.trim().toLowerCase(Locale.ROOT);

        executor.execute(() -> {
            File dir = getUpdatesDir();
            if (!dir.exists() && !dir.mkdirs()) {
                downloading.set(false);
                emitSimple("error", "无法创建本地缓存目录");
                return;
            }

            File partFile = new File(dir, "INFI-TAC-" + safeTag + ".apk.part");
            File finalFile = new File(dir, "INFI-TAC-" + safeTag + ".apk");
            String lastError = "所有下载路线均失败，请点击下方「浏览器下载」手动安装";

            try {
                for (int i = 0; i < candidates.size(); i++) {
                    if (cancelRequested.get()) {
                        deleteQuietly(partFile);
                        emitSimple("cancelled", "已取消下载");
                        return;
                    }

                    Candidate cand = candidates.get(i);
                    emitConnecting(cand.label, i + 1, candidates.size());
                    deleteQuietly(partFile);

                    try {
                        long size = downloadSingleCandidate(cand, partFile, expectedSize, cleanSha);
                        if (cancelRequested.get()) {
                            deleteQuietly(partFile);
                            emitSimple("cancelled", "已取消下载");
                            return;
                        }
                        if (finalFile.exists()) deleteQuietly(finalFile);
                        if (!partFile.renameTo(finalFile)) {
                            throw new IOException("无法保存下载完成的安装包");
                        }
                        pendingInstallFile = finalFile;
                        emitDownloaded(finalFile.getName(), size, cand.label);
                        activity.runOnUiThread(() -> triggerInstall(finalFile));
                        return;
                    } catch (CancelledException ce) {
                        deleteQuietly(partFile);
                        emitSimple("cancelled", "已取消下载");
                        return;
                    } catch (Exception e) {
                        deleteQuietly(partFile);
                        String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                        lastError = cand.label + " 失败（" + msg + "）";
                    }
                }

                emitSimple("error", lastError + "；已尝试全部 " + candidates.size() + " 条线路，请改用浏览器下载");
            } finally {
                activeConn = null;
                downloading.set(false);
            }
        });
    }

    public void cancelDownload() {
        cancelRequested.set(true);
        HttpURLConnection conn = activeConn;
        if (conn != null) {
            try {
                conn.disconnect();
            } catch (Exception ignored) {
            }
        }
    }

    public void retryPendingInstall() {
        File apk = pendingInstallFile;
        if (apk == null || !apk.exists()) {
            emitSimple("error", "未找到已下载的安装包，请重新点击下载");
            return;
        }
        activity.runOnUiThread(() -> triggerInstall(apk));
    }

    public void onInstallPermissionResult() {
        File apk = pendingInstallFile;
        if (apk == null || !apk.exists()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !activity.getPackageManager().canRequestPackageInstalls()) {
            emitSimple("permission_denied", "尚未开启「允许安装未知应用」权限，请授权后点击「重新拉起安装」");
            return;
        }
        triggerInstall(apk);
    }

    public void shutdown() {
        cancelDownload();
        executor.shutdownNow();
    }

    private long downloadSingleCandidate(
            Candidate cand,
            File partFile,
            long expectedSize,
            String expectedSha256
    ) throws Exception {
        HttpURLConnection conn = openWithRedirects(cand.url);
        activeConn = conn;
        try {
            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                throw new IOException("HTTP " + code);
            }
            String contentType = conn.getContentType();
            if (contentType != null) {
                String lowerCt = contentType.toLowerCase(Locale.ROOT);
                if (lowerCt.startsWith("text/html") || lowerCt.startsWith("application/json")) {
                    throw new IOException("节点返回非 APK 内容 (" + contentType + ")");
                }
            }

            long contentLength = conn.getContentLengthLong();
            long totalBytes = contentLength > 0 ? contentLength : expectedSize;
            if (contentLength > 0 && contentLength < MIN_VALID_APK_BYTES) {
                throw new IOException("文件体积异常 (" + contentLength + " B)");
            }

            MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
            long downloaded = 0L;
            long startedAt = System.currentTimeMillis();
            long lastEmitAt = 0L;
            boolean headerChecked = false;
            byte[] headerBuf = new byte[4];
            int headerFilled = 0;

            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(partFile)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (cancelRequested.get()) {
                        throw new CancelledException();
                    }
                    if (!headerChecked) {
                        int need = Math.min(4 - headerFilled, n);
                        System.arraycopy(buf, 0, headerBuf, headerFilled, need);
                        headerFilled += need;
                        if (headerFilled == 4) {
                            headerChecked = true;
                            if (headerBuf[0] != 0x50 || headerBuf[1] != 0x4B
                                    || headerBuf[2] != 0x03 || headerBuf[3] != 0x04) {
                                throw new IOException("文件头校验失败（非有效 APK）");
                            }
                        }
                    }

                    out.write(buf, 0, n);
                    sha256.update(buf, 0, n);
                    downloaded += n;

                    long now = System.currentTimeMillis();
                    if (now - lastEmitAt >= 150L) {
                        lastEmitAt = now;
                        long elapsed = Math.max(1L, now - startedAt);
                        long speedBps = (downloaded * 1000L) / elapsed;
                        int pct = totalBytes > 0
                                ? (int) Math.min(99L, (downloaded * 100L) / totalBytes)
                                : -1;
                        emitProgress(pct, downloaded, totalBytes, speedBps, cand.label);
                    }
                }
                out.flush();
            }

            if (downloaded < MIN_VALID_APK_BYTES) {
                throw new IOException("下载不完整 (" + downloaded + " B)");
            }
            if (expectedSize > 0 && downloaded != expectedSize) {
                throw new IOException("文件大小不匹配（实收 " + downloaded + " / 预期 " + expectedSize + "）");
            }
            if (expectedSha256.length() == 64) {
                String actualHex = toHex(sha256.digest());
                if (!expectedSha256.equals(actualHex)) {
                    throw new IOException("SHA-256 校验失败，已拒绝安装");
                }
            }

            emitProgress(100, downloaded, downloaded, 0L, cand.label);
            return downloaded;
        } finally {
            conn.disconnect();
            if (activeConn == conn) {
                activeConn = null;
            }
        }
    }

    private HttpURLConnection openWithRedirects(String initialUrl) throws IOException {
        String currentUrl = initialUrl;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (cancelRequested.get()) {
                throw new IOException("cancelled");
            }
            URL url = new URL(currentUrl);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", "INFI-TAC-Android-Updater/1.5");
            conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*");

            activeConn = conn;
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.trim().isEmpty()) {
                    throw new IOException("重定向缺少 Location");
                }
                currentUrl = new URL(url, loc.trim()).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("重定向次数过多");
    }

    private void triggerInstall(File apkFile) {
        if (apkFile == null || !apkFile.exists()) {
            emitSimple("error", "安装包不存在，请重新下载");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !activity.getPackageManager().canRequestPackageInstalls()) {
            emitSimple("need_install_permission", "请在系统页面开启「允许安装未知应用」，返回后将自动继续安装");
            try {
                Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName())
                );
                activity.startActivityForResult(permIntent, INSTALL_PERMISSION_REQ);
            } catch (Exception e) {
                emitSimple("permission_denied", "无法打开权限页面，请手动在系统设置中允许 INFI-TAC 安装应用");
            }
            return;
        }

        try {
            Uri apkUri = FileProvider.getUriForFile(
                    activity,
                    activity.getPackageName() + ".fileprovider",
                    apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(installIntent);
            emitSimple("installing", "已唤起系统安装器，请按提示确认更新");
        } catch (Exception e) {
            String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            emitSimple("error", "无法唤起系统安装器：" + msg);
        }
    }

    private File getUpdatesDir() {
        return new File(activity.getCacheDir(), "updates");
    }

    private static List<Candidate> parseCandidates(String json) {
        List<Candidate> list = new ArrayList<>();
        if (json == null || json.trim().isEmpty()) return list;
        try {
            JSONArray arr = new JSONArray(json);
            for (int i = 0; i < arr.length(); i++) {
                Object item = arr.get(i);
                if (item instanceof JSONObject) {
                    JSONObject o = (JSONObject) item;
                    String u = o.optString("url", "").trim();
                    String l = o.optString("label", "下载节点 " + (i + 1)).trim();
                    if (u.startsWith("https://") || u.startsWith("http://")) {
                        list.add(new Candidate(u, l));
                    }
                } else if (item instanceof String) {
                    String u = ((String) item).trim();
                    if (u.startsWith("https://") || u.startsWith("http://")) {
                        list.add(new Candidate(u, "下载节点 " + (i + 1)));
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return list;
    }

    private static String sanitizeTag(String tag) {
        if (tag == null || tag.trim().isEmpty()) return "latest";
        return tag.replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    private static void deleteQuietly(File f) {
        if (f != null && f.exists()) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    private void emitSimple(String state, String message) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("state", state);
            obj.put("message", message);
            callback.onEvent(obj.toString());
        } catch (Exception ignored) {
        }
    }

    private void emitConnecting(String sourceLabel, int attempt, int totalAttempts) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("state", "connecting");
            obj.put("sourceLabel", sourceLabel);
            obj.put("attempt", attempt);
            obj.put("totalAttempts", totalAttempts);
            obj.put("message", "正在连接 " + sourceLabel + " (" + attempt + "/" + totalAttempts + ")...");
            callback.onEvent(obj.toString());
        } catch (Exception ignored) {
        }
    }

    private void emitProgress(int percent, long downloadedBytes, long totalBytes, long speedBps, String sourceLabel) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("state", "downloading");
            obj.put("percent", percent);
            obj.put("downloadedBytes", downloadedBytes);
            obj.put("totalBytes", totalBytes);
            obj.put("speedBps", speedBps);
            obj.put("sourceLabel", sourceLabel);
            callback.onEvent(obj.toString());
        } catch (Exception ignored) {
        }
    }

    private void emitDownloaded(String fileName, long size, String sourceLabel) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("state", "downloaded");
            obj.put("fileName", fileName);
            obj.put("size", size);
            obj.put("sourceLabel", sourceLabel);
            obj.put("message", "下载校验完成，正在唤起系统安装...");
            callback.onEvent(obj.toString());
        } catch (Exception ignored) {
        }
    }

    private static final class CancelledException extends Exception {
    }
}
