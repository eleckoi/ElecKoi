import { BUG_REPORT_RELAY_ENVELOPE_VERSION } from '../../../packages/shared/src/contracts/bugReport/relay'
import { bugReportSignature, bugReportVersionToken, isBugReport } from '../../../packages/shared/src/contracts/bugReport/report'
import { redactBugReport } from '../../../packages/shared/src/contracts/bugReport/redact'

interface Env {
  FEISHU_APP_ID: string
  FEISHU_APP_SECRET: string
  FEISHU_BASE_TOKEN: string
  FEISHU_TABLE_ID: string
}

const api = 'https://open.feishu.cn/open-apis'
const uploadAll = 20 * 1024 * 1024
const filename = 'eleckoi-report.json.gz'

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('origin')
    if (origin && !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) {
      return Response.json({ ok: false }, { status: 403 })
    }
    const headers = new Headers({ 'cache-control': 'no-store', vary: 'Origin' })
    if (origin) headers.set('access-control-allow-origin', origin)
    const reply = (status: number, value: object) => Response.json(value, { status, headers })
    if (new URL(request.url).pathname !== '/report') return reply(404, { ok: false })
    if (request.method === 'OPTIONS') {
      headers.set('access-control-allow-methods', 'POST')
      headers.set('access-control-allow-headers', 'content-type')
      return new Response(null, { status: 204, headers })
    }
    if (request.method !== 'POST') return reply(405, { ok: false })
    if (!env.FEISHU_APP_ID || !env.FEISHU_APP_SECRET || !env.FEISHU_BASE_TOKEN || !env.FEISHU_TABLE_ID) {
      return reply(503, { ok: false })
    }

    const payload: unknown = await request.json().catch(() => null)
    if (!isRecord(payload) || payload.schemaVersion !== BUG_REPORT_RELAY_ENVELOPE_VERSION || !isBugReport(payload.report)) {
      return reply(400, { ok: false })
    }
    const { schemaVersion, generatedAt, environment, session, failures, logTail, runtimeDiagnostics, notes } = payload.report
    const report = redactBugReport({
      schemaVersion, generatedAt, failures,
      environment: {
        appVersion: environment.appVersion,
        platform: environment.platform,
        arch: environment.arch,
        ...(environment.osVersion === undefined ? {} : { osVersion: environment.osVersion }),
        ...(environment.runtime === undefined ? {} : { runtime: environment.runtime })
      },
      session: { startedAt: session.startedAt, ended: session.ended },
      ...(logTail === undefined ? {} : { logTail }),
      ...(runtimeDiagnostics === undefined ? {} : { runtimeDiagnostics }),
      ...(notes === undefined ? {} : { notes })
    })
    const { appVersion, platform, arch } = environment
    const meta = [
      `签名：${bugReportSignature(report)}`,
      `版本：${bugReportVersionToken(appVersion)} · ${platform} · ${arch}`,
      `生成时间：${generatedAt}`,
      `上次会话：${session.ended ? '正常结束' : '异常结束'}`
    ].join('\n')
    const failureLines = report.failures.map(({ code, message }) => `${code}：${message.trim().split(/\r?\n/, 1)[0]}`)
    // The error dialog can provide the active error in notes before it reaches the failure log.
    const noteLines = report.notes?.trim().split(/\r?\n/, 2).join('\n')

    let stage = 'authenticate'
    try {
      const tokenReply = await post('/auth/v3/tenant_access_token/internal', {
        app_id: env.FEISHU_APP_ID, app_secret: env.FEISHU_APP_SECRET
      })
      const token = requireText(tokenReply.tenant_access_token, 'tenant token')
      stage = 'compress'
      const packed = await new Response(
        new Blob([JSON.stringify(report)]).stream().pipeThrough(new CompressionStream('gzip'))
      ).blob()
      stage = 'upload'
      const fileToken = await uploadReport(packed, env.FEISHU_BASE_TOKEN, token)
      stage = 'create record'
      const data = await post(`/bitable/v1/apps/${encodeURIComponent(env.FEISHU_BASE_TOKEN)}/tables/${encodeURIComponent(env.FEISHU_TABLE_ID)}/records`,
        { fields: {
          report_body: [meta, ...failureLines, ...(noteLines ? [`补充说明：${noteLines}`] : []),
            '完整脱敏报告见附件。'].join('\n'),
          report_meta: meta,
          report_code: report.failures.map(({ code }) => code).join('、') || '无失败行',
          report_file: [{ file_token: fileToken }]
        } }, token)
      const recordId = requireText(record(record(data.data).record).record_id, 'record ID')
      if (!/^rec[A-Za-z0-9]+$/.test(recordId)) throw new FeishuError('invalid record ID')
      return reply(200, { ok: true, recordId })
    } catch (error) {
      // Only our fixed stage labels and provider codes are safe to retain.
      console.error('Feishu report relay failed', stage,
        error instanceof FeishuError ? error.message
          : error instanceof SyntaxError ? 'invalid response encoding'
            : error instanceof TypeError ? 'network or runtime type error' : 'transport or encoding failure')
      return reply(502, { ok: false })
    }
  }
}

async function uploadReport(blob: Blob, base: string, token: string): Promise<string> {
  const metadata = { file_name: filename, parent_type: 'bitable_file', parent_node: base, size: blob.size }
  if (blob.size <= uploadAll) {
    const body = new FormData()
    for (const [key, value] of Object.entries(metadata)) body.append(key, String(value))
    body.append('file', blob, filename)
    const result = await post('/drive/v1/medias/upload_all', body, token)
    return requireText(record(result.data).file_token, 'file token')
  }

  const prepared = record((await post('/drive/v1/medias/upload_prepare', metadata, token)).data)
  const uploadId = requireText(prepared.upload_id, 'upload ID')
  const blockSize = prepared.block_size
  if (typeof blockSize !== 'number' || !Number.isSafeInteger(blockSize) || blockSize <= 0) {
    throw new FeishuError('invalid part size')
  }
  const blockCount = Math.ceil(blob.size / blockSize)
  if (prepared.block_num !== blockCount) throw new FeishuError('invalid part count')
  for (let part = 0; part < blockCount; part++) {
    const body = new FormData()
    const chunk = blob.slice(part * blockSize, (part + 1) * blockSize)
    body.append('upload_id', uploadId)
    body.append('seq', String(part))
    body.append('size', String(chunk.size))
    body.append('file', chunk, filename)
    await post('/drive/v1/medias/upload_part', body, token)
  }
  const finished = record((await post('/drive/v1/medias/upload_finish', { upload_id: uploadId, block_num: blockCount }, token)).data)
  return requireText(finished.file_token, 'file token')
}

async function post(path: string, body: object, token?: string) {
  const form = body instanceof FormData
  const response = await fetch(api + path, {
    method: 'POST',
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(!form ? { 'content-type': 'application/json' } : {})
    },
    body: form ? body : JSON.stringify(body),
    // Cloudflare Workers can reject the Feishu request with "error" before returning a response.
    // Handle non-2xx responses below and keep credentials on the configured Feishu API host.
    redirect: 'manual'
  })
  if (!response.ok) throw new FeishuError(`${path.split('/').at(-1)}: HTTP ${response.status}`)
  const result = record(await response.json())
  if (result.code !== 0) throw new FeishuError(`${path.split('/').at(-1)}: Feishu code ${typeof result.code === 'number' ? result.code : 'unknown'}`)
  return result
}

class FeishuError extends Error {}

function requireText(value: unknown, stage: string): string {
  if (typeof value !== 'string' || !value) throw new FeishuError(`missing ${stage}`)
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new FeishuError('invalid API response')
  return value
}
