import { readFileSync } from 'node:fs'
import { chmod } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { installWindowsDirectoryInstaller } from './scripts/windows-directory-installer.mjs'
import writeWindowsUpdaterConfig from './scripts/windows-updater-config.cjs'
import { prepareWindowsInstallerUi } from '../../scripts/build-windows-installer-ui.mjs'

const config = parse(readFileSync(new URL('./electron-builder.yml', import.meta.url), 'utf8'))
if (process.platform === 'win32') installWindowsDirectoryInstaller()
config.beforeBuild = async () => { await prepareWindowsInstallerUi(); return true }
config.afterPack = async context => {
  if (context.electronPlatformName === 'linux') {
    const resources = context.packager.getResourcesDir(context.appOutDir)
    await chmod(join(resources, 'dsh', 'node-bin', 'node'), 0o755)
  } else {
    await writeWindowsUpdaterConfig(context)
  }
}
export default config
