package com.eleckoi.app;

import org.json.JSONObject;
import org.junit.Test;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;

import static org.junit.Assert.*;

public class GeckoCookieTransportTest {
    private final List<String> sent = new ArrayList<>();
    private final GeckoCookieTransport<String> cookies = new GeckoCookieTransport<>((port, message) ->
        sent.add(port + "/" + message.optString("operation") + "/" + message.optString("id")));

    private CompletableFuture<Object> submit(String id, String operation) throws Exception {
        CompletableFuture<Object> result = new CompletableFuture<>();
        cookies.submit(new JSONObject().put("id", id).put("operation", operation), result);
        return result;
    }

    private JSONObject reply(String id, String value) throws Exception {
        return new JSONObject().put("id", id).put("success", true).put("result", value);
    }

    @Test public void extensionUpgradeReplacesThePortBeforeTheOldDisconnect() throws Exception {
        cookies.connect("old");
        cookies.connect("new");
        cookies.disconnect("old");
        var result = submit("login", "get");
        assertEquals(List.of("new/get/login"), sent);
        cookies.receive("old", reply("login", "stale"));
        assertFalse(result.isDone());
        cookies.receive("new", reply("login", "current"));
        assertEquals("current", result.getNow(null));
    }

    @Test public void reconnectResumesReadsAndSendsQueuedWritesOnce() throws Exception {
        var read = submit("session", "get");
        assertTrue(sent.isEmpty());
        cookies.connect("first");
        cookies.disconnect("first");
        var write = submit("install", "set");
        cookies.connect("next");
        cookies.connect("next");
        cookies.disconnect("first");
        cookies.receive("first", reply("session", "stale"));
        assertFalse(read.isDone());
        assertEquals(List.of("first/get/session", "next/get/session", "next/set/install"), sent);
        cookies.receive("next", reply("session", "fresh"));
        cookies.receive("next", reply("install", "done"));
        assertEquals("fresh", read.getNow(null));
        assertEquals("done", write.getNow(null));
    }

    @Test public void replacementNeverRepeatsAnUnconfirmedWrite() throws Exception {
        cookies.connect("old");
        var write = submit("install", "set");
        var read = submit("download", "get");
        cookies.connect("new");
        assertTrue(write.isCompletedExceptionally());
        cookies.receive("old", reply("install", "late"));
        cookies.receive("new", reply("download", "fresh"));
        assertEquals("fresh", read.getNow(null));
        assertEquals(List.of("old/set/install", "old/get/download", "new/get/download"), sent);
    }

    @Test public void deadlineSurvivesDisconnectAndExpiredRequestsStayRetired() throws Exception {
        cookies.connect("old");
        var write = submit("sent", "set");
        var read = submit("read", "get");
        cookies.disconnect("old");
        assertTrue(write.isCompletedExceptionally());
        var queued = submit("queued", "set");
        cookies.timeout("read");
        cookies.timeout("queued");
        cookies.connect("new");
        assertTrue(read.isCompletedExceptionally());
        assertTrue(queued.isCompletedExceptionally());
        assertEquals(List.of("old/set/sent", "old/get/read"), sent);
    }

    @Test public void startupFailureReachesWaitingAndFutureRequests() throws Exception {
        var first = submit("a", "get");
        var error = new IllegalStateException("extension unavailable");
        cookies.failStartup(error);
        var second = submit("b", "get");
        for (var request : List.of(first, second)) {
            assertTrue(request.isCompletedExceptionally());
            assertSame(error, assertThrows(CompletionException.class, request::join).getCause());
        }
        assertTrue(sent.isEmpty());
    }
}
