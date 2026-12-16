import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { browserThemeCss, clientStyleStaticText } from '../helpers/browserTheme.js';
import { dshBrowserClientModules } from '../../../../tests/helpers/dshTestClientModules.mjs';

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
it('fits one mobile folder, scrolls deep trees and keeps merge controls usable across layouts', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'eleckoi-mobile-editor-'));
  try {
    await build({ entryPoints: ['apps/web/tests/browser/mobile-editor-layout.fixture.jsx'], outfile: resolve(directory, 'fixture.js'), bundle: true,
      format: 'iife', jsx: 'automatic', alias: { '@shared': resolve('packages/shared/src') },
      plugins: [dshBrowserClientModules, { name: 'inline-css', setup(builder) {
        // Shadow-root styles must stay local, as with Vite's ?inline imports.
        builder.onLoad({ filter: /\.css$/ }, async args => args.suffix === '?inline'
          ? { loader: 'text', contents: await readFile(args.path, 'utf8') } : undefined);
      } }],
      loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'file', '.png': 'file' }, logLevel: 'silent' });
    const htmlPath = resolve(directory, 'fixture.html'), reportPath = resolve(directory, 'report.json');
    const primitives = readFileSync(require.resolve('@deepseek-ai/dsh-client-ui-primitives/client'), 'utf8');
    await writeFile(resolve(directory, 'theme.css'), browserThemeCss() + clientStyleStaticText(primitives, 'Switch'));
    await writeFile(htmlPath, '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="theme.css"><link rel="stylesheet" href="fixture.css"></head><body><div id="root"></div><script src="fixture.js"></script></body></html>');
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    // A freshly installed Electron image can stay locked for a moment on Windows
    // CI (antivirus scan); retry the launch instead of failing the layout checks.
    const launch = async (attempt = 0) => {
      try {
        return await promisify(execFile)(require('electron'), [resolve('apps/web/tests/browser/mobile-editor-layout.probe.cjs'), htmlPath, reportPath], { env, timeout: 45000, windowsHide: true });
      } catch (error) {
        if (attempt >= 2 || !['EBUSY', 'ETXTBSY', 'EPERM'].includes(error.code)) throw error;
        await new Promise(done => setTimeout(done, 1000 * (attempt + 1)));
        return launch(attempt + 1);
      }
    };
    await launch();
    const evidenceDir = resolve('build/mobile-editor-tree-check');
    await mkdir(evidenceDir, { recursive: true });
    for (const name of ['report.json', 'settings.png', 'variables.png']) await copyFile(resolve(directory, name), resolve(evidenceDir, name));
    const { trees, merges } = JSON.parse(await readFile(reportPath, 'utf8'));
    expect(trees).toHaveLength(6);
    for (const tree of trees) {
      const evidence = JSON.stringify(tree);
      expect(tree.shallow.overflow, evidence).toBe(0);
      expect(tree.shallow.labelHeight, evidence).toBeGreaterThan(36);
      expect(tree.shallow.clipped, evidence).toBe(false);
      if (tree.width === 360) expect(tree.shallow.shortHeight, evidence).toBe(18);
      if (tree.kind === 'settings') expect(tree.shallow.scriptWidth, evidence).toBeGreaterThanOrEqual(39);
      expect(tree.deep.scroll, evidence).toBeGreaterThan(0);
      expect(tree.offsetAfterCollapse, evidence).toBe(0);
      for (const row of [tree.shallow, tree.deep]) {
        expect(row.toggleRight, evidence).toBeLessThanOrEqual(row.right + 1);
        expect(row.thumbInset, evidence).toBeGreaterThanOrEqual(0);
      }
    }
    expect(merges).toHaveLength(12);
    for (const report of merges) {
      const evidence = JSON.stringify(report);
      expect(report.mixed, evidence).toBe('mixed');
      expect(report.checked, evidence).toEqual(['true', 'true', 'true']);
      expect(report.canMerge, evidence).toBe(true);
      for (const box of report.boxes) {
        expect(box.mark.width, evidence).toBe(16); expect(box.mark.height, evidence).toBe(16);
        expect(box.hit.height, evidence).toBe(report.compact ? 48 : 16);
        expect(box.hit.width, evidence).toBe(report.compact ? 44 : 16);
        expect(box.hit.right, evidence).toBeLessThanOrEqual(report.dialog.right);
      }
    }
  } finally {
    const path = relative(tmpdir(), directory);
    if (!path || path.startsWith('..') || isAbsolute(path)) throw new Error('Unexpected fixture path');
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}, 60000);
