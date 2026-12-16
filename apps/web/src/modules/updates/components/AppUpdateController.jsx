import { useProductTranslation } from "../../../app/i18n/ProductLocaleContext.jsx";
import { ELECKOI_FAILURE_CODES } from "@shared/contracts/errors/codes";
import { DesktopError } from "@shared/foundation/DesktopError";
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import '../../../ui/styles/product-dialogs.css';
import { OfficialMarkdown } from '../../../ui/messages/OfficialMarkdown.jsx';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { resolveFailure } from "../../../utils/failureText.js";

const VISIBLE_PHASES = new Set(["available", "downloading", "verifying", "ready", "installing", "error"]);

export function AppUpdateController({ updates }) {
  return globalThis.__ELECKOI_CLIENT_PLATFORM__?.kind === 'android' ? <AndroidAppUpdateController updates={updates} /> : null;
}

function AndroidAppUpdateController({ updates }) {
  const tUi = useProductTranslation();
  const status = updates?.status ?? null;
  const [dismissedKey, setDismissedKey] = useState("");
  const [actionError, setActionError] = useState("");
  const [pendingDownload, setPendingDownload] = useState(null);

  useEffect(() => {
    if (status?.phase !== "error") setActionError("");
  }, [status?.phase, updates?.dialogRequest]);

  const dialogRequest = updates?.dialogRequest;
  const explicitlyRequested = dialogRequest?.version === status?.availableVersion && dialogRequest?.phase === status?.phase;
  const dialogKey = status?.availableVersion ? `${status.availableVersion}:${dialogRequest?.id ?? 0}` : "";
  const downloadKey = `${dialogKey}:${status?.phase}:${status?.downloadId ?? ''}`;
  const open = Boolean(
    status?.availableVersion
    && VISIBLE_PHASES.has(status.phase)
    && dismissedKey !== dialogKey
    && !(status.phase === 'error' && status.failedOperation === 'check' && !status.manualCheck && !explicitlyRequested)
  );

  const close = useCallback(() => {
    if (!dialogKey || status?.phase === "installing") return;
    setDismissedKey(dialogKey);
    setActionError("");
  }, [dialogKey, status?.phase]);

  const download = useCallback(async () => {
    // A task-change event may arrive before the command reply. Only lock the button that sent it.
    setPendingDownload(downloadKey);
    setActionError("");
    try {
      if (status?.failedOperation === 'check') await updates?.check?.();
      else await updates?.download?.(status?.downloadId);
    } catch (error) {
      setActionError(resolveFailure(error, { fallback: tUi("下载更新失败，请稍后重试。") }).text);
    } finally {
      setPendingDownload(current => current === downloadKey ? null : current);
    }
  }, [downloadKey, updates, status?.failedOperation, status?.downloadId, tUi]);

  const install = useCallback(async () => {
    setActionError("");
    try {
      const result = await updates?.install?.();
      if (!result) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "更新服务暂时不可用。", { what: "更新服务" });
      if (!result.accepted) {
        setActionError(tUi("更新尚未下载完成，请稍后再试。"));
      }
    } catch (error) {
      setActionError(resolveFailure(error, { fallback: tUi("无法启动安装，请稍后重试。") }).text);
    }
  }, [updates, tUi]);

  if (!open) return null;
  return (
    <UpdateDialog
      status={status}
      progress={updates.progress}
      starting={pendingDownload === downloadKey}
      actionError={actionError}
      onClose={close}
      onDownload={download}
      onInstall={install}
    />
  );
}

function UpdateDialog({ status, progress, starting, actionError, onClose, onDownload, onInstall }) {
  const tUi = useProductTranslation();
  const installing = status.phase === "installing";
  const downloading = status.phase === "downloading";
  const verifying = status.phase === "verifying";
  const busy = downloading || verifying;
  const ready = status.phase === "ready";
  const failed = status.phase === "error";
  const retryInstall = failed && status.failedOperation === 'install';
  const notes = status.releaseNotes || status.releaseName || tUi("包含稳定性改进和问题修复。");
  const releaseNotes = useMemo(() => <OfficialMarkdown content={notes} />, [notes]);
  const primaryLabel = installing ? tUi("正在更新")
    : ready ? tUi("安装更新")
    : retryInstall ? tUi("重试安装")
    : failed && status.failedOperation === 'check' ? tUi("重新检查")
    : downloading || failed ? tUi("重新下载") : tUi("下载更新");
  const title = installing ? tUi("正在更新") : verifying ? tUi("正在校验") : downloading ? tUi("正在下载") : failed ? tUi("更新失败") : tUi("版本就绪");
  const description = useMemo(() => {
    if (installing) return tUi("请在系统弹窗确认安装。");
    if (ready) return status.message || tUi("下载和校验已完成，可以安装更新。");
    if (verifying) return tUi("正在校验下载内容，请稍候。");
    if (downloading) return status.message || tUi("下载期间仍可继续使用 ElecKoi。");
    if (failed) return status.message || tUi("更新失败，请稍后重试。");
    return tUi("下载并校验后，由系统确认安装。");
  }, [downloading, failed, installing, ready, verifying, status.message, tUi]);

  return <Modal open title={`v${status.availableVersion} ${title}`} closeLabel={tUi('关闭')} onClose={() => { if (!installing) onClose(); }}
    className="product-dialog app-update-modal" contentClassName="app-update-content" footer={<div className="product-dialog-actions">
            <Button variant="outline" type="button" disabled={installing} onClick={onClose}>
              {busy ? tUi("隐藏") : tUi("稍后")}
            </Button>
            {!verifying && <Button variant="primary"
              type="button"
              disabled={installing || starting}
              onClick={ready || retryInstall ? onInstall : onDownload}
            >
              {primaryLabel}
            </Button>}
          </div>}>
        {downloading && <DownloadProgress progress={progress} initial={status.progress} />}
        <div className="app-update-summary">
          <p className="app-update-status" role={failed ? "alert" : "status"}>{description}</p>
          <span>
            {tUi("当前版本 v")}{status.currentVersion}
            {status.downloadSizeBytes ? tUi(" · 约 {value0}", {value0: formatBytes(status.downloadSizeBytes)}) : ""}
          </span>
          {actionError ? <p className="app-update-error" role="alert">{actionError}</p> : null}
        </div>
        <section className="app-update-notes-section" aria-label={tUi("本次更新")} tabIndex={0}>
          <div className="app-update-notes">{releaseNotes}</div>
        </section>
    </Modal>;
}

const noSubscription = () => () => {};
function DownloadProgress({ progress, initial }) {
  const tUi = useProductTranslation();
  const value = useSyncExternalStore(progress?.subscribe ?? noSubscription, progress?.getSnapshot ?? (() => initial));
  const percent = value?.percent ?? 0;
  const label = percent === 0 && value?.transferredBytes > 0 ? '<0.1%' : `${percent}%`;
  return <div className="app-update-download-progress">
    <div className="app-update-progress" role="progressbar" aria-label={tUi("更新下载进度")}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={label}>
      <i style={{ transform: `scaleX(${percent / 100})` }} />
    </div>
    <span>{label}</span>
  </div>;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const megabytes = bytes / (1024 * 1024);
  return megabytes >= 10 ? `${Math.round(megabytes)} MB` : `${megabytes.toFixed(1)} MB`;
}
