package com.eleckoi.app;

import android.graphics.Color;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.journeyapps.barcodescanner.CaptureActivity;
import com.journeyapps.barcodescanner.DecoratedBarcodeView;

/** ZXing owns camera permission, decoding, result delivery and camera release. */
public final class ComputerScanActivity extends CaptureActivity {
    @Override protected DecoratedBarcodeView initializeContent() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setBackgroundColor(Color.BLACK);
        ViewCompat.setOnApplyWindowInsetsListener(page, (view, insets) -> {
            androidx.core.graphics.Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        Button cancel = new Button(this, null, android.R.attr.borderlessButtonStyle);
        cancel.setText(R.string.computer_scan_cancel);
        cancel.setOnClickListener(view -> cancelScan());
        page.addView(cancel, ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);

        DecoratedBarcodeView scanner = new DecoratedBarcodeView(this);
        scanner.getStatusView().setVisibility(View.GONE);
        page.addView(scanner, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        TextView prompt = new TextView(this);
        prompt.setGravity(Gravity.CENTER);
        prompt.setText(R.string.computer_scan_prompt);
        int padding = Math.round(20 * getResources().getDisplayMetrics().density);
        prompt.setPadding(padding, padding, padding, padding);
        page.addView(prompt);
        setContentView(page);
        return scanner;
    }

    private void cancelScan() {
        setResult(RESULT_CANCELED);
        finish();
    }

    @Override public void onBackPressed() { cancelScan(); }
}
