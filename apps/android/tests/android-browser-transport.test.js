import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { exportWorkspaceFiles } from '../../web/src/mobile/workspaceFileTransfers.js'

const facade = readFileSync(new URL('../app/src/main/assets/platform-facade.js', import.meta.url), 'utf8')
const cookieScript = readFileSync(new URL('../app/src/compat/assets/eleckoi-browser/cookies.js', import.meta.url), 'utf8')
const compatPage = readFileSync(new URL('../app/src/compat/assets/eleckoi-browser/page.js', import.meta.url), 'utf8')
const compatTransport = readFileSync(new URL('../app/src/compat/assets/eleckoi-browser/transport.js', import.meta.url), 'utf8')

function pageWithTransport(asyncTransport, url = 'http://127.0.0.1:31001/') {
  const dom = new JSDOM('<html><body></body></html>', { url, runScripts: 'outside-only', pretendToBeVisual: true })
  const calls = [], window = dom.window
  window.matchMedia = () => ({ matches: false })
  window.HTMLCanvasElement.prototype.getContext = () => ({ clearRect() {}, fillRect() {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }) })
  window.ElecKoiAndroidTransport = { invoke(method, json) {
    const args = JSON.parse(json); calls.push({ method, args })
    let result = null
    if (method === 'replyNotificationStatus') result = JSON.stringify({ enabled: true, allowed: false })
    if (method === 'setReplyNotifications') result = JSON.stringify({ enabled: args[0], allowed: false })
    if (method === 'backgroundRunStatus') result = JSON.stringify({ batteryExempt: false, backgroundRestricted: false, enhancedEnabled: false, overlayAllowed: false })
    if (method === 'systemPermissionStatus') result = JSON.stringify({ microphone: false, notifications: true, overlay: false })
    if (method === 'setEnhancedBackground') result = JSON.stringify({ batteryExempt: false, backgroundRestricted: false, enhancedEnabled: args[0], overlayAllowed: false })
    if (method === 'beginFile') result = JSON.stringify({ success: true, result: 'synthetic-transfer' })
    if (['writeFile', 'finishFile', 'abortFile'].includes(method)) result = JSON.stringify({ success: true, result: '' })
    if (method === 'finishFile') queueMicrotask(() => window.dispatchEvent(new window.CustomEvent('eleckoi:platform-result', {
      detail: { id: calls.find(call => call.method === 'beginFile').args[0], success: true, result: 'content://synthetic/output' }
    })))
    const reply = JSON.stringify({ success: true, result })
    return asyncTransport ? Promise.resolve(reply) : reply
  } }
  window.eval(facade)
  return { dom, window, calls }
}

describe.each([false, true])('shared Android facade with asynchronous transport=%s', asyncTransport => {
  it('sends only the Host route to the system picker and waits for cancellation', async () => {
    const { dom, window, calls } = pageWithTransport(asyncTransport)
    try {
      const path = '/api/eleckoi/character-export?id=test&format=png'
      const saving = window.ElecKoiPlatform.saveCharacterFile('test.png', path, 'image/png')
      await Promise.resolve()
      expect(calls).toEqual([{ method: 'saveCharacterFile', args: [expect.any(String), 'test.png', path, 'image/png'] }])
      window.dispatchEvent(new window.CustomEvent('eleckoi:platform-result', {
        detail: { id: calls[0].args[0], success: true, result: 'cancelled' }
      }))
      await expect(saving).resolves.toMatchObject({ cancelled: true })
    } finally { dom.window.close() }
  })
  it('passes the exact task id only when restarting an Android update', async () => {
    const { dom, window, calls } = pageWithTransport(asyncTransport)
    try {
      for (const task of [undefined, '9007199254740993']) {
        const result = window.ElecKoiPlatform.updates.download(task)
        await Promise.resolve()
        const { method, args } = calls.at(-1)
        expect(method).toBe('downloadUpdate')
        expect(args[1]).toBe(task ?? null)
        window.dispatchEvent(new window.CustomEvent('eleckoi:platform-result', {
          detail: { id: args[0], success: true, result: { phase: 'downloading' } }
        }))
        expect((await result).phase).toBe('downloading')
      }
    } finally { dom.window.close() }
  })
  it('reads system permission status and opens each native permission independently', async () => {
    const { dom, window, calls } = pageWithTransport(asyncTransport)
    try {
      const permissions = window.ElecKoiPlatform.systemPermissions
      expect(await permissions.status()).toEqual({ microphone: false, notifications: true, overlay: false })
      for (const permission of ['microphone', 'notifications', 'overlay']) await permissions.settings(permission)
      expect(calls).toEqual([
        { method: 'systemPermissionStatus', args: [] },
        { method: 'openSystemPermission', args: ['microphone'] },
        { method: 'openSystemPermission', args: ['notifications'] },
        { method: 'openSystemPermission', args: ['overlay'] },
      ])
    } finally { dom.window.close() }
  })
  it('keeps background preference changes separate from user-owned system permission settings', async () => {
    const { dom, window, calls } = pageWithTransport(asyncTransport)
    try {
      expect((await window.ElecKoiPlatform.backgroundRun.status()).enhancedEnabled).toBe(false)
      expect((await window.ElecKoiPlatform.backgroundRun.setEnhanced(true)).overlayAllowed).toBe(false)
      await window.ElecKoiPlatform.backgroundRun.settings('battery')
      await window.ElecKoiPlatform.backgroundRun.settings('overlay')
      expect(calls.slice(-2)).toEqual([{ method: 'backgroundRunSettings', args: ['battery'] }, { method: 'backgroundRunSettings', args: ['overlay'] }])
    } finally { dom.window.close() }
  })
  it('reads and saves native notification preferences with both browser transports', async () => {
    const { dom, window, calls } = pageWithTransport(asyncTransport)
    try {
      expect(await window.ElecKoiPlatform.replyNotifications.status()).toEqual({ enabled: true, allowed: false })
      expect(await window.ElecKoiPlatform.replyNotifications.setEnabled(false)).toEqual({ enabled: false, allowed: false })
      await window.ElecKoiPlatform.replyNotifications.settings()
      expect(calls.slice(-3)).toEqual([
        { method: 'replyNotificationStatus', args: [] }, { method: 'setReplyNotifications', args: [false] }, { method: 'notificationSettings', args: [] },
      ])
    } finally { dom.window.close() }
  })
  it('resizes the Android layout viewport for the keyboard and preserves existing viewport options', async () => {
    const { dom, window } = pageWithTransport(asyncTransport)
    try {
      expect(window.document.documentElement.hasAttribute('data-eleckoi-browser')).toBe(false)
      const viewport = window.document.createElement('meta')
      viewport.name = 'viewport'; viewport.content = 'width=device-width, initial-scale=1.25, interactive-widget=resizes-visual'
      window.document.head.append(viewport)
      window.document.dispatchEvent(new window.Event('DOMContentLoaded'))
      expect(viewport.content).toBe('width=device-width, initial-scale=1.25, interactive-widget=resizes-content')
      expect(window.document.querySelectorAll('meta[name="viewport"]')).toHaveLength(1)
    } finally { window.close() }
  })
  it('returns the selected plugin package, cancellation and validation failures through the same picker', async () => {
    const { dom, window, calls } = pageWithTransport(asyncTransport)
    try {
      const pick = async (success, result) => {
        const pending = window.ElecKoiPlatform.pickPluginArchive()
        await Promise.resolve()
        const { method, args: [id] } = calls.at(-1)
        expect(method).toBe('pickPluginArchive')
        window.dispatchEvent(new window.CustomEvent('eleckoi:platform-result', { detail: { id, success, result } }))
        return pending
      }
      const archive = { name: '本地插件.tar.gz', path: '/app/private/plugin-imports/content.tar.gz' }
      await expect(pick(true, archive)).resolves.toEqual(archive)
      await expect(pick(true, 'cancelled')).resolves.toBeNull()
      await expect(pick(false, 'unsupported-plugin-archive')).rejects.toThrow('unsupported-plugin-archive')
    } finally { dom.window.close() }
  })
  it.each(['http://127.0.0.1:31001/', 'http://localhost:31002/'])('streams an export and awaits native save on %s', async url => {
    const { dom, window, calls } = pageWithTransport(asyncTransport, url)
    let read = false
    try {
      const blob = { type: 'text/plain', stream: () => ({ getReader: () => ({
        read: async () => read ? { done: true } : (read = true, { done: false, value: new Uint8Array([65, 66]) }),
        releaseLock() {}
      }) }) }
      expect(await window.ElecKoiPlatform.saveBlob('synthetic.txt', blob)).toEqual({ result: 'content://synthetic/output', cancelled: false })
      const writes = calls.filter(call => ['beginFile', 'writeFile', 'finishFile'].includes(call.method))
      expect(writes.map(call => call.method)).toEqual(['beginFile', 'writeFile', 'finishFile'])
      expect(writes[1].args).toEqual(['synthetic-transfer', 'QUI='])
    } finally { dom.window.close() }
  })
  it('requests workspace bytes as Android saves them and discards an unfinished export', async () => {
    const { dom, window, calls } = pageWithTransport(asyncTransport)
    try {
      const exportWith = complete => {
        let demand = 0
        const model = { exportWorkspaceFiles: () => ({
          send(value) { expect(value).toBe(true); demand++ },
          dispose() {},
          async *[Symbol.asyncIterator]() {
            expect(demand).toBe(0)
            yield { kind: 'file', name: 'workspace.zip', mime: 'application/zip' }
            expect(demand).toBe(1)
            yield { kind: 'chunk', data: 'QUI=' }
            expect(demand).toBe(2)
            expect(calls.at(-1)).toEqual({ method: 'writeFile', args: ['synthetic-transfer', 'QUI='] })
            if (complete) yield { kind: 'complete' }
          }
        }) }
        return exportWorkspaceFiles(model, 'synthetic-session', [], [], window.ElecKoiPlatform, new AbortController().signal)
      }
      await expect(exportWith(true)).resolves.toMatchObject({ result: 'content://synthetic/output', cancelled: false })
      expect(calls.map(call => call.method)).toEqual(['beginFile', 'writeFile', 'finishFile'])
      calls.length = 0
      await expect(exportWith(false)).rejects.toMatchObject({ message: 'Workspace export ended before completing the file' })
      expect(calls.map(call => call.method)).toEqual(['beginFile', 'writeFile', 'abortFile'])
    } finally { dom.window.close() }
  })
  it('respects the page navigation guard and updates only supported platform attributes', () => {
    const { dom, window } = pageWithTransport(asyncTransport)
    try {
      window.addEventListener('eleckoi:platform-back', event => event.preventDefault(), { once: true })
      expect(window.ElecKoiPlatform.browserCommand({ type: 'back', payload: {} })).toBe(true)
      expect(window.ElecKoiPlatform.browserCommand({ type: 'back', payload: {} })).toBe(false)
      window.ElecKoiPlatform.browserCommand({ type: 'attribute', payload: { name: 'data-eleckoi-ime-visible', value: true } })
      expect(window.document.documentElement.hasAttribute('data-eleckoi-ime-visible')).toBe(true)
      expect(() => window.ElecKoiPlatform.browserCommand({ type: 'attribute', payload: { name: 'onclick', value: true } })).toThrow('Unsupported')
    } finally { dom.window.close() }
  })
})

it('the bundled browser identifies its build explicitly without classifying the device', () => {
  const dom = new JSDOM('', { url: 'http://127.0.0.1:31001/', runScripts: 'outside-only' })
  try {
    dom.window.eval(compatPage)
    expect(dom.window.document.documentElement.getAttribute('data-eleckoi-browser')).toBe('compat')
  } finally { dom.window.close() }
})

it('reconnects the bundled page port after disconnect and resends readiness without replaying commands', async () => {
  const dom = new JSDOM('', { url: 'http://127.0.0.1:31001/', runScripts: 'outside-only' })
  const { window } = dom
  const ports = [], forwarded = []
  window.postMessage = value => forwarded.push(value)
  window.browser = { runtime: { connectNative: () => {
    const handlers = {}, messages = []
    const port = {
      onDisconnect: { addListener: fn => { handlers.disconnect = fn } },
      onMessage: { addListener: fn => { handlers.message = fn } },
      disconnect: () => handlers.disconnect(),
      postMessage: value => messages.push(value),
    }
    ports.push({ handlers, messages })
    return port
  } } }
  try {
    await new Promise(resolve => window.addEventListener('load', resolve, { once: true }))
    window.eval(compatTransport)
    expect(ports[0].messages).toEqual([{ ready: true }])
    ports[0].handlers.disconnect()
    ports[0].handlers.message({ id: 'obsolete-back', command: { type: 'back' } })
    await new Promise(resolve => window.setTimeout(resolve, 300))
    expect(ports).toHaveLength(2)
    expect(ports[1].messages).toEqual([{ ready: true }])
    expect(forwarded).toEqual([])
    ports[1].handlers.message({ id: 'current-back', command: { type: 'back' } })
    expect(forwarded.map(value => value.id)).toEqual(['current-back'])
    window.dispatchEvent(new window.Event('pagehide'))
    window.dispatchEvent(new window.Event('pageshow'))
    expect(ports[2].messages).toEqual([{ ready: true }])
  } finally { window.close() }
})

it('does not deliver a stale Android Back gesture after the native request expires', () => {
  const dom = new JSDOM('', { url: 'http://127.0.0.1:31001/', runScripts: 'outside-only' })
  const { window } = dom
  const calls = [], replies = []
  window.postMessage = message => replies.push(message)
  try {
    window.eval(compatPage)
    window.ElecKoiPlatform = { browserCommand: command => { calls.push(command.type); return true } }
    const send = (id, deadline) => window.dispatchEvent(new window.MessageEvent('message', {
      origin: window.location.origin, source: window,
      data: { type: 'eleckoi:gecko-command', id, deadline, command: { type: 'back' } },
    }))
    send('stale', Date.now() - 1)
    send('fresh', Date.now() + 10_000)
    expect(calls).toEqual(['back'])
    expect(replies.find(message => message.type === 'eleckoi:gecko-command-result')).toMatchObject({ id: 'fresh', success: true, result: true })
    expect(replies.some(message => message.id === 'stale' || message.entry?.id === 'stale')).toBe(false)
  } finally { window.close() }
})

it('the bundled cookie transport preserves plugin cookies and rejects foreign origins', async () => {
  const dom = new JSDOM('', { runScripts: 'outside-only' })
  let handler
  const responses = [], cookies = new Map([['plugin', 'keep']])
  dom.window.browser = {
    runtime: { connectNative: () => ({ onDisconnect: { addListener() {} }, onMessage: { addListener(fn) { handler = fn } }, postMessage(value) { responses.push(value) } }) },
    cookies: {
      getAll: async () => [...cookies].map(([name, value]) => ({ name, value })),
      set: async value => { cookies.set(value.name, value.value); return value },
      remove: async value => { cookies.delete(value.name) }
    }
  }
  try {
    dom.window.eval(cookieScript)
    const name = 'dsh-auth-' + 'a'.repeat(43)
    await handler({ id: 'set', operation: 'set', url: 'http://127.0.0.1:31001/', header: `${name}=synthetic; Path=/; HttpOnly; SameSite=Strict` })
    await handler({ id: 'get', operation: 'get', url: 'http://127.0.0.1:31001/' })
    expect(responses[1].result).toContain('plugin=keep')
    expect(responses[1].result).toContain(`${name}=synthetic`)
    await handler({ id: 'foreign', operation: 'get', url: 'https://example.invalid/' })
    expect(responses[2].success).toBe(false)
    const computer = 'http://localhost:31002/'
    await handler({ id: 'download', operation: 'get', url: computer })
    await handler({ id: 'install', operation: 'set', url: computer, header: `${name}=unexpected` })
    expect(responses[3].success).toBe(true)
    expect(responses[4].success).toBe(false)
    expect(cookies.get(name)).toBe('synthetic')
    expect(cookies.get('plugin')).toBe('keep')
  } finally { dom.window.close() }
})
