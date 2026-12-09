const { app, BrowserWindow } = require('electron');
const { writeFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
app.disableHardwareAcceleration();
app.setPath('userData',resolve(dirname(process.argv[3]),'keyboard-profile'));
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:390,height:844,webPreferences:{sandbox:true,offscreen:true,backgroundThrottling:false}});
  const report={layouts:[],screenshots:false};
  const run=code=>win.webContents.executeJavaScript(code);
  const settle=()=>new Promise(resolve=>setTimeout(resolve,120));
  const check=(value,message)=>{if(!value)throw Error(message);};
  const category=async name=>{await run(`Array.from(document.querySelectorAll('.character-editor-navigation button')).find(e=>e.textContent===${JSON.stringify(name)}).click()`);await settle();};
  try {
    for(const [width,height,theme] of [[390,844,'light'],[390,420,'light'],[320,300,'dark']]) {
      win.setContentSize(width,height);
      await win.loadURL(pathToFileURL(process.argv[2]).href+`?view=mobile-editor&mobile=1&reset=1&theme=${theme}`);
      for(let i=0;i<50&&!await run("!!document.querySelector('.preset-basic-card input')");i++)await settle();
      await run("document.querySelectorAll('.preset-basic-card input')[1].focus()");await settle();
      const data=await run(`(()=>{const main=document.querySelector('.preset-workspace-body'),scroll=document.querySelector('.preset-basic-scroll'),nav=document.querySelector('.character-editor-navigation'),r=e=>e.getBoundingClientRect().toJSON(),hidden=e=>getComputedStyle(e).scrollbarWidth==='none'&&getComputedStyle(e,'::-webkit-scrollbar').display==='none',scrolls=[...main.querySelectorAll('*')].filter(e=>e.clientHeight>0&&e.scrollHeight>e.clientHeight+1&&['auto','scroll'].includes(getComputedStyle(e).overflowY));return{width:innerWidth,height:innerHeight,main:r(main),mainPadding:getComputedStyle(main).padding,frameRadius:getComputedStyle(document.querySelector('.preset-basic-document')).borderRadius,actions:!!document.querySelector('.preset-basic-card .preset-profile-editor-actions'),navHidden:hidden(nav),formHidden:hidden(scroll),mainScrolls:scrolls.map(e=>e.className),headerBottom:document.querySelector('.mobile-header').getBoundingClientRect().bottom}})()`);
      await run("document.querySelector('.preset-basic-scroll').scrollTop=1e6;document.querySelector('.character-editor-navigation').scrollTop=24");await settle();
      data.scroll=await run("({form:document.querySelector('.preset-basic-scroll').scrollTop,nav:document.querySelector('.character-editor-navigation').scrollTop})");
      await category('工具');
      data.icons=await run("[...document.querySelectorAll('.preset-tool-row .preset-tool-icon')].map(e=>({background:getComputedStyle(e).backgroundColor,color:getComputedStyle(e).color}))");
      report.layouts.push(data);
    }
    for(const data of report.layouts){
      check(!data.actions,'Mobile metadata still renders save/cancel actions');
      check(data.navHidden&&data.formHidden,'Idle/focused native scrollbars remain visible: '+JSON.stringify(data));
      check(data.mainPadding==='0px'&&data.frameRadius==='0px'&&Math.abs(data.main.bottom-data.height)<2,'Workspace is not edge-to-edge: '+JSON.stringify(data));
      check(data.mainScrolls.length===1&&data.mainScrolls[0]==='preset-basic-scroll'&&data.scroll.form>0,'Profile needs one working page scroller: '+JSON.stringify(data));
      if(data.height<500)check(data.scroll.nav>0,'Short-window rail no longer scrolls');
      check(data.icons.length>0&&data.icons.every(icon=>icon.background==='rgba(0, 0, 0, 0)'),'Tool icon backgrounds remain: '+JSON.stringify(data.icons));
    }
    const ruleDirectories = [
      ['正则', '搜索正则', '.regex-list-scroll'],
      ['脚本', '搜索脚本', '.script-groups'],
    ];
    const directories = [
      ['角色卡', true, [
        ['设定库', '搜索设定', '.setting-library-tree'],
        ['开场白', '搜索开场白', '.opening-directory-list'],
        ['变量', '搜索变量', '.variable-tree'],
        ['分支设定', '搜索分支设定', '.dynamic-settings-tree', '.dynamic-settings-conversation-row'],
        ...ruleDirectories,
      ]],
      ['预设', false, [
        ['预设提示词', '搜索提示词', '.preset-prompt-tree'],
        ...ruleDirectories,
      ]],
    ];
    report.directoryIme = [];
    for (const [editor, character, sections] of directories) {
      win.setContentSize(390, 844);
      await win.loadURL(pathToFileURL(process.argv[2]).href + `?view=mobile-editor&mobile=1&reset=1${character ? '&character=1' : ''}`);
      for (let i = 0; i < 50 && !await run("!!document.querySelector('.character-editor-navigation button')"); i++) await settle();
      for (const [section, searchLabel, list, entry] of sections) {
        const search = `input[aria-label="${searchLabel}"]`;
        await category(section);
        if (entry) {
          await run(`document.querySelector(${JSON.stringify(entry)}).click()`);
          await settle();
        }
        await run(`document.querySelector(${JSON.stringify(search)}).focus()`);
        const keyboardLayout = () => run(`(() => {
          const toolbar = document.querySelector('.mobile-editor-actions');
          const directory = document.querySelector(${JSON.stringify(list)});
          const search = document.querySelector(${JSON.stringify(search)});
          return { bar: toolbar.getBoundingClientRect().height, list: directory.clientHeight, focused: document.activeElement === search };
        })()`);
        win.setContentSize(390, 420);
        await settle();
        const before = await keyboardLayout();
        await run("document.documentElement.setAttribute('data-eleckoi-ime-visible','')");
        const during = await keyboardLayout();
        await run("document.documentElement.removeAttribute('data-eleckoi-ime-visible')");
        const after = await keyboardLayout();
        const layout = { editor, section, before, during, after };
        report.directoryIme.push(layout);
        check(before.bar > 0 && during.bar === 0 && during.list >= before.list + before.bar - 1 && during.focused,
          'Keyboard must hide the bottom toolbar and free up directory space: ' + JSON.stringify(layout));
        check(after.bar === before.bar && after.list === before.list && after.focused,
          'Closing the keyboard must restore the same toolbar and retain search focus: ' + JSON.stringify(layout));
        win.setContentSize(390, 844);
      }
    }
    report.passed=true;
  }catch(error){report.passed=false;report.failure=error.stack||String(error);}
  writeFileSync(process.argv[3],JSON.stringify(report,null,2));win.destroy();app.exit(report.passed?0:1);
});
