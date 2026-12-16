import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { dshBrowserClientModules } from '../../../../tests/helpers/dshTestClientModules.mjs';
import { BROWSER_LIBRARY_SCRIPTS, BROWSER_LIBRARY_STYLES } from '@eleckoi/dsh-client-html-resources/browser-libraries';

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
it('settles cards on first entry, conversation switches and virtual row reloads without moving the reader', async () => {
  const directory = await mkdtemp(resolve(tmpdir(), 'eleckoi-rich-settling-'));
  try {
    await build({ entryPoints: ['apps/web/tests/browser/rich-message-settling.fixture.jsx'], outfile: resolve(directory, 'fixture.js'),
      bundle: true, format: 'iife', plugins: [dshBrowserClientModules], alias: { '@shared': resolve('packages/shared/src') },
      loader: { '.png': 'file', '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.svg': 'dataurl' }, logLevel: 'silent' });
    for (const file of [...BROWSER_LIBRARY_SCRIPTS, ...BROWSER_LIBRARY_STYLES]) {
      const destination = resolve(directory, 'libraries', file);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(resolve('packages/client/features/dsh-client-html-resources/assets', file), destination);
    }
    const htmlPath = resolve(directory, 'fixture.html'), reportPath = resolve(directory, 'report.json');
    await copyFile('packages/client/features/dsh-client-roleplay-window/src/client.js', resolve(directory, 'window-flow.js'));
    await writeFile(htmlPath, `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="fixture.css">
      <style>body{margin:0;font:16px sans-serif}.chat-conversation-body{min-height:0;flex:1;display:flex;flex-direction:column}</style>
      </head><body><div id="root"></div><script>window.__ModuleLoader__={load:entry=>{window.windowPlugin=entry}}</script>
      <script src="window-flow.js"></script><script src="fixture.js"></script></body></html>`);
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    await promisify(execFile)(require('electron'), [resolve('apps/web/tests/browser/rich-message-settling.probe.cjs'), htmlPath, reportPath],
      { env, timeout: 90000, windowsHide: true });
    const { reports, userCards, reloads } = JSON.parse(await readFile(reportPath, 'utf8'));
    expect(reloads).toHaveLength(4);
    for (const reload of reloads) {
      const evidence = JSON.stringify(reload);
      expect(reload.initial, evidence).toBeGreaterThanOrEqual(1800);
      expect(reload.transitions, evidence).toHaveLength(4);
      let previous = reload.initial;
      for (const step of reload.transitions) {
        const [unmounted, loading, ready] = step.heights;
        expect(Math.abs(unmounted - previous), evidence).toBeLessThan(0.1);
        expect(Math.abs(loading - previous), evidence).toBeLessThan(0.1);
        previous = reload.initial + step.nextHeight - 1800;
        expect(Math.abs(ready - previous), evidence).toBeLessThan(0.1);
        expect(step.drift, evidence).toBeLessThan(0.1);
        expect(step.reloaded, evidence).toBe(true);
        expect(step.sameFrame, evidence).toBe(true);
      }
    }
    expect(reports).toHaveLength(16);
    for (const report of reports) {
      const evidence = JSON.stringify(report);
      expect(report.stages, evidence).toEqual(['false']);
      expect(report.heights, evidence).toEqual(['600px', '600px', '600px']);
      expect(report.modules, evidence).toEqual(report.native ? [null, null, null] : [null, null, ['first', 'second', 'dom-ready']]);
      expect(report.raw, evidence).toBe(false);
      expect(report.scrollTop, evidence).toBe(0);
    }
    expect(userCards).toHaveLength(4);
    for (const card of userCards) expect(card, JSON.stringify(card)).toMatchObject({ clicked: true, fits: true });
  } finally {
    const path = relative(tmpdir(), directory);
    if (!path || path.startsWith('..') || isAbsolute(path)) throw new Error('Unexpected fixture path');
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}, 100000);
