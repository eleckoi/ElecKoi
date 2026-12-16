import { timingSafeEqual } from 'node:crypto'
import { createRequire } from 'node:module'
import { isAbsolute } from 'node:path'
import { loadLayeredEnv, loadProfileDirectory, reportSkippedBundles } from '@deepseek-ai/dsh-app-boot'
import { runProfile } from '@deepseek-ai/dsh/profile-boot'
import { retireDeepSeekExtensionSelection } from '@eleckoi/dsh-client-web-search/profile'
import { ELECKOI_INSTALL_ANCHOR } from './androidPluginBundles'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-gateway'
import type {} from '@deepseek-ai/dsh-jobs'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@eleckoi/dsh-product-api'
import type { ParentHostMessage } from './hostSessionProtocol'
import { installWebClientAssets } from './webClientAssets'
import { PhoneLink } from './phoneLink'
import { installProductMediaAssets } from './productMediaAssets'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'

export interface PluginHostApplicationOptions {
  profileDirectory: string
  workspaceRoot: string
  patchFiles: readonly string[]
  clientDirectory?: string
  packageManager?: NonNullable<Parameters<typeof runProfile>[0]['packageManager']>
}

export interface PluginHostApplication {
  readonly ready: { url: string; healthUrl: string; injections: readonly unknown[] }
  control(message: Extract<ParentHostMessage, { type: 'update-tasks' }>): Promise<boolean>
  close(): Promise<void>
}

/** Shared application boot: transports own process IO, all product services stay here. */
export async function startPluginHostApplication(options: PluginHostApplicationOptions): Promise<PluginHostApplication> {
  await retireDeepSeekExtensionSelection(options.profileDirectory)
  const profile = loadProfileDirectory('dsh', options.profileDirectory, ELECKOI_INSTALL_ANCHOR)
  reportSkippedBundles('dsh', profile)
  if (profile.skippedBundles.length > 0) {
    throw new DesktopError(ELECKOI_FAILURE_CODES.pluginLoadFailed, `ElecKoi Host profile bundles failed to load: ${profile.skippedBundles.map(bundle => `${bundle.packageName}: ${bundle.reason}`).join('; ')}`, { what: 'ElecKoi Host profile 插件包' })
  }
  const application = runProfile({
    environment: loadLayeredEnv('dsh'),
    profile: 'android',
    resolvedProfile: { profile, installAnchor: ELECKOI_INSTALL_ANCHOR },
    patchFiles: [...options.patchFiles],
    args: ['--no-open', '--port', '0'],
    ...(options.packageManager === undefined ? {} : { packageManager: options.packageManager })
  })
  const running = await application
  try {
    const { ctx } = running
    if (options.clientDirectory) await installWebClientAssets(ctx, options.clientDirectory)
    installProductMediaAssets(ctx)
    const link = new PhoneLink()
    ctx.provide('eleckoiLink', link)
    ctx.effect(() => () => link.dispose(), 'eleckoi: close phone tunnel')
    ctx.on('webserver/index-inject', table => {
      table.push({ kind: 'global', name: '__ELECKOI_LOCAL_LINK_KEY__', value: link.key })
    })
    const startupPeer = new Peer(ctx, { principal: { kind: 'owner' } })
    const remoteStatus = await ctx.typertGateway.invoke({
      peer: startupPeer,
      namespace: 'eleckoiSystem',
      method: 'status',
      args: {}
    }).finally(() => startupPeer.dispose()) as { architecture?: unknown; protocolVersion?: unknown }
    if (remoteStatus.architecture !== 'dsh-remote' || remoteStatus.protocolVersion !== 1) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.pluginLoadFailed, 'ElecKoi DSH Remote Host 协议未正确装载。', { what: 'ElecKoi DSH Remote Host 协议' })
    }
    const requiredServices = [
      'eleckoiCharacterConfigurationApi', 'eleckoiCharactersApi', 'eleckoiPersonaApi',
      'eleckoiCreatorStudioApi', 'eleckoiCreatorStudioSessionsApi', 'eleckoiWebSearchApi', 'eleckoiConversationModelsApi',
      'eleckoiConversationsApi', 'eleckoiRoleplaySessions',
    ] as const
    const missingServices = requiredServices.filter(name => ctx.get(name) === undefined)
    if (missingServices.length > 0) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.pluginLoadFailed, `ElecKoi Host 服务未正确装载：${missingServices.join(', ')}`, { what: 'ElecKoi Host 服务' })
    }
    ctx.eleckoiCreatorStudioSessionsApi.mountWorkspaceFiles(options.workspaceRoot, androidWorkspacePublisher())
    const updateTasks = installUpdateTaskControl(ctx)
    const baseUrl = `http://127.0.0.1:${String(ctx.webServer.port)}`
    const entries: import('@deepseek-ai/dsh-host-webserver').WebEntryUrl[] = []
    ctx.emit(ctx.webServer, 'webserver/entry-url', baseUrl, entries)
    const url = entries.find(entry => entry.label === 'dsh web' && entry.open)?.url
    const startupUrl = url && new URL(url)
    const healthToken = startupUrl && startupUrl.searchParams.get('token')
    if (!url || !startupUrl || !healthToken) throw new DesktopError(ELECKOI_FAILURE_CODES.pluginLoadFailed, 'DSH Host 没有提供本机登录地址。', { what: 'DSH Host 本机登录地址' })
    const health = new URL('/_eleckoi/health', baseUrl)
    health.searchParams.set('token', healthToken)
    const healthUrl = health.href
    // The Android shell checks this route before exchanging its login URL for a cookie.
    // Let the request reach this handler, where the startup token or an admitted peer is still required.
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/_eleckoi/health', auth: 'anonymous', handler: (request, response) => {
      if (request.method !== 'GET') {
        response.writeHead(405, { Allow: 'GET' })
        response.end()
        return
      }
      const tokens = new URL(request.url ?? '/', baseUrl).searchParams.getAll('token')
      const expected = Buffer.from(healthToken)
      const actual = Buffer.from(tokens[0] ?? '')
      const tokenAccepted = tokens.length === 1 && actual.length === expected.length && timingSafeEqual(actual, expected)
      if (!tokenAccepted && 'rejection' in ctx.connection.admit(request)) {
        response.writeHead(401)
        response.end()
        return
      }
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify({ status: 'ready', architecture: 'dsh-remote', protocolVersion: 1,
        platform: process.platform, arch: process.arch, pid: process.pid }))
    } }), 'eleckoi: authenticated runtime health')
    let closing: Promise<void> | undefined
    return {
      ready: { url, healthUrl, injections: ctx.webServer.collectIndexInjections(ctx.connection.browserPeer) },
      control: message => updateTasks(message.action),
      close: () => closing ??= running.shutdown.shutdown(0)
    }
  } catch (error) {
    try { await running.shutdown.shutdown(1) }
    catch (cleanupError) { throw new AggregateError([error, cleanupError], 'ElecKoi Host startup and shutdown failed') }
    throw error
  }
}

/** Reuse the native no-replace primitive shipped for Android file publication. */
function androidWorkspacePublisher() {
  function bind() {
    const library = process.env.ELECKOI_GLIBC_EXEC_SHIM
    if (!library || !isAbsolute(library)) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, 'Android native file publication helper is unavailable', { what: '安卓文件发布' })
    }
    const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi')
    return koffi.load(library).func('const char *eleckoi_publish_file(const char *source, const char *destination)')
  }
  let publish: ReturnType<typeof bind> | undefined
  return (source: string, destination: string): void => {
    const code = (publish ??= bind())(source, destination) as string | null
    if (code === 'EEXIST') {
      throw new DesktopError(ELECKOI_FAILURE_CODES.lookupDuplicate, 'Android workspace publication destination exists', { what: '工作区文件', path: destination })
    }
    if (code !== null) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.ioFailed, `Android workspace publication failed (${code}): ${source} -> ${destination}`, { operation: '发布工作区文件', path: destination })
    }
  }
}

function installUpdateTaskControl(
  ctx: Awaited<ReturnType<typeof runProfile>>['ctx']
): (action: 'inspect' | 'lock' | 'unlock') => Promise<boolean> {
  let locked = false
  let lockGeneration = 0
  let stopped = false
  ctx.effect(() => () => { stopped = true })
  const pendingRequests = new Set<Promise<void>>()
  ctx.on('connection/request', async (_request, response, next) => {
    if (locked) {
      response.writeHead(503)
      response.end()
      return
    }
    const finished = Promise.withResolvers<void>()
    pendingRequests.add(finished.promise)
    try { await next() }
    finally {
      pendingRequests.delete(finished.promise)
      finished.resolve()
    }
  })
  return async (action) => {
    if (stopped) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleDisposed, 'DSH 插件宿主正在停止。', { what: 'DSH 插件宿主' })
    }
    if (action === 'unlock') {
      locked = false
      lockGeneration++
    }
    const agents = ctx.get('agents')
    const jobs = ctx.get('jobs')
    if (agents === undefined || jobs === undefined) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady, 'DSH 任务服务不可用。', { what: 'DSH 任务服务' })
    }
    if (action === 'lock') {
      locked = true
      const generation = ++lockGeneration
      await Promise.all(pendingRequests)
      if (stopped) {
        throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleDisposed, 'DSH 插件宿主正在停止。', { what: 'DSH 插件宿主' })
      }
      if (generation !== lockGeneration) {
        throw new DesktopError(ELECKOI_FAILURE_CODES.conflictStaleRevision, 'DSH 更新锁已被替换。', { what: 'DSH 更新锁' })
      }
    }
    const liveAgents = agents.list()
    return liveAgents.some(agent => agent.status === 'running'
      || agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0)
      || [undefined, ...liveAgents].some(agent => jobs.list(agent?.id)
        .some(job => job.status === 'running' || job.status === 'stopping'))
  }
}
