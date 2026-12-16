package com.eleckoi.app;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Recheck the saved system task even if the app was reclaimed during the transfer. */
public final class AppUpdateDownloadReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) return;
        long id=intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID,-1);
        AppUpdates updates=((ElecKoiApplication)context.getApplicationContext()).updates();
        PendingResult pending=goAsync();
        updates.downloadCompleted(id,pending::finish);
    }
}
