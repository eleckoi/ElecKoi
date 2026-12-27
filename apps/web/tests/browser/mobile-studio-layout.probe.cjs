const { app, BrowserWindow } = require('electron');
const { mkdirSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const [htmlPath, reportPath, mode] = process.argv.slice(2);
app.setPath('userData', join(dirname(htmlPath), 'browser-profile'));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { sandbox: true, backgroundThrottling: false } });
  win.webContents.on('console-message', event => { if (event.level === 'error') console.error(event.message); });
  const evaluate = async source => {
    try { return await win.webContents.executeJavaScript(source); }
    catch (cause) { throw new Error(`${cause.message}\nEvaluation: ${source}`); }
  };
  const wait = async source => { for (let count = 0; count < 120; count++) { if (await evaluate(source)) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`Timed out: ${source}`); };
  try {
    await win.loadURL(pathToFileURL(htmlPath).href);
    await wait(`Boolean(document.querySelector('.creator-studio-view-tabs'))`);
    if (mode === 'delete') {
      const deleteDialogs = [];
      for (const [width, height] of [[320, 400], [1080, 720]]) {
        win.setContentSize(width, height);
        await evaluate(`document.querySelector('[aria-label="工作室菜单"]').click()`);
        await wait(`[...document.querySelectorAll('[role=menuitem]')].some(item=>item.textContent==='删除消息')`);
        await evaluate(`[...document.querySelectorAll('[role=menuitem]')].find(item=>item.textContent==='删除消息').click()`);
        await wait(`Boolean(document.querySelector('.creator-studio-delete-list label'))`);
        deleteDialogs.push(await evaluate(`(() => {
          const dialog = document.querySelector('.creator-studio-delete-dialog');
          const list = dialog.querySelector('.creator-studio-delete-list');
          const confirm = [...dialog.querySelectorAll('button')].find(button => button.textContent === '删除');
          const before = confirm.getBoundingClientRect();
          const initialScroll = list.scrollTop;
          const rows = list.querySelectorAll('label');
          const newest = rows[0].textContent.startsWith('合成消息 250 ');
          list.scrollTop = list.scrollHeight;
          const after = confirm.getBoundingClientRect();
          const last = rows[rows.length - 1].getBoundingClientRect();
          const listBox = list.getBoundingClientRect();
          return { initialScroll, newest, listHeight: listBox.height, actualScroll: list.scrollTop, lastBottom: last.bottom,
            listBottom: listBox.bottom, buttonTop: before.top, buttonBottom: before.bottom, buttonBottomAfter: after.bottom,
            windowHeight: innerHeight, disabled: confirm.disabled };
        })()`));
        await evaluate(`document.querySelector('.creator-studio-delete-dialog [aria-label="关闭"]').click()`);
        await wait(`!document.querySelector('.creator-studio-delete-dialog')`);
      }
      writeFileSync(reportPath, JSON.stringify(deleteDialogs, null, 2));
      win.destroy(); app.exit(0);
      return;
    }
    const reports = [], heroReports = [], queues = [];
    for (const width of [320, 390, 768]) for (const height of [844, 400]) for (const theme of ['light', 'dark']) {
      win.setContentSize(width, height);
      await evaluate(`document.documentElement.dataset.eleckoiMobile='true';document.documentElement.dataset.theme='${theme}';document.body.toggleAttribute('data-ds-dark-theme','${theme}'==='dark')`);
      for (const tab of ['对话', '轨迹']) {
        await evaluate(`[...document.querySelectorAll('.creator-studio-view-tabs button')].find(button=>button.textContent==='${tab}').click()`);
        await wait(`document.querySelector('.creator-studio-view-tabs [aria-selected="true"]').textContent==='${tab}'`);
        await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        const report = await evaluate(`(()=>{const rect=node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}},page=document.querySelector('.mobile-creator-studio-page'),title=page.querySelector('.mobile-header'),tabs=page.querySelector('.creator-studio-view-tabs'),body=page.querySelector('[data-conversation-scroll]'),native=body.querySelector('.creator-studio-trajectory'),composer=page.querySelector('[data-composer-seat]');return {
          header:rect(title),tabs:rect(tabs),titleSize:getComputedStyle(title.querySelector('h1')).fontSize,reference:rect(document.querySelector('[data-roleplay-header]')),
          actions:[...title.querySelectorAll('button[aria-label]')].map(rect),actionLabels:[...title.querySelectorAll('button[aria-label]')].map(b=>b.getAttribute('aria-label')),
          actionColors:[...title.querySelectorAll('button[aria-label]')].map(b=>getComputedStyle(b).color),textColor:getComputedStyle(title.querySelector('h1')).color,
          preset:rect(title.querySelector('.creator-studio-heading-preset')),corner:rect(title.querySelector('[data-sidebar-right-expand]')),more:rect(page.querySelector('[data-plugin-entry-more]')),
          utilities:!!page.querySelector('[aria-label="下载 Session 日志"]'),tabButtons:[...tabs.querySelectorAll('button')].map(rect),body:rect(body),native:native?rect(native):null,
          bodyWidth:body.scrollWidth,composer:rect(composer),draft:composer.querySelector('[data-composer-input]').textContent,dialog:!!page.querySelector('.creator-studio-native-detail'),
          inputButtons:[...composer.querySelectorAll('[data-composer-card] button')].map(rect),menu:rect(composer.querySelector('[aria-label="工作室菜单"]')),
          table:native?rect(native.querySelector('[data-trajectory-scroll]')):null,
          clearance:native?getComputedStyle(native).getPropertyValue('--dsh-composer-height'):null,view:body.querySelector('[data-view]').dataset.view}})()`);
        reports.push({ width, height, theme, tab, ...report });
        if (width === 390 && height === 844 && theme === 'light') writeFileSync(join(dirname(reportPath), `${report.view}.png`), (await win.webContents.capturePage()).toPNG());
        if (process.env.ELECKOI_MOBILE_STUDIO_SCREENSHOTS && height === 844 && tab === '对话') {
          mkdirSync(process.env.ELECKOI_MOBILE_STUDIO_SCREENSHOTS, { recursive: true });
          await new Promise(resolve => setTimeout(resolve, 150));
          writeFileSync(join(process.env.ELECKOI_MOBILE_STUDIO_SCREENSHOTS, `${width}-${theme}.png`), (await win.webContents.capturePage()).toPNG());
        }
      }
      await evaluate(`document.querySelector('.creator-studio-view-tabs button').click()`);
      await wait(`document.querySelector('[data-view]').dataset.view==='chat'`);
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      const baseline = await evaluate(`(() => { const {x,width}=document.querySelector('[data-composer-card]').getBoundingClientRect();return {x,width} })()`);
      for (const count of [1, 3]) {
        await evaluate(`window.mobileStudioFixture.setQueueCount(${count})`);
        await wait(`Boolean(document.querySelector('[data-queue-dock]'))`);
        if (count > 1) await evaluate(`document.querySelector('[data-queue-dock] [aria-expanded="false"]')?.click()`);
        await wait(`document.querySelectorAll('[data-queue-dock] li').length===${count}`);
        const layout = await evaluate(`(() => {
          const rect=node=>{const {x,y,width,right,bottom}=node.getBoundingClientRect();return {x,y,width,right,bottom}};
          const queue=document.querySelector('[data-queue-dock]'), card=document.querySelector('[data-composer-card]');
          return {panel:rect(queue.firstElementChild),card:rect(card),draft:card.querySelector('[data-composer-input]').textContent,
            actions:queue.querySelector('li').querySelectorAll('button[aria-label]').length};
        })()`);
        queues.push({ width, height, theme, count, baseline, ...layout });
      }
      await evaluate(`window.mobileStudioFixture.setQueueCount(0)`);
      await evaluate(`window.studioInput=document.querySelector('[data-composer-input]');window.mobileStudioFixture.setPhase(true)`);
      await wait(`Boolean(document.querySelector('.creator-studio-hero-headline'))`);
      await evaluate(`Promise.all([document.fonts.ready,new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))])`);
      await wait(`document.querySelector('.creator-studio-hero-mascot').complete`);
      const hero = await evaluate(`(()=>{const rect=node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}},body=document.querySelector('.creator-studio-session-body'),stack=body.querySelector('[data-composer-seat]'),mascot=body.querySelector('.creator-studio-hero-mascot');return {body:rect(body),stack:rect(stack),card:rect(body.querySelector('[data-composer-card]')),inputButtons:[...stack.querySelectorAll('[data-composer-card] button')].map(rect),headline:body.querySelector('.creator-studio-hero-headline').textContent,mascotLoaded:mascot.naturalWidth>0,tabs:!!body.querySelector('[role=tablist]'),workspace:body.querySelector('[aria-label="选择工作区"]').textContent,preset:body.querySelector('[aria-label="选择创作预设"]').textContent,scrollWidth:body.scrollWidth,draft:body.querySelector('[data-composer-input]').textContent,sameInput:window.studioInput===body.querySelector('[data-composer-input]')}})()`);
      if (width === 390 && height === 844) writeFileSync(join(dirname(reportPath), `hero-${theme}.png`), (await win.webContents.capturePage()).toPNG());
      if (process.env.ELECKOI_MOBILE_STUDIO_SCREENSHOTS && width === 390 && height === 844) writeFileSync(join(process.env.ELECKOI_MOBILE_STUDIO_SCREENSHOTS, `hero-${theme}.png`), (await win.webContents.capturePage()).toPNG());
      await evaluate(`window.mobileStudioFixture.setPhase(true,true)`);
      await wait(`Boolean(document.querySelector('.creator-studio-view-tabs'))`);
      hero.rewriteHero = await evaluate(`Boolean(document.querySelector('.creator-studio-hero-headline'))`);
      await evaluate(`window.mobileStudioFixture.setPhase(false)`);
      await wait(`Boolean(document.querySelector('.creator-studio-view-tabs'))`);
      hero.sameInput = hero.sameInput && await evaluate(`window.studioInput===document.querySelector('[data-composer-input]')`);
      heroReports.push({ width, height, theme, ...hero });
    }
    await evaluate(`document.querySelector('[aria-label="更多插件"]').click()`);
    await wait(`Boolean(document.querySelector('[role=menuitem]'))`);
    if (!(await evaluate(`document.querySelector('[role=menuitem]').parentElement.textContent.includes('创建你的插件')`))) throw new Error('Plugin entry actions missing');
    const report = JSON.stringify({ active: reports, hero: heroReports, queues }, null, 2);
    if (process.env.ELECKOI_MOBILE_STUDIO_SCREENSHOTS) writeFileSync(join(process.env.ELECKOI_MOBILE_STUDIO_SCREENSHOTS, 'report.json'), report);
    writeFileSync(reportPath, report); win.destroy(); app.exit(0);
  } catch (cause) { console.error(cause); win.destroy(); app.exit(1); }
});
