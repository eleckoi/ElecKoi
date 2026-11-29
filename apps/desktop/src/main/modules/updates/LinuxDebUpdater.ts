import { execFileSync } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { DebUpdater } from 'electron-updater/out/DebUpdater'
import type { InstallOptions } from 'electron-updater/out/BaseUpdater'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'

/** Keep the official Debian download and cache, and let APT own the install transaction. */
export class LinuxDebUpdater extends DebUpdater {
  // RETIRE WHEN: upstream DebUpdater reports a failed install or canceled authorization without
  // relaunching, and the Mint update, cancellation and retry regression passes. Remove this Linux
  // install-only adapter, its selection and its focused test. It does not migrate app data.
  protected override doInstall(options: InstallOptions): boolean {
    const file = this.downloadedUpdateHelper?.file
    if (!file || !isAbsolute(file) || !file.endsWith('.deb')) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.statePrecondition, 'Linux 更新安装包未就绪。', { what: 'Linux 更新安装包' })
    }
    const command = '/usr/bin/apt-get'
    const args = ['install', '--yes', file]
    if (process.getuid?.() === 0) execFileSync(command, args)
    else execFileSync('/usr/bin/pkexec', ['--disable-internal-agent', command, ...args])
    if (options.isForceRunAfter) this.app.relaunch()
    return true
  }
}
