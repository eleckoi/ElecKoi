const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
let origin, pending, balanceReads = 0, toppedUp = false
exports.config = url => {
  origin = url
  // Keep both authorization and the account-only model listing on the isolated server.
  return [
    { id: 'deepseek-account', config: { platformOrigin: origin, harnessOrigin: origin, inferenceOrigin: origin, allowLoopbackHttp: true } },
    { id: 'llm-deepseek-account', config: { baseURL: origin } },
  ]
}
exports.respond = (request, response) => {
  const path = request.url.split('?')[0]
  if (path.startsWith('/v1/')) return false
  if (path === '/models') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ data: [{ id: 'deepseek-flash', api_capabilities: { anthropic_messages: {} } }] }))
    return true
  }
  if (path === '/avatar') throw Error('DeepSeek avatar must not be fetched')
  let text = ''
  request.setEncoding('utf8')
  request.on('data', s => { text += s })
  request.on('end', () => {
    let data = {}
    const user = { id: 'isolated-user', email: 'test@example.invalid', id_profile: { name: 'External name', picture: origin + '/avatar' } }
    if (path.endsWith('/notifications/list')) data = { notifications: [], next_poll_after: 3600 }
    if (path.endsWith('/current')) data = user
    if (path.endsWith('/get_user_summary')) {
      ++balanceReads
      data = { normal_wallets: [{ currency: 'CNY', balance: !toppedUp ? '9.79' : '12.34' }],
        bonus_wallets: [{ currency: 'CNY', balance: !toppedUp ? '0' : '0.55' }] }
    }
    if (path.endsWith('/auth_init')) {
      pending = JSON.parse(text)
      data = { authorize_id: 'probe', authorize_url: origin + '/dsh/authorize', expires_in: 90 }
    }
    if (path.endsWith('/auth_exchange')) data = { user, token: 'isolated-probe', authorized_url: origin + '/dsh/authorized' }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ code: 0, data: { biz_code: 0, biz_data: data } }))
  })
  return true
}
exports.verify = async (win, android, remoteCall) => {
  const auxiliaryModel = async () => {
    const settings = await remoteCall('settings/describe', {})
    return settings.namespaces.find(row => row.ns === 'auxiliary-model').value.model
  }
  const accountAvailable = async () => {
    const catalog = await remoteCall('models/catalog', {})
    return catalog.groups.some(group => group.id === 'deepseek-account' && group.models.length > 0)
  }
  const checkAvailability = async expected => {
    // The account stream and the model-directory invalidation arrive independently.
    const end = Date.now() + 8000
    do {
      if (await accountAvailable() === expected) return
      await delay(200)
    } while (Date.now() < end)
    assert.fail(`DeepSeek account route availability did not become ${expected}`)
  }
  const wc = win.webContents
  const page = expr => wc.executeJavaScript(expr, true)
  const wait = async expr => {
    const end = Date.now() + 12000
    do {
      if (await page(expr)) return
      await delay(100)
    } while (Date.now() < end)
    console.error(await page("Array.from(document.querySelectorAll('[role=alert]'),e=>e.innerText)"))
    throw Error(expr)
  }
  const click = (query, labels) => wait(`(() => {
    const b = [...document.querySelectorAll('${query}')].find(e=>e.getClientRects().length && !e.disabled && (!${!!labels} || ${JSON.stringify(labels || [])}.some(l=>e.ariaLabel===l || e.innerText.trim()===l)))
    if (!b) return false
    b.click()
    return true
  })()`)
  if (android) win.setContentSize(320, 680)
  const opened = []
  wc.setWindowOpenHandler(({ url }) => { opened.push(url); return { action: 'deny' } })
  if (android) {
    await page("window.probeUrls = []; window.ElecKoiPlatform = { openExternal(url) { window.probeUrls.push(url) } }; true")
    await click('button', ['打开侧边栏','Open sidebar'])
    await click('.mobile-drawer button', ['设置','打开设置','Settings','Open settings'])
    await click('.mobile-settings-row', ['用户资料','Profile','User profile'])
  } else await click('button', ['打开用户资料设置','Open profile settings','Open user profile settings'])
  await wait("!!document.querySelector('.ek-deepseek-account button')")
  // Wait for the mobile route transition before asserting the final layout.
  const fits = selector => wait(`(() => {
    const nodes = [...document.querySelectorAll('${selector}')]
    return nodes.length > 0 && nodes.every(e => {
      const rect = e.getBoundingClientRect()
      return rect.left >= -1 && rect.right <= innerWidth + 1 && e.scrollWidth <= e.clientWidth + 1
    })
  })()`)
  const profile = () => page(`[
    document.querySelector('input[aria-label="名字"]').value,
    document.querySelector('.mobile-profile-avatar .avatar,.sd-profile-avatar .avatar').outerHTML
  ]`)
  await wait("document.querySelector('.ek-deepseek-account')?.innerText.includes('DeepSeek 账号')")
  const inspectButton = async () => {
    await fits('.ek-account-header, .ek-account-header button')
    const [width, height, padding] = await page(`(() => {
      const button = document.querySelector('.ek-account-header button')
      return [button.offsetWidth, button.offsetHeight, parseFloat(getComputedStyle(button).paddingInlineStart)]
    })()`)
    assert(width >= 76 && height >= (android ? 44 : 32) && padding >= 14, `Account button ${width}x${height} padding ${padding}`)
  }
  if (!android) {
    await wait(`(() => {
      const input = document.querySelector('.sd-name-field input').getBoundingClientRect()
      const card = document.querySelector('.ek-deepseek-account').getBoundingClientRect()
      return Math.abs(input.left-card.left)<1 && Math.abs(input.right-card.right)<1
    })()`)
  }
  await inspectButton()
  const before = await profile()
  await checkAvailability(false)
  const login = async expected => {
    await click('.ek-deepseek-account button')
    await wait("[...document.querySelectorAll('[role=dialog] button')].some(b=>b.innerText==='复制登录链接' && !b.disabled)")
    await fits('[role=dialog],.ek-deepseek-account,[role=dialog] button')
    if (android) await wait(`window.probeUrls.length >= ${expected}`)
    else for (let i = 0; i < 60 && opened.length < expected; ++i) await delay(100)
    const urls = android ? await page('window.probeUrls') : opened
    assert.equal(urls.length, expected)
    if (android) assert.equal(opened.length, 0)
    const target = new URL(urls.at(-1))
    assert.equal(target.origin, origin)
    assert.equal(target.pathname, '/dsh/authorize')
  }
  await login(1)
  await click('[role="dialog"] button', ['取消'])
  await wait("!document.querySelector('[role=dialog]')")
  assert.deepEqual(await profile(), before)
  await login(2)
  const callback = new URL(pending.redirect_uri)
  assert.equal(callback.hostname, '127.0.0.1')
  assert.equal(callback.pathname, '/oauth/callback')
  callback.searchParams.set('code', 'probe')
  callback.searchParams.set('state', pending.state)
  const result = await fetch(callback, { redirect: 'manual' })
  assert.equal(pending.login_source, android ? 'web' : 'desktop')
  await result.body?.cancel()
  assert.equal(result.status, 302)
  await wait("document.querySelector('.ek-deepseek-account button')?.innerText.includes('退出')")
  assert.deepEqual(await profile(), before)
  await checkAvailability(true)
  await wait("document.querySelector('[data-ek-balance]')?.innerText.includes('¥9.79')")
  await inspectButton()
  await fits('[data-ek-balance], [data-ek-balance] a')
  assert.equal(balanceReads, 1)
  assert(!await page("document.querySelector('[data-ek-balance]').innerText.includes('赠金余额')"))
  for (const [i, name] of ['查询用量','充值'].entries()) {
    await click('[data-ek-balance] a', [name])
    const count = i + 3
    if (android) await wait(`window.probeUrls.length >= ${count}`)
    else for (let j = 0; j < 60 && opened.length < count; ++j) await delay(100)
    const urls = android ? await page('window.probeUrls') : opened
    assert.equal(urls.at(-1), origin + (i ? '/top_up' : '/usage'))
  }
  toppedUp = true
  await page("window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('focus'))")
  await wait("document.querySelector('[data-ek-balance]')?.innerText.includes('¥12.34')")
  assert(await page("document.querySelector('[data-ek-balance]').innerText.includes('¥0.55')"))
  assert.equal(balanceReads, 2)
  await click('.ek-deepseek-account button')
  await wait("document.querySelector('[role=dialog]')?.innerText.includes('退出登录')")
  assert(!await page("document.body.innerText.includes('欢迎使用 DeepSeek Harness')"))
  await fits('[role=dialog],.ek-deepseek-account,[role=dialog] button')
  await click('[role="dialog"] button', ['退出登录','退出'])
  await wait("document.querySelector('.ek-deepseek-account button')?.innerText.trim()==='登录'")
  assert.deepEqual(await profile(), before)
  await checkAvailability(false)
  assert(!await page("!!document.querySelector('[data-ek-balance]')"))
  if (android) await click('.mobile-header button')
  const aux = () => click(android ? '.mobile-settings-row' : '.app-settings-sidebar nav button', ['辅助模型','Auxiliary models'])
  await aux()
  await wait("!!document.querySelector('[data-ek-auxiliary] button')")
  const trigger = '[data-ek-auxiliary] button[aria-haspopup=menu]'
  await fits('[data-ek-auxiliary], [data-ek-auxiliary] button')
  await click(trigger)
  await wait("document.body.innerText.includes('example-model')")
  await fits('[role=menu]')
  await wait(`(() => {
    const option = [...document.querySelectorAll('[role^=menuitem], [role=option]')].find(e=>e.innerText.includes('example-model'))
    if (!option) return false
    option.click()
    return true
  })()`)
  const saved = `document.querySelector('${trigger}')?.innerText.includes('example-model') && !document.querySelector('${trigger}').disabled`
  await wait(saved)
  assert.deepEqual(await auxiliaryModel(), { provider: 'synthetic-native', model: 'example-model' })
  if (android) await click('.mobile-header button')
  else await click('.app-settings-sidebar nav button', ['用户资料'])
  await wait("!document.querySelector('[data-ek-auxiliary]')")
  await aux()
  await wait(saved)
  await fits('[data-ek-auxiliary], [data-ek-auxiliary] button')
  await click(trigger)
  await wait(`(() => {
    const option = [...document.querySelectorAll('[role^=menuitem], [role=option]')].find(e=>e.innerText.startsWith('自动'))
    if (!option) return false
    option.click()
    return true
  })()`)
  await wait(`document.querySelector('${trigger}')?.innerText==='自动' && !document.querySelector('${trigger}').disabled`)
  assert.equal(await auxiliaryModel(), 'automatic')
  if (!android) {
    let reference
    for (const [id, selector, row] of [
      ['presets', '.preset-home-sidebar', '.preset-group-heading'],
      ['character', '.character-home-sidebar', '.character-home-sidebar-heading'],
      ['model', '.model-config-sidebar', '.model-group-row'],
    ]) {
      await click(`[data-navigation-id="${id}"]`)
      await wait(`!!document.querySelector('${selector} ${row}')`)
      const layout = await page(`(async () => {
        const sidebar = document.querySelector('${selector}')
        await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const origin = sidebar.getBoundingClientRect()
        const header = sidebar.querySelector('.sidebar-section-controls').getBoundingClientRect()
        const first = sidebar.querySelector('${row}').getBoundingClientRect()
        const arrow = sidebar.querySelector('${row} :is(.character-group-toggle,.model-group-toggle)').getBoundingClientRect()
        return [header.top - origin.top, header.height, first.top - header.bottom, first.height, arrow.left - origin.left]
      })()`)
      if (id === 'presets') reference = layout
      else assert.deepEqual(layout, reference, `${id} sidebar should align with presets`)
    }
  }
  console.log('Account and auxiliary settings passed', android ? 'Android' : 'desktop')
}
