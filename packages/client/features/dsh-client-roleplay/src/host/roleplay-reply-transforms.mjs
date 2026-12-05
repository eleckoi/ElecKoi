import { ELECKOI_FAILURE_CODES, productFailure, ROLEPLAY_REPLY_TOOL } from '@eleckoi/dsh-product-api'
import { OrderedTransforms } from './ordered-transforms.mjs'

export class RoleplayReplyTransforms extends OrderedTransforms {
  constructor(ctx) { super(ctx, 'transform_roleplay_reply') }

  apply(parts, context) {
    return this.run(Object.freeze(parts.map(({ text, speaker }) => Object.freeze({ text, speaker }))), context, acceptText)
  }
}

function acceptText(before, output) {
  if (!Array.isArray(output) || output.length !== before.length ||
    Array.from(output).some(text => typeof text !== 'string' || !text.trim())) {
    throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '回复处理器必须为每段回复返回一条非空正文。', { field: 'replyText' })
  }
  return Object.freeze(before.map((part, index) => Object.freeze({ ...part, text: output[index] })))
}

/** Keep live deltas flowing; update the authoritative block ends before DSH records the attempt. */
export async function* transformReplyStream(source, transforms, context, roster, allowDirect) {
  const held = new Map(), textDeltas = new Map(), toolDeltas = new Map()
  let hasTools = false
  try {
    for await (const chunk of source) {
      if (allowDirect && chunk.type === 'text-delta' && !held.has(chunk.index)) {
        const fragments = textDeltas.get(chunk.index) ?? []
        fragments.push(chunk.text)
        textDeltas.set(chunk.index, fragments)
      }
      if (chunk.type === 'tool-call-delta') {
        hasTools = true
        if (!held.has(chunk.index)) {
          const partial = toolDeltas.get(chunk.index) ?? { id: chunk.id, arguments: [] }
          partial.name = chunk.name ?? partial.name
          partial.arguments.push(chunk.argumentsDelta)
          toolDeltas.set(chunk.index, partial)
        }
      }
      if (chunk.type === 'block-end') {
        textDeltas.delete(chunk.index)
        toolDeltas.delete(chunk.index)
        if (chunk.block.type === 'tool-call') hasTools = true
        if (allowDirect && chunk.block.type === 'text' || chunk.block.type === 'tool-call' && chunk.block.name === ROLEPLAY_REPLY_TOOL) {
          held.set(chunk.index, chunk)
          continue
        }
      }
      if (chunk.type === 'finish') {
        const changed = chunk.reason.kind !== 'error' && chunk.reason.kind !== 'aborted' &&
          await finishReply(held, textDeltas, toolDeltas, transforms, context, roster, allowDirect && !hasTools)
        yield* held.values()
        held.clear()
        if (changed && chunk.replayState !== undefined) {
          // A provider replay envelope belongs to its original, unmodified output.
          const { replayState, ...finish } = chunk
          yield finish
          continue
        }
      }
      yield chunk
    }
  } catch (error) {
    if (!context.signal?.aborted) yield* held.values()
    throw error
  }
  yield* held.values()
}

async function finishReply(held, textDeltas, toolDeltas, transforms, context, roster, direct) {
  const blocks = new Map([...held].map(([index, chunk]) => [index, chunk.block]))
  for (const [index, fragments] of textDeltas) {
    blocks.set(index, { type: 'text', text: fragments.join('') })
  }
  for (const [index, partial] of toolDeltas) {
    if (partial.name === ROLEPLAY_REPLY_TOOL) {
      blocks.set(index, { ...partial, type: 'tool-call', arguments: partial.arguments.join('') })
    }
  }

  const ordered = [...blocks].sort(([a], [b]) => a - b)
  const toolReplies = ordered.flatMap(([index, block]) => {
    if (block.type !== 'tool-call') return []
    const reply = toolReply(block, roster)
    return reply ? [{ index, block, ...reply }] : []
  })
  const parts = toolReplies.length
    ? toolReplies.flatMap(({ parts }) => parts)
    : direct ? ordered.flatMap(([index, block]) => block.type === 'text' && block.text.trim() ? [{ index, text: block.text }] : []) : []
  if (!parts.length) return false
  const updated = await transforms.apply(parts, { ...context, source: toolReplies.length ? 'reply-tool' : 'assistant' })
  if (updated.every((part, index) => part.text === parts[index].text)) return false

  if (toolReplies.length) {
    let offset = 0
    for (const { index, args, parts: replyParts, block } of toolReplies) {
      let changed = false
      for (const part of replyParts) {
        const { text } = updated[offset++]
        changed ||= text !== part.text
        args[part.field] = text
      }
      if (changed) held.set(index, { type: 'block-end', index, block: { ...block, arguments: JSON.stringify(args) } })
    }
  } else {
    for (const [position, { index, text }] of parts.entries()) {
      const replacement = updated[position].text
      if (replacement !== text) {
        held.set(index, { type: 'block-end', index, block: { ...blocks.get(index), text: replacement } })
      }
    }
  }
  return true
}

function toolReply(block, roster) {
  let args
  try { args = JSON.parse(block.arguments) } catch { return }
  if (!args || typeof args !== 'object' || Array.isArray(args)) return
  const parts = []
  const fields = new Set(['frames'])
  for (let index = 1; Object.hasOwn(args, `speaker_${index}`) || Object.hasOwn(args, `content_${index}`); index++) {
    const speakerField = `speaker_${index}`, field = `content_${index}`
    const speaker = args[speakerField], text = args[field]
    if (typeof speaker !== 'string' || !Object.hasOwn(roster, speaker) ||
      typeof text !== 'string' || !text.trim()) return
    fields.add(speakerField)
    fields.add(field)
    parts.push({ field, speaker, text })
  }
  if (parts.length && Object.keys(args).every(field => fields.has(field))) return { args, parts }
}
