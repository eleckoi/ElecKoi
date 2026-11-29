import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ToolCallBlock } from '@deepseek-ai/dsh-llm'
import { appendRoleplayReplyBlock, roleplayReplyBlocks, roleplayReplySpeakers, submittedRoleplayBlocks, type RoleplayReplyBlock } from './roleplayReplyText.js'

export const ROLEPLAY_OUTPUT_EVENT = 'eleckoi/roleplay-output'
export const ROLEPLAY_REPLY_SOURCE = 'eleckoi-roleplay-reply'
export const DELEGATED_ROLEPLAY_REPLY_EVENT = 'eleckoi/delegated-roleplay-reply'

export function isDelegatedRoleplayReply(event: unknown): event is Extract<SessionEvent, { type: typeof DELEGATED_ROLEPLAY_REPLY_EVENT }> {
  const candidate = event as { type?: unknown; data?: { status?: unknown; text?: unknown } } | undefined
  return candidate?.type === DELEGATED_ROLEPLAY_REPLY_EVENT && candidate.data?.status === 'complete'
    && typeof candidate.data.text === 'string' && Boolean(candidate.data.text.trim())
}

export function delegatedRoleplayReplyBlocks(data: Extract<SessionEvent, { type: typeof DELEGATED_ROLEPLAY_REPLY_EVENT }>['data']): RoleplayReplyBlock[] {
  if (data.blocks) return data.blocks
  // RETIRE WHEN: supported Session histories and imports all store delegated reply blocks. Remove this
  // single-speaker read fallback and its regression coverage, preserving block-based edits and history.
  return data.speakerName ? [{ id: data.id + ':0', kind: 'speech', text: data.text ?? '', speakerName: data.speakerName,
    ...(data.speakerId ? { speakerId: data.speakerId } : {}) }] : []
}

export function isToolBackedRoleplayReply(event: unknown): event is Extract<SessionEvent, { type: typeof ROLEPLAY_OUTPUT_EVENT }> {
  const candidate = event as { type?: unknown; data?: { toolBacked?: unknown } } | undefined
  return candidate?.type === ROLEPLAY_OUTPUT_EVENT && candidate.data?.toolBacked === true
}

type TurnEnd = Extract<SessionEvent, { type: 'turn/end' }>
type AssistantEvent = Extract<SessionEvent, { type: 'assistant/message' }>
type ProcessOnly = { event: TurnEnd; processMessageIds: string[] }
type RoleplayReply = {
  event: Extract<SessionEvent, { type: typeof ROLEPLAY_OUTPUT_EVENT }>
  messageId: string
  content: string
  blocks: RoleplayReplyBlock[]
  bodyParts: { messageId: string; blockId: string; text: string }[]
  addressSeq: number
  processMessageIds: string[]
}

// DSH shares durable tool blocks between observations of an open Session.
// A replaced invocation gets a new key. Edits to the reply are applied below.
const parsedReplyArgs = new WeakMap<ToolCallBlock, { raw: string; fields: Record<string, unknown> }>()

/** Fold committed events in order, keeping only unfinished turns between calls. */
export function createRoleplayReplyAccumulator() {
  const turns = new Map<number, {
    blocks: RoleplayReplyBlock[]
    bodyParts: { messageId: string; blockId: string; text: string }[]
    processMessageIds: string[]
    toolFields: boolean
    lastAssistant?: AssistantEvent
    directReply?: RoleplayReply['event']
    calls: Map<string, { block: ToolCallBlock; messageId: string }>
    selections: Map<number, Array<{ callId: string; speakers: ReturnType<typeof roleplayReplySpeakers> }>>
  }>()
  return (event: SessionEvent): RoleplayReply | ProcessOnly | undefined => {
    if (event.type === ROLEPLAY_OUTPUT_EVENT && event.data.replySeq === undefined) {
      turns.set(event.data.turn, { blocks: [], bodyParts: [], processMessageIds: [], calls: new Map(),
        toolFields: event.data.toolFields !== undefined, selections: new Map() })
    } else if (event.type === 'assistant/message') {
      const turn = turns.get(event.data.turn)
      if (!turn) return
      turn.processMessageIds.push(event.data.message.id)
      turn.lastAssistant = event
      if (event.data.interrupted) return
      if (turn.toolFields) {
        for (const block of event.data.message.content) {
          if (block.type === 'tool-call' && block.name === 'eleckoi_roleplay_reply') {
            turn.calls.set(block.id, { block, messageId: event.data.message.id })
          }
        }
        return
      }
      // RETIRE WHEN: supported Sessions and chat imports no longer contain role selection followed by assistant text.
      // Remove this legacy text branch and step selections below, the corresponding Client read and old-format fixtures.
      const selections = turn.selections.get(event.data.step)
      if (selections?.length !== 1) return
      const { callId, speakers } = selections[0]!
      const raw = event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
      for (const part of roleplayReplyBlocks(raw, speakers, callId)) {
        const { text } = part
        const block = appendRoleplayReplyBlock(turn.blocks, part)
        turn.bodyParts.push({ messageId: event.data.message.id, blockId: block.id, text })
      }
    } else if (event.type === 'tool/result') {
      const turn = turns.get(event.data.turn)
      if (!turn) return
      turn.processMessageIds.push(event.data.message.id)
      const meta = event.data.meta
      if (event.data.message.isError || !meta || typeof meta !== 'object' || Array.isArray(meta)
        || meta.source !== ROLEPLAY_REPLY_SOURCE) return
      const speakers = roleplayReplySpeakers(meta)
      if (!speakers.length) return
      if (turn.toolFields) {
        const callId = event.data.message.source.callId
        const call = turn.calls.get(callId)
        if (!call) return
        const raw = call.block.arguments
        let args = parsedReplyArgs.get(call.block)
        if (args?.raw !== raw) {
          args = { raw, fields: JSON.parse(raw) }
          parsedReplyArgs.set(call.block, args)
        }
        const { fields } = args
        for (const part of submittedRoleplayBlocks(speakers, callId, field => fields[field])) {
          const block = appendRoleplayReplyBlock(turn.blocks, part)
          turn.bodyParts.push({ messageId: call.messageId, blockId: block.id, text: part.text })
        }
        return
      }
      const bodyStep = event.data.step + 1
      const selections = turn.selections.get(bodyStep) ?? []
      selections.push({ callId: event.data.message.source.callId, speakers })
      turn.selections.set(bodyStep, selections)
    } else if (event.type === ROLEPLAY_OUTPUT_EVENT && event.data.directReply) {
      const turn = turns.get(event.data.turn)
      if (turn) turn.directReply = event
    } else if (isToolBackedRoleplayReply(event)) {
      const turn = turns.get(event.data.turn)
      if (turn) {
        const { blocks, bodyParts, processMessageIds } = turn
        const messageId = bodyParts.at(-1)?.messageId
        const edited = event.data.editedText
        const edits = new Map(event.data.editedBlocks?.map(block => [block.id, block.text]))
        const editedBlocks = blocks.map(block => {
          const text = edits.get(block.id) ?? (blocks.length === 1 ? edited : undefined)
          return text === undefined ? block : { ...block, text }
        })
        const content = editedBlocks.map(block => `${block.speakerName}：${block.text}`).join('\n\n')
        if (messageId && content?.trim()) {
          turns.delete(event.data.turn)
          return { event, messageId, content, blocks: editedBlocks, bodyParts,
            addressSeq: Number(event.seq), processMessageIds }
        }
      }
    } else if (event.type === 'turn/end') {
      const turn = turns.get(event.data.turn)
      turns.delete(event.data.turn)
      if (!turn) return
      const { lastAssistant, directReply, processMessageIds } = turn
      if (event.data.reason.kind === 'completed' && directReply && lastAssistant
        && directReply.data.replySeq === lastAssistant.seq && !lastAssistant.data.interrupted) {
        const messageId = lastAssistant.data.message.id
        const content = lastAssistant.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
        if (content.trim()) return { event: directReply, messageId, content, blocks: [], bodyParts: [],
          addressSeq: Number(lastAssistant.seq), processMessageIds }
      }
      return { event, processMessageIds }
    }
  }
}

export function roleplayReplyMessages(events: readonly SessionEvent[], processOnly?: ProcessOnly[]) {
  const append = createRoleplayReplyAccumulator()
  const replies: RoleplayReply[] = []
  for (const event of events) {
    const reply = append(event)
    if (!reply) continue
    if ('messageId' in reply) replies.push(reply)
    else processOnly?.push(reply)
  }
  return replies
}
