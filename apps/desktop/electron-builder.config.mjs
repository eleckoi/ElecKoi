import { readFileSync } from 'node:fs'
import { chmod, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { installWindowsDirectoryInstaller } from './scripts/windows-directory-installer.mjs'
import writeWindowsUpdaterConfig from './scripts/windows-updater-config.cjs'
import { prepareWindowsInstallerUi } from '../../scripts/build-windows-installer-ui.mjs'

const config = parse(readFileSync(new URL('./electron-builder.yml', import.meta.url), 'utf8'))
if (process.platform === 'win32') installWindowsDirectoryInstaller()
config.beforeBuild = async () => { await prepareWindowsInstallerUi(); return true }
config.beforePack = async context => {
  if (context.electronPlatformName !== 'linux') return
  const { default: sharp } = await import('sharp')
  const source = fileURLToPath(new URL('./resources/icons/eleckoi-app-icon.png', import.meta.url))
  const output = fileURLToPath(new URL(`./${config.linux.icon}/`, import.meta.url))
  await mkdir(output, { recursive: true })
  await Promise.all([48, 128, 256].map(size =>
    sharp(source).resize(size, size).png().toFile(join(output, `${size}x${size}.png`))))
}
config.afterPack = async context => {
  if (context.electronPlatformName === 'linux') {
    const resources = context.packager.getResourcesDir(context.appOutDir)
    await chmod(join(resources, 'dsh', 'node-bin', 'node'), 0o755)
  } else {
    await writeWindowsUpdaterConfig(context)
  }
}
export default config
