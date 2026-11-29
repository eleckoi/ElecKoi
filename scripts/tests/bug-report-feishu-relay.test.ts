import { afterEach, expect, it, vi } from 'vitest'
import relay from '../../apps/report-relay/src/index'
import { sendFeishuBugReport } from '../../packages/shared/src/foundation/sendFeishuBugReport'
import type { BugReport } from '../../packages/shared/src/contracts/bugReport/report'

const env = { FEISHU_APP_ID: 'synthetic-app', FEISHU_APP_SECRET: 'synthetic-secret',
  FEISHU_BASE_TOKEN: 'synthetic-base', FEISHU_TABLE_ID: 'synthetic-table' }
const config = { provider: 'eleckoi-feishu', endpoint: 'https://reports.example.test/report', accessKey: '' } as const
const report: BugReport = {
  schemaVersion: 1,
  generatedAt: '2026-11-29T00:00:00Z',
  environment: { appVersion: '0.3.10', platform: 'android', arch: 'arm64-v8a' },
  session: { startedAt: '2026-11-28T23:59:00Z', ended: false },
  failures: [{ code: 'eleckoi/android/runtime-event', message: 'Synthetic Host exited' }],
  notes: 'Synthetic current error code\nSynthetic current error: bridge timeout\nSynthetic renderer stack',
  runtimeDiagnostics: '长诊断记录\n'.repeat(20_000) + '末尾标记',
}

afterEach(() => vi.unstubAllGlobals())

it('submits the complete diagnostic attachment and returns the saved Feishu record once', async () => {
  const actions: string[] = []
  const provider = vi.fn(async (url: string, request: RequestInit) => {
    const action = new URL(url).pathname.split('/').at(-1)!
    actions.push(action)
    if (action === 'internal') return Response.json({ code: 0, tenant_access_token: 'synthetic-tenant-token' })
    expect(new Headers(request.headers).get('authorization')).toBe('Bearer synthetic-tenant-token')
    if (action === 'upload_all') {
      const form = request.body as FormData
      expect(form.get('parent_node')).toBe(env.FEISHU_BASE_TOKEN)
      expect(form.get('parent_type')).toBe('bitable_file')
      const attachment = form.get('file') as File
      expect(attachment.name).toBe('eleckoi-report.json.gz')
      const opened = await new Response(attachment.stream().pipeThrough(new DecompressionStream('gzip'))).json()
      expect(opened).toEqual(report)
      return Response.json({ code: 0, data: { file_token: 'synthetic-file-token' } })
    }
    const fields = JSON.parse(String(request.body)).fields
    expect(fields).toMatchObject({
      report_body: expect.stringContaining('Synthetic Host exited'),
      report_code: 'eleckoi/android/runtime-event',
      report_file: [{ file_token: 'synthetic-file-token' }],
    })
    expect(fields.report_body).toContain('Synthetic current error: bridge timeout')
    return Response.json({ code: 0, data: { record: { record_id: 'recSynthetic1' } } })
  })
  vi.stubGlobal('fetch', provider)
  const origin = 'http://127.0.0.1:54544'
  const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(init?.body)).not.toContain(env.FEISHU_APP_SECRET)
    const request = new Request(input, init)
    request.headers.set('origin', origin)
    const response = await relay.fetch(request, env)
    expect(response.headers.get('access-control-allow-origin')).toBe(origin)
    return response
  })
  await expect(sendFeishuBugReport(config, report, send)).resolves.toEqual({ sent: true, receipt: 'recSynthetic1' })
  expect(send).toHaveBeenCalledOnce()
  expect(actions).toEqual(['internal', 'upload_all', 'records'])
})

it('propagates a record-write rejection and does not repeat the submission', async () => {
  const provider = vi.fn()
    .mockResolvedValueOnce(Response.json({ code: 0, tenant_access_token: 'synthetic-tenant-token' }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: { file_token: 'synthetic-file-token' } }))
    .mockResolvedValueOnce(Response.json({ code: 1254302 }))
  vi.stubGlobal('fetch', provider)
  const send = vi.fn((input: RequestInfo | URL, init?: RequestInit) => relay.fetch(new Request(input, init), env))
  await expect(sendFeishuBugReport(config, report, send)).rejects.toThrow('502')
  expect(send).toHaveBeenCalledOnce()
  expect(provider).toHaveBeenCalledTimes(3)
})

it('rejects HTTP success without a confirmed record and blocks non-app browser origins', async () => {
  await expect(sendFeishuBugReport(config, report, vi.fn(async () => Response.json({ ok: true }))))
    .rejects.toThrow('有效的飞书记录编号')
  const response = await relay.fetch(new Request(config.endpoint, {
    method: 'POST', headers: { origin: 'https://unrelated.example' },
  }), env)
  expect(response.status).toBe(403)
})
