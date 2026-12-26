package com.hunaochufang.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.provider.Settings;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;
import java.util.regex.Pattern;

import javax.net.ssl.HttpsURLConnection;

@SuppressWarnings("deprecation") // API 26 and 27 use GET_SIGNATURES and versionCode.
final class AppUpdate {
    static final int REQUEST_SOURCE = 3005;
    private static final String GITHUB = "https://api.github.com/repos/344146150/-/releases/latest";
    private static final String FEED = "https://" + BuildConfig.UPDATE_PROJECT + ".supabase.co/functions/v1/hcf-release";
    private static final int MAX_SIZE = 100 * 1024 * 1024;
    private final Activity activity;
    private Thread worker;
    private AlertDialog dialog;
    private File apk;

    AppUpdate(Activity activity) {
        this.activity = activity;
    }

    void check() {
        apk = new File(activity.getCacheDir(), "updates/kitchen.apk");
        worker = new Thread(() -> {
            apk.delete();
            if (!BuildConfig.UPDATE_PROJECT.isEmpty() && checkFeed(FEED)) return;
            if (!Thread.currentThread().isInterrupted()) checkFeed(GITHUB);
        }, "update-check");
        worker.start();
    }

    private boolean checkFeed(String address) {
        try {
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            if (!fetch(address, data, 65536)) return false;
            JSONObject release = new JSONObject(data.toString("UTF-8"));
            if (release.optBoolean("draft") || release.optBoolean("prerelease")) return false;
            String tag = release.getString("tag_name");
            if (!tag.matches("v\\d+\\.\\d+\\.\\d+")) return false;
            String version = tag.substring(1);
            JSONArray assets = release.getJSONArray("assets");
            PackageInfo installed = activity.getPackageManager().getPackageInfo(
                    activity.getPackageName(), PackageManager.GET_SIGNATURES);
            for (int i = 0; i < assets.length(); i++) {
                JSONObject asset = assets.getJSONObject(i);
                String name = asset.optString("name");
                String digest = asset.optString("digest");
                long bytes = asset.optLong("size");
                String url = asset.optString("browser_download_url");
                if (!"uploaded".equals(asset.optString("state")) ||
                        !name.matches("hcf-[1-9]\\d{0,9}\\.apk") ||
                        !digest.matches("sha256:[0-9a-f]{64}") ||
                        bytes <= 0 || bytes > MAX_SIZE ||
                        !url.matches("https://github\\.com/344146150/-/releases/download/v"
                                + Pattern.quote(version) + "/" + name)) continue;
                int code = Integer.parseInt(name.substring(4, name.length() - 4));
                if (code <= installed.versionCode) return true;
                String hash = digest.substring(7);
                show(() -> {
                    String size = String.format(Locale.CHINA, "%.1f MB", bytes / 1048576.0);
                    AlertDialog prompt = new AlertDialog.Builder(activity)
                            .setTitle("发现新版本  " + version)
                            .setMessage("当前版本 " + installed.versionName + "   ·   安装包 " + size
                                    + "\n下载完成后，由你确认覆盖安装。")
                            .setNegativeButton("本次跳过", null)
                            .setPositiveButton("下载更新", (d, i2) -> download(url, hash, bytes, code, version, installed))
                            .create();
                    display(prompt);
                });
                return true;
            }
        } catch (Exception ignored) {
            // A failed check must not block startup.
        }
        return false;
    }

    private void show(Runnable action) {
        Thread caller = Thread.currentThread();
        activity.runOnUiThread(() -> {
            if (worker == caller && !activity.isFinishing() && !activity.isDestroyed()) action.run();
        });
    }

    private void display(AlertDialog next) {
        dialog = next;
        GradientDrawable paper = new GradientDrawable();
        paper.setColor(0xfffbf5e9);
        paper.setCornerRadius(24 * activity.getResources().getDisplayMetrics().density);
        next.getWindow().setBackgroundDrawable(paper);
        next.show();
    }

    private boolean fetch(String address, OutputStream target, long limit) throws IOException {
        URL url = new URL(address);
        boolean feed = address.equals(FEED) || address.equals(GITHUB);
        for (int redirects = 0; redirects <= 3; redirects++) {
            HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
            connection.setConnectTimeout(7000);
            connection.setReadTimeout(feed ? 8000 : 20000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("User-Agent", "HCF-Updates");
            if (address.equals(FEED)) connection.setRequestProperty("x-hcf-key", "hcf-release-android-v1");
            if (address.equals(GITHUB)) connection.setRequestProperty("Accept", "application/vnd.github+json");
            try {
                int status = connection.getResponseCode();
                if (!feed && (status == 301 || status == 302 || status == 307 || status == 308)) {
                    url = new URL(url, connection.getHeaderField("Location"));
                    if (!url.getProtocol().equals("https") || url.getUserInfo() != null ||
                            (url.getPort() != -1 && url.getPort() != 443) ||
                            !url.getHost().matches("github\\.com|(release-assets|objects)\\.githubusercontent\\.com"))
                        throw new IOException();
                    continue;
                }
                if (status != 200) return false;
                try (InputStream input = connection.getInputStream()) {
                    byte[] buffer = new byte[32768];
                    long total = 0;
                    int percent = -1;
                    for (int n; (n = input.read(buffer)) != -1;) {
                        total += n;
                        if (total > limit || Thread.currentThread().isInterrupted()) throw new IOException();
                        target.write(buffer, 0, n);
                        int progress = (int) (total * 100 / limit);
                        if (!feed && progress != percent) {
                            percent = progress;
                            show(() -> dialog.setMessage("已下载 " + progress + "%"));
                        }
                    }
                    return feed || total == limit;
                }
            } finally {
                connection.disconnect();
            }
        }
        return false;
    }

    private void download(String url, String hash, long bytes, int code, String version, PackageInfo installed) {
        AlertDialog progress = new AlertDialog.Builder(activity).setTitle("正在下载更新")
                .setMessage("正在连接…").setNegativeButton("取消", (d, i) -> close()).create();
        progress.setOnCancelListener(d -> close());
        display(progress);
        worker = new Thread(() -> {
            try {
                apk.getParentFile().mkdirs();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                try (OutputStream out = new java.security.DigestOutputStream(new FileOutputStream(apk), digest)) {
                    if (!fetch(url, out, bytes)) throw new IOException();
                }
                if (!hash.equals(String.format(Locale.ROOT, "%064x", new BigInteger(1, digest.digest()))))
                    throw new IOException();
                PackageInfo candidate = activity.getPackageManager().getPackageArchiveInfo(
                        apk.getPath(), PackageManager.GET_SIGNATURES);
                if (candidate == null || !installed.packageName.equals(candidate.packageName) ||
                        code != candidate.versionCode || !version.equals(candidate.versionName) ||
                        installed.signatures == null || installed.signatures.length == 0 ||
                        !Arrays.equals(installed.signatures, candidate.signatures)) throw new IOException();
                show(() -> {
                    progress.dismiss();
                    install(true);
                });
            } catch (Exception e) {
                apk.delete();
                show(() -> {
                    progress.dismiss();
                    toast("下载或校验失败，请检查网络后重新打开应用再试");
                });
            }
        }, "update-download");
        worker.start();
    }

    void afterSettings() {
        if (apk != null && apk.isFile()) install(false);
    }

    private void install(boolean requestPermission) {
        try {
            if (!activity.getPackageManager().canRequestPackageInstalls()) {
                if (requestPermission) {
                    toast("请允许胡闹厨房安装应用，返回后继续");
                    activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + activity.getPackageName())), REQUEST_SOURCE);
                } else toast("未授权安装，本次更新已取消");
                return;
            }
            Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", apk);
            activity.startActivity(new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        } catch (RuntimeException e) {
            toast("无法打开安装程序，请检查安装权限");
        }
    }

    private void toast(String message) {
        Toast.makeText(activity, message, Toast.LENGTH_LONG).show();
    }

    void close() {
        if (worker != null) worker.interrupt();
        worker = null;
        if (dialog != null) dialog.dismiss();
    }
}
