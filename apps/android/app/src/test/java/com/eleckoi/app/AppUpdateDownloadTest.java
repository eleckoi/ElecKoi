package com.eleckoi.app;

import android.app.DownloadManager;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class AppUpdateDownloadTest {
    @Test public void manualRestartOnlyReplacesTheVisibleTask() throws Exception {
        JSONObject state=new JSONObject().put("phase","available");
        assertTrue(AppUpdateDownload.canStart(state,null,null));
        AppUpdateDownload first=new AppUpdateDownload(9007199254740993L,true);
        state.put("phase","downloading");
        first.polling=true;
        String expected="9007199254740993";
        assertTrue(AppUpdateDownload.canStart(state,first,expected));
        assertFalse(AppUpdateDownload.canStart(state,first,null));
        AppUpdateDownload replacement=new AppUpdateDownload(42,true);
        assertFalse(replacement.polling);
        assertFalse(AppUpdateDownload.canStart(state,replacement,expected));
        assertTrue(AppUpdateDownload.canStart(state,replacement,"42"));
        for (String phase:new String[]{"verifying","ready","installing"}) {
            state.put("phase",phase);
            assertFalse(AppUpdateDownload.canStart(state,replacement,"42"));
        }
        state.put("phase","error").put("failedOperation","download");
        assertFalse(AppUpdateDownload.canStart(state,null,"42"));
        assertTrue(AppUpdateDownload.canStart(state,null,null));
    }

    @Test public void onlyVisibleProgressOrNetworkChangesTriggerPublication() throws Exception {
        long size=356L*1024*1024;
        JSONObject state=new JSONObject().put("downloadSizeBytes",size).put("message",JSONObject.NULL);
        state.put("progress",AppUpdateDownload.progress(state,0,null));
        assertEquals("0%",AppUpdateNotifications.progressLabel(state.getJSONObject("progress")));
        assertNull(AppUpdateDownload.progress(state,0,null));
        state.put("progress",AppUpdateDownload.progress(state,1,null));
        assertEquals(1,state.getJSONObject("progress").getLong("transferredBytes"));
        assertEquals("<0.1%",AppUpdateNotifications.progressLabel(state.getJSONObject("progress")));
        for (int i=1;i<=100;i++) assertNull(AppUpdateDownload.progress(state,i*1024L,null));
        long halfPercent=(size+199)/200;
        JSONObject value=AppUpdateDownload.progress(state,halfPercent,null);
        assertEquals(0.5,value.getDouble("percent"),0.0001);
        assertEquals("0.5%",AppUpdateNotifications.progressLabel(value));
        assertEquals(5,AppUpdateNotifications.progressTenths(value));
        state.put("progress",value);
        String paused=AppUpdateDownload.pauseMessage(DownloadManager.STATUS_PAUSED,DownloadManager.PAUSED_WAITING_TO_RETRY);
        assertTrue(paused.contains("重新下载"));
        assertNotNull(AppUpdateDownload.progress(state,halfPercent,paused));
        state.put("message",paused);
        assertNull(AppUpdateDownload.progress(state,halfPercent,paused));
        assertNotNull(AppUpdateDownload.progress(state,halfPercent,null));
        assertTrue(AppUpdateDownload.pauseMessage(DownloadManager.STATUS_PAUSED,DownloadManager.PAUSED_QUEUED_FOR_WIFI).contains("Wi-Fi"));
        assertNull(AppUpdateDownload.pauseMessage(DownloadManager.STATUS_RUNNING,0));
    }
}
