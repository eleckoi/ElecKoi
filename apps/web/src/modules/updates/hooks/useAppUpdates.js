import { useProductTranslation } from "../../../app/i18n/ProductLocaleContext.jsx";
import { ELECKOI_FAILURE_CODES } from "@shared/contracts/errors/codes";
import { DesktopError } from "@shared/foundation/DesktopError";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveFailure } from "../../../utils/failureText.js";
const updateService = android => android ? window.ElecKoiPlatform?.updates : window.dshDesktop?.updates;

// Android polls once a second. Keep byte changes local to the bar even when the
// dialog is hidden, so reopening it reads the latest value without waking MobileWindow.
function createDownloadProgress() {
  let value, task;
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    publish(id, next, partial = false) {
      if (partial && task !== id) return;
      task = id;
      if (value?.percent === next?.percent && value?.transferredBytes === next?.transferredBytes) return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

export function useAppUpdates() {
  const tUi = useProductTranslation();
  const android = globalThis.__ELECKOI_CLIENT_PLATFORM__?.kind === "android";
  const [status, setMetadata] = useState(null);
  const [progress] = useState(createDownloadProgress);
  const statusRevision = useRef(0);
  const setStatus = useCallback(next => {
    statusRevision.current++;
    if (!android) return setMetadata(next);
    if (next?.phase !== 'downloading') {
      progress.publish(undefined, undefined);
      return setMetadata(next);
    }
    const { progress: value, ...metadata } = next;
    progress.publish(next.downloadId, value);
    setMetadata(metadata);
  }, [android, progress]);
  const [error, setError] = useState("");
  const [dialogRequest, setDialogRequest] = useState(null);
  const requestDialog = useCallback((nextStatus) => {
    setDialogRequest(previous => ({
      id: (previous?.id ?? 0) + 1,
      version: nextStatus?.availableVersion,
      phase: nextStatus?.phase,
    }));
  }, []);
  const showDialog = useCallback(() => {
    if (android) requestDialog(status);
    else void updateService(false)?.open(document.documentElement.lang, false).catch(cause => {
      setError(resolveFailure(cause, { fallback: tUi("更新服务暂时不可用。") }).text);
    });
  }, [android, requestDialog, status]);

  useEffect(() => {
    let active = true;
    let connected, unsubscribe;
    const attach = () => {
      const updates = updateService(android);
      if (!updates) { if (!android) setError(tUi("更新服务暂时不可用。")); return; }
      if (connected === updates) return;
      unsubscribe?.(); connected = updates;
      unsubscribe = updates.subscribe((nextStatus) => {
        if (!active) return;
        if (android && nextStatus.type === 'downloadProgress') {
          progress.publish(nextStatus.downloadId, nextStatus.progress, true);
          return;
        }
        setStatus(nextStatus);
        if (android && nextStatus.openDialog) requestDialog(nextStatus);
        setError("");
      });
      const revision = statusRevision.current;
      void updates.status().then((nextStatus) => {
        if (!active || revision !== statusRevision.current) return;
        setStatus(nextStatus);
        setError("");
      }).catch((cause) => {
        if (active) setError(resolveFailure(cause, { fallback: tUi("无法读取版本信息。") }).text);
      });
    };
    if (android) window.addEventListener('eleckoi:platform-ready', attach);
    attach();
    return () => {
      active = false;
      unsubscribe?.();
      window.removeEventListener('eleckoi:platform-ready', attach);
    };
  }, [android, progress, requestDialog, setStatus]);

  const requestStatus = useCallback(async (request, { preferEvents = false } = {}) => {
    const revision = statusRevision.current;
    setError("");
    try {
      const nextStatus = await request();
      // A native task change can arrive before its command reply, even after another restart.
      if (!preferEvents || revision === statusRevision.current) setStatus(nextStatus);
      return nextStatus;
    } catch (cause) {
      setError(resolveFailure(cause, { fallback: tUi("更新服务暂时不可用。") }).text);
      throw cause;
    }
  }, [setStatus, tUi]);

  const check = useCallback(async () => {
    const nextStatus = await requestStatus(() => {
      const updates = updateService(android);
      if (!updates) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "更新服务暂时不可用。", { what: "更新服务" });
      return android ? updates.check() : updates.open(document.documentElement.lang, true);
    });
    requestDialog(nextStatus);
    return nextStatus;
  }, [android, requestDialog, requestStatus]);
  const download = useCallback(downloadId => requestStatus(() => {
    const updates = updateService(android);
    if (!updates) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "更新服务暂时不可用。", { what: "更新服务" });
    return android ? updates.download(downloadId) : updates.download();
  }, { preferEvents: android }), [android, requestStatus]);
  const install = useCallback(async () => {
    setError("");
    try {
      const updates = updateService(android);
      if (!updates?.install) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, "更新安装服务暂时不可用。", { what: "更新安装服务" });
      return await updates.install();
    } catch (cause) {
      setError(resolveFailure(cause, { fallback: tUi("无法启动安装。") }).text);
      throw cause;
    }
  }, [android]);

  return useMemo(() => ({ status, progress, error, check, download, install, showDialog, dialogRequest }),
    [check, download, error, install, showDialog, dialogRequest, status, progress]);
}
