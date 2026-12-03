package com.eleckoi.app;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.os.SystemClock;
import android.view.View;

/** The product wordmark and the two-frame seated mascot share one baseline. */
final class StartupMascotView extends View {
    private static final float[] LETTER_EDGES = {0, 12.8f, 17.5f, 30, 42.8f, 55.6f, 68.4f, 73.2f};
    private final Drawable wordmark;
    private Bitmap wordImage;
    private final Bitmap sheet;
    private final Paint pixels = new Paint();
    private final Rect source = new Rect(), destination = new Rect();
    private final Runnable redraw = this::invalidate;
    private boolean active, loading;
    private long startedAt = -1;
    private int ink = 0xff161616;

    StartupMascotView(Context context) {
        super(context);
        wordmark = context.getDrawable(R.drawable.startup_wordmark).mutate();
        sheet = BitmapFactory.decodeResource(getResources(), R.drawable.startup_whale_seated);
        pixels.setFilterBitmap(false);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    void setInk(int color) {
        if (ink == color) return;
        ink = color;
        wordmark.setTint(color);
        drawWordmarkBitmap();
        invalidate();
    }
    void setActive(boolean value) { active = value; updateAnimation(); }
    void setLoading(boolean value) {
        if (loading == value) return;
        loading = value;
        startedAt = -1;
        updateAnimation();
    }

    private void updateAnimation() {
        removeCallbacks(redraw);
        if (loading && active && isAttachedToWindow() && isShown() && getWindowVisibility() == VISIBLE && startedAt < 0)
            startedAt = SystemClock.uptimeMillis();
        invalidate();
    }
    @Override public void onVisibilityAggregated(boolean visible) {
        super.onVisibilityAggregated(visible);
        updateAnimation();
    }
    @Override protected void onDetachedFromWindow() { removeCallbacks(redraw); super.onDetachedFromWindow(); }

    private float wordWidth(int width) {
        return Math.min(220 * getResources().getDisplayMetrics().density, width * .57f);
    }
    int wordHeight(int width) { return Math.round(wordWidth(width) * 17.2f / 73.2f); }
    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        int width = MeasureSpec.getSize(widthSpec);
        float word = wordWidth(width);
        int height = (int) Math.ceil(word * .25f * sheet.getHeight() / (sheet.getWidth() / 2) + wordHeight(width) * .06f);
        setMeasuredDimension(width, resolveSize(height, heightSpec));
    }

    @Override protected void onSizeChanged(int w, int h, int oldWidth, int oldHeight) {
        super.onSizeChanged(w, h, oldWidth, oldHeight);
        drawWordmarkBitmap();
    }

    // Rasterize at the actual screen density once. During the intro only the seven slices change opacity.
    private void drawWordmarkBitmap() {
        int width = Math.round(wordWidth(getWidth())), height = wordHeight(getWidth());
        if (width <= 0 || height <= 0) return;
        if (wordImage == null || wordImage.getWidth() != width || wordImage.getHeight() != height)
            wordImage = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        else wordImage.eraseColor(0);
        wordmark.setBounds(0, 0, width, height);
        wordmark.draw(new Canvas(wordImage));
    }

    @Override protected void onDraw(Canvas canvas) {
        if (wordImage == null) return;
        boolean animate = loading && active && startedAt >= 0 && ValueAnimator.areAnimatorsEnabled();
        long elapsed = animate ? SystemClock.uptimeMillis() - startedAt : 500;
        int word = wordImage.getWidth(), height = wordImage.getHeight();
        int left = Math.round(getWidth() / 2f - .627f * word), bottom = getHeight();
        int top = bottom - height;
        if (elapsed >= 480) {
            pixels.setAlpha(255);
            destination.set(left, top, left + word, bottom);
            canvas.drawBitmap(wordImage, null, destination, pixels);
        } else {
            for (int i = 0; i < LETTER_EDGES.length - 1; i++) {
                int x = Math.round(word * LETTER_EDGES[i] / 73.2f);
                int end = Math.round(word * LETTER_EDGES[i + 1] / 73.2f);
                source.set(x, 0, end, height);
                destination.set(left + x, top, left + end, bottom);
                pixels.setAlpha(opacity(elapsed, i * 30, 300));
                canvas.drawBitmap(wordImage, source, destination, pixels);
            }
        }

        int frameWidth = sheet.getWidth() / 2;
        long phase = (Math.max(0, elapsed - 500)) % 4800;
        boolean closed = animate && phase >= 1104 && phase < 1248;
        int frame = closed ? frameWidth : 0;
        int spriteWidth = Math.round(word * .25f), foot = bottom - Math.round(height * .06f);
        source.set(frame, 0, frame + frameWidth, sheet.getHeight());
        destination.set(left + word, foot - Math.round(spriteWidth * (float) sheet.getHeight() / frameWidth),
                left + word + spriteWidth, foot);
        pixels.setAlpha(opacity(elapsed, 340, 160));
        canvas.drawBitmap(sheet, source, destination, pixels);

        removeCallbacks(redraw);
        if (animate && elapsed < 500) postOnAnimation(redraw);
        else if (animate) {
            long nextChange = phase < 1104 ? 1104 : closed ? 1248 : 4800 + 1104;
            postDelayed(redraw, nextChange - phase);
        }
    }

    private static int opacity(long elapsed, int delay, int duration) {
        float t = Math.min(1f, Math.max(0f, (elapsed - delay) / (float) duration));
        return Math.round(255 * (1 - (1 - t) * (1 - t)));
    }
}
