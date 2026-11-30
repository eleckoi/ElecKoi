package com.eleckoi.app;

import android.app.Activity;
import android.database.Cursor;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Log;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.BasePrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.FilePrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.PromptInstanceDelegate;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.PromptResponse;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

/** Owns file prompts, including provider I/O that must never hold up the native message queue. */
final class GeckoFilePrompts {
    private final Activity activity;
    private final BrowserSurface.Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final BrowserUploads uploads;
    private Selection active;
    private boolean closed;

    GeckoFilePrompts(Activity activity, BrowserSurface.Listener listener) {
        this.activity = activity;
        this.listener = listener;
        try { uploads = new BrowserUploads(activity.getCacheDir().toPath()); }
        catch (IOException failure) { throw new IllegalStateException("Upload cache could not be created", failure); }
    }

    GeckoResult<PromptResponse> show(FilePrompt prompt) {
        if (closed || active != null) return GeckoResult.fromValue(prompt.dismiss());
        Selection selection = new Selection(prompt);
        active = selection;
        prompt.setDelegate(selection);
        selection.cancelPicker = listener.chooseFiles(prompt.mimeTypes, prompt.type == FilePrompt.Type.MULTIPLE,
            false, prompt.type == FilePrompt.Type.FOLDER, "", selection::selected);
        return selection.result;
    }

    void dismiss() { if (active != null) active.dismiss(); }

    void close() {
        dismiss();
        closed = true;
        worker.execute(() -> {
            try { uploads.close(); }
            catch (IOException failure) { Log.e("ElecKoiUploads", "Upload cache cleanup failed", failure); }
        });
        worker.shutdown();
    }

    private void discard(List<File> staged) {
        if (closed) return; // Session cleanup owns every staged file after close.
        worker.execute(() -> {
            try { uploads.discard(staged); }
            catch (IOException failure) { Log.e("ElecKoiUploads", "Upload selection cleanup failed", failure); }
        });
    }

    private final class Selection implements PromptInstanceDelegate {
        final FilePrompt prompt;
        final GeckoResult<PromptResponse> result = new GeckoResult<>();
        Runnable cancelPicker;
        volatile boolean dismissed;

        Selection(FilePrompt prompt) { this.prompt = prompt; }

        void selected(Uri[] selection) {
            cancelPicker = null;
            if (active != this) return;
            if (selection == null) { dismiss(); return; }
            if (selection.length == 0 || (prompt.type != FilePrompt.Type.MULTIPLE && selection.length != 1)) {
                fail(new IOException("系统选择器返回的文件数量与请求不符"));
                return;
            }
            if (prompt.type == FilePrompt.Type.FOLDER) {
                if (selection[0] == null || !DocumentsContract.isTreeUri(selection[0])) {
                    fail(new IOException("系统选择器未返回文件夹"));
                    return;
                }
                confirm(selection);
                return;
            }
            worker.execute(() -> stage(selection));
        }

        void stage(Uri[] selection) {
            if (dismissed) return;
            try {
                List<BrowserUploads.Input> inputs = new ArrayList<>();
                for (Uri uri : selection) {
                    if (dismissed) return;
                    if (uri == null) throw new IOException("系统选择器未返回文件地址");
                    String name = null;
                    try (Cursor cursor = activity.getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                        if (cursor != null && cursor.moveToFirst()) name = cursor.getString(cursor.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME));
                    }
                    inputs.add(new BrowserUploads.Input(name, () -> activity.getContentResolver().openInputStream(uri)));
                }
                List<File> staged = uploads.stage(inputs, () -> dismissed);
                main.post(() -> {
                    if (active != this || !confirm(staged.stream().map(Uri::fromFile).toArray(Uri[]::new))) discard(staged);
                });
            } catch (Exception failure) { main.post(() -> { if (active == this) fail(failure); }); }
        }

        boolean confirm(Uri[] files) {
            if (prompt.isComplete()) { dismiss(); return false; }
            try {
                PromptResponse response = prompt.confirm(activity, files);
                finish(response);
                return true;
            } catch (RuntimeException failure) {
                fail(failure);
                return false;
            }
        }

        void fail(Exception failure) {
            listener.operationFailure("所选文件读取失败：" + (failure.getMessage() == null ? failure.toString() : failure.getMessage()));
            dismiss();
        }

        void dismiss() {
            dismissed = true;
            finish(prompt.isComplete() ? null : prompt.dismiss());
        }

        void finish(PromptResponse response) {
            if (active != this) return;
            active = null;
            prompt.setDelegate(null);
            if (cancelPicker != null) cancelPicker.run();
            if (response != null) result.complete(response);
        }

        @Override public void onPromptDismiss(BasePrompt ignored) { dismiss(); }
    }
}
