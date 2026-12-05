import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { ELECKOI_FAILURE_CODES, productFailure } from '@eleckoi/dsh-product-api'
import { OrderedTransforms } from './ordered-transforms.mjs'

export class ModelRequestTransforms extends OrderedTransforms {
  constructor(ctx) { super(ctx, 'transform_model_request') }

  async apply(messages, request) {
    return this.active ? this.run(Object.freeze([...messages]), request, acceptMessages) : messages
  }
}

const messageRoles = new Set(['system', 'developer', 'user', 'assistant', 'tool'])

function acceptMessages(before, output) {
  const invalid = () => productFailure(ELECKOI_FAILURE_CODES.inputInvalid,
    '模型请求处理器返回了无效的消息列表。', { field: 'messages' })
  if (!Array.isArray(output)) throw invalid()
  const originalMessages = new Set(before)
  const ids = new Set()
  const messages = Array.from(output, message => {
    if (!message || typeof message.id !== 'string' || !message.id || ids.has(message.id)) throw invalid()
    ids.add(message.id)
    if (originalMessages.has(message)) return message
    if (!messageRoles.has(message.role) || typeof message.source?.kind !== 'string'
      || !Array.isArray(message.content) || Array.from(message.content).some(block => !validBlock(block, message.role))
      || message.role === 'tool' && (typeof message.toolCallId !== 'string' || !message.toolCallId
        || message.isError !== undefined && typeof message.isError !== 'boolean')) throw invalid()
    // Replay state describes the provider's original output. Keep it only on unchanged messages.
    const { replayState, ...source } = message.source
    return freezeMessage({ ...message, source })
  })
  assertToolPairing(before, messages)
  return Object.freeze(messages)
}

function validBlock(block, role) {
  if (!block || typeof block.type !== 'string') return false
  if (block.type === 'text' || block.type === 'reasoning') return typeof block.text === 'string'
  if (block.type !== 'tool-call') return true
  return role === 'assistant' && typeof block.id === 'string' && !!block.id
    && typeof block.name === 'string' && !!block.name && typeof block.arguments === 'string'
}

export function assertToolPairing(before, after) {
  const existing = toolPairingIssues(before)
  if ([...toolPairingIssues(after)].some(([key, count]) => count > (existing.get(key) ?? 0))) {
    throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '模型请求变更后的工具调用与回执无法配对。', { field: 'messages' })
  }
}

function toolPairingIssues(messages) {
  const pending = new Map(), issues = new Map()
  const increment = (map, key) => map.set(key, (map.get(key) ?? 0) + 1)
  for (const message of messages) {
    if (message.role === 'assistant') {
      for (const block of message.content) {
        if (block.type !== 'tool-call') continue
        if (pending.get(block.id) > 0) increment(issues, `duplicate:${block.id}`)
        increment(pending, block.id)
      }
    }
    if (message.role !== 'tool') continue
    const id = message.toolCallId
    if (pending.get(id) > 0) pending.set(id, pending.get(id) - 1)
    else increment(issues, `result:${id}`)
  }
  for (const [id, count] of pending) if (count > 0) issues.set(`call:${id}`, count)
  return issues
}
