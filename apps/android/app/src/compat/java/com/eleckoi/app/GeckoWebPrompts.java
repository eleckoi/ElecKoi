package com.eleckoi.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import org.mozilla.geckoview.AllowOrDeny;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.*;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

/** Adapts Gecko's document prompts to native dialogs and the Android Sharesheet. */
final class GeckoWebPrompts {
    private final Activity activity;
    private final BooleanSupplier dark;
    private final BrowserSurface.Listener listener;
    private Request active;

    GeckoWebPrompts(Activity activity, BooleanSupplier dark, BrowserSurface.Listener listener) {
        this.activity = activity;
        this.dark = dark;
        this.listener = listener;
    }

    GeckoResult<PromptResponse> alert(AlertPrompt prompt) {
        Request request = begin(prompt);
        request.show(builder().setTitle(prompt.title).setMessage(prompt.message)
            .setPositiveButton(android.R.string.ok, (dialog, which) -> request.dismiss()));
        return request.result;
    }

    GeckoResult<PromptResponse> confirm(ButtonPrompt prompt) {
        Request request = begin(prompt);
        request.show(builder().setTitle(prompt.title).setMessage(prompt.message)
            .setNegativeButton(android.R.string.cancel, (dialog, which) -> request.finish(() -> prompt.confirm(ButtonPrompt.Type.NEGATIVE)))
            .setPositiveButton(android.R.string.ok, (dialog, which) -> request.finish(() -> prompt.confirm(ButtonPrompt.Type.POSITIVE))));
        return request.result;
    }

    GeckoResult<PromptResponse> text(TextPrompt prompt) {
        Request request = begin(prompt);
        var builder = builder().setTitle(prompt.title).setMessage(prompt.message);
        Context context = builder.getContext();
        var input = new EditText(context);
        input.setSingleLine(true);
        input.setText(prompt.defaultValue);
        input.setSelectAllOnFocus(true);
        var content = new FrameLayout(context);
        int padding = Math.round(24 * context.getResources().getDisplayMetrics().density);
        content.setPaddingRelative(padding, 0, padding, 0);
        content.addView(input);
        request.show(builder.setView(content).setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(android.R.string.ok, (dialog, which) -> request.finish(() -> prompt.confirm(input.getText().toString()))));
        if (request.dialog != null) {
            input.requestFocus();
            request.dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        }
        return request.result;
    }

    GeckoResult<PromptResponse> leave(BeforeUnloadPrompt prompt) {
        Request request = begin(prompt);
        request.cancel = () -> prompt.confirm(AllowOrDeny.DENY);
        request.show(builder().setTitle(R.string.gecko_leave_title).setMessage(R.string.gecko_leave_message)
            .setNegativeButton(R.string.gecko_stay, null)
            .setPositiveButton(R.string.gecko_leave, (dialog, which) -> request.finish(() -> prompt.confirm(AllowOrDeny.ALLOW))));
        return request.result;
    }

    GeckoResult<PromptResponse> folder(FolderUploadPrompt prompt) {
        Request request = begin(prompt);
        request.cancel = () -> prompt.confirm(AllowOrDeny.DENY);
        var builder = builder().setTitle(R.string.gecko_folder_upload);
        if (prompt.directoryName != null) builder.setMessage(prompt.directoryName);
        request.show(builder.setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(R.string.gecko_upload, (dialog, which) -> request.finish(() -> prompt.confirm(AllowOrDeny.ALLOW))));
        return request.result;
    }

    GeckoResult<PromptResponse> dateTime(DateTimePrompt prompt) {
        Request request = begin(prompt);
        var builder = builder().setTitle(prompt.title == null || prompt.title.isEmpty() ? activity.getString(R.string.gecko_date_time) : prompt.title);
        var input = new GeckoDateTimeInput(builder.getContext(), prompt, theme());
        request.closeChild = input::dismissPicker;
        request.show(builder.setView(input.view).setNegativeButton(android.R.string.cancel, null)
            .setNeutralButton(R.string.gecko_clear_value, (dialog, which) -> request.finish(() -> prompt.confirm("")))
            .setPositiveButton(android.R.string.ok, null));
        if (request.dialog != null) {
            request.dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(ignored -> {
                String value = input.read();
                if (value != null) request.finish(() -> prompt.confirm(value));
            });
        }
        return request.result;
    }

    GeckoResult<PromptResponse> share(SharePrompt prompt) {
        Request request = begin(prompt);
        request.cancel = () -> prompt.confirm(SharePrompt.Result.ABORT);
        request.closeChild = listener.share(prompt.title, prompt.text, prompt.uri, outcome -> {
            int reply = switch (outcome) {
                case SHARED -> SharePrompt.Result.SUCCESS;
                case CANCELLED -> SharePrompt.Result.ABORT;
                case FAILED -> SharePrompt.Result.FAILURE;
            };
            request.closeChild = null;
            request.finish(() -> prompt.confirm(reply));
        });
        return request.result;
    }

    void dismiss() { if (active != null) active.dismiss(); }

    private Request begin(BasePrompt prompt) {
        dismiss();
        Request request = new Request(prompt);
        active = request;
        prompt.setDelegate(request);
        return request;
    }

    private int theme() { return dark.getAsBoolean() ? android.R.style.Theme_Material_Dialog_Alert : android.R.style.Theme_Material_Light_Dialog_Alert; }
    private AlertDialog.Builder builder() { return new AlertDialog.Builder(activity, theme()); }

    private final class Request implements PromptInstanceDelegate {
        final BasePrompt prompt;
        final GeckoResult<PromptResponse> result = new GeckoResult<>();
        AlertDialog dialog;
        Runnable closeChild;
        Supplier<PromptResponse> cancel;

        Request(BasePrompt prompt) { this.prompt = prompt; cancel = prompt::dismiss; }

        void show(AlertDialog.Builder builder) {
            if (activity.isFinishing() || activity.isDestroyed()) { dismiss(); return; }
            try {
                dialog = builder.create();
                dialog.setOnDismissListener(ignored -> dismiss());
                dialog.show();
            } catch (RuntimeException failure) {
                listener.operationFailure("网页弹窗打开失败：" + failure.getMessage());
                dismiss();
            }
        }

        void dismiss() { finish(cancel); }

        void finish(Supplier<PromptResponse> response) {
            if (active != this) return;
            active = null;
            prompt.setDelegate(null);
            if (closeChild != null) closeChild.run();
            if (dialog != null) { dialog.setOnDismissListener(null); dialog.dismiss(); dialog = null; }
            if (!prompt.isComplete()) result.complete(response.get());
        }

        @Override public void onPromptDismiss(BasePrompt ignored) { finish(prompt::dismiss); }
    }
}
