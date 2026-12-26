package com.particleai.pocket;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.pm.PackageManager;
import android.content.SharedPreferences;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class MainActivity extends Activity {
    private static final String PREFS = "particle_pocket";
    private static final String KEY_URL = "gateway_url";
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int AUDIO_PERMISSION_REQUEST = 1002;
    private static final int SCAN_REQUEST = 1003;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingPermissionRequest;
    private boolean openPhoneAfterLoad = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#080a12"));
        getWindow().setNavigationBarColor(Color.parseColor("#080a12"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#080a12"));
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " ParticlePocketAndroid/0.14");

        webView.addJavascriptInterface(new Bridge(), "ParticleAndroid");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                String[] resources = request.getResources();
                boolean wantsAudio = false;
                for (String res : resources) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) wantsAudio = true;
                }
                if (wantsAudio && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    pendingPermissionRequest = request;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, AUDIO_PERMISSION_REQUEST);
                    return;
                }
                request.grant(resources);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                String accept = "*/*";
                if (params != null) {
                    String[] types = params.getAcceptTypes();
                    if (types != null && types.length > 0 && types[0] != null && !types[0].isEmpty()) {
                        accept = types[0];
                    }
                }
                intent.setType(accept);
                try {
                    startActivityForResult(Intent.createChooser(intent, "选择文件"), FILE_CHOOSER_REQUEST);
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
                return true;
            }
        });

        if ("phone".equals(getIntent().getStringExtra("open"))) openPhoneAfterLoad = true;

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (openPhoneAfterLoad) {
                    openPhoneAfterLoad = false;
                    deliverOpenPhone();
                }
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                try {
                    Uri uri = Uri.parse(url);
                    if (uri.getScheme() != null && uri.getScheme().startsWith("http")) {
                        SharedPreferences.Editor editor = getSharedPreferences(PREFS, MODE_PRIVATE).edit();
                        editor.putString("agent_url", uri.getScheme() + "://" + uri.getAuthority());
                        String token = uri.getQueryParameter("token");
                        if (token != null && !token.isEmpty()) editor.putString("agent_token", token);
                        editor.apply();
                    }
                } catch (Exception ignored) {
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if (scheme == null || scheme.startsWith("http")) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    view.loadUrl("file:///android_asset/offline.html");
                }
            }
        });

        String saved = getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_URL, "");
        if (saved != null && !saved.isEmpty()) {
            webView.loadUrl(saved);
        } else {
            webView.loadUrl("file:///android_asset/setup.html");
        }
    }

    private class Bridge {
        @JavascriptInterface
        public void saveUrl(String url) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_URL, url).apply();
        }

        @JavascriptInterface
        public String getUrl() {
            return getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_URL, "");
        }

        @JavascriptInterface
        public void resetUrl() {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_URL).apply();
        }

        @JavascriptInterface
        public void scanCode() {
            runOnUiThread(() -> startActivityForResult(new Intent(MainActivity.this, ScannerActivity.class), SCAN_REQUEST));
        }

        @JavascriptInterface
        public boolean accessibilityEnabled() {
            return PocketAccessibilityService.isReady();
        }

        @JavascriptInterface
        public void openAccessibilitySettings() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public String readScreenJson() {
            return PocketAccessibilityService.readScreenJson();
        }

        @JavascriptInterface
        public String ocrScreen() {
            return PocketAccessibilityService.ocrScreenJsonStatic();
        }

        @JavascriptInterface
        public boolean tapText(String text) {
            return PocketAccessibilityService.tapText(text);
        }

        @JavascriptInterface
        public boolean tapAt(double x, double y) {
            return PocketAccessibilityService.tapAt((float) x, (float) y);
        }

        @JavascriptInterface
        public boolean setText(String text) {
            return PocketAccessibilityService.setText(text);
        }

        @JavascriptInterface
        public boolean swipe(double x1, double y1, double x2, double y2, int duration) {
            return PocketAccessibilityService.swipe((float) x1, (float) y1, (float) x2, (float) y2, duration);
        }

        @JavascriptInterface
        public boolean globalAction(String action) {
            return PocketAccessibilityService.globalAction(action);
        }

        @JavascriptInterface
        public boolean openApp(String name) {
            return PhoneActions.openApp(MainActivity.this, name);
        }

        @JavascriptInterface
        public void setAgentConfig(String gateway, String token) {
            String base = gateway == null ? "" : gateway.trim().replaceAll("/+$", "");
            getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                    .putString("agent_url", base)
                    .putString("agent_token", token == null ? "" : token)
                    .apply();
        }

        @JavascriptInterface
        public boolean backgroundAgentRunning() {
            return PocketAccessibilityService.isReady();
        }

        @JavascriptInterface
        public boolean hasAllFilesAccess() {
            return PhoneActions.hasAllFilesAccess(MainActivity.this);
        }

        @JavascriptInterface
        public void openAllFilesAccessSettings() {
            runOnUiThread(() -> {
                PhoneActions.openAllFilesSettings(MainActivity.this);
            });
        }

        @JavascriptInterface
        public String scanStorage() {
            return PhoneActions.scanStorageJson(MainActivity.this);
        }

        @JavascriptInterface
        public String deleteFiles(String pathsJson) {
            return PhoneActions.deleteFilesJson(pathsJson);
        }

        @JavascriptInterface
        public boolean openSystemSettings(String page) {
            return PhoneActions.openSettings(MainActivity.this, page);
        }

        @JavascriptInterface
        public boolean bubbleEnabled() {
            return getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean("bubble_enabled", false);
        }

        @JavascriptInterface
        public void setBubbleEnabled(boolean enabled) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean("bubble_enabled", enabled).apply();
            runOnUiThread(() -> PocketAccessibilityService.refreshBubble(MainActivity.this));
        }

        @JavascriptInterface
        public String getClipboard() {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm == null || !cm.hasPrimaryClip() || cm.getPrimaryClip() == null) return "";
                CharSequence text = cm.getPrimaryClip().getItemAt(0).coerceToText(MainActivity.this);
                return text == null ? "" : text.toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void setClipboard(String text) {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("particle-pocket", text == null ? "" : text));
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == AUDIO_PERMISSION_REQUEST && pendingPermissionRequest != null) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted) pendingPermissionRequest.grant(pendingPermissionRequest.getResources());
            else pendingPermissionRequest.deny();
            pendingPermissionRequest = null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == SCAN_REQUEST && resultCode == RESULT_OK && data != null) {
            String text = data.getStringExtra("scan_result");
            if (text != null && webView != null) {
                String js = "window.onPocketScan && window.onPocketScan(" + JSONObject.quote(text) + ")";
                webView.evaluateJavascript(js, null);
            }
            return;
        }
        if (requestCode == FILE_CHOOSER_REQUEST && filePathCallback != null) {
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) results[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    private void deliverOpenPhone() {
        if (webView == null) return;
        webView.evaluateJavascript("window.__pocketOpenPhone && window.__pocketOpenPhone()", null);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if ("phone".equals(intent.getStringExtra("open"))) {
            if (webView != null) deliverOpenPhone();
            else openPhoneAfterLoad = true;
        }
    }

    private static final String STORAGE_ROOT = android.os.Environment.getExternalStorageDirectory().getAbsolutePath();

    private boolean hasAllFilesAccess() {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
            return android.os.Environment.isExternalStorageManager();
        }
        return checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private String scanStorageJson() {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", true);
            out.put("allFiles", hasAllFilesAccess());
            android.os.StatFs stat = new android.os.StatFs(STORAGE_ROOT);
            out.put("totalBytes", stat.getTotalBytes());
            out.put("freeBytes", stat.getAvailableBytes());
            if (!hasAllFilesAccess()) {
                out.put("needPermission", true);
                out.put("files", new JSONArray());
                return out.toString();
            }
            long[] categoryBytes = new long[7];
            final List<File> largest = new ArrayList<>();
            final long[] totalBytes = {0};
            final int[] count = {0};
            walkStorage(new File(STORAGE_ROOT), 0, count, totalBytes, categoryBytes, largest);
            Collections.sort(largest, (a, b) -> Long.compare(b.length(), a.length()));
            JSONArray files = new JSONArray();
            for (int i = 0; i < Math.min(80, largest.size()); i++) {
                File f = largest.get(i);
                JSONObject item = new JSONObject();
                item.put("path", f.getAbsolutePath());
                item.put("size", f.length());
                item.put("name", f.getName());
                files.put(item);
            }
            out.put("files", files);
            out.put("fileCount", count[0]);
            out.put("scannedBytes", totalBytes[0]);
            JSONObject cats = new JSONObject();
            String[] names = {"images", "videos", "audio", "documents", "apk", "archives", "other"};
            for (int i = 0; i < names.length; i++) cats.put(names[i], categoryBytes[i]);
            out.put("categories", cats);
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {
            }
        }
        return out.toString();
    }

    private void walkStorage(File dir, int depth, int[] count, long[] totalBytes, long[] categoryBytes, List<File> largest) {
        if (dir == null || depth > 8 || count[0] > 60000) return;
        File[] children;
        try {
            children = dir.listFiles();
        } catch (Exception e) {
            return;
        }
        if (children == null) return;
        for (File f : children) {
            try {
                if (f.isDirectory()) {
                    if (depth == 0 && f.getName().equals("Android")) continue;
                    walkStorage(f, depth + 1, count, totalBytes, categoryBytes, largest);
                } else if (f.isFile()) {
                    long len = f.length();
                    count[0]++;
                    totalBytes[0] += len;
                    categoryBytes[categorizeFile(f.getName())] += len;
                    if (len >= 1024 * 1024) {
                        largest.add(f);
                        if (largest.size() > 300) {
                            Collections.sort(largest, (a, b) -> Long.compare(b.length(), a.length()));
                            while (largest.size() > 90) largest.remove(largest.size() - 1);
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }
    }

    private int categorizeFile(String name) {
        String n = name.toLowerCase();
        if (n.matches(".*\\.(jpg|jpeg|png|gif|webp|heic|bmp)$")) return 0;
        if (n.matches(".*\\.(mp4|mov|mkv|avi|3gp|webm)$")) return 1;
        if (n.matches(".*\\.(mp3|wav|flac|aac|m4a|ogg)$")) return 2;
        if (n.matches(".*\\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|md|epub)$")) return 3;
        if (n.endsWith(".apk")) return 4;
        if (n.matches(".*\\.(zip|rar|7z|tar|gz)$")) return 5;
        return 6;
    }

    private String deleteFilesJson(String pathsJson) {
        JSONArray result = new JSONArray();
        try {
            JSONArray paths = new JSONArray(pathsJson);
            for (int i = 0; i < Math.min(paths.length(), 200); i++) {
                String path = paths.getString(i);
                JSONObject item = new JSONObject();
                item.put("path", path);
                try {
                    File f = new File(path);
                    String canonical = f.getCanonicalPath();
                    boolean allowed = canonical.startsWith(STORAGE_ROOT + File.separator) && !canonical.equals(STORAGE_ROOT);
                    boolean ok = allowed && f.exists() && f.isFile() && f.delete();
                    item.put("ok", ok);
                } catch (Exception e) {
                    item.put("ok", false);
                }
                result.put(item);
            }
        } catch (Exception ignored) {
        }
        return result.toString();
    }

    private boolean launchAppByName(String name) {
        if (name == null || name.trim().isEmpty()) return false;
        String target = name.trim().toLowerCase();
        android.content.Intent main = new android.content.Intent(android.content.Intent.ACTION_MAIN, null);
        main.addCategory(android.content.Intent.CATEGORY_LAUNCHER);
        java.util.List<android.content.pm.ResolveInfo> apps =
                getPackageManager().queryIntentActivities(main, 0);
        for (android.content.pm.ResolveInfo ri : apps) {
            String label = String.valueOf(ri.loadLabel(getPackageManager())).toLowerCase();
            String pkg = ri.activityInfo.packageName.toLowerCase();
            if (label.equals(target) || label.contains(target) || pkg.contains(target)) {
                android.content.Intent launch = new android.content.Intent(android.content.Intent.ACTION_MAIN);
                launch.addCategory(android.content.Intent.CATEGORY_LAUNCHER);
                launch.setComponent(new android.content.ComponentName(ri.activityInfo.packageName, ri.activityInfo.name));
                launch.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    startActivity(launch);
                    return true;
                } catch (Exception ignored) {
                }
            }
        }
        return false;
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }
}
