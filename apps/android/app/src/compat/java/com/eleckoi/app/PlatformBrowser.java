package com.eleckoi.app;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONArray;
import org.json.JSONObject;
import org.mozilla.geckoview.*;
import java.util.Map;
import java.util.HashMap;
import java.util.UUID;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** Bundled Gecko implementation; native platform operations remain in the shared Activity. */
final class PlatformBrowser extends BrowserSurface {
    private final GeckoEnvironment environment;
    private final GeckoSession session=new GeckoSession();
    private final GeckoView view;
    private final Listener listener;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService operations=Executors.newSingleThreadExecutor();
    private final Map<String,PendingCommand> commands=new HashMap<>();
    private static final class PendingCommand {
        final Consumer<String> completion; final String type; final long started=android.os.SystemClock.elapsedRealtime();
        Runnable timeout;
        PendingCommand(String type,Consumer<String> completion) { this.type=type; this.completion=completion; }
    }
    private final Bridge bridge;
    private final GeckoFilePrompts filePrompts;
    private final GeckoChoicePrompts choicePrompts;
    private final GeckoColorPrompts colorPrompts;
    private final GeckoWebPrompts webPrompts;
    private boolean appearanceDark;
    private WebExtension.Port pagePort;
    private String url="";
    private long documentGeneration;
    private boolean back, fullscreen;
    private volatile boolean closed;
    PlatformBrowser(Activity activity,String source,Bridge bridge,Listener listener) {
        this.bridge=bridge; this.listener=listener; environment=GeckoEnvironment.get(activity); view=new GeckoView(activity);
        choicePrompts=new GeckoChoicePrompts(activity,()->appearanceDark);
        colorPrompts=new GeckoColorPrompts(activity,()->appearanceDark);
        filePrompts=new GeckoFilePrompts(activity,listener);
        webPrompts=new GeckoWebPrompts(activity,()->appearanceDark,listener);
        session.setNavigationDelegate(new GeckoSession.NavigationDelegate() {
            @Override public GeckoResult<AllowOrDeny> onLoadRequest(GeckoSession current,LoadRequest request) {
                if(listener.interceptNavigation(request.uri)) return GeckoResult.fromValue(AllowOrDeny.DENY);
                if(listener.sameHost(request.uri)) return GeckoResult.fromValue(AllowOrDeny.ALLOW);
                listener.external(request.uri); return GeckoResult.fromValue(AllowOrDeny.DENY);
            }
            @Override public void onLocationChange(GeckoSession current,String uri,java.util.List<GeckoSession.PermissionDelegate.ContentPermission> permissions,Boolean gesture) { url=uri; }
            @Override public void onCanGoBack(GeckoSession current,boolean value) { back=value; }
            @Override public GeckoResult<String> onLoadError(GeckoSession current,String uri,WebRequestError error) {
                listener.failure("Gecko 页面加载失败："+error); return null;
            }
            @Override public GeckoResult<GeckoSession> onNewSession(GeckoSession current,String uri) { listener.external(uri); return null; }
        });
        session.setProgressDelegate(new GeckoSession.ProgressDelegate() {
            @Override public void onPageStart(GeckoSession current,String uri) {
                documentGeneration++; dismissPrompts(); setFullscreen(false);
            }
            @Override public void onPageStop(GeckoSession current,boolean success) {
                if(success) listener.documentReady(); else listener.failure("Gecko 页面加载未完成");
            }
        });
        session.setContentDelegate(new GeckoSession.ContentDelegate() {
            @Override public void onCrash(GeckoSession current) { rendererExited("crash","内置 Gecko 渲染进程崩溃，请点击重试重新打开页面"); }
            @Override public void onKill(GeckoSession current) { rendererExited("killed","内置 Gecko 渲染进程被系统终止，请点击重试重新打开页面"); }
            @Override public void onFullScreen(GeckoSession current,boolean active) { setFullscreen(active); }
            @Override public void onExternalResponse(GeckoSession current,WebResponse response) {
                listener.download(response.uri,response.headers.get("Content-Disposition"),response.headers.get("Content-Type"),response.body);
            }
        });
        session.setPermissionDelegate(new GeckoSession.PermissionDelegate() {
            @Override public void onAndroidPermissionsRequest(GeckoSession current,String[] permissions,Callback callback) {
                if (closed || needsRecreation() || current!=session || !listener.sameHost(url)
                    || permissions==null || permissions.length!=1 || !Manifest.permission.RECORD_AUDIO.equals(permissions[0])) {
                    callback.reject();
                    return;
                }
                long generation=documentGeneration;
                listener.requestMicrophone(allowed -> {
                    if (closed || needsRecreation()) return;
                    if (allowed && generation==documentGeneration && listener.sameHost(url)) callback.grant();
                    else callback.reject();
                });
            }
            @Override public void onMediaPermissionRequest(GeckoSession current,String uri,MediaSource[] video,MediaSource[] audio,MediaCallback callback) {
                if (closed || needsRecreation() || current!=session || !listener.sameHost(uri) || !listener.sameHost(url)
                    || (video!=null && video.length>0) || audio==null || audio.length==0
                    || activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED) {
                    callback.reject();
                    return;
                }
                // Gecko supplies the audio sources matching the page's requested constraints.
                for (MediaSource sourceDevice : audio) {
                    if (sourceDevice.source==MediaSource.SOURCE_MICROPHONE) {
                        callback.grant(null,sourceDevice);
                        return;
                    }
                }
                callback.reject();
            }
            @Override public GeckoResult<Integer> onContentPermissionRequest(GeckoSession current,ContentPermission permission) {
                if(listener.sameHost(permission.uri) && (permission.permission==PERMISSION_AUTOPLAY_AUDIBLE
                    || permission.permission==PERMISSION_AUTOPLAY_INAUDIBLE)) return GeckoResult.fromValue(ContentPermission.VALUE_ALLOW);
                return GeckoSession.PermissionDelegate.super.onContentPermissionRequest(current,permission);
            }
        });
        session.setPromptDelegate(new GeckoSession.PromptDelegate() {
            @Override public GeckoResult<PromptResponse> onChoicePrompt(GeckoSession current,ChoicePrompt prompt) {
                return choicePrompts.show(prompt);
            }
            @Override public GeckoResult<PromptResponse> onColorPrompt(GeckoSession current,ColorPrompt prompt) {
                return colorPrompts.show(prompt);
            }
            @Override public GeckoResult<PromptResponse> onFilePrompt(GeckoSession current,FilePrompt prompt) {
                return filePrompts.show(prompt);
            }
            @Override public GeckoResult<PromptResponse> onFolderUploadPrompt(GeckoSession current,FolderUploadPrompt prompt) { return webPrompts.folder(prompt); }
            @Override public GeckoResult<PromptResponse> onAlertPrompt(GeckoSession current,AlertPrompt prompt) { return webPrompts.alert(prompt); }
            @Override public GeckoResult<PromptResponse> onButtonPrompt(GeckoSession current,ButtonPrompt prompt) { return webPrompts.confirm(prompt); }
            @Override public GeckoResult<PromptResponse> onTextPrompt(GeckoSession current,TextPrompt prompt) { return webPrompts.text(prompt); }
            @Override public GeckoResult<PromptResponse> onBeforeUnloadPrompt(GeckoSession current,BeforeUnloadPrompt prompt) { return webPrompts.leave(prompt); }
            @Override public GeckoResult<PromptResponse> onDateTimePrompt(GeckoSession current,DateTimePrompt prompt) { return webPrompts.dateTime(prompt); }
            @Override public GeckoResult<PromptResponse> onSharePrompt(GeckoSession current,SharePrompt prompt) { return webPrompts.share(prompt); }
        });
        session.open(environment.runtime); view.setSession(session);
        environment.ready.whenComplete((extension,error)->main.post(()->{
            if(closed) return;
            if(error!=null) { listener.failure("内置浏览器初始化失败："+error); return; }
            session.getWebExtensionController().setMessageDelegate(extension,new WebExtension.MessageDelegate() {
                @Override public GeckoResult<Object> onMessage(String nativeApp,Object message,WebExtension.MessageSender sender) {
                    GeckoResult<Object> reply=new GeckoResult<>();
                    if(!trusted(sender) || !(message instanceof JSONObject)) { reply.completeExceptionally(new SecurityException("Invalid browser message sender")); return reply; }
                    JSONObject request=(JSONObject)message;
                    operations.execute(()->{
                        String response;
                        try {
                            if(closed || needsRecreation() || !listener.sameHost(sender.url)) throw new SecurityException("Host page no longer active");
                            String method=request.getString("method"); JSONArray arguments=request.getJSONArray("arguments"); Object result;
                            if("browserConsole".equals(method)) { listener.console(arguments.getString(0),arguments.getString(1),arguments.getString(2),arguments.getInt(3)); result=JSONObject.NULL; }
                            else result=bridge.invoke(method,arguments);
                            response=new JSONObject().put("success",true).put("result",result==null?JSONObject.NULL:result).toString();
                        } catch(Exception failure) { listener.diagnostic(RuntimeDiagnostics.failure("bridge-error",failure)); response=errorJson(failure); }
                        String value=response; main.post(()->reply.complete(value));
                    }); return reply;
                }
            },"eleckoi");
            session.getWebExtensionController().setMessageDelegate(extension,new WebExtension.MessageDelegate() {
                @Override public void onConnect(WebExtension.Port port) {
                    if(!trusted(port.sender)) { port.disconnect(); return; }
                    if(pagePort!=null) disconnectPage();
                    trace("browser-port","connected");
                    pagePort=port;
                    port.setDelegate(new WebExtension.PortDelegate() {
                        @Override public void onPortMessage(Object value,WebExtension.Port sender) {
                            if(sender!=pagePort || !trusted(sender.sender) || !(value instanceof JSONObject)) return;
                            JSONObject response=(JSONObject)value;
                            if(response.optBoolean("ready")) { listener.documentReady(); return; }
                            if(response.opt("diagnostic") instanceof JSONObject) {
                                JSONObject entry=RuntimeDiagnostics.filter(response.optJSONObject("diagnostic")); listener.diagnostic(entry);
                                if("page-error".equals(entry.optString("kind"))) listener.console(entry.optString("level","ERROR"),entry.optString("message")+"\n"+entry.optString("stack"),entry.optString("source"),entry.optInt("line"));
                                return;
                            }
                            String id=response.optString("id"); PendingCommand pending=commands.remove(id);
                            if(pending!=null) {
                                main.removeCallbacks(pending.timeout);
                                listener.diagnostic(RuntimeDiagnostics.event("browser-command","native-result").with("id",id).with("command",pending.type)
                                    .with("success",response.optBoolean("success")).with("elapsedMs",android.os.SystemClock.elapsedRealtime()-pending.started));
                            }
                            if(response.optBoolean("success")) { if(pending!=null) pending.completion.accept(String.valueOf(response.opt("result"))); }
                            else if(pending!=null) pending.completion.accept(BACK_UNCONFIRMED);
                            else if(!"back".equals(response.optString("command"))) listener.operationFailure("浏览器平台操作失败："+response.optString("error"));
                        }
                        @Override public void onDisconnect(WebExtension.Port port) { if(pagePort==port) {
                            pagePort=null; failPendingCommands(); trace("browser-port","disconnected");
                        } }
                    });
                }
            },"eleckoi_page");
            if (pendingComputer != null) {
                session.loadUri(pendingComputer);
                pendingComputer = null;
            }
        }));
    }
    // Called on the UI thread during Activity creation, before the posted extension setup runs.
    private String pendingComputer;
    @Override void loadComputer(String address) { pendingComputer = address; }
    private void failPendingCommands() {
        var interrupted=new HashMap<>(commands);
        commands.clear();
        for(Map.Entry<String,PendingCommand> entry:interrupted.entrySet()) {
            PendingCommand pending=entry.getValue();
            main.removeCallbacks(pending.timeout);
            listener.diagnostic(RuntimeDiagnostics.event("browser-command","disconnected").with("id",entry.getKey()).with("command",pending.type));
            pending.completion.accept(BACK_UNCONFIRMED);
        }
    }
    private void disconnectPage() {
        WebExtension.Port port=pagePort;
        pagePort=null;
        if(port!=null) port.disconnect();
        failPendingCommands();
    }
    private void dismissPrompts() {
        choicePrompts.dismiss(); colorPrompts.dismiss(); filePrompts.dismiss(); webPrompts.dismiss();
    }
    private void rendererExited(String kind,String message) {
        markRendererExited(); dismissPrompts(); setFullscreen(false);
        listener.failure(message); disconnectPage(); trace("gecko-process",kind);
    }
    private void setFullscreen(boolean active) { fullscreen=active; listener.fullscreen(active); }
    private boolean trusted(WebExtension.MessageSender sender) {
        return !closed && !needsRecreation() && sender.session==session && sender.isTopLevel() && GeckoEnvironment.EXTENSION.equals(sender.webExtension.id)
            && listener.sameHost(sender.url);
    }
    private void trace(String kind,String stage) { listener.diagnostic(RuntimeDiagnostics.event(kind,stage).with("pending",commands.size()).with("connected",pagePort!=null)); }
    private static String errorJson(Exception error) {
        try { return new JSONObject().put("success",false).put("error",error.toString()).toString(); }
        catch(Exception impossible) { throw new IllegalStateException(impossible); }
    }
    @Override android.view.View view() { return view; }
    @Override void setAppearance(boolean dark,int color) { appearanceDark=dark; setBackgroundColor(color); }
    @Override String getUrl() { return url; }
    @Override String identity() { return "GeckoView "+BuildConfig.GECKOVIEW_VERSION; }
    @Override String userAgent() { return "Bundled GeckoView "+BuildConfig.GECKOVIEW_VERSION; }
    @Override void loadAuthenticated(String value,String cookie,BooleanSupplier current,Consumer<String> failed) {
        environment.ready.whenComplete((extension,error)->main.post(()->{
            if(closed || !current.getAsBoolean()) return;
            if(error!=null) { failed.accept(error.toString()); return; }
            environment.request("get",value,null).whenComplete((stored,failure)->main.post(()->{
                if(closed || !current.getAsBoolean()) return;
                if(failure!=null) { failed.accept(failure.toString()); return; }
                try { install(value,HostPageCookies.mutations((String)stored,cookie),0,current,failed); }
                catch(Exception invalid) { failed.accept(invalid.toString()); }
            }));
        }));
    }
    private void install(String value,java.util.List<String> headers,int index,BooleanSupplier current,Consumer<String> failed) {
        if(closed || !current.getAsBoolean()) return;
        if(index==headers.size()) { url=value; session.loadUri(value); return; }
        environment.request("set",value,headers.get(index)).whenComplete((result,error)->main.post(()->{
            if(closed || !current.getAsBoolean()) return;
            if(error!=null) failed.accept(error.toString()); else install(value,headers,index+1,current,failed);
        }));
    }
    @Override void command(String type,JSONObject payload,Consumer<String> completion) {
        if(closed || pagePort==null || !trusted(pagePort.sender)) {
            trace("browser-command","unavailable");
            if(completion!=null) completion.accept(null);
            else if("download".equals(type)) listener.operationFailure("网页连接已断开，无法下载。请重新点击下载。");
            return;
        }
        String id=UUID.randomUUID().toString();
        try {
            JSONObject message=new JSONObject().put("id",id).put("command",new JSONObject().put("type",type).put("payload",payload));
            if(completion!=null) {
                // A timed-out Back command must not run after the user has moved on.
                long timeoutMs=2_000;
                message.put("deadline",System.currentTimeMillis()+timeoutMs);
                PendingCommand pending=new PendingCommand(type,completion);
                pending.timeout=()->{ if(commands.remove(id)!=null) {
                    listener.diagnostic(RuntimeDiagnostics.event("browser-command","timeout").with("id",id).with("command",type)
                        .with("elapsedMs",android.os.SystemClock.elapsedRealtime()-pending.started).with("pending",commands.size()).with("connected",pagePort!=null));
                    pending.completion.accept(BACK_UNCONFIRMED);
                } };
                commands.put(id,pending); main.postDelayed(pending.timeout,timeoutMs);
                listener.diagnostic(RuntimeDiagnostics.event("browser-command","native-send").with("id",id).with("command",type).with("pending",commands.size()).with("connected",true));
            }
            pagePort.postMessage(message);
        } catch(Exception error) {
            PendingCommand pending=commands.remove(id); if(pending!=null) main.removeCallbacks(pending.timeout);
            listener.diagnostic(RuntimeDiagnostics.failure("browser-send-error",error));
            if(completion!=null) completion.accept(pending==null ? null : BACK_UNCONFIRMED);
            else if("download".equals(type)) listener.operationFailure("浏览器下载请求发送失败："+error);
        }
    }
    @Override String cookies(String value) throws Exception {
        if(Looper.myLooper()==Looper.getMainLooper()) throw new IllegalStateException("Cookie reads must not block the UI thread");
        return (String)environment.request("get",value,null).get(30,TimeUnit.SECONDS);
    }
    @Override void stopLoading() { if(!needsRecreation()) session.stop(); }
    @Override boolean canGoBack() { return !needsRecreation() && back; }
    @Override void goBack() { if(!needsRecreation()) session.goBack(); }
    @Override boolean exitFullscreen() {
        if(!fullscreen || needsRecreation()) return false;
        session.exitFullScreen();
        return true;
    }
    @Override void onResume() {
        if(needsRecreation()) return;
        session.setPriorityHint(GeckoSession.PRIORITY_HIGH);
        session.setActive(true); session.setFocused(true);
    }
    // Keep the single page active in the background; only foreground owns input focus.
    @Override void onPause() { if(!needsRecreation()) session.setFocused(false); }
    @Override void destroy() {
        closed=true; dismissPrompts(); setFullscreen(false); disconnectPage();
        view.releaseSession(); session.close(); filePrompts.close();
        operations.shutdown();
    }
}
