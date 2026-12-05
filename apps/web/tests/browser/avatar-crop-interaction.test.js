import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { browserThemeCss } from '../helpers/browserTheme.js';
const require = createRequire(import.meta.url), { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
const sharp = require('sharp');

async function animatedFixture() {
  const width = 96, height = 120;
  const frames = Buffer.alloc(width * height * 4 * 2);
  for (let frame = 0; frame < 2; frame++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = ((frame * height + y) * width + x) * 4;
        const color = x >= width / 2 ? [0, 0, 255] : frame === 0 ? [255, 0, 0] : [0, 255, 0];
        const clear = frame === 1 && x >= 38 && x < 58 && y >= 50 && y < 70;
        frames.set([...color, clear ? 0 : 255], offset);
      }
    }
  }
  return sharp(frames, { raw: { width, height: height * 2, pageHeight: height, channels: 4 } })
    .gif({ delay: [340, 530], loop: 4 }).toBuffer();
}

async function readAnimatedSource(source, width, height) {
  expect(source).toMatch(/^data:image\/gif;base64,/);
  const image = sharp(Buffer.from(source.split(',')[1], 'base64'), { animated: true });
  expect(await image.metadata()).toMatchObject({ width, pageHeight: height, pages: 2, loop: 4, delay: [340, 530] });
  const { data, info: { channels } } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return (frame, x, y) => [...data.subarray(((frame * height + y) * width + x) * channels, ((frame * height + y) * width + x) * channels + 4)];
}

it('keeps crop controls usable and saves playable GIFs through the cover and avatar upload flows', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'eleckoi-crop-gesture-'));
  try {
    await build({ entryPoints: ['apps/web/tests/browser/avatar-crop-interaction.fixture.jsx'], outfile: resolve(directory, 'fixture.js'), bundle: true, format: 'esm', jsx: 'automatic',
      alias: { '@shared': resolve('packages/shared/src') }, loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.png': 'file', '.svg': 'file' }, logLevel: 'silent' });
    await build({ entryPoints: ['apps/web/src/ui/ui/cropPng.worker.js', 'apps/web/src/ui/ui/cropGif.worker.js'], outdir: directory, bundle: true, format: 'esm', alias: { '@shared': resolve('packages/shared/src') }, logLevel: 'silent' });
    await writeFile(resolve(directory, 'source.gif'), await animatedFixture());
    await writeFile(resolve(directory, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + browserThemeCss() + '</style><link rel="stylesheet" href="fixture.css"></head><body><div id="root"></div><script type="module" src="fixture.js"></script></body></html>');
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    await promisify(execFile)(require('electron'), [resolve('apps/web/tests/browser/avatar-crop-interaction.probe.cjs'), directory], { env, windowsHide: true, timeout: 45000 });
    const report = JSON.parse(await readFile(resolve(directory, 'report.json'), 'utf8'));
    await mkdir('build/frontend-menu-crop', { recursive: true });
    const { gif, avatars, ...summary } = report;
    await writeFile('build/frontend-menu-crop/crop.json', JSON.stringify(summary, null, 2));
    expect(report.failure, JSON.stringify(report)).toBeUndefined(); expect(report.errors).toEqual([]);
    expect(report.layouts).toHaveLength(16);
    for (const row of report.layouts) {
      const detail = JSON.stringify(row), size = row.width < 1000 ? 48 : 40;
      expect(row.buttonWidths, detail).toEqual([size, size]); expect(row.buttonHeights, detail).toEqual([size, size]);
      expect(row.sliderHeight, detail).toBeGreaterThanOrEqual(40); expect(row.gap, detail).toBeGreaterThanOrEqual(12);
      expect(row.hintGap, detail).toBeGreaterThanOrEqual(0); expect(row.overlap, detail).toBe(false); expect(row.overflow, detail).toBe(false);
      for (const icon of row.icons) { expect(icon.size, detail).toBe(16); expect(icon.drift, detail).toBeLessThan(1); }
    }
    expect(report.enlarged).toBeCloseTo(2); expect(report.reduced).toBe(1); expect(report.rotation).toContain('rotate(90deg)');
    expect(report.saved).toMatchObject({ width: 420, height: 560, type: 'image/png' }); expect(report.saved.size).toBeGreaterThan(0);
    const cover = await readAnimatedSource(gif, 900, 1200);
    expect(cover(0, 450, 300)).toEqual([255, 0, 0, 255]);
    expect(cover(1, 450, 300)).toEqual([0, 255, 0, 255]);
    expect(cover(1, 450, 900)).toEqual([0, 0, 255, 255]);
    expect(cover(0, 450, 600)[3]).toBe(255);
    expect(cover(1, 450, 600)[3]).toBe(0);
    expect(report.playing).toEqual([true, true, true]);
    await readAnimatedSource(avatars.portrait, 900, 1200);
    const square = await readAnimatedSource(avatars.square, 420, 420);
    expect(square(1, 105, 210)).toEqual([0, 255, 0, 255]);
    expect(square(1, 210, 210)[3]).toBe(0);
    expect(avatars.circle).toBe(avatars.square);
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
}, 55000);
