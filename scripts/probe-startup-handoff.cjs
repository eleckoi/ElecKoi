const assert = require('node:assert/strict')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { nativeImage, nativeTheme } = require('electron')

const folder = 'build/startup-handoff'
const boot = '[data-dsh-boot] [data-dsh-boot-spinner]'

module.exports = async function verifyStartupHandoff({ window, url, android }) {
  const contents = window.webContents
  const debuggerClient = contents.debugger
  const command = (name, params) => debuggerClient.sendCommand(name, params)
  const screenshot = async () => nativeImage.createFromBuffer(Buffer.from(
    (await command('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  const run = async expression => {
    const { result, exceptionDetails } = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(result.description ?? exceptionDetails.text)
    return result.value
  }
  const platform = android ? 'android-web' : 'windows'
  const home = android ? '.mobile-shell .mobile-root-page' : '.main-window-shell .official-navigation-rail-target'
  const failOnWait = async (read, name) => {
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      const result = await read()
      if (result) return result
      await new Promise(done => setTimeout(done, 40))
    }
    throw new Error(`${name}: ${await run('document.body?.innerText')}`)
  }
  mkdirSync(folder, { recursive: true })
  await window.loadURL('about:blank')
  debuggerClient.attach('1.3')
  const stylesheet = /\/eleckoi\/assets\/[^/]+\.css$/
  let heldCss
  let heldMobile
  let holdMobile
  debuggerClient.on('message', (_, method, { requestId, request } = {}) => {
    if (method !== 'Fetch.requestPaused') return
    if (stylesheet.test(request.url) && !heldCss) heldCss = requestId
    else if (holdMobile && request.url.endsWith('/eleckoi-page-mobile.js')) heldMobile = requestId
    else void command('Fetch.continueRequest', { requestId })
  })
  try {
    await command('Network.enable')
    await command('Network.setCacheDisabled', { cacheDisabled: true })
    await command('Fetch.enable', { patterns: [{ urlPattern: '*/eleckoi/assets/*' }] })
    for (const theme of ['light', 'dark']) {
      heldCss = undefined
      heldMobile = undefined
      holdMobile = android
      nativeTheme.themeSource = theme
      await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
      const loaded = window.loadURL(url)
      void loaded.catch(() => {})
      await failOnWait(() => heldCss, 'ElecKoi stylesheet request')
      await failOnWait(() => run('Boolean(document.querySelector("script[data-eleckoi-script]"))'), 'ElecKoi entry script request')
      const assertPending = () => run(`(() => {
        const spinner = document.querySelector(${JSON.stringify(boot)})
        if (!spinner?.getBoundingClientRect().width) throw new Error('Official spinner retired before the page was ready')
        if (document.querySelector('#eleckoi-root [role=status]')?.textContent.trim()) throw new Error('Product loading text appeared')
        if (document.querySelector(${JSON.stringify(home)})) throw new Error('Home rendered before the held asset arrived')
        if (window.__startupSpinner && window.__startupSpinner !== spinner) throw new Error('Official spinner was replaced')
        window.__startupSpinner = spinner
      })()`)
      await assertPending()
      const before = await screenshot()
      writeFileSync(join(folder, `${platform}-${theme}-boot.png`), before.toPNG())
      const measure = image => {
        const bitmap = image.toBitmap()
        const { width, height } = image.getSize()
        const index = (Math.floor(height * .75) * width + Math.floor(width * .75)) * 4
        return Array.from(bitmap.subarray(index, index + 3)).reverse()
      }
      const measuredFrames = []
      const inspectPaint = (_event, _rect, image) => measuredFrames.push(measure(image))
      contents.on('paint', inspectPaint)
      await run(`(() => {
        window.__startupGaps = []
        const inspect = () => {
          const spinner = document.querySelector(${JSON.stringify(boot)})
          const page = document.querySelector(${JSON.stringify(home)})
          if (!spinner?.getBoundingClientRect().width && !page?.getBoundingClientRect().width) window.__startupGaps.push('blank')
          if (document.querySelector('#eleckoi-root [role=status]')?.textContent.trim() && !page) window.__startupGaps.push('text placeholder')
          if (spinner || !page) requestAnimationFrame(inspect)
        }
        requestAnimationFrame(inspect)
      })()`)
      try {
        await command('Fetch.continueRequest', { requestId: heldCss })
        if (android) {
          await failOnWait(() => heldMobile, 'Android lazy page request')
          await assertPending()
          await command('Fetch.continueRequest', { requestId: heldMobile })
        }
        await loaded
        await failOnWait(() => run(`Boolean(document.querySelector(${JSON.stringify(home)})) && !document.querySelector('[data-dsh-boot]')`), 'Product home replaced the official spinner')
        await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        assert.deepEqual(await run('window.__startupGaps'), [], 'Startup displayed an empty frame or text placeholder')
        const after = await screenshot()
        writeFileSync(join(folder, `${platform}-${theme}-home.png`), after.toPNG())
        const frames = [measure(before), ...measuredFrames, measure(after)]
        assert.ok(measuredFrames.length > 0, 'No renderer paint frames recorded')
        if (theme === 'dark') assert.ok(frames.every(sample => sample.some(channel => channel < 200)), `Dark startup painted white: ${JSON.stringify(frames)}`)
        writeFileSync(join(folder, `${platform}-${theme}.json`), JSON.stringify({ frames }, null, 2))
        process.stdout.write(`${platform} ${theme}: official spinner, ready home and ${frames.length} sampled frames passed.\n`)
      } finally { contents.removeListener('paint', inspectPaint) }
    }
  } finally { debuggerClient.detach() }
}
