package com.eleckoi.app;

import org.json.JSONObject;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.function.BiConsumer;

/** Main-thread state for the built-in extension's cookie port. */
final class GeckoCookieTransport<P> {
    private record Request(JSONObject message, CompletableFuture<Object> result) {}
    private final Map<String, Request> pending = new LinkedHashMap<>();
    private final BiConsumer<P, JSONObject> send;
    private P current;
    private Throwable startupFailure;

    GeckoCookieTransport(BiConsumer<P, JSONObject> send) { this.send = send; }

    void connect(P port) {
        // An extension update can deliver both connections before the old disconnect.
        // Sending and accepting replies must consult the same live port.
        if (port == current) return;
        if (current != null) disconnect(current);
        current = port;
        for (Request request : new ArrayList<>(pending.values())) dispatch(request);
    }

    void disconnect(P port) {
        if (port != current) return;
        current = null;
        // Reads can resume within their original deadline. A sent write may have
        // committed even when its reply was lost, so never replay it.
        for (Request request : new ArrayList<>(pending.values())) {
            if (!"get".equals(request.message.optString("operation"))) {
                fail(request, new IllegalStateException("Gecko cookie transport disconnected during write"));
            }
        }
    }

    void submit(JSONObject message, CompletableFuture<Object> result) {
        if (startupFailure != null) { result.completeExceptionally(startupFailure); return; }
        Request request = new Request(message, result);
        pending.put(message.optString("id"), request);
        if (current != null) dispatch(request);
    }

    private void dispatch(Request request) {
        try { send.accept(current, request.message); }
        catch (RuntimeException error) { fail(request, error); }
    }

    void receive(P source, JSONObject response) {
        if (source != current) return;
        Request request = pending.remove(response.optString("id"));
        if (request == null) return;
        if (response.optBoolean("success")) request.result.complete(response.opt("result"));
        else request.result.completeExceptionally(new IllegalStateException(response.optString("error", "Gecko cookie operation failed")));
    }

    void timeout(String id) {
        Request request = pending.remove(id);
        if (request != null) request.result.completeExceptionally(new IllegalStateException("Gecko cookie operation timed out"));
    }

    void failStartup(Throwable failure) {
        startupFailure = failure;
        for (Request request : new ArrayList<>(pending.values())) fail(request, failure);
    }

    private void fail(Request request, Throwable failure) {
        pending.remove(request.message.optString("id"));
        request.result.completeExceptionally(failure);
    }
}
