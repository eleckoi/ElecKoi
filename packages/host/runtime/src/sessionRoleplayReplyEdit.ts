import type { AssistantStreamRecord, ToolCallBlock } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { isCompactCheckpointSource } from '@deepseek-ai/dsh-compaction/checkpoint'
import type { CompactionId } from '@deepseek-ai/dsh-compaction'
import type {} from '@eleckoi/dsh-client-roleplay/projections'
import { ELECKOI_FAILURE_CODES, productFailure, ROLEPLAY_REPLY_SOURCE, ROLEPLAY_REPLY_TOOL, roleplayReplyMessages, roleplayReplyPreview, roleplayReplySpeakers, submittedRoleplayBlocks } from '@eleckoi/dsh-product-api'

type Reply = ReturnType<typeof roleplayReplyMessages>[number]
type Part = Reply['bodyParts'][number]
type TextEdit = { start: number; end: number; text: string }

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    'eleckoi/invalidated-compaction': Record<string, never>
  }
}

function missingBody(): never {
  throw productFailure(ELECKOI_FAILURE_CODES.stateMismatch, '角色回复和会话中的正文记录不一致。', { what: '角色回复的原始正文' })
}

/** Rewrite the model-facing body and its recorded invocation while retaining the tool receipt and identity. */
export function rewriteRoleplayReplyBody(
  events: readonly SessionEvent[], reply: Reply, updates: readonly { id: string; text: string }[], changed: Set<number>
): SessionEvent[] {
  const parts = new Map<string, Part[]>()
  for (const part of reply.bodyParts) {
    const group = parts.get(part.blockId) ?? []
    group.push(part)
    parts.set(part.blockId, group)
  }
  const editsByMessage = new Map<string, Array<{ part: Part; text: string }>>()
  for (const update of updates) {
    const group = parts.get(update.id)
    if (!group) missingBody()
    if (group.map(part => part.text).join('\n\n') === update.text) continue
    // A displayed paragraph can merge successive emissions from one speaker.
    // Keep their call IDs and distribute the edited paragraph in recorded order.
    let replacements = [update.text]
    if (group.length > 1) {
      const paragraphs = update.text.split('\n\n')
      const last = group.length - 1
      const candidates = [...paragraphs.slice(0, last), paragraphs.slice(last).join('\n\n')]
      if (candidates.length === group.length && candidates.every(text => text.trim())) replacements = candidates
    }
    group.forEach((part, index) => {
      const text = replacements[index] ?? ''
      const edits = editsByMessage.get(part.messageId) ?? []
      edits.push({ part, text })
      editsByMessage.set(part.messageId, edits)
    })
  }

  const calls = new Map<ToolCallBlock['id'], { previous: string; next: string; fields: Record<string, unknown>; step: number }>()
  const rewritten = events.map(event => {
    if (event.type !== 'assistant/message' || event.data.turn !== reply.event.data.turn) return event
    const edits = editsByMessage.get(event.data.message.id)
    if (!edits) return event
    editsByMessage.delete(event.data.message.id)
    changed.add(event.seq)

    const { message, stream } = event.data
    const textEdits: TextEdit[] = []
    const fieldEdits = new Map<ToolCallBlock['id'], Array<{ field: string; text: string; previous: string }>>()
    for (const { part, text } of edits) {
      if ('start' in part) {
        // RETIRE WHEN: supported Sessions and imports no longer have role selection followed by tagged assistant text.
        // Remove text span editing, its source locations and legacy-format regression with the legacy reader.
        textEdits.push({ start: part.start, end: part.end, text })
      } else {
        const fields = fieldEdits.get(part.callId) ?? []
        fields.push({ field: part.field, text, previous: part.text })
        fieldEdits.set(part.callId, fields)
      }
    }
    textEdits.sort((left, right) => right.start - left.start)
    let offset = 0
    const textChanges: string[] = []
    const updatedCalls = new Map<ToolCallBlock['id'], string>()
    const content = message.content.map(block => {
      if (block.type === 'text' && textEdits.length) {
        const end = offset + block.text.length
        let text = block.text
        for (const edit of textEdits) {
          if (edit.start >= end || edit.end <= offset) continue
          text = text.slice(0, Math.max(0, edit.start - offset)) + (edit.start >= offset ? edit.text : '')
            + text.slice(Math.min(end, edit.end) - offset)
        }
        offset = end
        textChanges.push(text)
        return { ...block, text }
      }
      if (block.type !== 'tool-call' || block.name !== ROLEPLAY_REPLY_TOOL) return block
      const fields = fieldEdits.get(block.id)
      if (!fields) return block
      fieldEdits.delete(block.id)
      const args = JSON.parse(block.arguments)
      for (const edit of fields) {
        if (!Object.hasOwn(args, edit.field) || args[edit.field] !== edit.previous) missingBody()
        args[edit.field] = edit.text
      }
      const next = JSON.stringify(args)
      if (calls.has(block.id)) missingBody()
      calls.set(block.id, { previous: block.arguments, next, fields: args, step: event.data.step })
      updatedCalls.set(block.id, next)
      return { ...block, arguments: next }
    })
    if (fieldEdits.size) missingBody()
    return { ...event, data: { ...event.data, message: { ...message, content },
      stream: rewriteBodyStream(stream, updatedCalls, textChanges) } }
  })
  if (editsByMessage.size) missingBody()

  const seen = new Set<ToolCallBlock['id']>()
  const paired = rewritten.map(event => {
    if (event.type === 'tool/result' && event.data.turn === reply.event.data.turn) {
      const { meta, message: { toolCallId } } = event.data
      if (!meta || typeof meta !== 'object' || Array.isArray(meta) || meta.source !== ROLEPLAY_REPLY_SOURCE
        || typeof meta.preview !== 'string') return event
      const edit = calls.get(toolCallId)
      if (!edit || event.data.step !== edit.step) return event
      // Refresh the chat-list preview from the new arguments. The result message and pairing stay intact.
      const blocks = submittedRoleplayBlocks(roleplayReplySpeakers(meta), toolCallId, field => edit.fields[field])
      const preview = roleplayReplyPreview(blocks.map(block => block.text.trim()).join('\n\n'))
      return { ...event, data: { ...event.data, meta: { ...meta, preview } } }
    }
    if (event.type !== 'tool/call' || event.data.turn !== reply.event.data.turn) return event
    const edit = calls.get(event.data.callId)
    if (!edit) return event
    if (seen.has(event.data.callId) || event.data.name !== ROLEPLAY_REPLY_TOOL
      || event.data.step !== edit.step || event.data.arguments !== edit.previous) missingBody()
    seen.add(event.data.callId)
    return { ...event, data: { ...event.data, arguments: edit.next } }
  })
  if (seen.size !== calls.size) missingBody()
  return paired
}

function rewriteBodyStream(
  stream: AssistantStreamRecord[], args: ReadonlyMap<ToolCallBlock['id'], string>, texts: readonly string[] | string
): AssistantStreamRecord[] {
  const textIndexes = stream.flatMap(record => record.type === 'chunk' && record.chunk.type === 'block-end'
    && record.chunk.block.type === 'text' ? [record.chunk.index] : []).sort((a, b) => a - b)
  const textByIndex = new Map(textIndexes.map((index, position) => [index,
    typeof texts === 'string' ? (position === 0 ? texts : '') : texts[position]]))
  const started = new Set<string | number>()
  return stream.map(record => {
    if (record.type === 'tool-call-chunks' || record.type === 'text-chunks') {
      const isTool = record.type === 'tool-call-chunks'
      const id = isTool ? record.id : record.index
      const text = isTool ? args.get(record.id) : textByIndex.get(record.index)
      if (text === undefined) return record
      const first = started.has(id) ? '' : text
      started.add(id)
      return isTool
        ? { ...record, args: record.args.map((_, index) => index === 0 ? first : '') }
        : { ...record, texts: record.texts.map((_, index) => index === 0 ? first : '') }
    }
    if (record.type !== 'chunk' || record.chunk.type !== 'block-end') return record
    const { chunk } = record
    const { block } = chunk
    if (block.type === 'tool-call' && args.has(block.id)) {
      return { ...record, chunk: { ...chunk, block: { ...block, arguments: args.get(block.id)! } } }
    }
    const text = textByIndex.get(chunk.index)
    return block.type === 'text' && text !== undefined
      ? { ...record, chunk: { ...chunk, block: { ...block, text } } } : record
  })
}

/** Keep the last assistant message's stored text stream in step with its edited body. */
export function rewriteAssistantTextStream(stream: AssistantStreamRecord[], text: string): AssistantStreamRecord[] {
  return rewriteBodyStream(stream, new Map(), text)
}

/** An old checkpoint that summarized the edited message must yield to the original event span. */
export function invalidateEditedCompactions(events: SessionEvent[], changed: Set<number>): SessionEvent[] {
  if (!changed.size) return events
  const invalid = new Set<CompactionId>()
  for (const event of events) {
    if (event.type !== 'user/message' || !isCompactCheckpointSource(event.data.source)
      || !event.sourceEventSeqs?.some(seq => changed.has(seq))) continue
    invalid.add(event.data.source.compactionId)
    changed.add(event.seq)
  }
  if (!invalid.size) return events
  return events.map(event => {
    const owner = event.type === 'compaction/start' || event.type === 'compaction/summary' || event.type === 'compaction/end'
      ? event.data.compactionId
      : event.type === 'user/message' && isCompactCheckpointSource(event.data.source) ? event.data.source.compactionId : undefined
    if (owner === undefined || !invalid.has(owner)) return event
    // Preserve the event sequence used by other journal records without keeping this checkpoint on the surface.
    return { type: 'eleckoi/invalidated-compaction', ignorable: true, seq: event.seq, time: event.time, data: {} }
  })
}
