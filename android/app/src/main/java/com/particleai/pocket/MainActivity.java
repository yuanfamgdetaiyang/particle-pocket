package com.particleai.pocket;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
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

import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String PREFS = "particle_pocket";
    private static final String KEY_URL = "gateway_url";
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int AUDIO_PERMISSION_REQUEST = 1002;
    private static final int SCAN_REQUEST = 1003;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingPermissionRequest;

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

        webView.setWebViewClient(new WebViewClient() {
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
            boolean ok = launchAppByName(name);
            return ok;
        }

        @JavascriptInterface
        public boolean openSystemSettings(String page) {
            String action = android.provider.Settings.ACTION_SETTINGS;
            String p = page == null ? "" : page;
            if ("storage".equals(p)) action = "android.settings.INTERNAL_STORAGE_SETTINGS";
            else if ("apps".equals(p)) action = android.provider.Settings.ACTION_APPLICATION_SETTINGS;
            else if ("battery".equals(p)) action = android.provider.Settings.ACTION_BATTERY_SAVER_SETTINGS;
            else if ("display".equals(p)) action = android.provider.Settings.ACTION_DISPLAY_SETTINGS;
            else if ("sound".equals(p)) action = android.provider.Settings.ACTION_SOUND_SETTINGS;
            else if ("wifi".equals(p)) action = android.provider.Settings.ACTION_WIFI_SETTINGS;
            else if ("accessibility".equals(p)) action = android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS;
            else if ("notifications".equals(p)) action = android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS;
            else if ("privacy".equals(p)) action = "android.settings.PRIVACY_SETTINGS";
            final String finalAction = action;
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(finalAction);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception e) {
                    try {
                        Intent fallback = new Intent(android.provider.Settings.ACTION_SETTINGS);
                        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(fallback);
                    } catch (Exception ignored) {
                    }
                }
            });
            return true;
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
