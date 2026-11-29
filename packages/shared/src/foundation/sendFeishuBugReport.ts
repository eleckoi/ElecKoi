import { BUG_REPORT_FEISHU_PROVIDER, type BugReportRelayConfig } from '../contracts/bugReport/delivery'
import { buildBugReportRelayRequest } from '../contracts/bugReport/relay'
import type { BugReport } from '../contracts/bugReport/report'
import { ELECKOI_FAILURE_CODES } from '../contracts/errors/codes'
import { DesktopError } from './DesktopError'

/** Submit once. A timeout or an invalid reply cannot confirm that Feishu saved the report. */
export async function sendFeishuBugReport(relay: BugReportRelayConfig | undefined, report: BugReport, send: typeof fetch = fetch) {
  const request = relay?.provider === BUG_REPORT_FEISHU_PROVIDER && buildBugReportRelayRequest(relay, report)
  if (!request) throw new DesktopError(ELECKOI_FAILURE_CODES.lifecycleNotReady,
    '没有配置可用的飞书报告接收服务。', { what: '飞书报告接收服务' })
  const details = { operation: 'request', what: '飞书报告接收服务' } as const
  let response: Response
  let receipt: unknown
  try {
    response = await send(request.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(request.body),
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    })
    if (response.ok) receipt = await response.json()
  } catch (cause) {
    const failure = new DesktopError(ELECKOI_FAILURE_CODES.netOperationFailed, '未收到飞书报告接收服务的确认。', details)
    failure.cause = cause
    throw failure
  }
  if (!response.ok) throw new DesktopError(ELECKOI_FAILURE_CODES.netOperationFailed,
    `飞书报告接收服务返回 ${response.status}。`, details)
  if (typeof receipt !== 'object' || receipt === null || !('ok' in receipt) || receipt.ok !== true
    || !('recordId' in receipt) || typeof receipt.recordId !== 'string' || !/^rec[A-Za-z0-9]+$/.test(receipt.recordId)) {
    throw new DesktopError(ELECKOI_FAILURE_CODES.netOperationFailed, '没有收到有效的飞书记录编号。', details)
  }
  return { sent: true, receipt: receipt.recordId }
}
