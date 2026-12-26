package com.particleai.pocket;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class PhoneActions {
    public static final String STORAGE_ROOT = Environment.getExternalStorageDirectory().getAbsolutePath();

    public static boolean hasAllFilesAccess(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return context.checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    public static boolean openApp(Context context, String name) {
        if (context == null || name == null || name.trim().isEmpty()) return false;
        String target = name.trim().toLowerCase();
        Intent main = new Intent(Intent.ACTION_MAIN, null);
        main.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> apps = context.getPackageManager().queryIntentActivities(main, 0);
        for (ResolveInfo ri : apps) {
            String label = String.valueOf(ri.loadLabel(context.getPackageManager())).toLowerCase();
            String pkg = ri.activityInfo.packageName.toLowerCase();
            if (label.equals(target) || label.contains(target) || pkg.contains(target)) {
                Intent launch = new Intent(Intent.ACTION_MAIN);
                launch.addCategory(Intent.CATEGORY_LAUNCHER);
                launch.setComponent(new android.content.ComponentName(ri.activityInfo.packageName, ri.activityInfo.name));
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    context.startActivity(launch);
                    return true;
                } catch (Exception ignored) {
                }
            }
        }
        return false;
    }

    public static boolean openSettings(Context context, String page) {
        if (context == null) return false;
        String action = Settings.ACTION_SETTINGS;
        String p = page == null ? "" : page;
        if ("storage".equals(p)) action = "android.settings.INTERNAL_STORAGE_SETTINGS";
        else if ("apps".equals(p)) action = Settings.ACTION_APPLICATION_SETTINGS;
        else if ("battery".equals(p)) action = Settings.ACTION_BATTERY_SAVER_SETTINGS;
        else if ("display".equals(p)) action = Settings.ACTION_DISPLAY_SETTINGS;
        else if ("sound".equals(p)) action = Settings.ACTION_SOUND_SETTINGS;
        else if ("wifi".equals(p)) action = Settings.ACTION_WIFI_SETTINGS;
        else if ("accessibility".equals(p)) action = Settings.ACTION_ACCESSIBILITY_SETTINGS;
        else if ("notifications".equals(p)) action = Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS;
        else if ("privacy".equals(p)) action = "android.settings.PRIVACY_SETTINGS";
        try {
            Intent intent = new Intent(action);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            return true;
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(fallback);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }
    }

    public static boolean openAllFilesSettings(Context context) {
        if (context == null) return false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                intent.setData(Uri.parse("package:" + context.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                return true;
            }
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + context.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static String scanStorageJson(Context context) {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", true);
            out.put("allFiles", hasAllFilesAccess(context));
            StatFs stat = new StatFs(STORAGE_ROOT);
            out.put("totalBytes", stat.getTotalBytes());
            out.put("freeBytes", stat.getAvailableBytes());
            if (!hasAllFilesAccess(context)) {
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

    private static void walkStorage(File dir, int depth, int[] count, long[] totalBytes, long[] categoryBytes, List<File> largest) {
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

    private static int categorizeFile(String name) {
        String n = name.toLowerCase();
        if (n.matches(".*\\.(jpg|jpeg|png|gif|webp|heic|bmp)$")) return 0;
        if (n.matches(".*\\.(mp4|mov|mkv|avi|3gp|webm)$")) return 1;
        if (n.matches(".*\\.(mp3|wav|flac|aac|m4a|ogg)$")) return 2;
        if (n.matches(".*\\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|md|epub)$")) return 3;
        if (n.endsWith(".apk")) return 4;
        if (n.matches(".*\\.(zip|rar|7z|tar|gz)$")) return 5;
        return 6;
    }

    public static String deleteFilesJson(String pathsJson) {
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
}
