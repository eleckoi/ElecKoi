import type { WebContents } from 'electron'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'

export function isAppRendererUrl(url: string): boolean {
  try {
    const candidate = new URL(url)
    const developmentUrl = process.env.ELECTRON_RENDERER_URL
    if (developmentUrl !== undefined) {
      return candidate.origin === new URL(developmentUrl).origin
    }
    if (candidate.protocol !== 'file:') return false
    const path = decodeURIComponent(candidate.pathname).replaceAll('\\', '/')
    return path.endsWith('/out/renderer/index.html')
  } catch {
    return false
  }
}

export function isAllowedExternalUrl(url: string): boolean {
  try {
    const candidate = new URL(url)
    return candidate.protocol === 'https:'
  } catch {
    return false
  }
}

export function isDshAppUrl(url: string): boolean {
  try {
    const candidate = new URL(url)
    return candidate.protocol === 'dsh-app:' && candidate.hostname === 'app'
      && candidate.username === '' && candidate.password === '' && candidate.port === ''
  } catch {
    return false
  }
}

export function isDshChildUrl(url: string): boolean {
  try {
    const candidate = new URL(url)
    if (!isDshAppUrl(url) || candidate.pathname !== '/' || candidate.hash) return false
    const view = candidate.searchParams.get('view')
    if (view === 'preset-editor') return candidate.searchParams.size === 3 && Boolean(candidate.searchParams.get('preset'))
      && ['profile', 'prompts', 'tools', 'regex', 'scripts'].includes(candidate.searchParams.get('section') ?? '')
    if (view === 'character-editor' || view === 'chat') {
      const key = view === 'chat' ? 'chat' : 'character'
      return candidate.searchParams.size === 2 && Boolean(candidate.searchParams.get(key))
    }
    if (view === 'preset-manager' && candidate.searchParams.has('purpose')) {
      return candidate.searchParams.size === 2
        && ['creator', 'roleplay'].includes(candidate.searchParams.get('purpose') ?? '')
    }
    // 插件只传本地 slot 的键。实际内容由已装载的 Client 插件注册，不能传外部 URL。
    if (view === 'plugin-window') {
      const instance = candidate.searchParams.get('instance')
      const customCaption = candidate.searchParams.get('caption') === 'custom'
      return /^[a-z0-9][a-z0-9._-]*$/.test(candidate.searchParams.get('entry') ?? '')
        && (instance === null ? candidate.searchParams.size === 2 : candidate.searchParams.size === (customCaption ? 4 : 3)
          && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(instance))
    }
    return (view === 'creator-studio' || view === 'character-manager' || view === 'preset-manager')
      && candidate.searchParams.size === 1
  } catch {
    return false
  }
}

export function isCustomCaptionPluginWindow(url: string): boolean {
  return isDshChildUrl(url) && new URL(url).searchParams.get('caption') === 'custom'
}

export function assertTrustedRenderer(sender: WebContents, frameUrl: string, isMainFrame: boolean): void {
  if (!isMainFrame || frameUrl !== sender.getURL()
    || (!isAppRendererUrl(frameUrl) && !isDshAppUrl(frameUrl))) {
    throw new DesktopError(ELECKOI_FAILURE_CODES.senderUntrusted, '拒绝来自非 ElecKoi 页面进程的调用。',
      { what: '调用来源', guard: '页面来源校验' })
  }
}

export function assertTrustedDshClientFrame(
  sender: WebContents,
  frameUrl: string,
  isMainFrame: boolean,
  trustedWindowSenders: readonly WebContents[]
): void {
  if (!trustedWindowSenders.includes(sender) || !isMainFrame || frameUrl !== sender.getURL()
    || !isDshAppUrl(frameUrl)
    || (new URL(frameUrl).pathname !== '/')
    || (new URL(frameUrl).search !== '' && !isDshChildUrl(frameUrl))) {
    throw new DesktopError(ELECKOI_FAILURE_CODES.senderUntrusted, '拒绝来自非 ElecKoi DSH 页面进程的桌面调用。',
      { what: '调用来源', guard: '页面来源校验' })
  }
}
