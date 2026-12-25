import {execFile} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {promisify} from 'node:util';
import {expect,it} from 'vitest';
import {browserThemeCss,clientStyleStaticText} from '../helpers/browserTheme.js';
import {dshBrowserClientModules} from '../../../../tests/helpers/dshTestClientModules.mjs';
const require=createRequire(import.meta.url),{build}=createRequire(require.resolve('vite/package.json'))('esbuild');

it('uses the official mobile plugin header through scrolling, reentry and late styles, with independent list scrolling',async()=>{
 const directory=await mkdtemp(resolve(tmpdir(),'eleckoi-mobile-plugins-'));
 try{
  await build({entryPoints:['apps/web/tests/browser/mobile-plugin-header.fixture.jsx'],outfile:resolve(directory,'fixture.js'),bundle:true,format:'iife',jsx:'automatic',plugins:[dshBrowserClientModules],alias:{'@shared':resolve('packages/shared/src')},loader:{'.png':'file','.svg':'dataurl','.woff2':'file','.woff':'file','.ttf':'file'},logLevel:'silent'});
  const source=await readFile(require.resolve('@deepseek-ai/dsh-client-ui-plugin-manager/client'),'utf8');
  await writeFile(resolve(directory,'official.js'),source.replace('return module.exports','return {...module.exports,PluginManagerPage,IDLE_INSTALL,zh};'));
  const html=resolve(directory,'fixture.html'),report=resolve(directory,'report.json');
  await writeFile(html,`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${browserThemeCss()}</style><link rel="stylesheet" href="fixture.css"><style data-plugin="@deepseek-ai/dsh-client-ui-plugin-manager">${['PluginManagerPage','MyPluginsWorkspace'].map(name => clientStyleStaticText(source, name)).join('\n')}</style></head><body><div id="root"></div><script src="fixture.js"></script><script src="official.js"></script></body></html>`);
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  // Electron's development warning scanner cannot resolve file: fixture assets. Browser security stays enabled.
  env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';
  await promisify(execFile)(require('electron'),[resolve('apps/web/tests/browser/mobile-plugin-header.probe.cjs'),html,report],{env,windowsHide:true,timeout:85000});
  const result=JSON.parse(await readFile(report,'utf8'));
  const evidence=resolve('build/mobile-plugin-header-recovery-check');await mkdir(evidence,{recursive:true});
  await copyFile(report,resolve(evidence,'report.json'));
  expect(result.errors).toEqual([]);
  expect(result.rows).toHaveLength(72);
  const reference=result.rows.filter(row=>row.reference);
  for(const [i,row] of result.rows.filter(row=>!row.reference).entries()){
    const detail=JSON.stringify(row);
    expect(row.overflow,detail).toBe(false);
    expect(row.height,detail).toBeCloseTo(reference[i].height,0);
    expect(row.top,detail).toBeCloseTo(reference[i].top,0);
    expect(row.buttons,detail).toHaveLength(4);
    for(const button of row.buttons){
      expect(button.clickable,detail).toBe(true);
      expect(button.left,detail).toBeGreaterThanOrEqual(0);
      expect(button.right,detail).toBeLessThanOrEqual(row.width+1);
    }
    if(row.phase==='scrolled')expect(row.scroll,detail).toBeGreaterThan(0);
  }
 }finally{await rm(directory,{recursive:true,force:true})}
},95000);
