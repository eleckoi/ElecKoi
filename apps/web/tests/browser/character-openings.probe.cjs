const { app, BrowserWindow } = require('electron');
const { writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { checkDesktopSectionMotion } = require('../helpers/desktopSectionMotion.cjs');
const [htmlPath, reportPath] = process.argv.slice(2);
app.setPath('userData', join(dirname(htmlPath), 'browser-profile'));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, backgroundThrottling: false, offscreen: true } });
  const evaluate = async source => {
    try { return await win.webContents.executeJavaScript(source); }
    catch (error) { throw new Error(`Browser evaluation failed: ${source}`, { cause: error }); }
  };
  const wait = async source => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(source)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out: ${source}`);
  };
  async function checkCastInspector() {
    await evaluate('document.querySelector(\'button[aria-label="登场角色"]\').click()');
    const input = '.character-cast-role-name-input input';
    const heading = '.character-cast-card.is-selected .character-cast-card-name';
    await wait(`!!document.querySelector(${JSON.stringify(input)})`);
    const measure = `(() => {
      const inspector = document.querySelector('.character-cast-inspector');
      const title = document.querySelector(${JSON.stringify(heading)});
      const bounds = inspector.getBoundingClientRect();
      const selectors = ['.character-cast-delete-icon',
        '.character-cast-inspector-portrait-btn', '.character-cast-role-name-input', '.character-cast-crop-action-btn'];
      return {
        width: bounds.width,
        portraitWidth: inspector.querySelector('.character-cast-inspector-portrait-btn').getBoundingClientRect().width,
        outside: selectors.filter(selector => inspector.querySelector(selector).getBoundingClientRect().right > Math.min(bounds.right, innerWidth) + 1),
        truncated: title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis',
      };
    })()`;
    const before = await evaluate(measure);
    const name = '合成角色 · ' + 'LongNameWithoutSpaces'.repeat(10);
    await evaluate(`(() => { const field = document.querySelector(${JSON.stringify(input)}); field.focus(); field.select(); })()`);
    await win.webContents.insertText(name);
    await wait(`document.querySelector(${JSON.stringify(heading)}).textContent === ${JSON.stringify(name)}`);
    const after = await evaluate(measure);
    if (after.outside.length || !after.truncated || before.width !== after.width || before.portraitWidth !== after.portraitWidth) {
      throw new Error('Long cast name widened the inspector content: ' + JSON.stringify({ before, after }));
    }
    const toolbar = await evaluate(`(() => {
      const bar = document.querySelector('.character-cast-topbar');
      const [create, save] = bar.querySelectorAll('button');
      const bounds = bar.getBoundingClientRect();
      const inspector = document.querySelector('.character-cast-inspector');
      const inspectorBounds = inspector.getBoundingClientRect();
      const gallery = document.querySelector('.character-cast-gallery-pane').getBoundingClientRect();
      const reference = document.createElement('div');
      reference.style.borderBottom = '0.5px solid var(--dsw-alias-border-l3)';
      document.body.append(reference);
      const divider = getComputedStyle(reference).borderBottom;
      reference.remove();
      const castDivider = getComputedStyle(inspector);
      const deleteButton = inspector.querySelector('.character-cast-portrait-heading button[aria-label="删除角色"]');
      const portrait = inspector.querySelector('.character-cast-inspector-portrait-btn').getBoundingClientRect();
      const portraitHeading = inspector.querySelector('.character-cast-portrait-heading').getBoundingClientRect();
      const createBox = create.getBoundingClientRect(), saveBox = save.getBoundingClientRect();
      return { label: save.textContent.trim(), leftAligned: createBox.right <= saveBox.left && saveBox.right <= bounds.right,
        sameRow: Math.abs(createBox.top - saveBox.top) < 1, enabled: !save.disabled,
        sharedRow: Math.abs(bounds.right - inspectorBounds.right) < 1 && Math.abs(bounds.bottom - gallery.top) < 1
          && inspectorBounds.top >= bounds.bottom && !inspector.querySelector('header'),
        divider: getComputedStyle(bar).borderBottom === divider && (innerWidth > 900 ? castDivider.borderInlineStart : castDivider.borderTop) === divider,
        deleteIcon: deleteButton?.disabled && deleteButton.querySelector('svg') && !deleteButton.textContent.trim()
          && Math.abs(deleteButton.getBoundingClientRect().right - portraitHeading.right) < 1 && deleteButton.getBoundingClientRect().bottom <= portrait.top
          && !inspector.querySelector('.character-cast-inspector-footer') };
    })()`);
    if (toolbar.label !== '保存更改' || !toolbar.leftAligned || !toolbar.sameRow || !toolbar.enabled
      || !toolbar.sharedRow || !toolbar.divider || !toolbar.deleteIcon) {
      throw new Error('Unexpected cast toolbar layout: ' + JSON.stringify(toolbar));
    }
    await evaluate('document.querySelector(".character-cast-topbar button:last-child").click()');
    await wait(`window.castSaved()[0].name === ${JSON.stringify(name)}`);
    await evaluate('document.querySelector(".character-cast-topbar button").click()');
    await wait('!!document.querySelector("#character-cast-new-role-name")');
    await evaluate('document.querySelector("#character-cast-new-role-name").focus()');
    await win.webContents.insertText('合成待删除角色');
    await evaluate('document.querySelector("#character-cast-new-role-form").requestSubmit()');
    await wait('!!document.querySelector(".character-cast-delete-icon:enabled")');
    await evaluate('document.querySelector(".character-cast-delete-icon").click()');
    await wait('Array.from(document.querySelectorAll("[role=dialog]")).some(dialog => dialog.textContent.includes("删除「合成待删除角色」？"))');
    await evaluate(`Array.from(document.querySelectorAll('.character-cast-modal button')).find(button => button.textContent.trim() === '取消').click()`);
    await wait('document.querySelector(".character-cast-card.is-selected .character-cast-card-name").textContent === "合成待删除角色"');
    await evaluate('document.querySelector(".character-cast-delete-icon").click()');
    await wait('Array.from(document.querySelectorAll(".character-cast-modal button")).some(button => button.textContent.trim() === "删除")');
    await evaluate(`Array.from(document.querySelectorAll('.character-cast-modal button')).find(button => button.textContent.trim() === '删除').click()`);
    await wait('document.querySelectorAll(".character-cast-card").length === 1 && document.querySelector(".character-cast-topbar button:last-child").disabled');
    return true;
  }
  try {
    const reports = [];
    for (const theme of ['light', 'dark']) for (const [width, height] of [[1440, 900], [900, 500]]) {
      const compact = width < 700;
      win.setContentSize(width, height);
      await win.loadURL(`${pathToFileURL(htmlPath).href}${compact ? '?compact' : ''}`);
      await wait('Boolean(document.querySelector("[data-testid]")) || Boolean(document.querySelector(".character-basic-content"))');
      if (!compact && width === 1440 && theme === 'light') {
        const profile = await evaluate(`(() => {
          const rect = selector => document.querySelector(selector).getBoundingClientRect();
          const cover = rect('.character-basic-cover-pane'), sheet = rect('.character-basic-sheet');
          const author = rect('.character-basic-author-group'), fields = rect('.character-basic-fields'), footer = rect('.character-basic-actions');
          return cover.right === sheet.left && cover.height === sheet.height
            && author.bottom === fields.top && footer.top === fields.bottom && footer.bottom === sheet.bottom;
        })()`);
        if (!profile) throw new Error('Profile must use the artwork column and an author, fields and actions column');
        await checkDesktopSectionMotion(win.webContents, '开场白', '基础资料');
      }
      await evaluate(`document.documentElement.dataset.theme='${theme}'; document.documentElement.dataset.eleckoiMobile='${compact}';
        document.body.toggleAttribute('data-ds-dark-theme','${theme}'==='dark'); document.querySelector('button[aria-label="开场白"]').click()`);
      if (!compact) {
        await wait('Boolean(document.querySelector(".opening-list-item"))');
        await evaluate('document.fonts.ready');
        await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        const check=(value,message)=>{if(!value)throw Error(message)}, actions={};
        const surface = theme === 'dark' ? 'rgb(37, 38, 41)' : await evaluate(`(() => {
          const reference = document.createElement('div');
          reference.style.backgroundColor = 'var(--dsw-alias-bg-module-platform)';
          document.body.append(reference);
          const color = getComputedStyle(reference).backgroundColor;
          reference.remove();
          return color;
        })()`);
        const border = theme === 'dark' ? 'rgb(65, 68, 74)' : 'rgb(211, 211, 211)';
        const focus = theme === 'dark' ? 'rgb(128, 159, 225)' : 'rgb(68, 108, 192)';
        const click=async selector=>{await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);await new Promise(r=>setTimeout(r,100))};
        const textClick=async (selector,text)=>{await evaluate(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Missing '+${JSON.stringify(text)});e.click()})()`);await new Promise(r=>setTimeout(r,100))};
        const input=async(selector,value)=>{await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.select()})()`);await win.webContents.insertText(value);await new Promise(r=>setTimeout(r,100))};
        const snapshot=async name=>{await evaluate('document.getAnimations().forEach(a=>a.finish())');await win.webContents.capturePage();await new Promise(r=>setTimeout(r,150));writeFileSync(join(dirname(reportPath),name+'.png'),(await win.webContents.capturePage()).toPNG())};
        check(await evaluate(`(() => {
          const heading = document.querySelector('.editor-window-caption h1');
          const { left, right } = heading.getBoundingClientRect();
          return heading.textContent === '开场白' && Math.abs((left + right) / 2 - innerWidth / 2) < 1
            && !document.querySelector('.character-studio-toolbar h1');
        })()`), 'Opening caption must be centered, with no duplicate workspace title');
        const layout=await evaluate(`(()=>{const r=s=>document.querySelector(s).getBoundingClientRect().toJSON();return {navigation:[...document.querySelectorAll('.character-editor-navigation button')].map(e=>e.getAttribute('aria-label')),directory:r('.setting-directory'),editor:r('.setting-document'),header:r('.character-studio-toolbar'),board:r('.opening-writing'),immersive:r('.setting-immersive-host button'),create:r('.setting-toolbar-create'),save:r('.setting-document-save'),overflow:document.documentElement.scrollWidth>innerWidth,editors:document.querySelectorAll('.cm-editor').length,font:getComputedStyle(document.querySelector('.cm-content')).fontSize,trees:document.querySelectorAll('.character-openings-panel [role=tree]').length,tabs:document.querySelectorAll('.character-openings-panel [role=tab]').length,switches:document.querySelectorAll('.character-openings-panel [role=switch]').length}})()`);
        check(!layout.overflow && layout.header.top===40 && layout.directory.top===layout.header.bottom && layout.editor.top===layout.header.bottom && layout.directory.width===Math.min(480,Math.max(260,layout.header.width-388)) && layout.editor.left-layout.directory.right===1 && layout.directory.bottom===layout.editor.bottom,'Opening desktop geometry: '+JSON.stringify(layout));
        check(await evaluate('!!document.querySelector(".opening-list-item .opening-card-excerpt")'), 'Opening list must show a body excerpt');
        check(Math.abs(layout.create.left-layout.header.left-28)<1 && layout.create.right<layout.save.left && layout.editors===1 && layout.font==='14px' && !layout.trees && !layout.tabs && !layout.switches,'Flat list / single body / directory save');
        check(await evaluate(`(() => {
          const add = document.querySelector('.opening-body-toolbar .opening-add-button');
          const search = document.querySelector('[aria-label="搜索开场白"]').parentElement;
          return add?.textContent.trim() === '添加段落' && !document.querySelector('[aria-label="预览开场白"]')
            && getComputedStyle(search).backgroundColor === 'rgba(0, 0, 0, 0)' && getComputedStyle(search).borderTopWidth === '1px'
            && [document.querySelector('[aria-label="标题"]').parentElement,
              document.querySelector('[aria-label="关联变量版本"]'), document.querySelector('.opening-writing')]
              .every(field => getComputedStyle(field).backgroundColor === '${surface}');
        })()`), 'Opening actions and transparent search must match the editor');
        check(await evaluate(`(() => {
          const list = document.querySelector('.opening-directory-list');
          const directory = list.closest('.setting-directory');
          const card = list.querySelector('.opening-list-item');
          const board = document.querySelector('.opening-writing');
          return Math.abs(directory.getBoundingClientRect().right - list.getBoundingClientRect().right - 4) < 1
            && getComputedStyle(card).borderTopColor === '${border}' && getComputedStyle(board).borderTopColor === '${border}';
        })()`), 'The opening scrollbar must sit near the divider and cards must match the writing board border');
        check(await evaluate(`(() => {
          const select = document.querySelector('[aria-label="关联变量版本"]');
          const style = getComputedStyle(select);
          const singleBorder = style.borderTopWidth === '1px' && style.borderTopColor === '${border}' && style.boxShadow === 'none';
          select.focus();
          const focused = style.borderTopColor === '${focus}' && style.boxShadow === 'none';
          select.blur();
          return singleBorder && focused;
        })()`), 'The linked variable picker must use one border, including on focus');
        check(layout.immersive.bottom<=layout.board.bottom && layout.immersive.right<=layout.board.right && layout.immersive.left>layout.board.left+layout.board.width/2,'Immersion should live inside lower right');
        await snapshot(`character-openings-${theme}-${width}`);
        await click('[aria-label="新建开场白"]');await input('[aria-label="标题"]','备用测试');
        await click('[aria-label="关联变量版本"]');
        await input('[aria-label="搜索版本"]','合成变量');
        check(await evaluate('document.querySelectorAll(".editor-picker-row").length===1'),'Search must narrow the available versions');
        await textClick('.editor-picker-row','合成变量版本');
        await evaluate(`(()=>{const v=window.editorViewFor('开场白正文');v.dispatch({changes:{from:0,to:v.state.doc.length,insert:'备用正文 <div>代码原样保留</div>'}})})()`);
        check(await evaluate('window.syntheticSaveCount===0 && document.querySelectorAll(".cm-editor").length===1'),'Manual draft / one mounted body');actions.manualDraft=true;
        if(width===1440 && theme==='light') {
          await click('.setting-immersive-host button');check(await evaluate('document.querySelectorAll(".cm-editor").length===1 && !document.querySelector(".opening-writing .cm-editor")'),'Immersion duplicates body');
          await evaluate(`(()=>{const v=window.editorViewFor('开场白正文');v.dispatch({changes:{from:v.state.doc.length,insert:'沉浸末尾'}})})()`);await click('.immersive-markdown-exit');check(await evaluate('window.editorViewFor("开场白正文").state.doc.toString().endsWith("沉浸末尾")'),'Immersion lost draft');actions.immersion=true;
          await evaluate('window.syntheticSaveFails=true');await click('.setting-document-save');check(await evaluate('!!document.querySelector("[role=alert]") && !document.querySelector(".setting-document-save").disabled'),'Save failure must retain draft');await evaluate('window.syntheticSaveFails=false');actions.saveFailure=true;
        }
        await click('.setting-document-save');await wait('window.syntheticSaveCount===1');
        check(await evaluate('window.openingSaved().openingMessages[1].variableVersionId==="synthetic-variables" && window.openingSaved().openingMessages[1].content.includes("<div>")'),'Binding and full content save');actions.bindingSave=true;
        if(width===1440 && theme==='light') {
          await input('[aria-label="搜索开场白"]','代码原样');check(await evaluate('document.querySelectorAll(".opening-list-item").length===1 && document.querySelector(".setting-document-save").disabled'),'Body search must not edit data');await input('[aria-label="搜索开场白"]','没有这个开场');check(await evaluate('!!document.querySelector(".opening-list-empty") && !!document.querySelector(".setting-document-save")'),'Empty search lost save');await snapshot('character-openings-empty-search');await input('[aria-label="搜索开场白"]','');actions.search=true;
          await click('[aria-label="开场白操作"]');await textClick('[role=menuitem]','复制开场白');check(await evaluate('document.querySelectorAll(".opening-list-item").length===3 && document.querySelector("[aria-label=关联变量版本]").textContent.trim()==="合成变量版本"'),'Copy lost binding');actions.copy=true;
          await click('[aria-label="开场白操作"]');await textClick('[role=menuitem]','上移');check(await evaluate('document.querySelectorAll(".opening-list-name")[1].textContent==="备用测试 副本"'),'Move up failed');await click('[aria-label="开场白操作"]');await textClick('[role=menuitem]','下移');check(await evaluate('document.querySelectorAll(".opening-list-name")[2].textContent==="备用测试 副本"'),'Move down failed');actions.order=true;
          await click('[aria-label="开场白操作"]');await textClick('[role=menuitem]','删除开场白');await textClick('[role=dialog] button','取消');check(await evaluate('document.querySelectorAll(".opening-list-item").length===3'),'Cancel removed opening');await click('[aria-label="开场白操作"]');await textClick('[role=menuitem]','删除开场白');await textClick('[role=dialog] button','删除');check(await evaluate('document.querySelectorAll(".opening-list-item").length===2'),'Delete failed');actions.delete=true;
          await evaluate('document.querySelector(".opening-list-item").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,clientX:260,clientY:170}))');await textClick('[role=menuitem]','删除开场白');await textClick('[role=dialog] button','删除');await click('.setting-document-save');check(await evaluate('window.openingSaved().openingMessages.length===1 && window.openingSaved().defaultOpeningMessageId===window.openingSaved().openingMessages[0].id && !!document.querySelector(".opening-primary-label")'),'Primary promotion failed');actions.primaryPromotion=true;
          await evaluate(`(() => { const v = window.editorViewFor('开场白正文'); v.dispatch({changes:{from:v.state.doc.length,insert:'\\n\\n长篇封面正文。'.repeat(70)}}); })()`);
          await click('.opening-body-toolbar .opening-add-button');
          check(await evaluate(`Array.from(document.querySelectorAll('[role=menuitem]'), item => item.textContent.trim()).join('|') === '卡片封面＋正文|合成发言角色'`), 'Opening paragraphs must offer card and cast identities');
          await textClick('[role=menuitem]','合成发言角色');
          await wait(`(() => {
            const last = document.querySelector('.opening-segment-editor:last-child .cm-content');
            const scroll = document.querySelector('.opening-segments-scroll');
            const rect = last?.getBoundingClientRect();
            const view = scroll?.getBoundingClientRect();
            return last === document.activeElement && scroll.scrollTop > 0 && rect.top >= view.top && rect.top < view.bottom
              && document.querySelector('.opening-body-toolbar .opening-add-button').getBoundingClientRect().bottom <= view.top
              && document.querySelectorAll('.opening-body-field .rs-writing-footer').length === 1;
          })()`);
          await evaluate(`(()=>{const editors=document.querySelectorAll('.opening-segment-editor .cm-content');const view=window.editorViewAt(editors[1]);view.dispatch({changes:{from:0,insert:'第一段对话。\\n\\n第二段长文。'.repeat(15)}})})()`);
          await click('.setting-immersive-host button');
          check(await evaluate(`(() => {
            const full = document.querySelector('.immersive-markdown-editor');
            const bounds = full?.getBoundingClientRect();
            return bounds?.width >= innerWidth - 1 && bounds.height >= innerHeight - 1
              && full.querySelectorAll('.opening-segment-editor .cm-editor').length === 2
              && !document.querySelector('.opening-writing .cm-editor');
          })()`), 'Immersive editing must open both segments in the shared fullscreen editor');
          await click('.immersive-markdown-exit');
          await snapshot('character-openings-multipart');
          await click('.setting-document-save');
          check(await evaluate('window.openingSaved().openingMessages[0].segments[1].speakerId==="synthetic-speaker" && window.openingSaved().openingMessages[0].content.includes("第二段长文")'),'The saved opening lost its speaker or multiline text');actions.multiSpeaker=true;
          await evaluate('document.querySelector(".opening-directory-list").dispatchEvent(new MouseEvent("mousedown",{bubbles:true,button:0}))');await wait('!!document.querySelector(".setting-document-empty")');check(await evaluate('!!document.querySelector(".setting-document-save") && !document.querySelector(".cm-editor")'),'Empty selection lost save or mounted body');await snapshot('character-openings-empty-selection');await click('[aria-label="新建开场白"]');await click('.setting-document-save');actions.emptySelection=true;
          await evaluate('document.querySelector("[aria-label=调整目录宽度]").focus()');win.webContents.sendInputEvent({type:'keyDown',keyCode:'RIGHT'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'RIGHT'});await new Promise(r=>setTimeout(r,100));check(await evaluate('document.querySelector(".setting-directory").getBoundingClientRect().width===496'),'Resize failed');actions.resize=true;
        }
        await click('button[aria-label="设定库"]');await wait('!!document.querySelector(".is-setting-library .setting-workspace")');check(await evaluate('!document.querySelector(".opening-list-item") && !document.querySelector("[role=tree]").textContent.includes("开场白")'),'Openings leaked into settings tree');
        await textClick('.setting-library-tree-label', '合成设定');
        await wait('!!document.querySelector(".is-setting-library .setting-writing-board")');
        check(await evaluate(`(() => {
          const board = document.querySelector('.is-setting-library .setting-writing-board');
          const heading = getComputedStyle(document.querySelector('.is-setting-library .setting-document-title h2'));
          const styles = getComputedStyle(board);
          const bordered = styles.borderColor !== 'rgba(0, 0, 0, 0)' && parseFloat(styles.borderTopWidth) > 0 && styles.boxShadow === 'none';
          board.querySelector('.cm-content').focus();
          return bordered && styles.backgroundColor === '${surface}' && styles.boxShadow !== 'none'
            && heading.backgroundColor === 'rgba(0, 0, 0, 0)' && heading.borderTopWidth === '0px'
            && !document.querySelector('.is-setting-library .setting-document-title input');
        })()`), 'The setting body must be filled while the heading has no fill or frame');
        await click('button[aria-label="开场白"]');await wait('document.querySelectorAll(".opening-list-item").length===2');actions.reopen=true;
        actions.castLongName = await checkCastInspector();
        reports.push({desktop:true,width,height,theme,layout,actions});continue;
      }

    }
    win.setContentSize(1440, 900);
    await win.loadURL(`${pathToFileURL(htmlPath).href}?catalog`);
    for (const theme of ['light', 'dark']) for (const type of ['character', 'preset']) {
      const trigger = `[data-catalog-trigger="${type}"]`;
      await wait(`!!document.querySelector(${JSON.stringify(trigger)})`);
      await evaluate(`document.documentElement.dataset.theme = '${theme}'; document.body.toggleAttribute('data-ds-dark-theme', '${theme}' === 'dark'); document.querySelector(${JSON.stringify(trigger)}).click()`);
      await wait('!!document.querySelector(".catalog-card-dialog-close")');
      await evaluate('document.getAnimations().forEach(animation => animation.finish())');
      await win.webContents.capturePage();
      await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      await wait(`document.querySelector('.catalog-card-dialog-close').getBoundingClientRect().width >= 39 && [...document.querySelectorAll('.catalog-card-dialog img')].every(image => image.complete)`);
      const style = await evaluate(`(() => {
        const close = document.querySelector('.catalog-card-dialog-close');
        const css = getComputedStyle(close), background = css.backgroundColor;
        const opacity = Number(background.match(/\\/ ([\\d.]+)/)?.[1] ?? 1);
        return { radius: css.borderTopLeftRadius, width: css.width, height: css.height, opacity, label: close.getAttribute('aria-label'), focused: close === document.activeElement };
      })()`);
      if (style.radius !== '50%' || style.width !== style.height || style.opacity > .1 || style.label !== '关闭' || !style.focused) {
        throw new Error('Catalog detail close must be round, lightly tinted and keyboard-accessible: ' + JSON.stringify({ type, theme, style }));
      }
      writeFileSync(join(dirname(reportPath), `catalog-${type}-${theme}.png`), (await win.webContents.capturePage()).toPNG());
      await evaluate('document.querySelector(".catalog-card-dialog-close").click()');
      await wait('!document.querySelector(".catalog-card-dialog")');
    }
    writeFileSync(reportPath, JSON.stringify(reports)); app.exit(0);
  } catch (error) {
    console.error(error);
    console.error(await evaluate(`JSON.stringify({active:document.querySelector('[aria-current=page]')?.getAttribute('aria-label'),
      dialogs:[...document.querySelectorAll('[role=dialog]')].map(node=>node.textContent),
      sections:[...document.querySelectorAll('section')].map(node=>node.className),error:document.querySelector('[role=alert]')?.textContent})`));
    app.exit(1);
  }
});
