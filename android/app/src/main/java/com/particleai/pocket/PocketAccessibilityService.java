package com.particleai.pocket;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Bundle;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import org.json.JSONArray;
import org.json.JSONObject;

public class PocketAccessibilityService extends AccessibilityService {
    private static volatile PocketAccessibilityService instance;

    public static boolean isReady() {
        return instance != null;
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        super.onDestroy();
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
