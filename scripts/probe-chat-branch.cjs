const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { createInterface } = require('node:readline')

async function checkChatBranch({ window, waitFor, remoteCall, sourceId, android = false }) {
  const contents = window.webContents
  const run = source => contents.executeJavaScript(source)
  const directory = resolve('build/chat-branch-check', android ? 'android-web' : 'desktop')
  mkdirSync(directory, { recursive: true })
  const productPage = android ? '.mobile-shell[data-mobile-panel="messages"][data-mobile-route="conversation"] .mobile-conversation-page'
    : '[data-navigation-id="messages"][aria-current="page"]'
  const navigation = android ? '.mobile-conversation-back' : '.conversation-main'
  const composer = '[data-composer-input][contenteditable="true"]'
  const branchButton = 'button[aria-label="在新对话中分支"]'
  const text = 'Synthetic branch source'
  const later = 'Synthetic source only'
  const branchState = { synthetic_branch_score: 7 }
  const laterState = { synthetic_branch_score: 99 }
  const writeState = state => remoteCall('eleckoiConversations/replaceVariableState', { conversationId: sourceId, stateJson: JSON.stringify(state) })
  const readState = async conversationId => JSON.parse((await remoteCall('eleckoiConversations/authorState', { conversationId })).currentVariableStateJson)
  const press = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  async function pressMessageAction(selector) {
    const point = await run(`(() => {
      const button = document.querySelector(${JSON.stringify(selector)})
      button.scrollIntoView({ block: 'center' })
      const rect = button.getBoundingClientRect()
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
    })()`)
    if (!contents.debugger.isAttached()) contents.debugger.attach('1.3')
    if (!android) await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
    await waitFor(`document.querySelector(${JSON.stringify(selector)})?.contains(document.elementFromPoint(${point.x}, ${point.y}))`,
      `Message action cannot be reached: ${selector}`)
    if (android) {
      await contents.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
      await contents.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } else {
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1 })
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', buttons: 0, clickCount: 1 })
    }
  }
  async function send(value) {
    await run(`document.querySelector(${JSON.stringify(composer)}).focus()`)
    await contents.insertText(value)
    await waitFor(`document.querySelector('button[aria-label="发送消息"]')?.disabled === false`, 'Send did not enable')
    await press('button[aria-label="发送消息"]')
    await waitFor(`document.body.innerText.includes(${JSON.stringify(value)}) && document.querySelectorAll('.chat-panel .message.theirs').length >= ${value === text ? 1 : 2}
      && !document.querySelector('button[aria-label="停止生成"]') && !document.body.innerText.includes('深度求索中')`, 'Synthetic turn did not settle')
  }
  await writeState(branchState)
  await send(text)
  await writeState(laterState)
  await send(later)
  const summaries = () => remoteCall('eleckoiConversations/list', {})
  const results = []
  for (const layout of ['roleplay', 'agent']) {
    const preferences = await remoteCall('eleckoiDisplayPreferences/read', {})
    await remoteCall('eleckoiDisplayPreferences/setChatDisplay', { chatDisplay: { ...preferences.chatDisplay, layout }, expectedRevision: preferences.revision })
    const panel = `.chat-panel.layout-${layout}`
    await waitFor(`Boolean(document.querySelector(${JSON.stringify(panel)}))`, `${layout} was not selected`)
    const first = `${panel} .message.theirs`
    if (layout === 'roleplay') await pressMessageAction(`${first} button[aria-label="更多"]`)
    const firstBranch = `${first} ${branchButton}`
    await waitFor(`Boolean(document.querySelector(${JSON.stringify(firstBranch)}))`, `${layout} has no Branch action`)
    await run(`(() => {
      window.__branchNavigationObserver?.disconnect()
      window.__branchOpenedNativeWorkspace = false
      window.__branchNavigationObserver = new MutationObserver(() => {
        if (document.querySelector('.main-window-shell.section-plugin, .mobile-shell[data-mobile-panel="conversation"]')) window.__branchOpenedNativeWorkspace = true
      })
      window.__branchNavigationObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-mobile-panel'], childList: true, subtree: true })
    })()`)
    await pressMessageAction(firstBranch)
    try {
      await waitFor(`Boolean(document.querySelector(${JSON.stringify(productPage)})) && Boolean(document.querySelector(${JSON.stringify(panel + ' .message.theirs')}))
        && Boolean(document.querySelector(${JSON.stringify(panel + ' ' + composer)})) && Boolean(document.querySelector(${JSON.stringify(navigation)}))
        && document.querySelector(${JSON.stringify(panel)}).innerText.includes(${JSON.stringify(text)})
        && !document.querySelector(${JSON.stringify(panel)}).innerText.includes(${JSON.stringify(later)})`, `${layout} left the product chat or lost its inherited reply`)
      await waitFor(`(() => {
        const reply = document.querySelector(${JSON.stringify(panel + ' .message.theirs .bubble')})
        const input = document.querySelector(${JSON.stringify(panel + ' ' + composer)})
        return [reply, input].every(node => {
          const rect = node?.getBoundingClientRect()
          return rect?.width > 0 && rect?.height > 0 && node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
            && node.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
        })
      })()`, `${layout} reply or composer was hidden after branching`)
      await run('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
    } finally {
      writeFileSync(join(directory, `${layout}.png`), (await contents.capturePage()).toPNG())
    }
    assert.equal(await run('window.__branchNavigationObserver.disconnect(); window.__branchOpenedNativeWorkspace'), false,
      `${layout} briefly opened the official workspace instead of staying on the product page`)
    const records = await summaries()
    const branch = records.find(row => row.id !== sourceId && row.title.includes('分支'))
    assert.ok(branch, 'Branch missing in product catalog')
    assert.notEqual(branch.runtimeSessionId, records.find(row => row.id === sourceId).runtimeSessionId)
    assert.deepEqual(await readState(branch.id), branchState)
    await press(`${panel} button[aria-label="扮演菜单"]`)
    await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some(node => node.textContent.trim() === '聊天记录')`, 'History entry not visible')
    await run(`[...document.querySelectorAll('[role="menuitem"]')].find(node => node.textContent.trim() === '聊天记录').click()`)
    await waitFor(`document.querySelectorAll('.history-item').length === 2 && Boolean(document.querySelector('.history-item.active'))`, 'Source and active branch were not both in history')
    await press('.history-item.active button[aria-label="删除这条记录"]')
    await waitFor(`[...document.querySelectorAll('[role="dialog"] button')].some(node => node.textContent.trim() === '确认删除')`, 'No delete confirmation')
    await run(`[...document.querySelectorAll('[role="dialog"] button')].find(node => node.textContent.trim() === '确认删除').click()`)
    await waitFor(`document.querySelectorAll('.history-item').length === 1 && Boolean(document.querySelector('.history-item.active'))`, 'Deleting the branch did not reselect history source')
    await press('.history-item.active .history-item-main')
    await waitFor(`document.querySelector(${JSON.stringify(panel)})?.innerText.includes(${JSON.stringify(later)})`, 'Source chat did not restore after branch deletion')
    assert.deepEqual((await summaries()).map(row => row.id), [sourceId])
    assert.deepEqual(await readState(sourceId), laterState)
    results.push(layout)
  }
  writeFileSync(join(directory, 'verified.json'), JSON.stringify({ layouts: results, inheritedReply: true, inheritedVariables: true, originalPreserved: true }, null, 2))
  console.log(`${android ? 'Android Web Client' : 'Desktop'} roleplay and Agent branch navigation, retained history, and deletion passed.`)
}

async function startAndroidHost({ root, modelSettings, initProfile, PROFILE_TEMPLATES }) {
  const { ELECKOI_ANDROID_BUNDLES } = await import('../apps/android-host/dist/index.mjs')
  const profile = join(root, 'home', 'profiles', 'android')
  initProfile(profile, [...PROFILE_TEMPLATES.web.bundles, ...ELECKOI_ANDROID_BUNDLES])
  writeFileSync(join(profile, 'cordis.patch.yml'), JSON.stringify(modelSettings))
  const config = join(root, 'runtime-config.json')
  writeFileSync(config, JSON.stringify({ schemaVersion: 1, runtimeDataRoot: join(root, 'data'), homeRoot: join(root, 'home'),
    workspaceRoot: join(root, 'workspace'), productDatabasePath: join(root, 'data', 'product.sqlite'),
    productMediaRoot: join(root, 'media'), resourceRoot: resolve('apps/desktop/resources/dsh') }))
  const child = spawn(process.execPath, [resolve('apps/android-host/dist/host.mjs'), '--config', config], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ELECKOI_SYNTHETIC_PROBE_KEY: 'synthetic-probe-key' },
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  })
  const exited = new Promise(done => child.once('exit', done))
  let diagnostic = ''
  child.stderr.on('data', data => { diagnostic += data })
  try {
    const url = await new Promise((done, fail) => {
      const readers = createInterface({ input: child.stdout })
      const timer = setTimeout(() => fail(new Error(`Android Host did not start: ${diagnostic}`)), 45_000)
      child.once('error', fail)
      child.once('exit', code => fail(new Error(`Android Host exited (${code}): ${diagnostic}`)))
      readers.on('line', line => {
        if (!line.startsWith('ELECKOI_HOST\t')) return
        const event = JSON.parse(line.slice('ELECKOI_HOST\t'.length))
        if (event.type === 'fatal') fail(new Error(event.message))
        if (event.type !== 'ready' && event.type !== 'fatal') return
        clearTimeout(timer)
        if (event.type === 'ready') done(event.url)
      })
      void exited.then(() => clearTimeout(timer))
    })
    const handshake = await fetch(url, { redirect: 'manual' })
    const cookie = handshake.headers.get('set-cookie')?.split(';', 1)[0]
    await handshake.body?.cancel()
    assert.ok(handshake.status === 303 && cookie, 'Android Host authentication failed')
    return {
      url,
      async remoteCall(method, args) {
        const origin = new URL(url).origin
        const response = await fetch(new URL(`/api/${method}`, url), { method: 'POST',
          headers: { cookie, origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'client-request', rpcId: 'eleckoi-android-branch', method, payload: { args } }) })
        const { result } = await response.json()
        assert.ok(response.ok && result.ok !== false, `${method}: ${JSON.stringify(result)}`)
        return result.value ?? result
      },
      async close() { child.stdin.write('{"type":"shutdown"}\n'); assert.equal(await exited, 0) },
    }
  } catch (error) {
    child.kill()
    throw error
  }
}

async function verifyAndroidWindow({ host, window }) {
  const { remoteCall } = host
  const characterId = 'synthetic-android-branch-character'
  await remoteCall('eleckoiCharacters/create', { character: { id: characterId, name: 'Synthetic Android character' } })
  const source = await remoteCall('eleckoiConversations/create', { input: { title: 'Android example', metadata: { characterId } } })
  await remoteCall('eleckoiConversationModels/select', { conversationId: source.conversation.id,
    selection: { provider: 'synthetic-native', model: 'example-model' } })
  const run = expression => window.webContents.executeJavaScript(expression)
  async function waitFor(expression, label) {
    const deadline = Date.now() + 35_000
    while (Date.now() < deadline) {
      if (await run(expression)) return
      await new Promise(done => setTimeout(done, 100))
    }
    throw new Error(`${label}: ${(await run('document.body.innerText')).slice(0, 1800)}`)
  }
  await window.loadURL(host.url)
  window.webContents.debugger.attach('1.3')
  await window.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true })
  await waitFor(`Boolean(document.querySelector('.mobile-message-open'))`, 'Android messages page did not open')
  await run(`document.querySelector('.mobile-message-open').click()`)
  await waitFor(`Boolean(document.querySelector('.mobile-conversation-page [data-composer-input]'))`, 'Android roleplay chat did not open')
  await checkChatBranch({ window, waitFor, remoteCall, sourceId: source.conversation.id, android: true })
}

module.exports = Object.assign(checkChatBranch, { startAndroidHost, verifyAndroidWindow })
