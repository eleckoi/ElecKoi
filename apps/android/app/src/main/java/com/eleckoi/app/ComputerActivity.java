package com.eleckoi.app;

import android.app.AlertDialog;
import android.net.Uri;
import android.widget.Toast;

/** Same phone UI and system pickers, but a separate browser pointed at the paired PC. */
public final class ComputerActivity extends MainActivity {
    static boolean valid(String url) {
        return url != null && url.matches("http://localhost:[1-9][0-9]{0,4}/\\?login=qr#[A-Za-z0-9_-]{43}")
            && Uri.parse(url).getPort() <= 65535;
    }
    @Override boolean interceptNavigation(String url) {
        if (!sameHost(url)) return false;
        Uri target = Uri.parse(url);
        if (!"/_eleckoi/back-to-local".equals(target.getEncodedPath())) return false;
        if ("disconnect".equals(target.getEncodedQuery())) disconnect();
        else lost();
        return true;
    }
    @Override void showFailure(String error) { runOnUiThread(this::lost); }
    private void lost() {
        if (isFinishing() || isDestroyed()) return;
        Toast.makeText(this, "电脑连接已断开，已返回本机", Toast.LENGTH_SHORT).show();
        disconnect();
    }
    private void disconnect() { setResult(RESULT_OK); finish(); }
    @Override void leavePage() {
        if (isFinishing() || isDestroyed()) return;
        new AlertDialog.Builder(this).setTitle("断开电脑连接？")
            .setMessage("断开后将返回手机本地，电脑上的数据会保留。")
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton("断开连接", (dialog, which) -> disconnect()).show();
    }
}
