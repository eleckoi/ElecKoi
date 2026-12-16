const { app, BrowserWindow } = require('electron');
const { writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const [htmlPath, reportPath] = process.argv.slice(2);
app.setPath('userData', join(dirname(htmlPath), 'browser-profile'));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { sandbox: true, offscreen: true, backgroundThrottling: false } });
  const evaluate = source => win.webContents.executeJavaScript(source);
  const wait = async source => {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await evaluate(source)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out: ${source}`);
  };
  try {
    await win.loadURL(pathToFileURL(htmlPath).href + '?nested-tree');
    await win.webContents.insertCSS('*, *::before, *::after { animation: none !important; transition: none !important; }');
    const trees = [], merges = [];
    await evaluate("document.documentElement.dataset.eleckoiMobile='true'");
    for (const width of [320, 360, 390]) for (const kind of ['settings','variables']) {
      win.setContentSize(width, 844);
      await wait(`innerWidth===${width}`);
      const tree = kind === 'settings' ? '.setting-library-tree' : '.variable-tree';
      await evaluate(`document.querySelector('[data-editor="${kind}:character:true"]').click()`);
      await wait(`!!document.querySelector('${tree}')`);
      await evaluate(`document.querySelector('.mobile-character-editor').style.marginLeft = '${width === 360 ? 52 : 76}px'`);
      const expand = async () => {
        const button = `document.querySelector('${tree} .tree-disclosure-button[aria-expanded=false]')`;
        await wait(`!!${button}`);
        await evaluate(`${button}.click()`);
      };
      await expand();
      await wait(`document.querySelector('${tree}').textContent.includes('人物关系网')`);
      const measure = deep => evaluate(`(() => {
        const tree = document.querySelector('${tree}');
        const rows = [...tree.querySelectorAll('[role=treeitem]')];
        const row = rows.find(item => item.textContent.includes('${deep ? '末级内容' : '人物关系网'}'));
        const long = rows.find(item => item.textContent.includes('长名称')).querySelector('.variable-tree-label,.setting-library-tree-label');
        if (${deep}) tree.scrollLeft = tree.scrollWidth;
        const control = row.querySelector('.editor-toggle-control');
        const toggle = control.getBoundingClientRect();
        const track = control.querySelector('[role=switch]').getBoundingClientRect();
        const thumb = control.querySelector('[role=switch] span').getBoundingClientRect();
        const script = tree.querySelector('.setting-rule-ejs-tag')?.parentElement.querySelector('.setting-library-tree-label');
        const right = tree.getBoundingClientRect().left + tree.clientWidth;
        return { overflow: tree.scrollWidth - tree.clientWidth, toggleRight: toggle.right, right, scroll: tree.scrollLeft,
          thumbInset: track.right - thumb.right,
          scriptWidth: script?.clientWidth, shortHeight: row.querySelector('.variable-tree-label,.setting-library-tree-label').clientHeight,
          labelHeight: long.clientHeight, clipped: long.scrollHeight > long.clientHeight || long.scrollWidth > long.clientWidth };
      })()`);
      const shallow = await measure(false);
      if (width === 360) {
        await evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
        writeFileSync(join(dirname(htmlPath), kind + '.png'), (await win.webContents.capturePage()).toPNG());
      }
      for (let level = 2; level <= 8; level++) await expand();
      await wait(`document.querySelector('${tree}').textContent.includes('末级内容')`);
      const deep = await measure(true);
      await evaluate(`document.querySelector('${tree} .tree-disclosure-button[aria-expanded=true]').click()`);
      await wait(`!document.querySelector('${tree} .headless-tree-branch')`);
      const offsetAfterCollapse = await evaluate(`document.querySelector('${tree}').scrollLeft`);
      trees.push({ width, kind, shallow, deep, offsetAfterCollapse });
    }
    for (const theme of ['light', 'dark']) for (const width of [320, 390, 1200]) for (const scope of ['character', 'preset']) {
      const compact = width !== 1200, key = `merge:${scope}:${compact}`;
      win.setContentSize(width, 844);
      await wait(`window.innerWidth===${width}`);
      await evaluate(`document.documentElement.dataset.theme='${theme}'; document.body.toggleAttribute('data-ds-dark-theme','${theme}'==='dark'); document.documentElement.dataset.eleckoiMobile='${compact}'`);
      await evaluate(`document.querySelector('[data-editor="${key}"]').click()`);
      await wait(`document.querySelector('main').dataset.current==='${key}' && Boolean(document.querySelector('.editor-management-modal'))`);
      await wait(`Boolean(document.querySelector('.editor-management-modal .editor-picker-row:not(:disabled)'))`);
      await evaluate(`document.querySelector('.editor-management-modal .editor-picker-row:not(:disabled)').click()`);
      await wait(`document.querySelectorAll('.setting-library-tri-checkbox').length===3`);
      const report = await evaluate(`(()=>{const rect=node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}};return {dialog:rect(document.querySelector('.editor-management-modal')),boxes:[...document.querySelectorAll('.setting-library-tri-checkbox')].map(node=>({hit:rect(node),mark:rect(node.firstElementChild)}))}})()`);
      await evaluate(`document.querySelectorAll('.setting-library-tri-checkbox')[1].click()`);
      await wait(`document.querySelector('.setting-library-tri-checkbox').getAttribute('aria-checked')==='mixed'`);
      report.mixed = await evaluate(`document.querySelector('.setting-library-tri-checkbox').getAttribute('aria-checked')`);
      await evaluate(`document.querySelector('.setting-library-tri-checkbox').click()`);
      await wait(`[...document.querySelectorAll('.setting-library-tri-checkbox')].every(node=>node.getAttribute('aria-checked')==='true')`);
      report.checked = await evaluate(`[...document.querySelectorAll('.setting-library-tri-checkbox')].map(node=>node.getAttribute('aria-checked'))`);
      report.canMerge = await evaluate(`!![...document.querySelectorAll('.editor-management-modal button')].find(button=>button.textContent==='检查并入结果'&&!button.disabled)`);
      merges.push({ width, compact, scope, theme, ...report });
    }
    writeFileSync(reportPath, JSON.stringify({ trees, merges }, null, 2)); win.destroy(); app.exit(0);
  } catch (error) { console.error(error); win.destroy(); app.exit(1); }
});
