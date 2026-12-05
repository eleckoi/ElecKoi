import { foldFailure } from '@shared/foundation/failure';
import { cropGifFrames } from './cropGifFrames.js';

self.onmessage = async ({ data: { file, crops } }) => {
  try {
    const blobs = await cropGifFrames(file, crops, () => new OffscreenCanvas(1, 1));
    self.postMessage({ blobs });
  } catch (error) {
    self.postMessage({ error: { isDSHRemoteError: true, ...foldFailure(error) } });
  }
};
