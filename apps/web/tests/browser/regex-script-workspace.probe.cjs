const { app, BrowserWindow } = require('electron');
const { pathToFileURL } = require('node:url');
const { dirname, join } = require('node:path');
const { mkdirSync, writeFileSync } = require('node:fs');
const file = process.argv[2], reportPath = process.argv[3], output = dirname(reportPath);
const regexEditEdgesAlign = `(() => {
  const [options, ...boards] = [...document.querySelectorAll('.rs-regex-edit > :is(.rs-regex-options, .rs-writing)')]
    .map(element => element.getBoundingClientRect());
  return boards.length === 2 && boards.every(board =>
    Math.abs(board.left - options.left) < 1 && Math.abs(board.right - options.right) < 1);
})()`;
app.setPath('userData', join(output, 'browser-profile')); app.disableHardwareAcceleration(); app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1480, height: 970, webPreferences: { sandbox: true, backgroundThrottling: false, offscreen: true } });
  const errors = [], layouts = [], actions = {}, performance = [];
  win.webContents.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message); });
  const evaluate = code => { writeFileSync(join(output, 'progress.json'), JSON.stringify({code:code.slice(0,400),time:new Date().toISOString()})); return win.webContents.executeJavaScript(code); }, check = (value, message) => { if (!value) throw Error(message); };
  const settle = async () => { await new Promise(resolve => setTimeout(resolve, 150)); };
  const wait = async selector => { for (let i = 0; i < 80; i++) { if (await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)) return; await settle(); } throw Error('Missing ' + selector); };
  const click = async selector => { await wait(selector); await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await settle(); };
  const textClick = async (selector, label) => { check(await evaluate(`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.trim()===${JSON.stringify(label)});el?.click();return !!el})()`), 'Missing ' + label); await settle(); };
  const edit = async (label, value) => { await evaluate(`(() => {
    const v = window.editorViewFor(${JSON.stringify(label)});
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: ${JSON.stringify(value)} } });
  })()`); await settle(); };
  const value = label => evaluate(`window.editorViewFor(${JSON.stringify(label)}).state.doc.toString()`);
  const select = (kind, label) => textClick(kind === 'regex' ? '.regex-rule-main .rs-row-name' : '.script-list-name .rs-row-name', label);
  const snap = async name => { await evaluate('document.getAnimations().forEach(a=>a.finish())'); await settle(); await win.webContents.capturePage(); writeFileSync(join(output, name + '.png'), (await win.webContents.capturePage()).toPNG()); };
  async function load(kind, width = 1480, theme = 'light', long = false) {
    if (win.webContents.getURL().startsWith('file:') && await evaluate('!!document.querySelector(".setting-document-save:not(:disabled)")')) await click('.setting-document-save');
    win.setContentSize(width, 970); await win.loadURL(pathToFileURL(file).href + `?kind=${kind}&theme=${theme}${long ? '&long=1' : ''}`); await wait('.character-editor-navigation');
    await textClick('.character-editor-navigation button', kind === 'regex' ? '正则' : '脚本'); await wait('.rs-row'); await wait('.setting-version-button');
    await select(kind, kind === 'regex' ? '对白排版' : '书店日常'); await wait('.cm-editor'); await settle();
  }
  try {
    for (const kind of ['regex', 'scripts']) for (const [width, theme] of [[1480, 'light'], [900, 'light'], [1480, 'dark']]) {
      await load(kind, width, theme);
      check(await evaluate(`(() => {
        const heading = document.querySelector('.setting-document-title');
        return heading.querySelector('h2')?.textContent && !heading.querySelector('input');
      })()`), `${kind} must show a plain title and keep the name field in the form`);
      check(await evaluate(`(() => {
        const conversationRule = document.createElement('div');
        conversationRule.style.borderBottom = '0.5px solid var(--dsw-alias-border-l3)';
        document.body.append(conversationRule);
        const expected = getComputedStyle(conversationRule).borderBottom;
        conversationRule.remove();
        const header = getComputedStyle(document.querySelector('.character-studio-toolbar'));
        const separator = getComputedStyle(document.querySelector('.setting-pane-resizer'));
        return header.borderBottom === expected && separator.borderInlineStart === expected;
      })()`), `${kind} horizontal and vertical dividers must match the conversation header`);
      check(await evaluate(`(() => {
        const fields = [...document.querySelectorAll('.setting-document .rs-writing')];
        const search = getComputedStyle(document.querySelector('.setting-directory-search .editor-search-input'));
        const version = getComputedStyle(document.querySelector('.setting-version-button'));
        const gear = getComputedStyle(document.querySelector('.setting-document-heading .setting-folder-more'));
        const fill = '${theme}' === 'dark' ? 'rgb(37, 38, 41)' : getComputedStyle(document.querySelector('.rs-view-tabs, .rs-script-tabs')).backgroundColor;
        const row = getComputedStyle(document.querySelector('.rs-row:has(.rs-card-meta)'));
        return fields.length > 0 && fields.every(field => getComputedStyle(field).backgroundColor === fill)
          && row.borderTopWidth === '1px' && row.borderTopColor === getComputedStyle(fields[0]).borderTopColor
          && search.backgroundColor === 'rgba(0, 0, 0, 0)' && search.borderTopWidth === '1px'
          && gear.backgroundColor === 'rgba(0, 0, 0, 0)' && gear.borderTopWidth === '1px'
          && version.backgroundColor === 'rgba(0, 0, 0, 0)' && version.borderTopWidth === '1px'
          && version.borderTopColor === row.borderTopColor && version.boxShadow === 'none';
      })()`), `${kind} editors and cards must share a clear border, with outline-only search and version controls`);
      const scroll = await evaluate(`(() => {
        const list = document.querySelector('.setting-directory .rs-directory-content');
        const directory = list.closest('.setting-directory');
        list.style.flex = '0 0 96px';
        list.scrollTop = list.scrollHeight;
        const result = { gap: directory.getBoundingClientRect().right - list.getBoundingClientRect().right,
          gutter: list.offsetWidth - list.clientWidth, widest: list.scrollWidth, width: list.clientWidth,
          scrollTop: list.scrollTop, maxScroll: list.scrollHeight - list.clientHeight };
        list.scrollTop = 0;
        list.style.removeProperty('flex');
        return result;
      })()`);
      check(Math.abs(scroll.gap - 4) < 1 && scroll.gutter === 5 && scroll.widest === scroll.width
        && scroll.scrollTop > 0 && Math.abs(scroll.scrollTop - scroll.maxScroll) < 1,
      `${kind} directory must scroll to the end with its track beside the divider: ${JSON.stringify(scroll)}`);
      const layout = await evaluate(`(()=>{const r=s=>document.querySelector(s).getBoundingClientRect().toJSON();return {kind:${JSON.stringify(kind)},width:innerWidth,theme:${JSON.stringify(theme)},directory:r('.setting-directory'),editor:r('.setting-document'),header:r('.character-studio-toolbar'),scope:r('.editor-scope-tabs-bar'),save:r('.setting-document-save'),create:r('.setting-toolbar-create'),importVersion:r('.setting-toolbar-import'),manageVersion:r('.setting-toolbar-version-manage'),search:r('.setting-search-input'),select:r('.editor-directory-select'),font:getComputedStyle(document.querySelector('.cm-content')).fontSize,overflow:document.documentElement.scrollWidth>innerWidth,editors:document.querySelectorAll('.cm-editor').length}})()`);
      check(!layout.overflow && layout.header.top === 40 && layout.directory.top === layout.header.bottom && layout.editor.top === layout.header.bottom && layout.directory.width === Math.min(480, Math.max(260, layout.header.width - 388)) && layout.editor.left - layout.directory.right === 1 && layout.directory.bottom === layout.editor.bottom && layout.font === '14px', 'Layout ' + JSON.stringify(layout));
      check(Math.abs(layout.create.left - layout.scope.right - 14) < 1
        && layout.create.right < layout.importVersion.left && layout.importVersion.right < layout.manageVersion.left
        && layout.manageVersion.right < layout.save.left && layout.save.right <= layout.header.right && layout.search.right < layout.select.left
        && await evaluate('document.querySelectorAll(".setting-document-save").length===1 && !document.querySelector(".setting-document .setting-document-save")'), 'Toolbar order and unified save position');
      check(await evaluate(`(() => {
        const header = document.querySelector('.character-studio-toolbar');
        return Boolean(header.querySelector('.editor-scope-tabs [aria-selected="true"]')
          && header.querySelector('.setting-toolbar-group') && document.querySelector('.rs-row.is-selected .rs-card-meta')?.textContent);
      })()`), 'Scope and actions must share the header and selected cards must show their details');
      layouts.push(layout); await snap(`${kind}-${theme}-${width}`);
      await click('.setting-toolbar-version-manage');
      const fields = await evaluate(`(() => {
        const modal = document.querySelector('.editor-management-modal');
        return ['归属', '当前版本'].map(label => modal.querySelector('button[aria-label="' + label + '"]').getBoundingClientRect().toJSON());
      })()`);
      check(fields[0].height > 0 && fields[0].height === fields[1].height && fields[0].top === fields[1].top,
        'Version management controls must align: ' + JSON.stringify(fields));
      await click('.editor-management-modal [aria-label=关闭]');
      if (kind === 'regex') {
        check(await evaluate('document.querySelectorAll(".rs-view-tabs [role=tab]").length===2 && !!document.querySelector(".rs-regex-options [role=switch]") && document.querySelectorAll(".cm-editor").length===2'), 'Regex options must share Edit with both text editors');
        check(await evaluate(regexEditEdgesAlign), 'Basic information and both regex editors must align at both edges');
        check(await evaluate(`getComputedStyle(document.querySelector('.rs-regex-options')).borderTopColor
          === getComputedStyle(document.querySelector('.rs-regex-edit > .rs-writing')).borderTopColor`), 'Basic information must match the writing board border');
        const replacement = await value('替换内容');
        const longMarkup = '<figure><img alt="合成图片" style="' + 'margin:0;padding:0;'.repeat(58) + '"></figure>';
        await edit('替换内容', longMarkup);
        await evaluate(`document.documentElement.setAttribute('data-windows-titlebar', '')`);
        await click('[aria-label="替换内容输入区"] .setting-immersive-host button');
        const immersion = await evaluate(`(() => {
          const dialog = document.querySelector('.immersive-markdown-editor');
          const header = dialog.querySelector('header');
          const title = header.querySelector('strong').getBoundingClientRect();
          const exit = header.querySelector('.immersive-markdown-exit');
          const wrap = header.querySelector('.immersive-markdown-wrap');
          const editor = window.editorViewFor('替换内容');
          const exitStyle = getComputedStyle(exit);
          return { caption: getComputedStyle(document.documentElement).getPropertyValue('--eleckoi-native-caption-fill').trim(),
            centered: Math.abs((title.left + title.right) / 2 - innerWidth / 2) < 1,
            exit: exit.getBoundingClientRect().right < title.left,
            region: exitStyle.getPropertyValue('app-region') || exitStyle.getPropertyValue('-webkit-app-region'),
            wraps: wrap.getAttribute('aria-pressed') === 'true' && editor.contentDOM.classList.contains('cm-lineWrapping'),
            lines: editor.state.doc.lines, contentLeft: editor.contentDOM.getBoundingClientRect().left,
            overflow: editor.scrollDOM.scrollWidth - editor.scrollDOM.clientWidth };
        })()`);
        check(immersion.caption === 'transparent' && immersion.centered && immersion.exit && immersion.region === 'no-drag'
          && immersion.wraps && immersion.lines === 1 && immersion.contentLeft < 34 && immersion.overflow <= 1,
        'Immersion must center the caption, reserve native controls and soft-wrap replacement code: ' + JSON.stringify(immersion));
        if (width === 1480) await snap(`regex-immersive-${theme}-${width}`);
        await click('.immersive-markdown-wrap');
        check(await evaluate(`getComputedStyle(window.editorViewFor('替换内容').contentDOM).whiteSpace === 'pre'`), 'Wrap toggle must restore horizontal code scrolling');
        await click('.immersive-markdown-exit');
        check(await value('替换内容') === longMarkup, 'Wrapping and exiting must preserve the exact replacement');
        await edit('替换内容', replacement);
        await evaluate(`document.documentElement.removeAttribute('data-windows-titlebar')`);
        check(await evaluate('(()=>{const boards=[...document.querySelectorAll(".rs-regex-edit>.rs-writing")].map(e=>e.getBoundingClientRect()), options=document.querySelector(".rs-regex-options").getBoundingClientRect(), panel=document.querySelector(".setting-document").getBoundingClientRect();return Math.abs(boards[0].height-boards[1].height)<1 && boards[0].height>150 && panel.bottom-boards[1].bottom<30 && options.bottom<boards[0].top && !!document.querySelector("input[aria-label=规则名称设置]")})()'), 'Regex inputs must share remaining height and retain Basic information');
        actions.regexMergedEdit = true;
        if (width === 900) {
          win.setContentSize(900, 650); await settle();
          check(await evaluate(regexEditEdgesAlign), 'Regex editors must stay aligned when the edit view scrolls');
          check(await evaluate('(()=>{const e=document.querySelector(".rs-regex-edit");e.scrollTop=e.scrollHeight;return e.scrollHeight>e.clientHeight && [...document.querySelectorAll(".rs-regex-edit>.rs-writing")].at(-1).getBoundingClientRect().bottom<=e.getBoundingClientRect().bottom+1})()'), 'Short windows must scroll to all regex configuration');
          await snap('regex-short-light-900'); win.setContentSize(900, 970); await settle();
        }
        await textClick('[role=tab]', '测试'); await snap(`${kind}-test-${theme}-${width}`);
        check(await evaluate('!document.querySelector(".rs-regex-options") && document.querySelectorAll(".cm-editor").length===2'), 'Test should only mount its own inputs');
      } else {
        await textClick('[role=tab]', '设置'); await snap(`${kind}-settings-${theme}-${width}`);
        check(await evaluate('document.querySelectorAll(".rs-script-tabs [role=tab]").length===3 && !!document.querySelector(".rs-buttons [role=switch]") && document.querySelectorAll(".cm-editor").length===1'), 'Buttons must share Settings with JSON; source must unmount');
        actions.scriptMergedButtons = true;
      }
      if (width !== 1480 || theme !== 'light') continue;
      await load(kind); const noun = kind === 'regex' ? '正则' : '脚本', source = kind === 'regex' ? '替换内容' : '脚本源码';
      await edit(source, '完整草稿\n最后一行'); check(await evaluate('window.workspaceCalls===0 && !document.querySelector(".setting-document-save").disabled'), 'Editing must remain a manual draft');
      await click(`[aria-label="${source}输入区"] .setting-immersive-host button`); check(await evaluate('document.querySelectorAll(".cm-editor").length') === (kind === 'regex' ? 2 : 1), 'Immersion duplicates the full active document'); await edit(source, '沉浸编辑后的完整草稿'); await click('.immersive-markdown-exit'); check(await value(source) === '沉浸编辑后的完整草稿', 'Immersion draft lost'); actions[kind + 'Immersion'] = true;
      await evaluate('window.workspaceFails=true'); await click('.setting-document-save'); check(await evaluate('!!document.querySelector("[role=alert]") && !document.querySelector(".setting-document-save").disabled'), 'Failed save must retain draft'); await evaluate('window.workspaceFails=false'); await click('.setting-document-save'); check(await evaluate('document.querySelector(".setting-document-save").disabled && window.workspaceCalls===2'), 'Unified save retry'); actions[kind + 'SaveRetry'] = true;
      await evaluate('document.querySelector(".rs-directory-content").dispatchEvent(new MouseEvent("mousedown",{bubbles:true,button:0}))'); await settle(); check(await evaluate('!!document.querySelector(".setting-document-empty") && !!document.querySelector(".setting-document-save") && !document.querySelector(".cm-editor")'), 'Empty selection must retain save and release editors'); await click('.rs-library-heading [role=switch]'); await click('.setting-document-save'); actions[kind + 'DirectorySave'] = true;
      await click('.editor-directory-select'); await click('.editor-selection-bar input'); await textClick('.editor-selection-bar button', '复制'); check(await evaluate('!document.querySelector(".setting-document-save").disabled'), 'Multi copy lost unified save'); await click('.editor-directory-select'); await click('.setting-document-save'); actions[kind + 'Multi'] = true;
      await textClick('[role=tab]', '全局'); check(await evaluate('document.querySelector(".rs-library-heading").textContent.includes("全局")'), 'Global scope missing'); await textClick('[role=tab]', '角色'); actions[kind + 'Scopes'] = true;
      await click('.setting-version-button');
      check(await evaluate('!!document.querySelector(".editor-search-modal [aria-label=搜索版本]") && !!document.querySelector(".editor-picker-row[aria-pressed=true]")'), 'Version picker must show search and the current version');
      await textClick('.editor-search-modal button', '返回'); await click('.setting-toolbar-version-manage'); await wait('.editor-management-modal'); await snap(`${kind}-manager-light-1480`);
      if (kind === 'scripts') { await textClick('.editor-management-modal button', '打开源码目录'); check(await evaluate('window.openDirectoryCalls===1'), 'Original source directory action missing'); }
      await textClick('.editor-management-modal button', '创建空白版本'); await evaluate(`(()=>{const e=document.querySelector('[placeholder="版本名称"]');e.focus();e.select()})()`); await win.webContents.insertText('空白测试'); await textClick('button', '创建'); await click('.editor-management-modal [aria-label=关闭]'); check(await evaluate('!!document.querySelector(".setting-document-empty") && !!document.querySelector(".setting-document-save") && !document.querySelector(".rs-row")'), 'Empty version state'); const emptyPosition = await evaluate('(()=>{const p=document.querySelector(".rs-directory-empty").getBoundingClientRect(), tree=document.querySelector(".rs-directory-library [role=tree]").getBoundingClientRect();return {dx:Math.abs(p.left+p.width/2-tree.left-tree.width/2),dy:Math.abs(p.top+p.height/2-tree.top-tree.height/2)}})()');
      check(emptyPosition.dx < 1 && emptyPosition.dy < 1, 'Empty directory text must be centered: ' + JSON.stringify(emptyPosition));
      await snap(`${kind}-empty-light-1480`); actions[kind + 'EmptyCentered'] = true; actions[kind + 'Version'] = true;
      await click('.setting-toolbar-create'); await textClick('[role=menuitem]', kind === 'regex' ? '正则规则' : '脚本'); check(await evaluate('!!document.querySelector(".setting-document-heading h2")'), 'Create failed'); await click(kind === 'regex' ? '[aria-label=当前规则操作]' : '[aria-label=当前脚本操作]'); await textClick('[role=menuitem]', kind === 'regex' ? '删除规则' : '删除脚本'); await textClick('.product-dialog button', '删除'); check(await evaluate('!!document.querySelector(".setting-document-empty") && !document.querySelector(".setting-document-save").disabled'), 'Delete lost save'); actions[kind + 'Delete'] = true;
      await load(kind);
      if (kind === 'regex') await textClick('[role=tab]', '测试');
      await evaluate(`(() => {
        const row = document.querySelector('.rs-row.is-selected');
        const bounds = row.getBoundingClientRect();
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2, clientX: bounds.left + 30, clientY: bounds.top + 12 }));
      })()`);
      check(await evaluate(`![...document.querySelectorAll('.editor-context-menu [role=menuitem]')].some(button => ['启用', '停用'].includes(button.textContent.trim()))
        && !!document.querySelector('.rs-row.is-selected [role=switch]')`), `${kind} must expose enablement through the row switch`);
      await textClick('.editor-context-menu [role=menuitem]', '重命名');
      check(await evaluate(`(() => {
        const field = document.activeElement;
        return field.getAttribute('aria-label') === '${kind === 'regex' ? '规则名称设置' : '脚本名称设置'}'
          && field.selectionStart === 0 && field.selectionEnd === field.value.length && field.value.length > 0;
      })()`), `${kind} rename must open and select the actual name field`);
      if (kind === 'regex') {
        await click('[aria-label="修改发送给 AI 的提示词"]');
        check(await evaluate(`[...document.querySelectorAll('.rs-regex-options [role="switch"]')].every(el => el.getAttribute('aria-checked') === 'true')`), 'Both processing ranges must remain selectable');
        await click('.setting-document-save'); check(await evaluate('window.workspaceSaved().characterRules[0].displayOnly && window.workspaceSaved().characterRules[0].promptOnly'), 'Both range flags must survive unified save'); actions.regexBothRanges = true;
        await snap('regex-both-ranges-light-1480');
        await textClick('[role=tab]', '测试'); await edit('测试输入', '「测试」'); await textClick('button', '运行测试'); check(await value('测试结果') === '“测试”', 'Original test service result'); actions.regexTest = true;
        await click('[aria-label=当前规则操作]'); await textClick('[role=menuitem]', '移至全局正则'); check(await evaluate('document.querySelector(".rs-library-heading").textContent.includes("全局") && document.querySelector(".setting-document-title h2").textContent==="对白排版"'), 'Scope move lost current rule'); actions.regexMove = true;
      } else {
        await textClick('[role=tab]', '设置'); await edit('脚本设置', 'invalid'); await click('.setting-document-save'); check(await evaluate('!!document.querySelector("[role=alert]")'), 'JSON validation missing'); await select(kind, '天气小记'); await select(kind, '书店日常'); await textClick('[role=tab]', '设置'); check(await value('脚本设置') === 'invalid', 'JSON failure lost buffer'); await edit('脚本设置', '{"值":42}'); await click('.setting-document-save'); check(await evaluate('document.querySelector(".setting-document-save").disabled'), 'JSON repair failed'); actions.scriptJson = true;
        await select(kind, '快捷互动按钮'); await textClick('[role=tab]', '设置'); await textClick('button', '新增按钮'); check(await evaluate('document.querySelectorAll(".rs-button-row").length===3'), 'Compatibility button editing missing'); actions.scriptButtons = true; await snap('scripts-compatibility-settings-light-1480');
      }
      await load(kind, 1480, 'light', true); const longLabel = kind === 'regex' ? '替换内容' : '脚本源码';
      const measurement = await evaluate(`(()=>{const v=window.editorViewFor(${JSON.stringify(longLabel)});const start=performance.now(), length=v.state.doc.length, lines=v.state.doc.lines;v.dispatch({selection:{anchor:length},scrollIntoView:true});return {kind:${JSON.stringify(kind)},length,lines,dispatchMs:performance.now()-start}})()`); await settle();
      Object.assign(measurement, await evaluate(`(()=>{const v=window.editorViewFor(${JSON.stringify(longLabel)}); const start=performance.now();v.dispatch({changes:{from:v.state.doc.length,insert:'末尾保留'}});return {editMs:performance.now()-start,domLines:v.dom.querySelectorAll('.cm-line').length,tail:v.state.doc.sliceString(v.state.doc.length-4),viewport:v.viewport}})()`));
      check(measurement.lines > 90000 && measurement.domLines < 500 && measurement.tail === '末尾保留', 'Large document was fully rendered or truncated: ' + JSON.stringify(measurement)); performance.push(measurement); await click('.setting-document-save'); check(await evaluate('document.querySelector(".setting-document-save").disabled'), 'Large document save failed'); actions[kind + 'Long'] = true;
    }
    check(!errors.length, errors.join('\n')); writeFileSync(reportPath, JSON.stringify({ status: 'passed', errors, layouts, actions, performance }, null, 2)); win.destroy(); app.exit(0);
  } catch (error) { await snap('failure'); writeFileSync(reportPath, JSON.stringify({ status: 'failed', message: error.message, errors, layouts, actions, performance }, null, 2)); console.error(JSON.stringify({message:error.message,errors,layouts,actions})); win.destroy(); app.exit(1); }
});
