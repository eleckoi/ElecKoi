package com.eleckoi.app;

import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;
import java.util.function.IntConsumer;

/** Visual HSV controls for Gecko's RGB color prompt. */
final class GeckoColorSliders extends LinearLayout {
    private static final int[] HUE_COLORS = {
        Color.RED, Color.YELLOW, Color.GREEN, Color.CYAN, Color.BLUE, Color.MAGENTA, Color.RED
    };
    private static final int[] LABELS = {R.string.gecko_hue, R.string.gecko_saturation, R.string.gecko_brightness};
    private static final int[] MAXIMUMS = {360, 100, 100};

    private final float[] hsv = new float[3];
    private final float[] trackColor = new float[3];
    private final SeekBar[] sliders = new SeekBar[3];
    private final GradientDrawable[] tracks = new GradientDrawable[3];

    GeckoColorSliders(Context context, IntConsumer onColor) {
        super(context);
        setOrientation(VERTICAL);
        for (int index = 0; index < sliders.length; index++) {
            int channel = index;
            var slider = new SeekBar(context);
            slider.setId(View.generateViewId());
            slider.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
            slider.setMax(MAXIMUMS[channel]);
            slider.setKeyProgressIncrement(1);
            slider.setMinimumHeight(dp(48));
            slider.setSplitTrack(false);

            var track = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
                channel == 0 ? HUE_COLORS : new int[] {Color.BLACK, Color.WHITE});
            track.setCornerRadius(dp(4));
            var rail = new LayerDrawable(new GradientDrawable[] {track});
            rail.setLayerHeight(0, dp(8));
            rail.setLayerGravity(0, Gravity.FILL_HORIZONTAL | Gravity.CENTER_VERTICAL);
            slider.setProgressBackgroundTintList(null);
            slider.setProgressTintList(null);
            slider.setProgressDrawable(rail);

            var thumb = new GradientDrawable();
            thumb.setShape(GradientDrawable.OVAL);
            thumb.setSize(dp(20), dp(20));
            thumb.setColor(Color.WHITE);
            thumb.setStroke(dp(2), 0xff333333);
            slider.setThumbTintList(null);
            slider.setThumb(thumb);
            slider.setThumbOffset(dp(10));

            var label = new TextView(context);
            label.setText(LABELS[channel]);
            label.setLabelFor(slider.getId());
            addView(label);
            addView(slider, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));
            sliders[channel] = slider;
            tracks[channel] = track;

            slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
                @Override public void onStartTrackingTouch(SeekBar bar) {}
                @Override public void onStopTrackingTouch(SeekBar bar) {}
                @Override public void onProgressChanged(SeekBar bar, int progress, boolean fromUser) {
                    if (!fromUser) return;
                    hsv[channel] = channel == 0 ? progress % 360 : progress / 100f;
                    updateTracks();
                    onColor.accept(Color.HSVToColor(hsv));
                }
            });
        }
        setColor(Color.BLACK);
    }

    void setColor(int color) {
        Color.colorToHSV(color, hsv);
        sliders[0].setProgress(Math.round(hsv[0]));
        sliders[1].setProgress(Math.round(hsv[1] * 100));
        sliders[2].setProgress(Math.round(hsv[2] * 100));
        updateTracks();
    }

    private void updateTracks() {
        trackColor[0] = hsv[0];
        trackColor[1] = 1;
        trackColor[2] = hsv[2];
        int saturated = Color.HSVToColor(trackColor);
        trackColor[1] = 0;
        tracks[1].setColors(new int[] {Color.HSVToColor(trackColor), saturated});
        trackColor[1] = hsv[1];
        trackColor[2] = 1;
        tracks[2].setColors(new int[] {Color.BLACK, Color.HSVToColor(trackColor)});
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
