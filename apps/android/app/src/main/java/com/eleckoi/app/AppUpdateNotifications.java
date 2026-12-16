package com.eleckoi.app;

import android.app.*;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.util.Log;
import org.json.JSONObject;

/** One notification for the release, its download and the result. */
final class AppUpdateNotifications {
    static final String OPEN="com.eleckoi.app.OPEN_UPDATE";
    private static final String CHANNEL="app-updates";
    private static final int ID=42;
    private final Context context;
    private final NotificationManager manager;

    AppUpdateNotifications(Context context) {
        this.context=context;
        manager=context.getSystemService(NotificationManager.class);
    }

    private boolean enabled() {
        if (android.os.Build.VERSION.SDK_INT>=33 && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                !=PackageManager.PERMISSION_GRANTED) return false;
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,"版本更新",NotificationManager.IMPORTANCE_DEFAULT));
        return manager.areNotificationsEnabled()
            && manager.getNotificationChannel(CHANNEL).getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }

    boolean canReplaceSystemNotification() {
        return enabled() && context.checkSelfPermission("android.permission.DOWNLOAD_WITHOUT_NOTIFICATION")
            ==PackageManager.PERMISSION_GRANTED;
    }

    private Notification.Builder builder() {
        Intent open=new Intent(context,MainActivity.class).setAction(OPEN)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent intent=PendingIntent.getActivity(context,ID,open,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(context,CHANNEL).setContentIntent(intent)
            .setSmallIcon(android.R.drawable.stat_sys_download_done);
    }

    boolean release(String version) {
        return enabled() && post(builder().setContentTitle("ElecKoi 有新版本")
            .setContentText("v"+version+"，点击查看并下载").setAutoCancel(true));
    }

    void progress(String version, JSONObject value, String message) {
        int tenths=progressTenths(value);
        String label=progressLabel(value);
        post(builder().setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("正在下载 ElecKoi v"+version).setContentText(message==null ? label : label+" · "+message)
            .setProgress(1000,tenths,false).setCategory(Notification.CATEGORY_PROGRESS)
            .setOnlyAlertOnce(true).setOngoing(true));
    }

    static int progressTenths(JSONObject value) {
        return (int)Math.round(value.optDouble("percent",0)*10);
    }

    static String progressLabel(JSONObject value) {
        int tenths=progressTenths(value);
        if (tenths==0 && value.optLong("transferredBytes")>0) return "<0.1%";
        return tenths%10==0 ? (tenths/10)+"%" : (tenths/10.0)+"%";
    }

    void result(String version, String message) {
        post(builder().setContentTitle("ElecKoi v"+version).setContentText(message)
            .setOnlyAlertOnce(true).setAutoCancel(true));
    }

    void cancel() { manager.cancel(ID); }

    private boolean post(Notification.Builder notification) {
        try {
            manager.notify(ID,notification.build());
            return true;
        } catch (RuntimeException error) {
            Log.w("ElecKoiUpdates","Could not show update notification",error);
            return false;
        }
    }
}
