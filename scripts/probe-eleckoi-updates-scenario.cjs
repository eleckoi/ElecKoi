const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { loadNativeModule } = require('./probe-desktop-native.cjs')

exports.createUpdateProbe = ({ ipcMain, getWindow, overlays, preview }) => {
  const { UpdateService } = loadNativeModule('apps/desktop/src/main/modules/updates/UpdateService.ts')
  const { DesktopUpdatePrompts } = loadNativeModule('apps/desktop/src/main/modules/updates/DesktopUpdatePrompts.ts')
  const { resolveDesktopLocale } = loadNativeModule('apps/desktop/src/main/platform/electron/dsh/locale.ts')
  const { presentDesktopUpdate } = loadNativeModule('apps/desktop/src/main/modules/updates/dsh/update-presentation.ts')
  const installer = preview ? 'eleckoi_0.3.11_amd64.deb' : 'synthetic.exe'
  const version = preview ? '0.3.11' : '0.2.20'
  const total = preview ? 256 * 1_048_576 : 100
  const capture = async (view, name) => {
    if (!preview) return
    mkdirSync(preview, { recursive: true })
    const bounds = await view.executeJavaScript(`(async()=>{
      await document.fonts.ready
      await Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{})))
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      const {x,y,width,height}=document.getElementById('dialog').getBoundingClientRect()
      return {x:Math.floor(x)-20,y:Math.floor(y)-20,width:Math.ceil(width)+40,height:Math.ceil(height)+40}
    })()`)
    const screenshot = await view.capturePage(bounds)
    assert.ok(!screenshot.isEmpty(), `Empty update preview ${name}`)
    writeFileSync(join(preview, `${name}.png`), screenshot.toPNG())
  }
  let surface
  const create = overlays.create.bind(overlays)
  overlays.create = (...args) => { surface = create(...args); return surface }
  const prompts = new DesktopUpdatePrompts(resolve('apps/desktop/out/preload/preload-update-dialog.cjs'), getWindow, overlays,
    preview ? resolveDesktopLocale('zh') : undefined, preview ? 'linux' : process.platform)
  const info = { version, releaseName: `ElecKoi v${version}`, releaseNotes: preview ? 'Linux Mint 可在应用内检查更新并下载安装。' : 'Synthetic update',
    releaseDate: '2026-11-06T00:00:00Z', files: [{ url: installer, sha512: 'synthetic', size: total }] }
  const updater = new EventEmitter()
  let checks = 0, downloads = 0, installs = 0, completeDownload, active = false
  updater.checkForUpdates = async () => { checks++; updater.emit('update-available', info); return { updateInfo: info, isUpdateAvailable: true } }
  updater.downloadUpdate = () => { downloads++; return new Promise(done => { completeDownload = () => {
    updater.emit('update-downloaded', { ...info, downloadedFile: installer }); done([])
  } }) }
  updater.quitAndInstall = () => { installs++ }
  const publish = status => {
    getWindow()?.webContents.send('dsh-desktop:updates-changed', status)
    void prompts.notify(service).catch(error => { throw error })
  }
  const service = new UpdateService({ updater, currentVersion: '0.2.19', enabled: true, disabledMessage: '',
    open: (language, manual) => prompts.open(service, language, manual),
    prepareInstall: () => prompts.confirmInstall(info.version, active), releaseInstall: async () => {}, publish,
    logger: { info() {}, warn() {}, error() {} } })
  const channels = ['status', 'check', 'download', 'install', 'open']
  for (const method of channels) ipcMain.handle(`dsh-desktop:updates-${method}`, (_event, ...args) => method === 'status'
    ? { ...service.status(), ...presentDesktopUpdate(service.nativeStatus()) } : service[method](...args))
  return {
    dispose() { prompts.dispose(); service.dispose(); for (const name of channels) ipcMain.removeHandler(`dsh-desktop:updates-${name}`) },
    async captureLinuxFlow() {
      const at = async expression => {
        const deadline = Date.now() + 10000
        while (Date.now() < deadline) {
          const view = surface?.webContents
          if (view && !view.isDestroyed() && await view.executeJavaScript(expression)) return view
          await new Promise(resolve => setTimeout(resolve, 50))
        }
        throw new Error(`Update preview did not reach ${expression}`)
      }
      service.start()
      const offer = await at(`document.querySelector('#title')?.textContent.includes('发现新版本')`)
      assert.equal(downloads, 0)
      await capture(offer, 'offer')
      await offer.executeJavaScript(`document.querySelector('#actions button').click()`)
      const progress = await at(`document.querySelector('#title')?.textContent.includes('%')`)
      updater.emit('download-progress', { percent: 47, transferred: Math.round(total * .47), total, bytesPerSecond: 8_388_608 })
      await at(`document.querySelector('#title')?.textContent.includes('47%')`)
      await capture(progress, 'download')
      completeDownload()
      const confirm = await at(`document.querySelector('#actions button')?.textContent.includes('安装')`)
      assert.equal(installs, 0)
      await capture(confirm, 'install')
      await confirm.executeJavaScript(`document.querySelector('#actions button').click()`)
      const deadline = Date.now() + 5000
      while (!installs && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50))
      assert.equal(installs, 1)
      console.log('Linux update offer, download, confirmation and installer handoff captured with the production shell.')
    },
    async run({ window, waitFor, errors, restart }) {
      const execute = source => window.webContents.executeJavaScript(source)
      const click = selector => execute(`document.querySelector(${JSON.stringify(selector)}).click()`)
      const languageSelector = '[data-group="language"] [data-slot="settings.general.item"] button[aria-haspopup="menu"]'
      const openSidebar = async () => {
        await waitFor(`!!document.querySelector('.side-panel-shell')`, 'Settings sidebar missing')
        // Native AppFrame auto-collapses narrow frames. DOM presence does not
        // mean the settings or update button is visible or operable.
        if (await execute(`document.querySelector('.side-panel-shell').getAttribute('aria-hidden')==='true'`)) {
          await waitFor(`!!document.querySelector('.side-panel-expand-button')`, 'Sidebar reopen control missing')
          await click('.side-panel-expand-button')
        }
        await waitFor(`(()=>{const side=document.querySelector('.side-panel-shell');return side&&!side.inert&&side.getAttribute('aria-hidden')!=='true'&&side.getBoundingClientRect().width>=264})()`, 'Settings sidebar did not open')
      }
      const openLanguage = async title => {
        await openSidebar()
        await waitFor(`[...document.querySelectorAll('.app-settings-sidebar button')].some(button=>button.textContent===${JSON.stringify(title)})`, 'Chat display settings entry missing')
        await execute(`[...document.querySelectorAll('.app-settings-sidebar button')].find(button=>button.textContent===${JSON.stringify(title)}).click()`)
        await waitFor(`!!document.querySelector('[data-group="language"] summary')`, 'Language group missing')
        await execute(`(() => { const group=document.querySelector('[data-group="language"]'); if(!group.open) group.querySelector('summary').click() })()`)
        await waitFor(`!!document.querySelector(${JSON.stringify(languageSelector)})`, 'Official language selector missing')
      }
      await waitFor(`!!document.querySelector('.rail-settings-trigger')`, 'Settings entry missing')
      await click('.rail-settings-trigger')
      await waitFor(`!!document.querySelector('.app-settings-sidebar')`, 'Settings missing')
      await openLanguage('聊天显示')
      for (const [id, label] of [['en','English'],['ja','日本語'],['es','Español'],['fr','Français'],['ru','Русский'],['pt','Português'],['zh','中文'],['de','Deutsch']]) {
        await click(languageSelector)
        await waitFor(`document.querySelectorAll('[role^="menuitem"]').length===8`, 'Official eight-language menu missing')
        await execute(`[...document.querySelectorAll('[role^="menuitem"]')].find(item=>item.textContent.trim()===${JSON.stringify(label)}).click()`)
        await waitFor(`document.documentElement.lang===${JSON.stringify(id === 'zh' ? 'zh-CN' : id)}`, 'Language did not change to ' + id)
      }
      await waitFor(`globalThis.__DSH_LOCALE__.read().then(value=>value.preference==='de')`, 'Official Host did not save German preference')
      await restart()
      await waitFor(`document.documentElement.lang==='de' && !!document.querySelector('.rail-user-trigger')`, 'Saved official language did not survive Host restart')
      await click('.rail-settings-trigger')
      await waitFor(`!!document.querySelector('.app-settings-sidebar')`, 'Settings after Host restart missing')
      await openLanguage('Chat-Anzeige')
      await click(languageSelector)
      await waitFor(`document.querySelectorAll('[role^="menuitem"]').length===8`, 'Restored language menu missing')
      await execute(`[...document.querySelectorAll('[role^="menuitem"]')].find(item=>item.textContent.trim()==='中文').click()`)
      await waitFor(`document.documentElement.lang==='zh-CN'`, 'Language could not return to Chinese')
      const native = async test => {
        const deadline = Date.now() + 15000
        while (Date.now() < deadline) {
          if (surface && !surface.isDestroyed() && await surface.webContents.executeJavaScript(test)) return surface.webContents
          await new Promise(done => setTimeout(done, 50))
        }
        throw new Error('Official native update document did not reach: ' + test)
      }
      const originalVisible = window.isVisible.bind(window)
      let visible = true
      window.isVisible = () => visible
      service.start()
      const hasVersion = `document.body.innerText.includes(${JSON.stringify(version)}) && !!document.querySelector('#actions button')`
      const offer = await native(hasVersion)
      assert.equal(downloads, 0, 'Automatic discovery must offer before downloading')
      await offer.executeJavaScript(`document.querySelector('#close').click()`)
      await openSidebar()
      await waitFor(`!!document.querySelector('.sidebar-update-seat button')`, 'Official update indicator missing')
      await waitFor(`(()=>{const button=document.querySelector('.sidebar-update-seat button'),sidebar=button?.closest('.side-panel-shell,.native-workspace-sidebar');if(!sidebar)return false;const b=button.getBoundingClientRect(),s=sidebar.getBoundingClientRect();return b.width>60&&b.height>=28&&s.right-b.right>=0&&s.right-b.right<=20&&s.bottom-b.bottom>=0&&s.bottom-b.bottom<=20})()`, 'Update indicator footer layout did not settle')
      const placement = await execute(`(()=>{const button=document.querySelector('.sidebar-update-seat button'),sidebar=button.closest('.side-panel-shell,.native-workspace-sidebar'),svg=button.querySelector('svg'),b=button.getBoundingClientRect(),s=sidebar.getBoundingClientRect(),sample=document.createElement('span');sample.style.color='var(--dsw-alias-label-primary)';button.append(sample);const expected=getComputedStyle(sample).color;sample.remove();return {bottomGap:s.bottom-b.bottom,rightGap:s.right-b.right,width:b.width,height:b.height,inRail:!!button.closest('.navigation-rail-shell'),color:getComputedStyle(svg).color,expected}})()`)
      assert.equal(placement.inRail, false)
      assert.ok(placement.rightGap >= 0 && placement.rightGap <= 20, JSON.stringify(placement))
      assert.ok(placement.bottomGap >= 0 && placement.bottomGap <= 20, JSON.stringify(placement))
      assert.ok(placement.width > 60 && placement.height >= 28)
      assert.equal(placement.color, placement.expected)
      await click('.sidebar-update-seat button')
      const reopenedOffer = await native(hasVersion)
      await reopenedOffer.executeJavaScript(`document.querySelector('#actions button').click()`)
      const progressView = await native(`document.querySelector('#title').textContent.includes('%')`)
      updater.emit('download-progress', { percent: 46, transferred: Math.round(total * .46), total, bytesPerSecond: Math.round(total * .1) })
      await native(`document.querySelector('#title').textContent.includes('46%')`)
      await progressView.executeJavaScript(`document.querySelector('#close').focus()`)
      updater.emit('download-progress', { percent: 47, transferred: Math.round(total * .47), total, bytesPerSecond: Math.round(total * .1) })
      await native(`document.querySelector('#title').textContent.includes('47%')`)
      assert.equal(await progressView.executeJavaScript(`document.activeElement.id`), 'close', 'Progress must preserve the close target')
      await progressView.executeJavaScript(`document.querySelector('#close').click()`)
      await waitFor(`document.querySelector('.sidebar-update-seat button')?.getAttribute('aria-disabled')==='false'`, 'Background download cannot be reopened')
      const bounds = await execute(`(()=>{const r=document.querySelector('.sidebar-update-seat button').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
      window.webContents.sendInputEvent({ type: 'mouseMove', ...bounds })
      await waitFor(`!!document.querySelector('[role="tooltip"]')`, 'Update tooltip missing')
      const bubble = await execute(`(()=>{const t=document.querySelector('[role="tooltip"]'),r=t.getBoundingClientRect(),s=document.querySelector('.navigation-rail-shell').getBoundingClientRect();return {parent:t.parentElement.tagName,right:r.right,railRight:s.right,width:r.width,text:t.textContent,hit:(()=>{const old=t.style.pointerEvents;t.style.pointerEvents='auto';const hit=document.elementFromPoint(Math.floor(r.left+r.width/2),Math.floor(r.top+r.height/2))?.closest('[role="tooltip"]')===t;t.style.pointerEvents=old;return hit})()}})()`)
      assert.equal(bubble.parent, 'BODY')
      assert.ok(bubble.width > 80 && bubble.hit, 'Tooltip is clipped or covered')
      assert.ok(bubble.text.includes('47'))
      window.webContents.sendInputEvent({ type: 'mouseMove', x: 400, y: 300 })
      await click('.sidebar-update-seat button')
      const reopenedProgress = await native(`document.querySelector('#title').textContent.includes('47%')`)
      assert.equal(downloads, 1)
      await reopenedProgress.executeJavaScript(`document.querySelector('#close').click()`)
      await waitFor(`document.querySelector('.sidebar-update-seat button')?.getAttribute('aria-disabled')==='false'`, 'Download did not return to background')
      visible = false
      completeDownload()
      await waitFor(`document.querySelector('.sidebar-update-seat button')?.getAttribute('aria-label').includes('重启')`, 'Downloaded state missing')
      assert.equal(installs, 0)
      visible = true; window.emit('show')
      const view = await native(hasVersion)
      assert.equal(view.getURL(), 'dsh-app://shell/update-dialog.html')
      assert.equal(await execute(`!!document.querySelector('.app-update-dialog')`), false)
      if (process.env.ELECKOI_CLIENT_PROBE_SCREENSHOT) writeFileSync(process.env.ELECKOI_CLIENT_PROBE_SCREENSHOT, (await window.webContents.capturePage()).toPNG())
      await view.executeJavaScript(`document.querySelector('#close').click()`)
      await waitFor(`document.querySelector('.sidebar-update-seat button')?.getAttribute('aria-disabled')==='false'`, 'Canceled install did not restore the update indicator')
      assert.equal(installs, 0)
      active = true
      await click('.sidebar-update-seat button')
      const warning = await native(`document.body.innerText.includes('任务') && document.querySelectorAll('#actions button').length===2`)
      await warning.executeJavaScript(`document.querySelector('#actions button').click()`)
      await waitFor(`document.querySelector('.sidebar-update-seat button')?.getAttribute('aria-disabled')==='true'`, 'Install handoff missing')
      window.isVisible = originalVisible
      assert.equal(checks, 1); assert.equal(downloads, 1); assert.equal(installs, 1)
      assert.deepEqual(errors, [])
      process.stdout.write('Official eight-language selection and Host restart persistence; automatic update offers, bottom-right sidebar update progress, unclipped tooltip, live progress, background dismissal/reopen without duplicate downloads, ready confirmation on return and active-task confirmation passed; no executable installed.\n')
    }
  }
}

if (process.argv.includes('--linux-preview')) {
  const { app, BrowserWindow, ipcMain, nativeTheme, protocol } = require('electron')
  const directory = resolve(process.env.ELECKOI_LINUX_UPDATE_PREVIEW || 'build/linux-update-preview')
  mkdirSync(directory, { recursive: true })
  app.setPath('userData', mkdtempSync(join(directory, 'profile-')))
  protocol.registerSchemesAsPrivileged([{ scheme: 'dsh-app', privileges: { standard: true, secure: true } }])
  app.whenReady().then(async () => {
    const types = { 'update-dialog.html': 'text/html', 'update-dialog.css': 'text/css', 'update-dialog.js': 'text/javascript',
      'scrollbar.css': 'text/css', 'design-platform.css': 'text/css', 'shell-theme.js': 'text/javascript', 'update-close.svg': 'image/svg+xml' }
    protocol.handle('dsh-app', request => {
      const url = new URL(request.url), file = url.pathname.slice(1)
      if (url.host !== 'shell' || !Object.hasOwn(types, file)) return new Response(null, { status: 404 })
      return new Response(readFileSync(resolve('apps/desktop/resources/shell', file)), { headers: { 'content-type': types[file] } })
    })
    nativeTheme.themeSource = 'light'
    const window = new BrowserWindow({ show: false, width: 960, height: 700,
      webPreferences: { offscreen: true, backgroundThrottling: false } })
    window.isVisible = () => true
    // Render the actual shell document offscreen. A child View attached to a hidden owner
    // may never receive a compositor frame when the host platform is Windows.
    const overlays = { create(_parent, preload) {
      const dialog = new BrowserWindow({ show: false, width: 960, height: 640, webPreferences: {
        preload, offscreen: true, backgroundThrottling: false, contextIsolation: true, sandbox: true
      } })
      return { webContents: dialog.webContents, focus() {}, loadURL: url => dialog.loadURL(url),
        isDestroyed: () => dialog.isDestroyed(), destroy: () => dialog.destroy() }
    } }
    const probe = exports.createUpdateProbe({ ipcMain, getWindow: () => window, overlays, preview: directory })
    try { await probe.captureLinuxFlow() }
    finally { probe.dispose(); window.destroy(); protocol.unhandle('dsh-app') }
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
}
