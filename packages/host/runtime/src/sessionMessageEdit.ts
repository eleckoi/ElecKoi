import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'
import { delegatedRoleplayReplyBlocks, ELECKOI_FAILURE_CODES, productFailure, isDelegatedRoleplayReply, isToolBackedRoleplayReply, roleplayReplyMessages, ROLEPLAY_REPLY_TOOL } from '@eleckoi/dsh-product-api'
import type { ConversationMessageEdit } from '@eleckoi/dsh-product-api/types'
import { readDshSessionLog } from './trajectory'
import { retainSessionModelPreferences } from './sessionModelPreferences'
import { interruptedTurnClosers, SessionLogOffset, SessionSeq, type SessionEvent, type SessionHeader, type SessionMessageProjection } from '@deepseek-ai/dsh-session'
import { validateSessionLog } from '@deepseek-ai/dsh-session-store'
import { rewriteRoleplayReplyBody, invalidateEditedCompactions, rewriteAssistantTextStream } from './sessionRoleplayReplyEdit'

type MessageRole = 'user' | 'assistant'
type StoredSessionLog = NonNullable<ReturnType<typeof readDshSessionLog>>
type EditableSessionLog = Omit<StoredSessionLog, 'events'> & { events: readonly SessionEvent[] }

function editReplyBlocks<T extends { id: string; text: string }>(blocks: T[] | undefined, edits: Exclude<ConversationMessageEdit, string>): T[] {
  if (!blocks || blocks.length < 2 || edits.length !== blocks.length || blocks.some((block, index) => {
    const edit = edits[index]
    return edit?.id !== block.id || typeof edit.text !== 'string' || !edit.text.trim()
  })) {
    throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '请提交原有各段的正文。', { field: '回复段落' })
  }
  return blocks.map((block, index) => ({ ...block, text: edits[index]!.text }))
}

/** Delete the selected message and its suffix, preserving the exact earlier history. */
export function deleteDshSessionMessagesFrom(
  sessionRoot: string, sessionId: string, eventSeq: number, role: MessageRole,
  projections?: readonly SessionMessageProjection[]
): void {
  if (!Number.isSafeInteger(eventSeq) || eventSeq < 0) throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '消息删除参数不正确。', { field: '消息删除参数' })
  const log = readEditableDshSessionLog(sessionRoot, sessionId)
  const type = role === 'user' ? 'user/message' : 'assistant/message'
  const index = log.events.findIndex(event => event.seq === eventSeq
    && ((event.type === type && event.surfaceOp === 'append')
      || (role === 'assistant' && (isToolBackedRoleplayReply(event) || isDelegatedRoleplayReply(event)))))
  if (index < 0) throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '找不到要删除的消息；原聊天记录未修改。', { what: '要删除的消息' })
  const selected = log.events[index]
  const toolBacked = isToolBackedRoleplayReply(selected)
  const firstBatch = toolBacked ? log.events.findIndex(event => event.type === 'assistant/message'
    && event.data.turn === selected.data.turn && event.data.message.content.some(block => block.type === 'tool-call' && block.name === ROLEPLAY_REPLY_TOOL)) : -1
  if (toolBacked && (firstBatch < 0 || firstBatch >= index)) throw productFailure(ELECKOI_FAILURE_CODES.stateMismatch,
    '角色正文缺少对应的回复工具记录，未修改对话。', { what: '角色正文的回复工具记录' })
  const cut = isDelegatedRoleplayReply(selected) ? selected.data.anchorSeq ?? index : toolBacked ? firstBatch : index
  const prefix = retainedSessionPrefix(log, cut)
  const events = prefix.events
  // This is an explicit user edit, not recovery from a crashed Host.
  events.push(...interruptedTurnClosers(events).map(event => event.type === 'turn/end'
    ? { ...event, data: { ...event.data, reason: { kind: 'aborted', reason: { kind: 'user' } } } } as SessionEvent
    : event))
  retainSessionModelPreferences(events, log.events)
  rewriteDshSessionEvents(sessionRoot, prefix, events, projections)
}

/** Edit the selected persisted message while preserving every other Session event. */
export function editDshSessionMessage(
  sessionRoot: string, sessionId: string, eventSeq: number, role: MessageRole, content: ConversationMessageEdit,
  projections?: readonly SessionMessageProjection[]
): void {
  if (!Number.isSafeInteger(eventSeq) || eventSeq < 0
    || (typeof content === 'string' ? !content.trim() : !Array.isArray(content))) {
    throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '消息编辑参数不正确。', { field: '消息编辑参数' })
  }
  const log = readEditableDshSessionLog(sessionRoot, sessionId)
  const delegated = role === 'assistant' ? log.events.find(event => event.seq === eventSeq && isDelegatedRoleplayReply(event)) : undefined
  if (isDelegatedRoleplayReply(delegated)) {
    const original = delegatedRoleplayReplyBlocks(delegated.data)
    if (typeof content === 'string' && original.length > 1) {
      throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '请按段编辑这条回复。', { field: '回复段落' })
    }
    const replacement = content
    const blocks = typeof replacement === 'string' ? original.map(block => ({ ...block, text: replacement })) : editReplyBlocks(original, replacement)
    const data = { ...delegated.data, blocks, text: blocks.map(block => block.text).join('\n\n') }
    rewriteDshSessionEvents(sessionRoot, log,
      log.events.map(event => event === delegated ? { ...delegated, data } : event), projections)
    return
  }
  const reply = role === 'assistant' ? log.events.find(event => event.seq === eventSeq && isToolBackedRoleplayReply(event)) : undefined
  if (isToolBackedRoleplayReply(reply)) {
    const stored = roleplayReplyMessages(log.events).find(item => item.event === reply)
    if (!stored) throw productFailure(ELECKOI_FAILURE_CODES.stateMismatch, '找不到角色回复的原始正文。', { what: '角色回复的原始正文' })
    if (typeof content === 'string' && stored.blocks.length !== 1) {
      throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '请按段编辑这条回复。', { field: '回复段落' })
    }
    const updates = typeof content === 'string' ? [{ ...stored.blocks[0]!, text: content }] : editReplyBlocks(stored.blocks, content)
    const changed = new Set<number>()
    const events = rewriteRoleplayReplyBody(log.events, stored, updates, changed)
    rewriteDshSessionEvents(sessionRoot, log, invalidateEditedCompactions(events, changed), projections)
    return
  }
  if (typeof content !== 'string') throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '这条消息只接受一段正文。', { field: '消息正文' })
  const type = role === 'user' ? 'user/message' : 'assistant/message'
  const matches = log.events.filter((event) => event.seq === eventSeq && event.type === type
    && event.surfaceOp === 'append'
    && isRecord(event.data))
  if (matches.length !== 1) throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '找不到唯一对应的消息；原聊天记录未修改。', { what: '要编辑的消息' })
  const selected = matches[0]!
  const data = selected.data as Record<string, unknown>
  const message = (role === 'user' ? data : data.message) as Record<string, unknown>
  if (message.role !== role || !Array.isArray(message.content)) {
    throw productFailure(ELECKOI_FAILURE_CODES.stateMismatch, '消息角色或内容与编辑目标不一致；原聊天记录未修改。', { what: '消息角色或内容' })
  }
  if (role === 'assistant') {
    const raw = message.content.filter(isRecord).filter(block => block.type === 'text').map(block => String(block.text || '')).join('')
    const bodyStart = raw.indexOf('<FINAL>')
    const bodyEnd = raw.lastIndexOf('</FINAL>')
    if (bodyStart >= 0 && raw.slice(0, bodyStart).includes('<ACTION_CALL name="generate_image">')) {
      if (bodyEnd < bodyStart) throw productFailure(ELECKOI_FAILURE_CODES.dataShapeInvalid, '原回复缺少完整的最终正文边界，未修改生图提示词。', { what: '原回复的最终正文边界' })
      content = `${raw.slice(0, bodyStart + '<FINAL>'.length)}\n${content}\n${raw.slice(bodyEnd)}`
    }
  }
  let replaced = false
  const blocks = message.content.flatMap((part: unknown) => {
    if (!isRecord(part) || part.type !== 'text') return [part]
    if (replaced) return []
    replaced = true
    return [{ ...part, text: content }]
  })
  if (!replaced) blocks.unshift({ type: 'text', text: content })
  const editedMessage = { ...message, content: blocks }
  const editedData = selected.type === 'assistant/message'
    ? { ...data, message: editedMessage, stream: rewriteAssistantTextStream(selected.data.stream, content) }
    : editedMessage
  const events = log.events.map((event) => event === selected
    ? { ...event, data: editedData } as unknown as typeof event : event)
  rewriteDshSessionEvents(sessionRoot, log, invalidateEditedCompactions(events, new Set([selected.seq])), projections)
}

export function readEditableDshSessionLog(sessionRoot: string, sessionId: string): EditableSessionLog {
  const log = readDshSessionLog(sessionRoot, sessionId)
  if (!log) throw productFailure(ELECKOI_FAILURE_CODES.lookupNotFound, '找不到要编辑的 DSH 会话。', { what: '要编辑的 DSH 会话' })
  if (log.header.origin === 'subagent') {
    throw productFailure(ELECKOI_FAILURE_CODES.statePrecondition, '不能直接修改继承了父会话事件的 DSH 子会话。', { what: '在父会话上编辑' })
  }
  if (log.header.version !== sessionFormatCatalog.currentVersion
    || basename(log.path) !== `session.v${sessionFormatCatalog.currentVersion}.jsonl`) {
    throw productFailure(ELECKOI_FAILURE_CODES.dataLegacyMismatch, 'DSH 会话必须先迁移到当前格式，才能编辑消息。', { what: 'DSH 会话的格式', expected: '当前格式' })
  }
  return currentSessionLog(log)
}

/** Call only after checking the catalog version and physical file for the current format. */
export function currentSessionLog(log: StoredSessionLog): EditableSessionLog {
  return { ...log, events: log.events as unknown as readonly SessionEvent[] }
}

/** Preserve the current official format, identities and all unrelated events. */
export function rewriteDshSessionEvents(
  sessionRoot: string, log: EditableSessionLog, events: SessionEvent[],
  projections: readonly SessionMessageProjection[] | undefined
): void {
  const sessionId = log.header.id
  const { rows, eventCount } = encodeEditedSessionRows(log, events, projections)
  const serialized = `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`
  const restore = sessionFormatCatalog.createRestore(rows[0], { recovery: 'strict', validation: 'current' })
  for (const row of rows.slice(1)) restore.decodeRow(row)
  const verified = restore.finish()
  if (verified.header.id !== sessionId || verified.events.length !== eventCount) {
    throw productFailure(ELECKOI_FAILURE_CODES.internal, '编辑后的 DSH 会话验证失败；原聊天记录未修改。', { what: '编辑后的 DSH 会话校验' })
  }

  const revision = statSync(log.path, { bigint: true })
  const suffix = randomUUID()
  const temporary = `${log.path}.${suffix}.tmp`
  const backup = `${log.path}.${suffix}.bak`
  let committed = false
  let retainBackup = false
  try {
    writeFileSync(temporary, serialized, { encoding: 'utf8', flag: 'wx' })
    const current = statSync(log.path, { bigint: true })
    if (current.dev !== revision.dev || current.ino !== revision.ino
      || current.size !== revision.size || current.mtimeNs !== revision.mtimeNs
      || current.ctimeNs !== revision.ctimeNs) {
      throw productFailure(ELECKOI_FAILURE_CODES.conflictStaleRevision, 'DSH 会话日志在编辑期间发生变化；原聊天记录未修改。', { what: 'DSH 会话日志' })
    }
    copyFileSync(log.path, backup)
    renameSync(temporary, log.path)
    committed = true
    const reread = readDshSessionLog(sessionRoot, sessionId)
    if (!reread || reread.events.length !== eventCount
      || JSON.stringify(reread.events.map(event => sessionFormatCatalog.encodeCurrentEvent(event))) !== JSON.stringify(rows.slice(1))) {
      throw productFailure(ELECKOI_FAILURE_CODES.internal, '编辑后的 DSH 会话无法读取。', { what: '编辑后的 DSH 会话' })
    }
  } catch (error) {
    if (committed && existsSync(backup)) {
      try { renameSync(backup, log.path) } catch {
        retainBackup = true
        throw productFailure(ELECKOI_FAILURE_CODES.ioFailed, `编辑失败，原始会话日志保存在 ${backup}。`, { operation: 'write', path: log.path })
      }
    }
    throw error
  } finally {
    if (existsSync(temporary)) rmSync(temporary, { force: true })
    if (!retainBackup && existsSync(backup)) rmSync(backup, { force: true })
  }
}

/** Only shorten the inherited prefix when its own history was truncated.
 * Insert its marker before local turn closers and restored model preferences. */
export function retainedSessionPrefix(log: EditableSessionLog, cut: number) {
  const events = log.events.slice(0, cut)
  const inheritedEventCount = Math.min(log.inheritedEventCount, cut)
  if (log.header.isSeeded && cut <= log.inheritedEventCount) {
    const marker = log.events[log.inheritedEventCount]
    if (marker?.type !== 'session/end-seed' || !marker.data.inherited) {
      throw productFailure(ELECKOI_FAILURE_CODES.dataShapeInvalid, '会话缺少继承历史分界，原聊天记录未修改。', { what: '继承历史分界' })
    }
    events.push({ ...marker, seq: SessionSeq(cut) })
  }
  return { ...log, events, inheritedEventCount }
}

/** Editing an existing branch must never fork it again. DSH displays the last inherited marker. */
export function encodeEditedSessionRows(
  log: Pick<StoredSessionLog, 'header' | 'inheritedEventCount'>, events: SessionEvent[],
  projections: readonly SessionMessageProjection[] | undefined
) {
  if (log.header.isSeeded || log.inheritedEventCount !== 0) {
    validateSessionLog(log.header as unknown as SessionHeader, events, SessionLogOffset(log.inheritedEventCount), undefined, projections)
  }
  return { rows: [sessionFormatCatalog.encodeCurrentHeader(log.header, log.inheritedEventCount),
    ...events.map(event => sessionFormatCatalog.encodeCurrentEvent(event as unknown as Parameters<typeof sessionFormatCatalog.encodeCurrentEvent>[0]))], eventCount: events.length }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
