import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'
import { isDshChildUrl } from './validateSender'

const bootGate = '<script>globalThis.__DSH_BOOT_READY__ = Promise.withResolvers()</script>'
const mainWindowLoadingStyle = `<style>
[data-dsh-boot-spinner] {
  box-sizing: border-box !important;
  width: 24px !important;
  height: 24px !important;
  border: 2px solid var(--dsw-alias-border-l2, var(--dsh-boot-border)) !important;
  border-top-color: var(--dsw-alias-brand-primary, var(--dsh-boot-brand)) !important;
  border-radius: 50% !important;
  corner-shape: round !important;
}
[data-dsh-boot-spinner]::after { display: none !important; }
</style>`

// Use the DSH boot spinner's stylesheet after the boot screen is removed, too.
const childWindowLoadingStyle = `<style>
#root :has(> [data-dsh-boot-spinner]) > :not([data-dsh-boot-spinner]) { visibility: hidden; }
body:not(:has(> [data-eleckoi-window-spinner][data-delay-elapsed])) [data-dsh-boot-spinner] { visibility: hidden; }
body [data-dsh-boot-spinner], body > [data-eleckoi-window-spinner] {
  position: fixed;
  z-index: 1;
  top: 50%;
  left: 50%;
  translate: -50% -50%;
  pointer-events: none;
}
body > [data-eleckoi-window-spinner] { display: none; }
body:not(:has([data-dsh-boot-spinner])):has([data-eleckoi-window-pending]) > [data-eleckoi-window-spinner][data-delay-elapsed][class] {
  display: block;
}
@media (prefers-reduced-motion: reduce) {
  body [data-dsh-boot-spinner], body > [data-eleckoi-window-spinner] { animation: none; }
}
</style>`
const childWindowSpinner = `<div data-eleckoi-window-spinner role="progressbar" aria-label="Loading"></div>
<script>
{
  const indicator = document.querySelector('[data-eleckoi-window-spinner]')
  const root = document.getElementById('root')
  const useOfficialSpinner = () => {
    const spinner = root.querySelector('[data-dsh-boot-spinner]')
    if (!spinner) return
    indicator.className = spinner.className
    const style = getComputedStyle(spinner)
    for (const name of ['--dsh-boot-border', '--dsh-boot-brand']) {
      indicator.style.setProperty(name, style.getPropertyValue(name))
    }
    observer.disconnect()
  }
  const observer = new MutationObserver(useOfficialSpinner)
  observer.observe(root, { childList: true, subtree: true })
  useOfficialSpinner()
  setTimeout(() => indicator.setAttribute('data-delay-elapsed', ''), 1000)
}
</script>`

const mimeTypes: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
}
const withheldHeaders = [
  'set-cookie', 'content-encoding', 'content-length', 'transfer-encoding',
  'connection', 'keep-alive', 'te', 'trailer', 'upgrade',
  'proxy-authenticate', 'proxy-authorization'
]

export const DSH_CLIENT_ORIGIN = 'dsh-app://app'

export function isDshClientAsset(pathname: string): boolean {
  return pathname === '/' || pathname === '/index.html' || pathname.startsWith('/assets/')
    || pathname === '/favicon.svg' || pathname === '/favicon-dark.svg'
    || pathname === '/manifest.webmanifest'
}

export async function serveDshClientAsset(request: Request, frontendDirectory: string): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
  let pathname: string
  try { pathname = decodeURIComponent(new URL(request.url).pathname) }
  catch { return new Response(null, { status: 400 }) }
  if (!isDshClientAsset(pathname)) return new Response(null, { status: 404 })
  const root = resolve(frontendDirectory)
  const target = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
  if (!target.startsWith(root + sep)) return new Response(null, { status: 403 })
  let body: Buffer
  try { body = await readFile(target) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Response(null, { status: 404 })
    throw error
  }
  const isDocument = pathname === '/' || pathname === '/index.html'
  const isChild = isDocument && isDshChildUrl(request.url)
  const content = isDocument
    ? body.toString().replace('<head>', '<head>' + bootGate + (isChild ? childWindowLoadingStyle : mainWindowLoadingStyle))
      .replace('</body>', (isChild ? childWindowSpinner : '') + '</body>')
    : new Uint8Array(body)
  return new Response(request.method === 'HEAD' ? null : content, {
    headers: {
      'content-type': mimeTypes[extname(target)] ?? 'application/octet-stream',
      ...(extname(target) === '.html' ? { 'content-security-policy': "frame-ancestors 'none'" } : {})
    }
  })
}

export async function authenticateDshClientHost(url: string): Promise<string> {
  const response = await fetch(url, { redirect: 'manual' })
  const cookie = response.headers.get('set-cookie')
  await response.body?.cancel()
  if (response.status !== 303 || cookie === null) {
    throw new DesktopError(ELECKOI_FAILURE_CODES.netOperationFailed, 'DSH 插件宿主鉴权失败。', { operation: 'authenticate', what: 'DSH 插件宿主' })
  }
  const end = cookie.indexOf(';')
  return end < 0 ? cookie : cookie.slice(0, end)
}

/** Remove authentication cookies left by the former native locale request. */
export async function removeLegacyDshHostCookies(cookies: {
  get(filter: { url: string }): Promise<readonly { readonly name: string }[]>
  remove(url: string, name: string): Promise<void>
}, url: string): Promise<void> {
  // RETIRE WHEN: the pinned upstream removes legacy Host cookie cleanup;
  // remove this function, its startup calls and dedicated regression together.
  const origin = new URL(url).origin
  for (const { name } of await cookies.get({ url: origin })) {
    if (name.startsWith('dsh-auth-')) await cookies.remove(origin, name)
  }
}

export async function forwardDshClientRequest(request: Request, host: string, cookie: string): Promise<Response> {
  const source = new URL(request.url)
  const origin = request.headers.get('origin')
  if (origin !== null && origin !== DSH_CLIENT_ORIGIN) return new Response(null, { status: 403 })
  const target = new URL(host)
  target.pathname = source.pathname
  target.search = source.search
  const headers = new Headers(request.headers)
  for (const name of ['host', 'origin', 'cookie', 'sec-fetch-site']) headers.delete(name)
  headers.set('cookie', cookie)
  const init: RequestInit & { duplex: 'half' } = {
    method: request.method,
    headers,
    body: request.body,
    signal: request.signal,
    duplex: 'half',
    redirect: 'manual'
  }
  const response = await fetch(target, init)
  const outgoing = new Headers(response.headers)
  for (const name of withheldHeaders) outgoing.delete(name)
  if (source.pathname.startsWith('/plugins/')) outgoing.set('cache-control', 'no-store')
  return new Response(response.body, { status: response.status, headers: outgoing })
}
