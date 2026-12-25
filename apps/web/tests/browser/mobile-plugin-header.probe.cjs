const {app,BrowserWindow}=require('electron');
const {writeFileSync}=require('node:fs');
const {dirname}=require('node:path');
const [html,report]=process.argv.slice(2);
app.setPath('userData',dirname(html)+'/profile');app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 const window=new BrowserWindow({show:false,webPreferences:{sandbox:true,backgroundThrottling:false}}),rows=[],errors=[];
 window.webContents.on('console-message',details=>{if(details.level==='error'||details.level===3)errors.push(details.message)});
 const run=source=>window.webContents.executeJavaScript(source),pause=()=>new Promise(resolve=>setTimeout(resolve,40));
 const settle=async()=>{await window.webContents.capturePage();await pause();await window.webContents.capturePage();await pause()};
 const wait=async source=>{for(let i=0;i<100;i++){if(await run(source))return;await pause()}throw Error('Plugin fixture not ready: '+source)};

 const ready = () => wait("!!document.querySelector('[data-plugin-package]') && !!document.querySelector('.mobile-plugin-back')?.getClientRects().length");
 const measure = () => run(`(() => {
   const head=document.querySelector('[data-plugin-bar] header'), box=head.getBoundingClientRect();
   const buttons=[...head.querySelectorAll('[data-plugin-header-part=title] button,[data-plugin-toolbar] button')].filter(b=>b.getClientRects().length).map(b=>{
     const r=b.getBoundingClientRect();
     return {label:b.getAttribute('aria-label'),left:r.left,right:r.right,top:r.top,bottom:r.bottom,
       clickable:b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))};
   });
   const list=document.querySelector(innerWidth < 768 ? '[data-plugin-body]' : '[data-plugin-scroll-list]');
   return {top:box.top,height:box.height,buttons,overflow:document.documentElement.scrollWidth>innerWidth,scroll:list.scrollTop};
 })()`);
 try {
   // DSH moved scrolling to the list. The header no longer measures a collapsible introduction.
   for(const reference of [true,false]) for(const dark of [false,true]) for(const width of [320,390,768]) for(const tabs of [false,true]){
     window.setContentSize(width,844);
     await window.loadFile(html,{query:{...(reference?{reference:'1'}:{}),...(tabs?{tabs:'1'}:{})}});
     await run(`document.documentElement.dataset.theme='${dark?'dark':'light'}';document.body.toggleAttribute('data-ds-dark-theme',${dark})`);
     await ready();await settle();
     const record=async phase=>rows.push({reference,dark,width,tabs,phase,...await measure()});
     await record('initial');
     await run("document.querySelector('.mobile-plugin-back').click()");
     if(await run('window.pluginBackClicks')!==1)throw Error('Mobile Back failed');
     await run("document.querySelector(innerWidth < 768 ? '[data-plugin-body]' : '[data-plugin-scroll-list]').scrollTop=200");await settle();await record('scrolled');
     await run('window.pluginHeaderFixture.setVisible(false);window.pluginHeaderFixture.remount()');await settle();
     await run('window.pluginHeaderFixture.setStylesReady(false);window.pluginHeaderFixture.setVisible(true)');await settle();
     await run('window.pluginHeaderFixture.setStylesReady(true)');await ready();await settle();await record('reentered');
   }
   writeFileSync(report,JSON.stringify({rows,errors},null,2));window.destroy();app.quit();
 }catch(error){console.error(error,...errors);app.exit(1)}
});
