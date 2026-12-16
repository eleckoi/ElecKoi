package com.eleckoi.app;

import android.app.*;
import android.app.job.*;
import android.content.*;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.database.Cursor;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.util.Log;
import java.io.*;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import org.json.JSONObject;

/** Platform-owned version checks, bounded cached release state and notification deduplication. */
final class AppUpdates {
    interface Listener { void changed(String snapshot); }
    static final int INSTALL_PERMISSION = 26;
    private static final int JOB=42;
    private static final long HOUR=60*60*1000L, DAY=24*HOUR;
    private final Context context;
    private final SharedPreferences preferences;
    private final AppUpdateClient client=new AppUpdateClient(new AppUpdateClient.HttpTransport());
    private final ExecutorService executor=Executors.newSingleThreadExecutor();
    private final Handler main=new Handler(Looper.getMainLooper());
    private final DownloadManager downloads;
    private final AppUpdateNotifications notifications;
    private final File verifiedApk;
    private final Runnable poll = this::pollDownload;
    private final Set<Listener> listeners=new CopyOnWriteArraySet<>();
    private final List<Consumer<Boolean>> completions=new ArrayList<>();
    private final String version;
    private final long installedCode;
    private volatile JSONObject state;
    private boolean checking, requestedManual;
    private Activity foreground;
    private AppUpdateDownload download;
    private boolean autoInstall, awaitingPermission;
    private int installSession = -1;
    private Intent installConfirmation;
    AppUpdates(Context context) {
        this.context=context;
        downloads=context.getSystemService(DownloadManager.class);
        notifications=new AppUpdateNotifications(context);
        verifiedApk=new File(context.getCacheDir(), "eleckoi-update.apk");
        preferences=context.getSharedPreferences("app-updates",Context.MODE_PRIVATE);
        try {
            PackageInfo info=context.getPackageManager().getPackageInfo(context.getPackageName(),0);
            version=info.versionName; installedCode=AppUpdateInstaller.versionCode(info);
            JSONObject cached=new JSONObject(preferences.getString("latest","{}"));
            boolean cachedUpdate = !BuildConfig.DEBUG && BuildConfig.BROWSER_VARIANT.equals(cached.optString("variant"))
                && cached.optLong("versionCode",0)>installedCode && cached.optString("sha256").matches("[a-f0-9]{64}");
            state=cachedUpdate?cached:empty("idle",null);
            state.put("currentVersion",version);
            long savedDownload=preferences.getLong("downloadId",-1);
            if(cachedUpdate && savedDownload>=0) {
                download=new AppUpdateDownload(savedDownload,preferences.getBoolean("notifyProgress",false));
                state.put("phase","downloading").put("downloadId",Long.toString(savedDownload));
            } else {
                if (savedDownload>=0) {
                    preferences.edit().remove("downloadId").remove("notifyProgress").apply();
                    notifications.cancel();
                    executor.execute(() -> downloads.remove(savedDownload));
                }
                if (cached.optLong("versionCode",0)>installedCode && !cachedUpdate) preferences.edit().remove("checkedAt").apply();
            }
        } catch(Exception error) { throw new IllegalStateException("无法读取安卓应用版本。",error); }
    }
    void scheduleBackground() {
        JobScheduler scheduler=context.getSystemService(JobScheduler.class);
        if (BuildConfig.DEBUG) { scheduler.cancel(JOB); return; }
        if (scheduler.getPendingJob(JOB)!=null) return;
        int result=scheduler.schedule(new JobInfo.Builder(JOB,new ComponentName(context,AppUpdateJobService.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(DAY).setPersisted(true)
            .setBackoffCriteria(HOUR,JobInfo.BACKOFF_POLICY_LINEAR).build());
        if(result!=JobScheduler.RESULT_SUCCESS) Log.e("ElecKoiUpdates","Android update job could not be scheduled");
    }
    void startup() {
        if (BuildConfig.DEBUG) return;
        long elapsed=System.currentTimeMillis()-preferences.getLong("checkedAt",0);
        if(elapsed>=HOUR || elapsed<0) check(false,null);
    }
    String status() { return state.toString(); }
    void observe(Listener listener) { listeners.add(listener); }
    void removeObserver(Listener listener) { listeners.remove(listener); }
    synchronized Runnable check(boolean manual, Consumer<Boolean> completion) {
        if (BuildConfig.DEBUG) {
            publish(empty("idle",manual?"开发版不接收正式版更新，请安装新的开发包。":null));
            if(completion!=null) completion.accept(true);
            return () -> {};
        }
        if (Arrays.asList("downloading", "verifying", "ready", "installing").contains(state.optString("phase"))
                || "install".equals(state.optString("failedOperation"))) {
            if (completion!=null) completion.accept(true);
            return () -> {};
        }
        requestedManual |= manual;
        if(completion!=null) completions.add(completion);
        if(!checking) {
            checking=true;
            try { JSONObject next=new JSONObject(state.toString()); next.put("phase","checking").put("manualCheck",manual).put("message",manual?"正在检查更新…":JSONObject.NULL); publish(next); }
            catch(Exception error) { throw new IllegalStateException(error); }
            executor.execute(() -> {
                AppUpdateRelease release=null; Exception failure=null;
                try { release=client.latest(context.getPackageName()); } catch(Exception error) { failure=error; }
                AppUpdateRelease result=release; Exception error=failure;
                main.post(() -> complete(result,error,manual));
            });
        }
        return () -> { synchronized(AppUpdates.this) { completions.remove(completion); } };
    }
    private void complete(AppUpdateRelease release, Exception error, boolean manual) {
        synchronized(this) { manual=requestedManual; requestedManual=false; }
        boolean success=error==null;
        try {
            JSONObject next;
            if(success) {
                next=release!=null && release.isNewerThan(installedCode)?available(release):empty("idle",manual?(release==null?"暂无已发布的安卓更新。":"当前已是最新版本。"):null);
                preferences.edit().putLong("checkedAt",System.currentTimeMillis()).putString("latest",next.toString()).apply();
                if(release!=null && release.isNewerThan(installedCode)) notifyRelease(release);
            } else {
                Log.w("ElecKoiUpdates","Update check failed",error);
                next=new JSONObject(state.toString());
                next.put("phase","error").put("failedOperation","check").put("message",("更新检查失败："+error.getMessage()).substring(0,Math.min(300,("更新检查失败："+error.getMessage()).length())));
            }
            next.put("manualCheck",manual); publish(next);
        } catch(Exception failure) {
            success=false; Log.e("ElecKoiUpdates","Update state could not be published",failure);
            publish(empty("error","更新状态处理失败，请重新检查。"));
        }
        List<Consumer<Boolean>> waiting;
        synchronized(this) { checking=false; waiting=new ArrayList<>(completions); completions.clear(); }
        for(Consumer<Boolean> callback:waiting) callback.accept(success);
    }
    private JSONObject available(AppUpdateRelease release) throws Exception {
        return empty("available",null).put("variant",BuildConfig.BROWSER_VARIANT).put("versionCode",release.versionCode).put("availableVersion",release.versionName)
            .put("releaseName",release.title).put("releaseNotes",release.notes)
            .put("releaseDate",release.publishedAt).put("releaseUrl",release.releaseUrl).put("downloadUrl",release.downloadUrl)
            .put("downloadSizeBytes",release.bytes).put("sha256",release.sha256);
    }
    private JSONObject empty(String phase, String message) {
        try { return new JSONObject().put("phase",phase).put("currentVersion",version).put("availableVersion",JSONObject.NULL)
            .put("releaseName",JSONObject.NULL).put("releaseNotes",JSONObject.NULL).put("releaseDate",JSONObject.NULL)
            .put("downloadSizeBytes",JSONObject.NULL).put("progress",JSONObject.NULL).put("message",message==null?JSONObject.NULL:message); }
        catch(Exception error) { throw new IllegalStateException(error); }
    }
    private void publish(JSONObject next) {
        publish(next,next);
    }
    private void publish(JSONObject next, JSONObject event) {
        state=next;
        if (listeners.isEmpty()) return;
        String snapshot=event.toString();
        for(Listener listener:listeners) listener.changed(snapshot);
    }
    private JSONObject nextPhase(String phase, String message) {
        try {
            JSONObject next=new JSONObject();
            for (Iterator<String> keys=state.keys();keys.hasNext();) {
                String key=keys.next();
                next.put(key,state.get(key));
            }
            if ("downloading".equals(phase)) next.put("downloadId",Long.toString(download.id));
            else next.remove("downloadId");
            next.remove("failedOperation");
            return next.put("phase",phase).put("message",message==null?JSONObject.NULL:message).put("progress",JSONObject.NULL);
        } catch (Exception error) { throw new IllegalStateException("无法生成安卓更新状态。",error); }
    }
    private void deliveryFailed(String operation, Exception error, String message) {
        Log.w("ElecKoiUpdates", "Update " + operation + " failed", error);
        JSONObject next=nextPhase("error", message);
        try { next.put("failedOperation",operation).put("manualCheck",true); }
        catch (Exception failure) { throw new IllegalStateException("无法记录更新失败。",failure); }
        publish(next);
    }
    void resume(Activity activity) {
        foreground=activity;
        pollDownload();
        continueInstall();
    }
    void pause(Activity activity) {
        if (foreground!=activity) return;
        foreground=null;
        if (download==null || !download.notifyProgress) main.removeCallbacks(poll);
    }
    void startDownload(String expectedId) throws Exception {
        if (BuildConfig.DEBUG || state.optLong("versionCode",0)<=installedCode || checking
                || !AppUpdateDownload.canStart(state,download,expectedId)) {
            throw new IllegalStateException("更新任务已改变，请查看当前进度。");
        }
        String url=state.getString("downloadUrl");
        if (!url.startsWith(AppUpdateRelease.REPOSITORY+"/releases/download/")) throw new IOException("安卓下载地址无效。");
        Files.deleteIfExists(verifiedApk.toPath());
        boolean notifyProgress=notifications.canReplaceSystemNotification();
        DownloadManager.Request request=new DownloadManager.Request(Uri.parse(url))
            .setTitle("ElecKoi v"+state.getString("availableVersion"))
            .setDescription("正在下载应用更新")
            .setNotificationVisibility(notifyProgress ? DownloadManager.Request.VISIBILITY_HIDDEN : DownloadManager.Request.VISIBILITY_VISIBLE)
            .setMimeType("application/vnd.android.package-archive");
        // Keep the old task and its controls intact if the replacement cannot be enqueued.
        AppUpdateDownload old=download;
        long id=downloads.enqueue(request);
        if (id<0) throw new IOException("系统未能创建下载任务。");
        download=new AppUpdateDownload(id,notifyProgress);
        preferences.edit().putLong("downloadId",id).putBoolean("notifyProgress",notifyProgress).apply();
        if (old!=null) removeDownload(old.id);
        JSONObject next=nextPhase("downloading",null);
        JSONObject initial=AppUpdateDownload.progress(next,0,null);
        if (notifyProgress) notifications.progress(next.optString("availableVersion"),initial,null);
        else notifications.cancel();
        publish(next.put("progress",initial));
        pollDownload();
    }
    void downloadCompleted(long id, Runnable finish) {
        // The broadcast is a wake-up signal only. Verify the actual status with DownloadManager.
        if (download==null || download.id!=id || foreground!=null || !download.notifyProgress) {
            finish.run();
            return;
        }
        pollDownload(finish);
    }
    private void pollDownload() { pollDownload(() -> {}); }
    private void pollDownload(Runnable finish) {
        AppUpdateDownload task=download;
        if (task==null || task.polling || (foreground==null && !task.notifyProgress)
                || !"downloading".equals(state.optString("phase"))) {
            finish.run();
            return;
        }
        main.removeCallbacks(poll);
        task.polling=true;
        executor.execute(() -> {
            try (Cursor row=downloads.query(new DownloadManager.Query().setFilterById(task.id))) {
                if (row==null || !row.moveToFirst()) throw new IOException("系统下载任务已不存在。");
                int status=row.getInt(row.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                int reason=row.getInt(row.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                long bytes=row.getLong(row.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                main.post(() -> {
                    try { if (download==task) downloadProgress(task,status,reason,bytes); }
                    finally { finish.run(); }
                });
            } catch (RuntimeException | IOException error) {
                main.post(() -> {
                    try { if (download==task) downloadFailed(task.id,error); }
                    finally { finish.run(); }
                });
            }
        });
    }
    private void downloadProgress(AppUpdateDownload task, int status, int reason, long bytes) {
        task.polling=false;
        if (status==DownloadManager.STATUS_FAILED) {
            downloadFailed(task.id,new IOException("DownloadManager failure: "+reason));
        } else if (status==DownloadManager.STATUS_SUCCESSFUL) {
            if (foreground==null) {
                if (task.notifyProgress) notifications.result(state.optString("availableVersion"),"下载完成，点击校验安装包。");
                return;
            }
            notifications.cancel();
            verifyDownload(task.id);
        } else {
            String message=AppUpdateDownload.pauseMessage(status,reason);
            try {
                JSONObject progress=AppUpdateDownload.progress(state,bytes,message);
                if (progress!=null) {
                    if (task.notifyProgress) notifications.progress(state.optString("availableVersion"),progress,message);
                    JSONObject next=nextPhase("downloading",message).put("progress",progress);
                    // Avoid serializing the complete Markdown release notes for every percentage tick.
                    if (Objects.equals(message,state.isNull("message")?null:state.optString("message"))) {
                        publish(next,new JSONObject().put("type","downloadProgress")
                            .put("downloadId",Long.toString(task.id)).put("progress",progress));
                    } else publish(next);
                }
            } catch (org.json.JSONException error) { downloadFailed(task.id,error); return; }
            if (foreground!=null || task.notifyProgress) main.postDelayed(poll,foreground!=null ? 1000 : message==null ? 2000 : 10000);
        }
    }
    private void verifyDownload(long id) {
        long size=state.optLong("downloadSizeBytes"), expectedVersion=state.optLong("versionCode");
        String sha256=state.optString("sha256");
        publish(nextPhase("verifying",null));
        executor.execute(() -> {
            try {
                try (InputStream input=new ParcelFileDescriptor.AutoCloseInputStream(downloads.openDownloadedFile(id));
                     FileOutputStream output=new FileOutputStream(verifiedApk)) {
                    AppUpdateVerification.copyVerified(input,output,size,sha256);
                }
                AppUpdateInstaller.verifyIdentity(context,verifiedApk,expectedVersion);
                main.post(() -> {
                    if (download==null || download.id!=id) return;
                    finishDownload(id);
                    autoInstall=true;
                    publish(nextPhase("ready",null));
                    if (foreground==null) notifications.result(state.optString("availableVersion"),"校验完成，点击安装更新。");
                    continueInstall();
                });
            } catch (Exception error) { main.post(() -> downloadFailed(id,error)); }
        });
    }
    private void finishDownload(long id) {
        main.removeCallbacks(poll);
        download=null;
        preferences.edit().remove("downloadId").remove("notifyProgress").apply();
        removeDownload(id);
    }
    private void removeDownload(long id) {
        executor.execute(() -> {
            try { downloads.remove(id); }
            catch (RuntimeException error) { Log.w("ElecKoiUpdates","Could not remove completed system download",error); }
        });
    }
    private void downloadFailed(long id, Exception error) {
        if (download==null || download.id!=id) return;
        finishDownload(id);
        try { Files.deleteIfExists(verifiedApk.toPath()); }
        catch (IOException failure) { error.addSuppressed(failure); }
        String message="verifying".equals(state.optString("phase")) ? "安装包校验失败，请重新下载。" : "下载更新失败，请重新下载。";
        deliveryFailed("download",error,message);
        notifications.result(state.optString("availableVersion"),message);
    }
    boolean requestInstall() {
        if (foreground==null || awaitingPermission
                || !("ready".equals(state.optString("phase")) || "install".equals(state.optString("failedOperation")))) return false;
        autoInstall=true;
        continueInstall();
        return true;
    }
    private void continueInstall() {
        if (foreground==null || awaitingPermission) return;
        if (installConfirmation!=null) {
            Intent confirmation=installConfirmation;
            installConfirmation=null;
            try { foreground.startActivity(confirmation); }
            catch (RuntimeException error) { installFailed(error); }
            return;
        }
        if (!autoInstall) return;
        autoInstall=false;
        notifications.cancel();
        if (!verifiedApk.isFile()) {
            deliveryFailed("download",new FileNotFoundException("Verified APK cache was removed"),"安装包已被清理，请重新下载。");
            return;
        }
        if (!context.getPackageManager().canRequestPackageInstalls()) {
            try {
                awaitingPermission=true;
                publish(nextPhase("ready","请在系统设置中允许 ElecKoi 安装应用。"));
                foreground.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:"+context.getPackageName())),INSTALL_PERMISSION);
            } catch (RuntimeException error) { awaitingPermission=false; installFailed(error); }
            return;
        }
        publish(nextPhase("installing",null));
        executor.execute(() -> {
            try {
                int session=AppUpdateInstaller.stage(context,verifiedApk);
                main.post(() -> installSession=session);
                AppUpdateInstaller.commit(context,session);
            } catch (Exception error) { main.post(() -> installFailed(error)); }
        });
    }
    void installPermissionReturned() {
        if (!awaitingPermission) return;
        awaitingPermission=false;
        autoInstall=context.getPackageManager().canRequestPackageInstalls();
        if (autoInstall) continueInstall();
    }
    void installResult(Intent intent) {
        int id=intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID,-1);
        if (id<0 || id!=installSession) return;
        int result=intent.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE);
        if (result==PackageInstaller.STATUS_PENDING_USER_ACTION) {
            installConfirmation=intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (installConfirmation==null) installFailed(new IOException("System did not provide confirmation"));
            else continueInstall();
        } else if (result==PackageInstaller.STATUS_SUCCESS) {
            installSession=-1;
            executor.execute(() -> {
                try { Files.deleteIfExists(verifiedApk.toPath()); }
                catch (IOException error) { Log.w("ElecKoiUpdates","Could not remove installed APK cache",error); }
            });
        } else if (result==PackageInstaller.STATUS_FAILURE_ABORTED) {
            installSession=-1;
            publish(nextPhase("ready","安装已取消，可以稍后重试。"));
        } else {
            installFailed(new IOException("PackageInstaller "+result+": "+intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)));
        }
    }
    private void installFailed(Exception error) {
        int session=installSession;
        installSession=-1;
        if (session>=0) executor.execute(() -> {
            try { context.getPackageManager().getPackageInstaller().abandonSession(session); }
            catch (RuntimeException failure) { Log.w("ElecKoiUpdates","Could not abandon installer session",failure); }
        });
        deliveryFailed("install",error,"系统未能安装更新，请重试。");
    }
    private void notifyRelease(AppUpdateRelease release) {
        if(preferences.getLong("notifiedCode",0)==release.versionCode) return;
        if (notifications.release(release.versionName)) preferences.edit().putLong("notifiedCode",release.versionCode).apply();
    }
}
