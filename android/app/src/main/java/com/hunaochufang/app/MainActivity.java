package com.hunaochufang.app;

import android.app.Activity;
import android.content.pm.ApplicationInfo;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedDispatcher;

import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final String TAG = "HCFWeb";
    private static final String START_URL = "file:///android_asset/www/index.html";
    private static final int REQ_SAVE_FILE = 3001;
    private static final int REQ_PICK_FILE = 3002;
    private static final int REQ_PHOTO_CHOOSER = 3003;
    private static final int REQ_PHOTO_CAPTURE = 3004;

    private static final String BRIDGE_SCRIPT =
        "(function(){" +
        "try{var fakeBar=document.querySelector('.app-shell>.statusbar');if(fakeBar)fakeBar.style.display='none';}catch(e){}" +
        "function ensure(){" +
        "if(!window.HCF||!window.HCF.files||typeof window.HCF.files.setFileBridge!=='function')return false;" +
        "if(!window.__hcfBridgeReady){" +
        "window.__hcfBridgeReady=true;" +
        "window.__hcfBridgePending={};" +
        "window.__hcfBridgeSeq=0;" +
        "window.__hcfBridgeResolve=function(id,payload){" +
        "var p=window.__hcfBridgePending[id];if(!p)return;delete window.__hcfBridgePending[id];" +
        "if(payload&&payload.__error)p.reject(new Error(payload.__error));else p.resolve(payload);" +
        "};" +
        "window.HCF.files.setFileBridge({" +
        "saveFile:function(name,base64,mime){" +
        "return new Promise(function(resolve,reject){" +
        "var id='save-'+(++window.__hcfBridgeSeq);" +
        "window.__hcfBridgePending[id]={resolve:resolve,reject:reject};" +
        "try{window.AndroidFileBridge.saveFile(id,String(name||'backup.zip'),String(base64||''),String(mime||'application/octet-stream'));}" +
        "catch(e){delete window.__hcfBridgePending[id];reject(e);}" +
        "});" +
        "}," +
        "pickFile:function(options){" +
        "return new Promise(function(resolve,reject){" +
        "var id='pick-'+(++window.__hcfBridgeSeq);" +
        "window.__hcfBridgePending[id]={resolve:resolve,reject:reject};" +
        "try{window.AndroidFileBridge.pickFile(id,String((options&&options.accept)||''));}" +
        "catch(e){delete window.__hcfBridgePending[id];reject(e);}" +
        "});" +
        "}" +
        "});" +
        "}" +
        "return true;" +
        "}" +
        "window.HCFBack=function(){" +
        "try{" +
        "var overlay=document.querySelector('#w5Modal.open,#w5BackupPage.open,#w4PickerSheet.open,#w4ShoppingPage.open,#dishPage,dialog[open],#writeSheet.open,#stockSheet.open,#searchPage.open');" +
        "if(overlay){document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return true;}" +
        "if(window.HCF&&window.HCF.router&&window.HCF.router.current()!=='home'){window.HCF.router.back('home');return true;}" +
        "}catch(e){}" +
        "return false;" +
        "};" +
        "if(!ensure()){var tries=0;var timer=setInterval(function(){tries+=1;if(ensure()||tries>40)clearInterval(timer);},100);}" +
        "})();";

    private WebView webView;
    private int topInset;

    private void applyTopInset() {
        webView.evaluateJavascript("document.documentElement.style.setProperty('--top', (" +
            topInset + "/window.devicePixelRatio)+'px')", null);
    }

    private ValueCallback<Uri[]> pendingFileChooser;
    private Uri pendingCameraUri;
    private File pendingCameraFile;
    private String pendingBridgeId;
    private String pendingSaveBase64;
    private final AppUpdate update = new AppUpdate(this);
    private boolean backInFlight;
    private final ExecutorService fileExecutor = Executors.newSingleThreadExecutor();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        int cream = Color.parseColor("#FBF5E9");
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        WindowInsetsControllerCompat insetsController = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        insetsController.setAppearanceLightStatusBars(true);
        insetsController.setAppearanceLightNavigationBars(true);

        webView = new WebView(this);
        webView.setBackgroundColor(cream);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setBlockNetworkLoads(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);

        webView.addJavascriptInterface(new WebFileBridge(), "AndroidFileBridge");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("file".equals(uri.getScheme()) && uri.getPath() != null
                        && uri.getPath().startsWith("/android_asset/")) return null;
                if ("https".equals(uri.getScheme()) && uri.getHost() != null
                        && uri.getHost().matches("[a-z0-9]{20}[.]supabase[.]co")
                        && (uri.getPort() == -1 || uri.getPort() == 443)
                        && ("/auth/v1/signup".equals(uri.getPath()) || "/auth/v1/token".equals(uri.getPath())
                        || "/rest/v1/rpc/hcf_sync".equals(uri.getPath()))) return null;
                return new WebResourceResponse("text/plain", "UTF-8", null);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return !("file".equals(uri.getScheme())
                    && uri.getPath() != null
                    && uri.getPath().startsWith("/android_asset/"));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                Log.d(TAG, "pageFinished " + url);
                applyTopInset();
                view.evaluateJavascript(BRIDGE_SCRIPT, null);
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (pendingFileChooser != null) {
                    pendingFileChooser.onReceiveValue(null);
                }
                pendingFileChooser = filePathCallback;
                chooseFile(fileChooserParams);
                return true;
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                Log.d(TAG, consoleMessage.message() + " @" + consoleMessage.lineNumber());
                return true;
            }
        });

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(cream);
        root.addView(webView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
            Insets safeArea = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) webView.getLayoutParams();
            params.leftMargin = safeArea.left;
            if (topInset != safeArea.top) {
                topInset = safeArea.top;
                applyTopInset();
            }
            params.rightMargin = safeArea.right;
            params.bottomMargin = Math.max(safeArea.bottom, ime.bottom);
            webView.setLayoutParams(params);
            return WindowInsetsCompat.CONSUMED;
        });
        setContentView(root);
        webView.loadUrl(START_URL);
        if (savedInstanceState == null) update.check();

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                this::handleBack
            );
        }
    }

    private void chooseFile(WebChromeClient.FileChooserParams params) {
        String[] acceptTypes = params != null ? params.getAcceptTypes() : null;
        boolean imageOnly = false;
        if (acceptTypes != null) {
            for (String type : acceptTypes) {
                if (type != null && type.toLowerCase().contains("image")) {
                    imageOnly = true;
                    break;
                }
            }
        }
        if (imageOnly && params.isCaptureEnabled()) {
            launchCamera();
        } else if (imageOnly) {
            launchGallery();
        } else {
            launchDocumentChooser(params);
        }
    }

    private void launchCamera() {
        try {
            File dir = new File(getCacheDir(), "camera");
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("无法创建相机缓存目录");
            File[] oldFiles = dir.listFiles();
            if (oldFiles != null) {
                for (File old : oldFiles) old.delete();
            }
            File output = new File(dir, "capture-" + System.currentTimeMillis() + ".jpg");
            if (!output.exists() && !output.createNewFile()) throw new IOException("无法创建照片文件");
            pendingCameraFile = output;
            pendingCameraUri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", output);
            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, pendingCameraUri);
            intent.setClipData(ClipData.newRawUri("", pendingCameraUri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            startActivityForResult(intent, REQ_PHOTO_CAPTURE);
        } catch (ActivityNotFoundException | IOException | IllegalArgumentException error) {
            pendingCameraUri = null;
            pendingCameraFile = null;
            launchGallery();
        }
    }

    private void launchGallery() {
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        try {
            startActivityForResult(Intent.createChooser(intent, "选择图片"), REQ_PHOTO_CHOOSER);
        } catch (ActivityNotFoundException error) {
            deliverFileChooser(null);
        }
    }

    private void launchDocumentChooser(WebChromeClient.FileChooserParams params) {
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        if (params != null && params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        try {
            startActivityForResult(Intent.createChooser(intent, "选择文件"), REQ_PHOTO_CHOOSER);
        } catch (ActivityNotFoundException error) {
            deliverFileChooser(null);
        }
    }

    private void deliverFileChooser(Uri[] results) {
        ValueCallback<Uri[]> callback = pendingFileChooser;
        pendingFileChooser = null;
        if (callback != null) callback.onReceiveValue(results);
    }

    private void beginSaveFile(String id, String filename, String base64, String mime) {
        cancelPendingBridge("操作被新的文件请求取消");
        pendingBridgeId = id;
        pendingSaveBase64 = base64;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        String type = (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime;
        intent.setType(type);
        intent.putExtra(Intent.EXTRA_TITLE, (filename == null || filename.isEmpty()) ? "hunaochufang-backup.zip" : filename);
        try {
            startActivityForResult(intent, REQ_SAVE_FILE);
        } catch (ActivityNotFoundException error) {
            String pendingId = pendingBridgeId;
            pendingBridgeId = null;
            pendingSaveBase64 = null;
            resolveBridge(pendingId, bridgeError("系统保存文件不可用"));
        }
    }

    private void beginPickFile(String id, String accept) {
        cancelPendingBridge("操作被新的文件请求取消");
        pendingBridgeId = id;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        try {
            startActivityForResult(intent, REQ_PICK_FILE);
        } catch (ActivityNotFoundException error) {
            String pendingId = pendingBridgeId;
            pendingBridgeId = null;
            resolveBridge(pendingId, bridgeError("系统文件选择器不可用"));
        }
    }

    private void cancelPendingBridge(String message) {
        if (pendingBridgeId == null) return;
        String previousId = pendingBridgeId;
        pendingBridgeId = null;
        pendingSaveBase64 = null;
        resolveBridge(previousId, bridgeError(message));
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == AppUpdate.REQUEST_SOURCE) {
            update.afterSettings();
            return;
        }

        if (requestCode == REQ_PHOTO_CAPTURE || requestCode == REQ_PHOTO_CHOOSER) {
            Uri[] results = null;
            if (resultCode == RESULT_OK) {
                if (requestCode == REQ_PHOTO_CAPTURE && pendingCameraUri != null) {
                    results = new Uri[]{pendingCameraUri};
                } else if (data != null) {
                    ClipData clipData = data.getClipData();
                    if (clipData != null && clipData.getItemCount() > 0) {
                        results = new Uri[clipData.getItemCount()];
                        for (int index = 0; index < clipData.getItemCount(); index += 1) {
                            results[index] = clipData.getItemAt(index).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new Uri[]{data.getData()};
                    }
                }
            } else if (requestCode == REQ_PHOTO_CAPTURE && pendingCameraUri != null) {
                if (pendingCameraFile != null && pendingCameraFile.exists()) pendingCameraFile.delete();
            }
            pendingCameraUri = null;
            pendingCameraFile = null;
            deliverFileChooser(results);
            return;
        }

        if (requestCode == REQ_SAVE_FILE) {
            Uri uri = (resultCode == RESULT_OK && data != null) ? data.getData() : null;
            String id = pendingBridgeId;
            String base64 = pendingSaveBase64;
            pendingBridgeId = null;
            pendingSaveBase64 = null;
            if (id == null) return;
            if (uri == null) {
                resolveBridge(id, bridgeError("已取消保存"));
                return;
            }
            fileExecutor.execute(() -> {
                try {
                    byte[] bytes = Base64.decode(base64 != null ? base64 : "", Base64.DEFAULT);
                    try (OutputStream output = getContentResolver().openOutputStream(uri, "w")) {
                        if (output == null) throw new IOException("无法打开输出流");
                        output.write(bytes);
                    }
                    runOnUiThread(() -> resolveBridge(id, "{\"ok\":true}"));
                } catch (Exception error) {
                    runOnUiThread(() -> resolveBridge(id, bridgeError("保存文件失败：" + error.getMessage())));
                }
            });
            return;
        }

        if (requestCode == REQ_PICK_FILE) {
            Uri uri = (resultCode == RESULT_OK && data != null) ? data.getData() : null;
            String id = pendingBridgeId;
            pendingBridgeId = null;
            if (id == null) return;
            if (uri == null) {
                resolveBridge(id, "null");
                return;
            }
            fileExecutor.execute(() -> {
                try {
                    String name = queryDisplayName(uri, "backup.zip");
                    String type = getContentResolver().getType(uri);
                    if (type == null || type.isEmpty()) {
                        type = name.toLowerCase().endsWith(".zip") ? "application/zip" : "application/octet-stream";
                    }
                    byte[] bytes;
                    try (InputStream input = getContentResolver().openInputStream(uri)) {
                        if (input == null) throw new IOException("无法打开输入流");
                        bytes = readAllBytes(input);
                    }
                    JSONObject payload = new JSONObject();
                    payload.put("name", name);
                    payload.put("type", type);
                    payload.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                    runOnUiThread(() -> resolveBridge(id, payload.toString()));
                } catch (Exception error) {
                    runOnUiThread(() -> resolveBridge(id, bridgeError("读取文件失败：" + error.getMessage())));
                }
            });
        }
    }

    private byte[] readAllBytes(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[16384];
        int count;
        while ((count = input.read(buffer)) > 0) {
            output.write(buffer, 0, count);
        }
        return output.toByteArray();
    }

    private String queryDisplayName(Uri uri, String fallback) {
        try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) {
                    String name = cursor.getString(index);
                    if (name != null && !name.isEmpty()) return name;
                }
            }
        } catch (Exception ignored) {}
        String segment = uri.getLastPathSegment();
        return (segment != null && !segment.isEmpty()) ? segment : fallback;
    }

    private String bridgeError(String message) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("__error", message == null ? "文件操作失败" : message);
            return payload.toString();
        } catch (Exception error) {
            return "{\"__error\":\"文件操作失败\"}";
        }
    }

    private void resolveBridge(String id, String payloadJson) {
        if (id == null || webView == null) return;
        String script = "window.__hcfBridgeResolve&&window.__hcfBridgeResolve("
            + JSONObject.quote(id) + "," + payloadJson + ");";
        webView.evaluateJavascript(script, null);
    }

    private void handleBack() {
        if (backInFlight) return;
        if (webView == null) {
            finish();
            return;
        }
        backInFlight = true;
        webView.evaluateJavascript(
            "(function(){try{return !!(window.HCFBack&&window.HCFBack());}catch(e){return false;}})()",
            value -> {
                backInFlight = false;
                if (!"true".equals(value)) finish();
            }
        );
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        handleBack();
    }

    @Override
    protected void onDestroy() {
        if (pendingFileChooser != null) {
            pendingFileChooser.onReceiveValue(null);
            pendingFileChooser = null;
        }
        update.close();
        fileExecutor.shutdownNow();
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidFileBridge");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private final class WebFileBridge {
        @JavascriptInterface public void configure(String json) { Reminders.configure(MainActivity.this,json); }
        @JavascriptInterface public boolean allowed() {
            return getSystemService(android.app.NotificationManager.class).areNotificationsEnabled();
        }
        @JavascriptInterface public void askNotifications() {
            if (android.os.Build.VERSION.SDK_INT >= 33 && !allowed())
                runOnUiThread(() -> requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 301));
        }
        @JavascriptInterface public void social(String message) {
            Reminders.show(MainActivity.this, 90, "两个人的厨房", message);
        }

        @JavascriptInterface
        public void ratingTick() {
            runOnUiThread(() -> {
                if (webView != null) webView.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
            });
        }

        @JavascriptInterface
        public void saveFile(String id, String filename, String base64, String mime) {
            runOnUiThread(() -> beginSaveFile(id, filename, base64, mime));
        }

        @JavascriptInterface
        public void pickFile(String id, String accept) {
            runOnUiThread(() -> beginPickFile(id, accept));
        }
    }
}
