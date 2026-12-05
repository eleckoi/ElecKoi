import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes';
import { DesktopError } from '@shared/foundation/DesktopError';

export function isGifFile(file) {
  return file.type === 'image/gif' || /\.gif$/i.test(file.name);
}

export async function cropGif(file, crops, signal) {
  signal.throwIfAborted();
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') {
    const { cropGifFrames } = await import('./cropGifFrames.js');
    return cropGifFrames(file, crops, () => document.createElement('canvas'), signal);
  }

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./cropGif.worker.js', import.meta.url), { type: 'module' });
    const dispose = () => {
      signal.removeEventListener('abort', abort);
      worker.terminate();
    };
    const fail = error => { dispose(); reject(error); };
    const abort = () => fail(signal.reason);
    const invalidResult = () => fail(new DesktopError(ELECKOI_FAILURE_CODES.contractInvalidResponse,
      'GIF 编码结果无法读取。', { issues: [{ path: 'blobs', message: 'GIF 编码未返回预期的图片。' }] }));
    worker.onmessage = ({ data }) => {
      if (data?.error?.isDSHRemoteError === true) {
        fail(data.error);
        return;
      }
      if (!Array.isArray(data?.blobs) || data.blobs.length !== crops.length
        || !data.blobs.every(blob => blob instanceof Blob && blob.type === 'image/gif' && blob.size > 0)) {
        invalidResult();
        return;
      }
      dispose();
      resolve(data.blobs);
    };
    worker.onmessageerror = invalidResult;
    worker.onerror = event => fail(new DesktopError(ELECKOI_FAILURE_CODES.internal, event.message || 'GIF 编码失败。', { what: 'GIF 编码 Worker' }));
    signal.addEventListener('abort', abort, { once: true });
    try { worker.postMessage({ file, crops }); } catch (error) { fail(error); }
  });
}
