package com.eleckoi.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.GridLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.BasePrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.ColorPrompt;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.PromptInstanceDelegate;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.PromptResponse;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.function.BooleanSupplier;
import java.util.regex.Pattern;

/** Presents Gecko's HTML color prompt and completes it through the native prompt contract. */
final class GeckoColorPrompts {
    private static final Pattern RGB_HEX = Pattern.compile("#?[0-9a-fA-F]{6}");
    private static final List<String> DEFAULT_COLORS = Collections.unmodifiableList(Arrays.asList(
        "#ffffff", "#aaaaaa", "#555555", "#000000",
        "#ff4444", "#ff8800", "#ffbb33", "#669900",
        "#33b5e5", "#0099cc", "#3a74e1", "#aa66cc"
    ));

    private final Activity activity;
    private final BooleanSupplier dark;
    private Selection active;

    GeckoColorPrompts(Activity activity, BooleanSupplier dark) {
        this.activity = activity;
        this.dark = dark;
    }

    GeckoResult<PromptResponse> show(ColorPrompt prompt) {
        dismiss();
        if (activity.isFinishing() || activity.isDestroyed()) return GeckoResult.fromValue(prompt.dismiss());
        Selection selection = new Selection(prompt);
        active = selection;
        try {
            selection.show();
        } catch (RuntimeException failure) {
            selection.close();
            prompt.dismiss();
            selection.result.completeExceptionally(failure);
        }
        return selection.result;
    }

    void dismiss() {
        if (active != null) active.finish(null);
    }

    static String normalizeColor(String value) {
        if (value == null) return null;
        String hex = value.trim();
        if (!RGB_HEX.matcher(hex).matches()) return null;
        return (hex.startsWith("#") ? hex : "#" + hex).toLowerCase(Locale.ROOT);
    }

    static String rgbHex(int color) {
        return String.format(Locale.ROOT, "#%06x", color & 0xffffff);
    }

    static List<String> palette(String[] predefinedValues) {
        var colors = new LinkedHashSet<String>();
        if (predefinedValues != null) {
            for (String value : predefinedValues) {
                String color = normalizeColor(value);
                if (color != null) colors.add(color);
            }
        }
        return colors.isEmpty() ? DEFAULT_COLORS : new ArrayList<>(colors);
    }

    private int dp(int value) {
        return Math.round(value * activity.getResources().getDisplayMetrics().density);
    }

    private GradientDrawable swatch(int color, int outline) {
        var drawable = new GradientDrawable();
        drawable.setSize(dp(28), dp(28));
        drawable.setCornerRadius(dp(4));
        drawable.setStroke(dp(1), outline);
        drawable.setColor(color);
        return drawable;
    }

    private final class Selection implements PromptInstanceDelegate {
        final ColorPrompt prompt;
        final GeckoResult<PromptResponse> result = new GeckoResult<>();
        AlertDialog dialog;
        private EditText colorInput;
        private boolean updatingFromSliders;

        Selection(ColorPrompt prompt) {
            this.prompt = prompt;
            prompt.setDelegate(this);
        }

        void show() {
            boolean darkMode = dark.getAsBoolean();
            int outline = darkMode ? 0xff8a8a8a : 0xff767676;
            var builder = new AlertDialog.Builder(activity, darkMode
                ? android.R.style.Theme_Material_Dialog_Alert : android.R.style.Theme_Material_Light_Dialog_Alert);
            var context = builder.getContext();
            var form = new LinearLayout(context);
            form.setOrientation(LinearLayout.VERTICAL);
            form.setPadding(dp(24), dp(12), dp(24), dp(8));
            form.setFocusableInTouchMode(true);

            var row = new LinearLayout(context);
            row.setGravity(Gravity.CENTER_VERTICAL);
            var preview = new View(context);
            var previewSwatch = swatch(Color.TRANSPARENT, outline);
            preview.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            preview.setBackground(previewSwatch);
            row.addView(preview, dp(36), dp(36));
            var input = new EditText(context);
            input.setSingleLine();
            input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
            input.setImeOptions(EditorInfo.IME_ACTION_DONE);
            input.setHint("#RRGGBB");
            input.setContentDescription(context.getString(R.string.gecko_color_code));
            var inputLayout = new LinearLayout.LayoutParams(0, dp(52), 1);
            inputLayout.setMarginStart(dp(12));
            row.addView(input, inputLayout);
            form.addView(row);

            var sliders = new GeckoColorSliders(context, this::applyVisualColor);
            sliders.setVisibility(View.GONE);
            input.addTextChangedListener(new TextWatcher() {
                @Override public void beforeTextChanged(CharSequence text, int start, int count, int after) {}
                @Override public void onTextChanged(CharSequence text, int start, int before, int count) {
                    String color = normalizeColor(text.toString());
                    int rgb = color == null ? Color.TRANSPARENT : Color.parseColor(color);
                    previewSwatch.setColor(rgb);
                    if (color != null && !updatingFromSliders) sliders.setColor(rgb);
                }
                @Override public void afterTextChanged(Editable text) {}
            });
            colorInput = input;
            input.setText(normalizeColor(prompt.defaultValue));

            var grid = new GridLayout(context);
            int columns = 4;
            grid.setColumnCount(columns);
            List<String> colors = palette(prompt.predefinedValues);
            for (int index = 0; index < colors.size(); index++) {
                String color = colors.get(index);
                var button = new ImageButton(context);
                button.setContentDescription(color);
                button.setImageDrawable(swatch(Color.parseColor(color), outline));
                button.setOnClickListener(view -> input.setText(color));
                var cell = new GridLayout.LayoutParams(GridLayout.spec(index / columns), GridLayout.spec(index % columns, 1f));
                cell.width = 0;
                cell.height = dp(48);
                grid.addView(button, cell);
            }
            var modeButton = new Button(context, null, android.R.attr.borderlessButtonStyle);
            modeButton.setMinHeight(dp(48));
            modeButton.setText(R.string.gecko_custom_color);
            modeButton.setOnClickListener(view -> {
                if (input.hasFocus()) {
                    context.getSystemService(InputMethodManager.class).hideSoftInputFromWindow(input.getWindowToken(), 0);
                    form.requestFocus();
                }
                boolean custom = sliders.getVisibility() != View.VISIBLE;
                sliders.setVisibility(custom ? View.VISIBLE : View.GONE);
                grid.setVisibility(custom ? View.GONE : View.VISIBLE);
                modeButton.setText(custom ? R.string.gecko_preset_colors : R.string.gecko_custom_color);
            });
            form.addView(modeButton);
            form.addView(grid);
            form.addView(sliders);

            var scroll = new ScrollView(context);
            scroll.addView(form);
            if (prompt.title == null || prompt.title.trim().isEmpty()) builder.setTitle(R.string.gecko_choose_color);
            else builder.setTitle(prompt.title);
            dialog = builder.setView(scroll).setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(android.R.string.ok, null).create();
            dialog.setOnDismissListener(ignored -> finish(null));
            dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN
                | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            form.requestFocus();
            dialog.show();

            Runnable confirm = () -> {
                String color = normalizeColor(input.getText().toString());
                if (color == null) {
                    input.setError(context.getString(R.string.gecko_invalid_color));
                    input.requestFocus();
                } else {
                    finish(color);
                }
            };
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> confirm.run());
            input.setOnEditorActionListener((view, action, event) -> {
                if (action != EditorInfo.IME_ACTION_DONE) return false;
                confirm.run();
                return true;
            });
        }

        private void applyVisualColor(int color) {
            // Keep the selected hue through gray or black, where RGB cannot encode it.
            updatingFromSliders = true;
            try {
                colorInput.setText(rgbHex(color));
            } finally {
                updatingFromSliders = false;
            }
        }

        @Override public void onPromptDismiss(BasePrompt dismissed) {
            finish(null);
        }

        void finish(String color) {
            if (active != this) return;
            close();
            result.complete(color == null ? prompt.dismiss() : prompt.confirm(color));
        }

        void close() {
            active = null;
            prompt.setDelegate(null);
            if (dialog != null) {
                dialog.setOnDismissListener(null);
                dialog.dismiss();
            }
        }
    }
}
