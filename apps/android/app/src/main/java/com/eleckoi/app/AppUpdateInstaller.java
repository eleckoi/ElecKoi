package com.eleckoi.app;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.os.Build;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;

final class AppUpdateInstaller {
    private AppUpdateInstaller() {}

    static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    static void verifyIdentity(Context context, File apk, long expectedVersion) throws IOException {
        PackageInfo info = context.getPackageManager().getPackageArchiveInfo(apk.getPath(), 0);
        if (info == null || !context.getPackageName().equals(info.packageName) || versionCode(info) != expectedVersion) {
            throw new IOException("APK 的包名或版本与更新清单不一致。");
        }
    }

    static int stage(Context context, File apk) throws IOException {
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        params.setSize(apk.length());
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id);
             OutputStream output = session.openWrite("base.apk", 0, apk.length())) {
            Files.copy(apk.toPath(), output);
            session.fsync(output);
            return id;
        } catch (IOException | RuntimeException failure) {
            try { installer.abandonSession(id); } catch (RuntimeException cleanup) { failure.addSuppressed(cleanup); }
            throw failure;
        }
    }

    static void commit(Context context, int id) throws IOException {
        Intent callback = new Intent(context, AppUpdateInstallReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
        PendingIntent result = PendingIntent.getBroadcast(context, id, callback, flags);
        try (PackageInstaller.Session session = context.getPackageManager().getPackageInstaller().openSession(id)) {
            session.commit(result.getIntentSender());
        }
    }
}
