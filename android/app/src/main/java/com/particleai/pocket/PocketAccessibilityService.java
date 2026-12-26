package com.particleai.pocket;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.TextView;

import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public class PocketAccessibilityService extends AccessibilityService {
    private static final String PREFS = "particle_pocket";
    private static volatile PocketAccessibilityService instance;
    private volatile boolean polling = false;
    private Thread pollThread;
    private View bubbleView;
    private WindowManager bubbleWindow;

    public static boolean isReady() {
        return instance != null;
    }

    public static void refreshBubble(Context context) {
        PocketAccessibilityService svc = instance;
        if (svc == null) return;
        boolean enabled = context.getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean("bubble_enabled", false);
        if (enabled) svc.showBubble();
        else svc.hideBubble();
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
        startPolling();
        refreshBubble(this);
    }

    @Override
    public void onDestroy() {
        polling = false;
        if (pollThread != null) pollThread.interrupt();
        hideBubble();
        if (instance == this) instance = null;
        super.onDestroy();
    }

    private void showBubble() {
        if (bubbleView != null) return;
        try {
            bubbleWindow = (WindowManager) getSystemService(WINDOW_SERVICE);
            TextView bubble = new TextView(this);
            bubble.setText("P1");
            bubble.setTextColor(Color.WHITE);
            bubble.setTextSize(14);
            bubble.setGravity(Gravity.CENTER);
            GradientDrawable bg = new GradientDrawable();
            bg.setShape(GradientDrawable.OVAL);
            bg.setColors(new int[]{Color.parseColor("#5b8cff"), Color.parseColor("#8a5bff")});
            bg.setGradientType(GradientDrawable.LINEAR_GRADIENT);
            bubble.setBackground(bg);
            bubble.setElevation(8f);
            int size = Math.round(54 * getResources().getDisplayMetrics().density);
            int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
                    : WindowManager.LayoutParams.TYPE_PHONE;
            WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                    size, size, type,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                    PixelFormat.TRANSLUCENT);
            params.gravity = Gravity.TOP | Gravity.START;
            params.x = Math.round(12 * getResources().getDisplayMetrics().density);
            params.y = Math.round(360 * getResources().getDisplayMetrics().density);
            bubble.setOnTouchListener(new View.OnTouchListener() {
                float downX;
                float downY;
                int startX;
                int startY;
                boolean moved;

                @Override
                public boolean onTouch(View v, MotionEvent event) {
                    switch (event.getAction()) {
                        case MotionEvent.ACTION_DOWN:
                            downX = event.getRawX();
                            downY = event.getRawY();
                            startX = params.x;
                            startY = params.y;
                            moved = false;
                            return true;
                        case MotionEvent.ACTION_MOVE:
                            int dx = Math.round(event.getRawX() - downX);
                            int dy = Math.round(event.getRawY() - downY);
                            if (Math.abs(dx) > 8 || Math.abs(dy) > 8) moved = true;
                            params.x = startX + dx;
                            params.y = startY + dy;
                            if (bubbleWindow != null) bubbleWindow.updateViewLayout(v, params);
                            return true;
                        case MotionEvent.ACTION_UP:
                            if (!moved) {
                                try {
                                    Intent open = new Intent(PocketAccessibilityService.this, MainActivity.class);
                                    open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                                    open.putExtra("open", "phone");
                                    startActivity(open);
                                } catch (Exception ignored) {
                                }
                            }
                            return true;
                    }
                    return false;
                }
            });
            bubbleWindow.addView(bubble, params);
            bubbleView = bubble;
        } catch (Exception e) {
            bubbleView = null;
        }
    }

    private void hideBubble() {
        if (bubbleView != null && bubbleWindow != null) {
            try {
                bubbleWindow.removeView(bubbleView);
            } catch (Exception ignored) {
            }
        }
        bubbleView = null;
    }

    private String getClipboardText() {
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null || !cm.hasPrimaryClip() || cm.getPrimaryClip() == null) return "";
            CharSequence text = cm.getPrimaryClip().getItemAt(0).coerceToText(this);
            return text == null ? "" : text.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private void startPolling() {
        if (polling) return;
        polling = true;
        pollThread = new Thread(() -> {
            while (polling) {
                boolean handled = false;
                try {
                    SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
                    String base = prefs.getString("agent_url", "");
                    String token = prefs.getString("agent_token", "");
                    if (base != null && !base.isEmpty()) {
                        handled = pollOnce(base, token == null ? "" : token);
                    }
                } catch (Exception ignored) {
                }
                try {
                    Thread.sleep(handled ? 150 : 1300);
                } catch (InterruptedException e) {
                    break;
                }
            }
        }, "pocket-agent-poll");
        pollThread.setDaemon(true);
        pollThread.start();
    }

    private boolean pollOnce(String base, String token) throws Exception {
        String url = base + "/api/phone/poll" + (token.isEmpty() ? "" : "?token=" + URLEncoder.encode(token, "UTF-8"));
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(3000);
        conn.setReadTimeout(5000);
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json");
        JSONObject body = new JSONObject();
        body.put("accessibility", true);
        body.put("platform", "android");
        body.put("background", true);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(body.toString().getBytes(StandardCharsets.UTF_8));
        }
        if (conn.getResponseCode() != 200) return false;
        String text = readStream(conn.getInputStream());
        conn.disconnect();
        JSONObject msg = new JSONObject(text);
        if (!msg.has("command") || msg.isNull("command")) return false;
        JSONObject command = msg.getJSONObject("command");
        JSONObject outcome = executeCommand(command);
        outcome.put("id", command.optString("id"));
        String resultUrl = base + "/api/phone/result" + (token.isEmpty() ? "" : "?token=" + URLEncoder.encode(token, "UTF-8"));
        HttpURLConnection post = (HttpURLConnection) new URL(resultUrl).openConnection();
        post.setConnectTimeout(3000);
        post.setReadTimeout(5000);
        post.setRequestMethod("POST");
        post.setDoOutput(true);
        post.setRequestProperty("Content-Type", "application/json");
        try (OutputStream os = post.getOutputStream()) {
            os.write(outcome.toString().getBytes(StandardCharsets.UTF_8));
        }
        post.getResponseCode();
        post.disconnect();
        return true;
    }

    public static String ocrScreenJsonStatic() {
        PocketAccessibilityService svc = instance;
        if (svc == null) return "{\"ok\":false,\"nodes\":[],\"error\":\"无障碍服务未开启\"}";
        return svc.ocrScreenJson();
    }

    private String ocrScreenJson() {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", true);
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                out.put("ok", false);
                out.put("error", "截图 OCR 需要 Android 11 及以上");
                out.put("nodes", new JSONArray());
                return out.toString();
            }
            final CountDownLatch latch = new CountDownLatch(1);
            final StringBuilder errorRef = new StringBuilder();
            final JSONArray nodes = new JSONArray();
            takeScreenshot(Display.DEFAULT_DISPLAY, getMainExecutor(), new TakeScreenshotCallback() {
                @Override
                public void onSuccess(ScreenshotResult screenshot) {
                    Bitmap bitmap = null;
                    try {
                        Bitmap hw = Bitmap.wrapHardwareBuffer(screenshot.getHardwareBuffer(), screenshot.getColorSpace());
                        if (hw != null) bitmap = hw.copy(Bitmap.Config.ARGB_8888, false);
                    } catch (Exception e) {
                        errorRef.append(e.getMessage() == null ? "截图失败" : e.getMessage());
                    }
                    if (bitmap == null) {
                        if (errorRef.length() == 0) errorRef.append("截图失败");
                        latch.countDown();
                        return;
                    }
                    TextRecognizer recognizer = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build());
                    recognizer.process(InputImage.fromBitmap(bitmap, 0))
                            .addOnSuccessListener(text -> {
                                try {
                                    for (Text.TextBlock block : text.getTextBlocks()) {
                                        for (Text.Line line : block.getLines()) {
                                            String t = line.getText();
                                            if (t == null || t.trim().isEmpty()) continue;
                                            JSONObject item = new JSONObject();
                                            String trimmed = t.trim();
                                            item.put("t", trimmed.length() > 120 ? trimmed.substring(0, 120) : trimmed);
                                            item.put("d", "");
                                            Rect b = line.getBoundingBox();
                                            JSONArray arr = new JSONArray();
                                            if (b != null) {
                                                arr.put(b.left);
                                                arr.put(b.top);
                                                arr.put(b.right);
                                                arr.put(b.bottom);
                                            }
                                            item.put("b", arr);
                                            item.put("c", false);
                                            item.put("e", false);
                                            nodes.put(item);
                                        }
                                    }
                                } catch (Exception e) {
                                    errorRef.append(e.getMessage() == null ? "OCR 失败" : e.getMessage());
                                }
                                latch.countDown();
                            })
                            .addOnFailureListener(e -> {
                                errorRef.append(e.getMessage() == null ? "OCR 失败" : e.getMessage());
                                latch.countDown();
                            });
                }

                @Override
                public void onFailure(int errorCode) {
                    errorRef.append("截图失败(").append(errorCode).append(")");
                    latch.countDown();
                }
            });
            latch.await(8, TimeUnit.SECONDS);
            out.put("nodes", nodes);
            out.put("source", "ocr");
            if (nodes.length() == 0 && errorRef.length() > 0) out.put("error", errorRef.toString());
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("nodes", new JSONArray());
                out.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {
            }
        }
        return out.toString();
    }

    private static String readStream(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int n;
        while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
        return out.toString("UTF-8");
    }

    private JSONObject executeCommand(JSONObject cmd) {
        JSONObject out = new JSONObject();
        try {
            String action = cmd.optString("action");
            boolean ok = false;
            Object result = "";
            Context context = getApplicationContext();
            switch (action) {
                case "read_screen": {
                    String screenJson = readScreenJson();
                    JSONObject parsed = new JSONObject(screenJson);
                    JSONArray screenNodes = parsed.optJSONArray("nodes");
                    if (screenNodes != null && screenNodes.length() > 0) {
                        ok = true;
                        result = screenJson;
                    } else {
                        String ocrJson = ocrScreenJson();
                        JSONObject ocrObj = new JSONObject(ocrJson);
                        JSONArray ocrNodes = ocrObj.optJSONArray("nodes");
                        result = (ocrNodes != null && ocrNodes.length() > 0) ? ocrJson : screenJson;
                        ok = true;
                    }
                    break;
                }
                case "ocr_screen": {
                    String ocrJson = ocrScreenJson();
                    result = ocrJson;
                    JSONObject ocrObj = new JSONObject(ocrJson);
                    JSONArray ocrNodes = ocrObj.optJSONArray("nodes");
                    ok = ocrNodes != null && ocrNodes.length() > 0;
                    break;
                }
                case "tap_text":
                    ok = tapText(cmd.optString("text"));
                    break;
                case "tap":
                    ok = tapAt((float) cmd.optDouble("x"), (float) cmd.optDouble("y"));
                    break;
                case "input":
                    ok = setText(cmd.optString("text"));
                    break;
                case "back":
                case "home":
                case "recents":
                    ok = globalAction(action);
                    break;
                case "swipe":
                    ok = swipe((float) cmd.optDouble("x1"), (float) cmd.optDouble("y1"),
                            (float) cmd.optDouble("x2"), (float) cmd.optDouble("y2"), 300);
                    break;
                case "open_app":
                    ok = PhoneActions.openApp(context, cmd.optString("name"));
                    break;
                case "open_settings":
                    ok = PhoneActions.openSettings(context, cmd.optString("page"));
                    break;
                case "scan_storage":
                case "storage_overview":
                    ok = true;
                    result = PhoneActions.scanStorageJson(context);
                    break;
                case "delete_files": {
                    JSONArray paths = cmd.optJSONArray("paths");
                    String raw = PhoneActions.deleteFilesJson(paths == null ? "[]" : paths.toString());
                    result = raw;
                    ok = raw.contains("\"ok\":true");
                    break;
                }
                case "open_files_access":
                    ok = PhoneActions.openAllFilesSettings(context);
                    break;
                case "clipboard_get":
                    result = getClipboardText();
                    ok = true;
                    break;
                case "clipboard_set":
                    ok = copyToClipboard(cmd.optString("text"));
                    break;
                default:
                    result = "未知动作：" + action;
                    break;
            }
            out.put("ok", ok);
            out.put("result", result);
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("result", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
    }

    @Override
    public void onInterrupt() {
    }

    public static String readScreenJson() {
        PocketAccessibilityService svc = instance;
        JSONObject result = new JSONObject();
        try {
            result.put("ok", svc != null);
            if (svc == null) return result.toString();
            AccessibilityNodeInfo root = svc.getRootInActiveWindow();
            if (root == null) {
                result.put("nodes", new JSONArray());
                return result.toString();
            }
            CharSequence pkg = root.getPackageName();
            result.put("pkg", pkg == null ? "" : pkg.toString());
            JSONArray nodes = new JSONArray();
            collectNodes(root, nodes, 0, 80);
            result.put("nodes", nodes);
        } catch (Exception e) {
            try {
                result.put("error", e.getMessage() == null ? "read failed" : e.getMessage());
            } catch (Exception ignored) {
            }
        }
        return result.toString();
    }

    private static void collectNodes(AccessibilityNodeInfo node, JSONArray out, int depth, int limit) {
        if (node == null || depth > 14 || out.length() >= limit) return;
        try {
            if (!node.isVisibleToUser()) return;
            CharSequence text = node.getText();
            CharSequence desc = node.getContentDescription();
            String t = text == null ? "" : text.toString().trim();
            String d = desc == null ? "" : desc.toString().trim();
            boolean clickable = node.isClickable();
            boolean editable = node.isEditable();
            if (!t.isEmpty() || !d.isEmpty() || clickable || editable) {
                Rect bounds = new Rect();
                node.getBoundsInScreen(bounds);
                if (bounds.width() > 0 && bounds.height() > 0) {
                    JSONObject item = new JSONObject();
                    item.put("t", t.length() > 120 ? t.substring(0, 120) : t);
                    item.put("d", d.length() > 120 ? d.substring(0, 120) : d);
                    JSONArray b = new JSONArray();
                    b.put(bounds.left);
                    b.put(bounds.top);
                    b.put(bounds.right);
                    b.put(bounds.bottom);
                    item.put("b", b);
                    item.put("c", clickable);
                    item.put("e", editable);
                    item.put("f", node.isFocused());
                    CharSequence cls = node.getClassName();
                    item.put("cls", cls == null ? "" : cls.toString());
                    out.put(item);
                }
            }
            for (int i = 0; i < node.getChildCount() && out.length() < limit; i++) {
                collectNodes(node.getChild(i), out, depth + 1, limit);
            }
        } catch (Exception ignored) {
        }
    }

    public static boolean tapText(String text) {
        PocketAccessibilityService svc = instance;
        if (svc == null || text == null || text.trim().isEmpty()) return false;
        try {
            AccessibilityNodeInfo root = svc.getRootInActiveWindow();
            AccessibilityNodeInfo found = findNodeByText(root, text.trim(), 0);
            if (found == null) return false;
            AccessibilityNodeInfo current = found;
            while (current != null) {
                if (current.isClickable()) {
                    if (current.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true;
                    break;
                }
                current = current.getParent();
            }
            Rect bounds = new Rect();
            found.getBoundsInScreen(bounds);
            if (bounds.width() <= 0 || bounds.height() <= 0) return false;
            return tapAt(bounds.exactCenterX(), bounds.exactCenterY());
        } catch (Exception e) {
            return false;
        }
    }

    private static AccessibilityNodeInfo findNodeByText(AccessibilityNodeInfo node, String text, int depth) {
        if (node == null || depth > 16) return null;
        try {
            CharSequence t = node.getText();
            CharSequence d = node.getContentDescription();
            String ts = t == null ? "" : t.toString().trim();
            String ds = d == null ? "" : d.toString().trim();
            if ((!ts.isEmpty() && (ts.equals(text) || ts.contains(text))) || (!ds.isEmpty() && (ds.equals(text) || ds.contains(text)))) {
                return node;
            }
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo found = findNodeByText(node.getChild(i), text, depth + 1);
                if (found != null) return found;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    public static boolean setText(String text) {
        PocketAccessibilityService svc = instance;
        if (svc == null || text == null) return false;
        try {
            AccessibilityNodeInfo root = svc.getRootInActiveWindow();
            AccessibilityNodeInfo edit = findEditable(root, true, 0);
            if (edit == null) edit = findEditable(root, false, 0);
            if (edit == null) return false;
            edit.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
            Bundle args = new Bundle();
            args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
            return edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        } catch (Exception e) {
            return false;
        }
    }

    private static AccessibilityNodeInfo findEditable(AccessibilityNodeInfo node, boolean requireFocus, int depth) {
        if (node == null || depth > 16) return null;
        try {
            if (node.isEditable() && (!requireFocus || node.isFocused())) return node;
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo found = findEditable(node.getChild(i), requireFocus, depth + 1);
                if (found != null) return found;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    public static boolean tapAt(float x, float y) {
        PocketAccessibilityService svc = instance;
        if (svc == null) return false;
        Path path = new Path();
        path.moveTo(Math.max(0, x), Math.max(0, y));
        GestureDescription.StrokeDescription stroke = new GestureDescription.StrokeDescription(path, 0, 80);
        GestureDescription gesture = new GestureDescription.Builder().addStroke(stroke).build();
        return svc.dispatchGesture(gesture, null, null);
    }

    public static boolean swipe(float x1, float y1, float x2, float y2, int durationMs) {
        PocketAccessibilityService svc = instance;
        if (svc == null) return false;
        Path path = new Path();
        path.moveTo(Math.max(0, x1), Math.max(0, y1));
        path.lineTo(Math.max(0, x2), Math.max(0, y2));
        GestureDescription.StrokeDescription stroke =
                new GestureDescription.StrokeDescription(path, 0, Math.max(100, Math.min(2000, durationMs)));
        GestureDescription gesture = new GestureDescription.Builder().addStroke(stroke).build();
        return svc.dispatchGesture(gesture, null, null);
    }

    public static boolean globalAction(String action) {
        PocketAccessibilityService svc = instance;
        if (svc == null) return false;
        int code;
        if ("back".equals(action)) code = AccessibilityService.GLOBAL_ACTION_BACK;
        else if ("home".equals(action)) code = AccessibilityService.GLOBAL_ACTION_HOME;
        else if ("recents".equals(action)) code = AccessibilityService.GLOBAL_ACTION_RECENTS;
        else return false;
        return svc.performGlobalAction(code);
    }

    public static boolean copyToClipboard(String text) {
        PocketAccessibilityService svc = instance;
        if (svc == null || text == null) return false;
        try {
            ClipboardManager cm = (ClipboardManager) svc.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null) return false;
            cm.setPrimaryClip(ClipData.newPlainText("particle-pocket", text));
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
