import { basename } from 'node:path'
import { dialog, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions } from 'electron'
import type { Context } from '@deepseek-ai/cordis'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'
import { isDshChildUrl } from './validateSender'
import { detectServerGame, ServerGamePrograms, serverGameOrigin } from './serverGamePrograms'

/** The real OS menu owns executable selection and launch. It accepts no executable from a page. */
export function createServerGameMenu(userData: string, log: Context['appLog']) {
  const programs = new ServerGamePrograms(userData, error => log.warn({ error }, '本机游戏进程发生错误'))
  const busy = new Set<string>()
  return (window: BrowserWindow, params: ContextMenuParams): MenuItemConstructorOptions[] => {
    if (process.platform !== 'win32') return []
    const contents = window.webContents
    const documentUrl = contents.getURL()
    if (!isDshChildUrl(documentUrl)) return []
    const search = new URL(documentUrl).searchParams
    if (search.get('view') !== 'plugin-window' || search.get('entry') !== 'dsh-multiplayer' || !search.has('instance')) return []
    const root = contents.mainFrame
    const subframes = root.frames.filter(frame => serverGameOrigin(frame.url))
    if (subframes.length !== 1 || (params.frame !== root && params.frame !== subframes[0])) return []
    const serverFrame = subframes[0]!
    const origin = serverGameOrigin(serverFrame.url)!
    const isCurrent = () => !window.isDestroyed() && contents.getURL() === documentUrl && contents.mainFrame === root
      && contents.mainFrame.frames.includes(serverFrame) && serverGameOrigin(serverFrame.url) === origin

    async function choose(detect: boolean): Promise<string | undefined> {
      let suggested: string | undefined
      if (detect) {
        try {
          suggested = await detectServerGame(origin)
        } catch (error) {
          log.warn({ error, origin }, '无法自动查找本机游戏')
        }
      }
      if (!isCurrent()) return
      if (suggested) {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question', title: '找到已安装的游戏', message: basename(suggested), detail: suggested,
          buttons: ['使用此程序', '选择其他程序', '取消'], defaultId: 0, cancelId: 2, noLink: true
        })
        if (!isCurrent() || response === 2) return
        if (response === 0) return programs.save(origin, suggested)
      }
      const result = await dialog.showOpenDialog(window, {
        title: '选择已安装的游戏程序',
        ...(suggested ? { defaultPath: suggested } : {}),
        properties: ['openFile', 'dontAddToRecent'], filters: [{ name: '游戏程序', extensions: ['exe'] }]
      })
      const path = !result.canceled && result.filePaths[0]
      if (path && isCurrent()) return programs.save(origin, path)
    }

    async function launch(): Promise<void> {
      const executable = await programs.read(origin)
      if (!isCurrent()) return
      if (executable) {
        try {
          await programs.launch(executable)
          return
        } catch (error) {
          if (!(error instanceof DesktopError) || error.code !== ELECKOI_FAILURE_CODES.inputInvalid) throw error
        }
      }
      const selected = await choose(true)
      if (selected && isCurrent()) await programs.launch(selected)
    }

    function run(action: () => Promise<unknown>): void {
      if (!isCurrent() || busy.has(origin)) return
      busy.add(origin)
      void action().catch(async error => {
        log.warn({ error, origin }, '本机游戏操作失败')
        if (!isCurrent()) return
        await dialog.showMessageBox(window, {
          type: 'error', title: '无法打开游戏',
          message: error instanceof DesktopError && error.code === ELECKOI_FAILURE_CODES.inputInvalid
            ? '请重新选择已安装的游戏程序。'
            : '请检查游戏程序是否能正常运行，或重新选择程序。'
        })
      }).catch(error => { log.warn({ error, origin }, '无法显示本机游戏错误') }).finally(() => { busy.delete(origin) })
    }

    return [
      { label: '启动游戏', enabled: !busy.has(origin), click: () => run(launch) },
      { label: '选择游戏程序…', enabled: !busy.has(origin), click: () => run(() => choose(false)) },
    ]
  }
}
