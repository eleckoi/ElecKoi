package com.eleckoi.app;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.view.View;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.animation.DecelerateInterpolator;

/** One row of fixed pixels, filled only by confirmed startup work. */
final class StartupLoadingBar extends View {
    private static final int CELLS = 24;
    private final StartupProgress progress = new StartupProgress();
    private final Paint paint = new Paint();
    private final ValueAnimator reveal = new ValueAnimator();
    private int targetCells;
    private float visibleCells;
    private boolean dark, active;

    StartupLoadingBar(Context context) {
        super(context);
        setId(R.id.runtime_startup_progress);
        setContentDescription(context.getString(R.string.runtime_startup_progress));
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
        reveal.setDuration(180);
        reveal.setInterpolator(new DecelerateInterpolator());
        reveal.addUpdateListener(animation -> {
            visibleCells = (float) animation.getAnimatedValue();
            invalidate();
        });
    }

    void setDark(boolean value) { dark = value; invalidate(); }
    void setActive(boolean value) { active = value; if (!value) settle(); }
    void setProgress(RuntimeInstallProgress value) { progress.installation(value); updateTarget(); }
    void runtimePrepared() { progress.runtimePrepared(); updateTarget(); }
    void hostReady() { progress.hostReady(); updateTarget(); }
    void complete() { progress.clientReady(); updateTarget(); }
    void resetProgress() { progress.reset(); targetCells = 0; settle(); }

    private void updateTarget() {
        int cells = (int) (progress.fraction() * CELLS);
        if (cells == targetCells) return;
        targetCells = cells;
        if (active && isShown() && ValueAnimator.areAnimatorsEnabled()) {
            reveal.cancel();
            reveal.setFloatValues(visibleCells, cells);
            reveal.start();
        } else settle();
        sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED);
    }

    private void settle() {
        reveal.cancel();
        visibleCells = targetCells;
        invalidate();
    }
    @Override public void onVisibilityAggregated(boolean visible) {
        super.onVisibilityAggregated(visible);
        if (!visible) settle();
    }
    @Override protected void onDetachedFromWindow() { settle(); super.onDetachedFromWindow(); }

    @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(info);
        info.setClassName("android.widget.ProgressBar");
        info.setRangeInfo(AccessibilityNodeInfo.RangeInfo.obtain(
                AccessibilityNodeInfo.RangeInfo.RANGE_TYPE_FLOAT, 0, 1, progress.fraction()));
    }

    @Override protected void onDraw(Canvas canvas) {
        float pitch = getWidth() / (float) CELLS, side = Math.min(getHeight(), pitch * 2 / 3);
        float end = visibleCells * pitch;
        for (int i = 0; i < CELLS; i++) {
            float left = i * pitch;
            paint.setColor(dark ? 0xff383b51 : 0xffd3d4df);
            canvas.drawRect(left, 0, left + side, side, paint);
            if (end > left) {
                paint.setColor(dark ? 0xffacb0e0 : 0xff676b9f);
                canvas.drawRect(left, 0, Math.min(left + side, end), side, paint);
            }
        }
    }
}
