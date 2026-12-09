package com.eleckoi.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class AppUpdateInstallReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        ((ElecKoiApplication) context.getApplicationContext()).updates().installResult(intent);
    }
}
