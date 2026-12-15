const {app,BrowserWindow}=require('electron');
const {writeFileSync}=require('node:fs');const {join,dirname}=require('node:path');const [html,report]=process.argv.slice(2);
app.setPath('userData',join(dirname(report),'profile'));app.disableHardwareAcceleration();app.commandLine.appendSwitch('force-device-scale-factor','1');
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:1000,height:850,webPreferences:{sandbox:true,offscreen:true,backgroundThrottling:false}}),errors=[],layouts=[];
 win.webContents.on('console-message',({level,message})=>{if(level==='error')errors.push(message)});
 const run=code=>win.webContents.executeJavaScript(code),wait=()=>new Promise(resolve=>setTimeout(resolve,90));
 const click=async name=>{await run('[...document.querySelectorAll("button")].find(e=>(e.getAttribute("aria-label")||e.textContent.trim())==='+JSON.stringify(name)+').click()');await wait()};
 try{
  await win.loadFile(html);for(let i=0;i<60&&!await run('!!document.querySelector("main button")');i++)await wait();
  for(const theme of ['light','dark'])for(const width of [320,390,1000]){
   const height = width === 320 ? 390 : 850;
   win.setContentSize(width,height);await run('document.documentElement.dataset.eleckoiMobile='+JSON.stringify(String(width<768))+';document.documentElement.dataset.theme='+JSON.stringify(theme)+';document.body.toggleAttribute("data-ds-dark-theme",'+(theme==='dark')+')');await wait();
   await run('document.querySelector("main button").click()');await wait();
   const menuGeometry = () => run(`(() => {
     const menu = document.querySelector('[data-model-menu]'), rect = menu.getBoundingClientRect();
     const anchor = document.querySelector('main button').getBoundingClientRect();
     return {left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:rect.width,
       anchorRight:anchor.right,anchorTop:anchor.top, label:menu.getAttribute('aria-label'),
       overflow:document.documentElement.scrollWidth>innerWidth,
       fields:[...menu.querySelectorAll('[data-parameter]')].map(e=>e.dataset.parameter),
       capabilities:!!menu.querySelector('.chat-model-capabilities'), items:menu.querySelectorAll('[role=menuitem]').length,
       choices:menu.querySelectorAll('[role=menuitemradio]').length};
   })()`);
   const root = await menuGeometry();
   await run('[...document.querySelectorAll("[role=menuitem]")].find(e=>e.textContent.startsWith("推理等级")).click()'); await wait();
   const effort = await menuGeometry();
   if (effort.choices < 2 || (width < 768 && Math.abs(root.right - effort.right) > 1)) throw Error('Reasoning pane lost the mobile anchor');
   await run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`); await wait();
   await click('参数');
   const geometry = await menuGeometry();
   if (root.fields.length || geometry.label !== '参数' || geometry.items) throw Error('Parameters must open in their own pane');
   if (width < 768 && (root.right <= root.anchorRight + 24 || Math.abs(root.right - geometry.right) > 1 || Math.abs(root.anchorTop - root.bottom - 8) > 1)) {
     throw Error('Mobile menu alignment ' + JSON.stringify({root,geometry}));
   }
   if(geometry.left<11||geometry.right>width-11||geometry.top<11||geometry.bottom>height||geometry.overflow||geometry.capabilities)throw Error('Menu layout '+JSON.stringify(geometry));
   layouts.push({theme,viewport:width,...geometry});
   await run('(()=>{const input=document.querySelector("[data-parameter=temperature] input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"0.72");input.dispatchEvent(new Event("input",{bubbles:true}));})()');await wait();
   await run('document.querySelector("main button").click()');await wait();
   if(!await run('[...document.querySelectorAll("[role=dialog]")].some(dialog=>dialog.textContent.includes("离开前是否保存模型选择和参数修改？"))'))throw Error('Unsaved Session draft disappeared');
   await click('不保存');await run('document.querySelector("main button").click()');await wait();await click('参数');
   if(await run('document.querySelector("[data-parameter=temperature] input").value')!=='')throw Error('Discard wrote Session parameters');
   await run('document.querySelector("main button").click()');await wait();
  }
  await run('document.querySelector("main button").click()');await wait();await click('参数');
  await run('(()=>{const input=document.querySelector("[data-parameter=temperature] input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"0.63");input.dispatchEvent(new Event("input",{bubbles:true}));})()');await wait();await click('保存');await click('参数');
  if(await run('document.querySelector("[data-parameter=temperature] input").value')!=='0.63')throw Error('Session save did not survive reopen');
  if(errors.length)throw Error(errors.join(';'));
  writeFileSync(report,JSON.stringify({passed:true,layouts,calls:await run('window.modelMenuFixture.calls'),errors,screenshots:false}));win.destroy();app.exit(0);
 }catch(error){writeFileSync(report,JSON.stringify({passed:false,failure:error.stack,layouts,errors,screenshots:false}));win.destroy();app.exit(1)}
});
