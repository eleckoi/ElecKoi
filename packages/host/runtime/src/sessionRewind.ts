import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'
import { interruptedTurnClosers, SessionSeq, type SessionEvent, type SessionMessageProjection } from '@deepseek-ai/dsh-session'
import { readDshSessionLog } from './trajectory'
import { retainSessionModelPreferences } from './sessionModelPreferences'
import { currentSessionLog, encodeEditedSessionRows, retainedSessionPrefix } from './sessionMessageEdit'
import { HISTORY_RESTORED_EVENT, historyRestoredSchema } from '@eleckoi/dsh-client-roleplay/host/history-stats-projection.mjs'
import { ELECKOI_FAILURE_CODES, productFailure } from '@eleckoi/dsh-product-api'

export class DshSessionRewindUnavailableError extends Error {}

/**
 * Rewrite a closed root Session up to (but excluding) the requested turn.
 * The caller must first dispose every active DSH handle for this Session.
 */
export function rewindDshSession(
  sessionRoot: string, sessionId: string, fromTurn: number, fromEventSeq?: number, retainInput = false,
  projections?: readonly SessionMessageProjection[]
): number {
  if (!Number.isSafeInteger(fromTurn) || fromTurn < 1) throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, 'DSH 回退轮次必须是正整数。', { field: '回退轮次' })
  const stored = readDshSessionLog(sessionRoot, sessionId)
  if (stored === undefined) throw new DshSessionRewindUnavailableError('找不到要回退的 DSH 会话。')
  if (stored.header.origin === 'subagent') {
    throw new DshSessionRewindUnavailableError('不能直接回退继承了父会话事件的 DSH 子会话。')
  }
  if (stored.header.version !== sessionFormatCatalog.currentVersion
    || basename(stored.path) !== `session.v${sessionFormatCatalog.currentVersion}.jsonl`) {
    throw new DshSessionRewindUnavailableError('DSH 会话必须先由官方格式迁移到当前版本，才能回退。')
  }
  const log = currentSessionLog(stored)
  const turnStart = log.events.findIndex((event) => event.type === 'turn/start'
    && isRecord(event.data) && event.data.turn === fromTurn)
  if (turnStart < 0) {
    const lastStarted = log.events.reduce((last, event) => event.type === 'turn/start'
      && isRecord(event.data) && typeof event.data.turn === 'number'
      && Number.isSafeInteger(event.data.turn) ? Math.max(last, event.data.turn) : last, 0)
    if (fromTurn !== lastStarted + 1) throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, `DSH 会话没有第 ${fromTurn} 轮。`, { what: '要回退的轮次' })
  }
  // DSH queues a user prompt before turn/start. Keeping those interstitial
  // inbox events would replay the discarded prompt after regeneration.
  let previousTurnEnd = -1
  if (fromTurn > 1) {
    for (let index = (turnStart < 0 ? log.events.length : turnStart) - 1; index >= 0; index -= 1) {
      const event = log.events[index]
      if (event?.type === 'turn/end' && isRecord(event.data) && event.data.turn === fromTurn - 1) {
        previousTurnEnd = index
        break
      }
    }
  }
  if (fromTurn > 1 && previousTurnEnd < 0) {
    throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition, `DSH 会话第 ${fromTurn - 1} 轮尚未结束，不能回退。`, { what: '等上一轮结束' })
  }
  let cut = previousTurnEnd + 1
  let closePrefixStep = false
  if (fromTurn === 1) {
    const firstTurnIndex = turnStart < 0 ? log.events.length : turnStart
    for (let index = 0; index < firstTurnIndex; index++) {
      const event = log.events[index]!
      if (event.type === 'user/message' && event.surfaceOp === 'append'
        && isRecord(event.data) && isRecord(event.data.source) && event.data.source.kind === 'user') cut = index + 1
    }
    if (fromEventSeq !== undefined) {
      const targetIndex = log.events.findIndex(event => event.seq === fromEventSeq)
      if (targetIndex < 0) throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '找不到要回退的 DSH 消息。', { what: '要回退的 DSH 消息' })
      if (targetIndex < firstTurnIndex) cut = targetIndex
      else {
        const firstStep = log.events.findIndex(event => event.type === 'step/start'
          && isRecord(event.data) && event.data.turn === 1 && event.data.step === 1)
        const restoredIds = new Set(log.events.slice(0, targetIndex)
          .filter(event => event.type === HISTORY_RESTORED_EVENT)
          .flatMap(event => historyRestoredSchema.parse(event.data).messageIds))
        let previousUser = -1
        for (let index = firstStep + 1; index < targetIndex; index++) {
          const event = log.events[index]!
          if (event.type === 'user/message' && isRecord(event.data) && restoredIds.has(String(event.data.id))) previousUser = index
        }
        if (firstStep >= 0 && previousUser >= 0) {
          cut = previousUser + 1
          closePrefixStep = true
        }
      }
    }
  }
  if (retainInput) {
    const inputIndex = log.events.findIndex(event => event.seq === fromEventSeq)
    const input = log.events[inputIndex]
    if (!input || input.type !== 'user/message' || input.surfaceOp !== 'append'
      || !isRecord(input.data) || !isRecord(input.data.source) || input.data.source.kind !== 'user') {
      throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '找不到要保留的明确用户事件。', { what: '要保留的用户消息' })
    }
    cut = inputIndex + 1
    closePrefixStep = false
  }
  if (log.events[cut - 1]?.type === HISTORY_RESTORED_EVENT) cut--
  const prefix = retainedSessionPrefix(log, cut)
  const retained = prefix.events
  // This boundary comes from a user edit, rather than a crashed Host.
  if (retainInput) retained.push(...interruptedTurnClosers(retained).map(event => event.type === 'turn/end'
    ? { ...event, data: { ...event.data, reason: { kind: 'aborted', reason: { kind: 'user' } } } } as SessionEvent
    : event))
  if (closePrefixStep) {
    const stepEnd = log.events.find(event => event.type === 'step/end'
      && isRecord(event.data) && event.data.turn === 1 && event.data.step === 1)
    const turnEnd = log.events.find(event => event.type === 'turn/end'
      && isRecord(event.data) && event.data.turn === 1)
    if (!stepEnd || !turnEnd) throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition, '旧聊天历史所在的首轮尚未结束，不能安全回退。', { what: '等旧聊天历史所在的首轮结束' })
    retained.push({ ...stepEnd, seq: SessionSeq(retained.length) }, { ...turnEnd, seq: SessionSeq(retained.length + 1) })
  }
  if (retained.at(-1)?.type === 'turn/start' || retained.at(-1)?.type === 'step/start') {
    throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition, 'DSH 会话上一轮尚未结束，不能回退。', { what: '等上一轮结束' })
  }
  retainSessionModelPreferences(retained, log.events)
  const { rows, eventCount } = encodeEditedSessionRows(prefix, retained, projections)
  const serialized = `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`
  verifyEncodedLog(serialized, sessionId, eventCount)

  const revision = statSync(log.path, { bigint: true })
  const suffix = randomUUID()
  const temporary = `${log.path}.${suffix}.tmp`
  const backup = `${log.path}.${suffix}.bak`
  let replaced = false
  let retainBackup = false
  try {
    writeFileSync(temporary, serialized, { encoding: 'utf8', flag: 'wx' })
    const current = statSync(log.path, { bigint: true })
    if (current.dev !== revision.dev || current.ino !== revision.ino
      || current.size !== revision.size || current.mtimeNs !== revision.mtimeNs
      || current.ctimeNs !== revision.ctimeNs) {
      throw productFailure(ELECKOI_FAILURE_CODES.conflictStaleRevision, 'DSH 会话日志在回退准备期间发生变化。', { what: 'DSH 会话日志' })
    }
    copyFileSync(log.path, backup)
    renameSync(temporary, log.path)
    replaced = true
    const restored = readDshSessionLog(sessionRoot, sessionId)
    if (restored === undefined || restored.events.length !== eventCount
      || restored.header.id !== sessionId) {
      throw productFailure(ELECKOI_FAILURE_CODES.internal, '回退后的 DSH 会话验证失败。', { what: '回退后的 DSH 会话校验' })
    }
  } catch (error) {
    if (replaced && existsSync(backup)) {
      try { renameSync(backup, log.path) } catch {
        retainBackup = true
        throw productFailure(ELECKOI_FAILURE_CODES.ioFailed, `DSH 会话回退失败，原始日志保存在 ${backup}。`, { operation: 'write', path: log.path })
      }
    }
    throw error
  } finally {
    if (existsSync(temporary)) rmSync(temporary, { force: true })
    if (!retainBackup && existsSync(backup)) rmSync(backup, { force: true })
  }
  return eventCount
}

function verifyEncodedLog(source: string, sessionId: string, eventCount: number): void {
  const lines = source.trimEnd().split('\n')
  const restore = sessionFormatCatalog.createRestore(JSON.parse(lines[0] ?? ''), {
    recovery: 'strict', validation: 'current'
  })
  for (const line of lines.slice(1)) restore.decodeRow(JSON.parse(line))
  const result = restore.finish()
  if (result.header.id !== sessionId || result.events.length !== eventCount) {
    throw productFailure(ELECKOI_FAILURE_CODES.internal, 'DSH 回退生成了无效的会话日志。', { what: '回退生成的会话日志' })
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
