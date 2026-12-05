import { GIFEncoder } from 'gifenc';
import { composeFrameIterator, GifEncoder, GifError, PaletteMapper, parseGif, quantize, remap } from 'gifwarp';
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes';
import { DesktopError } from '@shared/foundation/DesktopError';

function canvasContext(canvas, width, height, options) {
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', options);
  if (!context) throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, '当前设备无法处理图片。', { what: '设备上的图片处理能力' });
  return context;
}

function createGifEncoder(width, height, loop, transparent) {
  if (!transparent) return new GifEncoder({ width, height, loop });

  const encoder = GIFEncoder();
  return {
    addFrame(pixels, { delay }) {
      // Reserve the same index as the GIF's background so disposal clears to
      // transparency even when the preceding frame was completely opaque.
      const transparentMarker = 255;
      const colors = quantize(pixels, transparentMarker, 128);
      const indices = remap(pixels, width, new PaletteMapper(colors), false, 0, transparentMarker, 128);
      for (let index = 0; index < indices.length; index++) {
        indices[index] = indices[index] === transparentMarker ? 0 : indices[index] + 1;
      }
      const palette = [[0, 0, 0]];
      for (let offset = 0; offset < colors.length; offset += 3) palette.push(colors.subarray(offset, offset + 3));
      encoder.writeFrame(indices, width, height, { palette, delay, repeat: loop, transparent: true, transparentIndex: 0 });
    },
    finish() {
      encoder.finish();
      return encoder.bytesView();
    },
  };
}

function prepareCrop(canvas, gif, crop) {
  const { x, y, width, height, outputWidth, outputHeight, rotation = 0, circle } = crop;
  const context = canvasContext(canvas, outputWidth, outputHeight, { willReadFrequently: true });
  const quarterTurn = rotation % 180 !== 0;
  const orientedWidth = quarterTurn ? gif.height : gif.width;
  const orientedHeight = quarterTurn ? gif.width : gif.height;
  const scaleX = outputWidth / width;
  const scaleY = outputHeight / height;
  const transparent = circle || gif.frames.some(frame =>
    frame.transparentIndex >= 0 || frame.width < gif.width || frame.height < gif.height);
  const encoder = createGifEncoder(outputWidth, outputHeight, gif.loopCount, transparent);

  return {
    addFrame(source, delay) {
      context.clearRect(0, 0, outputWidth, outputHeight);
      context.save();
      if (circle) {
        context.beginPath();
        context.arc(outputWidth / 2, outputHeight / 2, Math.min(outputWidth, outputHeight) / 2, 0, Math.PI * 2);
        context.clip();
      }
      context.scale(scaleX, scaleY);
      context.translate(orientedWidth / 2 - x, orientedHeight / 2 - y);
      context.rotate(rotation * Math.PI / 180);
      context.drawImage(source, -gif.width / 2, -gif.height / 2);
      context.restore();
      encoder.addFrame(context.getImageData(0, 0, outputWidth, outputHeight).data, { delay });
    },
    finish: () => new Blob([encoder.finish()], { type: 'image/gif' }),
  };
}

export async function cropGifFrames(file, crops, createCanvas, signal) {
  const canvases = [];
  function makeCanvas() {
    const canvas = createCanvas();
    canvases.push(canvas);
    return canvas;
  }

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    signal?.throwIfAborted();
    const gif = parseGif(bytes);
    if (!gif.frames.length) throw new DesktopError(ELECKOI_FAILURE_CODES.mediaInvalid, 'GIF 没有可解码的画面。', { what: 'GIF 图片' });
    const source = makeCanvas();
    const context = canvasContext(source, gif.width, gif.height);
    const outputs = crops.map(crop => prepareCrop(makeCanvas(), gif, crop));
    const pixels = context.createImageData(gif.width, gif.height);
    // The decoder applies GIF frame offsets and disposal before the same crop is drawn for each frame.
    for (const frame of composeFrameIterator(gif)) {
      if (signal) {
        await new Promise(resolve => setTimeout(resolve, 0));
        signal.throwIfAborted();
      }
      pixels.data.set(frame.rgba);
      context.putImageData(pixels, 0, 0);
      for (const output of outputs) output.addFrame(source, frame.delay);
    }
    return outputs.map(output => output.finish());
  } catch (error) {
    if (!(error instanceof GifError)) throw error;
    throw new DesktopError(ELECKOI_FAILURE_CODES.mediaInvalid, error.message, { what: 'GIF 图片' });
  } finally {
    for (const canvas of canvases) canvas.width = canvas.height = 0;
  }
}
