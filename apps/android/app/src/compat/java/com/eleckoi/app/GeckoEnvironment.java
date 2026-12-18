package com.eleckoi.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONObject;
import org.mozilla.geckoview.*;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

/** One app-owned Gecko runtime and extension cookie transport for the process. */
final class GeckoEnvironment {
    static final String EXTENSION="android-browser@eleckoi.app";
    private static GeckoEnvironment instance;
    final GeckoRuntime runtime;
    final CompletableFuture<WebExtension> ready=new CompletableFuture<>();
    private final Handler main=new Handler(Looper.getMainLooper());
    private final GeckoCookieTransport<WebExtension.Port> cookies=new GeckoCookieTransport<>(WebExtension.Port::postMessage);
    static synchronized GeckoEnvironment get(Context context) {
        if(instance==null) instance=new GeckoEnvironment(context.getApplicationContext()); return instance;
    }
    private GeckoEnvironment(Context context) {
        runtime=GeckoRuntime.create(context,new GeckoRuntimeSettings.Builder().javaScriptEnabled(true)
            .consoleOutput(true).remoteDebuggingEnabled(BuildConfig.DEBUG).build());
        runtime.getWebExtensionController().ensureBuiltIn("resource://android/assets/eleckoi-browser/",EXTENSION).accept(extension->{
            extension.setMessageDelegate(new WebExtension.MessageDelegate() {
                @Override public void onConnect(WebExtension.Port port) {
                    WebExtension.MessageSender sender=port.sender;
                    if(!EXTENSION.equals(sender.webExtension.id) || sender.session!=null
                        || sender.environmentType!=WebExtension.MessageSender.ENV_TYPE_EXTENSION) { port.disconnect(); return; }
                    port.setDelegate(new WebExtension.PortDelegate() {
                        @Override public void onPortMessage(Object value,WebExtension.Port source) {
                            if(value instanceof JSONObject) cookies.receive(source,(JSONObject)value);
                        }
                        @Override public void onDisconnect(WebExtension.Port source) {
                            cookies.disconnect(source);
                        }
                    });
                    cookies.connect(port);
                }
            },"eleckoi_control");
            ready.complete(extension);
        },error->{ ready.completeExceptionally(error); main.post(()->cookies.failStartup(error)); });
    }
    CompletableFuture<Object> request(String operation,String url,String header) {
        CompletableFuture<Object> result=new CompletableFuture<>();
        main.post(()->{
            String id=UUID.randomUUID().toString();
            Runnable timeout=()->cookies.timeout(id);
            main.postDelayed(timeout,30_000);
            result.whenComplete((value,error)->main.removeCallbacks(timeout));
            try {
                cookies.submit(new JSONObject().put("id",id).put("operation",operation).put("url",url).put("header",header),result);
            } catch(org.json.JSONException failure) { result.completeExceptionally(failure); }
        });
        return result;
    }
}
