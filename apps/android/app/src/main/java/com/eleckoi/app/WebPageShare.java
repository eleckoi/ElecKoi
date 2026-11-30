package com.eleckoi.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import java.util.UUID;
import java.util.function.Consumer;

import com.eleckoi.app.BrowserSurface.ShareOutcome;

/** Returns the Android Sharesheet outcome to the web prompt that opened it. */
final class WebPageShare {
    static final int REQUEST_CODE = 25;
    private final Activity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private Share active;

    WebPageShare(Activity activity) { this.activity = activity; }

    Runnable show(String title, String text, String url, Consumer<ShareOutcome> completion) {
        if (active != null || activity.isFinishing() || activity.isDestroyed()) {
            completion.accept(ShareOutcome.FAILED);
            return () -> {};
        }
        Share share = new Share(completion);
        active = share;
        try {
            String body = text == null || text.isEmpty() ? url : url == null || url.isEmpty() ? text : text + "\n" + url;
            Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain")
                .putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TEXT, body);
            String action = activity.getPackageName() + ".webshare." + UUID.randomUUID();
            ContextCompat.registerReceiver(activity, share.receiver, new IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED);
            share.registered = true;
            int flags = PendingIntent.FLAG_ONE_SHOT;
            if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
            share.callback = PendingIntent.getBroadcast(activity, 0, new Intent(action).setPackage(activity.getPackageName()), flags);
            Intent chooser = Intent.createChooser(send, null, share.callback.getIntentSender());
            if (Build.VERSION.SDK_INT >= 35) chooser.putExtra(Intent.EXTRA_CHOOSER_RESULT_INTENT_SENDER, share.callback.getIntentSender());
            activity.startActivityForResult(chooser, REQUEST_CODE);
        } catch (RuntimeException failure) {
            android.util.Log.w("ElecKoiShare", "Could not open Sharesheet", failure);
            share.finish(ShareOutcome.FAILED);
        }
        return () -> {
            if (active != share) return;
            share.complete(ShareOutcome.CANCELLED);
            activity.finishActivity(REQUEST_CODE);
        };
    }

    void returned(int resultCode) {
        Share share = active;
        if (share == null) return;
        share.returned = true;
        if (share.completed || resultCode == Activity.RESULT_OK) share.finish(ShareOutcome.SHARED);
        // The selection broadcast and activity result can be delivered in either order.
        else main.postDelayed(share.cancel, 300);
    }

    void dismiss() { if (active != null) active.finish(ShareOutcome.CANCELLED); }

    private final class Share {
        final Consumer<ShareOutcome> completion;
        final Runnable cancel = () -> finish(ShareOutcome.CANCELLED);
        final BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                if (active != Share.this) return;
                if (intent.hasExtra(Intent.EXTRA_CHOSEN_COMPONENT)
                    || (Build.VERSION.SDK_INT >= 35 && intent.hasExtra(Intent.EXTRA_CHOOSER_RESULT))) {
                    if (returned) finish(ShareOutcome.SHARED);
                    else complete(ShareOutcome.SHARED);
                }
            }
        };
        PendingIntent callback;
        boolean registered, completed, returned;

        Share(Consumer<ShareOutcome> completion) { this.completion = completion; }

        void complete(ShareOutcome outcome) {
            if (completed) return;
            completed = true;
            completion.accept(outcome);
        }

        void finish(ShareOutcome outcome) {
            if (active != this) return;
            active = null;
            main.removeCallbacks(cancel);
            if (registered) activity.unregisterReceiver(receiver);
            if (callback != null) callback.cancel();
            complete(outcome);
        }
    }
}
