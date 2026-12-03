package com.eleckoi.app;

import android.content.Context;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;

/** One native launch surface for installation, Host startup and the first Client paint. */
final class StartupScreen extends FrameLayout {
    final StartupLoadingBar progressBar;
    private final StartupMascotView brand;
    private final TextView status, installNotice;

    StartupScreen(Context context) {
        super(context);
        setClickable(true);
        brand = new StartupMascotView(context);
        addView(brand, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));
        status = label(12);
        status.setMinHeight(dp(18));
        status.setId(R.id.runtime_startup_label);
        status.setTypeface(getResources().getFont(R.font.startup_pixel));
        status.setLetterSpacing(.071f);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        progressBar = new StartupLoadingBar(context);
        addView(progressBar, new LayoutParams(dp(144), dp(4)));
        installNotice = label(10);
        installNotice.setText(R.string.first_runtime_installation);
        installNotice.setVisibility(GONE);
    }

    private int dp(float value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private TextView label(int size) {
        TextView view = new TextView(getContext());
        view.setGravity(Gravity.CENTER);
        view.setIncludeFontPadding(false);
        view.setTextSize(size);
        LayoutParams params = new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        params.leftMargin = params.rightMargin = dp(14);
        addView(view, params);
        return view;
    }

    void showProgress(RuntimeInstallProgress progress, String message) {
        setAlpha(1f);
        setVisibility(VISIBLE);
        brand.setLoading(true);
        progressBar.setProgress(progress);
        if (progress != null) {
            installNotice.setVisibility(VISIBLE);
            message = progress.message();
            if (!progress.indeterminate()) message += "  " + progress.percent() + "%";
        }
        if (!message.contentEquals(status.getText())) status.setText(message);
    }
    void complete() {
        progressBar.complete();
        status.setText(R.string.runtime_startup_complete);
        brand.setLoading(false);
    }
    void hide() {
        setVisibility(GONE);
        brand.setLoading(false);
        installNotice.setVisibility(GONE);
    }
    void setActive(boolean active) { brand.setActive(active); progressBar.setActive(active); }
    void setAppearance(boolean dark, int background, int foreground) {
        setBackgroundColor(background);
        brand.setInk(foreground);
        int muted = dark ? 0xffa8b0c2 : 0xff5f687c;
        status.setTextColor(muted);
        installNotice.setTextColor(muted);
        progressBar.setDark(dark);
    }

    @Override protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
        int width = right - left, height = bottom - top;
        int footerSpace = Math.min(dp(104), Math.max(dp(48), Math.round(height * .14f)));
        if (installNotice.getVisibility() == VISIBLE)
            footerSpace = Math.max(footerSpace, installNotice.getMeasuredHeight() + dp(10));
        int barBottom = Math.max(progressBar.getMeasuredHeight(), height - footerSpace);
        int barTop = barBottom - progressBar.getMeasuredHeight();
        int labelTop = Math.max(0, barTop - dp(11) - status.getMeasuredHeight());
        int brandBottom = Math.min(labelTop - dp(8), Math.round(height * .45f) + brand.wordHeight(width) / 2);
        brand.layout(0, brandBottom - brand.getMeasuredHeight(), width, brandBottom);
        status.layout(dp(14), labelTop, width - dp(14), labelTop + status.getMeasuredHeight());
        int barWidth = Math.min(width, progressBar.getMeasuredWidth()), barLeft = (width - barWidth) / 2;
        progressBar.layout(barLeft, barTop, barLeft + barWidth, barBottom);
        if (installNotice.getVisibility() == VISIBLE) {
            int noteTop = barBottom + dp(10);
            installNotice.layout(dp(14), noteTop, width - dp(14), noteTop + installNotice.getMeasuredHeight());
        }
    }
}
