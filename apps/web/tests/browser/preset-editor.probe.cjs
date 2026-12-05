const { app, BrowserWindow } = require('electron');
const { writeFileSync } = require('node:fs');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const { checkDesktopSectionMotion } = require('../helpers/desktopSectionMotion.cjs');
app.disableHardwareAcceleration(); app.setPath('userData',resolve(require('node:path').dirname(process.argv[3]),'browser-profile'));app.commandLine.appendSwitch('force-device-scale-factor','1');
app.whenReady().then(async()=>{
  const options={show:false,width:1480,height:970,webPreferences:{sandbox:true,offscreen:true,backgroundThrottling:false}};
  const main=new BrowserWindow(options),windows=new Set([main]),report={layouts:[],actions:{},errors:[],expectedDiagnostics:[],screenshots:'Not captured per user instruction'};let popup;
  const observe=win=>{win.webContents.on('console-message',({level,message})=>{if(level!=='error')return;let action;try{if(message.startsWith('eleckoi-action '))action=JSON.parse(message.slice('eleckoi-action '.length));}catch{}if(action?.action==='preset.save'&&action.phase==='failure'&&action.message==='合成保存失败')report.expectedDiagnostics.push(message);else report.errors.push(message);});win.webContents.setWindowOpenHandler(()=>({action:'allow',overrideBrowserWindowOptions:options}));win.webContents.on('did-create-window',child=>{windows.add(child);popup=child;observe(child);});};observe(main);
  const run=(win,code)=>win.webContents.executeJavaScript(code),pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const check=(value,message)=>{if(!value)throw Error(message);};
  const settle=async win=>{await run(win,'document.fonts.ready');await pause(120);};
  const wait=async(win,code,message)=>{for(let i=0;i<50;i++){if(await run(win,code).catch(()=>false))return;await pause(80);}throw Error(message);};
  const click=async(win,selector)=>{await run(win,`document.querySelector(${JSON.stringify(selector)}).click()`);await settle(win);};
  const textClick=async(win,selector,label)=>{await run(win,`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(e=>e.textContent.trim()===${JSON.stringify(label)}).click()`);await settle(win);};
  const input=async(win,selector,value)=>{await run(win,`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),type=e.tagName==='TEXTAREA'?HTMLTextAreaElement:HTMLInputElement;Object.getOwnPropertyDescriptor(type.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);await settle(win);};
  const load=async(win,query,width=1480,height=970)=>{win.setContentSize(width,height);await win.loadURL(pathToFileURL(process.argv[2]).href+query);await settle(win);};
  const category=async(win,label)=>textClick(win,'.character-editor-navigation button',label);
  const checkWorkspace = async (win, label, hasSelection) => {
    const layout = await run(win, `(() => {
      const workspace = document.querySelector('.setting-workspace');
      const header = workspace.querySelector(':scope > .character-studio-toolbar');
      const directory = workspace.querySelector('.setting-directory');
      const documentPane = workspace.querySelector('.setting-document');
      const scrollArea = directory.querySelector('.preset-prompt-tree, .preset-tools-list, .rs-directory-content');
      const rect = element => element.getBoundingClientRect().toJSON();
      const color = element => getComputedStyle(element).backgroundColor;
      const selection = directory.querySelector('.editor-directory-select');
      const caption = document.querySelector('.editor-window-caption h1');
      const scope = header.querySelector('.editor-scope-tabs-bar');
      const field = directory.querySelector('.setting-directory-search input').parentElement;
      const reference = document.createElement('div');
      reference.style.backgroundColor = 'var(--dsw-alias-bg-module-platform)';
      reference.style.borderBottom = '0.5px solid var(--dsw-alias-border-l3)';
      document.body.append(reference);
      const expectedFill = document.documentElement.dataset.theme === 'dark' ? 'rgb(37, 38, 41)' : color(reference);
      const expectedDivider = getComputedStyle(reference).borderBottom;
      reference.remove();
      return { workspace: rect(workspace), header: rect(header), directory: rect(directory), document: rect(documentPane),
        title: caption?.textContent, duplicateTitle: Boolean(header.querySelector('h1')),
        titleCenter: (rect(caption).left + rect(caption).right) / 2, width: innerWidth, save: rect(header.querySelector('.setting-library-save-button')),
        scope: scope && rect(scope), actions: rect(header.querySelector('.editor-directory-actions')),
        saveCount: workspace.querySelectorAll('.setting-library-save-button').length,
        directoryRadius: getComputedStyle(directory).borderRadius, documentRadius: getComputedStyle(documentPane).borderRadius,
        unifiedSurface: color(workspace) === color(directory) && color(directory) === color(documentPane),
        filledInputs: [...documentPane.querySelectorAll('.rs-writing, .setting-writing-board')].every(node => color(node) === expectedFill),
        searchOutlined: color(field) === 'rgba(0, 0, 0, 0)' && getComputedStyle(field).borderTopWidth === '1px',
        scrollGap: rect(directory).right - rect(scrollArea).right,
        dividersMatch: getComputedStyle(header).borderBottom === expectedDivider
          && getComputedStyle(workspace.querySelector('.setting-pane-resizer')).borderInlineStart === expectedDivider,
        search: rect(directory.querySelector('.setting-directory-search input')), multiSelect: selection && {
          bounds: rect(selection), label: selection.getAttribute('aria-label'), text: selection.textContent.trim(), enabled: !selection.disabled,
        }, overflow: document.documentElement.scrollWidth > innerWidth };
    })()`);
    const near = (actual, expected) => Math.abs(actual - expected) < 1;
    const expectedWidth = Math.max(260, Math.min(480, layout.workspace.width - 388));
    check(!layout.overflow && layout.title === label && !layout.duplicateTitle && near(layout.titleCenter, layout.width / 2) && layout.unifiedSurface && layout.filledInputs && layout.searchOutlined && layout.saveCount === 1
      && near(layout.scrollGap, 4) && layout.dividersMatch
      && layout.directoryRadius === '0px' && layout.documentRadius === '0px'
      && near(layout.header.width, layout.workspace.width) && near(layout.header.bottom, layout.directory.top)
      && near(layout.directory.top, layout.document.top) && near(layout.document.left - layout.directory.right, 1)
      && near(layout.directory.width, expectedWidth) && near(layout.document.bottom, layout.workspace.bottom)
      && near(layout.actions.left, layout.scope ? layout.scope.right + 14 : layout.header.left + 28)
      && layout.save.right <= layout.header.right - 27 && layout.search.top >= layout.header.bottom,
    'Unified workspace geometry: ' + JSON.stringify(layout));
    const select = layout.multiSelect;
    check(hasSelection ? select?.enabled && select.label === '多选' && !select.text && select.bounds.left >= layout.search.right : !select,
      'Directory selection placement: ' + JSON.stringify(layout));
    return layout;
  };
  try{
    const profileUrl = '?view=preset-editor&preset=synthetic-preset&section=profile&reset=1&slots=1';
    const profileFit = () => run(main, `(() => {
      const scroll = document.querySelector('.preset-basic-scroll');
      const bounds = scroll.getBoundingClientRect();
      const cards = [...scroll.querySelectorAll('.preset-basic-card, .preset-basic-introduction .preset-content-section')];
      const slot = scroll.querySelector('[data-slot="eleckoi.preset.editor.introduction"]');
      const writing = scroll.querySelector('.preset-usage-section .preset-composer-writing');
      return {
        width: innerWidth, height: innerHeight, clientHeight: scroll.clientHeight, scrollHeight: scroll.scrollHeight,
        cards: cards.map(card => ({ top: card.getBoundingClientRect().top, bottom: card.getBoundingClientRect().bottom })),
        allVisible: cards.length === 3 && cards.every(card => {
          const rect = card.getBoundingClientRect();
          return rect.top >= bounds.top && rect.bottom <= bounds.bottom;
        }),
        editing: Boolean(writing), writingHeight: writing?.getBoundingClientRect().height,
        slotDisplay: slot && getComputedStyle(slot).display,
        bottomGap: bounds.bottom - cards.at(-1).getBoundingClientRect().bottom,
        bottomPadding: parseFloat(getComputedStyle(scroll).paddingBottom),
        overflow: scroll.scrollWidth > scroll.clientWidth,
      };
    })()`);
    report.profileFit = [];
    for (const [width, height, theme, empty] of [[1480, 970, 'dark', true], [1480, 970, 'light', false], [1334, 778, 'light', true]]) {
      await load(main, `${profileUrl}&theme=${theme}${empty ? '&emptyProfile=1' : ''}`, width, height);
      await wait(main, 'Boolean(document.querySelector(".preset-basic-introduction .preset-updates"))', 'Basic profile sections');
      const fit = await profileFit();
      report.profileFit.push(fit);
      check(fit.slotDisplay === 'contents' && fit.allVisible && !fit.overflow && fit.scrollHeight === fit.clientHeight && fit.editing === empty,
        'Basic profile does not fit without scrolling: ' + JSON.stringify(fit));
      if (empty) check(Math.abs(fit.bottomGap - fit.bottomPadding) < 1,
        'The usage editor leaves unused space below update history: ' + JSON.stringify(fit));
      if (empty && height === 970) {
        main.setContentSize(width, height - 48);
        await settle(main);
        const resized = await profileFit();
        report.resizedProfileFit = resized;
        check(resized.allVisible && resized.scrollHeight === resized.clientHeight
          && Math.abs(resized.bottomGap - resized.bottomPadding) < 1 && Math.abs(fit.writingHeight - resized.writingHeight - 48) < 1,
        'The usage editor does not resize with the window: ' + JSON.stringify(resized));
      }
    }
    await load(main, `${profileUrl}&emptyProfile=1`, 900, 650);
    const small = await profileFit();
    check(small.scrollHeight > small.clientHeight && await run(main, `(() => {
      const scroll = document.querySelector('.preset-basic-scroll');
      scroll.scrollTop = scroll.scrollHeight;
      return scroll.scrollTop > 0 && scroll.querySelector('.preset-updates').getBoundingClientRect().bottom <= scroll.getBoundingClientRect().bottom;
    })()`), 'Short editor cannot scroll to the update history: ' + JSON.stringify(small));
    report.actions.profileFitsDefaultWindow = true;
    await load(main,'?reset=1&blockDetail=1');await wait(main,"!!document.querySelector('.preset-summary')",'Main summary');
    check(await run(main,'window.presetReadCalls===0'),'Overview unnecessarily loaded full editor content');report.actions.summaryWithoutDetail=true;
    const buttons=await run(main,"Array.from(document.querySelectorAll('.preset-summary-actions button')).map(e=>{const r=e.getBoundingClientRect();return {text:e.textContent,width:r.width,height:r.height,radius:getComputedStyle(e).borderRadius}})");
    check(buttons.length===2&&buttons[1].text==='使用此预设'&&buttons[0].width===buttons[1].width&&buttons[0].height===buttons[1].height&&buttons[0].radius===buttons[1].radius,'Summary buttons differ: '+JSON.stringify(buttons));report.actions.summaryButtons=true;
    await click(main,'.preset-summary-use');
    report.outlines=[];
    for(const theme of ['light','dark']){
      await run(main,`document.documentElement.dataset.theme=${JSON.stringify(theme)};document.body.toggleAttribute('data-ds-dark-theme',${theme==='dark'})`);
      const active=await run(main,`Array.from(document.querySelectorAll('.preset-summary-edit,.preset-summary-active')).map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {width:r.width,height:r.height,border:s.borderTopWidth,color:s.borderTopColor,shadow:s.boxShadow,radius:s.borderRadius}})`);
      check(active.length===2&&active[0].width===active[1].width&&active[0].height===active[1].height&&active[0].border===active[1].border&&active[0].color==='rgba(0, 0, 0, 0)'&&active[0].color===active[1].color&&active[0].shadow!== 'none'&&active[0].shadow===active[1].shadow&&active[0].radius===active[1].radius,'Active preset outline differs: '+JSON.stringify(active));
      report.outlines.push({theme,controls:active});
    }
    await run(main,"document.documentElement.dataset.theme='light';document.body.removeAttribute('data-ds-dark-theme')");report.actions.activePresetOutline=true;
    await click(main,'.preset-summary-edit');for(let i=0;i<30&&!popup;i++)await pause(100);check(popup,'Separate editor missing');const editor=popup;
    await load(editor,'?view=preset-editor&preset=synthetic-preset&section=profile');
    await wait(editor,"!!document.querySelector('.preset-basic-document .preset-usage-section')",'Editor basics');
    await checkDesktopSectionMotion(editor.webContents, '预设提示词', '基础资料');
    const avatarGeometry=async()=>run(editor,`(()=>{const r=e=>e.getBoundingClientRect().toJSON(),b=document.querySelector('.preset-profile-editor-avatar > button'),image=b.querySelector('img'),overlay=b.querySelector(':scope > span'),form=document.querySelector('.preset-profile-editor-layout form');return{viewport:innerWidth,ancestors:Array.from((function*(e){while(e){yield e;e=e.parentElement;}})(form)).map(e=>({tag:e.tagName,cls:e.className,width:r(e).width,display:getComputedStyle(e).display,columns:getComputedStyle(e).gridTemplateColumns})),button:r(b),image:r(image),overlay:r(overlay),form:r(form),padding:getComputedStyle(b).padding,radius:getComputedStyle(b).borderRadius,imageRadius:getComputedStyle(image).borderRadius}})()`);
    const checkAvatar=async()=>{const a=await avatarGeometry();check(a.padding==='0px'&&a.button.width===88&&a.button.height===88&&a.radius===a.imageRadius&&['left','top','width','height'].every(k=>Math.abs(a.button[k]-a.image[k])<0.6&&Math.abs(a.button[k]-a.overlay[k])<0.6),'Avatar/image/overlay mismatch: '+JSON.stringify(a));if(a.button.left>a.form.left)check(Math.abs(a.button.left-a.form.right-24)<0.6,'Avatar drifted to far edge');return a;};
    await wait(editor,"document.querySelector('.preset-profile-editor-avatar img').complete",'Avatar image');report.avatar=await checkAvatar();
    await run(editor,"(()=>{const s=document.createElement('style');s.id='old-avatar-spacing';s.textContent='.preset-basic-card .preset-profile-editor-layout{justify-content:space-between}.preset-profile-editor-avatar > button{padding:2px 6px}';document.head.append(s)})()");
    const before=await avatarGeometry();report.avatarBefore=before;check(before.button.left-before.form.right>100&&Math.abs(before.image.left-before.overlay.left)>1,'Original avatar defect did not reproduce: '+JSON.stringify(before));report.actions.avatarDefectReproduced=true;
    await run(editor,"document.getElementById('old-avatar-spacing').remove()");await checkAvatar();report.actions.avatarAligned=true;
    check(await run(editor,"!!document.querySelector('.preset-basic-document .preset-updates')&&[...document.querySelectorAll('.character-editor-navigation button')].slice(-2).map(button=>button.textContent.trim()).join('/')==='正则/脚本'"),'Merged basics and script navigation');
    await input(editor,'.preset-profile-editor-layout input','合成独立窗口保存');await click(editor,'.preset-profile-editor-actions button[type=submit]');
    await wait(main,"document.querySelector('.preset-summary h1').textContent==='合成独立窗口保存'",'Existing service subscription did not refresh main');report.actions.profileSync=true;
    await category(editor,'工具');await click(editor,'.preset-tool-summary');
    await textClick(editor,'.web-search-key-actions button','前往官方插件配置');check(await run(editor,"window.pluginSettingsOpened&&!!document.querySelector('.preset-tool-config-inline .web-search-mode')"),'Plugin navigation replaced tool details');report.actions.navigationKeepsEditor=true;
    check(await run(editor,"!!document.querySelector('.setting-document .web-search-mode')&&!document.querySelector('.preset-tool-config-dialog')&&!!document.querySelector('.character-studio-toolbar .setting-library-save-button')&&!document.querySelector('.setting-document .setting-library-save-button')"),'Tools must use right detail and header save');
    await run(editor,"Array.from(document.querySelectorAll('.web-search-mode button')).find(e=>e.textContent.includes('Tavily')).click()");await settle(editor);check(await run(editor,"!!document.querySelector('[aria-label=\"Tavily API Key\"]')"),'Native web config missing');report.actions.inlineWebConfig=true;
    await click(editor,'.setting-document [role=switch]');await run(editor,'window.saveFails=true');await click(editor,'.character-studio-toolbar .setting-library-save-button');check(await run(editor,"!document.querySelector('.setting-library-save-button').disabled"),'Failed tool save discarded draft');await run(editor,'window.saveFails=false');await click(editor,'.setting-library-save-button');report.actions.toolSaveRetry=true;
    for(const [width,height,theme]of [[1480,970,'light'],[900,650,'light'],[1480,970,'dark']]){
      await load(editor,`?view=preset-editor&preset=synthetic-preset&section=prompts&theme=${theme}`,width,height);await wait(editor,"!!document.querySelector('.cm-editor')",'Prompt body');
      const layout = { width, height, theme, prompts: await checkWorkspace(editor, '预设提示词', true) };
      check(await run(editor, "getComputedStyle(document.querySelector('.cm-content')).fontSize === '14px'"), 'Prompt font size');
      report.layouts.push(layout);
      await textClick(editor,'.setting-view-switch button','设置');
      if (await run(editor, 'document.querySelector(".setting-rule-heading [role=switch]")?.getAttribute("aria-checked")==="false"')) await click(editor,'.setting-rule-heading [role=switch]');
      await textClick(editor,'.setting-usage-fields button','常驻触发');await textClick(editor,'.setting-usage-fields button','指定插入位置');
      const placement=await run(editor,`(()=>{const q=s=>document.querySelector(s),b=q('.setting-library-position-manage'),label=q('.setting-library-placement-heading strong'),rail=q('.setting-library-placement-rail'),r=e=>e.getBoundingClientRect().toJSON();return{button:r(b),label:r(label),rail:r(rail),scrollHeight:b.scrollHeight,clientHeight:b.clientHeight,icon:r(b.querySelector('svg')),overflow:q('.setting-settings-board').scrollWidth>q('.setting-settings-board').clientWidth}})()`);
      check(placement.label.height<=24&&placement.button.width>=90&&placement.scrollHeight<=placement.clientHeight&&placement.icon.width>=13&&!placement.overflow,'Position management button collapsed: '+JSON.stringify(placement));layout.placement=placement;
      await click(editor,'.setting-library-position-manage');check(await run(editor,"!!document.querySelector('.setting-position-manager')"),'Position manager did not open');await click(editor,'.setting-position-back');await click(editor,'.setting-library-save-button');
      await click(editor, '.editor-directory-select');
      check(await run(editor, "document.querySelector('.editor-directory-select').getAttribute('aria-pressed') === 'true'"), 'Prompt multiselect did not open');
      await category(editor,'工具');layout.tools = await checkWorkspace(editor, '工具', false);await click(editor,'.preset-tool-summary');check(await run(editor,"document.querySelector('.setting-document').scrollWidth<=document.querySelector('.setting-document').clientWidth"),'Tool details overflow');
      const rows=await run(editor,`Array.from(document.querySelectorAll('.setting-directory .preset-tool-row')).map(e=>{const s=getComputedStyle(e),i=getComputedStyle(e.querySelector('.preset-tool-icon')),r=e.getBoundingClientRect(),toggle=e.querySelector('[role=switch]').getBoundingClientRect();return{border:s.borderTopWidth,borderColor:s.borderTopColor,iconBackground:i.backgroundColor,iconWidth:i.width,iconHeight:i.height,contained:toggle.right<r.right&&toggle.left>r.left,overflow:e.scrollWidth>e.clientWidth}})`);
      check(rows.length===2&&rows.every(r=>r.border==='1px'&&r.borderColor!=='rgba(0, 0, 0, 0)'&&r.iconBackground==='rgba(0, 0, 0, 0)'&&r.iconWidth==='20px'&&r.iconHeight==='20px'&&r.contained&&!r.overflow),'Tool row geometry: '+JSON.stringify(rows));layout.toolRows=rows;
      await category(editor,'基础资料');await wait(editor,"document.querySelector('.preset-profile-editor-avatar img').complete",'Avatar image');layout.avatar=await checkAvatar();
      layout.basics=await run(editor,`(()=>{const q=s=>document.querySelector(s),r=e=>e.getBoundingClientRect().toJSON(),scroll=q('.preset-basic-scroll'),intro=q('.preset-basic-introduction'),css=getComputedStyle(scroll),bar=getComputedStyle(scroll,'::-webkit-scrollbar'),thumb=getComputedStyle(scroll,'::-webkit-scrollbar-thumb'),ref=document.createElement('div');ref.style.color='var(--dsh-scrollbar-thumb)';scroll.append(ref);const officialThumb=getComputedStyle(ref).color;ref.remove();return{scroll:r(scroll),document:r(q('.preset-basic-document')),cards:[...document.querySelectorAll('.preset-basic-card,.preset-basic-introduction .preset-content-section')].map(r),nestedGutter:getComputedStyle(intro).scrollbarGutter,nestedOverflow:getComputedStyle(intro).overflow,barWidth:bar.width,officialWidth:css.getPropertyValue('--dsh-scrollbar-width').trim(),thumb:thumb.backgroundColor,officialThumb,overflow:scroll.scrollWidth>scroll.clientWidth,scrollable:scroll.scrollHeight>scroll.clientHeight}})()`);
      const basics=layout.basics;
      check(basics.cards.length===3&&basics.cards.every(card=>Math.abs(card.left-basics.cards[0].left)<.5&&Math.abs(card.right-basics.cards[0].right)<.5)&&basics.nestedGutter==='auto'&&basics.nestedOverflow==='visible'&&!basics.overflow,'Basic information cards misaligned: '+JSON.stringify(basics));
      check(Math.abs(basics.document.right-basics.scroll.right-2)<.5&&basics.barWidth===basics.officialWidth&&basics.thumb===basics.officialThumb,'Basic information scrollbar: '+JSON.stringify(basics));
      for (const [section, label] of [['regex', '正则'], ['scripts', '脚本']]) {
        await category(editor, label);
        await wait(editor, "document.querySelector('.setting-version-button') !== null", label + '版本');
        layout[section] = await checkWorkspace(editor, label, true);
      }
    }
    check(report.layouts.some(layout=>layout.basics.scrollable),'Basic information must scroll in the short window');
    await load(editor,'?view=preset-editor&preset=synthetic-preset&section=prompts&long=1&reset=1');await wait(editor,"!!document.querySelector('.cm-editor')",'Long text');
    check(await run(editor,"document.querySelectorAll('.cm-line').length<100&&window.editorView().state.doc.lines===100001"),'Long text was not virtualized');
    await run(editor,"(()=>{const v=window.editorView();v.dispatch({changes:{from:v.state.doc.length,insert:'末尾合成标记'}})})()");await settle(editor);
    await click(editor,'.setting-immersive-host button');check(await run(editor,"document.querySelectorAll('.cm-editor').length===1"),'Duplicate immersive document');await click(editor,'.immersive-markdown-exit');await click(editor,'.setting-library-save-button');
    check(await run(editor,"window.savedPreset().entries[0].content.endsWith('末尾合成标记')"),'Long save truncated');report.actions.longText=true;
    report.toolMenus=[];
    for(const [width,height,mobile]of [[1480,970,false],[720,650,false],[390,844,true]])for(const theme of ['light','dark']){
      await load(editor,`?view=tool-menu&theme=${theme}${mobile?'&mobile=1':''}`,width,height);await wait(editor,"document.querySelectorAll('.agent-tool-row').length===2",'Conversation tools');
      const menu=await run(editor,`(()=>{const q=s=>document.querySelector(s),root=q('.agent-tools-modal,.mobile-agent-tools'),r=root.getBoundingClientRect();return{width:innerWidth,mobile:${mobile},theme:${JSON.stringify(theme)},contained:r.left>=0&&r.right<=innerWidth,rows:[...root.querySelectorAll('.agent-tool-row')].map(e=>{const style=getComputedStyle(e),icon=getComputedStyle(e.querySelector('.agent-tool-icon')),name=getComputedStyle(e.querySelector('strong')),rect=e.getBoundingClientRect(),toggle=e.querySelector('[role=switch]').getBoundingClientRect();return{border:style.borderTopWidth,radius:style.borderRadius,iconBackground:icon.backgroundColor,fontWeight:name.fontWeight,toggleContained:toggle.left>=rect.left&&toggle.right<=rect.right,overflow:e.scrollWidth>e.clientWidth}})}})()`);
      check(menu.contained&&menu.rows.every(r=>r.border==='1px'&&r.iconBackground==='rgba(0, 0, 0, 0)'&&r.fontWeight==='400'&&r.toggleContained&&!r.overflow),'Conversation tool rows differ from workspace: '+JSON.stringify(menu));report.toolMenus.push(menu);
      await click(editor,'.agent-tool-switch');check(await run(editor,"window.savedPreset().toolGroups[0].enabled===false"),'Menu toggle did not save');await run(editor,'window.saveFails=true');await click(editor,'.agent-tool-switch');check(await run(editor,"document.querySelector('.agent-tool-switch').getAttribute('aria-checked')==='false'&&window.toolMenuNotice?.type==='error'"),'Menu failure lost state');await run(editor,'window.saveFails=false');await click(editor,'.agent-tool-switch');
      await click(editor,'.agent-tool-open');check(await run(editor,"!!document.querySelector('.agent-tool-detail .web-search-mode')"),'Original tool detail missing');
      if(mobile){await click(editor,'.mobile-overlay-header [aria-label="返回"]');await click(editor,'.agent-tools-manage');}
      else{await textClick(editor,'.agent-tools-modal button','返回工具列表');await textClick(editor,'.agent-tools-modal button','管理预设工具');}
      check(await run(editor,'window.toolMenuClosed&&window.toolMenuManaged'),'Menu management navigation missing');
    }
    report.actions.conversationTools=true;
    check(report.errors.length===0,'Browser errors: '+report.errors.join('\n'));report.passed=true;
  }catch(error){report.passed=false;report.failure=error.stack;}
  writeFileSync(process.argv[3],JSON.stringify(report,null,2));console.log(JSON.stringify(report));windows.forEach(win=>{if(!win.isDestroyed())win.destroy();});app.exit(report.passed?0:1);
});
