import { productFailure, ELECKOI_FAILURE_CODES, ROLEPLAY_REPLY_TOOL } from '@eleckoi/dsh-product-api'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { hasRegexEjsOutput, omitRegexEjsBlocks, renderRegexEjs } from '@eleckoi/dsh-product-data/regex'
import { recordRuntimePluginFailure } from './runtime-plugin-failure.mjs'

/** Evaluate prompt contributions and product changes while leaving recorded conversation blocks literal. */
export function requestEjsBlocks(messages, nativeMessages = [], assembledMessages = messages) {
  const nativeById = new Map(nativeMessages.map(message => [message.id, message]))
  const assembledById = new Map(assembledMessages.map(message => [message.id, message]))
  const blocks = new Map()
  for (const message of messages) {
    const original = message.role === 'system' ? undefined : nativeById.get(message.id)
    if (original && (message === original || assembledById.get(message.id) === original)) continue
    for (const [index, block] of message.content.entries()) {
      if ((block.type === 'text' || block.type === 'reasoning') && hasRegexEjsOutput(block.text)
        && !original?.content.some(prior => prior.type === block.type && prior.text === block.text)) {
        const prior = original?.content[index]
        blocks.set(block, { prior: prior?.type === block.type && !hasRegexEjsOutput(prior.text) ? prior : undefined })
      }
      if (block.type !== 'tool-call' || block.name !== ROLEPLAY_REPLY_TOOL || !original) continue
      const stored = original.content.find(prior => prior.type === 'tool-call' && prior.id === block.id)
      if (!stored || stored.arguments === block.arguments) continue
      const args = JSON.parse(block.arguments), previous = JSON.parse(stored.arguments)
      const fields = Object.entries(args).filter(([key, text]) => typeof text === 'string'
        && text !== previous[key] && hasRegexEjsOutput(text))
      if (fields.length) blocks.set(block, { args, fields, previous })
    }
  }
  return blocks
}

/** Evaluate the actual regex-projected request without writing to Session history. */
export async function renderRequestEjs(messages, { conversationId, variables = null, host }, signal, blocks = requestEjsBlocks(messages)) {
  if (!blocks.size) return messages
  const output = []
  for (const message of messages) {
    let changed = false
    const content = []
    for (const block of message.content) {
      if (!blocks.has(block)) { content.push(block); continue }
      const render = async (text, fallback) => {
        try {
          if (message.source.replayState !== undefined) throw productFailure(ELECKOI_FAILURE_CODES.inputUnsupported, '消息携带模型回放数据，不能用提示词 EJS 修改；请将该规则改为仅修改显示内容。', { what: '修改携带模型回放数据的提示词', expected: '仅修改显示内容' })
          return await renderRegexEjs({ content: text, rawContent: text, variables, surface: 'Prompt',
            message: { id: message.id, conversationId, role: message.role, status: 'complete', content: text },
            filename: `regex-prompt/${message.id}.ejs` }, signal)
        } catch (error) {
          signal?.throwIfAborted()
          recordRuntimePluginFailure(host, 'eleckoi-regex-ejs', 'render_request_block', error)
          return fallback()
        }
      }
      const edit = blocks.get(block)
      if (edit.fields) {
        const args = { ...edit.args }
        for (const [key, source] of edit.fields) args[key] = await render(source, () => edit.previous[key])
        changed = true
        content.push({ ...block, arguments: JSON.stringify(args) })
        continue
      }
      const text = await render(block.text, () => edit.prior?.text ?? (omitRegexEjsBlocks(block.text) || undefined))
      if (text === block.text) { content.push(block); continue }
      changed = true
      if (text !== undefined) content.push({ ...block, text })
    }
    if (changed && !content.length && message.role !== 'system') continue
    output.push(changed ? freezeMessage({ ...message, content }) : message)
  }
  return output
}
