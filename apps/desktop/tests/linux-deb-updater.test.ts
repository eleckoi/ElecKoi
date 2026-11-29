import { afterEach, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { LinuxDebUpdater } from '@main/modules/updates/LinuxDebUpdater'

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }))

afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks() })

it('hands the checked file to APT and can retry a canceled authorization without relaunching', () => {
  vi.stubGlobal('process', Object.create(process, { getuid: { value: () => 1000 } }))
  const file = '/home/Mint User/update/eleckoi_1.2.3_amd64.deb'
  const relaunch = vi.fn(), dispatchError = vi.fn()
  const updater = Object.assign(Object.create(LinuxDebUpdater.prototype) as LinuxDebUpdater, {
    downloadedUpdateHelper: { file, downloadedFileInfo: {} }, app: { relaunch }, dispatchError,
    _logger: { info: vi.fn() }, quitAndInstallCalled: false
  })
  const canceled = new Error('pkexec authorization canceled')
  vi.mocked(execFileSync).mockImplementationOnce(() => { throw canceled })
  updater.quitAndInstall(true, true)
  expect(dispatchError).toHaveBeenCalledExactlyOnceWith(canceled)
  expect(relaunch).not.toHaveBeenCalled()
  expect(execFileSync).toHaveBeenCalledExactlyOnceWith('/usr/bin/pkexec', [
    '--disable-internal-agent', '/usr/bin/apt-get', 'install', '--yes', file
  ])

  expect(updater.install(true, true)).toBe(true)
  expect(execFileSync).toHaveBeenCalledTimes(2)
  expect(relaunch).toHaveBeenCalledTimes(1)
})
