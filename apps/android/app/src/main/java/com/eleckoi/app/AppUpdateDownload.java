package com.eleckoi.app;

import android.app.DownloadManager;
import java.util.Objects;
import org.json.JSONException;
import org.json.JSONObject;

/** One DownloadManager task. A replacement never shares pending queries with the old task. */
final class AppUpdateDownload {
    final long id;
    final boolean notifyProgress;
    boolean polling;

    AppUpdateDownload(long id, boolean notifyProgress) {
        this.id=id;
        this.notifyProgress=notifyProgress;
    }

    static boolean canStart(JSONObject state, AppUpdateDownload active, String expectedId) {
        String phase=state.optString("phase");
        if (active!=null) return "downloading".equals(phase) && Long.toString(active.id).equals(expectedId);
        return expectedId==null && ("available".equals(phase)
            || ("error".equals(phase) && "download".equals(state.optString("failedOperation"))));
    }

    static String pauseMessage(int status, int reason) {
        if (status!=DownloadManager.STATUS_PAUSED) return null;
        if (reason==DownloadManager.PAUSED_QUEUED_FOR_WIFI) return "等待 Wi-Fi 连接。";
        if (reason==DownloadManager.PAUSED_WAITING_FOR_NETWORK) return "等待网络连接。";
        return "下载暂时中断，可以重新下载。";
    }

    // Polled every second. Only a visible change should rebuild a notification or cross the browser bridge.
    static JSONObject progress(JSONObject state, long bytes, String message) throws JSONException {
        long total=state.getLong("downloadSizeBytes");
        bytes=Math.max(0,bytes);
        double percent=Math.min(999,Math.floor(bytes*1000.0/total))/10.0;
        JSONObject previous=state.optJSONObject("progress");
        if (previous!=null && previous.optDouble("percent")==percent
                && (previous.optLong("transferredBytes")>0)==(bytes>0)
                && Objects.equals(message,state.isNull("message")?null:state.optString("message"))) return null;
        return new JSONObject().put("percent",percent).put("transferredBytes",bytes)
            .put("totalBytes",total).put("bytesPerSecond",0);
    }
}
