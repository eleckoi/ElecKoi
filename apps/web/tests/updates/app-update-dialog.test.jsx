// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AppUpdateController as ProductAppUpdateController } from '../../src/modules/updates/components/AppUpdateController.jsx'
import { WithOfficialMarkdown } from '../helpers/officialMarkdown.jsx'
import { useAppUpdates } from '../../src/modules/updates/hooks/useAppUpdates.js'
import { AboutSettings } from '../../src/modules/settings/components/AboutSettings.jsx'

let root, host
function AppUpdateController(props) {
  return <WithOfficialMarkdown><ProductAppUpdateController {...props} /></WithOfficialMarkdown>
}
beforeEach(() => {
  vi.stubGlobal('React', React)
  vi.stubGlobal('__ELECKOI_CLIENT_PLATFORM__', { kind: 'android' })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('requestAnimationFrame', callback => setTimeout(callback, 0))
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

function UpdateSettings() {
  const updates = useAppUpdates()
  return <><AboutSettings updates={updates} /><AppUpdateController updates={updates} /></>
}

function connectUpdateService(status) {
  let listener
  const service = {
    status: vi.fn(async () => status),
    subscribe: vi.fn(callback => { listener = callback; return () => { listener = undefined } }),
    check: vi.fn(async () => status),
    download: vi.fn(),
    install: vi.fn(async () => ({ accepted: true }))
  }
  if (globalThis.__ELECKOI_CLIENT_PLATFORM__?.kind === 'android') vi.stubGlobal('ElecKoiPlatform', { updates: service })
  else vi.stubGlobal('dshDesktop', { updates: service })
  return { service, publish(next) { status = next; listener?.(next) } }
}

it.each(['android'])('reopens a dismissed version on %s from About and after another manual check without reopening on background notifications', async platform => {
  vi.stubGlobal('__ELECKOI_CLIENT_PLATFORM__', { kind: platform })
  const available = { phase: 'available', currentVersion: '0.2.12', availableVersion: '0.2.13' }
  const bridge = connectUpdateService({ phase: 'idle', currentVersion: '0.2.12' })
  bridge.service.check.mockImplementation(async () => {
    bridge.publish({ ...available, phase: 'checking' })
    bridge.publish(available)
    return available
  })
  await act(async () => root.render(<UpdateSettings />))
  const aboutButton = () => document.querySelector('.about-update-button')
  const close = async () => act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
  await act(async () => aboutButton().click())
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  await close()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  await act(async () => bridge.publish({ ...available }))
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  await act(async () => aboutButton().click())
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  await close()
  // An explicit check can return the same release again after the checking state.
  await act(async () => bridge.publish({ phase: 'idle', currentVersion: '0.2.12' }))
  await act(async () => aboutButton().click())
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
})

it.each(['android'].flatMap(platform => ['downloading', 'verifying', 'ready', 'error'].map(phase => [platform, phase])))('reopens hidden %s %s controls from About without starting another update operation', async (platform, phase) => {
  vi.stubGlobal('__ELECKOI_CLIENT_PLATFORM__', { kind: platform })
  const { service } = connectUpdateService({ phase, currentVersion: '0.2.12', availableVersion: '0.2.13', failedOperation: phase === 'error' ? 'download' : undefined })
  await act(async () => root.render(<UpdateSettings />))
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  const button = document.querySelector('.about-update-button')
  expect(button.disabled).toBe(false)
  await act(async () => button.click())
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  expect(service.check).not.toHaveBeenCalled()
  expect(service.download).not.toHaveBeenCalled()
  expect(service.install).not.toHaveBeenCalled()
})

it('downloads in the app and shows a system installation action after verification', async () => {
  vi.stubGlobal('__ELECKOI_CLIENT_PLATFORM__',{kind:'android'});
  const updates={status:{phase:'available',availableVersion:'0.2.9',currentVersion:'0.2.8',releaseUrl:'https://github.com/eleckoi/ElecKoi/releases/tag/android-v0.2.9'},download:vi.fn(),install:vi.fn()};
  await act(async () => root.render(<AppUpdateController updates={updates} />));
  expect(document.querySelector('a')).toBeNull();
  const primary = () => document.querySelector('.product-dialog-actions button:last-child');
  expect(primary().textContent).toBe('下载更新');
  await act(async () => document.querySelector('.product-dialog-actions button:last-child').click());
  expect(updates.download).toHaveBeenCalledOnce(); expect(updates.install).not.toHaveBeenCalled();
  updates.status={...updates.status,phase:'ready'};
  await act(async () => root.render(<AppUpdateController updates={updates} />));
  expect(primary().textContent).toBe('安装更新');
  await act(async () => primary().click());
  expect(updates.install).toHaveBeenCalledOnce();
  updates.status={...updates.status,phase:'error',failedOperation:'check',manualCheck:false,message:'合成网络错误'};
  await act(async () => root.render(<AppUpdateController updates={updates} />));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
})

it('keeps a background download hidden and reopens it with its latest network status', async () => {
  const available = { phase: 'available', currentVersion: '0.2.12', availableVersion: '0.2.13' }
  const bridge = connectUpdateService(available)
  const progress = { ...available, phase: 'downloading', progress: { percent: 46 } }
  bridge.service.download.mockImplementation(async () => { bridge.publish(progress); return progress })
  await act(async () => root.render(<UpdateSettings />))
  await act(async () => document.querySelector('.product-dialog-actions button:last-child').click())
  await act(async () => document.querySelector('.product-dialog-actions button:first-child').click())
  const waiting = { ...progress, message: '等待网络连接，下载将自动继续。' }
  await act(async () => bridge.publish(waiting))
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  await act(async () => document.querySelector('.about-update-button').click())
  expect(document.querySelector('.app-update-status').textContent).toBe(waiting.message)
  expect(document.querySelector('.app-update-status').closest('[role="dialog"]').querySelector('[role="progressbar"]').getAttribute('aria-valuenow')).toBe('46')
  await act(async () => bridge.publish({ ...progress, phase: 'verifying' }))
  expect(document.querySelector('[role="progressbar"]')).toBeNull()
  expect(bridge.service.download).toHaveBeenCalledOnce()
})

it('restarts a stalled download at zero, recovers from a rejected request and uses the new task next time', async () => {
  const stalled = { phase: 'downloading', downloadId: '18', currentVersion: '1', availableVersion: '2', message: '等待网络连接。' }
  const bridge = connectUpdateService(stalled)
  await act(async () => root.render(<UpdateSettings />))
  const retry = () => document.querySelector('.product-dialog-actions button:last-child')
  expect(retry().textContent).toBe('重新下载')
  expect(document.querySelector('[role="progressbar"]').getAttribute('aria-valuenow')).toBe('0')
  let rejectStart
  bridge.service.download.mockImplementationOnce(() => new Promise((resolve, reject) => { rejectStart = reject }))
  await act(async () => retry().click())
  expect(retry().disabled).toBe(true)
  await act(async () => rejectStart(new Error('系统拒绝下载')))
  expect(retry().disabled).toBe(false)
  expect(document.querySelector('.app-update-error')).not.toBeNull()
  const restarted = { ...stalled, downloadId: '19', message: null }
  let finish
  bridge.service.download.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await act(async () => retry().click())
  expect(bridge.service.download).toHaveBeenLastCalledWith('18')
  await act(async () => bridge.publish(restarted))
  expect(retry().disabled).toBe(false)
  expect(document.querySelector('.app-update-error')).toBeNull()
  bridge.service.download.mockResolvedValue({ ...restarted, downloadId: '20' })
  await act(async () => retry().click())
  expect(bridge.service.download).toHaveBeenLastCalledWith('19')
  await act(async () => finish(restarted))
  await act(async () => retry().click())
  expect(bridge.service.download).toHaveBeenLastCalledWith('20')
  await act(async () => bridge.publish({ ...stalled, phase: 'verifying' }))
  expect(document.querySelector('.product-dialog-actions').textContent).toBe('隐藏')
})

it('updates only the Android progress bar and opens the hidden dialog on notification tap', async () => {
  const status = { phase: 'downloading', downloadId: '77', currentVersion: '1', availableVersion: '2', releaseNotes: '## 更新说明' }
  const bridge = connectUpdateService(status)
  let renders = 0
  function Shell() {
    renders++
    return <AppUpdateController updates={useAppUpdates()} />
  }
  await act(async () => root.render(<Shell />))
  const notes = document.querySelector('.app-update-notes-section')
  const bar = document.querySelector('[role="progressbar"]')
  expect(bar.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  notes.scrollTop = 75
  notes.focus()
  const initial = renders
  for (let i = 1; i <= 20; i++) {
    await act(async () => bridge.publish({ type: 'downloadProgress', downloadId: '77', progress: { percent: i / 10 } }))
  }
  expect(renders).toBe(initial)
  await act(async () => bridge.publish({ type: 'downloadProgress', downloadId: '76', progress: { percent: 88 } }))
  expect(bar.getAttribute('aria-valuenow')).toBe('2')
  expect(document.activeElement).toBe(notes)
  expect(notes.scrollTop).toBe(75)
  await act(async () => document.querySelector('.product-dialog-actions button').click())
  await act(async () => bridge.publish({ type: 'downloadProgress', downloadId: '77', progress: { percent: 33 } }))
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  await act(async () => bridge.publish({ ...status, progress: { percent: 34 }, openDialog: true }))
  expect(document.querySelector('[role="progressbar"]').getAttribute('aria-valuenow')).toBe('34')
  expect(bridge.service.download).not.toHaveBeenCalled()
})

it('keeps complete Android notes and reading focus during download, then hides on request', async () => {
  const releaseNotes = Array.from({ length: 100 }, (_, index) => `合成更新条目 ${index}`).join('\n')
  const updates = { status: { phase: 'available', availableVersion: '0.2.8', currentVersion: '0.2.7',
    releaseUrl: 'https://github.com/eleckoi/ElecKoi/releases/tag/v0.2.8', releaseNotes }, download: vi.fn() }
  const render = async () => act(async () => root.render(<AppUpdateController updates={updates} />))
  await render()
  await new Promise(resolve => setTimeout(resolve, 5))
  const notes = document.querySelector('.app-update-notes-section')
  expect(notes.textContent.trim().replace(/\s+/g, ' ')).toBe(releaseNotes.replace(/\s+/g, ' '))
  await act(async () => document.querySelector('.product-dialog-actions button:last-child').click())
  expect(updates.download).toHaveBeenCalledOnce()
  notes.focus()
  updates.status = { ...updates.status, phase: 'downloading', progress: { percent: 46 } }
  await render()
  expect(document.activeElement).toBe(notes)
  expect(document.querySelector('[role="progressbar"]').getAttribute('aria-valuenow')).toBe('46')
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })))
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

it.each(['available', 'downloading', 'verifying', 'ready', 'error'])('delegates desktop %s to the native update document without a product modal', async phase => {
  vi.stubGlobal('__ELECKOI_CLIENT_PLATFORM__', { kind: 'desktop' })
  const bridge = connectUpdateService({ phase, currentVersion: '0.2.12', availableVersion: '0.2.13' })
  bridge.service.open = vi.fn(async () => bridge.service.status())
  await act(async () => root.render(<UpdateSettings />))
  await act(async () => document.querySelector('.about-update-button').click())
  expect(bridge.service.open).toHaveBeenCalledOnce()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(bridge.service.download).not.toHaveBeenCalled()
  expect(bridge.service.install).not.toHaveBeenCalled()
})

it.each([
  ['check', '重新检查', 'check'],
  ['download', '重新下载', 'download']
])('retries the failed %s stage without repeating another stage', async (failedOperation, label, action) => {
  const updates = {
    status: { phase: 'error', failedOperation, manualCheck: true, availableVersion: '1.0.1', currentVersion: '1.0.0', message: '合成更新错误' },
    check: vi.fn(), download: vi.fn(), install: vi.fn(async () => ({ accepted: true }))
  }
  await act(async () => root.render(<AppUpdateController updates={updates} />))
  const button = document.querySelector('.product-dialog-actions button:last-child')
  expect(button.textContent).toBe(label)
  await act(async () => button.click())
  for (const stage of ['check', 'download', 'install']) {
    expect(updates[stage]).toHaveBeenCalledTimes(stage === action ? 1 : 0)
  }
})

it.each(['android'])('renders complete release Markdown and keeps both platform download links on %s', async platform => {
  vi.stubGlobal('__ELECKOI_CLIENT_PLATFORM__', { kind: platform })
  const updates = { status: {
    phase: 'available', currentVersion: '1.0.0', availableVersion: '1.0.1',
    releaseUrl: 'https://github.com/eleckoi/ElecKoi/releases/tag/v1.0.1',
    releaseNotes: '## 修复\n\n- **合成修复**\n\n## 下载\n\n- [Windows 安装包](https://example.com/update.exe)\n- [Android 安装包](https://example.com/update.apk)\n\n末尾说明。'
  } }
  await act(async () => root.render(<AppUpdateController updates={updates} />))
  const notes = document.querySelector('.app-update-notes-section')
  expect([...notes.querySelectorAll('h2')].map(heading => heading.textContent)).toEqual(['修复', '下载'])
  expect(notes.querySelector('strong')?.textContent).toBe('合成修复')
  expect([...notes.querySelectorAll('a')].map(link => [link.textContent, link.href])).toEqual([
    ['Windows 安装包', 'https://example.com/update.exe'],
    ['Android 安装包', 'https://example.com/update.apk']
  ])
  expect(notes.textContent).toContain('末尾说明。')
  expect(notes.textContent).not.toContain('##')
  expect(notes.textContent).not.toContain('https://example.com')
})
